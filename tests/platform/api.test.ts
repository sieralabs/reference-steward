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

function policy(version = 1): Policy {
  const draft = normalizePolicyInput({
    id: "wsol-usdc",
    name: "wSOL / USDC",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: ["pool-primary", "pool-fallback"],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    signerPublicKey: publicKey,
    version,
    signature: "pending",
  });
  draft.signature = signPolicyPayload(draft, keys.privateKey);
  return draft;
}

function observation(id = "obs-1"): Observation {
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
    priceUsd: 1.23,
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

function engine(): PolicyEngine {
  return (currentPolicy, _state, observations) => {
    const hold = observations.some((item) => item.id.startsWith("hold"));
    if (hold) {
      return {
        action: "hold",
        reason: "stub hold",
        evidencePointers: observations.map((item) => item.id),
        observationIds: observations.map((item) => item.id),
        state: {
          status: "unavailable",
          consecutiveFailures: 1,
          candidateVotes: 0,
        },
      };
    }
    const pool = currentPolicy.approvedPoolAddresses[0];
    return {
      action: "publish",
      reason: "stub publish",
      activePoolAddress: pool,
      evidencePointers: observations.map((item) => item.id),
      observationIds: observations.map((item) => item.id),
      priceUsd: 1.23,
      state: {
        status: "live",
        activePoolAddress: pool,
        consecutiveFailures: 0,
        candidateVotes: 0,
      },
    };
  };
}

describe("platform API", () => {
  let dir: string;
  let store: PlatformStore;
  let server: ApiServer;
  let baseUrl: string;
  let counter: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "steward-api-"));
    store = new PlatformStore({ path: join(dir, "api.sqlite") });
    counter = 0;
    server = createApiServer(store, {
      adminToken: "admin-token",
      allowFixtureSigner: true,
      fixtureOnly: true,
      engine: engine(),
      heartbeatMs: 50,
      providerStatus: () => ({
        enabled: true,
        name: "coingecko",
        running: false,
        mode: "scheduled",
        status: "waiting-for-next-cycle",
        metadataPollIntervalMs: 60_000,
        evidencePollIntervalMs: 120_000,
        lastMetadataAt: null,
        lastEvidenceAt: null,
        lastError: null,
        lastDecisions: 0,
        rateBudget: null,
      }),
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

  async function getJson(
    path: string,
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const response = await fetch(`${baseUrl}${path}`);
    return {
      status: response.status,
      body: await response.json(),
      headers: response.headers,
    };
  }

  async function postJson(
    path: string,
    body: unknown,
    token?: string,
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: await response.json(),
      headers: response.headers,
    };
  }

  it("serves health and rejects the wrong method", async () => {
    const health = await getJson("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.fixtureOnly, true);
    assert.equal(health.body.database.ok, true);
    assert.equal(health.body.provider.name, "coingecko");
    assert.equal(health.body.provider.mode, "scheduled");
    assert.equal(health.body.provider.status, "waiting-for-next-cycle");
    assert.equal(health.body.provider.metadataPollIntervalMs, 60_000);
    assert.equal(health.body.provider.evidencePollIntervalMs, 120_000);

    const wrong = await fetch(`${baseUrl}/health`, { method: "POST" });
    assert.equal(wrong.status, 405);
    assert.match(wrong.headers.get("allow") ?? "", /GET/);
  });

  it("accepts signed policies, retains versions, and rejects stale versions", async () => {
    assert.deepEqual((await getJson("/policies")).body, []);

    const first = await postJson("/policies", policy(1));
    assert.equal(first.status, 201);
    assert.equal(first.body.version, 1);
    assert.deepEqual(first.body.approvedPools, [
      "pool-primary",
      "pool-fallback",
    ]);
    assert.equal(first.body.signer, publicKey);

    const stale = await postJson("/policies", policy(3));
    assert.equal(stale.status, 409);

    const second = await postJson("/policies", policy(2));
    assert.equal(second.status, 200);
    const versions = await getJson("/policies/wsol-usdc/versions");
    assert.deepEqual(
      versions.body.map((item: any) => item.version),
      [1, 2],
    );

    const repeated = await postJson("/policies", policy(2));
    assert.equal(repeated.status, 200);
    assert.equal((await getJson("/policies")).body.length, 1);

    const old = await postJson("/policies", policy(1));
    assert.equal(old.status, 409);

    const wrongType = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(policy(3)),
    });
    assert.equal(wrongType.status, 415);

    const malformed = await fetch(`${baseUrl}/policies`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(malformed.status, 400);
  });

  it("serves the full feed lifecycle, receipt, lineage, and dry-run simulation", async () => {
    const missing = await getJson("/feed/wsol-usdc");
    assert.equal(missing.status, 404);
    assert.equal(missing.body.status, "unavailable");

    assert.equal((await postJson("/policies", policy(1))).status, 201);
    const cycle = await postJson(
      "/admin/cycle",
      { policyId: "wsol-usdc", observations: [observation()] },
      "admin-token",
    );
    assert.equal(cycle.status, 200);
    assert.equal(cycle.body.ok, true);
    assert.equal(cycle.body.results.length, 1);
    assert.equal(cycle.body.results[0].decision.action, "publish");
    assert.equal(cycle.body.results[0].revision.status, "live");
    assert.equal(cycle.body.results[0].revision.revision, 1);
    assert.equal(
      cycle.body.results[0].revision.activePoolAddress,
      "pool-primary",
    );
    assert.equal(cycle.body.drain.applied, 1);
    assert.equal(store.getPolicyState("wsol-usdc").status, "live");

    const latestReceipt = await getJson("/receipt/latest");
    assert.equal(latestReceipt.status, 200);
    assert.equal(latestReceipt.body.policyId, "wsol-usdc");

    const latestByPolicy = await getJson("/receipt/latest?policyId=wsol-usdc");
    assert.equal(latestByPolicy.status, 200);
    assert.equal(latestByPolicy.body.id, latestReceipt.body.id);

    const missingByPolicy = await getJson("/receipt/latest?policyId=missing");
    assert.equal(missingByPolicy.status, 404);

    const feed = await getJson("/feed/wsol-usdc");
    assert.equal(feed.status, 200);
    assert.equal(feed.body.status, "live");
    assert.equal(feed.body.revision, 1);
    assert.equal(feed.body.activePoolAddress, "pool-primary");
    assert.equal(feed.body.priceUsd, 1.23);
    assert.equal(feed.body.signature, null);
    assert.equal(feed.body.observationId, "obs-1");
    assert.ok(feed.body.decisionId);

    const history = await getJson("/feed/wsol-usdc/history");
    assert.equal(history.status, 200);
    assert.equal(history.body.length, 1);
    assert.equal(history.body[0].action, "publish");
    assert.deepEqual(history.body[0].evidencePointers, ["obs-1"]);

    const fullHistory = await getJson("/feed/wsol-usdc/history?format=full");
    assert.equal(fullHistory.body.revisions.length, 1);
    assert.equal(fullHistory.body.decisions.length, 1);
    assert.equal((await getJson("/feed/wsol-usdc/revisions")).body.length, 1);

    const receiptId = cycle.body.results[0].receiptId;
    const receipt = await getJson(`/receipt/${encodeURIComponent(receiptId)}`);
    assert.equal(receipt.status, 200);
    assert.equal(receipt.body.memoVerified, false);
    assert.equal(
      receipt.body.bundleId,
      `bundle:${cycle.body.results[0].decision.id}`,
    );
    assert.deepEqual(receipt.body.observationIds, ["obs-1"]);

    const lineage = await getJson("/lineage/wsol-usdc");
    assert.equal(lineage.status, 200);
    assert.equal(lineage.body.revision.revision, 1);
    assert.equal(lineage.body.decision.id, cycle.body.results[0].decision.id);
    assert.equal(lineage.body.receipt.id, receiptId);
    assert.equal(lineage.body.observations.length, 1);
    assert.equal((await getJson("/lineage/missing")).status, 404);

    const simulation = await postJson("/policies/wsol-usdc/simulate", {
      observation: observation("sim-obs"),
    });
    assert.equal(simulation.status, 200);
    assert.equal(simulation.body.action, "publish");
    assert.match(simulation.body.id, /^sim:wsol-usdc:/);
    assert.equal((await getJson("/feed/wsol-usdc/history")).body.length, 1);

    const querySimulation = await fetch(
      `${baseUrl}/policies/wsol-usdc/simulate?observation=${encodeURIComponent(JSON.stringify(observation("query-obs")))}`,
      { method: "POST" },
    );
    assert.equal(querySimulation.status, 200);
    assert.equal((await querySimulation.json()).action, "publish");

    const getSimulation = await fetch(
      `${baseUrl}/policies/wsol-usdc/simulate?observation=${encodeURIComponent(JSON.stringify(observation("get-obs")))}`,
    );
    assert.equal(getSimulation.status, 200);

    const wrongMethod = await fetch(`${baseUrl}/policies/wsol-usdc/simulate`, {
      method: "PUT",
    });
    assert.equal(wrongMethod.status, 405);
  });

  it("protects the admin cycle and validates its body", async () => {
    assert.equal(
      (await postJson("/admin/cycle", { observations: [observation()] }))
        .status,
      401,
    );
    assert.equal(
      (
        await postJson(
          "/admin/cycle",
          { observations: [observation()] },
          "wrong-token",
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await postJson(
          "/admin/cycle",
          { observations: [observation()] },
          "admin-token",
        )
      ).status,
      400,
    );

    assert.equal((await postJson("/policies", policy(1))).status, 201);
    const noObservations = await postJson("/admin/cycle", {}, "admin-token");
    assert.equal(noObservations.status, 400);
  });

  it("maps hold to unavailable and keeps revisions monotonic", async () => {
    assert.equal((await postJson("/policies", policy(1))).status, 201);
    const held = await postJson(
      "/admin/cycle",
      { policyId: "wsol-usdc", observations: [observation("hold-1")] },
      "admin-token",
    );
    assert.equal(held.status, 200);
    assert.equal(held.body.results[0].decision.action, "hold");
    assert.equal(held.body.results[0].revision.status, "unavailable");
    assert.equal(held.body.results[0].revision.activePoolAddress, null);

    const feed = await getJson("/feed/wsol-usdc");
    assert.equal(feed.body.status, "unavailable");
    assert.equal(feed.body.activePoolAddress, null);

    const restored = await postJson(
      "/admin/cycle",
      { policyId: "wsol-usdc", observations: [observation("restore-1")] },
      "admin-token",
    );
    assert.equal(restored.body.results[0].revision.revision, 2);
    assert.equal(restored.body.results[0].revision.status, "live");
    const revisions = await getJson("/feed/wsol-usdc/revisions");
    assert.deepEqual(
      revisions.body.map((item: any) => item.revision),
      [1, 2],
    );
    assert.deepEqual(
      (await getJson("/feed/wsol-usdc/history")).body.map(
        (item: any) => item.action,
      ),
      ["hold", "publish"],
    );
  });

  it("returns explicit 404s for unknown API routes", async () => {
    assert.equal((await getJson("/receipt/unknown")).status, 404);
    assert.equal((await getJson("/policies/unknown")).status, 404);
    assert.equal((await getJson("/unknown-route")).status, 404);
  });

  it("serves OpenAPI YAML and LLMs documentation endpoints", async () => {
    const openapiRes = await fetch(`${baseUrl}/openapi.yaml`);
    assert.equal(openapiRes.status, 200);
    assert.match(openapiRes.headers.get("content-type") ?? "", /yaml/);
    const openapiText = await openapiRes.text();
    assert.match(openapiText, /^openapi: 3\.1\.0/m);
    assert.match(openapiText, /ProviderStatus:/);
    assert.match(
      openapiText,
      /name:\n\s+type: string\n\s+enum:\n\s+- coingecko/,
    );
    assert.match(
      openapiText,
      /mode:\n\s+type: string\n\s+enum:\n\s+- scheduled/,
    );
    assert.match(openapiText, /metadataPollIntervalMs:/);
    assert.match(openapiText, /evidencePollIntervalMs:/);
    assert.match(openapiText, /\/feed\/\{id\}:/);
    assert.match(openapiText, /\/policies\/\{id\}\/simulate:/);
    assert.match(openapiText, /requestBody:/);
    assert.match(openapiText, /name: observation\n\s+in: query/);
    assert.match(
      openapiText,
      /SimulationObservation:\n\s+type: object\n\s+required:\n\s+- id\n\s+- baseMint\n\s+- quoteMint\n\s+- poolAddress/,
    );
    assert.match(
      openapiText,
      /description: Requires either a nonempty JSON-encoded observation query parameter or a JSON request body/,
    );
    assert.match(
      openapiText,
      /"400":\n\s+description: Missing or invalid observation input/,
    );
    assert.match(openapiText, /not:\n\s+required:\n\s+- observations/);
    assert.match(openapiText, /must differ from quoteMint after trimming/);
    assert.equal((openapiText.match(/pattern: \\S/g) ?? []).length, 6);
    assert.doesNotMatch(openapiText, /\/feed\/\{id\}\/simulate:/);
    assert.doesNotMatch(openapiText, /\/v1\//);

    const llmsRes = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    assert.match(llmsRes.headers.get("content-type") ?? "", /text\/plain/);
    const llmsText = await llmsRes.text();
    assert.match(llmsText, /# Reference Steward/);
    assert.match(llmsText, /npm install @sieralabssteward\/sdk/);
    assert.match(
      llmsText,
      /new ReferenceStewardClient\(\{ baseUrl: "https:\/\/steward\.sieralabs\.com" \}\)/,
    );
    assert.match(llmsText, /\/openapi\.yaml/);
    assert.match(llmsText, /POST \/policies\/\{id\}\/simulate/);
    assert.doesNotMatch(llmsText, /\/feed\/\{id\}\/simulate/);
    assert.doesNotMatch(llmsText, /\/v1\//);

    const headRes = await fetch(`${baseUrl}/openapi.yaml`, { method: "HEAD" });
    assert.equal(headRes.status, 200);

    const swaggerRes = await fetch(`${baseUrl}/api/docs`);
    assert.equal(swaggerRes.status, 200);
    assert.match(swaggerRes.headers.get("content-type") ?? "", /text\/html/);
    const swaggerHtml = await swaggerRes.text();
    assert.match(swaggerHtml, /SwaggerUIBundle/);
    assert.match(swaggerHtml, /url: "\/api\/docs\/json"/);
    assert.doesNotMatch(swaggerHtml, /\/feed\/\{id\}\/simulate/);

    const openApiJsonRes = await fetch(`${baseUrl}/api/docs/json`);
    assert.equal(openApiJsonRes.status, 200);
    assert.match(
      openApiJsonRes.headers.get("content-type") ?? "",
      /application\/json/,
    );
    const openApiJson = (await openApiJsonRes.json()) as {
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    assert.equal(openApiJson.openapi, "3.0.3");
    assert.ok(openApiJson.paths["/health"]);
    assert.ok(openApiJson.paths["/policies/{id}/simulate"]);
    assert.ok(openApiJson.paths["/api/docs"]);
    assert.ok(openApiJson.paths["/api/docs/json"]);
    assert.equal(openApiJson.paths["/feed/{id}/simulate"], undefined);
    assert.ok(Array.isArray(openApiJson.paths["/feed/{id}"].get.security));
    assert.ok(openApiJson.paths["/policies/{id}/simulate"].post.requestBody);
    assert.ok(openApiJson.paths["/api/dashboard/challenge"].post.requestBody);
    assert.ok(openApiJson.paths["/api/billing/checkout"].post.requestBody);
    assert.ok(openApiJson.paths["/admin/cycle"].post.requestBody);
    assert.equal(
      openApiJson.paths["/api/dashboard/trial"].post.requestBody,
      undefined,
    );
  });
});
