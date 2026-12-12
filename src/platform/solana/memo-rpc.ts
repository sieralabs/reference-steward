import {
  createPrivateKey,
  createPublicKey,
  KeyObject,
  sign,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { PlatformStore } from "../db/store";
import { Receipt } from "../types";
import {
  decodeBase58,
  encodeBase58,
  FINALIZED_TRANSACTION_OPTIONS,
  MEMO_PROGRAM_ID,
  MemoService,
  MemoSubmitter,
  SolanaRpc,
} from "./memo";

const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

export interface SolanaKeypairSigner {
  publicKeyBase58: string;
  publicKeyBytes: Uint8Array;
  privateKey: KeyObject;
}

export interface SolanaMemoRpcClient extends SolanaRpc {
  getLatestBlockhash(): Promise<string>;
  sendTransaction(signedBase64: string): Promise<string>;
}

/**
 * Loads a standard 64-byte Solana CLI keypair JSON file into an Ed25519 signer
 * using Node's built-in crypto without external web3 dependencies.
 */
export function loadSolanaKeypairFile(path: string): SolanaKeypairSigner {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  return solanaKeypairFromBytes(parsed);
}

export function solanaKeypairFromBytes(
  secretKeyInput: unknown,
): SolanaKeypairSigner {
  if (
    !Array.isArray(secretKeyInput) ||
    secretKeyInput.length !== 64 ||
    !secretKeyInput.every(
      (byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255,
    )
  ) {
    throw new Error("Solana keypair must be a 64-byte JSON array");
  }
  const raw = Uint8Array.from(secretKeyInput as number[]);
  const seed = raw.subarray(0, 32);
  const expectedPub = raw.subarray(32, 64);
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  const derivedPub = spki.subarray(spki.length - 32);
  if (!Buffer.from(derivedPub).equals(Buffer.from(expectedPub))) {
    throw new Error("Solana keypair public key does not match secret seed");
  }
  return {
    publicKeyBase58: encodeBase58(expectedPub),
    publicKeyBytes: expectedPub,
    privateKey,
  };
}

export function encodeCompactU16(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new Error(`Invalid compact-u16 length: ${value}`);
  }
  const out: number[] = [];
  let rem = value;
  for (;;) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    elem |= 0x80;
    out.push(elem);
  }
  return Uint8Array.from(out);
}

/**
 * Serializes and signs a single-signer Legacy Solana Memo transaction.
 * Accounts: [0] fee payer (writable signer), [1] Memo v2 program (readonly unsigned).
 */
export function buildMemoTransactionBytes(params: {
  signer: SolanaKeypairSigner;
  recentBlockhash: string;
  memoText: string;
}): Uint8Array {
  const blockhashBytes = decodeBase58(params.recentBlockhash);
  if (!blockhashBytes || blockhashBytes.length !== 32) {
    throw new Error("Invalid recentBlockhash for Solana memo transaction");
  }
  const memoProgramBytes = decodeBase58(MEMO_PROGRAM_ID);
  if (!memoProgramBytes || memoProgramBytes.length !== 32) {
    throw new Error("Invalid Memo program id");
  }
  const memoBytes = Buffer.from(params.memoText, "utf8");

  const message = Buffer.concat([
    // Message header: 1 signer, 0 readonly signed, 1 readonly unsigned
    Buffer.from([1, 0, 1]),
    // Static account keys (2)
    Buffer.from(encodeCompactU16(2)),
    Buffer.from(params.signer.publicKeyBytes),
    Buffer.from(memoProgramBytes),
    // Recent blockhash
    Buffer.from(blockhashBytes),
    // Instructions (1)
    Buffer.from(encodeCompactU16(1)),
    // Memo instruction: program index 1, signer account index [0], UTF-8 memo data
    Buffer.from([1]),
    Buffer.from([1, 0]),
    Buffer.from(encodeCompactU16(memoBytes.length)),
    memoBytes,
  ]);

  const signature = sign(null, message, params.signer.privateKey);
  return Buffer.concat([Buffer.from([1]), signature, message]);
}

export function createSolanaMemoRpcClient(
  rpcUrl: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): SolanaMemoRpcClient {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchFn = options.fetchImpl ?? fetch;

  async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          `Solana RPC ${method} failed with HTTP ${response.status}`,
        );
      }
      const json = (await response.json()) as {
        result?: T;
        error?: { code?: number; message?: string };
      };
      if (json.error) {
        throw new Error(
          `Solana RPC ${method} error ${json.error.code ?? ""}: ${json.error.message ?? "unknown error"}`.trim(),
        );
      }
      return json.result as T;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async getLatestBlockhash(): Promise<string> {
      const result = await rpcCall<{ value?: { blockhash?: string } }>(
        "getLatestBlockhash",
        [{ commitment: "finalized" }],
      );
      const blockhash = result?.value?.blockhash;
      if (!blockhash) throw new Error("Solana RPC returned empty blockhash");
      return blockhash;
    },

    async sendTransaction(signedBase64: string): Promise<string> {
      const signature = await rpcCall<string>("sendTransaction", [
        signedBase64,
        { encoding: "base64", preflightCommitment: "confirmed" },
      ]);
      if (typeof signature !== "string" || !signature) {
        throw new Error("Solana RPC returned empty tx signature");
      }
      return signature;
    },

    async getTransaction(
      signature: string,
      txOptions = FINALIZED_TRANSACTION_OPTIONS,
    ): Promise<unknown> {
      return rpcCall<unknown>("getTransaction", [
        signature,
        {
          commitment: txOptions.commitment,
          maxSupportedTransactionVersion:
            txOptions.maxSupportedTransactionVersion,
          encoding: "json",
        },
      ]);
    },
  };
}

export function createSolanaMemoSubmitter(
  client: SolanaMemoRpcClient,
  signer: SolanaKeypairSigner,
): MemoSubmitter {
  let chain: Promise<unknown> = Promise.resolve();
  return {
    submitMemo(message: string): Promise<string> {
      const next = chain.then(async () => {
        const recentBlockhash = await client.getLatestBlockhash();
        const bytes = buildMemoTransactionBytes({
          signer,
          recentBlockhash,
          memoText: message,
        });
        return client.sendTransaction(Buffer.from(bytes).toString("base64"));
      });
      chain = next.catch(() => undefined);
      return next;
    },
  };
}

export interface MemoAnchorLogger {
  info(message: string): void;
  error(message: string): void;
}

export interface MemoAnchorCoordinatorOptions {
  store: PlatformStore;
  rpc: SolanaRpc;
  submitter: MemoSubmitter;
  cluster?: string;
  logger?: MemoAnchorLogger;
  verifyDelaysMs?: number[];
}

/**
 * Anchors evidence receipts onto Solana Devnet via SPL Memo in the background
 * and updates the additive `receipt_anchors` table once finalized.
 */
export class MemoAnchorCoordinator {
  readonly memoService: MemoService;
  private readonly store: PlatformStore;
  private readonly logger?: MemoAnchorLogger;
  private readonly verifyDelaysMs: number[];
  private readonly verifying = new Set<string>();
  private readonly tasks = new Set<Promise<void>>();
  private readonly abortController = new AbortController();
  private stopped = false;

  constructor(options: MemoAnchorCoordinatorOptions) {
    this.store = options.store;
    this.logger = options.logger;
    this.verifyDelaysMs = options.verifyDelaysMs ?? [
      3_000, 5_000, 8_000, 12_000, 15_000,
    ];
    this.memoService = new MemoService(options.rpc, options.submitter, {
      cluster: options.cluster,
      onSubmitted: (submitted) => {
        if (!submitted.memoSignature || !submitted.explorerUrl) return;
        this.store.putReceiptAnchor({
          receiptId: submitted.id,
          memoSignature: submitted.memoSignature,
          memoStatus: "pending",
          explorerUrl: submitted.explorerUrl,
          updatedAt: new Date().toISOString(),
        });
        this.logger?.info(
          `solana memo submitted for ${submitted.id}: ${submitted.memoSignature}`,
        );
        this.scheduleVerification(submitted);
      },
      onSubmissionError: (receipt, error) => {
        this.logger?.error(
          `solana memo submission failed for ${receipt.id}: ${error.message}`,
        );
      },
    });
  }

  anchorReceipt(receipt: Receipt): void {
    if (this.stopped) return;
    const existing = this.store.getReceiptAnchor(receipt.id);
    if (existing?.memoStatus === "verified") return;
    if (existing?.memoSignature && existing.memoStatus === "pending") {
      this.scheduleVerification({
        ...receipt,
        memoSignature: existing.memoSignature,
        explorerUrl: existing.explorerUrl,
        memoStatus: "pending",
      });
      return;
    }
    this.memoService.submitInBackground(receipt);
  }

  anchorLatestPolicies(): void {
    if (this.stopped) return;
    for (const policy of this.store.listPolicies()) {
      const current = this.store.currentRevision(policy.id);
      if (!current) continue;
      const receipt =
        this.store.getReceiptByDecision(current.decisionId) ??
        this.store.getReceipt(`receipt:${current.decisionId}`);
      if (receipt) this.anchorReceipt(receipt);
    }
  }

  private scheduleVerification(receipt: Receipt): void {
    if (
      this.stopped ||
      !receipt.memoSignature ||
      this.verifying.has(receipt.id)
    ) {
      return;
    }
    this.verifying.add(receipt.id);
    const task = this.pollVerification(receipt).finally(() => {
      this.verifying.delete(receipt.id);
      this.tasks.delete(task);
    });
    this.tasks.add(task);
  }

  private async pollVerification(receipt: Receipt): Promise<void> {
    for (const delayMs of this.verifyDelaysMs) {
      if (this.stopped) return;
      const slept = await waitWithAbort(delayMs, this.abortController.signal);
      if (!slept || this.stopped) return;
      try {
        const result = await this.memoService.verify(receipt);
        if (result.verified && receipt.memoSignature) {
          const now = new Date().toISOString();
          this.store.putReceiptAnchor({
            receiptId: receipt.id,
            memoSignature: receipt.memoSignature,
            memoStatus: "verified",
            explorerUrl: result.explorerUrl ?? receipt.explorerUrl ?? "",
            slot: result.slot,
            verifiedAt: now,
            updatedAt: now,
          });
          this.logger?.info(
            `solana memo finalized for ${receipt.id} (slot ${result.slot ?? "?"})`,
          );
          return;
        }
      } catch (error) {
        this.logger?.error(
          `solana memo verification error for ${receipt.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  async stopAndDrain(): Promise<void> {
    this.stopped = true;
    this.abortController.abort();
    await this.memoService.flush();
    await Promise.all([...this.tasks]);
  }
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
