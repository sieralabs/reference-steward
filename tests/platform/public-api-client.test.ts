import { strict as assert } from "node:assert";
import { describe, it, vi } from "vitest";
import {
  ReferenceStewardApiError,
  ReferenceStewardClient,
} from "../../packages/sdk/src";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function mockFetch(payload: unknown, status = 200) {
  const calls: RecordedRequest[] = [];
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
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
  it("calls health on the live default host", async () => {
    const { calls, fetchMock } = mockFetch({ ok: true, status: "ok" });
    const client = new ReferenceStewardClient({ fetch: fetchMock });

    assert.deepEqual(await client.health(), { ok: true, status: "ok" });
    assert.equal(calls[0]?.url, "https://steward.sieralabs.com/health");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.headers.accept, "application/json");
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
    const { calls, fetchMock } = mockFetch({ id: "receipt:decision" });
    const client = new ReferenceStewardClient({
      baseUrl: "https://example.test",
      fetch: fetchMock,
    });

    assert.deepEqual(await client.latestReceipt("wsol-usdc"), {
      id: "receipt:decision",
    });
    assert.equal(
      calls[0]?.url,
      "https://example.test/receipt/latest?policyId=wsol-usdc",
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
});
