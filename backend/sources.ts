import {
  observationFingerprint,
  sortObservations,
  validateObservation,
  validatePolicy,
  type EvidencePointer,
  type Observation,
  type Policy,
} from "./domain";

export interface CorroborationResult {
  accepted: boolean;
  votes: number;
  evidence: EvidencePointer[];
  /** The pointer for the candidate observation itself. */
  candidatePointer: EvidencePointer;
  /** Pointers for the independent observations that support the candidate. */
  supportPointers: EvidencePointer[];
}

const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;
const evidenceKey = (pointer: EvidencePointer): string =>
  `${pointer.poolAddress}\u0000${pointer.observationId}\u0000${pointer.accepted ? "1" : "0"}\u0000${pointer.reason}`;
const sortEvidence = (
  evidence: readonly EvidencePointer[],
): EvidencePointer[] =>
  [...evidence].sort(
    (a, b) =>
      compareText(a.poolAddress, b.poolAddress) ||
      compareText(a.observationId, b.observationId) ||
      Number(b.accepted) - Number(a.accepted) ||
      compareText(a.reason, b.reason),
  );
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : "Observation failed validation";

/**
 * Holds observations for one policy and computes corroboration.
 *
 * Independence rules:
 * - The candidate is never part of its own baseline.
 * - A baseline observation counts only when its id and content fingerprint are
 *   both new. Replaying the same observation under a new id or fetchedAt does
 *   not create a vote.
 * - A supporting observation must differ from the candidate by pool or source;
 *   repeated polls of the same pool from the same source are not independent.
 * - A supporting observation must pass the same validation as the candidate:
 *   exact network and mints, approved pool, fresh fetchedAt, no future
 *   timestamps, at least one recent trade, and non-empty completed candles.
 */
export class SourceRegistry {
  private readonly observations = new Map<string, Observation[]>();

  constructor(private readonly policy: Policy) {
    validatePolicy(policy);
  }

  add(observation: Observation): void {
    const key =
      typeof observation?.poolAddress === "string"
        ? observation.poolAddress
        : "";
    const current = this.observations.get(key) ?? [];
    this.observations.set(key, [...current, observation]);
  }

  recent(poolAddress: string): readonly Observation[] {
    return sortObservations(this.observations.get(poolAddress) ?? []);
  }

  all(): readonly Observation[] {
    const values: Observation[] = [];
    for (const group of this.observations.values()) values.push(...group);
    return sortObservations(values);
  }

  corroborate(
    candidate: Observation,
    now = Date.now(),
    baseline: readonly Observation[] = this.all(),
  ): CorroborationResult {
    const observationId =
      typeof candidate?.id === "string" ? candidate.id : "unknown";
    const poolAddress =
      typeof candidate?.poolAddress === "string"
        ? candidate.poolAddress
        : "unknown";
    const reject = (reason: string): CorroborationResult => {
      const pointer: EvidencePointer = {
        observationId,
        poolAddress,
        accepted: false,
        reason,
      };
      return {
        accepted: false,
        votes: 0,
        evidence: [pointer],
        candidatePointer: pointer,
        supportPointers: [],
      };
    };

    try {
      validateObservation(candidate, this.policy, now);
    } catch (error) {
      return reject(reasonOf(error));
    }

    const candidateFingerprint = observationFingerprint(candidate);
    const seenIds = new Set<string>([candidate.id]);
    const seenFingerprints = new Set<string>([candidateFingerprint]);
    const seenPairs = new Set<string>();
    const supportPointers: EvidencePointer[] = [];
    const rejectionPointers: EvidencePointer[] = [];

    for (const item of baseline) {
      if (typeof item?.id !== "string" || item.id.length === 0) {
        rejectionPointers.push({
          observationId: "unknown",
          poolAddress:
            typeof item?.poolAddress === "string"
              ? item.poolAddress
              : "unknown",
          accepted: false,
          reason: "Baseline observation is missing an id",
        });
        continue;
      }
      if (item.id === candidate.id) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Duplicate observation id ignored",
        });
        continue;
      }
      if (seenIds.has(item.id)) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Duplicate observation id ignored",
        });
        continue;
      }
      let fingerprint: string;
      try {
        fingerprint = observationFingerprint(item);
      } catch {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Malformed observation content",
        });
        continue;
      }
      if (fingerprint === candidateFingerprint) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Duplicate observation content ignored",
        });
        continue;
      }
      if (seenFingerprints.has(fingerprint)) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Duplicate observation content ignored",
        });
        continue;
      }
      try {
        validateObservation(item, this.policy, now);
      } catch (error) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: reasonOf(error),
        });
        continue;
      }
      const pair = `${item.poolAddress}\u0000${item.source}`;
      if (seenPairs.has(pair)) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Duplicate source and pool corroboration ignored",
        });
        continue;
      }
      seenIds.add(item.id);
      seenFingerprints.add(fingerprint);
      seenPairs.add(pair);
      if (
        item.poolAddress === candidate.poolAddress &&
        item.source === candidate.source
      ) {
        rejectionPointers.push({
          observationId: item.id,
          poolAddress: item.poolAddress,
          accepted: false,
          reason: "Same source and pool is not independent corroboration",
        });
        continue;
      }
      supportPointers.push({
        observationId: item.id,
        poolAddress: item.poolAddress,
        accepted: true,
        reason:
          "Independent recent observation with trades and completed candles",
      });
    }

    const votes = 1 + supportPointers.length;
    const accepted = votes >= this.policy.corroborationThreshold;
    const candidatePointer: EvidencePointer = {
      observationId: candidate.id,
      poolAddress: candidate.poolAddress,
      accepted,
      reason: accepted
        ? `${votes} independent observation(s) satisfy threshold ${this.policy.corroborationThreshold}`
        : `Only ${votes} independent observation(s); threshold ${this.policy.corroborationThreshold} not met`,
    };
    const unique = new Map<string, EvidencePointer>();
    for (const pointer of [
      candidatePointer,
      ...supportPointers,
      ...rejectionPointers,
    ])
      unique.set(evidenceKey(pointer), pointer);
    return {
      accepted,
      votes,
      evidence: sortEvidence([...unique.values()]),
      candidatePointer,
      supportPointers: sortEvidence(supportPointers),
    };
  }
}
