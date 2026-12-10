import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import { PlatformStore } from "../../src/platform/db/store";
import { ReplayResult } from "../../src/platform/replay/service";
import { MemoVerificationResult } from "../../src/platform/solana/memo";
import { Receipt } from "../../src/platform/types";
import { CliDependencies, runCli, sanitizeText } from "../../src/cli/steward";
import {
  checkStore,
  createCliDependencies,
  backendReplayEvaluator,
  FIXTURE_BUNDLE_ID,
  FIXTURE_RECEIPT_ID,
} from "../../src/cli/runtime";
import { ReplayService } from "../../src/platform/replay/service";

function matchResult(bundleId = "bundle-1"): ReplayResult {
  return {
    bundleId,
    status: "match",
    ok: true,
    same: true,
    evidenceHash: "hash",
    recordedEvidenceHash: "hash",
    evidenceHashMatches: true,
    mismatches: [],
    reasons: [],
  };
}

function fixtureReceipt(id = "receipt-1"): Receipt {
  return {
    id,
    policyId: "policy-1",
    decisionId: "decision-1",
    evidenceBundleId: "bundle-1",
    evidenceBundle: {},
    evidenceHash: "hash",
    memoStatus: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function deps(overrides: Partial<CliDependencies> = {}): CliDependencies {
  const store = overrides.store ?? new PlatformStore({ path: ":memory:" });
  return {
    store,
    mode: "fixture",
    check: () => ({
      ok: true,
      mode: "fixture",
      checked: 0,
      failures: [],
      results: [],
    }),
    verify: () => ({
      ok: true,
      mode: "fixture",
      checked: 0,
      failures: [],
      results: [],
    }),
    replay: { replay: () => matchResult() },
    memo: {
      verify: async (): Promise<MemoVerificationResult> => ({
        verified: true,
        evidenceHashMatches: true,
        reason: "verified",
      }),
    },
    captureFixtures: () => ({ bundles: [] }),
    env: {},
    ...overrides,
  };
}

describe("steward CLI commands", () => {
  it("prints usage and exits nonzero when no command is supplied", async () => {
    const result = await runCli([], deps());
    assert.equal(result.exitCode, 2);
    assert.match(result.error ?? "", /Usage: steward/);
  });

  it("exits nonzero for an unknown command", async () => {
    const result = await runCli(["unknown"], deps());
    assert.equal(result.exitCode, 2);
    assert.match(result.error ?? "", /Unknown command/);
  });

  it("runs a successful check with exit code zero", async () => {
    const result = await runCli(["check"], deps());
    assert.equal(result.exitCode, 0);
    assert.equal(JSON.parse(result.output).ok, true);
  });

  it("returns a nonzero exit code when a check reports failures", async () => {
    const result = await runCli(
      ["check"],
      deps({
        check: () => ({
          ok: false,
          mode: "store",
          checked: 1,
          failures: [
            {
              bundleId: "bundle-1",
              status: "mismatch",
              reasons: ["action-mismatch"],
            },
          ],
          results: [],
        }),
      }),
    );
    assert.equal(result.exitCode, 1);
    assert.equal(JSON.parse(result.output).ok, false);
  });

  it("replays a matching bundle with exit code zero and a mismatching bundle with exit code one", async () => {
    const ok = await runCli(["replay", "bundle-1"], deps());
    assert.equal(ok.exitCode, 0);
    assert.equal(JSON.parse(ok.output).result.same, true);

    const mismatch = await runCli(
      ["replay", "bundle-1"],
      deps({
        replay: {
          replay: () => ({
            ...matchResult(),
            ok: false,
            same: false,
            status: "mismatch",
            reasons: ["action-mismatch"],
          }),
        },
      }),
    );
    assert.equal(mismatch.exitCode, 1);
  });

  it("requires a bundle id and a receipt id", async () => {
    assert.equal((await runCli(["replay"], deps())).exitCode, 2);
    assert.equal((await runCli(["receipt"], deps())).exitCode, 2);
  });

  it("returns nonzero for a missing receipt", async () => {
    const result = await runCli(["receipt", "missing"], deps());
    assert.equal(result.exitCode, 1);
    assert.equal(JSON.parse(result.output).error, "receipt-not-found");
  });

  it("returns zero for a verified receipt and nonzero for an unverified receipt", async () => {
    const store = new PlatformStore({ path: ":memory:" });
    store.putReceipt(fixtureReceipt());
    const verified = await runCli(["receipt", "receipt-1"], deps({ store }));
    assert.equal(verified.exitCode, 0);
    assert.equal(JSON.parse(verified.output).result.verified, true);

    const unverified = await runCli(
      ["receipt", "receipt-1"],
      deps({
        store,
        memo: {
          verify: async () => ({
            verified: false,
            evidenceHashMatches: true,
            reason: "memo-hash-mismatch",
          }),
        },
      }),
    );
    assert.equal(unverified.exitCode, 1);
  });

  it("prints fixtures with exit code zero", async () => {
    const result = await runCli(["fixtures"], deps());
    assert.equal(result.exitCode, 0);
    assert.equal(JSON.parse(result.output).ok, true);
  });

  it("sanitizes secrets from command failures", async () => {
    const secret = "super-secret-api-key";
    const env = { SOLANA_RPC_URL: `https://rpc.example/?api-key=${secret}` };
    const result = await runCli(
      ["check"],
      deps({
        env,
        check: () => {
          throw new Error(
            `request failed: https://rpc.example/?api-key=${secret}`,
          );
        },
      }),
    );
    assert.equal(result.exitCode, 1);
    assert.equal((result.error ?? "").includes(secret), false);
    assert.equal((result.error ?? "").includes("rpc.example"), false);
    assert.equal(sanitizeText(`token=${secret}`, env).includes(secret), false);
  });
});

describe("steward CLI runtime", () => {
  it("runs all commands in fixture/no-key mode without network access", async () => {
    const runtime = await createCliDependencies({
      env: { STEWARD_MODE: "fixture" },
    });
    const check = await runCli(["check"], runtime);
    assert.equal(check.exitCode, 0);
    assert.equal(JSON.parse(check.output).result.checked, 1);
    const cycle = JSON.parse(check.output).result.cycle;
    assert.equal(cycle.revisions[0].status, "live");
    assert.equal(
      cycle.revisions[0].activePoolAddress,
      "FixturePool1111111111111111111111111111111",
    );

    const verify = await runCli(["verify"], runtime);
    assert.equal(verify.exitCode, 0);
    assert.equal(JSON.parse(verify.output).result.checked, 2);

    const replay = await runCli(["replay", FIXTURE_BUNDLE_ID], runtime);
    assert.equal(replay.exitCode, 0);
    assert.equal(JSON.parse(replay.output).ok, true);

    const receipt = await runCli(["receipt", FIXTURE_RECEIPT_ID], runtime);
    assert.equal(receipt.exitCode, 0);
    const receiptPayload = JSON.parse(receipt.output);
    assert.equal(receiptPayload.result.verified, true);
    assert.match(
      receiptPayload.result.explorerUrl,
      /^https:\/\/explorer\.solana\.com\/tx\//,
    );

    const fixtures = await runCli(["fixtures"], runtime);
    assert.equal(fixtures.exitCode, 0);
    assert.equal(JSON.parse(fixtures.output).fixtures.bundles.length, 2);
  });

  it("uses a configured real store instead of fixture data", async () => {
    const runtime = await createCliDependencies({
      env: { STEWARD_DB_PATH: ":memory:" },
    });
    assert.equal(runtime.mode, "store");
    const check = await runCli(["check"], runtime);
    assert.equal(check.exitCode, 1);
    assert.match(check.error ?? "", /COINGECKO_API_KEY/);
    const verify = await runCli(["verify"], runtime);
    assert.equal(verify.exitCode, 1);
    assert.equal(JSON.parse(verify.output).result.ok, false);
    assert.equal(JSON.parse(verify.output).result.checked, 0);
    const replay = await runCli(["replay", "missing-bundle"], runtime);
    assert.equal(replay.exitCode, 1);
  });

  it("fails a fixture check if no fixture receipt is available", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const replay = new ReplayService(store, () => {
      throw new Error("must not be called");
    });
    const report = checkStore(store, replay, "fixture");
    assert.equal(report.ok, false);
    assert.equal(report.checked, 0);
  });

  it("reuses the captured receipt snapshot during verification", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const receipt = fixtureReceipt();
    store.putReceipt(receipt);
    let snapshot: readonly Receipt[] | undefined;
    const report = checkStore(
      store,
      {
        replay: (_bundleId, receiptSnapshot) => {
          snapshot = receiptSnapshot;
          return matchResult();
        },
      },
      "fixture",
    );

    assert.equal(report.checked, 1);
    assert.equal(snapshot?.length, 1);
    assert.equal(snapshot?.[0]?.id, receipt.id);
  });

  it("replays from the persisted pre-evaluation state instead of the decision", () => {
    const runtimeState = {
      status: "unavailable" as const,
      consecutiveFailures: 0,
      candidateVotes: 0,
    };
    const policy = {
      id: "policy-1",
      network: "solana",
      baseMint: "base",
      quoteMint: "quote",
      approvedPoolAddresses: ["pool-1"],
      corroborationThreshold: 1,
      hysteresisWindow: 1,
      signerPublicKey: "signer",
      version: 1,
    };
    const observation = {
      id: "observation-1",
      policyId: policy.id,
      poolAddress: "pool-1",
      network: "solana",
      baseMint: policy.baseMint,
      quoteMint: policy.quoteMint,
      dex: "fixture",
      fetchedAt: "2026-01-01T00:00:00.000Z",
      source: "fixture",
      trades: [
        {
          id: "trade-1",
          price: 1,
          volume: 1,
          timestamp: "2026-01-01T00:00:00.000Z",
        },
      ],
      candles: [
        {
          timestamp: "2026-01-01T00:00:00.000Z",
          open: 1,
          high: 1,
          low: 1,
          close: 1,
          volume: 1,
          complete: true,
        },
      ],
    };
    const decision = {
      id: "decision-1",
      policyId: policy.id,
      action: "publish" as const,
      reason: "recorded",
      evidencePointers: [observation.id],
      observationIds: [observation.id],
      activePoolAddress: observation.poolAddress,
      timestamp: "2026-01-01T00:00:00.000Z",
      initialRuntimeState: runtimeState,
    };
    const replayed = backendReplayEvaluator(policy, [observation], {
      timestamp: decision.timestamp,
      recordedDecision: decision,
    });
    assert.equal(replayed.action, "restore");
  });

  it("persists initial runtime state with fixture evidence bundles", async () => {
    const runtime = await createCliDependencies({
      env: { STEWARD_MODE: "fixture" },
    });
    const bundle = runtime.store.getReceipt(FIXTURE_RECEIPT_ID)
      ?.evidenceBundle as { initialRuntimeState?: unknown };
    assert.deepEqual(bundle.initialRuntimeState, {
      status: "unavailable",
      consecutiveFailures: 0,
      candidateVotes: 0,
    });
  });
});
