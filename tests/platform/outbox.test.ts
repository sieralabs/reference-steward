import { strict as assert } from "node:assert";
import { PlatformStore } from "../../src/platform/db/store";
import {
  OutboxService,
  OutboxValidationError,
  resolveStatus,
} from "../../src/platform/outbox/service";
import {
  Decision,
  evidenceHash,
  Observation,
  Policy,
} from "../../src/platform/types";

function policy(): Policy {
  return {
    id: "p",
    network: "solana",
    baseMint: "base",
    quoteMint: "quote",
    approvedPoolAddresses: ["pool-a", "pool-b"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    signerPublicKey: "signer",
    version: 1,
  };
}

function decision(
  id: string,
  action: Decision["action"],
  pool?: string,
): Decision {
  return {
    id,
    policyId: "p",
    action,
    reason: `${action} decision`,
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

function observation(
  id: string,
  fetchedAt = "2026-12-10T00:00:00.000Z",
): Observation {
  return {
    id,
    policyId: "p",
    poolAddress: "pool-a",
    network: "solana",
    baseMint: "base",
    quoteMint: "quote",
    dex: "dex",
    fetchedAt,
  };
}

describe("outbox drain", () => {
  it("is idempotent for duplicate enqueue and repeated drains", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const value = decision("d1", "publish", "pool-a");

    assert.equal(outbox.enqueue(value, bundleFor(value)), true);
    assert.equal(outbox.enqueue(value, bundleFor(value)), false);
    outbox.drain();
    outbox.drain();

    assert.equal(store.listRevisions("p").length, 1);
    assert.equal(store.listReceipts().length, 1);
    assert.equal(store.currentRevision("p")?.revision, 1);
    assert.equal(store.outboxStats().pending, 0);
    store.close();
  });

  it("never duplicates revisions for two outbox rows carrying one decision", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const value = decision("d1", "publish", "pool-a");
    const bundle = bundleFor(value);

    store.enqueue({ id: "event-a", eventKey: "p:a", decision: value, bundle });
    store.enqueue({ id: "event-b", eventKey: "p:b", decision: value, bundle });
    const result = outbox.drain();

    assert.equal(result.processed, 2);
    assert.equal(result.applied, 1);
    assert.equal(result.skipped, 1);
    assert.equal(store.listRevisions("p").length, 1);
    assert.equal(store.listReceipts().length, 1);
    assert.equal(store.outboxStats().applied, 2);
    store.close();
  });

  it("maps hold and rollback to unavailable with no active pool", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    for (const value of [
      decision("hold-1", "hold", "pool-a"),
      decision("rollback-1", "rollback", "pool-b"),
    ]) {
      outbox.enqueue(value, bundleFor(value));
      outbox.drain();
    }

    const revisions = store.listRevisions("p");
    assert.deepEqual(
      revisions.map((item) => item.status),
      ["unavailable", "unavailable"],
    );
    assert.deepEqual(
      revisions.map((item) => item.activePoolAddress),
      [undefined, undefined],
    );
    assert.equal(store.currentRevision("p")?.status, "unavailable");
    store.close();
  });

  it("publishes live only with a present approved pool", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const values = [
      decision("missing-pool", "publish"),
      decision("unapproved-pool", "publish", "pool-evil"),
      decision("approved-pool", "publish", "pool-a"),
      decision("switch-pool", "switch", "pool-b"),
    ];
    for (const value of values) {
      outbox.enqueue(value, bundleFor(value));
      outbox.drain();
    }

    const revisions = store.listRevisions("p");
    assert.deepEqual(
      revisions.map((item) => ({
        status: item.status,
        pool: item.activePoolAddress,
      })),
      [
        { status: "unavailable", pool: undefined },
        { status: "unavailable", pool: undefined },
        { status: "live", pool: "pool-a" },
        { status: "live", pool: "pool-b" },
      ],
    );
    store.close();
  });

  it("allows identical duplicate selected observations", () => {
    const store = new PlatformStore();
    store.putPolicy({ ...policy(), maxObservationAgeMs: 60 * 60_000 });
    const outbox = new OutboxService(store);
    const value = {
      ...decision("duplicate-observation", "publish", "pool-a"),
      observationIds: ["obs-1"],
    };
    const first = observation("obs-1");
    outbox.enqueue(value, {
      ...bundleFor(value),
      observations: [first, { ...first }],
    });

    const result = outbox.drain("2026-12-10T00:30:00.000Z");
    assert.equal(result.applied, 1);
    assert.equal(result.errors.length, 0);
    assert.equal(store.counts().observations, 1);
    store.close();
  });

  it("fails closed when a captured metadata deadline expires before publication", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const value = decision("expired-metadata", "publish", "pool-a");
    outbox.enqueue(value, {
      ...bundleFor(value),
      observations: [observation("expired-observation")],
      metadataDeadlineAt: "2026-12-10T00:10:00.000Z",
    });

    const result = outbox.drain("2026-12-10T00:10:00.001Z");
    assert.equal(result.applied, 0);
    assert.match(result.errors[0]?.error ?? "", /expired provider metadata/);
    assert.equal(store.listRevisions("p").length, 1);
    assert.equal(store.currentRevision("p")?.status, "unavailable");
    assert.equal(store.listObservations("p").length, 1);
    assert.equal(store.listDecisions("p").length, 1);
    assert.equal(store.listReceipts().length, 1);
    assert.equal(
      store.listReceipts()[0]?.evidenceBundleId,
      "bundle:expired-metadata",
    );
    assert.equal(store.outboxStats().pending, 0);
    assert.equal(store.counts().pendingOutbox, 0);
    assert.equal(store.outboxStats().rejected, 1);
    assert.equal(
      store.listOutbox()[0]?.rejectionReason,
      result.errors[0]?.error,
    );
    assert.equal(outbox.drain("2026-12-10T00:20:00.000Z").processed, 0);
    store.close();
  });

  it("reuses an existing receipt when retiring expired metadata", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const value = decision("expired-existing-receipt", "publish", "pool-a");
    const bundle = {
      ...bundleFor(value),
      metadataDeadlineAt: "2026-12-10T00:10:00.000Z",
    };
    const createdAt = "2026-12-10T00:01:00.000Z";
    store.putReceipt({
      id: `receipt:${value.id}`,
      policyId: value.policyId,
      decisionId: value.id,
      evidenceBundleId: bundle.id,
      evidenceBundle: bundle,
      evidenceHash: evidenceHash(bundle),
      memoStatus: "pending",
      createdAt,
    });
    outbox.enqueue(value, bundle);

    const result = outbox.drain("2026-12-10T00:10:00.001Z");
    assert.equal(result.errors.length, 1);
    assert.equal(store.listReceipts()[0]?.createdAt, createdAt);
    assert.equal(store.listReceipts().length, 1);
    store.close();
  });

  it("keeps legacy bundles without a metadata deadline publishable", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const value = decision("legacy-bundle", "publish", "pool-a");
    assert.equal(outbox.enqueue(value, bundleFor(value)), true);
    assert.equal(outbox.drain("2026-12-10T00:10:00.000Z").applied, 1);
    store.close();
  });

  it("rejects malformed metadata deadlines before enqueue", () => {
    const store = new PlatformStore();
    const outbox = new OutboxService(store);
    const value = decision("bad-metadata-deadline", "publish", "pool-a");
    assert.throws(
      () =>
        outbox.enqueue(value, {
          ...bundleFor(value),
          metadataDeadlineAt: "not-a-date",
        }),
      /invalid metadataDeadlineAt/,
    );
    store.close();
  });

  it("rejects missing selected observations and conflicting duplicate observations", () => {
    const store = new PlatformStore();
    store.putPolicy({ ...policy(), maxObservationAgeMs: 60 * 60_000 });
    const outbox = new OutboxService(store);

    const missing = {
      ...decision("missing-observation", "publish", "pool-a"),
      observationIds: ["missing"],
    };
    outbox.enqueue(missing, bundleFor(missing));

    const conflicting = {
      ...decision("conflicting-observation", "publish", "pool-a"),
      observationIds: ["obs-2"],
    };
    const first = observation("obs-2");
    outbox.enqueue(conflicting, {
      ...bundleFor(conflicting),
      observations: [first, { ...first, priceUsd: 2 }],
    });

    const result = outbox.drain("2026-12-10T00:30:00.000Z");
    assert.equal(result.applied, 0);
    assert.equal(result.errors.length, 2);
    assert.match(result.errors[0]?.error ?? "", /missing selected evidence/);
    assert.match(result.errors[1]?.error ?? "", /append-only/);
    assert.equal(store.counts().observations, 0);
    store.close();
  });

  it("records invalid events as failures without blocking later work", () => {
    const store = new PlatformStore();
    store.putPolicy(policy());
    const outbox = new OutboxService(store);
    const invalid = {
      ...decision("bad-1", "publish", "pool-a"),
      action: "explode",
    } as unknown as Decision;
    store.enqueue({
      id: "bad-event",
      eventKey: "p:bad",
      decision: invalid,
      bundle: bundleFor(invalid),
    });

    const first = outbox.drain();
    assert.equal(first.errors.length, 1);
    assert.equal(first.errors[0]?.decisionId, "bad-1");
    assert.equal(store.listRevisions("p").length, 0);
    assert.equal(store.outboxStats().failed, 1);
    assert.equal(store.outboxStats().pending, 1);

    const valid = decision("good-1", "publish", "pool-a");
    outbox.enqueue(valid, bundleFor(valid));
    const second = outbox.drain();
    assert.equal(second.applied, 1);
    assert.equal(store.currentRevision("p")?.decisionId, "good-1");
    store.close();
  });

  it("rejects malformed decisions before enqueue", () => {
    const store = new PlatformStore();
    const outbox = new OutboxService(store);
    const invalid = {
      ...decision("bad-1", "publish"),
      action: "unknown",
    } as unknown as Decision;
    assert.throws(
      () => outbox.enqueue(invalid, bundleFor(invalid)),
      OutboxValidationError,
    );
    store.close();
  });

  it("resolves status deterministically for direct callers", () => {
    assert.deepEqual(resolveStatus(decision("h", "hold", "pool-a"), policy()), {
      status: "unavailable",
      activePoolAddress: undefined,
      reason: "hold removes the active pool",
    });
    assert.deepEqual(
      resolveStatus(decision("p", "publish", "pool-a"), policy()),
      {
        status: "live",
        activePoolAddress: "pool-a",
        reason: "publish approved",
      },
    );
  });
});
