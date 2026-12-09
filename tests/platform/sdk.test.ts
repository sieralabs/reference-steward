import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import {
  FeedClient,
  FeedRefreshError,
  FeedRevision,
  FeedRevisionError,
  FeedTransport,
} from "../../packages/sdk/src";

function revision(overrides: Partial<FeedRevision> = {}): FeedRevision {
  return {
    policyId: "policy-1",
    revision: 1,
    status: "live",
    activePoolAddress: "pool-1",
    evidenceHash: "hash-1",
    decisionId: "decision-1",
    timestamp: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

class FakeTransport implements FeedTransport {
  readonly calls: string[] = [];

  constructor(
    private readonly handler: (policyId: string) => Promise<FeedRevision>,
  ) {}

  async getFeed(policyId: string): Promise<FeedRevision> {
    this.calls.push(policyId);
    return this.handler(policyId);
  }
}

describe("SDK revision guard", () => {
  it("rejects duplicate revisions without changing the cache", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    assert.equal(
      client.apply(revision({ revision: 2, evidenceHash: "hash-2" })).accepted,
      true,
    );

    const duplicate = client.apply(
      revision({ revision: 2, evidenceHash: "tampered" }),
    );
    assert.equal(duplicate.accepted, false);
    assert.equal(duplicate.reason, "duplicate-revision");
    assert.equal(client.getCached("policy-1")?.evidenceHash, "hash-2");
    assert.equal(client.getState("policy-1").revision?.revision, 2);
  });

  it("rejects lower revisions and never moves backwards", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    client.apply(revision({ revision: 3, evidenceHash: "hash-3" }));
    const lower = client.apply(
      revision({ revision: 2, evidenceHash: "hash-2" }),
    );

    assert.equal(lower.accepted, false);
    assert.equal(lower.reason, "lower-revision");
    assert.equal(client.getCached("policy-1")?.revision, 3);
    assert.equal(client.getCached("policy-1")?.evidenceHash, "hash-3");
  });

  it("rejects cross-policy revisions when an expected policy is known", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    assert.throws(
      () => client.apply(revision({ policyId: "policy-2" }), "policy-1"),
      (error: unknown) =>
        error instanceof FeedRevisionError && error.code === "cross-policy",
    );
    assert.equal(client.getCached("policy-1"), undefined);
    assert.equal(client.getCached("policy-2"), undefined);
  });

  it("rejects a bound client applied to another policy", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()), {
      policyId: "policy-1",
    });
    assert.throws(
      () => client.apply(revision({ policyId: "policy-2" })),
      (error: unknown) =>
        error instanceof FeedRevisionError && error.code === "cross-policy",
    );
  });

  it("turns a cross-policy refresh response into an explicit error state", async () => {
    const transport = new FakeTransport(async () =>
      revision({ policyId: "policy-2" }),
    );
    const client = new FeedClient(transport);
    await assert.rejects(
      client.refresh("policy-1"),
      (error: unknown) =>
        error instanceof FeedRevisionError && error.code === "cross-policy",
    );
    assert.equal(client.getState("policy-1").state, "error");
    assert.equal(client.getCached("policy-1"), undefined);
    assert.equal(client.getCached("policy-2"), undefined);
    assert.equal(client.getLiveData("policy-1"), undefined);
  });

  it("rejects malformed revisions before touching the cache", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    assert.throws(
      () => client.apply({ ...revision(), revision: 0 }),
      (error: unknown) =>
        error instanceof FeedRevisionError && error.code === "invalid-revision",
    );
    assert.equal(client.getCached("policy-1"), undefined);
  });
});

describe("SDK availability and cache state", () => {
  it("does not serve cached live data after a newer unavailable revision", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    client.apply(revision({ revision: 1, status: "live" }));
    assert.equal(client.isLive("policy-1"), true);

    client.apply(
      revision({
        revision: 2,
        status: "unavailable",
        activePoolAddress: undefined,
      }),
    );
    const state = client.getState("policy-1");
    assert.equal(state.state, "unavailable");
    assert.equal(state.stale, true);
    assert.equal(state.revision?.revision, 2);
    assert.equal(state.revision?.status, "unavailable");
    assert.equal(state.liveData, undefined);
    assert.equal(client.getLiveData("policy-1"), undefined);
    assert.equal(client.isLive("policy-1"), false);
    assert.equal(client.getCached("policy-1")?.status, "unavailable");
  });

  it("restores live state only after a newer live revision", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    client.apply(revision({ revision: 1, status: "live" }));
    client.apply(revision({ revision: 2, status: "unavailable" }));
    client.apply(
      revision({ revision: 3, status: "live", activePoolAddress: "pool-2" }),
    );

    assert.equal(client.getState("policy-1").state, "live");
    assert.equal(client.getState("policy-1").stale, false);
    assert.equal(client.getLiveData("policy-1")?.activePoolAddress, "pool-2");
  });

  it("does not let a stale live revision revive data after an unavailable revision", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    client.apply(revision({ revision: 1, status: "live" }));
    client.apply(revision({ revision: 2, status: "unavailable" }));

    const stale = client.apply(revision({ revision: 1, status: "live" }));
    assert.equal(stale.accepted, false);
    assert.equal(stale.reason, "lower-revision");
    assert.equal(client.getState("policy-1").state, "unavailable");
    assert.equal(client.getState("policy-1").stale, true);
    assert.equal(client.getLiveData("policy-1"), undefined);
    assert.equal(client.isLive("policy-1"), false);
  });

  it("does not serve cached live data after a failed refresh", async () => {
    let fail = false;
    const transport = new FakeTransport(async () => {
      if (fail) throw new Error("transport down");
      return revision({ revision: 1, status: "live" });
    });
    const client = new FeedClient(transport);
    await client.refresh("policy-1");
    assert.equal(client.isLive("policy-1"), true);

    fail = true;
    await assert.rejects(
      client.refresh("policy-1"),
      (error: unknown) => error instanceof FeedRefreshError,
    );
    const state = client.getState("policy-1");
    assert.equal(state.state, "error");
    assert.equal(state.stale, true);
    assert.equal(state.lastError, "transport down");
    assert.equal(state.liveData, undefined);
    assert.equal(client.getLiveData("policy-1"), undefined);
    assert.equal(client.isLive("policy-1"), false);
    assert.equal(client.getCached("policy-1")?.revision, 1);
  });

  it("clears a transient error when a refresh re-confirms the same revision", async () => {
    let fail = false;
    const transport = new FakeTransport(async () => {
      if (fail) throw new Error("transport down");
      return revision({ revision: 1, status: "live" });
    });
    const client = new FeedClient(transport);
    await client.refresh("policy-1");
    fail = true;
    await assert.rejects(client.refresh("policy-1"));
    fail = false;
    const confirmed = await client.refresh("policy-1");

    assert.equal(confirmed.revision, 1);
    assert.equal(client.getState("policy-1").state, "live");
    assert.equal(client.getState("policy-1").stale, false);
    assert.equal(client.isLive("policy-1"), true);
  });

  it("exposes explicit idle and error states for unknown policies", async () => {
    const client = new FeedClient(
      new FakeTransport(async () => {
        throw new Error("not found");
      }),
    );
    assert.equal(client.getState("missing").state, "idle");
    assert.equal(client.getState("missing").stale, false);
    assert.equal(client.getLiveData("missing"), undefined);

    await assert.rejects(client.refresh("missing"), FeedRefreshError);
    assert.equal(client.getState("missing").state, "error");
    assert.equal(client.getState("missing").stale, false);
    assert.equal(client.getCached("missing"), undefined);
  });

  it("returns defensive copies from the cache", () => {
    const client = new FeedClient(new FakeTransport(async () => revision()));
    client.apply(revision({ revision: 1 }));
    const cached = client.getCached("policy-1");
    assert.ok(cached);
    cached.evidenceHash = "mutated";
    assert.equal(client.getCached("policy-1")?.evidenceHash, "hash-1");
  });
});
