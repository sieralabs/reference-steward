import { evaluate as evaluateBackend } from "../../backend/policy";
import type {
  Candle,
  Observation as BackendObservation,
  Policy as BackendPolicy,
  PolicyState as BackendPolicyState,
  Trade,
} from "../../backend/domain";
import {
  Observation,
  Policy,
  PolicyEngine,
  PolicyEngineResult,
  PolicyRuntimeState,
} from "../platform/types";
import {
  DEFAULT_HOLD_AFTER_FAILURES,
  DEFAULT_MAX_OBSERVATION_AGE_MS,
} from "../platform/api/signature";

/**
 * Adapts the platform's persisted policy/observation records to Workstream A's
 * pure policy engine. No policy rule is reimplemented here.
 */
export function createBackendPolicyEngine(): PolicyEngine {
  return (policy, state, observations, now) => {
    const backendPolicy = toBackendPolicy(policy);
    const backendObservations = observations.map(toBackendObservation);
    const evaluated = evaluateBackend(
      backendPolicy,
      toBackendState(state),
      backendObservations,
      now.toISOString(),
    );
    const activePoolAddress = evaluated.decision.poolAddress;
    const selectedObservationId = evaluated.decision.evidence.find(
      (pointer) =>
        pointer.accepted && pointer.poolAddress === activePoolAddress,
    )?.observationId;
    const selectedObservationIds =
      activePoolAddress === undefined
        ? []
        : evaluated.decision.evidence
            .filter(
              (pointer) =>
                pointer.accepted &&
                (pointer.observationId === selectedObservationId ||
                  isAcceptedSupportPointer(pointer.reason)),
            )
            .map((pointer) => pointer.observationId)
            .filter(
              (observationId, index, ids) =>
                ids.indexOf(observationId) === index,
            );
    const priceUsd = priceForSelectedObservation(
      observations,
      activePoolAddress,
      selectedObservationId,
      policy.baseMint,
    );
    return {
      action: evaluated.decision.action,
      reason: evaluated.decision.reason,
      ...(activePoolAddress ? { activePoolAddress } : {}),
      evidencePointers: evaluated.decision.evidence.map(
        (pointer) => pointer.observationId,
      ),
      observationIds: selectedObservationIds,
      evidenceHash: evaluated.decision.evidenceHash,
      ...(priceUsd !== undefined ? { priceUsd } : {}),
      state: fromBackendState(evaluated.state),
    };
  };
}

/**
 * Backend evidence is flattened across every candidate. Candidate pointers
 * describe the candidate's threshold result, while support pointers describe
 * the independent observations that corroborate it. Keep only the selected
 * candidate plus accepted support pointers; rejected evidence and accepted
 * pointers for other candidates must not become selected observations.
 */
function isAcceptedSupportPointer(reason: string): boolean {
  return reason.startsWith("Independent recent observation");
}

function toBackendPolicy(policy: Policy): BackendPolicy {
  return {
    id: policy.id,
    version: policy.version,
    network: "solana",
    baseMint: policy.baseMint,
    quoteMint: policy.quoteMint,
    approvedPools: [...policy.approvedPoolAddresses],
    corroborationThreshold: policy.corroborationThreshold,
    hysteresisWindow: policy.hysteresisWindow,
    maxObservationAgeMs:
      policy.maxObservationAgeMs ?? DEFAULT_MAX_OBSERVATION_AGE_MS,
    holdAfterFailures: policy.holdAfterFailures ?? DEFAULT_HOLD_AFTER_FAILURES,
    signerPublicKey: policy.signerPublicKey,
    signature: policy.signature ?? "unsigned",
  };
}

function toBackendState(state: PolicyRuntimeState): BackendPolicyState {
  return {
    status: state.status,
    ...(state.activePoolAddress
      ? { activePoolAddress: state.activePoolAddress }
      : {}),
    consecutiveFailures: state.consecutiveFailures,
    ...(state.candidatePoolAddress
      ? { candidatePoolAddress: state.candidatePoolAddress }
      : {}),
    candidateVotes: state.candidateVotes,
  };
}

function fromBackendState(state: BackendPolicyState): PolicyRuntimeState {
  return {
    status: state.status,
    ...(state.activePoolAddress
      ? { activePoolAddress: state.activePoolAddress }
      : {}),
    consecutiveFailures: state.consecutiveFailures,
    ...(state.candidatePoolAddress
      ? { candidatePoolAddress: state.candidatePoolAddress }
      : {}),
    candidateVotes: state.candidateVotes,
  };
}

function toBackendObservation(observation: Observation): BackendObservation {
  const candles: Candle[] =
    Array.isArray(observation.candles) && observation.candles.length
      ? (observation.candles as Candle[])
      : [
          {
            timestamp: observation.fetchedAt,
            open: observation.priceUsd ?? 0,
            high: observation.priceUsd ?? 0,
            low: observation.priceUsd ?? 0,
            close: observation.priceUsd ?? 0,
            volume: 0,
            complete: false,
          },
        ];
  const trades: Trade[] = Array.isArray(observation.trades)
    ? (observation.trades as Trade[])
    : [];
  return {
    id: observation.id,
    network: "solana",
    baseMint: observation.baseMint,
    quoteMint: observation.quoteMint,
    dex: observation.dex,
    poolAddress: observation.poolAddress,
    trades,
    candles,
    fetchedAt: observation.fetchedAt,
    source: observation.source === "coingecko" ? "coingecko" : "fixture",
    endpoint: "runtime-adapter",
  };
}

function priceForSelectedObservation(
  observations: Observation[],
  poolAddress: string | undefined,
  observationId: string | undefined,
  policyBaseMint: string,
): number | null | undefined {
  if (!poolAddress || !observationId) return undefined;
  const observation = observations.find(
    (item) => item.id === observationId && item.poolAddress === poolAddress,
  );
  if (!observation) return undefined;
  if (
    typeof observation.priceUsd === "number" &&
    Number.isFinite(observation.priceUsd) &&
    observation.priceUsd > 0
  ) {
    return observation.priceUsd;
  }
  const candle = observation.candles?.at(-1) as Candle | undefined;
  if (
    !candle ||
    typeof candle.close !== "number" ||
    !Number.isFinite(candle.close) ||
    candle.close <= 0 ||
    observation.baseMint !== policyBaseMint
  ) {
    return undefined;
  }
  return candle.close;
}
