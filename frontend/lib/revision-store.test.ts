import { beforeEach, describe, expect, it } from "vitest";
import type { FeedRevision } from "./contracts";
import {
  MonotonicRevisionStore,
  resetRevisionStores,
  revisionStore,
} from "./revision-store";

const revision = (
  number: number,
  policyId = "demo",
  status: FeedRevision["status"] = "live",
): FeedRevision => ({
  policyId,
  revision: number,
  activePoolAddress: "pool",
  status,
  priceUsd: status === "live" ? 1 : null,
  evidenceHash: `hash-${number}`,
  signature: null,
  timestamp: "2026-12-09T15:20:03Z",
  observationId: null,
  decisionId: null,
});

describe("MonotonicRevisionStore", () => {
  beforeEach(() => resetRevisionStores());

  it("accepts increasing revisions and notifies subscribers", () => {
    const store = new MonotonicRevisionStore();
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.snapshot?.revision ?? -1));
    expect(store.apply(revision(4))).toBe(true);
    expect(store.apply(revision(5))).toBe(true);
    expect(seen).toEqual([4, 5]);
    expect(store.getSnapshot()?.revision).toBe(5);
  });

  it("rejects duplicate and lower revisions so stale data cannot render live", () => {
    const store = new MonotonicRevisionStore();
    expect(store.apply(revision(8))).toBe(true);
    expect(store.apply(revision(8))).toBe(false);
    expect(store.apply(revision(7))).toBe(false);
    expect(store.snapshot?.revision).toBe(8);
  });

  it("rejects revisions that belong to another policy", () => {
    const store = new MonotonicRevisionStore();
    expect(store.apply(revision(3, "policy-a"))).toBe(true);
    expect(store.apply(revision(9, "policy-b"))).toBe(false);
    expect(store.snapshot?.policyId).toBe("policy-a");
  });

  it("still stores an unavailable revision but never turns it into live data", () => {
    const store = new MonotonicRevisionStore();
    expect(store.apply(revision(2, "demo", "unavailable"))).toBe(true);
    expect(store.snapshot?.status).toBe("unavailable");
    expect(store.snapshot?.priceUsd).toBeNull();
  });

  it("stops notifying after unsubscribe", () => {
    const store = new MonotonicRevisionStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.apply(revision(1));
    unsubscribe();
    store.apply(revision(2));
    expect(calls).toBe(1);
  });

  it("returns the same store instance for the same policy id", () => {
    expect(revisionStore("shared-policy")).toBe(revisionStore("shared-policy"));
    expect(revisionStore("shared-policy")).not.toBe(
      revisionStore("other-policy"),
    );
  });
});
