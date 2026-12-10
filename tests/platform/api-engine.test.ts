import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../../src/platform/api/server";
import { normalizePolicyInput } from "../../src/platform/api/serialization";
import { signPolicyPayload } from "../../src/platform/api/signature";
import { PlatformStore } from "../../src/platform/db/store";
import { createBackendPolicyEngine } from "../../src/runtime/policy-engine";
import { Observation, Policy } from "../../src/platform/types";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const NOW = "2026-12-10T00:00:00.000Z";

function policy(overrides: Partial<Policy> = {}): Policy {
  const draft = normalizePolicyInput({
    id: "wsol-usdc",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: ["pool-primary"],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
    signerPublicKey: publicKey,
    version: 1,
    signature: "pending",
    ...overrides,
  });
  draft.signature = signPolicyPayload(draft, keys.privateKey);
  return draft;
}

function observation(
  id: string,
  overrides: Partial<Observation> = {},
): Observation {
  return {
    id,
    policyId: "wsol-usdc",
    poolAddress: "pool-primary",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    dex: "fixture",
    fetchedAt: NOW,
    source: "fixture",
    priceUsd: 1.23,
    trades: [{ id: `${id}-trade`, price: 1.23, volume: 1, timestamp: NOW }],
    candles: [
      {
        timestamp: NOW,
        open: 1,
        high: 1.23,
        low: 1,
        close: 1.23,
        volume: 1,
        complete: true,
      },
    ],
    ...overrides,
  };
}

describe("backend policy engine through the API", () => {
  let dir: string;
  let store: PlatformStore;
  let server: ApiServer;
  let baseUrl: string;
  let counter: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "steward-engine-"));
    store = new PlatformStore({ path: join(dir, "engine.sqlite") });
    counter = 0;
    server = createApiServer(store, {
      adminToken: "admin-token",
      engine: createBackendPolicyEngine(),
      now: () => new Date(NOW),
      idFactory: () => `id-${++counter}`,
    });
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once("error", onError);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", onError);
        resolve();
      });
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await server.shutdown();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function cycle(value: Observation): Promise<any> {
    const response = await fetch(`${baseUrl}/admin/cycle`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ policyId: "wsol-usdc", observations: [value] }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }

  it("evaluates observations with backend rules and fails closed", async () => {
    const registration = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(policy()),
    });
    assert.equal(registration.status, 201);

    const restored = await cycle(observation("obs-1"));
    assert.equal(restored.results[0].decision.action, "restore");
    assert.equal(restored.results[0].revision.status, "live");
    assert.equal(
      restored.results[0].revision.activePoolAddress,
      "pool-primary",
    );
    assert.deepEqual(restored.results[0].decision.initialRuntimeState, {
      status: "unavailable",
      consecutiveFailures: 0,
      candidateVotes: 0,
      policyVersion: 1,
    });
    const restoredReceipt = store.getReceiptByDecision(
      restored.results[0].decision.id,
    );
    assert.deepEqual(
      (restoredReceipt?.evidenceBundle as { initialRuntimeState?: unknown })
        ?.initialRuntimeState,
      restored.results[0].decision.initialRuntimeState,
    );

    const wrongMint = await cycle(
      observation("obs-2", {
        baseMint: "wrong-base-mint",
      }),
    );
    assert.equal(wrongMint.results[0].decision.action, "hold");
    assert.equal(wrongMint.results[0].revision.status, "unavailable");
    assert.equal(wrongMint.results[0].revision.activePoolAddress, null);

    const stale = await cycle(
      observation("obs-3", { fetchedAt: "2026-12-01T00:00:00.000Z" }),
    );
    assert.equal(stale.results[0].revision.status, "unavailable");

    const recovered = await cycle(observation("obs-4"));
    assert.equal(recovered.results[0].decision.action, "restore");
    assert.equal(recovered.results[0].revision.status, "live");

    const revisions = store.listRevisions("wsol-usdc");
    assert.deepEqual(
      revisions.map((item) => item.revision),
      [1, 2, 3, 4],
    );
    assert.deepEqual(
      revisions.map((item) => item.status),
      ["live", "unavailable", "unavailable", "live"],
    );
  });

  it("does not let unrelated stale evidence reject a committed live decision", async () => {
    const registration = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(policy()),
    });
    assert.equal(registration.status, 201);

    const restored = await cycle(observation("obs-primary-1"));
    assert.equal(restored.results[0].revision.status, "live");

    const refreshed = await fetch(`${baseUrl}/admin/cycle`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer admin-token",
      },
      body: JSON.stringify({
        policyId: "wsol-usdc",
        observations: [
          observation("obs-primary-2"),
          observation("obs-unrelated-stale", {
            poolAddress: "unapproved-pool",
            fetchedAt: "2026-12-01T00:00:00.000Z",
          }),
        ],
      }),
    });
    assert.equal(refreshed.status, 200);
    const body = await refreshed.json();
    assert.equal(body.ok, true);
    assert.equal(body.drain.errors.length, 0);
    assert.equal(body.results[0].decision.action, "publish");
    assert.equal(body.results[0].revision.status, "live");
    assert.equal(body.results[0].revision.activePoolAddress, "pool-primary");
  });

  it("selects accepted support from another pool but excludes rejected evidence", async () => {
    const registration = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        policy({
          approvedPoolAddresses: ["pool-primary", "pool-support"],
          corroborationThreshold: 2,
        }),
      ),
    });
    assert.equal(registration.status, 201);

    const response = await fetch(`${baseUrl}/admin/cycle`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer admin-token",
      },
      body: JSON.stringify({
        policyId: "wsol-usdc",
        observations: [
          observation("obs-primary", { poolAddress: "pool-primary" }),
          observation("obs-support", { poolAddress: "pool-support" }),
          observation("obs-rejected", {
            poolAddress: "pool-support",
            fetchedAt: "2026-12-01T00:00:00.000Z",
          }),
        ],
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.results[0].decision.action, "restore");
    assert.equal(body.results[0].revision.activePoolAddress, "pool-primary");
    assert.deepEqual(body.results[0].decision.observationIds, [
      "obs-primary",
      "obs-support",
    ]);
    assert.equal(
      body.results[0].decision.observationIds.includes("obs-rejected"),
      false,
    );
  });
});
