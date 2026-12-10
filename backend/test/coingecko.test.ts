import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CoinGeckoClient,
  CoinGeckoHttpError,
  createRateLedger,
  DEFAULT_RATE_LIMIT_CAP,
  RATE_LIMIT_WINDOW_MS,
  RateLimitExceededError,
  type CoinGeckoConfig,
  type HttpTransport,
} from "../coingecko";
import { validateObservation } from "../domain";
import { fixtureNow, fixturePolicy, fixtures } from "../fixtures";

interface HandlerResult {
  status?: number;
  body?: unknown;
}

const makeClient = (
  handler: (url: string) => HandlerResult = () => ({}),
  options: Partial<CoinGeckoConfig> = {},
) => {
  const urls: string[] = [];
  const transport: HttpTransport = async (url) => {
    urls.push(url);
    const result = handler(url);
    return {
      status: result.status ?? 200,
      json: async () => result.body ?? {},
    };
  };
  const client = new CoinGeckoClient({
    apiKey: "test-key",
    baseUrl: "https://cg.test/api/v3",
    transport,
    retries: 0,
    backoffMs: 0,
    now: () => new Date(fixtureNow),
    ...options,
  });
  return { client, urls };
};

const query = (url: string): URLSearchParams => new URL(url).searchParams;
const seconds = (iso: string): number => Date.parse(iso) / 1000;
const ohlcvRow = (iso: string): number[] => [seconds(iso), 1, 2, 0.5, 1.5, 10];

test("searchPools sends the documented query and omits an empty cursor", async () => {
  const { client, urls } = makeClient(() => ({ body: { data: [] } }));
  await client.searchPools("MintAddress");
  assert.ok(new URL(urls[0]).pathname.endsWith("/onchain/search/pools"));
  assert.equal(query(urls[0]).get("query"), "MintAddress");
  assert.equal(query(urls[0]).get("network"), "solana");
  assert.equal(query(urls[0]).get("include"), "base_token,quote_token,dex");
  assert.equal(query(urls[0]).get("page"), "1");
  assert.equal(query(urls[0]).has("cursor"), false);

  await client.searchPools("MintAddress", 2, "cursor-1");
  assert.equal(query(urls[1]).get("page"), "2");
  assert.equal(query(urls[1]).get("cursor"), "cursor-1");

  await client.searchPools("MintAddress", 1, "");
  assert.equal(query(urls[2]).has("cursor"), false);
  assert.throws(() => client.searchPools("MintAddress", 0), /page/);
});

test("getPools batches one to fifty addresses and includes token metadata", async () => {
  const { client, urls } = makeClient(() => ({ body: { data: [] } }));
  await client.getPools(["pool-a", "pool-b"]);
  assert.ok(
    new URL(urls[0]).pathname.endsWith(
      "/onchain/networks/solana/pools/multi/pool-a,pool-b",
    ),
  );
  assert.equal(query(urls[0]).get("include"), "base_token,quote_token,dex");
  assert.throws(() => client.getPools([]), /1 to 50/);
  assert.throws(
    () =>
      client.getPools(
        Array.from({ length: 51 }, (_, index) => `pool-${index}`),
      ),
    /1 to 50/,
  );
});

test("getTrades sends page and cursor without empty query parameters", async () => {
  const { client, urls } = makeClient(() => ({ body: { data: [], meta: {} } }));
  await client.getTrades("pool");
  assert.ok(new URL(urls[0]).pathname.endsWith("/pools/pool/trades"));
  assert.equal(query(urls[0]).get("page"), "1");
  assert.equal(query(urls[0]).get("limit"), "300");
  assert.equal(query(urls[0]).has("cursor"), false);
  assert.equal(query(urls[0]).has("include"), false);

  await client.getTrades("pool", 2, "cursor-1");
  assert.equal(query(urls[1]).get("page"), "2");
  assert.equal(query(urls[1]).get("cursor"), "cursor-1");

  await client.getTrades("pool", 1, "");
  assert.equal(query(urls[2]).has("cursor"), false);
  assert.throws(() => client.getTrades("pool", 0), /page/);
});

test("getTradesRange validates invalid, reversed, equal, and overlong ranges", async () => {
  const { client, urls } = makeClient(() => ({ body: { data: [] } }));
  await client.getTradesRange(
    "pool",
    "2026-12-01T00:00:00.000Z",
    "2026-12-02T00:00:00.000Z",
  );
  assert.ok(new URL(urls[0]).pathname.endsWith("/pools/pool/trades/range"));
  assert.equal(query(urls[0]).get("from"), "2026-12-01T00:00:00.000Z");
  assert.equal(query(urls[0]).get("to"), "2026-12-02T00:00:00.000Z");

  assert.throws(
    () =>
      client.getTradesRange("pool", "not-a-date", "2026-12-02T00:00:00.000Z"),
    /start must be a valid/,
  );
  assert.throws(
    () => client.getTradesRange("pool", "2026-12-01T00:00:00.000Z", "bad-date"),
    /end must be a valid/,
  );
  assert.throws(
    () =>
      client.getTradesRange(
        "pool",
        "2026-12-03T00:00:00.000Z",
        "2026-12-02T00:00:00.000Z",
      ),
    /before the end/,
  );
  assert.throws(
    () =>
      client.getTradesRange(
        "pool",
        "2026-12-02T00:00:00.000Z",
        "2026-12-02T00:00:00.000Z",
      ),
    /before the end/,
  );
  assert.throws(
    () =>
      client.getTradesRange(
        "pool",
        "2026-12-01T00:00:00.000Z",
        "2027-01-15T00:00:00.000Z",
      ),
    /30 days/,
  );
});

test("getToken includes top pools only when requested", async () => {
  const { client, urls } = makeClient(() => ({ body: { data: {} } }));
  await client.getToken("token-address");
  assert.ok(
    new URL(urls[0]).pathname.endsWith(
      "/onchain/networks/solana/tokens/token-address",
    ),
  );
  assert.equal(query(urls[0]).has("include"), false);
  await client.getToken("token-address", true);
  assert.equal(query(urls[1]).get("include"), "top_pools");
});

test("getOhlcv marks only buckets whose close time has passed as complete", async () => {
  const hourly = makeClient(() => ({
    body: {
      data: {
        attributes: {
          ohlcv_list: [
            ohlcvRow("2026-12-09T23:00:00.000Z"),
            ohlcvRow("2026-12-09T22:00:00.000Z"),
          ],
        },
      },
    },
  }));
  const hourResult = await hourly.client.getOhlcv("pool", "hour", 1, 2);
  assert.equal(hourResult.all.length, 2);
  assert.equal(hourResult.all[0].timestamp, "2026-12-09T23:00:00.000Z");
  assert.equal(hourResult.all[0].complete, false);
  assert.equal(hourResult.all[1].timestamp, "2026-12-09T22:00:00.000Z");
  assert.equal(hourResult.all[1].complete, true);
  assert.equal(hourResult.data.length, 1);
  assert.equal(hourResult.data[0].timestamp, "2026-12-09T22:00:00.000Z");
  assert.equal(query(hourly.urls[0]).get("aggregate"), "1");
  assert.equal(query(hourly.urls[0]).get("limit"), "2");

  const daily = makeClient(() => ({
    body: {
      data: {
        attributes: {
          ohlcv_list: [
            ohlcvRow("2026-12-09T00:00:00.000Z"),
            ohlcvRow("2026-12-08T00:00:00.000Z"),
          ],
        },
      },
    },
  }));
  const dayResult = await daily.client.getOhlcv("pool", "day");
  assert.equal(dayResult.all[0].complete, false);
  assert.equal(dayResult.all[1].complete, true);
  assert.equal(dayResult.data.length, 1);

  const fiveMinute = makeClient(() => ({
    body: {
      data: {
        attributes: {
          ohlcv_list: [
            ohlcvRow("2026-12-09T23:30:00.000Z"),
            ohlcvRow("2026-12-09T23:25:00.000Z"),
          ],
        },
      },
    },
  }));
  const minuteResult = await fiveMinute.client.getOhlcv("pool", "minute", 5);
  assert.equal(minuteResult.all[0].complete, false);
  assert.equal(minuteResult.all[1].complete, true);
  assert.equal(minuteResult.data.length, 1);
});

test("getOhlcv rejects malformed rows and invalid parameters instead of casting", async () => {
  const malformed = makeClient(() => ({
    body: {
      data: {
        attributes: {
          ohlcv_list: [[seconds("2026-12-09T22:00:00.000Z"), 1, 2]],
        },
      },
    },
  }));
  await assert.rejects(
    malformed.client.getOhlcv("pool", "hour"),
    /Malformed OHLCV row/,
  );

  const inconsistent = makeClient(() => ({
    body: {
      data: {
        attributes: {
          ohlcv_list: [
            [seconds("2026-12-09T22:00:00.000Z"), 2, 1, 0.5, 1.5, 10],
          ],
        },
      },
    },
  }));
  await assert.rejects(
    inconsistent.client.getOhlcv("pool", "hour"),
    /Inconsistent OHLCV/,
  );

  const { client } = makeClient(() => ({
    body: { data: { attributes: { ohlcv_list: [] } } },
  }));
  assert.throws(() => client.getOhlcv("pool", "minute", 2), /aggregate/);
  assert.throws(() => client.getOhlcv("pool", "hour", 1, 0), /limit/);
  assert.throws(() => client.getOhlcv("", "hour"), /Pool address/);
  const empty = await client.getOhlcv("pool", "hour");
  assert.deepEqual(empty.data, []);
  assert.deepEqual(empty.all, []);
});

test("getOhlcv rejects fractional and unsafe epoch-second timestamps", async () => {
  for (const timestamp of [1.5, Number.MAX_SAFE_INTEGER]) {
    const { client } = makeClient(() => ({
      body: {
        data: { attributes: { ohlcv_list: [[timestamp, 1, 2, 0.5, 1.5, 10]] } },
      },
    }));
    await assert.rejects(client.getOhlcv("pool", "hour"), /timestamp/);
  }
});

test("the default ledger enforces the local 200,000-call rolling monthly cap", () => {
  const ledger = createRateLedger();
  assert.equal(ledger.cap, DEFAULT_RATE_LIMIT_CAP);
  assert.equal(ledger.cap, 200_000);
  assert.equal(ledger.windowMs, RATE_LIMIT_WINDOW_MS);
});

test("the rate ledger uses rolling timestamps and blocks before issuing calls", () => {
  let clock = 1_000_000;
  const ledger = createRateLedger({
    cap: 2,
    windowMs: 1_000,
    now: () => clock,
  });
  ledger.record();
  ledger.record();
  assert.equal(ledger.calls, 2);
  assert.equal(ledger.remaining, 0);
  assert.throws(() => ledger.record(), RateLimitExceededError);
  assert.equal(ledger.calls, 2);

  clock += 1_000;
  assert.equal(ledger.calls, 0);
  assert.equal(ledger.canRecord(), true);
  ledger.record();
  assert.equal(ledger.calls, 1);
});

test("client attempts and retries are counted before every transport call", async () => {
  let attempts = 0;
  const ledger = createRateLedger({ cap: 10, now: () => 0 });
  const { client, urls } = makeClient(
    () => {
      attempts += 1;
      return attempts === 1
        ? { status: 500 }
        : { status: 200, body: { ok: true } };
    },
    { retries: 2, backoffMs: 0, ledger },
  );
  const result = await client.searchPools("mint");
  assert.deepEqual(result, { ok: true });
  assert.equal(attempts, 2);
  assert.equal(urls.length, 2);
  assert.equal(ledger.calls, 2);
});

test("unsuccessful responses abort their fetch attempt before retrying", async () => {
  const signals: AbortSignal[] = [];
  let attempts = 0;
  const client = new CoinGeckoClient({
    apiKey: "key",
    baseUrl: "https://cg.test",
    retries: 1,
    backoffMs: 0,
    transport: async (_url, request) => {
      signals.push(request.signal as AbortSignal);
      attempts += 1;
      return attempts === 1
        ? { status: 500, json: async () => ({ ignored: true }) }
        : { status: 200, json: async () => ({ ok: true }) };
    },
  });

  await assert.doesNotReject(client.searchPools("mint"));
  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test("the cap blocks a retry before the transport is called", async () => {
  let attempts = 0;
  const ledger = createRateLedger({ cap: 1, now: () => 0 });
  const { client, urls } = makeClient(
    () => {
      attempts += 1;
      return { status: 500 };
    },
    { retries: 2, backoffMs: 0, ledger },
  );
  await assert.rejects(client.searchPools("mint"), RateLimitExceededError);
  assert.equal(attempts, 1);
  assert.equal(urls.length, 1);
});

test("the cap blocks the first call and non-retryable statuses do not retry", async () => {
  const exhausted = createRateLedger({ cap: 1, now: () => 0 });
  exhausted.record();
  const blocked = makeClient(() => ({ status: 200, body: {} }), {
    ledger: exhausted,
  });
  await assert.rejects(
    blocked.client.searchPools("mint"),
    RateLimitExceededError,
  );
  assert.equal(blocked.urls.length, 0);

  let attempts = 0;
  const nonRetryable = makeClient(
    () => {
      attempts += 1;
      return { status: 400 };
    },
    { retries: 3, backoffMs: 0 },
  );
  await assert.rejects(
    nonRetryable.client.getToken("token"),
    (error: unknown) =>
      error instanceof CoinGeckoHttpError && error.status === 400,
  );
  assert.equal(attempts, 1);
});

test("getAllTrades paginates, deduplicates trade ids, and rejects repeated cursors", async () => {
  const pages = [
    { data: [{ id: "1" }, { id: "2" }], meta: { next_cursor: "c1" } },
    { data: [{ id: "2" }, { id: "3" }], meta: { next_cursor: "" } },
  ];
  const paged = makeClient((url) => ({
    body: pages[Number(query(url).get("page")) - 1],
  }));
  const trades = await paged.client.getAllTrades("pool");
  assert.deepEqual(
    trades.map((trade) => (trade as { id: string }).id),
    ["1", "2", "3"],
  );
  assert.equal(paged.urls.length, 2);
  assert.equal(query(paged.urls[1]).get("cursor"), "c1");

  const loop = makeClient(() => ({
    body: { data: [], meta: { next_cursor: "same" } },
  }));
  await assert.rejects(loop.client.getAllTrades("pool"), /repeated a cursor/);
});

test("getAllTrades accepts a null terminal cursor after normalizing page trades", async () => {
  const paged = makeClient(() => ({
    body: { data: [{ id: "terminal-trade" }], meta: { next_cursor: null } },
  }));

  const trades = await paged.client.getAllTrades("pool");
  assert.deepEqual(trades, [{ id: "terminal-trade" }]);
  assert.equal(paged.urls.length, 1);
});

test("observe keeps incomplete candles so the policy boundary can reject them", async () => {
  const { client } = makeClient();
  const observation = await client.observe(
    {
      network: "solana",
      baseMint: fixtures.wsolMint,
      quoteMint: fixtures.usdcMint,
      dex: "fixture-dex",
      poolAddress: fixtures.wsolUsdcOrca,
    },
    {
      trades: [
        {
          id: "trade-1",
          price: 1,
          volume: 2,
          timestamp: "2026-12-09T23:00:00.000Z",
        },
      ],
      candles: [
        {
          timestamp: "2026-12-09T22:00:00.000Z",
          open: 1,
          high: 1.1,
          low: 0.9,
          close: 1.02,
          volume: 100,
          complete: false,
        },
      ],
    },
  );
  assert.equal(observation.candles.length, 1);
  assert.equal(observation.candles[0].complete, false);
  assert.throws(
    () =>
      validateObservation(observation, fixturePolicy, Date.parse(fixtureNow)),
    /Incomplete candles/,
  );
});

test("keyed requests require HTTPS and disable redirects", async () => {
  assert.throws(
    () => new CoinGeckoClient({ apiKey: "key", baseUrl: "http://cg.test" }),
    /HTTPS/,
  );
  let init: { redirect?: "error"; signal?: AbortSignal } | undefined;
  const client = new CoinGeckoClient({
    apiKey: "key",
    baseUrl: "https://cg.test",
    retries: 0,
    transport: async (_url, request) => {
      init = request;
      return { status: 200, json: async () => ({ ok: true }) };
    },
  });
  await client.searchPools("mint");
  assert.equal(init?.redirect, "error");
  assert.ok(init?.signal);
});

test("keyed requests reject base URL queries and fragments", () => {
  for (const suffix of [
    "?key=leak",
    "#fragment",
    "?key=leak#fragment",
    "?",
    "#",
    "?#",
  ]) {
    assert.throws(
      () =>
        new CoinGeckoClient({
          apiKey: "key",
          baseUrl: `https://cg.test${suffix}`,
        }),
      /query or fragment/,
    );
  }
});

test("request deadline aborts a response body that never completes", async () => {
  const client = new CoinGeckoClient({
    apiKey: "key",
    baseUrl: "https://cg.test",
    retries: 0,
    timeoutMs: 5,
    transport: async (_url, request) => {
      await new Promise<void>((resolve) => {
        request.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      });
      return {
        status: 200,
        json: async () => new Promise<unknown>(() => undefined),
      };
    },
  });
  await assert.rejects(client.searchPools("mint"));
});

test("OHLCV aggregate constraints match provider-supported values", async () => {
  const { client } = makeClient();
  await client.getOhlcv("pool", "hour", 4);
  await client.getOhlcv("pool", "hour", 12);
  assert.throws(() => client.getOhlcv("pool", "hour", 2), /Hour/);
  assert.throws(() => client.getOhlcv("pool", "day", 4), /Day/);
});

test("OHLCV completion uses the request-start clock, not body delivery time", async () => {
  let clock = Date.parse("2026-12-09T23:30:00.000Z");
  const { client } = makeClient(
    () => ({
      body: {
        data: {
          attributes: { ohlcv_list: [ohlcvRow("2026-12-09T23:00:00.000Z")] },
        },
      },
    }),
    { now: () => new Date(clock) },
  );
  const pending = client.getOhlcv("pool", "hour");
  clock = Date.parse("2026-12-10T01:00:00.000Z");
  const result = await pending;
  assert.equal(result.all[0].complete, false);
});

test("malformed trade pages and continuations fail closed", async () => {
  const badData = makeClient(() => ({ body: { data: {} } }));
  await assert.rejects(badData.client.getTrades("pool"), /trade page data/);

  const badCursor = makeClient(() => ({
    body: { data: [], meta: { next_cursor: 7 } },
  }));
  await assert.rejects(
    badCursor.client.getTrades("pool"),
    /continuation cursor/,
  );
});
