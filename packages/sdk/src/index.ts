export * from "./api.js";

export type FeedStatus = "live" | "unavailable";

export type FeedClientState = "idle" | "live" | "unavailable" | "error";

export interface FeedRevision {
  policyId: string;
  revision: number;
  status: FeedStatus;
  activePoolAddress?: string;
  evidenceHash: string;
  signature?: string;
  decisionId?: string;
  timestamp: string;
  priceUsd?: number | null;
  observationId?: string | null;
}

export interface FeedTransport {
  getFeed(policyId: string): Promise<FeedRevision>;
}

export type FeedRevisionRejectionReason =
  "duplicate-revision" | "lower-revision";

export interface FeedRevisionAcceptance {
  accepted: true;
  revision: FeedRevision;
}

export interface FeedRevisionRejection {
  accepted: false;
  reason: FeedRevisionRejectionReason;
  /** The current revision that remains authoritative. */
  revision?: FeedRevision;
  current?: FeedRevision;
}

export type FeedApplyResult = FeedRevisionAcceptance | FeedRevisionRejection;

export type FeedRevisionErrorCode = "cross-policy" | "invalid-revision";

export class FeedRevisionError extends Error {
  constructor(
    readonly code: FeedRevisionErrorCode,
    readonly policyId: string,
    message: string,
    readonly expectedPolicyId?: string,
  ) {
    super(message);
    this.name = "FeedRevisionError";
  }
}

export class FeedRefreshError extends Error {
  constructor(
    readonly policyId: string,
    readonly reason: unknown,
  ) {
    super(
      `Feed refresh failed for policy ${policyId}: ${
        reason instanceof Error ? reason.message : String(reason)
      }`,
    );
    this.name = "FeedRefreshError";
  }
}

export interface FeedSnapshot {
  policyId: string;
  state: FeedClientState;
  /** Latest accepted revision, including an unavailable revision. */
  revision?: FeedRevision;
  /** Present only while the current revision is live. */
  liveData?: FeedRevision;
  lastError?: string;
  /** True when a previously live revision can no longer be served as current. */
  stale: boolean;
}

export interface FeedClientOptions {
  /** When set, every apply/refresh must target this exact policy. */
  policyId?: string;
}

interface FeedEntry {
  revision?: FeedRevision;
  state: FeedClientState;
  lastError?: string;
  lastLive?: FeedRevision;
  stale: boolean;
}

function cloneRevision(revision: FeedRevision): FeedRevision {
  return { ...revision };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function assertValidRevision(
  revision: unknown,
): asserts revision is FeedRevision {
  if (!isRecord(revision)) {
    throw new FeedRevisionError(
      "invalid-revision",
      "",
      "Feed revision must be an object",
    );
  }
  const policyId = revision.policyId;
  if (typeof policyId !== "string" || policyId.length === 0) {
    throw new FeedRevisionError(
      "invalid-revision",
      "",
      "Feed revision requires a policyId",
    );
  }
  if (
    typeof revision.revision !== "number" ||
    !Number.isInteger(revision.revision) ||
    revision.revision < 1
  ) {
    throw new FeedRevisionError(
      "invalid-revision",
      policyId,
      "Feed revision must be a positive integer",
    );
  }
  if (revision.status !== "live" && revision.status !== "unavailable") {
    throw new FeedRevisionError(
      "invalid-revision",
      policyId,
      "Feed revision status must be live or unavailable",
    );
  }
  if (typeof revision.evidenceHash !== "string") {
    throw new FeedRevisionError(
      "invalid-revision",
      policyId,
      "Feed revision requires an evidence hash",
    );
  }
  if (typeof revision.timestamp !== "string") {
    throw new FeedRevisionError(
      "invalid-revision",
      policyId,
      "Feed revision requires a timestamp string",
    );
  }
}

/**
 * Revision-aware feed client. It never moves a policy backwards, never mixes
 * revisions from different policies, and never exposes a cached live revision
 * as current after an unavailable revision or a failed refresh.
 */
export class FeedClient {
  private readonly entries = new Map<string, FeedEntry>();
  private readonly boundPolicyId?: string;

  constructor(
    private readonly transport: FeedTransport,
    options: FeedClientOptions = {},
  ) {
    this.boundPolicyId = options.policyId;
  }

  /**
   * Applies a revision. Duplicate and lower revisions are rejected with a
   * structured result and leave the cache untouched. A revision for a
   * different policy (when an expected policy is known) is a contract
   * violation and throws FeedRevisionError.
   */
  apply(revision: FeedRevision, expectedPolicyId?: string): FeedApplyResult {
    assertValidRevision(revision);
    const policyId = expectedPolicyId ?? this.boundPolicyId;
    if (policyId !== undefined && revision.policyId !== policyId) {
      throw new FeedRevisionError(
        "cross-policy",
        revision.policyId,
        `Feed revision for policy ${revision.policyId} cannot be applied to policy ${policyId}`,
        policyId,
      );
    }

    const entry = this.entry(revision.policyId);
    const current = entry.revision;
    if (current) {
      if (revision.revision < current.revision) {
        return {
          accepted: false,
          reason: "lower-revision",
          revision: cloneRevision(current),
          current: cloneRevision(current),
        };
      }
      if (revision.revision === current.revision) {
        return {
          accepted: false,
          reason: "duplicate-revision",
          revision: cloneRevision(current),
          current: cloneRevision(current),
        };
      }
    }

    entry.revision = cloneRevision(revision);
    entry.state = revision.status === "live" ? "live" : "unavailable";
    entry.lastError = undefined;
    if (revision.status === "live") entry.lastLive = cloneRevision(revision);
    entry.stale = entry.state !== "live" && entry.lastLive !== undefined;
    return { accepted: true, revision: cloneRevision(revision) };
  }

  /**
   * Refreshes one policy. Transport failures become FeedRefreshError and put
   * the client into the explicit error state; the last revision is retained
   * for diagnostics but is no longer served as live.
   */
  async refresh(policyId: string): Promise<FeedRevision> {
    const expectedPolicyId = this.boundPolicyId ?? policyId;
    if (this.boundPolicyId !== undefined && policyId !== this.boundPolicyId) {
      throw new FeedRevisionError(
        "cross-policy",
        policyId,
        `Feed client is bound to policy ${this.boundPolicyId}, not ${policyId}`,
        this.boundPolicyId,
      );
    }

    let revision: FeedRevision;
    try {
      revision = await this.transport.getFeed(policyId);
    } catch (reason) {
      this.recordError(policyId, reason);
      throw new FeedRefreshError(policyId, reason);
    }

    try {
      const result = this.apply(revision, expectedPolicyId);
      if (result.accepted) return result.revision;

      const entry = this.entries.get(policyId);
      if (
        result.reason === "duplicate-revision" &&
        entry?.state === "error" &&
        entry.revision
      ) {
        // A successful refresh that re-confirms the same revision clears a
        // transient transport error. It does not create a new revision.
        entry.state = entry.revision.status === "live" ? "live" : "unavailable";
        entry.lastError = undefined;
        entry.stale = entry.state !== "live" && entry.lastLive !== undefined;
        return cloneRevision(entry.revision);
      }
      return cloneRevision(result.current ?? entry?.revision ?? revision);
    } catch (reason) {
      this.recordError(policyId, reason);
      throw reason;
    }
  }

  getCached(policyId: string): FeedRevision | undefined {
    const revision = this.entries.get(policyId)?.revision;
    return revision ? cloneRevision(revision) : undefined;
  }

  getLiveData(policyId: string): FeedRevision | undefined {
    const entry = this.entries.get(policyId);
    if (!entry || entry.state !== "live" || entry.revision?.status !== "live") {
      return undefined;
    }
    return cloneRevision(entry.revision);
  }

  isLive(policyId: string): boolean {
    return this.getLiveData(policyId) !== undefined;
  }

  isStale(policyId: string): boolean {
    return this.entries.get(policyId)?.stale ?? false;
  }

  getState(policyId: string): FeedSnapshot {
    const entry = this.entries.get(policyId);
    if (!entry) return { policyId, state: "idle", stale: false };
    return {
      policyId,
      state: entry.state,
      revision: entry.revision ? cloneRevision(entry.revision) : undefined,
      liveData: this.getLiveData(policyId),
      lastError: entry.lastError,
      stale: entry.stale,
    };
  }

  clear(policyId: string): void {
    this.entries.delete(policyId);
  }

  private entry(policyId: string): FeedEntry {
    let entry = this.entries.get(policyId);
    if (!entry) {
      entry = { state: "idle", stale: false };
      this.entries.set(policyId, entry);
    }
    return entry;
  }

  private recordError(policyId: string, reason: unknown): void {
    const entry = this.entry(policyId);
    entry.state = "error";
    entry.lastError = reason instanceof Error ? reason.message : String(reason);
    entry.stale = entry.lastLive !== undefined;
  }
}
