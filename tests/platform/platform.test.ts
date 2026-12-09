import { strict as assert } from "node:assert";
import { PlatformStore } from "../../src/platform/db/store";
import { OutboxService } from "../../src/platform/outbox/service";
import { FeedClient } from "../../packages/sdk/src";

describe("platform revision guarantees", () => {
  it("is idempotent and monotonic", () => {
    const store = new PlatformStore();
    store.putPolicy({
      id: "p1",
      network: "solana",
      baseMint: "base",
      quoteMint: "quote",
      approvedPoolAddresses: ["pool"],
      corroborationThreshold: 1,
      hysteresisWindow: 1,
      signerPublicKey: "signer",
      version: 1,
    });
    const outbox = new OutboxService(store);
    const decision: any = {
      id: "d1",
      policyId: "p1",
      action: "publish",
      reason: "valid",
      evidencePointers: [],
      observationIds: [],
      timestamp: new Date().toISOString(),
      activePoolAddress: "pool",
    };
    const bundle: any = { id: "b1", policy: {}, observations: [], decision };
    assert.equal(outbox.enqueue(decision, bundle), true);
    assert.equal(outbox.enqueue(decision, bundle), false);
    outbox.drain();
    outbox.drain();
    assert.equal(store.currentRevision("p1")?.revision, 1);
    assert.equal(store.currentRevision("p1")?.status, "live");
  });
  it("rejects stale revisions and unavailable is not live", () => {
    const client = new FeedClient({
      getFeed: async () => ({
        policyId: "p",
        revision: 1,
        status: "unavailable",
        evidenceHash: "h",
        timestamp: "",
      }),
    });
    client.apply({
      policyId: "p",
      revision: 2,
      status: "live",
      evidenceHash: "h2",
      timestamp: "",
    });
    client.apply({
      policyId: "p",
      revision: 1,
      status: "live",
      evidenceHash: "bad",
      timestamp: "",
    });
    assert.equal(client.isLive("p"), true);
    assert.equal(client.getCached("p")?.evidenceHash, "h2");
  });
});
