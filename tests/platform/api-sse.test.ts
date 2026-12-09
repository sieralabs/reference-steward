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
import { Observation, Policy, PolicyEngine } from "../../src/platform/types";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");

function policy(): Policy {
  const draft = normalizePolicyInput({
    id: "wsol-usdc",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: ["pool-primary"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    signerPublicKey: publicKey,
    version: 1,
    signature: "pending",
  });
  draft.signature = signPolicyPayload(draft, keys.privateKey);
  return draft;
}

function observation(id: string): Observation {
  return {
    id,
    policyId: "wsol-usdc",
    poolAddress: "pool-primary",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    dex: "fixture",
    fetchedAt: "2026-12-10T00:00:00.000Z",
    source: "fixture",
    candles: [
      {
        timestamp: "2026-12-10T00:00:00.000Z",
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        volume: 1,
        complete: true,
      },
    ],
  };
}

const engine: PolicyEngine = (currentPolicy, _state, observations) => {
  const pool = currentPolicy.approvedPoolAddresses[0];
  return {
    action: "publish",
    reason: "stub publish",
    activePoolAddress: pool,
    evidencePointers: observations.map((item) => item.id),
    observationIds: observations.map((item) => item.id),
    state: {
      status: "live",
      activePoolAddress: pool,
      consecutiveFailures: 0,
      candidateVotes: 0,
    },
  };
};

interface SseConnection {
  text(): string;
  waitFor(needle: string, timeoutMs?: number): Promise<void>;
  close(): void;
}

async function openSse(url: string): Promise<SseConnection> {
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /text\/event-stream/,
  );
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let stopped = false;
  void (async () => {
    try {
      while (!stopped) {
        const result = await reader.read();
        if (result.done) break;
        text += decoder.decode(result.value, { stream: true });
      }
    } catch {
      // Abort expected during cleanup.
    }
  })();

  return {
    text: () => text,
    async waitFor(needle: string, timeoutMs = 3_000): Promise<void> {
      const deadline = Date.now() + timeoutMs;
      while (!text.includes(needle)) {
        if (Date.now() > deadline)
          throw new Error(`timed out waiting for ${needle}; received: ${text}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    close: () => {
      stopped = true;
      controller.abort();
    },
  };
}

describe("SSE feed broadcast", () => {
  let dir: string;
  let store: PlatformStore;
  let server: ApiServer;
  let baseUrl: string;
  let counter: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "steward-sse-"));
    store = new PlatformStore({ path: join(dir, "sse.sqlite") });
    counter = 0;
    server = createApiServer(store, {
      adminToken: "admin-token",
      allowFixtureSigner: true,
      engine,
      heartbeatMs: 40,
      now: () => new Date("2026-12-10T00:00:00.000Z"),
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

  async function registerAndCycle(observationId: string): Promise<void> {
    const registration = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(policy()),
    });
    assert.ok(
      [200, 201].includes(registration.status),
      `registration failed: ${registration.status}`,
    );
    const cycle = await fetch(`${baseUrl}/admin/cycle`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer admin-token",
      },
      body: JSON.stringify({
        policyId: "wsol-usdc",
        observations: [observation(observationId)],
      }),
    });
    assert.equal(cycle.status, 200);
  }

  it("sends the current revision and broadcasts new revisions after connection", async () => {
    await registerAndCycle("obs-1");
    const connection = await openSse(`${baseUrl}/feed/wsol-usdc/events`);
    try {
      await connection.waitFor("event: revision");
      await connection.waitFor('"revision":1');
      assert.match(connection.text(), /data: \{/);

      await registerAndCycle("obs-2");
      await connection.waitFor('"revision":2');
      await connection.waitFor(": heartbeat");
    } finally {
      connection.close();
    }
  });

  it("broadcasts every revision on the global stream", async () => {
    await registerAndCycle("obs-1");
    const connection = await openSse(`${baseUrl}/stream`);
    try {
      await connection.waitFor('"revision":1');
      await registerAndCycle("obs-2");
      await connection.waitFor('"revision":2');
    } finally {
      connection.close();
    }
  });

  it("shuts down cleanly with an open SSE client", async () => {
    await registerAndCycle("obs-1");
    const connection = await openSse(`${baseUrl}/feed/wsol-usdc/events`);
    await connection.waitFor('"revision":1');
    connection.close();
    await server.shutdown();
    assert.equal(store.isClosed, false);
  });
});
