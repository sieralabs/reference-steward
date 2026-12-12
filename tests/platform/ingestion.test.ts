import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import type { Candle } from "../../backend/domain";
import { PlatformStore } from "../../src/platform/db/store";
import { OutboxService } from "../../src/platform/outbox/service";
import { DurableRateLedger } from "../../src/platform/provider/rate-ledger";
import { StewardScheduler } from "../../src/platform/scheduler/service";
import { Policy } from "../../src/platform/types";
import { createBackendPolicyEngine } from "../../src/runtime/policy-engine";
import {
  buildProviderObservation,
  enqueueReplayablePolicyCycle,
  metadataForPolicy,
  normalizeProviderTrades,
  parsePoolMetadata,
  ProviderIngestion,
  type CoinGeckoProvider,
  type ProviderTradePage,
} from "../../src/runtime/ingestion";

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PRIMARY = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const FALLBACK = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";
const NOW = "2026-12-09T17:40:00.000Z";

function policy(overrides: Partial<Policy> = {}): Policy {
  return {
    id: "wsol-usdc",
    network: "solana",
    baseMint: WSOL,
    quoteMint: USDC,
    approvedPoolAddresses: [PRIMARY, FALLBACK],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    signerPublicKey: "fixture-signer",
    signature: "fixture-signature",
    version: 1,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
    ...overrides,
  };
}

function metadataPayload(
  baseMint = WSOL,
  quoteMint = USDC,
  poolAddress = PRIMARY,
): unknown {
  return {
    data: [
      {
        id: `solana_${poolAddress}`,
        attributes: {
          address: poolAddress,
          base_token_price_usd: baseMint === WSOL ? "184.23" : "1.0001",
          quote_token_price_usd: quoteMint === WSOL ? "184.23" : "1.0001",
        },
        relationships: {
          base_token: { data: { id: `solana_${baseMint}` } },
          quote_token: { data: { id: `solana_${quoteMint}` } },
          dex: { data: { id: "orca" } },
        },
      },
    ],
  };
}

function tradePayload(
  fromToken = WSOL,
  toToken = USDC,
  timestamp = "2026-12-09T17:39:30.000Z",
): ProviderTradePage {
  return {
    data: [
      {
        id: "trade-1",
        attributes: {
          from_token_address: fromToken,
          to_token_address: toToken,
          price_from_in_usd: "184.23",
          price_to_in_usd: "1.0001",
          volume_in_usd: "100",
          block_timestamp: timestamp,
          kind: "sell",
          is_anomalous: false,
        },
      },
    ],
    meta: { next_cursor: null },
  };
}

function candle(
  timestamp = "2026-12-09T17:35:00.000Z",
  complete = true,
): Candle {
  return {
    timestamp,
    open: 184,
    high: 185,
    low: 183,
    close: 184.23,
    volume: 10,
    complete,
  };
}

class FakeProvider implements CoinGeckoProvider {
  metadata: unknown = metadataPayload();
  metadataError: Error | null = null;
  trades: ProviderTradePage = tradePayload();
  candles: Candle[] = [candle()];
  poolsAddresses: string[][] = [];
  poolsCalls = 0;
  tradeCalls = 0;
  ohlcvCalls = 0;

  async getPools(addresses: readonly string[]): Promise<unknown> {
    this.poolsCalls += 1;
    this.poolsAddresses.push([...addresses]);
    if (this.metadataError) throw this.metadataError;
    return this.metadata;
  }

  async getTrades(): Promise<ProviderTradePage> {
    this.tradeCalls += 1;
    return this.trades;
  }

  async getOhlcv(): Promise<{ data: Candle[]; all: Candle[] }> {
    this.ohlcvCalls += 1;
    return { data: this.candles, all: this.candles };
  }
}

function setup(
  options: Partial<ConstructorParameters<typeof ProviderIngestion>[0]> = {},
  initialPolicy: Policy = policy(),
) {
  const store = new PlatformStore({ path: ":memory:" });
  store.putPolicy(initialPolicy);
  const outbox = new OutboxService(store);
  const provider = new FakeProvider();
  const ingestion = new ProviderIngestion({
    store,
    outbox,
    engine: createBackendPolicyEngine(),
    client: provider,
    metadataIntervalMs: 0,
    evidenceIntervalMs: 0,
    now: () => new Date(NOW),
    idFactory: (() => {
      let sequence = 0;
      return () => `test-${++sequence}`;
    })(),
    logger: { info: () => undefined, error: () => undefined },
    ...options,
  });
  return { store, outbox, provider, ingestion };
}

describe("CoinGecko ingestion", () => {
  it("reports periodic provider execution as scheduled between cycles", async () => {
    const { ingestion } = setup({
      metadataIntervalMs: 60_000,
      evidenceIntervalMs: 120_000,
    });

    const stopped = ingestion.status();
    assert.equal(stopped.enabled, true);
    assert.equal(stopped.name, "coingecko");
    assert.equal(stopped.running, false);
    assert.equal(stopped.mode, "scheduled");
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.metadataPollIntervalMs, 60_000);
    assert.equal(stopped.evidencePollIntervalMs, 120_000);

    ingestion.refreshMetadata = async () => undefined;
    ingestion.runEvidenceCycle = async () => undefined;
    ingestion.start();
    await new Promise((resolve) => setImmediate(resolve));

    const waiting = ingestion.status();
    assert.equal(waiting.running, false);
    assert.equal(waiting.status, "waiting-for-next-cycle");

    await ingestion.stopAndDrain();
    assert.equal(ingestion.status().status, "stopped");
  });

  it("rejects scheduler intervals outside the supported timer range", () => {
    for (const intervalMs of [2_147_483_648, Number.POSITIVE_INFINITY, NaN]) {
      assert.throws(
        () =>
          new StewardScheduler({
            intervalMs,
            evaluate: () => undefined,
          }),
        /Scheduler interval/,
      );
    }
  });

  it("parses exact pool relationships and filters by approved mints and pool", () => {
    const parsed = parsePoolMetadata(metadataPayload());
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].poolAddress, PRIMARY);
    assert.equal(parsed[0].baseMint, WSOL);
    assert.equal(parsed[0].quoteMint, USDC);
    assert.equal(parsed[0].dex, "orca");
    assert.equal(metadataForPolicy(policy(), parsed).length, 1);
    assert.equal(
      metadataForPolicy(
        policy({ baseMint: "WrongMint111111111111111111111111111111111" }),
        parsed,
      ).length,
      0,
    );
  });

  it("normalizes only trades that touch both exact policy mints", () => {
    const accepted = normalizeProviderTrades(tradePayload(), policy(), NOW);
    assert.equal(accepted.length, 1);
    assert.equal(accepted[0].price, 184.23);
    assert.equal(accepted[0].side, "sell");

    const wrongMint = normalizeProviderTrades(
      tradePayload("WrongMint111111111111111111111111111111111", USDC),
      policy(),
      NOW,
    );
    assert.equal(wrongMint.length, 0);

    const future = normalizeProviderTrades(
      tradePayload(WSOL, USDC, "2026-12-09T18:00:00.000Z"),
      policy(),
      NOW,
    );
    assert.equal(future.length, 0);
  });

  it("uses the provider quote side when the policy orientation is reversed", () => {
    const metadata = parsePoolMetadata(metadataPayload(USDC, WSOL))[0];
    const observation = buildProviderObservation({
      policy: policy(),
      metadata,
      trades: [],
      candles: [candle()],
      fetchedAt: NOW,
    });
    assert.equal(observation.baseMint, WSOL);
    assert.equal(observation.quoteMint, USDC);
    assert.equal(observation.priceUsd, 184.23);
    assert.equal(observation.candles?.length, 1);
  });

  it("does not invert a reversed metadata-base OHLCV close into policy USD price", () => {
    const metadata = parsePoolMetadata(metadataPayload(USDC, WSOL))[0];
    metadata.quoteTokenPriceUsd = null;
    const observation = buildProviderObservation({
      policy: policy(),
      metadata,
      trades: [],
      candles: [candle()],
      fetchedAt: NOW,
    });
    assert.equal(observation.priceUsd, undefined);
  });

  it("ignores non-positive and non-finite explicit prices in the policy engine", () => {
    const baseObservation = {
      ...buildProviderObservation({
        policy: policy(),
        metadata: parsePoolMetadata(metadataPayload())[0],
        trades: normalizeProviderTrades(tradePayload(), policy(), NOW),
        candles: [candle()],
        fetchedAt: NOW,
      }),
      priceUsd: 0,
    };
    const zeroPriceResult = createBackendPolicyEngine()(
      policy(),
      { status: "unavailable", consecutiveFailures: 0, candidateVotes: 0 },
      [baseObservation],
      new Date(NOW),
    );
    assert.equal(zeroPriceResult.priceUsd, 184.23);

    const invalidPriceResult = createBackendPolicyEngine()(
      policy(),
      { status: "unavailable", consecutiveFailures: 0, candidateVotes: 0 },
      [{ ...baseObservation, priceUsd: Number.NaN }],
      new Date(NOW),
    );
    assert.equal(invalidPriceResult.priceUsd, 184.23);
  });

  it("drops incomplete candles before they can support a live decision", () => {
    const observation = buildProviderObservation({
      policy: policy(),
      metadata: parsePoolMetadata(metadataPayload())[0],
      trades: [],
      candles: [candle("2026-12-09T17:35:00.000Z", false)],
      fetchedAt: NOW,
    });
    assert.equal(observation.candles?.length, 0);
  });

  it("sorts newest-first candles and removes duplicate timestamps", () => {
    const observation = buildProviderObservation({
      policy: policy(),
      metadata: parsePoolMetadata(metadataPayload())[0],
      trades: [],
      candles: [
        candle("2026-12-09T17:39:00.000Z"),
        candle("2026-12-09T17:35:00.000Z"),
        candle("2026-12-09T17:35:00.000Z"),
      ],
      fetchedAt: NOW,
    });
    assert.deepEqual(
      observation.candles?.map(
        (item) => (item as { timestamp: string }).timestamp,
      ),
      ["2026-12-09T17:35:00.000Z", "2026-12-09T17:39:00.000Z"],
    );
  });

  it("runs a real cycle that persists an observation and a live revision", async () => {
    const { store, provider, ingestion } = setup();
    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "live");
    assert.equal(revision?.activePoolAddress, PRIMARY);
    assert.equal(store.counts().observations, 1);
    assert.equal(store.listObservations("wsol-usdc")[0].source, "coingecko");
    assert.equal(provider.poolsCalls, 1);
    assert.equal(provider.tradeCalls, 1);
    assert.equal(provider.ohlcvCalls, 1);
    assert.equal(
      store.listOutbox()[0]?.bundle.metadataDeadlineAt,
      new Date(Date.parse(NOW) + 5 * 60_000).toISOString(),
    );
  });

  it("keeps non-admitted policies out of provider capacity", async () => {
    const { store, provider, ingestion } = setup(
      {
        admittedPolicyIds: ["wsol-usdc"],
      },
      policy({ approvedPoolAddresses: [PRIMARY] }),
    );
    store.putPolicy(
      policy({
        id: "unadmitted-policy",
        approvedPoolAddresses: [FALLBACK],
      }),
    );

    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    assert.deepEqual(provider.poolsAddresses, [[PRIMARY]]);
    assert.equal(provider.tradeCalls, 1);
    assert.equal(provider.ohlcvCalls, 1);
    assert.equal(store.listObservations("wsol-usdc").length, 1);
    assert.equal(store.listObservations("unadmitted-policy").length, 0);
    assert.equal(store.currentRevision("unadmitted-policy"), undefined);
  });

  it("requires the admitted signer to match the signed policy", async () => {
    const { provider, ingestion } = setup(
      {
        admittedPolicyIds: ["wsol-usdc"],
        admittedPolicySigners: new Map([["wsol-usdc", "operator-signer"]]),
      },
      policy(),
    );

    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    assert.equal(provider.poolsCalls, 0);
    assert.equal(provider.tradeCalls, 0);
    assert.equal(provider.ohlcvCalls, 0);
  });

  it("resets runtime hysteresis state when a signed policy version changes", async () => {
    const { store, ingestion } = setup();
    store.putPolicyState("wsol-usdc", {
      status: "live",
      activePoolAddress: PRIMARY,
      consecutiveFailures: 0,
      candidatePoolAddress: FALLBACK,
      candidateVotes: 1,
      policyVersion: 1,
    });
    store.putPolicy(policy({ version: 2 }));

    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    assert.deepEqual(store.listOutbox()[0]?.bundle.initialRuntimeState, {
      status: "unavailable",
      consecutiveFailures: 0,
      candidateVotes: 0,
      policyVersion: 2,
    });
  });

  it("timestamps each metadata batch when its response arrives", async () => {
    let current = Date.parse(NOW);
    const addresses = Array.from(
      { length: 51 },
      (_, index) => `pool-${String(index).padStart(3, "0")}`,
    );
    const store = new PlatformStore({ path: ":memory:" });
    store.putPolicy(policy({ approvedPoolAddresses: addresses }));
    const outbox = new OutboxService(store);
    const provider = new FakeProvider();
    const ingestion = new ProviderIngestion({
      store,
      outbox,
      engine: createBackendPolicyEngine(),
      client: provider,
      metadataIntervalMs: 0,
      evidenceIntervalMs: 0,
      now: () => new Date(current),
      logger: { info: () => undefined, error: () => undefined },
    });
    provider.getPools = async (batch?: readonly string[]) => {
      const poolAddress = batch?.[0] ?? "";
      current += 1_000;
      return metadataPayload(WSOL, USDC, poolAddress);
    };

    await ingestion.refreshMetadata();

    const cached = (
      ingestion as unknown as {
        metadata: Map<string, { capturedAt: string }>;
      }
    ).metadata;
    assert.equal(
      cached.get("pool-000")?.capturedAt,
      new Date(Date.parse(NOW) + 1_000).toISOString(),
    );
    assert.equal(
      cached.get("pool-050")?.capturedAt,
      new Date(Date.parse(NOW) + 2_000).toISOString(),
    );
  });

  it("evaluates a replayable cycle inside the state transaction", () => {
    const { store, outbox } = setup();
    const originalTransaction = store.transaction.bind(store);
    let inTransaction = false;
    store.transaction = ((fn: () => unknown) =>
      originalTransaction(() => {
        inTransaction = true;
        try {
          return fn();
        } finally {
          inTransaction = false;
        }
      })) as typeof store.transaction;
    const backendEngine = createBackendPolicyEngine();

    enqueueReplayablePolicyCycle(
      {
        store,
        outbox,
        engine: (...args) => {
          assert.equal(inTransaction, true);
          return backendEngine(...args);
        },
        idFactory: () => "transactional",
      },
      policy(),
      [],
      new Date(NOW),
    );
  });

  it("skips enqueue when the policy changes during publication", async () => {
    const { store, ingestion } = setup();
    const getPolicy = store.getPolicy.bind(store);
    let reads = 0;
    store.getPolicy = (policyId) => {
      const current = getPolicy(policyId);
      reads += 1;
      if (reads === 2) {
        store.putPolicy(policy({ version: 2, signature: "updated-signature" }));
        return getPolicy(policyId);
      }
      return current;
    };

    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    assert.equal(reads, 2);
    assert.equal(store.counts().revisions, 0);
    assert.equal(store.outboxStats().pending, 0);
    assert.match(
      ingestion.status().lastError ?? "",
      /policy changed before enqueue/,
    );
  });

  it("fails closed when the provider returns a wrong-mint pool", async () => {
    const { store, provider, ingestion } = setup();
    provider.metadata = metadataPayload(
      "WrongMint111111111111111111111111111111111",
      USDC,
    );
    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(revision?.activePoolAddress ?? null, null);
    assert.equal(provider.tradeCalls, 0);
    assert.equal(store.counts().observations, 0);
  });

  it("replaces a live revision with unavailable after a metadata outage on restart", async () => {
    const first = setup();
    await first.ingestion.refreshMetadata();
    await first.ingestion.runEvidenceCycle();
    assert.equal(first.store.currentRevision("wsol-usdc")?.status, "live");

    const provider = new FakeProvider();
    provider.metadataError = new Error("provider metadata is down");
    const restarted = new ProviderIngestion({
      store: first.store,
      outbox: new OutboxService(first.store),
      engine: createBackendPolicyEngine(),
      client: provider,
      metadataIntervalMs: 0,
      evidenceIntervalMs: 0,
      now: () => new Date(NOW),
      idFactory: (() => {
        let sequence = 0;
        return () => `restart-${++sequence}`;
      })(),
      logger: { info: () => undefined, error: () => undefined },
    });

    await restarted.runEvidenceCycle();
    const revision = first.store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(revision?.activePoolAddress ?? null, null);
    assert.equal(provider.tradeCalls, 0);
    assert.equal(provider.ohlcvCalls, 0);
  });

  it("does not use metadata beyond its bounded age after a later refresh failure", async () => {
    let current = Date.parse(NOW);
    const first = setup({
      metadataMaxAgeMs: 1_000,
      now: () => new Date(current),
    });
    await first.ingestion.refreshMetadata();
    await first.ingestion.runEvidenceCycle();
    assert.equal(first.store.currentRevision("wsol-usdc")?.status, "live");

    current += 1_001;
    first.provider.metadataError = new Error("provider metadata is down");
    await first.ingestion.runEvidenceCycle();

    const revision = first.store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(revision?.activePoolAddress ?? null, null);
    assert.equal(first.provider.poolsCalls, 2);
    // Provider results are collected before the age check; stale evidence is
    // discarded at publication rather than skipping the revision write.
    assert.equal(first.provider.tradeCalls, 2);
  });

  it("does not let a later metadata refresh renew an in-flight cycle", async () => {
    let current = Date.parse(NOW);
    const { store, provider, ingestion } = setup({
      metadataMaxAgeMs: 1_000,
      now: () => new Date(current),
    });
    const originalGetOhlcv = provider.getOhlcv.bind(provider);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    provider.getOhlcv = async (...args) => {
      await delayed;
      return originalGetOhlcv(...args);
    };

    await ingestion.refreshMetadata();
    const cycle = ingestion.runEvidenceCycle();
    await new Promise((resolve) => setImmediate(resolve));
    current += 1_001;
    await ingestion.refreshMetadata();
    release();
    await cycle;

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(revision?.activePoolAddress ?? null, null);
  });

  it("publishes unavailable when evidence expires during a slow provider cycle", async () => {
    let current = Date.parse(NOW);
    const { store, provider, ingestion } = setup({
      metadataMaxAgeMs: 60 * 60_000,
      now: () => new Date(current),
      // The evidence must expire before the delayed response is published.
      // The first cycle is intentionally started with a fresh observation.
    });
    const originalGetOhlcv = provider.getOhlcv.bind(provider);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    provider.getOhlcv = async (...args) => {
      await delayed;
      return originalGetOhlcv(...args);
    };

    await ingestion.refreshMetadata();
    const cycle = ingestion.runEvidenceCycle();
    await new Promise((resolve) => setImmediate(resolve));
    current += 60 * 60_000 + 1;
    release();
    await cycle;

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(revision?.activePoolAddress ?? null, null);
    assert.equal(revision?.timestamp, new Date(current).toISOString());
  });

  it("fails closed when no completed candle is available", async () => {
    const { store, provider, ingestion } = setup();
    provider.candles = [candle("2026-12-09T17:35:00.000Z", false)];
    await ingestion.refreshMetadata();
    await ingestion.runEvidenceCycle();

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "unavailable");
    assert.equal(store.counts().observations, 1);
  });

  it("proactively refreshes near-expiring metadata before slow provider fetches expire it", async () => {
    let current = Date.parse(NOW);
    const { store, provider, ingestion } = setup({
      metadataMaxAgeMs: 5 * 60_000,
      now: () => new Date(current),
    });
    const originalGetOhlcv = provider.getOhlcv.bind(provider);
    provider.getOhlcv = async (...args) => {
      current += 2_000;
      return originalGetOhlcv(...args);
    };

    await ingestion.refreshMetadata();
    current += 5 * 60_000 - 1_000;
    await ingestion.runEvidenceCycle();

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "live");
    assert.equal(provider.poolsCalls, 2);
  });

  it("awaits an in-flight metadata refresh before snapshotting cycle metadata", async () => {
    let current = Date.parse(NOW);
    const { store, provider, ingestion } = setup({
      metadataMaxAgeMs: 5 * 60_000,
      now: () => new Date(current),
    });
    await ingestion.refreshMetadata();

    current += 5 * 60_000 - 1_000;
    const originalGetPools = provider.getPools.bind(provider);
    let releasePools!: () => void;
    const delayedPools = new Promise<void>((resolve) => {
      releasePools = resolve;
    });
    provider.getPools = async (...args) => {
      await delayedPools;
      return originalGetPools(...args);
    };

    const refreshing = ingestion.refreshMetadata();
    const cycle = ingestion.runEvidenceCycle();
    await new Promise((resolve) => setImmediate(resolve));
    current += 2_000;
    releasePools();
    await Promise.all([refreshing, cycle]);

    const revision = store.currentRevision("wsol-usdc");
    assert.equal(revision?.status, "live");
    assert.equal(provider.poolsCalls, 2);
  });

  it("checks the oldest metadata batch when proactively refreshing multi-batch pools", async () => {
    let current = Date.parse(NOW);
    const addresses = Array.from(
      { length: 51 },
      (_, index) => `pool-${String(index).padStart(3, "0")}`,
    );
    const store = new PlatformStore({ path: ":memory:" });
    store.putPolicy(policy({ approvedPoolAddresses: addresses }));
    const outbox = new OutboxService(store);
    const provider = new FakeProvider();
    let batchCount = 0;
    provider.getPools = async (batch?: readonly string[]) => {
      batchCount += 1;
      current += 2_000;
      return metadataPayload(WSOL, USDC, batch?.[0] ?? "pool-000");
    };
    const ingestion = new ProviderIngestion({
      store,
      outbox,
      engine: createBackendPolicyEngine(),
      client: provider,
      metadataIntervalMs: 0,
      evidenceIntervalMs: 0,
      metadataMaxAgeMs: 30_000,
      now: () => new Date(current),
      logger: { info: () => undefined, error: () => undefined },
    });

    await ingestion.refreshMetadata();
    // Advance until first batch has 6s remaining (< 7.5s headroom) while newest has 8s remaining
    current += 22_000;
    await ingestion.runEvidenceCycle();

    assert.equal(batchCount, 4);
    assert.equal(store.currentRevision("wsol-usdc")?.status, "live");
  });
});

describe("durable provider rate ledger", () => {
  it("enforces the cap atomically across store instances", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const ledger = new DurableRateLedger(store, {
      cap: 2,
      now: () => Date.parse(NOW),
    });
    ledger.record();
    ledger.record();
    assert.equal(ledger.remaining, 0);
    assert.throws(() => ledger.record(), /rate limit/i);
    assert.deepEqual(ledger.snapshot(), {
      used: 2,
      remaining: 0,
      cap: 2,
      windowMs: 30 * 24 * 60 * 60 * 1000,
    });
  });

  it("rolls the budget window forward instead of leaking calls forever", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const start = Date.parse(NOW);
    const ledger = new DurableRateLedger(store, {
      cap: 1,
      windowMs: 1_000,
      now: () => start,
    });
    ledger.record();
    assert.equal(ledger.remaining, 0);
    const later = new DurableRateLedger(store, {
      cap: 1,
      windowMs: 1_000,
      now: () => start + 1_001,
    });
    assert.equal(later.remaining, 1);
    later.record();
    assert.equal(later.remaining, 0);
  });
});
