export interface ReferenceStewardClientOptions {
  baseUrl?: string;
  apiKey?: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
}

export class ReferenceStewardApiError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly url: string,
    readonly body: unknown,
  ) {
    super(`Reference Steward API request failed: ${status} ${statusText}`);
    this.name = "ReferenceStewardApiError";
  }
}

export interface StewardPolicy {
  id: string;
  name?: string;
  network: string;
  baseMint: string;
  quoteMint: string;
  approvedPoolAddresses: string[];
  corroborationThreshold: number;
  hysteresisWindow: number;
  signerPublicKey: string;
  version: number;
  signature?: string;
  maxObservationAgeMs?: number;
  holdAfterFailures?: number;
  approvedPools?: string[];
  signer?: string;
}

export interface FeedRevisionResponse {
  policyId: string;
  revision: number;
  activePoolAddress: string | null;
  status: "live" | "unavailable";
  priceUsd: number | null;
  evidenceHash: string;
  signature: string | null;
  timestamp: string;
  observationId: string | null;
  decisionId: string;
  policyVersion?: number;
}

export interface EvidenceReceipt {
  id: string;
  policyId: string;
  decisionId: string;
  evidenceBundleId: string;
  evidenceBundle: unknown;
  evidenceHash: string;
  memoSignature: string | null;
  memoStatus: "pending" | "verified" | "not-verified";
  explorerUrl: string | null;
  createdAt: string;
  bundleId?: string;
  memoVerified?: boolean;
  observationIds?: string[];
}

export interface HealthResponse {
  ok: boolean;
  status: string;
  fixtureOnly: boolean;
  frontend: boolean | null;
  version: string;
  uptimeSeconds: number;
  database: {
    ok: boolean;
    engine: string;
  };
  counts?: {
    policies: number;
    observations: number;
    decisions: number;
    revisions: number;
    receipts: number;
    pendingOutbox: number;
  };
  provider?: {
    enabled: boolean;
    /** Stable machine-readable provider identifier, for example coingecko. */
    name?: string;
    /** True only while a periodic metadata/evidence cycle is actively executing. */
    running?: boolean;
    /** Provider ingestion runs periodic cycles rather than a continuous stream. */
    mode?: string;
    /** Current periodic execution state, for example waiting-for-next-cycle. */
    status?: string;
    metadataPollIntervalMs?: number;
    evidencePollIntervalMs?: number;
    lastMetadataAt?: string | null;
    lastEvidenceAt?: string | null;
    lastError?: string | null;
    lastDecisions?: number;
    rateBudget?: {
      used: number;
      remaining: number;
      cap: number;
      windowMs: number;
    };
  };
  timestamp: string;
  [key: string]: unknown;
}

export interface SimulationObservationInput {
  id: string;
  network?: string;
  baseMint: string;
  quoteMint: string;
  poolAddress: string;
  dex?: string;
  fetchedAt?: string;
  source?: string;
  priceUsd?: number;
  completeCandles?: number;
  trades?: unknown[];
  candles?: unknown[];
}

export interface SimulationDecision {
  id: string;
  policyId: string;
  action: "publish" | "switch" | "hold" | "restore" | "rollback";
  kind?: string;
  reason: string;
  evidencePointers: string[];
  timestamp: string;
  observationIds: string[];
  activePoolAddress?: string;
  priceUsd?: number | null;
  policyVersion?: number;
  signature?: string;
}

const DEFAULT_BASE_URL = "https://steward.sieralabs.com";

function hasCredentialHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((name) => {
    const normalized = name.toLowerCase();
    return normalized === "x-api-key" || normalized === "authorization";
  });
}

export class ReferenceStewardClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly extraHeaders: Record<string, string>;

  constructor(options: ReferenceStewardClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.extraHeaders = { ...(options.headers ?? {}) };

    if (
      (this.apiKey || hasCredentialHeader(this.extraHeaders)) &&
      new URL(this.baseUrl).protocol !== "https:"
    ) {
      throw new Error("Reference Steward API keys require an HTTPS baseUrl");
    }
  }

  /** GET /health — runtime status, signer/provider state, and store counts. */
  health(): Promise<HealthResponse> {
    return this.request("GET", "/health");
  }

  /** GET /policies — list the signed feed governance policies. */
  listFeeds(): Promise<StewardPolicy[]> {
    return this.request("GET", "/policies");
  }

  /** GET /feed/{id} — latest verified or held feed revision for a policy. */
  getFeed(policyId: string): Promise<FeedRevisionResponse> {
    return this.request("GET", `/feed/${encodeURIComponent(policyId)}`);
  }

  /** GET /receipt/latest — latest evidence receipt, optionally filtered by policy. */
  async latestReceipt(policyId?: string): Promise<EvidenceReceipt> {
    const scopedPolicyId = policyId?.trim();
    if (policyId !== undefined && !scopedPolicyId) {
      throw new Error("Reference Steward receipt policyId must be non-empty");
    }
    const query = scopedPolicyId
      ? `?policyId=${encodeURIComponent(scopedPolicyId)}`
      : "";
    const receipt = await this.request<EvidenceReceipt>(
      "GET",
      `/receipt/latest${query}`,
    );
    if (scopedPolicyId && receipt.policyId !== scopedPolicyId) {
      throw new Error(
        `Reference Steward receipt policy mismatch: expected ${scopedPolicyId}, received ${receipt.policyId}`,
      );
    }
    return receipt;
  }

  /** POST /policies/{id}/simulate — non-mutating guardrail dry-run. */
  simulate(
    policyId: string,
    observation: SimulationObservationInput | SimulationObservationInput[],
  ): Promise<SimulationDecision> {
    const observations = Array.isArray(observation)
      ? observation
      : [observation];
    return this.request(
      "POST",
      `/policies/${encodeURIComponent(policyId)}/simulate`,
      { observations },
    );
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      accept: "application/json",
      ...this.extraHeaders,
    };
    if (this.apiKey) {
      for (const name of Object.keys(headers)) {
        if (name.toLowerCase() === "x-api-key") delete headers[name];
      }
      headers["x-api-key"] = this.apiKey;
    }
    if (body !== undefined) headers["content-type"] = "application/json";

    const fetchImpl = this.fetchImpl;
    const response = await fetchImpl(url, {
      method,
      headers,
      redirect: "error",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data: unknown = null;
    if (text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        if (response.ok) throw invalidJsonError(text, url, error);
        data = text;
      }
    }
    if (!response.ok) {
      throw new ReferenceStewardApiError(
        response.status,
        response.statusText,
        url,
        data,
      );
    }
    return data as T;
  }
}

function invalidJsonError(text: string, url: string, error: unknown): Error {
  return new Error(
    `Reference Steward API returned invalid JSON from ${url}: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}
