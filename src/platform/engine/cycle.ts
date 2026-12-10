import { randomUUID } from "node:crypto";
import { PlatformStore } from "../db/store";
import { OutboxService } from "../outbox/service";
import {
  Decision,
  DecisionAction,
  EvidenceBundle,
  FeedRevision,
  Observation,
  Policy,
  PolicyEngine,
  PolicyEngineResult,
  PolicyRuntimeState,
} from "../types";

const ACTION_SET: ReadonlySet<DecisionAction> = new Set([
  "publish",
  "switch",
  "hold",
  "restore",
  "rollback",
]);

export class PolicyEngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyEngineError";
  }
}

export interface CycleDependencies {
  store: PlatformStore;
  outbox: OutboxService;
  engine: PolicyEngine;
  now?: () => Date;
  idFactory?: () => string;
}

export interface EnqueuedCycle {
  decision: Decision;
  bundle: EvidenceBundle;
  result: PolicyEngineResult;
}

export interface CycleOutcome {
  decision: Decision;
  revision: FeedRevision | null;
  receiptId: string | null;
}

export function runtimeStateForPolicy(
  store: PlatformStore,
  policy: Policy,
): PolicyRuntimeState {
  const storedState = store.getPolicyState(policy.id);
  return storedState.policyVersion === policy.version
    ? storedState
    : {
        status: "unavailable",
        consecutiveFailures: 0,
        candidateVotes: 0,
        policyVersion: policy.version,
      };
}

/**
 * Evaluates one policy and commits its runtime state plus an outbox event in a
 * single SQLite transaction. The caller drains the outbox so a multi-policy
 * cycle can apply every decision exactly once.
 */
export function enqueuePolicyCycle(
  dependencies: CycleDependencies,
  policy: Policy,
  observations: Observation[],
  timestamp: Date = dependencies.now?.() ?? new Date(),
): EnqueuedCycle {
  const state = runtimeStateForPolicy(dependencies.store, policy);
  const result = validateEngineResult(
    dependencies.engine(policy, state, observations, timestamp),
  );
  const nextId = dependencies.idFactory ?? (() => randomUUID());
  const decision = decisionFromEngine(
    policy.id,
    result,
    timestamp,
    `dec:${policy.id}:${nextId()}`,
    policy.version,
  );
  decision.initialRuntimeState = state;
  const evaluatedRuntimeState = {
    ...result.state,
    policyVersion: policy.version,
    transitionId: decision.id,
  };
  const bundle: EvidenceBundle = {
    id: `bundle:${decision.id}`,
    policy,
    observations,
    decision,
    initialRuntimeState: state,
    evaluatedRuntimeState,
  };

  dependencies.store.transaction(() => {
    const currentPolicy = dependencies.store.getPolicy(policy.id);
    if (!currentPolicy || currentPolicy.version !== policy.version) {
      throw new PolicyEngineError(
        `policy ${policy.id} changed before decision publication`,
      );
    }
    dependencies.store.putPolicyState(policy.id, {
      ...result.state,
      policyVersion: policy.version,
      transitionId: decision.id,
    });
    dependencies.outbox.enqueue(decision, bundle);
  });

  return { decision, bundle, result };
}

/** Resolves the durable revision and receipt produced for an applied decision. */
export function resolveCycleOutcome(
  store: PlatformStore,
  decision: Decision,
): CycleOutcome {
  const revision = store.getRevisionByDecision(decision.id) ?? null;
  const receipt = store.getReceiptByDecision(decision.id);
  return {
    decision,
    revision,
    receiptId: receipt?.id ?? null,
  };
}

export function decisionFromEngine(
  policyId: string,
  result: PolicyEngineResult,
  timestamp: Date,
  id: string,
  policyVersion?: number,
): Decision {
  return {
    id,
    policyId,
    action: result.action,
    reason: result.reason,
    evidencePointers: [...result.evidencePointers],
    observationIds: [...result.observationIds],
    timestamp: timestamp.toISOString(),
    ...(result.activePoolAddress
      ? { activePoolAddress: result.activePoolAddress }
      : {}),
    ...(result.priceUsd !== undefined ? { priceUsd: result.priceUsd } : {}),
    ...(policyVersion !== undefined ? { policyVersion } : {}),
  };
}

export function validateEngineResult(
  result: PolicyEngineResult,
): PolicyEngineResult {
  if (!result || !ACTION_SET.has(result.action)) {
    throw new PolicyEngineError("policy engine returned an invalid action");
  }
  if (
    !Array.isArray(result.evidencePointers) ||
    !Array.isArray(result.observationIds)
  ) {
    throw new PolicyEngineError("policy engine returned invalid evidence");
  }
  if (
    !result.state ||
    (result.state.status !== "live" && result.state.status !== "unavailable")
  ) {
    throw new PolicyEngineError("policy engine returned an invalid state");
  }
  return result;
}
