import {
  canonicalObservationEvidence,
  hashEvidence,
  sortObservations,
  sourcePriority,
  uniqueObservations,
  validatePolicy,
  type Decision,
  type EvidencePointer,
  type FeedStatus,
  type Observation,
  type Policy,
  type PolicyState,
} from "./domain";
import { SourceRegistry, type CorroborationResult } from "./sources";

export const initialPolicyState = (
  status: FeedStatus = "unavailable",
): PolicyState => ({ status, consecutiveFailures: 0, candidateVotes: 0 });

const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;
const timeValue = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

interface Candidate {
  observation: Observation;
  result: CorroborationResult;
}

const betterCandidate = (a: Candidate, b: Candidate): boolean => {
  const priorityA = sourcePriority(a.observation.source);
  const priorityB = sourcePriority(b.observation.source);
  if (priorityA !== priorityB) return priorityA < priorityB;
  if (a.result.votes !== b.result.votes) return a.result.votes > b.result.votes;
  const fetchedA = timeValue(a.observation.fetchedAt);
  const fetchedB = timeValue(b.observation.fetchedAt);
  if (fetchedA !== fetchedB) return fetchedA > fetchedB;
  return compareText(a.observation.id, b.observation.id) < 0;
};

/**
 * Repair impossible persisted state before evaluation. A live status without
 * an approved active pool can never survive; a candidate for an unapproved
 * pool is discarded. This makes recovery explicit instead of trusting storage.
 */
function sanitizeState(policy: Policy, state: PolicyState): PolicyState {
  const activePoolAddress =
    typeof state?.activePoolAddress === "string" &&
    state.activePoolAddress.trim().length > 0
      ? state.activePoolAddress
      : undefined;
  const candidatePoolAddress =
    typeof state?.candidatePoolAddress === "string" &&
    state.candidatePoolAddress.trim().length > 0
      ? state.candidatePoolAddress
      : undefined;
  const next: PolicyState = {
    status: state?.status === "live" ? "live" : "unavailable",
    activePoolAddress:
      activePoolAddress && policy.approvedPools.includes(activePoolAddress)
        ? activePoolAddress
        : undefined,
    consecutiveFailures:
      Number.isInteger(state?.consecutiveFailures) &&
      state.consecutiveFailures >= 0
        ? state.consecutiveFailures
        : 0,
    candidatePoolAddress:
      candidatePoolAddress &&
      policy.approvedPools.includes(candidatePoolAddress)
        ? candidatePoolAddress
        : undefined,
    candidateVotes:
      Number.isInteger(state?.candidateVotes) && state.candidateVotes >= 0
        ? state.candidateVotes
        : 0,
  };
  if (!next.activePoolAddress) {
    next.status = "unavailable";
    next.candidatePoolAddress = undefined;
    next.candidateVotes = 0;
  }
  if (!next.candidatePoolAddress) next.candidateVotes = 0;
  return next;
}

const evidenceKey = (pointer: EvidencePointer): string =>
  `${pointer.poolAddress}\u0000${pointer.observationId}\u0000${pointer.accepted ? "1" : "0"}\u0000${pointer.reason}`;
const safeObservationEvidence = (observation: Observation): unknown => {
  try {
    return canonicalObservationEvidence(observation);
  } catch {
    return {
      invalidObservation: true,
      id: typeof observation?.id === "string" ? observation.id : "",
      poolAddress:
        typeof observation?.poolAddress === "string"
          ? observation.poolAddress
          : "",
    };
  }
};

/**
 * Pure policy state machine.
 *
 * Semantics:
 * - `publish`: the current approved pool remains fresh and corroborated.
 * - `restore`: no active pool exists and a fresh corroborated candidate is
 *   published.
 * - `switch`: a different pool has been the preferred candidate for
 *   `hysteresisWindow` consecutive evaluations.
 * - `hold`: no safe live source. The feed is `unavailable` immediately, but an
 *   approved active pool may be retained while the consecutive-failure count is
 *   below `holdAfterFailures`. A pending switch also holds the feed
 *   unavailable; it is not a failure and does not count toward rollback.
 * - `rollback`: the consecutive-failure threshold was reached with no
 *   corroborated candidate; the active pool is cleared.
 *
 * A live status is only ever emitted together with an approved active pool and
 * a fresh, corroborated observation from this evaluation.
 */
export function evaluate(
  policy: Policy,
  state: PolicyState,
  observations: readonly Observation[],
  timestamp: string,
): { decision: Decision; state: PolicyState } {
  validatePolicy(policy);
  if (
    typeof timestamp !== "string" ||
    timestamp.trim().length === 0 ||
    !Number.isFinite(Date.parse(timestamp))
  ) {
    throw new Error("Evaluation timestamp must be a valid ISO timestamp");
  }
  if (!Array.isArray(observations))
    throw new Error("Observations must be an array");
  const now = Date.parse(timestamp);
  const inputState = sanitizeState(policy, state);
  const ordered = sortObservations(observations);
  const registry = new SourceRegistry(policy);
  for (const observation of ordered) registry.add(observation);
  const baseline = registry.all();

  const results = new Map<Observation, CorroborationResult>();
  for (const observation of ordered)
    results.set(observation, registry.corroborate(observation, now, baseline));

  const byPool = new Map<string, Candidate>();
  for (const observation of ordered) {
    if (!observation || typeof observation !== "object") continue;
    const result = results.get(observation) as CorroborationResult;
    if (!result.accepted) continue;
    const existing = byPool.get(observation.poolAddress);
    if (!existing || betterCandidate({ observation, result }, existing))
      byPool.set(observation.poolAddress, { observation, result });
  }
  const candidates = [...byPool.values()].sort(
    (a, b) =>
      (a.observation.poolAddress === inputState.activePoolAddress ? 0 : 1) -
        (b.observation.poolAddress === inputState.activePoolAddress ? 0 : 1) ||
      sourcePriority(a.observation.source) -
        sourcePriority(b.observation.source) ||
      b.result.votes - a.result.votes ||
      compareText(a.observation.poolAddress, b.observation.poolAddress) ||
      compareText(a.observation.id, b.observation.id),
  );
  const candidate = candidates[0];

  const evidenceByKey = new Map<string, EvidencePointer>();
  for (const observation of ordered) {
    const result = results.get(observation) as CorroborationResult;
    evidenceByKey.set(
      evidenceKey(result.candidatePointer),
      result.candidatePointer,
    );
    if (result.accepted) {
      for (const pointer of result.supportPointers)
        evidenceByKey.set(evidenceKey(pointer), pointer);
    }
  }
  const evidence = [...evidenceByKey.values()].sort(
    (a, b) =>
      compareText(a.poolAddress, b.poolAddress) ||
      compareText(a.observationId, b.observationId) ||
      Number(b.accepted) - Number(a.accepted) ||
      compareText(a.reason, b.reason),
  );

  let next: PolicyState;
  let action: Decision["action"];
  let reason: string;

  if (!candidate) {
    // No safe live source exists. Never keep `live` while evidence is missing,
    // stale, incomplete, mismatched, or duplicated below the threshold.
    const failures = Math.min(
      inputState.consecutiveFailures + 1,
      policy.holdAfterFailures,
    );
    if (inputState.activePoolAddress && failures >= policy.holdAfterFailures) {
      next = {
        status: "unavailable",
        activePoolAddress: undefined,
        consecutiveFailures: failures,
        candidatePoolAddress: undefined,
        candidateVotes: 0,
      };
      action = "rollback";
      reason = `No fresh corroborated source; rolled back after ${failures}/${policy.holdAfterFailures} consecutive failures`;
    } else {
      next = {
        status: "unavailable",
        activePoolAddress: inputState.activePoolAddress,
        consecutiveFailures: failures,
        candidatePoolAddress: undefined,
        candidateVotes: 0,
      };
      action = "hold";
      reason = `No fresh corroborated source; holding unavailable at failure ${failures}/${policy.holdAfterFailures}`;
    }
  } else if (!inputState.activePoolAddress) {
    next = {
      status: "live",
      activePoolAddress: candidate.observation.poolAddress,
      consecutiveFailures: 0,
      candidatePoolAddress: undefined,
      candidateVotes: 0,
    };
    action = "restore";
    reason = `Restored fresh corroborated source ${candidate.observation.poolAddress}`;
  } else if (
    candidate.observation.poolAddress === inputState.activePoolAddress
  ) {
    next = {
      status: "live",
      activePoolAddress: inputState.activePoolAddress,
      consecutiveFailures: 0,
      candidatePoolAddress: undefined,
      candidateVotes: 0,
    };
    action = "publish";
    reason = "Current source remains fresh and corroborated";
  } else {
    // The active pool is not a corroborated candidate in this evaluation, so
    // the feed is unavailable while a different pool accumulates hysteresis.
    const votes =
      inputState.candidatePoolAddress === candidate.observation.poolAddress
        ? inputState.candidateVotes + 1
        : 1;
    if (votes < policy.hysteresisWindow) {
      next = {
        status: "unavailable",
        activePoolAddress: inputState.activePoolAddress,
        consecutiveFailures: 0,
        candidatePoolAddress: candidate.observation.poolAddress,
        candidateVotes: votes,
      };
      action = "hold";
      reason = `Switch to ${candidate.observation.poolAddress} held by hysteresis (${votes}/${policy.hysteresisWindow}); current source is not corroborated`;
    } else {
      next = {
        status: "live",
        activePoolAddress: candidate.observation.poolAddress,
        consecutiveFailures: 0,
        candidatePoolAddress: undefined,
        candidateVotes: 0,
      };
      action = "switch";
      reason = `Switched to ${candidate.observation.poolAddress} after corroboration and hysteresis (${votes}/${policy.hysteresisWindow})`;
    }
  }

  const poolAddress =
    next.status === "live" ? next.activePoolAddress : undefined;
  const evidenceHash = hashEvidence({
    policy,
    observations: uniqueObservations(ordered).map(safeObservationEvidence),
    state: inputState,
    next,
    action,
    reason,
    poolAddress: poolAddress ?? null,
    timestamp,
  });
  return {
    state: next,
    decision: {
      action,
      policyId: policy.id,
      policyVersion: policy.version,
      poolAddress,
      reason,
      evidence,
      timestamp,
      evidenceHash,
    },
  };
}
