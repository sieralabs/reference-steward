import { generateKeyPairSync, verify } from "node:crypto";
import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import { PlatformStore } from "../../src/platform/db/store";
import {
  buildMemoTransactionBytes,
  MemoAnchorCoordinator,
  solanaKeypairFromBytes,
} from "../../src/platform/solana/memo-rpc";
import {
  computeEvidenceHash,
  decodeBase58,
  decodeMemoInstructionData,
  encodeBase58,
  MemoService,
  MEMO_PROGRAM_ID,
  memoPayload,
  SolanaRpc,
  MemoSubmitter,
} from "../../src/platform/solana/memo";
import {
  Decision,
  EvidenceBundle,
  evidenceHash,
  Observation,
  Policy,
  Receipt,
} from "../../src/platform/types";

const POLICY: Policy = {
  id: "policy-1",
  network: "solana",
  baseMint: "So11111111111111111111111111111111111111112",
  quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  approvedPoolAddresses: ["pool-1"],
  corroborationThreshold: 1,
  hysteresisWindow: 1,
  signerPublicKey: "Signer111111111111111111111111111111111111",
  version: 1,
};

const OBSERVATION: Observation = {
  id: "obs-1",
  policyId: POLICY.id,
  poolAddress: "pool-1",
  network: "solana",
  baseMint: POLICY.baseMint,
  quoteMint: POLICY.quoteMint,
  dex: "fixture",
  fetchedAt: "2026-01-01T00:00:00.000Z",
  source: "fixture",
};

const DECISION: Decision = {
  id: "decision-1",
  policyId: POLICY.id,
  action: "publish",
  reason: "Fresh corroborated exact-mint fixture observation",
  evidencePointers: ["obs-1"],
  timestamp: "2026-01-01T00:00:00.000Z",
  observationIds: ["obs-1"],
  activePoolAddress: "pool-1",
};

function fixtureBundle(
  overrides: Partial<EvidenceBundle> = {},
): EvidenceBundle {
  return {
    id: "bundle-1",
    policy: POLICY,
    observations: [OBSERVATION],
    decision: DECISION,
    ...overrides,
  };
}

function fixtureReceipt(overrides: Partial<Receipt> = {}): Receipt {
  const bundle = (overrides.evidenceBundle ??
    fixtureBundle()) as EvidenceBundle;
  return {
    id: "receipt-1",
    policyId: POLICY.id,
    decisionId: DECISION.id,
    evidenceBundleId: bundle.id,
    evidenceBundle: bundle,
    evidenceHash: evidenceHash(bundle),
    memoSignature: `5${"2".repeat(87)}`,
    memoStatus: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

interface RpcCall {
  signature: string;
  options: { commitment: "finalized"; maxSupportedTransactionVersion: 0 };
}

class FakeRpc implements SolanaRpc {
  readonly calls: RpcCall[] = [];

  constructor(private readonly handler: () => unknown) {}

  async getTransaction(
    signature: string,
    options: { commitment: "finalized"; maxSupportedTransactionVersion: 0 },
  ): Promise<unknown> {
    this.calls.push({ signature, options });
    return this.handler();
  }
}

interface TransactionOptions {
  base64?: boolean;
  versioned?: boolean;
  failed?: boolean;
  programId?: string;
  inner?: boolean;
  dataOverride?: string;
}

function memoTransaction(
  memo: string,
  options: TransactionOptions = {},
): Record<string, unknown> {
  const data =
    options.dataOverride ??
    (options.base64
      ? Buffer.from(memo, "utf8").toString("base64")
      : encodeBase58(Buffer.from(memo, "utf8")));
  const programId = options.programId ?? MEMO_PROGRAM_ID;
  const meta = {
    err: options.failed ? { InstructionError: [0, { Custom: 1 }] } : null,
    loadedAddresses: options.versioned
      ? { writable: [programId], readonly: [] }
      : { writable: [], readonly: [] },
    ...(options.inner
      ? {
          innerInstructions: [
            {
              index: 0,
              instructions: [{ programIdIndex: 0, accounts: [1], data }],
            },
          ],
        }
      : {}),
  };

  if (options.versioned) {
    return {
      slot: 42,
      blockTime: 1_767_225_600,
      meta,
      transaction: {
        signatures: ["signature"],
        message: {
          header: {
            numRequiredSignatures: 1,
            numReadonlySignedAccounts: 0,
            numReadonlyUnsignedAccounts: 1,
          },
          accountKeys: [
            {
              pubkey: "Signer111111111111111111111111111111111111",
              signer: true,
              writable: true,
              source: "transaction",
            },
          ],
          instructions: [{ programIdIndex: 1, accounts: [0], data }],
        },
      },
    };
  }

  return {
    slot: 42,
    blockTime: 1_767_225_600,
    meta,
    transaction: {
      signatures: ["signature"],
      message: {
        accountKeys: [programId, "Signer111111111111111111111111111111111111"],
        instructions: options.inner
          ? [
              {
                programIdIndex: 1,
                accounts: [0],
                data: encodeBase58(Buffer.from("noop", "utf8")),
              },
            ]
          : [{ programIdIndex: 0, accounts: [1], data }],
      },
    },
  };
}

describe("Solana Memo verification", () => {
  it("recomputes the domain-separated hash and verifies a legacy memo", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash)),
    );
    const service = new MemoService(rpc);
    const result = await service.verify(receipt);

    assert.equal(result.verified, true);
    assert.equal(result.evidenceHashMatches, true);
    assert.equal(result.reason, "verified");
    assert.equal(result.evidenceHash, receipt.evidenceHash);
    assert.equal(result.slot, 42);
    assert.equal(result.commitment, "finalized");
    assert.equal(
      result.explorerUrl,
      `https://explorer.solana.com/tx/${receipt.memoSignature}`,
    );
    assert.equal(rpc.calls.length, 1);
    assert.deepEqual(rpc.calls[0].options, {
      commitment: "finalized",
      maxSupportedTransactionVersion: 0,
    });
  });

  it("independently recomputes the hash rather than trusting the receipt field", async () => {
    const receipt = fixtureReceipt();
    const computed = computeEvidenceHash(receipt.evidenceBundle);
    assert.equal(computed, receipt.evidenceHash);
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash)),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, true);
  });

  it("returns an updated receipt for API serialization without persisting it", async () => {
    const receipt = fixtureReceipt({ memoStatus: "pending" });
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash)),
    );
    const update = await new MemoService(rpc).verifyAndUpdate(receipt);
    assert.equal(update.result.verified, true);
    assert.equal(update.receipt.memoStatus, "verified");
    assert.equal(update.receipt.explorerUrl, update.result.explorerUrl);
    assert.equal(receipt.memoStatus, "pending");
  });

  it("parses versioned account-key objects and loaded addresses", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash), { versioned: true }),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, true);
    assert.equal(result.reason, "verified");
  });

  it("decodes base64 memo instruction data safely", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash), { base64: true }),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, true);
  });

  it("finds memo instructions in inner instructions", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash), { inner: true }),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, true);
  });

  it("rejects a null finalized transaction", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() => null);
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.evidenceHashMatches, true);
    assert.equal(result.reason, "transaction-not-found");
  });

  it("rejects a failed transaction before reading its memo", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash), { failed: true }),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.reason, "transaction-failed");
  });

  it("requires the exact Memo program id", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash), {
        programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHx",
      }),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.reason, "memo-not-found");
  });

  it("requires the exact domain-separated payload", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() =>
      memoTransaction(`reference-steward:evidence:v1:${"0".repeat(64)}`),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.reason, "memo-hash-mismatch");
    assert.equal(
      result.memoPayload,
      `reference-steward:evidence:v1:${"0".repeat(64)}`,
    );
  });

  it("rejects unrelated memo text", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() => memoTransaction("unrelated memo"));
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.reason, "memo-payload-mismatch");
  });

  it("rejects a tampered receipt before calling RPC", async () => {
    const receipt = fixtureReceipt({ evidenceHash: "0".repeat(64) });
    const rpc = new FakeRpc(() =>
      memoTransaction(memoPayload(receipt.evidenceHash)),
    );
    const result = await new MemoService(rpc).verify(receipt);
    assert.equal(result.verified, false);
    assert.equal(result.evidenceHashMatches, false);
    assert.equal(result.reason, "evidence-hash-mismatch");
    assert.equal(rpc.calls.length, 0);
  });

  it("reports missing signature and missing RPC explicitly", async () => {
    const unsigned = fixtureReceipt({ memoSignature: undefined });
    const unsignedResult = await new MemoService(
      new FakeRpc(() => null),
    ).verify(unsigned);
    assert.equal(unsignedResult.reason, "missing-memo-signature");
    assert.equal(unsignedResult.explorerUrl, undefined);

    const noRpc = await new MemoService().verify(fixtureReceipt());
    assert.equal(noRpc.reason, "rpc-not-configured");
    assert.equal(noRpc.verified, false);
  });

  it("turns RPC errors and malformed data into structured failures", async () => {
    const receipt = fixtureReceipt();
    const rpc = new FakeRpc(() => {
      throw new Error("rpc unavailable");
    });
    const errorResult = await new MemoService(rpc).verify(receipt);
    assert.equal(errorResult.reason, "rpc-error");
    assert.equal(errorResult.verified, false);

    const malformed = new FakeRpc(() =>
      memoTransaction("", { dataOverride: "0OIl" }),
    );
    assert.equal(typeof decodeMemoInstructionData("0OIl"), "undefined");
    const malformedResult = await new MemoService(malformed).verify(receipt);
    assert.equal(malformedResult.verified, false);
    assert.equal(malformedResult.reason, "memo-not-found");
  });

  it("handles base58 leading zeros and known vectors", () => {
    assert.equal(
      Buffer.from(decodeBase58("StV1DL6CwTryKyV") ?? []).toString("utf8"),
      "hello world",
    );
    assert.equal(encodeBase58(new Uint8Array([0, 0, 1])), "112");
    assert.equal(decodeMemoInstructionData("not base58 0OIl"), undefined);
  });
});

describe("asynchronous Memo submission", () => {
  it("returns a pending receipt without waiting for the submitter", async () => {
    const receipt = fixtureReceipt({ memoSignature: undefined });
    let resolveSignature: (signature: string) => void = () => undefined;
    const submitted: string[] = [];
    const submitter: MemoSubmitter = {
      submitMemo(message) {
        submitted.push(message);
        return new Promise<string>((resolve) => {
          resolveSignature = resolve;
        });
      },
    };
    const service = new MemoService(undefined, submitter);
    const pending = await service.submit(receipt);

    assert.equal(pending.memoStatus, "pending");
    assert.equal(pending.memoSignature, undefined);
    assert.equal(service.pendingCount(), 1);
    assert.deepEqual(submitted, [memoPayload(receipt.evidenceHash)]);

    resolveSignature("signature-1");
    const settled = await service.flush();
    assert.equal(settled.length, 1);
    assert.equal(settled[0].memoSignature, "signature-1");
    assert.equal(
      settled[0].explorerUrl,
      "https://explorer.solana.com/tx/signature-1",
    );
    assert.equal(service.pendingCount(), 0);
  });

  it("records submitter failures without rejecting the feed path", async () => {
    const receipt = fixtureReceipt();
    const service = new MemoService(undefined, {
      async submitMemo() {
        throw new Error("signer unavailable");
      },
    });
    const pending = await service.submit(receipt);
    assert.equal(pending.memoStatus, "pending");
    const settled = await service.flush();
    assert.equal(settled[0].memoStatus, "not-verified");
    assert.equal(
      service.submissionError(receipt.id)?.message,
      "signer unavailable",
    );
  });

  it("notifies a callback when submission settles", async () => {
    const receipt = fixtureReceipt();
    const observed: string[] = [];
    const service = new MemoService(
      undefined,
      {
        async submitMemo() {
          return "signature-2";
        },
      },
      undefined,
      {
        onSubmitted: (submitted) =>
          observed.push(submitted.memoSignature ?? ""),
      },
    );
    await service.submit(receipt);
    await service.flush();
    assert.deepEqual(observed, ["signature-2"]);
  });

  it("offers an explicit submitAndWait helper for scripts", async () => {
    const receipt = fixtureReceipt({ memoSignature: undefined });
    const service = new MemoService(undefined, {
      async submitMemo() {
        return "signature-3";
      },
    });
    const settled = await service.submitAndWait(receipt);
    assert.equal(settled.memoSignature, "signature-3");
    assert.equal(settled.memoStatus, "pending");
  });

  it("serializes a valid signed Solana Memo transaction and verifies against receipts table", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
    const spki = publicKey.export({ format: "der", type: "spki" });
    const seed = pkcs8.subarray(pkcs8.length - 32);
    const pub = spki.subarray(spki.length - 32);
    const signer = solanaKeypairFromBytes([...seed, ...pub]);
    const blockhash = encodeBase58(new Uint8Array(32).fill(7));
    const message = memoPayload(fixtureReceipt().evidenceHash);
    const txBytes = buildMemoTransactionBytes({
      signer,
      recentBlockhash: blockhash,
      memoText: message,
    });

    assert.equal(txBytes[0], 1);
    const signatureBytes = txBytes.subarray(1, 65);
    const wireMessage = txBytes.subarray(65);
    assert.equal(verify(null, wireMessage, publicKey, signatureBytes), true);
    assert.equal(
      Buffer.from(wireMessage).toString("utf8").includes(message),
      true,
    );

    const store = new PlatformStore({ path: ":memory:" });
    try {
      const receipt = fixtureReceipt({ memoSignature: undefined });
      store.putReceipt(receipt);
      let calls = 0;
      const coordinator = new MemoAnchorCoordinator({
        store,
        cluster: "devnet",
        verifyDelaysMs: [5, 5],
        rpc: {
          async getTransaction() {
            calls += 1;
            if (calls < 2) return null;
            return {
              slot: 444555,
              meta: { err: null },
              transaction: {
                message: {
                  accountKeys: [signer.publicKeyBase58, MEMO_PROGRAM_ID],
                  instructions: [
                    {
                      programIdIndex: 1,
                      accounts: [0],
                      data: encodeBase58(Buffer.from(message, "utf8")),
                    },
                  ],
                },
              },
            };
          },
        },
        submitter: {
          async submitMemo() {
            return `4${"9".repeat(87)}`;
          },
        },
      });

      coordinator.anchorReceipt(receipt);
      await coordinator.memoService.flush();
      for (let attempt = 0; attempt < 25; attempt += 1) {
        if (store.getReceipt(receipt.id)?.memoStatus === "verified") break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const anchored = store.getReceipt(receipt.id);
      assert.equal(anchored?.memoStatus, "verified");
      assert.equal(anchored?.memoSignature, `4${"9".repeat(87)}`);
      assert.equal(
        anchored?.explorerUrl,
        `https://explorer.solana.com/tx/4${"9".repeat(87)}?cluster=devnet`,
      );
      await coordinator.stopAndDrain();
    } finally {
      store.close();
    }
  });
});
