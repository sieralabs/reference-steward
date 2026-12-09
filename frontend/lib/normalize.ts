import type {
  Decision,
  DecisionAction,
  FeedRevision,
  History,
  Lineage,
  MemoStatus,
  Observation,
  Policy,
  Receipt,
} from "./contracts";

type JsonRecord = Record<string, unknown>;

export class ContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContractError";
  }
}

const asRecord = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
    : [];

const asTimestamp = (value: unknown): string | null => {
  const text = asString(value);
  return text && !Number.isNaN(Date.parse(text)) ? text : null;
};

const requireRecord = (value: unknown, label: string): JsonRecord => {
  const record = asRecord(value);
  if (!record)
    throw new ContractError(`${label} response is not a JSON object.`);
  return record;
};

const requireString = (value: unknown, label: string): string => {
  const text = asString(value);
  if (!text)
    throw new ContractError(`${label} is missing from the API response.`);
  return text;
};

const requireTimestamp = (value: unknown, label: string): string => {
  const text = asTimestamp(value);
  if (!text)
    throw new ContractError(`${label} is missing or is not an ISO timestamp.`);
  return text;
};

const shortMint = (mint: string): string =>
  mint.length <= 10 ? mint : `${mint.slice(0, 4)}…${mint.slice(-4)}`;

const mintPairName = (baseMint: string, quoteMint: string): string =>
  `${shortMint(baseMint)} / ${shortMint(quoteMint)}`;

const ACTIONS: DecisionAction[] = [
  "publish",
  "switch",
  "hold",
  "restore",
  "rollback",
];

const asAction = (value: unknown): DecisionAction => {
  if (typeof value === "string" && ACTIONS.includes(value as DecisionAction)) {
    return value as DecisionAction;
  }
  throw new ContractError(`Unknown decision action: ${String(value)}.`);
};

const memoStatusFrom = (record: JsonRecord): MemoStatus => {
  const direct = record.memoStatus;
  if (
    direct === "pending" ||
    direct === "verified" ||
    direct === "not-verified"
  )
    return direct;
  const memo = asRecord(record.memo);
  const nested = memo?.status;
  if (nested === "verified") return "verified";
  if (nested === "not-verified" || nested === "failed") return "not-verified";
  if (nested === "pending" || nested === "not-checked") return "pending";
  if (record.memoVerified === true) return "verified";
  if (record.memoVerified === false) return "not-verified";
  return "pending";
};

export function normalizePolicy(value: unknown): Policy {
  const record = requireRecord(value, "Policy");
  const baseMint = requireString(record.baseMint, "Policy base mint");
  const quoteMint = requireString(record.quoteMint, "Policy quote mint");
  const approvedPools = asStringArray(
    record.approvedPools ?? record.approvedPoolAddresses,
  );
  return {
    id: requireString(record.id ?? record.policyId, "Policy id"),
    name: asString(record.name) ?? mintPairName(baseMint, quoteMint),
    network: requireString(record.network, "Policy network"),
    baseMint,
    quoteMint,
    approvedPools,
    corroborationThreshold: asNumber(record.corroborationThreshold),
    hysteresisWindow: asNumber(record.hysteresisWindow),
    version: asNumber(record.version),
    signer: asString(record.signer ?? record.signerPublicKey),
    signature: asString(record.signature),
    maxObservationAgeMs: asNumber(record.maxObservationAgeMs),
    holdAfterFailures: asNumber(record.holdAfterFailures),
  };
}

export function normalizeRevision(
  value: unknown,
  expectedPolicyId?: string,
): FeedRevision {
  const record = requireRecord(value, "Feed revision");
  const revision = asNumber(record.revision);
  if (revision === null || revision < 0)
    throw new ContractError("Feed revision number is missing or invalid.");
  const status = record.status;
  if (status !== "live" && status !== "unavailable") {
    throw new ContractError(
      'Feed status must be explicitly "live" or "unavailable".',
    );
  }
  const observationIds = asStringArray(record.observationIds);
  return {
    policyId: requireString(
      record.policyId ?? expectedPolicyId,
      "Feed policy id",
    ),
    revision,
    activePoolAddress: asString(record.activePoolAddress ?? record.activePool),
    status,
    priceUsd: asNumber(record.priceUsd),
    evidenceHash: requireString(record.evidenceHash, "Feed evidence hash"),
    signature: asString(record.signature),
    timestamp: requireTimestamp(record.timestamp, "Feed timestamp"),
    observationId: asString(record.observationId) ?? observationIds[0] ?? null,
    decisionId: asString(record.decisionId),
  };
}

export function normalizeDecision(value: unknown): Decision {
  const record = requireRecord(value, "Decision");
  return {
    id: requireString(record.id, "Decision id"),
    policyId: requireString(record.policyId, "Decision policy id"),
    action: asAction(record.action),
    reason: requireString(record.reason, "Decision reason"),
    evidencePointers: asStringArray(record.evidencePointers),
    timestamp: requireTimestamp(record.timestamp, "Decision timestamp"),
    observationIds: asStringArray(record.observationIds),
    activePoolAddress: asString(record.activePoolAddress),
  };
}

export function normalizeObservation(value: unknown): Observation {
  const record = requireRecord(value, "Observation");
  const candles = Array.isArray(record.candles) ? record.candles : [];
  const completeFromCandles = candles.filter(
    (candle) => asRecord(candle)?.complete === true,
  ).length;
  const completeCandles =
    asNumber(record.completeCandles) ??
    (candles.length > 0 ? completeFromCandles : null);
  return {
    id: requireString(record.id, "Observation id"),
    network: requireString(record.network, "Observation network"),
    baseMint: requireString(record.baseMint, "Observation base mint"),
    quoteMint: requireString(record.quoteMint, "Observation quote mint"),
    poolAddress: requireString(record.poolAddress, "Observation pool address"),
    dex: asString(record.dex) ?? "unknown",
    priceUsd: asNumber(record.priceUsd),
    fetchedAt: requireTimestamp(record.fetchedAt, "Observation timestamp"),
    source: asString(record.source) ?? "unknown",
    completeCandles,
  };
}

export function normalizeReceipt(value: unknown): Receipt {
  const record = requireRecord(value, "Receipt");
  return {
    id: requireString(record.id, "Receipt id"),
    policyId: asString(record.policyId),
    decisionId: asString(record.decisionId),
    bundleId: asString(record.evidenceBundleId ?? record.bundleId),
    evidenceHash: requireString(record.evidenceHash, "Receipt evidence hash"),
    memoSignature: asString(record.memoSignature),
    memoStatus: memoStatusFrom(record),
    explorerUrl: asString(record.explorerUrl),
    observationIds: asStringArray(record.observationIds),
    createdAt: asTimestamp(record.createdAt),
  };
}

export function normalizeHistory(value: unknown): History {
  const record = Array.isArray(value)
    ? { decisions: value, revisions: [] }
    : requireRecord(value, "History");
  if (!Array.isArray(record.decisions))
    throw new ContractError("History response is missing a decisions array.");
  const revisions = Array.isArray(record.revisions)
    ? record.revisions.map((item) => normalizeRevision(item))
    : [];
  const decisions = record.decisions.map((item) => normalizeDecision(item));
  decisions.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { revisions, decisions };
}

export function normalizeLineage(
  value: unknown,
  expectedPolicyId: string,
): Lineage {
  const record = requireRecord(value, "Lineage");
  const revision = normalizeRevision(
    record.revision ?? record.feed,
    expectedPolicyId,
  );
  const observations = Array.isArray(record.observations)
    ? record.observations.map((item) => normalizeObservation(item))
    : [];
  return {
    revision,
    observations,
    decision:
      record.decision == null ? null : normalizeDecision(record.decision),
    receipt: record.receipt == null ? null : normalizeReceipt(record.receipt),
  };
}

export function lastDecision(decisions: Decision[]): Decision | null {
  return decisions.length > 0 ? decisions[0] : null;
}
