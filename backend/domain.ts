import { createHash } from "node:crypto";

export type Network = "solana";
export type OhlcvTimeframe = "day" | "hour" | "minute";
export type FeedStatus = "live" | "unavailable";
export type DecisionAction =
  "publish" | "switch" | "hold" | "restore" | "rollback";

export interface Trade {
  id: string;
  price: number;
  volume: number;
  side?: "buy" | "sell";
  timestamp: string;
}

export interface Candle {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  complete: boolean;
}

export interface PoolIdentity {
  network: Network;
  baseMint: string;
  quoteMint: string;
  dex: string;
  poolAddress: string;
}

export interface Observation extends PoolIdentity {
  id: string;
  trades: readonly Trade[];
  candles: readonly Candle[];
  fetchedAt: string;
  source: "coingecko" | "fixture";
  endpoint: string;
}

export interface Policy {
  id: string;
  version: number;
  network: Network;
  baseMint: string;
  quoteMint: string;
  approvedPools: readonly string[];
  corroborationThreshold: number;
  hysteresisWindow: number;
  maxObservationAgeMs: number;
  holdAfterFailures: number;
  signerPublicKey: string;
  signature: string;
}

export interface EvidencePointer {
  observationId: string;
  poolAddress: string;
  accepted: boolean;
  reason: string;
}

export interface Decision {
  action: DecisionAction;
  policyId: string;
  policyVersion: number;
  poolAddress?: string;
  reason: string;
  evidence: readonly EvidencePointer[];
  timestamp: string;
  evidenceHash: string;
}

export interface FeedRevision {
  policyId: string;
  revision: number;
  activePoolAddress?: string;
  status: FeedStatus;
  evidenceHash: string;
  signature?: string;
  timestamp: string;
}

export interface Receipt {
  id: string;
  evidenceBundle: unknown;
  evidenceHash: string;
  memoSignature?: string;
  explorerUrl?: string;
}

export interface PolicyState {
  status: FeedStatus;
  activePoolAddress?: string;
  consecutiveFailures: number;
  candidatePoolAddress?: string;
  candidateVotes: number;
}

/** Raised when a policy is structurally unsafe and must not be evaluated. */
export class PolicyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyValidationError";
  }
}

/** Raised when an observation cannot support a live decision. */
export class ObservationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ObservationValidationError";
  }
}

/** Lower numbers are preferred when two observations describe the same pool. */
export const SOURCE_PRIORITY: Readonly<Record<Observation["source"], number>> =
  {
    coingecko: 0,
    fixture: 1,
  };

export const sourcePriority = (source: string): number =>
  SOURCE_PRIORITY[source as Observation["source"]] ?? 99;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;
const timestampValue = (value: unknown): number => {
  if (typeof value !== "string") return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const canonicalize = (value: unknown): string => {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(",")}}`;
};

export const canonicalIdentity = (identity: PoolIdentity): string =>
  canonicalize({
    network: identity.network,
    baseMint: identity.baseMint,
    quoteMint: identity.quoteMint,
    dex: identity.dex,
    poolAddress: identity.poolAddress,
  });

export const canonicalEvidence = (bundle: unknown): string =>
  `reference-steward:evidence:v1:${canonicalize(bundle)}`;
export const hashEvidence = (bundle: unknown): string =>
  createHash("sha256").update(canonicalEvidence(bundle)).digest("hex");

/**
 * Exact identity match. Orientation may be reversed only when both exact mint
 * addresses match; a shared symbol or a different mint never matches.
 */
export function sameMints(
  a: Pick<PoolIdentity, "network" | "baseMint" | "quoteMint">,
  b: Pick<PoolIdentity, "network" | "baseMint" | "quoteMint">,
): boolean {
  return (
    a.network === b.network &&
    ((a.baseMint === b.baseMint && a.quoteMint === b.quoteMint) ||
      (a.baseMint === b.quoteMint && a.quoteMint === b.baseMint))
  );
}

export function validatePolicy(policy: Policy): void {
  if (policy === null || typeof policy !== "object")
    throw new PolicyValidationError("Policy must be an object");
  if (!isNonEmptyString(policy.id))
    throw new PolicyValidationError("Policy id is required");
  if (!Number.isInteger(policy.version) || policy.version < 1)
    throw new PolicyValidationError(
      "Policy version must be a positive integer",
    );
  if (policy.network !== "solana")
    throw new PolicyValidationError("Policy network must be solana");
  if (
    !isNonEmptyString(policy.baseMint) ||
    !isNonEmptyString(policy.quoteMint) ||
    policy.baseMint === policy.quoteMint
  ) {
    throw new PolicyValidationError("Policy requires distinct exact mints");
  }
  if (!Array.isArray(policy.approvedPools) || policy.approvedPools.length === 0)
    throw new PolicyValidationError(
      "Policy requires at least one approved pool",
    );
  if (policy.approvedPools.some((pool) => !isNonEmptyString(pool)))
    throw new PolicyValidationError(
      "Approved pools must be non-empty addresses",
    );
  if (new Set(policy.approvedPools).size !== policy.approvedPools.length)
    throw new PolicyValidationError("Approved pools must be unique");
  if (
    !Number.isInteger(policy.corroborationThreshold) ||
    policy.corroborationThreshold < 1
  ) {
    throw new PolicyValidationError(
      "Corroboration threshold must be a positive integer",
    );
  }
  if (!Number.isInteger(policy.hysteresisWindow) || policy.hysteresisWindow < 1)
    throw new PolicyValidationError(
      "Hysteresis window must be a positive integer",
    );
  if (
    !isFiniteNumber(policy.maxObservationAgeMs) ||
    policy.maxObservationAgeMs <= 0
  )
    throw new PolicyValidationError("Maximum observation age must be positive");
  if (
    !Number.isInteger(policy.holdAfterFailures) ||
    policy.holdAfterFailures < 1
  )
    throw new PolicyValidationError(
      "Hold-after-failures must be a positive integer",
    );
  if (
    !isNonEmptyString(policy.signerPublicKey) ||
    !isNonEmptyString(policy.signature)
  )
    throw new PolicyValidationError("Policy must be signed");
}

/**
 * Structural, freshness, and evidence-completeness checks for one observation.
 *
 * When a policy is supplied the observation must match its exact network, mint
 * pair, and approved pool set. Every observation needs at least one recent
 * trade and a non-empty list of completed candles. Empty lists are rejected
 * explicitly; callers must never filter missing evidence away and then accept
 * the remaining empty observation. Pass the evaluation clock when checking
 * freshness and future timestamps; without it those checks are skipped so
 * fixtures remain clock-independent.
 */
export function validateObservation(
  observation: Observation,
  policy?: Policy,
  now?: number,
): void {
  if (observation === null || typeof observation !== "object")
    throw new ObservationValidationError("Observation must be an object");
  if (!isNonEmptyString(observation.id))
    throw new ObservationValidationError("Observation id is required");
  if (observation.network !== "solana")
    throw new ObservationValidationError("Observation network must be solana");
  if (
    !isNonEmptyString(observation.baseMint) ||
    !isNonEmptyString(observation.quoteMint)
  )
    throw new ObservationValidationError(
      "Observation requires exact base and quote mints",
    );
  if (observation.baseMint === observation.quoteMint)
    throw new ObservationValidationError("Observation mints must differ");
  if (!isNonEmptyString(observation.dex))
    throw new ObservationValidationError("Observation dex is required");
  if (!isNonEmptyString(observation.poolAddress))
    throw new ObservationValidationError(
      "Observation pool address is required",
    );
  if (!isNonEmptyString(observation.endpoint))
    throw new ObservationValidationError("Observation endpoint is required");
  if (observation.source !== "coingecko" && observation.source !== "fixture")
    throw new ObservationValidationError("Observation source is invalid");
  if (policy) {
    validatePolicy(policy);
    if (!sameMints(observation, policy))
      throw new ObservationValidationError(
        "Observation network and exact mint pair must match the policy",
      );
    if (!policy.approvedPools.includes(observation.poolAddress))
      throw new ObservationValidationError(
        "Observation pool is not approved by the policy",
      );
  }
  if (!isNonEmptyString(observation.fetchedAt))
    throw new ObservationValidationError("Observation fetchedAt is required");
  const fetchedAt = Date.parse(observation.fetchedAt);
  if (!Number.isFinite(fetchedAt))
    throw new ObservationValidationError(
      "Observation fetchedAt must be a valid ISO timestamp",
    );
  if (now !== undefined && fetchedAt > now)
    throw new ObservationValidationError(
      "Observation fetchedAt is in the future",
    );
  if (
    policy &&
    now !== undefined &&
    now - fetchedAt > policy.maxObservationAgeMs
  )
    throw new ObservationValidationError("Observation is stale");

  if (!Array.isArray(observation.trades) || observation.trades.length === 0)
    throw new ObservationValidationError(
      "Observation requires at least one trade",
    );
  const tradeIds = new Set<string>();
  let hasRecentTrade = false;
  for (const trade of observation.trades) {
    if (trade === null || typeof trade !== "object")
      throw new ObservationValidationError("Trade must be an object");
    if (!isNonEmptyString(trade.id))
      throw new ObservationValidationError("Trade id is required");
    if (tradeIds.has(trade.id))
      throw new ObservationValidationError(`Duplicate trade id ${trade.id}`);
    tradeIds.add(trade.id);
    if (!isFiniteNumber(trade.price) || trade.price <= 0)
      throw new ObservationValidationError(
        `Trade ${trade.id} has an invalid price`,
      );
    if (!isFiniteNumber(trade.volume) || trade.volume < 0)
      throw new ObservationValidationError(
        `Trade ${trade.id} has an invalid volume`,
      );
    if (
      trade.side !== undefined &&
      trade.side !== "buy" &&
      trade.side !== "sell"
    )
      throw new ObservationValidationError(
        `Trade ${trade.id} has an invalid side`,
      );
    if (!isNonEmptyString(trade.timestamp))
      throw new ObservationValidationError(
        `Trade ${trade.id} requires a timestamp`,
      );
    const tradeAt = Date.parse(trade.timestamp);
    if (!Number.isFinite(tradeAt))
      throw new ObservationValidationError(
        `Trade ${trade.id} has an invalid timestamp`,
      );
    if (now !== undefined && tradeAt > now)
      throw new ObservationValidationError(
        `Trade ${trade.id} is in the future`,
      );
    if (tradeAt > fetchedAt)
      throw new ObservationValidationError(
        `Trade ${trade.id} is after the observation fetch time`,
      );
    if (
      policy &&
      now !== undefined &&
      now - tradeAt <= policy.maxObservationAgeMs
    )
      hasRecentTrade = true;
  }
  if (policy && now !== undefined && !hasRecentTrade)
    throw new ObservationValidationError("Observation has no recent trades");

  if (!Array.isArray(observation.candles) || observation.candles.length === 0)
    throw new ObservationValidationError(
      "Observation requires at least one completed candle",
    );
  const candleTimestamps = new Set<number>();
  for (const candle of observation.candles) {
    if (candle === null || typeof candle !== "object")
      throw new ObservationValidationError("Candle must be an object");
    if (!isNonEmptyString(candle.timestamp))
      throw new ObservationValidationError("Candle timestamp is required");
    const candleAt = Date.parse(candle.timestamp);
    if (!Number.isFinite(candleAt))
      throw new ObservationValidationError(
        "Candle timestamp must be a valid ISO timestamp",
      );
    if (now !== undefined && candleAt > now)
      throw new ObservationValidationError("Candle timestamp is in the future");
    if (candleAt > fetchedAt)
      throw new ObservationValidationError(
        "Candle timestamp is after the observation fetch time",
      );
    if (candleTimestamps.has(candleAt))
      throw new ObservationValidationError(
        `Duplicate candle timestamp ${candle.timestamp}`,
      );
    candleTimestamps.add(candleAt);
    if (candle.complete !== true)
      throw new ObservationValidationError(
        "Incomplete candles cannot support a live decision",
      );
    if (
      ![
        candle.open,
        candle.high,
        candle.low,
        candle.close,
        candle.volume,
      ].every(isFiniteNumber)
    )
      throw new ObservationValidationError(
        "Candle values must be finite numbers",
      );
    if (
      candle.open <= 0 ||
      candle.high <= 0 ||
      candle.low <= 0 ||
      candle.close <= 0
    )
      throw new ObservationValidationError("Candle prices must be positive");
    if (candle.volume < 0)
      throw new ObservationValidationError("Candle volume cannot be negative");
    if (
      candle.high < candle.low ||
      candle.high < candle.open ||
      candle.high < candle.close ||
      candle.low > candle.open ||
      candle.low > candle.close
    ) {
      throw new ObservationValidationError(
        "Candle OHLC values are inconsistent",
      );
    }
  }
}

/**
 * Canonical content projection. The observation id, fetch timestamp, and
 * endpoint are deliberately excluded: replaying the same trades and candles
 * with new delivery metadata must not create an independent vote or a new
 * evidence hash.
 */
export function canonicalObservationEvidence(
  observation: Observation,
): unknown {
  if (observation === null || typeof observation !== "object")
    return { invalid: true };
  const trades = (Array.isArray(observation.trades) ? observation.trades : [])
    .map((trade) => ({
      id: trade?.id,
      price: trade?.price,
      volume: trade?.volume,
      side: trade?.side ?? null,
      timestamp: trade?.timestamp,
    }))
    .sort(
      (a, b) =>
        compareText(String(a.id ?? ""), String(b.id ?? "")) ||
        compareText(String(a.timestamp ?? ""), String(b.timestamp ?? "")) ||
        Number(a.price ?? 0) - Number(b.price ?? 0) ||
        Number(a.volume ?? 0) - Number(b.volume ?? 0) ||
        compareText(String(a.side ?? ""), String(b.side ?? "")),
    );
  const candles = (
    Array.isArray(observation.candles) ? observation.candles : []
  )
    .map((candle) => ({
      timestamp: candle?.timestamp,
      open: candle?.open,
      high: candle?.high,
      low: candle?.low,
      close: candle?.close,
      volume: candle?.volume,
      complete: candle?.complete,
    }))
    .sort((a, b) =>
      compareText(String(a.timestamp ?? ""), String(b.timestamp ?? "")),
    );
  return {
    network: observation.network,
    baseMint: observation.baseMint,
    quoteMint: observation.quoteMint,
    dex: observation.dex,
    poolAddress: observation.poolAddress,
    source: observation.source,
    trades,
    candles,
  };
}

/**
 * Content identity used to reject duplicate corroboration.
 */
export function observationFingerprint(observation: Observation): string {
  return createHash("sha256")
    .update(canonicalize(canonicalObservationEvidence(observation)))
    .digest("hex");
}

const safeFingerprint = (observation: Observation): string => {
  try {
    return observationFingerprint(observation);
  } catch {
    return "";
  }
};

/**
 * Deterministic total order for observations: pool, source priority, newest
 * fetch first, id, then content fingerprint. Reordering the input array must
 * never change a decision or its evidence hash.
 */
export function sortObservations(
  observations: readonly Observation[],
): Observation[] {
  return observations
    .map((observation, index) => ({
      observation,
      index,
      pool:
        typeof observation?.poolAddress === "string"
          ? observation.poolAddress
          : "",
      priority: sourcePriority(String(observation?.source ?? "")),
      fetchedAt: timestampValue(observation?.fetchedAt),
      id: typeof observation?.id === "string" ? observation.id : "",
      fingerprint: safeFingerprint(observation),
    }))
    .sort(
      (a, b) =>
        compareText(a.pool, b.pool) ||
        a.priority - b.priority ||
        b.fetchedAt - a.fetchedAt ||
        compareText(a.id, b.id) ||
        compareText(a.fingerprint, b.fingerprint) ||
        a.index - b.index,
    )
    .map((item) => item.observation);
}

/**
 * Sorted observations with duplicate content removed. This is used for
 * evidence hashing so replaying the same event under a new id or fetch time
 * cannot change the hash of an otherwise identical decision.
 */
export function uniqueObservations(
  observations: readonly Observation[],
): Observation[] {
  const seen = new Set<string>();
  const unique: Observation[] = [];
  const stable = [...observations].sort(
    (a, b) =>
      compareText(safeFingerprint(a), safeFingerprint(b)) ||
      compareText(
        typeof a?.poolAddress === "string" ? a.poolAddress : "",
        typeof b?.poolAddress === "string" ? b.poolAddress : "",
      ) ||
      compareText(
        typeof a?.source === "string" ? a.source : "",
        typeof b?.source === "string" ? b.source : "",
      ),
  );
  for (const observation of stable) {
    const key = safeFingerprint(observation);
    if (key.length > 0 && seen.has(key)) continue;
    if (key.length > 0) seen.add(key);
    unique.push(observation);
  }
  return unique;
}

export function normalizePoolIdentity(value: PoolIdentity): PoolIdentity {
  if (value.baseMint === value.quoteMint)
    throw new Error("Pool mints must differ");
  return {
    ...value,
    network: "solana",
    dex: value.dex.trim(),
    poolAddress: value.poolAddress.trim(),
  };
}

export const filterCompleteCandles = (candles: readonly Candle[]): Candle[] =>
  candles.filter((c) => c.complete);
