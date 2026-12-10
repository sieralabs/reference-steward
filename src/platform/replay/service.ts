import {
  canonicalize,
  Decision,
  EvidenceBundle,
  evidenceHash,
  Observation,
  Policy,
  Receipt,
} from "../types";

/**
 * Minimal store surface used by replay. Keeping this structural (rather than
 * importing a concrete persistence implementation) lets replay run against
 * SQLite, an in-memory store, or a captured fixture without opening a database.
 */
export interface ReplayStore {
  listReceipts(): Receipt[];
  getDecision(id: string): Decision | undefined;
  getPolicy(id: string): Policy | undefined;
  getPolicyVersion?(policyId: string, version: number): Policy | undefined;
}

export interface ReplayContext {
  timestamp?: string;
  recordedDecision?: Decision;
  policy?: Policy;
}

export type ReplayDecision = Omit<Decision, "id" | "timestamp"> & {
  /** Older bundles did not persist the policy version inside the decision. */
  policyVersion?: number;
};

export type DecisionEvaluator = (
  policy: Policy,
  observations: Observation[],
  context?: ReplayContext,
) => ReplayDecision;

export type ReplayStatus =
  | "match"
  | "mismatch"
  | "missing-bundle"
  | "missing-decision"
  | "decision-record-missing"
  | "evaluation-error"
  | "invalid-bundle";

export type ReplayMismatchCode =
  | "policy-id-mismatch"
  | "action-mismatch"
  | "decision-kind-mismatch"
  | "reason-mismatch"
  | "evidence-pointers-mismatch"
  | "active-pool-mismatch"
  | "observation-ids-mismatch"
  | "policy-version-mismatch"
  | "bundle-policy-version-mismatch"
  | "price-mismatch"
  | "signature-mismatch"
  | "evidence-hash-mismatch"
  | "decision-evidence-hash-mismatch"
  | "bundle-not-found"
  | "decision-not-found"
  | "decision-record-missing"
  | "evaluation-error"
  | "invalid-bundle";

export interface ReplayMismatch {
  code: ReplayMismatchCode;
  field: string;
  expected: unknown;
  actual: unknown;
  message: string;
}

export interface ReplayResult {
  bundleId: string;
  status: ReplayStatus;
  /** True only when the hash and every deterministic field match. */
  ok: boolean;
  same: boolean;
  evidenceHash: string;
  recordedEvidenceHash?: string;
  evidenceHashMatches: boolean;
  expected?: Decision;
  actual?: ReplayDecision;
  decisionSource?: "store" | "bundle";
  mismatches: ReplayMismatch[];
  reasons: ReplayMismatchCode[];
}

interface NormalizedDecision {
  policyId?: string;
  action?: string;
  reason?: string;
  evidencePointers: string[];
  activePoolAddress?: string;
  observationIds: string[];
  kind?: string;
  policyVersion?: number;
  priceUsd?: number | null;
  signature?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeEvidencePointer(pointer: unknown): string {
  if (typeof pointer === "string") return pointer;
  if (pointer === null || pointer === undefined) return "";
  return canonicalize(pointer);
}

function normalizeEvidencePointers(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(normalizeEvidencePointer);
}

function normalizeOptionalAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizePrice(value: unknown): number | null | undefined {
  // An omitted optional price and an explicit null both mean "no price".
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

function normalizeDecision(
  decision: unknown,
  fallback: {
    policyId?: string;
    policyVersion?: number;
    observationIds: string[];
  },
): NormalizedDecision {
  const record = isRecord(decision) ? decision : {};
  const rawObservationIds = Array.isArray(record.observationIds)
    ? record.observationIds.filter(
        (value): value is string => typeof value === "string",
      )
    : fallback.observationIds;
  const policyVersion =
    typeof record.policyVersion === "number"
      ? record.policyVersion
      : fallback.policyVersion;
  return {
    policyId:
      typeof record.policyId === "string" ? record.policyId : fallback.policyId,
    action: typeof record.action === "string" ? record.action : undefined,
    kind: typeof record.kind === "string" ? record.kind : undefined,
    reason: typeof record.reason === "string" ? record.reason : undefined,
    evidencePointers: normalizeEvidencePointers(
      record.evidencePointers ?? record.evidence,
    ),
    activePoolAddress: normalizeOptionalAddress(
      record.activePoolAddress ?? record.poolAddress,
    ),
    observationIds: rawObservationIds,
    policyVersion,
    priceUsd: normalizePrice(record.priceUsd),
    signature:
      typeof record.signature === "string" ? record.signature : undefined,
  };
}

function mismatch(
  code: ReplayMismatchCode,
  field: string,
  expected: unknown,
  actual: unknown,
  message: string,
): ReplayMismatch {
  return { code, field, expected, actual, message };
}

function compareScalar(
  code: ReplayMismatchCode,
  field: string,
  expected: unknown,
  actual: unknown,
  mismatches: ReplayMismatch[],
): void {
  if (expected !== actual) {
    mismatches.push(
      mismatch(
        code,
        field,
        expected,
        actual,
        `${field} changed between recorded and replayed decision`,
      ),
    );
  }
}

function compareArray(
  code: ReplayMismatchCode,
  field: string,
  expected: readonly unknown[],
  actual: readonly unknown[],
  mismatches: ReplayMismatch[],
): void {
  if (canonicalize(expected) !== canonicalize(actual)) {
    mismatches.push(
      mismatch(
        code,
        field,
        expected,
        actual,
        `${field} changed between recorded and replayed decision`,
      ),
    );
  }
}

function compareDecisions(
  expected: NormalizedDecision,
  actual: NormalizedDecision,
): ReplayMismatch[] {
  const mismatches: ReplayMismatch[] = [];
  compareScalar(
    "policy-id-mismatch",
    "policyId",
    expected.policyId,
    actual.policyId,
    mismatches,
  );
  compareScalar(
    "action-mismatch",
    "action",
    expected.action,
    actual.action,
    mismatches,
  );
  compareScalar(
    "decision-kind-mismatch",
    "kind",
    expected.kind,
    actual.kind,
    mismatches,
  );
  compareScalar(
    "reason-mismatch",
    "reason",
    expected.reason,
    actual.reason,
    mismatches,
  );
  compareArray(
    "evidence-pointers-mismatch",
    "evidencePointers",
    expected.evidencePointers,
    actual.evidencePointers,
    mismatches,
  );
  compareScalar(
    "active-pool-mismatch",
    "activePoolAddress",
    expected.activePoolAddress,
    actual.activePoolAddress,
    mismatches,
  );
  compareArray(
    "observation-ids-mismatch",
    "observationIds",
    expected.observationIds,
    actual.observationIds,
    mismatches,
  );
  compareScalar(
    "policy-version-mismatch",
    "policyVersion",
    expected.policyVersion,
    actual.policyVersion,
    mismatches,
  );
  compareScalar(
    "price-mismatch",
    "priceUsd",
    expected.priceUsd,
    actual.priceUsd,
    mismatches,
  );
  if (
    expected.signature !== undefined &&
    actual.signature !== undefined &&
    expected.signature !== actual.signature
  ) {
    mismatches.push(
      mismatch(
        "signature-mismatch",
        "signature",
        expected.signature,
        actual.signature,
        "Decision signature changed between recorded and replayed decision",
      ),
    );
  }
  return mismatches;
}

function uniqueReasons(mismatches: ReplayMismatch[]): ReplayMismatchCode[] {
  return [...new Set(mismatches.map((entry) => entry.code))];
}

function isPolicyInvalidationDecision(value: unknown): boolean {
  return isRecord(value) && value.kind === "policy-invalidation";
}

function replayPolicyInvalidation(policy: Policy): ReplayDecision {
  return {
    policyId: policy.id,
    action: "hold",
    kind: "policy-invalidation",
    reason: `Policy version ${policy.version} retained; awaiting fresh corroborated evidence`,
    evidencePointers: [],
    observationIds: [],
    policyVersion: policy.version,
  };
}

function emptyResult(
  bundleId: string,
  status: ReplayStatus,
  code: ReplayMismatchCode,
  message: string,
  evidenceHashValue = "",
): ReplayResult {
  return {
    bundleId,
    status,
    ok: false,
    same: false,
    evidenceHash: evidenceHashValue,
    evidenceHashMatches: false,
    mismatches: [mismatch(code, "bundle", undefined, undefined, message)],
    reasons: [code],
  };
}

/**
 * Replays one evidence bundle against the current deterministic evaluator.
 * Missing bundles and decisions are reported as structured results rather
 * than thrown, so the CLI can report every failed bundle in one run.
 */
export class ReplayService {
  constructor(
    private readonly store: ReplayStore,
    private readonly evaluate: DecisionEvaluator,
  ) {}

  replayAll(): ReplayResult[] {
    try {
      const receipts = this.store.listReceipts();
      return receipts.map((receipt) =>
        this.replay(receipt.evidenceBundleId, receipts),
      );
    } catch {
      return [];
    }
  }

  replay(bundleId: string, receiptSnapshot?: Receipt[]): ReplayResult {
    let receipts: Receipt[];
    try {
      receipts = receiptSnapshot ?? this.store.listReceipts();
    } catch {
      return emptyResult(
        bundleId,
        "missing-bundle",
        "bundle-not-found",
        "receipt store is unavailable",
      );
    }

    const receipt =
      receipts.find((entry) => entry.evidenceBundleId === bundleId) ??
      receipts.find((entry) => entry.id === bundleId);
    if (!receipt) {
      return emptyResult(
        bundleId,
        "missing-bundle",
        "bundle-not-found",
        `Evidence bundle not found: ${bundleId}`,
      );
    }
    if (
      receipt.evidenceBundle === undefined ||
      receipt.evidenceBundle === null
    ) {
      return emptyResult(
        bundleId,
        "missing-bundle",
        "bundle-not-found",
        `Evidence bundle body is missing: ${bundleId}`,
      );
    }

    const bundle = receipt.evidenceBundle as EvidenceBundle;
    let computedHash: string;
    try {
      computedHash = evidenceHash(bundle);
    } catch {
      return emptyResult(
        bundleId,
        "invalid-bundle",
        "invalid-bundle",
        "Evidence bundle cannot be canonicalized",
      );
    }

    const recordedHash =
      typeof receipt.evidenceHash === "string"
        ? receipt.evidenceHash
        : undefined;
    const evidenceHashMatches =
      recordedHash !== undefined && recordedHash === computedHash;
    const mismatches: ReplayMismatch[] = [];
    if (!evidenceHashMatches) {
      mismatches.push(
        mismatch(
          "evidence-hash-mismatch",
          "evidenceHash",
          recordedHash,
          computedHash,
          "Stored evidence hash does not match the independently recomputed hash",
        ),
      );
    }

    if (
      !isRecord(bundle) ||
      !isRecord(bundle.policy) ||
      !Array.isArray(bundle.observations) ||
      bundle.observations.some(
        (observation) =>
          !isRecord(observation) || typeof observation.id !== "string",
      )
    ) {
      return {
        bundleId,
        status: "invalid-bundle",
        ok: false,
        same: false,
        evidenceHash: computedHash,
        recordedEvidenceHash: recordedHash,
        evidenceHashMatches,
        mismatches: [
          ...mismatches,
          mismatch(
            "invalid-bundle",
            "bundle",
            undefined,
            undefined,
            "Bundle must contain a policy and observations array",
          ),
        ],
        reasons: uniqueReasons([
          ...mismatches,
          mismatch(
            "invalid-bundle",
            "bundle",
            undefined,
            undefined,
            "invalid bundle",
          ),
        ]),
      };
    }

    if (
      bundle.metadataDeadlineAt !== undefined &&
      (typeof bundle.metadataDeadlineAt !== "string" ||
        Number.isNaN(Date.parse(bundle.metadataDeadlineAt)))
    ) {
      const invalid = mismatch(
        "invalid-bundle",
        "bundle.metadataDeadlineAt",
        undefined,
        bundle.metadataDeadlineAt,
        "Bundle metadataDeadlineAt must be a valid date",
      );
      return {
        bundleId,
        status: "invalid-bundle",
        ok: false,
        same: false,
        evidenceHash: computedHash,
        recordedEvidenceHash: recordedHash,
        evidenceHashMatches,
        mismatches: [...mismatches, invalid],
        reasons: uniqueReasons([...mismatches, invalid]),
      };
    }

    const policy = bundle.policy;
    const observations = bundle.observations;
    const recordedDecision = bundle.decision as Decision | undefined;
    if (
      !isRecord(recordedDecision) ||
      typeof recordedDecision.id !== "string"
    ) {
      return {
        bundleId,
        status: "missing-decision",
        ok: false,
        same: false,
        evidenceHash: computedHash,
        recordedEvidenceHash: recordedHash,
        evidenceHashMatches,
        mismatches: [
          ...mismatches,
          mismatch(
            "decision-not-found",
            "decision",
            undefined,
            undefined,
            "Bundle does not contain a recorded decision",
          ),
        ],
        reasons: uniqueReasons([
          ...mismatches,
          mismatch(
            "decision-not-found",
            "decision",
            undefined,
            undefined,
            "decision missing",
          ),
        ]),
      };
    }

    const bundlePolicyVersion =
      typeof policy.version === "number" ? policy.version : undefined;
    const bundleDecisionVersion =
      typeof (recordedDecision as Record<string, unknown>).policyVersion ===
      "number"
        ? ((recordedDecision as Record<string, unknown>)
            .policyVersion as number)
        : bundlePolicyVersion;
    const storedPolicy = this.safeGetPolicy(policy.id);
    const storedDecision = this.safeGetDecision(recordedDecision.id);
    const expectedDecision = storedDecision ?? recordedDecision;
    const decisionSource: "store" | "bundle" = storedDecision
      ? "store"
      : "bundle";

    if (
      bundlePolicyVersion !== undefined &&
      bundleDecisionVersion !== undefined &&
      bundlePolicyVersion !== bundleDecisionVersion
    ) {
      mismatches.push(
        mismatch(
          "bundle-policy-version-mismatch",
          "bundle.policy.version",
          bundlePolicyVersion,
          bundleDecisionVersion,
          "Bundle policy and decision versions are inconsistent",
        ),
      );
    }

    const retainedPolicy =
      bundleDecisionVersion === undefined
        ? undefined
        : this.safeGetPolicyVersion(policy.id, bundleDecisionVersion);
    const evaluationPolicy = retainedPolicy ?? policy;
    if (
      retainedPolicy &&
      canonicalize(retainedPolicy) !== canonicalize(policy)
    ) {
      mismatches.push(
        mismatch(
          "bundle-policy-version-mismatch",
          "bundle.policy",
          policy,
          retainedPolicy,
          "Retained historical policy does not match the policy captured in the bundle",
        ),
      );
    } else if (
      bundleDecisionVersion !== undefined &&
      storedPolicy &&
      typeof storedPolicy.version === "number" &&
      storedPolicy.version !== bundleDecisionVersion &&
      !retainedPolicy
    ) {
      mismatches.push(
        mismatch(
          "bundle-policy-version-mismatch",
          "policyVersions",
          bundleDecisionVersion,
          storedPolicy.version,
          "Captured policy version is no longer retained for historical replay",
        ),
      );
    }

    if (storedDecision) {
      mismatches.push(
        ...compareDecisions(
          normalizeDecision(recordedDecision, {
            policyId: policy.id,
            policyVersion: bundleDecisionVersion,
            observationIds: Array.isArray(recordedDecision.observationIds)
              ? recordedDecision.observationIds
              : observations.map((item) => item.id),
          }),
          normalizeDecision(storedDecision, {
            policyId: policy.id,
            policyVersion: bundleDecisionVersion,
            observationIds: Array.isArray(storedDecision.observationIds)
              ? storedDecision.observationIds
              : observations.map((item) => item.id),
          }),
        ),
      );
    }

    const recordedDecisionHash = isRecord(recordedDecision)
      ? (recordedDecision as Record<string, unknown>).evidenceHash
      : undefined;
    if (
      typeof recordedDecisionHash === "string" &&
      recordedDecisionHash !== computedHash
    ) {
      mismatches.push(
        mismatch(
          "decision-evidence-hash-mismatch",
          "decision.evidenceHash",
          recordedDecisionHash,
          computedHash,
          "Decision evidence hash does not match the independently recomputed hash",
        ),
      );
    }

    let actualDecision: ReplayDecision;
    try {
      // A signed policy update intentionally creates a hold with no evidence.
      // It is not an observation evaluation, so replay must use the durable
      // marker rather than asking the generic evaluator to invent a reason.
      actualDecision =
        isPolicyInvalidationDecision(recordedDecision) ||
        isPolicyInvalidationDecision(expectedDecision)
          ? replayPolicyInvalidation(evaluationPolicy)
          : this.evaluate(evaluationPolicy, observations, {
              timestamp: recordedDecision.timestamp,
              recordedDecision: expectedDecision,
              policy: evaluationPolicy,
            });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        bundleId,
        status: "evaluation-error",
        ok: false,
        same: false,
        evidenceHash: computedHash,
        recordedEvidenceHash: recordedHash,
        evidenceHashMatches,
        expected: expectedDecision,
        decisionSource,
        mismatches: [
          ...mismatches,
          mismatch(
            "evaluation-error",
            "evaluator",
            undefined,
            message,
            "Deterministic evaluator failed",
          ),
        ],
        reasons: uniqueReasons([
          ...mismatches,
          mismatch(
            "evaluation-error",
            "evaluator",
            undefined,
            message,
            "evaluator failed",
          ),
        ]),
      };
    }

    const observationIds = observations
      .map((observation) => observation?.id)
      .filter((id): id is string => typeof id === "string");
    const expectedPolicyVersion =
      typeof (expectedDecision as unknown as Record<string, unknown>)
        .policyVersion === "number"
        ? ((expectedDecision as unknown as Record<string, unknown>)
            .policyVersion as number)
        : (bundleDecisionVersion ??
          storedPolicy?.version ??
          bundlePolicyVersion);
    const actualPolicyVersion =
      typeof (actualDecision as unknown as Record<string, unknown>)
        .policyVersion === "number"
        ? ((actualDecision as unknown as Record<string, unknown>)
            .policyVersion as number)
        : bundlePolicyVersion;

    const expected = normalizeDecision(expectedDecision, {
      policyId: policy.id,
      policyVersion: expectedPolicyVersion,
      observationIds: Array.isArray(expectedDecision.observationIds)
        ? expectedDecision.observationIds
        : observationIds,
    });
    const actual = normalizeDecision(actualDecision, {
      policyId: policy.id,
      policyVersion: actualPolicyVersion,
      observationIds,
    });
    mismatches.push(...compareDecisions(expected, actual));

    if (!storedDecision) {
      mismatches.push(
        mismatch(
          "decision-record-missing",
          "decision",
          recordedDecision.id,
          undefined,
          "Recorded decision is not present in the durable decision store",
        ),
      );
    }
    const same = mismatches.length === 0;
    const status: ReplayStatus = !storedDecision
      ? "decision-record-missing"
      : same
        ? "match"
        : "mismatch";

    return {
      bundleId,
      status,
      ok: same && evidenceHashMatches && storedDecision !== undefined,
      same,
      evidenceHash: computedHash,
      recordedEvidenceHash: recordedHash,
      evidenceHashMatches,
      expected: expectedDecision,
      actual: actualDecision,
      decisionSource,
      mismatches,
      reasons: uniqueReasons(mismatches),
    };
  }

  private safeGetPolicy(policyId: string): Policy | undefined {
    try {
      return this.store.getPolicy?.(policyId);
    } catch {
      return undefined;
    }
  }

  private safeGetPolicyVersion(
    policyId: string,
    version: number,
  ): Policy | undefined {
    try {
      return this.store.getPolicyVersion?.(policyId, version);
    } catch {
      return undefined;
    }
  }

  private safeGetDecision(decisionId: string): Decision | undefined {
    try {
      return this.store.getDecision?.(decisionId);
    } catch {
      return undefined;
    }
  }
}
