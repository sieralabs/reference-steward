import { PlatformStore } from "../db/store";
import {
  Decision,
  DecisionAction,
  EvidenceBundle,
  evidenceHash,
  FeedRevision,
  FeedStatus,
  Policy,
  Receipt,
  canonicalize,
} from "../types";

const LIVE_ACTIONS: ReadonlySet<DecisionAction> = new Set([
  "publish",
  "switch",
  "restore",
]);
const UNAVAILABLE_ACTIONS: ReadonlySet<DecisionAction> = new Set([
  "hold",
  "rollback",
]);
const ALL_ACTIONS: ReadonlySet<DecisionAction> = new Set([
  ...LIVE_ACTIONS,
  ...UNAVAILABLE_ACTIONS,
]);

export interface OutboxDrainError {
  eventId: string;
  decisionId: string;
  error: string;
}

export interface OutboxDrainResult {
  processed: number;
  applied: number;
  skipped: number;
  errors: OutboxDrainError[];
  revisions: FeedRevision[];
  receipts: Receipt[];
}

export interface OutboxApplyOutcome {
  skipped: boolean;
  revision?: FeedRevision;
  receipt?: Receipt;
}

export interface OutboxServiceOptions {
  livePolicyAdmitted?: (policyId: string) => boolean;
  signRevision?: (revision: FeedRevision) => string;
  onApplied?: (outcome: OutboxApplyOutcome) => void;
}

export class OutboxValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutboxValidationError";
  }
}

/**
 * Applies queued decisions exactly once. Each event, its decision row, feed
 * revision, and receipt commit in a single SQLite transaction. Duplicate
 * delivery (same event key or a second event for the same decision) and
 * process restarts therefore cannot create duplicate revisions or receipts.
 */
export class OutboxService {
  constructor(
    private readonly store: PlatformStore,
    private readonly options: OutboxServiceOptions = {},
  ) {}

  enqueue(decision: Decision, bundle: EvidenceBundle): boolean {
    validateDecision(decision);
    validateBundle(decision, bundle);
    return this.store.enqueue({
      id: decision.id,
      eventKey: `${decision.policyId}:${decision.id}`,
      decision,
      bundle,
    });
  }

  drain(now = new Date().toISOString(), policyId?: string): OutboxDrainResult {
    const result: OutboxDrainResult = {
      processed: 0,
      applied: 0,
      skipped: 0,
      errors: [],
      revisions: [],
      receipts: [],
    };

    for (const event of this.store
      .pendingOutbox()
      .filter(
        (item) => policyId === undefined || item.decision.policyId === policyId,
      )) {
      result.processed += 1;
      try {
        const outcome = this.store.transaction(() =>
          this.applyEvent(event.id, event.decision, event.bundle, now),
        );
        if (outcome.skipped) result.skipped += 1;
        else {
          result.applied += 1;
          this.options.onApplied?.(outcome);
        }
        if (outcome.revision) result.revisions.push(outcome.revision);
        if (outcome.receipt) result.receipts.push(outcome.receipt);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (isExpiredMetadataError(error)) {
          this.store.transaction(() =>
            this.retireExpiredEvent(
              event.id,
              event.decision,
              event.bundle,
              now,
            ),
          );
        } else {
          this.store.markOutboxFailed(event.id, message);
        }
        result.errors.push({
          eventId: event.id,
          decisionId: event.decision?.id ?? "",
          error: message,
        });
      }
    }

    return result;
  }

  private retireExpiredEvent(
    eventId: string,
    decision: Decision,
    bundle: EvidenceBundle,
    now: string,
  ): void {
    const currentEvent = this.store.getOutbox(eventId);
    if (!currentEvent || currentEvent.appliedAt || currentEvent.rejectedAt) {
      return;
    }
    const current = this.store.currentRevision(decision.policyId);
    const currentIsNewer =
      current &&
      current.decisionId !== decision.id &&
      Date.parse(current.timestamp) > Date.parse(decision.timestamp);
    if (!currentIsNewer) {
      const hash = evidenceHash(bundle);
      this.retainEvidence(bundle);
      this.store.putDecision(decision);
      this.store.appendRevision(
        {
          policyId: decision.policyId,
          status: "unavailable",
          evidenceHash: hash,
          signature: decision.signature,
          decisionId: decision.id,
          timestamp: decision.timestamp || now,
          priceUsd: null,
          observationId: null,
          ...(decision.policyVersion !== undefined
            ? { policyVersion: decision.policyVersion }
            : {}),
        },
        this.options.signRevision,
      );
      this.ensureReceipt(decision, bundle, hash, now);
    } else {
      // A newer revision wins publication, but the rejected decision remains
      // part of the durable evidence and lineage audit.
      const hash = evidenceHash(bundle);
      this.retainEvidence(bundle);
      this.store.putDecision(decision);
      this.ensureReceipt(decision, bundle, hash, now);
    }
    if (
      bundle.evaluatedRuntimeState?.transitionId === decision.id &&
      bundle.initialRuntimeState
    ) {
      const currentState = this.store.getPolicyState(decision.policyId);
      if (
        currentState.transitionId === decision.id &&
        canonicalize(currentState) ===
          canonicalize(bundle.evaluatedRuntimeState)
      ) {
        this.store.putPolicyState(
          decision.policyId,
          bundle.initialRuntimeState,
        );
      }
    }
    this.store.markOutboxRejected(
      eventId,
      `Decision ${decision.id} has expired provider metadata`,
      now,
    );
  }

  private applyEvent(
    eventId: string,
    decision: Decision,
    bundle: EvidenceBundle,
    now: string,
  ): OutboxApplyOutcome {
    const currentEvent = this.store.getOutbox(eventId);
    if (!currentEvent || currentEvent.appliedAt || currentEvent.rejectedAt) {
      return { skipped: true };
    }
    validateDecision(decision);
    validateBundle(decision, bundle);

    const policy = this.store.getPolicy(decision.policyId);
    if (
      policy &&
      ((decision.policyVersion !== undefined &&
        decision.policyVersion !== policy.version) ||
        (typeof bundle.policy.version === "number" &&
          bundle.policy.version !== policy.version))
    ) {
      this.store.markOutboxApplied(eventId, now);
      return { skipped: true };
    }
    validateMetadataDeadline(decision, bundle, now);
    const hash = evidenceHash(bundle);
    const previous = this.store.currentRevision(decision.policyId);
    const existingRevision = this.store.getRevisionByDecision(decision.id);

    if (existingRevision) {
      // A previous delivery committed the revision. Confirm the duplicate
      // carries identical evidence before acknowledging it.
      if (existingRevision.evidenceHash !== hash) {
        throw new OutboxValidationError(
          `Decision ${decision.id} was already applied with different evidence`,
        );
      }
      const receipt = this.ensureReceipt(decision, bundle, hash, now);
      this.store.markOutboxApplied(eventId, now);
      return { skipped: true, revision: existingRevision, receipt };
    }

    if (!policy) {
      throw new OutboxValidationError(
        `Policy ${decision.policyId} is not registered; refusing to publish a live decision`,
      );
    }

    if (
      LIVE_ACTIONS.has(decision.action) &&
      this.options.livePolicyAdmitted &&
      !this.options.livePolicyAdmitted(decision.policyId)
    ) {
      this.store.putDecision(decision);
      this.store.markOutboxRejected(
        eventId,
        `Policy ${decision.policyId} is not admitted for live publication`,
        now,
      );
      return { skipped: true };
    }

    if (
      policy.maxObservationAgeMs !== undefined &&
      LIVE_ACTIONS.has(decision.action)
    ) {
      const nowMs = Date.parse(now);
      const selectedIds = new Set(decision.observationIds);
      const selected = bundle.observations.filter((observation) =>
        selectedIds.has(observation?.id),
      );
      if (
        [...selectedIds].some(
          (id) => !selected.some((observation) => observation.id === id),
        )
      ) {
        throw new OutboxValidationError(
          `Decision ${decision.id} is missing selected evidence observations`,
        );
      }
      for (const observation of selected) {
        const fetchedMs = Date.parse(observation.fetchedAt);
        if (
          Number.isNaN(fetchedMs) ||
          Number.isNaN(nowMs) ||
          fetchedMs > nowMs ||
          nowMs - fetchedMs > policy.maxObservationAgeMs
        ) {
          throw new OutboxValidationError(
            `Observation ${observation.id} is stale or has an invalid fetchedAt`,
          );
        }
      }
    }

    this.retainEvidence(bundle);
    this.store.putDecision(decision);
    const resolved = resolveStatus(decision, policy, previous);
    const activeObservation = decision.activePoolAddress
      ? bundle.observations.find(
          (observation) =>
            observation.poolAddress === decision.activePoolAddress,
        )
      : undefined;
    const revision = this.store.appendRevision(
      {
        policyId: decision.policyId,
        activePoolAddress: resolved.activePoolAddress,
        status: resolved.status,
        evidenceHash: hash,
        signature: decision.signature,
        decisionId: decision.id,
        timestamp: decision.timestamp,
        priceUsd: decision.priceUsd ?? null,
        observationId:
          activeObservation?.id ?? decision.observationIds[0] ?? null,
        ...(decision.policyVersion !== undefined
          ? { policyVersion: decision.policyVersion }
          : {}),
      },
      this.options.signRevision,
    );
    const receipt = this.createReceipt(decision, bundle, hash, now);
    this.store.putReceipt(receipt);
    this.store.markOutboxApplied(eventId, now);
    return { skipped: false, revision, receipt };
  }

  private createReceipt(
    decision: Decision,
    bundle: EvidenceBundle,
    hash: string,
    now: string,
  ): Receipt {
    return {
      id: `receipt:${decision.id}`,
      policyId: decision.policyId,
      decisionId: decision.id,
      evidenceBundleId: bundle.id,
      evidenceBundle: bundle,
      evidenceHash: hash,
      memoStatus: "pending",
      createdAt: now,
    };
  }

  private ensureReceipt(
    decision: Decision,
    bundle: EvidenceBundle,
    hash: string,
    now: string,
  ): Receipt {
    const existingReceipt =
      this.store.getReceiptByDecision(decision.id) ??
      this.store.getReceipt(`receipt:${decision.id}`);
    if (existingReceipt) {
      if (
        existingReceipt.policyId !== decision.policyId ||
        existingReceipt.decisionId !== decision.id ||
        existingReceipt.evidenceBundleId !== bundle.id ||
        existingReceipt.evidenceHash !== hash ||
        evidenceHash(existingReceipt.evidenceBundle) !== hash
      ) {
        throw new OutboxValidationError(
          `Receipt for decision ${decision.id} has conflicting evidence`,
        );
      }
      return existingReceipt;
    }
    const receipt = this.createReceipt(decision, bundle, hash, now);
    this.store.putReceipt(receipt);
    return receipt;
  }

  private retainEvidence(bundle: EvidenceBundle): void {
    for (const observation of bundle.observations) {
      // Retain identifiable rejected/stale evidence for audit, while an
      // unrelated malformed retained item cannot block valid selected evidence.
      if (observation && typeof observation.id === "string" && observation.id)
        this.store.putObservation(observation);
    }
  }
}

export interface ResolvedRevisionStatus {
  status: FeedStatus;
  activePoolAddress?: string;
  reason: string;
}

/**
 * Fail-closed mapping from a decision to the revision a consumer may render.
 * Holds and rollbacks always remove the active pool. Live actions require a
 * present pool and, when a policy record exists, an approved pool.
 */
export function resolveStatus(
  decision: Decision,
  policy: Policy | undefined,
  previous?: FeedRevision,
): ResolvedRevisionStatus {
  if (!ALL_ACTIONS.has(decision.action)) {
    throw new OutboxValidationError(
      `Unknown decision action: ${String(decision.action)}`,
    );
  }
  if (UNAVAILABLE_ACTIONS.has(decision.action)) {
    return {
      status: "unavailable",
      activePoolAddress: undefined,
      reason: `${decision.action} removes the active pool`,
    };
  }

  const pool = decision.activePoolAddress?.trim();
  if (!pool) {
    return {
      status: "unavailable",
      activePoolAddress: undefined,
      reason: `${decision.action} decision has no active pool`,
    };
  }
  if (policy && !policy.approvedPoolAddresses.includes(pool)) {
    return {
      status: "unavailable",
      activePoolAddress: undefined,
      reason: `${decision.action} decision references an unapproved pool`,
    };
  }
  if (
    decision.action === "switch" &&
    previous?.status === "live" &&
    previous.activePoolAddress === pool
  ) {
    // A no-op switch is still safe to serve; keep the live revision rather
    // than converting a harmless duplicate into an outage.
    return {
      status: "live",
      activePoolAddress: pool,
      reason: "switch confirmed the active pool",
    };
  }
  return {
    status: "live",
    activePoolAddress: pool,
    reason: `${decision.action} approved`,
  };
}

function validateDecision(decision: Decision): void {
  if (!decision || typeof decision !== "object")
    throw new OutboxValidationError("Decision is required");
  if (!decision.id || !decision.policyId)
    throw new OutboxValidationError("Decision id and policy id are required");
  if (!ALL_ACTIONS.has(decision.action)) {
    throw new OutboxValidationError(
      `Unknown decision action: ${String(decision.action)}`,
    );
  }
  if (!decision.timestamp || Number.isNaN(Date.parse(decision.timestamp))) {
    throw new OutboxValidationError(
      `Decision ${decision.id} has an invalid timestamp`,
    );
  }
  if (
    !Array.isArray(decision.evidencePointers) ||
    !Array.isArray(decision.observationIds)
  ) {
    throw new OutboxValidationError(
      `Decision ${decision.id} requires evidence pointers and observation ids`,
    );
  }
}

function validateBundle(decision: Decision, bundle: EvidenceBundle): void {
  if (!bundle || typeof bundle !== "object" || !bundle.id) {
    throw new OutboxValidationError(
      `Decision ${decision.id} requires an evidence bundle`,
    );
  }
  if (!bundle.decision || bundle.decision.id !== decision.id) {
    throw new OutboxValidationError(
      `Evidence bundle ${bundle.id} does not belong to decision ${decision.id}`,
    );
  }
  if (!Array.isArray(bundle.observations)) {
    throw new OutboxValidationError(
      `Evidence bundle ${bundle.id} requires observations`,
    );
  }
  if (
    bundle.metadataDeadlineAt !== undefined &&
    (typeof bundle.metadataDeadlineAt !== "string" ||
      Number.isNaN(Date.parse(bundle.metadataDeadlineAt)))
  ) {
    throw new OutboxValidationError(
      `Evidence bundle ${bundle.id} has an invalid metadataDeadlineAt`,
    );
  }
}

function validateMetadataDeadline(
  decision: Decision,
  bundle: EvidenceBundle,
  now: string,
): void {
  if (
    bundle.metadataDeadlineAt !== undefined &&
    LIVE_ACTIONS.has(decision.action) &&
    Date.parse(bundle.metadataDeadlineAt) < Date.parse(now)
  ) {
    throw new OutboxValidationError(
      `Decision ${decision.id} has expired provider metadata`,
    );
  }
}

function isExpiredMetadataError(error: unknown): boolean {
  return (
    error instanceof OutboxValidationError &&
    error.message.includes("expired provider metadata")
  );
}
