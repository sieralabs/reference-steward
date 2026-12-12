import { randomUUID } from "node:crypto";
import type { Candle } from "../../backend/domain";
import { sameMints } from "../../backend/domain";
import { StewardScheduler } from "../platform/scheduler/service";
import { signerMatchesBinding } from "./admission";
import { PlatformStore } from "../platform/db/store";
import { OutboxService } from "../platform/outbox/service";
import { DurableRateLedger } from "../platform/provider/rate-ledger";
import {
  decisionFromEngine,
  validateEngineResult,
} from "../platform/engine/cycle";
import {
  EvidenceBundle,
  Observation,
  Policy,
  PolicyEngine,
  PolicyRuntimeState,
} from "../platform/types";

export interface ProviderLogger {
  info(message: string): void;
  error(message: string): void;
}

export interface ProviderTradePage {
  data?: unknown[];
  meta?: { next_cursor?: string | null };
}

export interface CoinGeckoProvider {
  getPools(addresses: readonly string[]): Promise<unknown>;
  getTrades(poolAddress: string): Promise<ProviderTradePage>;
  getOhlcv(
    poolAddress: string,
    timeframe: "day" | "hour" | "minute",
    aggregate?: number,
    limit?: number,
  ): Promise<{ data: Candle[]; all: Candle[] }>;
}

export interface ProviderStatus {
  enabled: boolean;
  /** Stable machine-readable provider identifier. */
  name: "coingecko";
  /** True only while a metadata or evidence cycle is actively executing. */
  running: boolean;
  /** Provider ingestion is periodic rather than a continuously running stream. */
  mode: "scheduled";
  /** Current scheduling state: running-cycle, waiting-for-next-cycle, or stopped. */
  status: "running-cycle" | "waiting-for-next-cycle" | "stopped";
  metadataPollIntervalMs: number;
  evidencePollIntervalMs: number;
  lastMetadataAt: string | null;
  lastEvidenceAt: string | null;
  lastError: string | null;
  lastDecisions: number;
  rateBudget: {
    used: number;
    remaining: number;
    cap: number;
    windowMs: number;
  } | null;
}

export interface ProviderIngestionOptions {
  store: PlatformStore;
  outbox: OutboxService;
  engine: PolicyEngine;
  client: CoinGeckoProvider;
  ledger?: DurableRateLedger;
  logger?: ProviderLogger;
  metadataIntervalMs?: number;
  /** Maximum age for cached pool metadata to participate in a live decision. */
  metadataMaxAgeMs?: number;
  evidenceIntervalMs?: number;
  policiesPerCycle?: number;
  /** Policy IDs admitted by the service operator to consume provider capacity. */
  admittedPolicyIds?: readonly string[];
  /** Expected signer for each admitted policy ID. */
  admittedPolicySigners?: ReadonlyMap<string, string>;
  ohlcvTimeframe?: "day" | "hour" | "minute";
  ohlcvAggregate?: number;
  ohlcvLimit?: number;
  maxTrades?: number;
  now?: () => Date;
  idFactory?: () => string;
}

export interface PoolMetadata {
  poolAddress: string;
  dex: string;
  baseMint: string;
  quoteMint: string;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
}

interface CachedPoolMetadata {
  metadata: PoolMetadata;
  capturedAt: string;
}

export interface ProviderTrade {
  id: string;
  price: number;
  volume: number;
  side?: "buy" | "sell";
  timestamp: string;
}

export interface ProviderObservationInput {
  policy: Policy;
  metadata: PoolMetadata;
  trades: ProviderTrade[];
  candles: Candle[];
  fetchedAt: string;
}

export interface ReplayableCycleDependencies {
  store: PlatformStore;
  outbox: OutboxService;
  engine: PolicyEngine;
  now?: () => Date;
  idFactory?: () => string;
}

export interface ReplayableCycle {
  decision: import("../platform/types").Decision;
  bundle: EvidenceBundle & { initialRuntimeState: PolicyRuntimeState };
  result: ReturnType<PolicyEngine>;
}

export function enqueueReplayablePolicyCycle(
  dependencies: ReplayableCycleDependencies,
  policy: Policy,
  observations: Observation[],
  timestamp: Date = dependencies.now?.() ?? new Date(),
  metadataDeadlineAt?: string,
): ReplayableCycle {
  return dependencies.store.transaction(() => {
    const storedRuntimeState = dependencies.store.getPolicyState(policy.id);
    const initialRuntimeState =
      storedRuntimeState.policyVersion === policy.version
        ? storedRuntimeState
        : {
            status: "unavailable" as const,
            consecutiveFailures: 0,
            candidateVotes: 0,
            policyVersion: policy.version,
          };
    const result = validateEngineResult(
      dependencies.engine(policy, initialRuntimeState, observations, timestamp),
    );
    const nextId = dependencies.idFactory ?? randomUUID;
    const decision = decisionFromEngine(
      policy.id,
      result,
      timestamp,
      `dec:${policy.id}:${nextId()}`,
      policy.version,
    ) as import("../platform/types").Decision & {
      initialRuntimeState: PolicyRuntimeState;
    };
    decision.initialRuntimeState = initialRuntimeState;
    const evaluatedRuntimeState = {
      ...result.state,
      policyVersion: policy.version,
      transitionId: decision.id,
    };
    const bundle = {
      id: `bundle:${decision.id}`,
      policy,
      observations,
      decision,
      ...(metadataDeadlineAt ? { metadataDeadlineAt } : {}),
      initialRuntimeState,
      evaluatedRuntimeState,
    } as EvidenceBundle & { initialRuntimeState: PolicyRuntimeState };
    const currentPolicy = dependencies.store.getPolicy(policy.id);
    if (!currentPolicy || currentPolicy.version !== policy.version) {
      throw new Error(
        `policy ${policy.id} changed before decision publication`,
      );
    }
    dependencies.store.putPolicyState(policy.id, {
      ...result.state,
      policyVersion: policy.version,
      transitionId: decision.id,
    });
    dependencies.outbox.enqueue(decision, bundle);
    return { decision, bundle, result };
  });
}

const DEFAULT_LOGGER: ProviderLogger = {
  info: (message) => console.log(`[ingestion] ${message}`),
  error: (message) => console.error(`[ingestion] ${message}`),
};

const DEFAULT_METADATA_MAX_AGE_MS = 5 * 60_000;

const numeric = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function mintFromRelationship(value: unknown): string | undefined {
  const relationship = record(value);
  const data = record(relationship?.data);
  const id = text(data?.id);
  if (!id) return undefined;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

/**
 * Parses the CoinGecko pool multi response without trusting symbols. A pool is
 * usable only when both mint relationships are present and parseable.
 */
export function parsePoolMetadata(payload: unknown): PoolMetadata[] {
  const root = record(payload);
  const data = root?.data;
  const entries = Array.isArray(data) ? data : data ? [data] : [];
  const pools: PoolMetadata[] = [];
  for (const entry of entries) {
    const item = record(entry);
    const attributes = record(item?.attributes);
    const relationships = record(item?.relationships);
    const poolAddress =
      text(attributes?.address) ?? text(item?.id)?.replace(/^solana_/, "");
    const baseMint = mintFromRelationship(relationships?.base_token);
    const quoteMint = mintFromRelationship(relationships?.quote_token);
    if (!poolAddress || !baseMint || !quoteMint) continue;
    const dexRelationship = record(relationships?.dex);
    const dexData = record(dexRelationship?.data);
    pools.push({
      poolAddress,
      dex: text(dexData?.id) ?? "unknown",
      baseMint,
      quoteMint,
      baseTokenPriceUsd: numeric(attributes?.base_token_price_usd) ?? null,
      quoteTokenPriceUsd: numeric(attributes?.quote_token_price_usd) ?? null,
    });
  }
  return pools;
}

export function metadataForPolicy(
  policy: Policy,
  pools: readonly PoolMetadata[],
): PoolMetadata[] {
  return pools.filter((pool) => {
    if (!policy.approvedPoolAddresses.includes(pool.poolAddress)) return false;
    return sameMints(
      {
        network: "solana",
        baseMint: policy.baseMint,
        quoteMint: policy.quoteMint,
      },
      {
        network: "solana",
        baseMint: pool.baseMint,
        quoteMint: pool.quoteMint,
      },
    );
  });
}

/**
 * Converts CoinGecko trade rows into the backend evidence shape. Only trades
 * touching both exact policy mints are accepted. The base-token USD side is
 * selected by address, never by a symbol or array position.
 */
export function normalizeProviderTrades(
  payload: ProviderTradePage,
  policy: Policy,
  fetchedAt: string,
  maxTrades = 100,
): ProviderTrade[] {
  const fetchedAtMs = Date.parse(fetchedAt);
  const trades: ProviderTrade[] = [];
  for (const entry of payload.data ?? []) {
    const item = record(entry);
    const attributes = record(item?.attributes);
    if (!attributes || attributes.is_anomalous === true) continue;
    const fromToken = text(attributes.from_token_address);
    const toToken = text(attributes.to_token_address);
    if (!fromToken || !toToken) continue;
    const touchesPair =
      (fromToken === policy.baseMint && toToken === policy.quoteMint) ||
      (fromToken === policy.quoteMint && toToken === policy.baseMint);
    if (!touchesPair) continue;

    const price =
      toToken === policy.baseMint
        ? numeric(attributes.price_to_in_usd)
        : numeric(attributes.price_from_in_usd);
    const volume = numeric(attributes.volume_in_usd);
    const timestampText = text(attributes.block_timestamp);
    const timestampMs = timestampText ? Date.parse(timestampText) : Number.NaN;
    if (!price || price <= 0 || volume === undefined || volume < 0) continue;
    if (!Number.isFinite(timestampMs) || timestampMs > fetchedAtMs) continue;
    const id = text(item?.id) ?? text(attributes.tx_hash);
    if (!id) continue;
    const kind = text(attributes.kind);
    trades.push({
      id,
      price,
      volume,
      ...(kind === "buy" || kind === "sell" ? { side: kind } : {}),
      timestamp: new Date(timestampMs).toISOString(),
    });
  }
  trades.sort(
    (left, right) =>
      Date.parse(left.timestamp) - Date.parse(right.timestamp) ||
      left.id.localeCompare(right.id),
  );
  return trades.slice(-Math.max(1, maxTrades));
}

export function buildProviderObservation(
  input: ProviderObservationInput,
): Observation {
  const basePrice =
    input.metadata.baseMint === input.policy.baseMint
      ? input.metadata.baseTokenPriceUsd
      : input.metadata.quoteTokenPriceUsd;
  // The provider can repeat a bucket across pagination. Keep one candle per
  // timestamp (the last row wins) so evidence hashes and revision ordering
  // remain deterministic.
  const uniqueCandles = new Map(
    input.candles
      .filter(
        (candle) =>
          candle.complete === true &&
          Date.parse(candle.timestamp) <= Date.parse(input.fetchedAt),
      )
      .map((candle) => [Date.parse(candle.timestamp), candle]),
  );
  const candles = [...uniqueCandles.values()]
    .sort(
      (left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp),
    )
    .slice(-100);
  // OHLCV is denominated in the provider metadata's base token. It is only a
  // valid fallback for the policy price when that token is the policy base.
  const lastClose = candles.at(-1)?.close;
  const priceUsd =
    basePrice ??
    (input.metadata.baseMint === input.policy.baseMint &&
    typeof lastClose === "number" &&
    Number.isFinite(lastClose) &&
    lastClose > 0
      ? lastClose
      : null);
  return {
    id: `coingecko:${input.policy.id}:${input.metadata.poolAddress}:${input.fetchedAt}`,
    policyId: input.policy.id,
    network: "solana",
    baseMint: input.policy.baseMint,
    quoteMint: input.policy.quoteMint,
    dex: input.metadata.dex,
    poolAddress: input.metadata.poolAddress,
    fetchedAt: input.fetchedAt,
    source: "coingecko",
    trades: input.trades,
    candles,
    ...(priceUsd !== null ? { priceUsd } : {}),
  };
}

/**
 * Autonomous provider loop. One bulk metadata request runs every minute, while
 * each evidence cycle fetches trades plus completed OHLCV for a bounded number
 * of policies. The durable ledger counts every HTTP attempt before it leaves
 * the process, including retries.
 */
export class ProviderIngestion {
  private readonly store: PlatformStore;
  private readonly outbox: OutboxService;
  private readonly engine: PolicyEngine;
  private readonly client: CoinGeckoProvider;
  private readonly ledger?: DurableRateLedger;
  private readonly logger: ProviderLogger;
  private readonly metadataScheduler: StewardScheduler;
  private readonly evidenceScheduler: StewardScheduler;
  private readonly policiesPerCycle: number;
  private readonly metadataPollIntervalMs: number;
  private readonly evidencePollIntervalMs: number;
  private readonly admittedPolicyIds?: ReadonlySet<string>;
  private readonly admittedPolicySigners?: ReadonlyMap<string, string>;
  private readonly metadataMaxAgeMs: number;
  private readonly ohlcvTimeframe: "day" | "hour" | "minute";
  private readonly ohlcvAggregate: number;
  private readonly ohlcvLimit: number;
  private readonly maxTrades: number;
  private readonly now: () => Date;
  private readonly idFactory?: () => string;
  private readonly metadata = new Map<string, CachedPoolMetadata>();
  private readonly poolCursor = new Map<string, number>();
  private policyCursor = 0;
  private metadataRunning?: Promise<void>;
  private evidenceRunning?: Promise<void>;
  private lastMetadataAt: string | null = null;
  private lastEvidenceAt: string | null = null;
  private lastError: string | null = null;
  private lastDecisions = 0;
  private stopped = false;

  constructor(options: ProviderIngestionOptions) {
    this.store = options.store;
    this.outbox = options.outbox;
    this.engine = options.engine;
    this.client = options.client;
    this.ledger = options.ledger;
    this.logger = options.logger ?? DEFAULT_LOGGER;
    this.policiesPerCycle = Math.max(1, options.policiesPerCycle ?? 3);
    this.metadataPollIntervalMs = Math.max(
      0,
      options.metadataIntervalMs ?? 60_000,
    );
    this.evidencePollIntervalMs = Math.max(
      0,
      options.evidenceIntervalMs ?? 120_000,
    );
    this.admittedPolicyIds = options.admittedPolicyIds
      ? new Set(options.admittedPolicyIds)
      : undefined;
    this.admittedPolicySigners = options.admittedPolicySigners;
    this.metadataMaxAgeMs = Math.max(
      1,
      options.metadataMaxAgeMs ?? DEFAULT_METADATA_MAX_AGE_MS,
    );
    this.ohlcvTimeframe = options.ohlcvTimeframe ?? "minute";
    this.ohlcvAggregate = options.ohlcvAggregate ?? 5;
    this.ohlcvLimit = options.ohlcvLimit ?? 100;
    this.maxTrades = options.maxTrades ?? 100;
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory;
    this.metadataScheduler = new StewardScheduler({
      intervalMs: this.metadataPollIntervalMs,
      evaluate: () => this.refreshMetadata(),
      onError: (error) => this.recordError("metadata", error),
    });
    this.evidenceScheduler = new StewardScheduler({
      intervalMs: this.evidencePollIntervalMs,
      evaluate: () => this.runEvidenceCycle(),
      onError: (error) => this.recordError("evidence", error),
    });
  }

  start(): void {
    if (this.stopped) return;
    this.metadataScheduler.start();
    this.evidenceScheduler.start();
    void this.bootstrap();
  }

  async bootstrap(): Promise<void> {
    try {
      await this.refreshMetadata();
    } catch (error) {
      this.recordError("bootstrap", error);
    }
    try {
      await this.runEvidenceCycle();
    } catch (error) {
      this.recordError("bootstrap evidence", error);
    }
  }

  async refreshMetadata(): Promise<void> {
    if (this.metadataRunning) return this.metadataRunning;
    this.metadataRunning = this.doRefreshMetadata().finally(() => {
      this.metadataRunning = undefined;
    });
    return this.metadataRunning;
  }

  async runEvidenceCycle(): Promise<void> {
    if (this.evidenceRunning) return this.evidenceRunning;
    this.evidenceRunning = this.doRunEvidenceCycle().finally(() => {
      this.evidenceRunning = undefined;
    });
    return this.evidenceRunning;
  }

  async stopAndDrain(): Promise<void> {
    this.stopped = true;
    this.metadataScheduler.stop();
    this.evidenceScheduler.stop();
    await Promise.allSettled([
      this.metadataRunning,
      this.evidenceRunning,
      this.metadataScheduler.stopAndDrain(),
      this.evidenceScheduler.stopAndDrain(),
    ]);
  }

  status(): ProviderStatus {
    const running = Boolean(this.metadataRunning || this.evidenceRunning);
    const scheduled =
      this.metadataScheduler.isScheduled || this.evidenceScheduler.isScheduled;
    return {
      enabled: true,
      name: "coingecko",
      running,
      mode: "scheduled",
      status: running
        ? "running-cycle"
        : scheduled
          ? "waiting-for-next-cycle"
          : "stopped",
      metadataPollIntervalMs: this.metadataPollIntervalMs,
      evidencePollIntervalMs: this.evidencePollIntervalMs,
      lastMetadataAt: this.lastMetadataAt,
      lastEvidenceAt: this.lastEvidenceAt,
      lastError: this.lastError,
      lastDecisions: this.lastDecisions,
      rateBudget: this.ledger?.snapshot() ?? null,
    };
  }

  private async doRefreshMetadata(): Promise<void> {
    const addresses = [
      ...new Set(
        this.admittedPolicies().flatMap(
          (policy) => policy.approvedPoolAddresses,
        ),
      ),
    ].sort();
    if (!addresses.length) {
      this.lastMetadataAt = this.now().toISOString();
      return;
    }
    const parsed: Array<{ metadata: PoolMetadata; capturedAt: string }> = [];
    for (let offset = 0; offset < addresses.length; offset += 50) {
      const batch = addresses.slice(offset, offset + 50);
      const payload = await this.client.getPools(batch);
      const capturedAt = this.now().toISOString();
      for (const metadata of parsePoolMetadata(payload)) {
        parsed.push({ metadata, capturedAt });
      }
    }
    this.metadata.clear();
    for (const item of parsed) {
      this.metadata.set(item.metadata.poolAddress, item);
    }
    this.lastMetadataAt = parsed.at(-1)?.capturedAt ?? this.now().toISOString();
    this.lastError = null;
  }

  private async doRunEvidenceCycle(): Promise<void> {
    if (this.metadataRunning) {
      try {
        await this.metadataRunning;
      } catch (error) {
        this.recordError("metadata", error);
      }
    }
    const refreshLeadMs = Math.min(
      30_000,
      Math.floor(this.metadataMaxAgeMs / 4),
    );
    const candidateEvalTime = new Date(this.now().getTime() + refreshLeadMs);
    if (!this.metadata.size || !this.metadataIsFresh(candidateEvalTime)) {
      try {
        await this.refreshMetadata();
      } catch (error) {
        // A metadata outage must not leave the last live revision serving.
        // Continue with empty observations so the engine fails closed.
        this.recordError("metadata", error);
      }
    }
    const policies = this.admittedPolicies();
    if (!policies.length) {
      this.lastEvidenceAt = this.now().toISOString();
      this.lastDecisions = 0;
      return;
    }
    const selected = this.selectPolicies(policies);
    // Freeze both metadata and its capture time for this cycle. A concurrent
    // cache refresh must not make evidence already fetched in this cycle look
    // newer at publication.
    const metadataSnapshot = new Map(
      [...this.metadata].map(([poolAddress, cached]) => [
        poolAddress,
        { metadata: cached.metadata, capturedAt: cached.capturedAt },
      ]),
    );
    // This is the cycle's request-start clock. The publication clock below is
    // sampled only after all provider awaits, so a slow cycle cannot evaluate
    // evidence against a timestamp that has already expired.
    const fetchedAt = this.now().toISOString();
    let publicationAt = fetchedAt;
    let enqueued = 0;
    const buffered: Array<{
      policy: Policy;
      observations: Observation[];
      metadataCaptureTimes: string[];
    }> = [];
    for (const policy of selected) {
      try {
        const poolAddresses = this.selectPools(policy, metadataSnapshot);
        const observations: Observation[] = [];
        const metadataCaptureTimes: string[] = [];
        for (const poolAddress of poolAddresses) {
          const cached = metadataSnapshot.get(poolAddress);
          const metadata = cached?.metadata;
          if (
            !cached ||
            !metadata ||
            metadataForPolicy(policy, [metadata]).length !== 1
          )
            continue;
          try {
            const trades = normalizeProviderTrades(
              await this.client.getTrades(poolAddress),
              policy,
              fetchedAt,
              this.maxTrades,
            );
            const ohlcv = await this.client.getOhlcv(
              poolAddress,
              this.ohlcvTimeframe,
              this.ohlcvAggregate,
              this.ohlcvLimit,
            );
            observations.push(
              buildProviderObservation({
                policy,
                metadata,
                trades,
                candles: ohlcv.data,
                fetchedAt,
              }),
            );
            metadataCaptureTimes.push(cached.capturedAt);
          } catch (error) {
            this.recordError(`pool ${poolAddress}`, error);
          }
        }
        // Provider awaits may overlap a policy update. Never commit evidence
        // evaluated against an obsolete signed policy.
        const currentPolicy = this.store.getPolicy(policy.id);
        if (
          !currentPolicy ||
          JSON.stringify(currentPolicy) !== JSON.stringify(policy)
        ) {
          this.recordError(
            `policy ${policy.id}`,
            "policy changed during evidence fetch",
          );
          continue;
        }
        buffered.push({ policy, observations, metadataCaptureTimes });
      } catch (error) {
        this.recordError(`policy ${policy.id}`, error);
      }
    }
    const publishedAt = this.now();
    publicationAt = publishedAt.toISOString();
    for (const item of buffered) {
      // Re-read immediately before enqueue so a policy update that races the
      // publication step cannot produce an outbox event for stale policy data.
      const currentPolicy = this.store.getPolicy(item.policy.id);
      if (
        !currentPolicy ||
        JSON.stringify(currentPolicy) !== JSON.stringify(item.policy)
      ) {
        this.recordError(
          `policy ${item.policy.id}`,
          "policy changed before enqueue",
        );
        continue;
      }
      const evidenceFresh =
        item.metadataCaptureTimes.length > 0 &&
        item.metadataCaptureTimes.every((capturedAt) =>
          this.metadataIsFreshAt(capturedAt, publishedAt),
        );
      const earliestMetadataCaptureAt = Math.min(
        ...item.metadataCaptureTimes.map((capturedAt) =>
          Date.parse(capturedAt),
        ),
      );
      const metadataDeadlineAt = item.metadataCaptureTimes.length
        ? new Date(
            earliestMetadataCaptureAt + this.metadataMaxAgeMs,
          ).toISOString()
        : undefined;
      enqueueReplayablePolicyCycle(
        {
          store: this.store,
          outbox: this.outbox,
          engine: this.engine,
          now: () => publishedAt,
          ...(this.idFactory ? { idFactory: this.idFactory } : {}),
        },
        item.policy,
        evidenceFresh ? item.observations : [],
        publishedAt,
        metadataDeadlineAt,
      );
      enqueued += 1;
    }
    try {
      publicationAt = this.now().toISOString();
      const drained = this.outbox.drain(publicationAt);
      if (drained.errors.length) {
        this.lastError = drained.errors.map((error) => error.error).join("; ");
      }
    } catch (error) {
      this.recordError("outbox drain", error);
    } finally {
      this.lastEvidenceAt = publicationAt;
      this.lastDecisions = enqueued;
    }
  }

  private selectPolicies(policies: Policy[]): Policy[] {
    const ordered = [...policies].sort((left, right) =>
      left.id.localeCompare(right.id),
    );
    const count = Math.min(this.policiesPerCycle, ordered.length);
    const selected: Policy[] = [];
    for (let index = 0; index < count; index += 1) {
      selected.push(ordered[(this.policyCursor + index) % ordered.length]);
    }
    this.policyCursor = (this.policyCursor + count) % ordered.length;
    return selected;
  }

  private admittedPolicies(): Policy[] {
    const policies = this.store.listPolicies();
    return policies.filter((policy) => {
      if (this.admittedPolicyIds && !this.admittedPolicyIds.has(policy.id))
        return false;
      const expectedSigner = this.admittedPolicySigners?.get(policy.id);
      return (
        !expectedSigner ||
        signerMatchesBinding(policy.signerPublicKey, expectedSigner)
      );
    });
  }

  private selectPools(
    policy: Policy,
    metadata: ReadonlyMap<string, CachedPoolMetadata> = this.metadata,
  ): string[] {
    const eligible = policy.approvedPoolAddresses.filter((poolAddress) => {
      const cached = metadata.get(poolAddress);
      return Boolean(
        cached && metadataForPolicy(policy, [cached.metadata]).length === 1,
      );
    });
    if (!eligible.length) return [];
    const current = this.store.currentRevision(policy.id);
    if (
      current?.status === "live" &&
      current.activePoolAddress &&
      eligible.includes(current.activePoolAddress)
    ) {
      const remaining = eligible.filter(
        (poolAddress) => poolAddress !== current.activePoolAddress,
      );
      return [
        current.activePoolAddress,
        ...remaining.slice(0, Math.max(0, policy.corroborationThreshold - 1)),
      ];
    }
    const cursor = this.poolCursor.get(policy.id) ?? 0;
    const ordered = eligible.map(
      (_, index) => eligible[(cursor + index) % eligible.length],
    );
    const count = Math.min(policy.corroborationThreshold, ordered.length);
    this.poolCursor.set(policy.id, cursor + count);
    return ordered.slice(0, count);
  }

  private metadataIsFresh(now: Date): boolean {
    if (!this.lastMetadataAt || !this.metadata.size) return false;
    for (const cached of this.metadata.values()) {
      if (!this.metadataIsFreshAt(cached.capturedAt, now)) return false;
    }
    return this.metadataIsFreshAt(this.lastMetadataAt, now);
  }

  private metadataIsFreshAt(capturedAt: string, now: Date): boolean {
    const metadataAt = Date.parse(capturedAt);
    const nowMs = now.getTime();
    return (
      Number.isFinite(metadataAt) &&
      Number.isFinite(nowMs) &&
      metadataAt <= nowMs &&
      nowMs - metadataAt <= this.metadataMaxAgeMs
    );
  }

  private recordError(scope: string, error: unknown): void {
    this.lastError = `${scope}: ${error instanceof Error ? error.message : String(error)}`;
    this.logger.error(this.lastError);
  }
}
