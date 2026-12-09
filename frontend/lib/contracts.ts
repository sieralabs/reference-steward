export type FeedStatus = "live" | "unavailable";
export type DecisionAction =
  "publish" | "switch" | "hold" | "restore" | "rollback";
export type MemoStatus = "pending" | "verified" | "not-verified";

export interface Observation {
  id: string;
  network: string;
  baseMint: string;
  quoteMint: string;
  poolAddress: string;
  dex: string;
  priceUsd: number | null;
  fetchedAt: string;
  source: string;
  completeCandles: number | null;
}

export interface Policy {
  id: string;
  name: string;
  network: string;
  baseMint: string;
  quoteMint: string;
  approvedPools: string[];
  corroborationThreshold: number | null;
  hysteresisWindow: number | null;
  version: number | null;
  signer: string | null;
  signature: string | null;
  maxObservationAgeMs: number | null;
  holdAfterFailures: number | null;
}

export interface Decision {
  id: string;
  policyId: string;
  action: DecisionAction;
  reason: string;
  evidencePointers: string[];
  timestamp: string;
  observationIds: string[];
  activePoolAddress: string | null;
}

export interface FeedRevision {
  policyId: string;
  revision: number;
  activePoolAddress: string | null;
  status: FeedStatus;
  priceUsd: number | null;
  evidenceHash: string;
  signature: string | null;
  timestamp: string;
  observationId: string | null;
  decisionId: string | null;
}

export interface Receipt {
  id: string;
  policyId: string | null;
  decisionId: string | null;
  bundleId: string | null;
  evidenceHash: string;
  memoSignature: string | null;
  memoStatus: MemoStatus;
  explorerUrl: string | null;
  observationIds: string[];
  createdAt: string | null;
}

export interface Lineage {
  revision: FeedRevision;
  observations: Observation[];
  decision: Decision | null;
  receipt: Receipt | null;
}

export interface History {
  revisions: FeedRevision[];
  decisions: Decision[];
}

export type ApiErrorKind = "http" | "network" | "contract" | "parse" | "sse";

export interface ApiError {
  message: string;
  status?: number;
  kind: ApiErrorKind;
}

export interface FeedSubscriptionHandlers {
  onRevision: (revision: FeedRevision) => void;
  onError: (error: ApiError) => void;
  onOpen?: () => void;
  onConnecting?: () => void;
}

export interface FeedClient {
  getPolicies(): Promise<Policy[]>;
  getFeed(policyId: string): Promise<FeedRevision>;
  getHistory(policyId: string): Promise<History>;
  getReceipt(receiptId: string): Promise<Receipt>;
  getLineage(policyId: string): Promise<Lineage>;
  simulate(policyId: string, observation: unknown): Promise<Decision>;
  savePolicy(
    draft: Record<string, unknown>,
    signature: string,
    mode: "create" | "edit",
  ): Promise<Policy>;
  subscribe(policyId: string, handlers: FeedSubscriptionHandlers): () => void;
  subscribeAll(handlers: FeedSubscriptionHandlers): () => void;
}
