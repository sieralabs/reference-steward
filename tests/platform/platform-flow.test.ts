import { strict as assert } from "node:assert";
import { PlatformStore } from "../../src/platform/db/store";
import { OutboxService } from "../../src/platform/outbox/service";

describe("platform flow", () => {
  it("serves only agent-approved revisions through the lifecycle", () => {
    const store = new PlatformStore();
    store.putPolicy({
      id: "p",
      network: "solana",
      baseMint: "base",
      quoteMint: "quote",
      approvedPoolAddresses: ["primary", "fallback"],
      corroborationThreshold: 1,
      hysteresisWindow: 1,
      signerPublicKey: "signer",
      version: 1,
    });
    const outbox = new OutboxService(store);
    for (const [id, action, pool] of [
      ["d1", "publish", "primary"],
      ["d2", "switch", "fallback"],
      ["d3", "hold", undefined],
      ["d4", "restore", "fallback"],
    ] as const) {
      const decision: any = {
        id,
        policyId: "p",
        action,
        reason: action,
        evidencePointers: [],
        observationIds: [],
        timestamp: new Date().toISOString(),
        activePoolAddress: pool,
      };
      outbox.enqueue(decision, {
        id: `b-${id}`,
        policy: {},
        observations: [],
        decision,
      } as any);
      outbox.drain();
    }
    assert.deepEqual(
      store.getHistory("p").revisions.map((r) => r.revision),
      [1, 2, 3, 4],
    );
    assert.equal(store.currentRevision("p")?.status, "live");
    assert.equal(store.currentRevision("p")?.activePoolAddress, "fallback");
  });
});
