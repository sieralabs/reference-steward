import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlatformStore } from "../../src/platform/db/store";
import { OutboxService } from "../../src/platform/outbox/service";
import { Decision, Policy } from "../../src/platform/types";

const POLICY: Policy = {
  id: "p",
  network: "solana",
  baseMint: "base",
  quoteMint: "quote",
  approvedPoolAddresses: ["pool-a"],
  corroborationThreshold: 1,
  hysteresisWindow: 1,
  signerPublicKey: "signer",
  version: 1,
};

const DECISION: Decision = {
  id: "d1",
  policyId: "p",
  action: "publish",
  reason: "publish after restart",
  evidencePointers: [],
  observationIds: [],
  timestamp: "2026-12-10T00:00:00.000Z",
  activePoolAddress: "pool-a",
};

describe("outbox restart recovery", () => {
  it("drains queued work once after reopen and stays idempotent", () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-outbox-"));
    const path = join(dir, "outbox.sqlite");
    try {
      const first = new PlatformStore({ path });
      first.putPolicy(POLICY);
      const outbox = new OutboxService(first);
      assert.equal(
        outbox.enqueue(DECISION, {
          id: "bundle:d1",
          policy: POLICY,
          observations: [],
          decision: DECISION,
        }),
        true,
      );
      // Close before draining: the event must survive in SQLite.
      first.close();

      const second = new PlatformStore({ path });
      const recovered = new OutboxService(second);
      const result = recovered.drain();
      assert.equal(result.applied, 1);
      assert.equal(second.currentRevision("p")?.revision, 1);
      assert.equal(second.listReceipts().length, 1);
      second.close();

      const third = new PlatformStore({ path });
      const again = new OutboxService(third);
      const repeated = again.drain();
      assert.equal(repeated.processed, 0);
      assert.equal(third.listRevisions("p").length, 1);
      assert.equal(third.listReceipts().length, 1);
      assert.equal(third.outboxStats().applied, 1);
      third.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails closed when recovered live work has an expired metadata deadline", () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-outbox-deadline-"));
    const path = join(dir, "outbox.sqlite");
    try {
      const first = new PlatformStore({ path });
      first.putPolicy(POLICY);
      const outbox = new OutboxService(first);
      outbox.enqueue(DECISION, {
        id: "bundle:d1-deadline",
        policy: POLICY,
        observations: [],
        decision: DECISION,
        metadataDeadlineAt: "2026-12-10T00:10:00.000Z",
      });
      first.close();

      const recovered = new PlatformStore({ path });
      const result = new OutboxService(recovered).drain(
        "2026-12-10T00:10:00.001Z",
      );
      assert.equal(result.applied, 0);
      assert.match(result.errors[0]?.error ?? "", /expired provider metadata/);
      assert.equal(recovered.listRevisions("p").length, 1);
      assert.equal(recovered.currentRevision("p")?.status, "unavailable");
      assert.equal(recovered.outboxStats().pending, 0);
      assert.equal(recovered.outboxStats().rejected, 1);
      assert.equal(new OutboxService(recovered).drain().processed, 0);
      recovered.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
