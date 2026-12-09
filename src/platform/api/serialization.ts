import {
  Decision,
  EvidenceBundle,
  FeedRevision,
  Observation,
  Policy,
  Receipt,
} from "../types";
import {
  DEFAULT_HOLD_AFTER_FAILURES,
  DEFAULT_MAX_OBSERVATION_AGE_MS,
} from "./signature";

export class PolicyInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyInputError";
  }
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PolicyInputError(`${label} must be an object`);
  }
  return value as JsonRecord;
}

function requiredString(
  value: unknown,
  label: string,
  maxLength = 256,
): string {
  if (typeof value !== "string" || !value.trim())
    throw new PolicyInputError(`${label} is required`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength)
    throw new PolicyInputError(`${label} is too long`);
  return trimmed;
}

function optionalString(
  value: unknown,
  label: string,
  maxLength = 256,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requiredString(value, label, maxLength);
}

function positiveInteger(
  value: unknown,
  label: string,
  fallback?: number,
): number {
  if (value === undefined || value === null) {
    if (fallback !== undefined) return fallback;
    throw new PolicyInputError(`${label} is required`);
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new PolicyInputError(`${label} must be a positive integer`);
  }
  return value;
}

/**
 * Accepts both platform field names and the operator-console aliases
 * (`approvedPools`, `signer`) so a single signed policy can be posted by either
 * client without changing the persisted platform shape.
 */
export function normalizePolicyInput(value: unknown): Policy {
  const input = asRecord(value, "policy");
  const id = requiredString(input.id, "policy.id", 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) {
    throw new PolicyInputError(
      "policy.id may contain only letters, digits, dot, underscore, colon, and hyphen",
    );
  }
  const network = requiredString(
    input.network ?? "solana",
    "policy.network",
    32,
  );
  if (network !== "solana")
    throw new PolicyInputError("policy.network must be solana");
  const baseMint = requiredString(input.baseMint, "policy.baseMint");
  const quoteMint = requiredString(input.quoteMint, "policy.quoteMint");
  if (baseMint === quoteMint)
    throw new PolicyInputError("policy mints must be distinct");

  const approvedRaw = input.approvedPoolAddresses ?? input.approvedPools;
  if (!Array.isArray(approvedRaw) || approvedRaw.length === 0) {
    throw new PolicyInputError(
      "policy.approvedPoolAddresses must contain at least one pool",
    );
  }
  const approvedPoolAddresses = [
    ...new Set(
      approvedRaw.map((pool, index) =>
        requiredString(pool, `policy.approvedPoolAddresses[${index}]`),
      ),
    ),
  ];
  if (approvedPoolAddresses.length > 64)
    throw new PolicyInputError("policy has too many approved pools");

  const signerPublicKey = requiredString(
    input.signerPublicKey ?? input.signer,
    "policy.signerPublicKey",
    4096,
  );
  const signature = requiredString(input.signature, "policy.signature", 4096);
  const version = positiveInteger(input.version, "policy.version");
  const name = optionalString(input.name, "policy.name", 120);
  const maxObservationAgeMs =
    input.maxObservationAgeMs === undefined
      ? DEFAULT_MAX_OBSERVATION_AGE_MS
      : positiveInteger(
          input.maxObservationAgeMs,
          "policy.maxObservationAgeMs",
        );
  const holdAfterFailures =
    input.holdAfterFailures === undefined
      ? DEFAULT_HOLD_AFTER_FAILURES
      : positiveInteger(input.holdAfterFailures, "policy.holdAfterFailures");

  return {
    id,
    network,
    baseMint,
    quoteMint,
    approvedPoolAddresses,
    corroborationThreshold: positiveInteger(
      input.corroborationThreshold,
      "policy.corroborationThreshold",
    ),
    hysteresisWindow: positiveInteger(
      input.hysteresisWindow,
      "policy.hysteresisWindow",
    ),
    signerPublicKey,
    signature,
    version,
    ...(name ? { name } : {}),
    maxObservationAgeMs,
    holdAfterFailures,
  };
}

export interface ObservationInputOptions {
  policyId: string;
  /** Clock used when a captured observation omits fetchedAt. */
  now?: Date;
}

/**
 * Normalizes captured backend observations and the lighter operator-console
 * observation shape. Console observations carry `completeCandles` rather than
 * full candles; a zero count is represented as one incomplete candle so the
 * backend engine refuses it instead of accidentally accepting empty evidence.
 */
export function normalizeObservationInput(
  value: unknown,
  options: ObservationInputOptions,
): Observation {
  const input = asRecord(value, "observation");
  const id = requiredString(input.id, "observation.id");
  const network = requiredString(
    input.network ?? "solana",
    "observation.network",
    32,
  );
  if (network !== "solana")
    throw new PolicyInputError("observation.network must be solana");
  const baseMint = requiredString(input.baseMint, "observation.baseMint");
  const quoteMint = requiredString(input.quoteMint, "observation.quoteMint");
  if (baseMint === quoteMint)
    throw new PolicyInputError("observation mints must be distinct");
  const poolAddress = requiredString(
    input.poolAddress,
    "observation.poolAddress",
  );
  const fetchedAtRaw = input.fetchedAt;
  if (fetchedAtRaw !== undefined && fetchedAtRaw !== null) {
    if (
      typeof fetchedAtRaw !== "string" ||
      Number.isNaN(Date.parse(fetchedAtRaw))
    )
      throw new PolicyInputError("observation.fetchedAt must be a valid date");
  }
  const fetchedAt =
    typeof fetchedAtRaw === "string"
      ? fetchedAtRaw
      : (options.now ?? new Date()).toISOString();
  const priceUsd =
    typeof input.priceUsd === "number" && Number.isFinite(input.priceUsd)
      ? input.priceUsd
      : null;
  const completeCandles =
    typeof input.completeCandles === "number" &&
    Number.isInteger(input.completeCandles)
      ? Math.max(0, input.completeCandles)
      : undefined;
  if (completeCandles !== undefined && completeCandles > 500)
    throw new PolicyInputError("observation.completeCandles is too large");

  let trades: unknown[] | undefined;
  if (Array.isArray(input.trades)) trades = input.trades;
  else if (completeCandles && completeCandles > 0) {
    trades = [
      {
        id: `${id}-trade`,
        price: priceUsd ?? 0,
        volume: 0,
        timestamp: fetchedAt,
      },
    ];
  }

  let candles: unknown[] | undefined;
  if (Array.isArray(input.candles)) candles = input.candles;
  else if (completeCandles !== undefined) {
    candles =
      completeCandles > 0
        ? Array.from({ length: completeCandles }, (_, index) => ({
            timestamp: new Date(
              Date.parse(fetchedAt) - (completeCandles - 1 - index) * 60_000,
            ).toISOString(),
            open: priceUsd ?? 0,
            high: priceUsd ?? 0,
            low: priceUsd ?? 0,
            close: priceUsd ?? 0,
            volume: 0,
            complete: true,
          }))
        : [
            {
              timestamp: fetchedAt,
              open: priceUsd ?? 0,
              high: priceUsd ?? 0,
              low: priceUsd ?? 0,
              close: priceUsd ?? 0,
              volume: 0,
              complete: false,
            },
          ];
  }

  return {
    id,
    policyId: options.policyId,
    poolAddress,
    network,
    baseMint,
    quoteMint,
    dex: optionalString(input.dex, "observation.dex", 64) ?? "unknown",
    fetchedAt,
    source:
      optionalString(input.source, "observation.source", 64) ?? "captured",
    ...(trades ? { trades } : {}),
    ...(candles ? { candles } : {}),
    ...(priceUsd !== null ? { priceUsd } : {}),
    ...(completeCandles !== undefined ? { completeCandles } : {}),
  };
}

export function normalizeObservationList(
  value: unknown,
  options: ObservationInputOptions,
): Observation[] {
  if (!Array.isArray(value))
    throw new PolicyInputError("observations must be an array");
  if (value.length === 0)
    throw new PolicyInputError("at least one observation is required");
  if (value.length > 500) throw new PolicyInputError("too many observations");
  return value.map((item) => normalizeObservationInput(item, options));
}

// ---------------------------------------------------------------------------
// Response shapes consumed by the operator console
// ---------------------------------------------------------------------------

export function serializePolicy(policy: Policy) {
  return {
    ...policy,
    approvedPools: [...policy.approvedPoolAddresses],
    signer: policy.signerPublicKey,
    maxObservationAgeMs:
      policy.maxObservationAgeMs ?? DEFAULT_MAX_OBSERVATION_AGE_MS,
    holdAfterFailures: policy.holdAfterFailures ?? DEFAULT_HOLD_AFTER_FAILURES,
  };
}

export function serializeRevision(revision: FeedRevision) {
  return {
    policyId: revision.policyId,
    revision: revision.revision,
    activePoolAddress: revision.activePoolAddress ?? null,
    status: revision.status,
    priceUsd: revision.priceUsd ?? null,
    evidenceHash: revision.evidenceHash,
    signature: revision.signature ?? null,
    timestamp: revision.timestamp,
    observationId: revision.observationId ?? null,
    decisionId: revision.decisionId,
    ...(revision.policyVersion !== undefined
      ? { policyVersion: revision.policyVersion }
      : {}),
  };
}

export function serializeReceipt(receipt: Receipt) {
  const bundle = receipt.evidenceBundle as Partial<EvidenceBundle> | undefined;
  const observations = Array.isArray(bundle?.observations)
    ? bundle.observations
    : [];
  return {
    ...receipt,
    bundleId: receipt.evidenceBundleId,
    memoVerified: receipt.memoStatus === "verified",
    memoSignature: receipt.memoSignature ?? null,
    explorerUrl: receipt.explorerUrl ?? null,
    observationIds: observations
      .map((observation) => observation.id)
      .filter(Boolean),
    decisionId: receipt.decisionId,
  };
}

export function serializeDecision(decision: Decision) {
  return {
    ...decision,
    evidencePointers: [...decision.evidencePointers],
    observationIds: [...decision.observationIds],
  };
}

export function serializeLineage(input: {
  revision: FeedRevision;
  decision?: Decision;
  receipt?: Receipt;
  observations: Observation[];
}) {
  return {
    revision: serializeRevision(input.revision),
    decision: input.decision ? serializeDecision(input.decision) : null,
    receipt: input.receipt ? serializeReceipt(input.receipt) : null,
    observations: input.observations,
  };
}
