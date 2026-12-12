import { createHash } from "node:crypto";

export type FeedStatus = "live" | "unavailable";
export type DecisionAction =
  "publish" | "switch" | "hold" | "restore" | "rollback";
export type DecisionKind = "policy-invalidation";

export interface Observation {
  id: string;
  policyId: string;
  poolAddress: string;
  network: string;
  baseMint: string;
  quoteMint: string;
  dex: string;
  fetchedAt: string;
  trades?: unknown[];
  candles?: unknown[];
  source?: string;
  priceUsd?: number | null;
  completeCandles?: number;
}

export interface Policy {
  id: string;
  network: string;
  baseMint: string;
  quoteMint: string;
  approvedPoolAddresses: string[];
  corroborationThreshold: number;
  hysteresisWindow: number;
  signerPublicKey: string;
  version: number;
  /** Human-readable label used by the operator console. */
  name?: string;
  /** Ed25519 (or explicitly enabled fixture) signature over the policy payload. */
  signature?: string;
  /** Backend policy tuning retained with each signed version. */
  maxObservationAgeMs?: number;
  holdAfterFailures?: number;
}

export interface Decision {
  id: string;
  policyId: string;
  action: DecisionAction;
  /** Durable marker for holds emitted by a signed policy version update. */
  kind?: DecisionKind;
  reason: string;
  evidencePointers: string[];
  timestamp: string;
  observationIds: string[];
  activePoolAddress?: string;
  priceUsd?: number | null;
  /** Signed policy version that produced this decision, when known. */
  policyVersion?: number;
  /** Runtime state supplied to the policy engine before this decision. */
  initialRuntimeState?: PolicyRuntimeState;
  signature?: string;
}

export interface FeedRevision {
  policyId: string;
  revision: number;
  activePoolAddress?: string;
  status: FeedStatus;
  evidenceHash: string;
  signature?: string;
  decisionId: string;
  timestamp: string;
  priceUsd?: number | null;
  observationId?: string | null;
  /** Signed policy version active when this revision was appended. */
  policyVersion?: number;
}

/** Durable operational state of one policy's feed, used by the policy engine. */
export interface PolicyRuntimeState {
  /** Signed policy version that produced this state. */
  policyVersion?: number;
  /** Decision that owns this persisted transition, when produced by a cycle. */
  transitionId?: string;
  status: FeedStatus;
  activePoolAddress?: string;
  consecutiveFailures: number;
  candidatePoolAddress?: string;
  candidateVotes: number;
}

/**
 * Runtime adapter boundary. The platform never reimplements backend policy
 * rules; it calls this engine and persists the returned decision and state.
 */
export interface PolicyEngineResult {
  action: DecisionAction;
  reason: string;
  activePoolAddress?: string;
  evidencePointers: string[];
  observationIds: string[];
  evidenceHash?: string;
  priceUsd?: number | null;
  state: PolicyRuntimeState;
}

export type PolicyEngine = (
  policy: Policy,
  state: PolicyRuntimeState,
  observations: Observation[],
  now: Date,
) => PolicyEngineResult;

export interface Receipt {
  id: string;
  policyId: string;
  decisionId: string;
  evidenceBundleId: string;
  evidenceBundle: unknown;
  evidenceHash: string;
  memoSignature?: string;
  memoStatus: "pending" | "verified" | "not-verified";
  explorerUrl?: string;
  createdAt: string;
}

export interface ReceiptAnchor {
  receiptId: string;
  memoSignature: string;
  memoStatus: Receipt["memoStatus"];
  explorerUrl: string;
  slot?: number;
  verifiedAt?: string;
  updatedAt: string;
}

export interface EvidenceBundle {
  id: string;
  policy: Policy;
  observations: Observation[];
  decision: Decision;
  /** Absolute provider metadata freshness deadline, when captured. */
  metadataDeadlineAt?: string;
  /** Runtime state before the decision was evaluated, when captured. */
  initialRuntimeState?: PolicyRuntimeState;
  /** Runtime state produced by evaluation, for rejected-transition reconciliation. */
  evaluatedRuntimeState?: PolicyRuntimeState;
}

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(object[key])}`)
    .join(",")}}`;
}

export function evidenceHash(bundle: unknown): string {
  return createHash("sha256")
    .update(`reference-steward:evidence:v1:${canonicalize(bundle)}`)
    .digest("hex");
}
