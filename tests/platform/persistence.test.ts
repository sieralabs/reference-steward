import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { appliedMigrationVersions } from "../../src/platform/db/schema";
import {
  AppendOnlyViolationError,
  PlatformStore,
  PolicyVersionConflictError,
} from "../../src/platform/db/store";
import { OutboxService } from "../../src/platform/outbox/service";
import { Decision, Policy } from "../../src/platform/types";

function tempPath(): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "steward-persistence-"));
  return { dir, path: join(dir, "steward.sqlite") };
}

function policy(version = 1): Policy {
  return {
    id: "wsol-usdc",
    name: "wSOL / USDC",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: ["pool-primary", "pool-fallback"],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    signerPublicKey: "signer",
    signature: "signature",
    version,
  };
}

function decision(
  id: string,
  action: Decision["action"],
  pool?: string,
): Decision {
  return {
    id,
    policyId: "wsol-usdc",
    action,
    reason: `${action} test decision`,
    evidencePointers: [],
    observationIds: [],
    timestamp: "2026-12-10T00:00:00.000Z",
    ...(pool ? { activePoolAddress: pool } : {}),
  };
}

function bundleFor(value: Decision) {
  return {
    id: `bundle:${value.id}`,
    policy: policy(),
    observations: [],
    decision: value,
  };
}

describe("SQLite persistence", () => {
  it("survives restart and keeps per-policy revisions monotonic", () => {
    const { dir, path } = tempPath();
    try {
      const first = new PlatformStore({ path });
      first.putPolicy(policy());
      first.putObservation({
        id: "obs-1",
        policyId: "wsol-usdc",
        poolAddress: "pool-primary",
        network: "solana",
        baseMint: policy().baseMint,
        quoteMint: policy().quoteMint,
        dex: "fixture",
        fetchedAt: "2026-12-10T00:00:00.000Z",
      });
      const outbox = new OutboxService(first);
      outbox.enqueue(
        decision("dec-1", "publish", "pool-primary"),
        bundleFor(decision("dec-1", "publish", "pool-primary")),
      );
      outbox.drain();
      assert.equal(first.currentRevision("wsol-usdc")?.revision, 1);
      first.close();

      const second = new PlatformStore({ path });
      assert.equal(second.getPolicy("wsol-usdc")?.version, 1);
      assert.equal(second.getObservation("obs-1")?.poolAddress, "pool-primary");
      assert.equal(second.currentRevision("wsol-usdc")?.status, "live");
      assert.equal(second.getHistory("wsol-usdc").decisions.length, 1);
      assert.equal(second.listReceipts().length, 1);

      const recovered = new OutboxService(second);
      recovered.enqueue(
        decision("dec-2", "switch", "pool-fallback"),
        bundleFor(decision("dec-2", "switch", "pool-fallback")),
      );
      recovered.drain();
      assert.equal(second.currentRevision("wsol-usdc")?.revision, 2);
      second.close();

      const third = new PlatformStore({ path });
      assert.equal(third.currentRevision("wsol-usdc")?.revision, 2);
      assert.deepEqual(
        third.getHistory("wsol-usdc").revisions.map((item) => item.revision),
        [1, 2],
      );
      third.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses WAL, foreign keys, migrations, and append-only triggers", () => {
    const { dir, path } = tempPath();
    const store = new PlatformStore({ path });
    try {
      store.putObservation({
        id: "obs-trigger",
        policyId: "wsol-usdc",
        poolAddress: "pool-primary",
        network: "solana",
        baseMint: "base",
        quoteMint: "quote",
        dex: "fixture",
        fetchedAt: "2026-12-10T00:00:00.000Z",
      });
      const observer = new Database(path);
      try {
        const journal = observer.pragma("journal_mode") as Array<{
          journal_mode: string;
        }>;
        assert.equal(journal[0]?.journal_mode, "wal");
        assert.deepEqual(
          appliedMigrationVersions(observer),
          [1, 2, 3, 4, 5, 6],
        );
        assert.throws(
          () => observer.prepare("UPDATE observations SET body = ?").run("{}"),
          /append-only/,
        );
      } finally {
        observer.close();
      }

      assert.throws(
        () =>
          store.putPolicyState("missing-policy", {
            status: "live",
            activePoolAddress: "pool",
            consecutiveFailures: 0,
            candidateVotes: 0,
          }),
        /FOREIGN KEY/,
      );
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("retains policy versions and rejects version rewrites", () => {
    const { dir, path } = tempPath();
    const store = new PlatformStore({ path });
    try {
      store.putPolicy(policy(1));
      store.putPolicy({ ...policy(2), corroborationThreshold: 2 });
      assert.deepEqual(
        store.getPolicyVersions("wsol-usdc").map((item) => item.version),
        [1, 2],
      );
      assert.equal(store.getPolicy("wsol-usdc")?.version, 2);
      assert.equal(
        store.getPolicyVersion("wsol-usdc", 1)?.corroborationThreshold,
        1,
      );

      assert.throws(
        () => store.putPolicy(policy(1)),
        PolicyVersionConflictError,
      );
      assert.doesNotThrow(() =>
        store.putPolicy({ ...policy(2), corroborationThreshold: 2 }),
      );
      assert.throws(
        () => store.putPolicy({ ...policy(2), corroborationThreshold: 3 }),
        PolicyVersionConflictError,
      );
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps observations and decisions append-only", () => {
    const { dir, path } = tempPath();
    const store = new PlatformStore({ path });
    try {
      const observation = {
        id: "obs-1",
        policyId: "wsol-usdc",
        poolAddress: "pool-primary",
        network: "solana",
        baseMint: "base",
        quoteMint: "quote",
        dex: "fixture",
        fetchedAt: "2026-12-10T00:00:00.000Z",
      };
      assert.equal(store.putObservation(observation), true);
      assert.equal(store.putObservation(observation), false);
      assert.throws(
        () =>
          store.putObservation({ ...observation, poolAddress: "pool-other" }),
        AppendOnlyViolationError,
      );

      const first = decision("dec-1", "hold");
      assert.equal(store.putDecision(first), true);
      assert.equal(store.putDecision(first), false);
      assert.throws(
        () => store.putDecision({ ...first, reason: "changed" }),
        AppendOnlyViolationError,
      );
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("scopes identical observation ids by policy", () => {
    const store = new PlatformStore({ path: ":memory:" });
    try {
      const first = {
        id: "shared-observation",
        policyId: "wsol-usdc",
        poolAddress: "pool-primary",
        network: "solana",
        baseMint: "base",
        quoteMint: "quote",
        dex: "fixture",
        fetchedAt: "2026-12-10T00:00:00.000Z",
      };
      const second = { ...first, policyId: "other-policy" };
      assert.equal(store.putObservation(first), true);
      assert.equal(store.putObservation(second), true);
      assert.equal(store.listObservations("wsol-usdc").length, 1);
      assert.equal(store.listObservations("other-policy").length, 1);
      assert.throws(
        () => store.putObservation({ ...first, poolAddress: "pool-other" }),
        AppendOnlyViolationError,
      );
    } finally {
      store.close();
    }
  });

  it("rejects a receipt conflict through either receipt id or decision id", () => {
    const store = new PlatformStore({ path: ":memory:" });
    try {
      const base = {
        id: "receipt-a",
        policyId: "wsol-usdc",
        decisionId: "decision-a",
        evidenceBundleId: "bundle-a",
        evidenceBundle: {},
        evidenceHash: "hash-a",
        memoStatus: "pending" as const,
        createdAt: "2026-12-10T00:00:00.000Z",
      };
      store.putReceipt(base);
      assert.throws(
        () => store.putReceipt({ ...base, evidenceHash: "hash-b" }),
        AppendOnlyViolationError,
      );
      assert.throws(
        () => store.putReceipt({ ...base, id: "receipt-b" }),
        AppendOnlyViolationError,
      );
    } finally {
      store.close();
    }
  });

  it("persists the provider rate ledger across restarts", () => {
    const { dir, path } = tempPath();
    const now = Date.parse("2026-12-10T00:00:00.000Z");
    const first = new PlatformStore({ path });
    first.recordProviderCall("/coins/markets", now - 1_000);
    first.recordProviderCall("/coins/markets", now - 2_000);
    first.recordProviderCall("/coins/markets", now - 10 * 24 * 60 * 60 * 1000);
    first.close();

    const second = new PlatformStore({ path });
    try {
      assert.deepEqual(second.rateBudget(now, 60 * 60 * 1000, 10), {
        used: 2,
        remaining: 8,
      });
    } finally {
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists policy runtime state used by the policy engine", () => {
    const { dir, path } = tempPath();
    const first = new PlatformStore({ path });
    first.putPolicy(policy());
    first.putPolicyState("wsol-usdc", {
      status: "live",
      activePoolAddress: "pool-primary",
      consecutiveFailures: 0,
      candidatePoolAddress: "pool-fallback",
      candidateVotes: 1,
    });
    first.close();

    const second = new PlatformStore({ path });
    try {
      assert.deepEqual(second.getPolicyState("wsol-usdc"), {
        status: "live",
        activePoolAddress: "pool-primary",
        consecutiveFailures: 0,
        candidatePoolAddress: "pool-fallback",
        candidateVotes: 1,
      });
    } finally {
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
