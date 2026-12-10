import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../../src/platform/api/server";
import { normalizePolicyInput } from "../../src/platform/api/serialization";
import { signPolicyPayload } from "../../src/platform/api/signature";
import { PlatformStore } from "../../src/platform/db/store";
import {
  RevisionBroadcaster,
  SSE_MAX_PENDING_REVISIONS,
} from "../../src/platform/api/sse";
import {
  FeedRevision,
  Observation,
  Policy,
  PolicyEngine,
} from "../../src/platform/types";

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

  it("does not treat the wildcard selector as a policy feed ID", async () => {
    const response = await fetch(`${baseUrl}/feed/*/events`);
    assert.equal(response.status, 404);
    assert.equal(server.listenerCount("error"), 0);
  });
});

function revision(revisionNumber: number): FeedRevision {
  return {
    policyId: "wsol-usdc",
    revision: revisionNumber,
    status: "live",
    evidenceHash: `hash-${revisionNumber}`,
    decisionId: `decision-${revisionNumber}`,
    timestamp: `2026-12-10T00:00:0${revisionNumber}.000Z`,
  };
}

describe("SSE revision ordering", () => {
  it("publishes an unseen CLI revision before a local commit", () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-ordering-"));
    const path = join(dir, "ordering.sqlite");
    const apiStore = new PlatformStore({ path });
    const cliStore = new PlatformStore({ path });
    const delivered: number[] = [];
    const unsubscribe = apiStore.subscribeRevisions((value) =>
      delivered.push(value.revision),
    );
    try {
      cliStore.appendRevision(revision(1));
      apiStore.appendRevision(revision(2));
      assert.deepEqual(delivered, [1, 2]);
    } finally {
      unsubscribe();
      apiStore.close();
      cliStore.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not emit a lower external revision after the snapshot", () => {
    class MockRequest extends EventEmitter {}
    class MockResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      readonly chunks: string[] = [];
      writeHead(): void {}
      flushHeaders(): void {}
      write(chunk: string): boolean {
        this.chunks.push(chunk);
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000);
    const request = new MockRequest();
    const response = new MockResponse();
    broadcaster.add("wsol-usdc", request as never, response as never, [
      revision(2),
    ]);
    broadcaster.broadcast(revision(1));
    broadcaster.broadcast(revision(2));
    assert.equal(response.chunks.join("").match(/event: revision/g)?.length, 1);
    broadcaster.close();
  });

  it("does not retain a client when the initial snapshot fails", () => {
    class FailingRequest extends EventEmitter {}
    class FailingResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      writeHeadStatus?: number;
      writeHead(status: number): void {
        this.writeHeadStatus = status;
      }
      write(): boolean {
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000, 1);
    const response = new FailingResponse();
    assert.throws(
      () =>
        broadcaster.add(
          "*",
          new FailingRequest() as never,
          response as never,
          () => {
            throw new Error("snapshot unavailable");
          },
        ),
      /snapshot unavailable/,
    );
    assert.equal(broadcaster.clientCount, 0);
    assert.equal(response.writeHeadStatus, undefined);
    broadcaster.close();
  });

  it("streams a large initial snapshot without applying the queue limit", () => {
    class SnapshotRequest extends EventEmitter {}

    class SnapshotResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      readonly chunks: string[] = [];
      writeHead(): void {}
      flushHeaders(): void {}
      write(chunk: string): boolean {
        this.chunks.push(chunk);
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000);
    const request = new SnapshotRequest();
    const response = new SnapshotResponse();
    const initial = Array.from(
      { length: SSE_MAX_PENDING_REVISIONS + 1 },
      (_, index) => revision(index + 1),
    );

    broadcaster.add("*", request as never, response as never, initial);

    assert.equal(broadcaster.clientCount, 1);
    assert.equal(
      response.chunks.filter((chunk) => chunk.includes("event: revision"))
        .length,
      initial.length,
    );
    broadcaster.close();
  });

  it("rejects connections after the aggregate admission budget is full", () => {
    class AdmissionRequest extends EventEmitter {}

    class AdmissionResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      writeHeadStatus?: number;
      writeHead(status: number): void {
        this.writeHeadStatus = status;
      }
      flushHeaders(): void {}
      write(): boolean {
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000, 1);
    const firstRequest = new AdmissionRequest();
    const firstResponse = new AdmissionResponse();
    const secondRequest = new AdmissionRequest();
    const secondResponse = new AdmissionResponse();

    assert.equal(
      broadcaster.add(
        "wsol-usdc",
        firstRequest as never,
        firstResponse as never,
      ),
      true,
    );
    assert.equal(
      broadcaster.add(
        "wsol-usdc",
        secondRequest as never,
        secondResponse as never,
      ),
      false,
    );
    assert.equal(broadcaster.clientCount, 1);
    assert.equal(secondResponse.writeHeadStatus, undefined);
    broadcaster.close();
  });

  it("reserves admission capacity for both wildcard and policy streams", () => {
    class ReservedRequest extends EventEmitter {}

    class ReservedResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      writeHead(): void {}
      flushHeaders(): void {}
      write(): boolean {
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
    }

    const wildcardFirst = new RevisionBroadcaster(60_000, 3, 1, 1);
    assert.equal(
      wildcardFirst.add(
        "*",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      true,
    );
    assert.equal(
      wildcardFirst.add(
        "*",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      false,
    );
    assert.equal(
      wildcardFirst.add(
        "wsol-usdc",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      true,
    );
    assert.equal(wildcardFirst.clientCount, 2);
    wildcardFirst.close();

    const policyFirst = new RevisionBroadcaster(60_000, 3, 1, 1);
    assert.equal(
      policyFirst.add(
        "another-policy",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      true,
    );
    assert.equal(
      policyFirst.add(
        "another-policy-2",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      false,
    );
    assert.equal(
      policyFirst.add(
        "*",
        new ReservedRequest() as never,
        new ReservedResponse() as never,
      ),
      true,
    );
    assert.equal(policyFirst.clientCount, 2);
    policyFirst.close();
  });

  it("disconnects a slow wildcard client before its revision queue grows unbounded", () => {
    class SlowRequest extends EventEmitter {}

    class SlowResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      destroyCalls = 0;
      readonly chunks: string[] = [];
      writeHead(): void {}
      flushHeaders(): void {}
      write(chunk: string): boolean {
        this.chunks.push(chunk);
        return !chunk.includes("event: revision");
      }
      end(): void {
        this.writableEnded = true;
      }
      destroy(): void {
        this.destroyCalls++;
        this.destroyed = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000);
    const request = new SlowRequest();
    const response = new SlowResponse();
    broadcaster.add("*", request as never, response as never);
    for (
      let revisionNumber = 1;
      revisionNumber <= SSE_MAX_PENDING_REVISIONS + 2;
      revisionNumber++
    ) {
      broadcaster.broadcast(revision(revisionNumber));
    }

    assert.equal(broadcaster.clientCount, 0);
    assert.equal(response.destroyCalls, 1);
    assert.equal(response.destroyed, true);
    assert.equal(
      response.chunks.filter((chunk) => chunk.includes("event: revision"))
        .length,
      1,
    );
    broadcaster.close();
  });

  it("resumes a backpressured initial snapshot after drain", () => {
    class SnapshotRequest extends EventEmitter {}

    class BackpressuredResponse extends EventEmitter {
      writableEnded = false;
      destroyed = false;
      blocked = true;
      readonly chunks: string[] = [];
      writeHead(): void {}
      flushHeaders(): void {}
      write(chunk: string): boolean {
        this.chunks.push(chunk);
        if (this.blocked) {
          this.blocked = false;
          return false;
        }
        return true;
      }
      end(): void {
        this.writableEnded = true;
      }
      destroy(): void {
        this.destroyed = true;
      }
    }

    const broadcaster = new RevisionBroadcaster(60_000);
    const request = new SnapshotRequest();
    const response = new BackpressuredResponse();
    const initial = [revision(1), revision(2), revision(3)];

    broadcaster.add("*", request as never, response as never, initial);
    assert.equal(
      response.chunks.filter((chunk) => chunk.includes("event: revision"))
        .length,
      0,
    );

    response.emit("drain");

    assert.equal(
      response.chunks.filter((chunk) => chunk.includes("event: revision"))
        .length,
      initial.length,
    );
    broadcaster.close();
  });
});
