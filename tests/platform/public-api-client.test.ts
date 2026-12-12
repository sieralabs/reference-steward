import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, vi } from "vitest";
import {
  HealthResponse,
  ReferenceStewardApiError,
  ReferenceStewardClient,
} from "../../packages/sdk/src";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  redirect?: RequestRedirect;
  body?: string;
}

function mockFetch(payload: unknown, status = 200) {
  const calls: RecordedRequest[] = [];
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      redirect: init?.redirect,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? "OK" : "Not Found",
      text: async () => JSON.stringify(payload),
    } as Response;
  });
  return { calls, fetchMock: fetchMock as unknown as typeof fetch };
}

describe("ReferenceStewardClient public API", () => {
  it("keeps the SDK package publish-ready for npm", () => {
    const packagePath = join(process.cwd(), "packages/sdk/package.json");
    const packageJson = JSON.parse(readFileSync(packagePath, "utf8")) as {
      private?: boolean;
      license?: string;
      publishConfig?: { access?: string };
      repository?: { url?: string; directory?: string };
      homepage?: string;
      keywords?: string[];
    };

    assert.equal(packageJson.private, undefined);
    assert.equal(packageJson.license, "MIT");
    assert.equal(packageJson.publishConfig?.access, "public");
    assert.equal(
      packageJson.repository?.url,
      "git+https://github.com/sieralabs/reference-steward.git",
    );
    assert.equal(packageJson.repository?.directory, "packages/sdk");
    assert.equal(packageJson.homepage, "https://steward.sieralabs.com/sdk-mcp");
    assert.ok(packageJson.keywords?.includes("reference-steward"));
    assert.equal(existsSync(join(process.cwd(), "packages/sdk/LICENSE")), true);
  });

  it("calls health on the live default host", async () => {
    const { calls, fetchMock } = mockFetch({ ok: true, status: "ok" });
    const client = new ReferenceStewardClient({ fetch: fetchMock });

    assert.deepEqual(await client.health(), { ok: true, status: "ok" });
    assert.equal(calls[0]?.url, "https://steward.sieralabs.com/health");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.headers.accept, "application/json");
    assert.equal(calls[0]?.redirect, "error");
  });

  it("lists signed feed policies with an optional API key", async () => {
    const { calls, fetchMock } = mockFetch([]);
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test/",
      apiKey: "stwd_live_test",
      fetch: fetchMock,
    });

    assert.deepEqual(await client.listFeeds(), []);
    assert.equal(calls[0]?.url, "https://example.test/policies");
    assert.equal(calls[0]?.headers["x-api-key"], "stwd_live_test");
  });

  it("fetches feed detail and encodes the policy id", async () => {
    const { calls, fetchMock } = mockFetch({ policyId: "w SOL/usdc" });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    assert.deepEqual(await client.getFeed("w SOL/usdc"), {
      policyId: "w SOL/usdc",
    });
    assert.equal(calls[0]?.url, "https://example.test/feed/w%20SOL%2Fusdc");
  });

  it("fetches the latest receipt with an optional policy filter", async () => {
    const { calls, fetchMock } = mockFetch({
      id: "receipt:decision",
      policyId: "wsol-usdc",
    });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    assert.deepEqual(await client.latestReceipt("wsol-usdc"), {
      id: "receipt:decision",
      policyId: "wsol-usdc",
    });
    assert.equal(
      calls[0]?.url,
      "https://example.test/receipt/latest?policyId=wsol-usdc",
    );
  });

  it("rejects blank scoped receipt filters before sending a request", async () => {
    const { calls, fetchMock } = mockFetch({ id: "receipt:global" });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    await assert.rejects(
      () => client.latestReceipt("   "),
      /policyId must be non-empty/,
    );
    assert.equal(calls.length, 0);
  });

  it("rejects a scoped receipt returned for another policy", async () => {
    const { fetchMock } = mockFetch({
      id: "receipt:global",
      policyId: "another-policy",
    });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    await assert.rejects(
      () => client.latestReceipt("wsol-usdc"),
      /receipt policy mismatch/,
    );
  });

  it("posts simulator dry-runs to the implemented policies route", async () => {
    const { calls, fetchMock } = mockFetch({ action: "hold" });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });
    const observation = {
      id: "obs-1",
      network: "solana",
      baseMint: "base",
      quoteMint: "quote",
      poolAddress: "pool",
      priceUsd: 1,
      completeCandles: 2,
    };

    assert.deepEqual(await client.simulate("wsol-usdc", observation), {
      action: "hold",
    });
    assert.equal(
      calls[0]?.url,
      "https://example.test/policies/wsol-usdc/simulate",
    );
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "null"), {
      observations: [observation],
    });
  });

  it("raises a typed API error with the response body", async () => {
    const { fetchMock } = mockFetch({ error: "feed unavailable" }, 404);
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    await assert.rejects(
      () => client.getFeed("missing"),
      (error: unknown) =>
        error instanceof ReferenceStewardApiError &&
        error.status === 404 &&
        typeof error.body === "object" &&
        error.body !== null &&
        (error.body as { error?: string }).error === "feed unavailable",
    );
  });

  it("keeps the HTTP status for non-JSON error bodies", async () => {
    const fetchMock = vi.fn(async () => {
      return {
        ok: false,
        status: 502,
        statusText: "Bad Gateway",
        text: async () => "upstream unavailable",
      } as Response;
    }) as unknown as typeof fetch;
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    await assert.rejects(
      () => client.health(),
      (error: unknown) =>
        error instanceof ReferenceStewardApiError &&
        error.status === 502 &&
        error.body === "upstream unavailable",
    );
  });

  it("sends only one API key header when custom casing is present", async () => {
    const { calls, fetchMock } = mockFetch([]);
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      apiKey: "stwd_live_test",
      headers: { "X-API-Key": "stwd_live_test" },
      fetch: fetchMock,
    });

    await client.listFeeds();
    assert.equal(calls[0]?.headers["x-api-key"], "stwd_live_test");
    assert.equal(calls[0]?.headers["X-API-Key"], undefined);
  });

  it("refuses to send an API key over plain HTTP", () => {
    assert.throws(
      () =>
        new ReferenceStewardClient({
          baseUrl: "http://example.test",
          apiKey: "stwd_live_test",
        }),
      /HTTPS baseUrl/,
    );
  });

  it("refuses plain HTTP when credentials are only in custom headers", () => {
    const credentialHeaders: Record<string, string>[] = [
      { "X-API-Key": "stwd_live_test" },
      { authorization: "Bearer stwd_live_test" },
    ];
    for (const headers of credentialHeaders) {
      assert.throws(
        () =>
          new ReferenceStewardClient({
            baseUrl: "http://example.test",
            headers,
          }),
        /HTTPS baseUrl/,
      );
    }
  });

  it("allows keyless local HTTP clients", async () => {
    const { calls, fetchMock } = mockFetch({ ok: true });
    const client = new ReferenceStewardClient({
      baseUrl: "http://localhost:3000",
      fetch: fetchMock,
    });

    assert.deepEqual(await client.health(), { ok: true });
    assert.equal(calls[0]?.url, "http://localhost:3000/health");
  });

  it("invokes fetch without the client as receiver", async () => {
    let receiver: unknown = "not-called";
    const fetchMock = async function (this: unknown): Promise<Response> {
      receiver = this;
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => "{}",
      } as Response;
    } as unknown as typeof fetch;
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    await client.health();
    assert.equal(receiver, undefined);
  });

  it("accepts degraded health without counts or ingestion details", async () => {
    const degraded: HealthResponse = {
      ok: false,
      status: "degraded",
      fixtureOnly: false,
      frontend: null,
      version: "0.1.0",
      uptimeSeconds: 1,
      database: { ok: false, engine: "sqlite" },
      provider: { enabled: false },
      timestamp: "2026-01-01T00:00:00.000Z",
    };
    const { fetchMock } = mockFetch(degraded);
    const client = new ReferenceStewardClient({ fetch: fetchMock });

    assert.deepEqual(await client.health(), degraded);
  });
});
