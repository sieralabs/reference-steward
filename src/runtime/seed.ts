import { PlatformStore } from "../platform/db/store";
import { OutboxService } from "../platform/outbox/service";
import {
  fixturePolicySignature,
  FIXTURE_SIGNER_PUBLIC_KEY,
} from "../platform/api/signature";
import { Decision, Policy } from "../platform/types";
import { WATCHED_POLICIES } from "./manifest";

export interface SeedOptions {
  fixtureSignerSecret?: string;
  /** Also record a fail-closed bootstrap revision so the console has a feed. */
  seedFeed?: boolean;
  now?: Date;
}

export interface SeedResult {
  policy: Policy;
  createdPolicy: boolean;
  createdRevision: boolean;
}

export interface SeedManifestResult {
  policies: Policy[];
  createdPolicies: number;
  createdRevisions: number;
}

/**
 * Demo-only seeding. The caller must gate this behind SEED_DEMO=1. Policies
 * come from the bundled watched-pool manifest and are signed with the
 * explicitly enabled fixture signer. Bootstrap revisions are `unavailable`
 * with no active pool: seeding never fabricates live market data.
 */
export function seedDemoPolicies(
  store: PlatformStore,
  options: SeedOptions = {},
): SeedManifestResult {
  const policies: Policy[] = [];
  const outbox = new OutboxService(store);
  let createdPolicies = 0;
  let createdRevisions = 0;
  const now = (options.now ?? new Date()).toISOString();

  // A previous process may have committed an outbox row and crashed before
  // draining it. Apply that row before deciding whether a bootstrap is needed;
  // re-enqueueing the same decision with a new timestamp would violate the
  // append-only outbox body check and prevent the service from restarting.
  outbox.drain(now);

  for (const definition of WATCHED_POLICIES) {
    const policy: Policy = {
      id: definition.id,
      name: definition.name,
      network: "solana",
      baseMint: definition.baseMint,
      quoteMint: definition.quoteMint,
      approvedPoolAddresses: [...definition.approvedPoolAddresses],
      corroborationThreshold: definition.corroborationThreshold,
      hysteresisWindow: definition.hysteresisWindow,
      maxObservationAgeMs: definition.maxObservationAgeMs,
      holdAfterFailures: definition.holdAfterFailures,
      signerPublicKey: FIXTURE_SIGNER_PUBLIC_KEY,
      version: 1,
      signature: "",
    };
    policy.signature = fixturePolicySignature(
      policy,
      options.fixtureSignerSecret,
    );

    const existing = store.getPolicy(policy.id);
    if (!existing) {
      store.putPolicy(policy);
      createdPolicies += 1;
    } else if (existing.version === 1) {
      // Re-running the demo with the same signer is idempotent. A retained
      // operator version always wins over demo seeding.
      try {
        store.putPolicy(policy);
      } catch {
        // Leave the operator's retained version untouched.
      }
    }

    const activePolicy = store.getPolicy(policy.id) ?? policy;
    policies.push(activePolicy);
    if (options.seedFeed !== false && !store.currentRevision(activePolicy.id)) {
      const decision: Decision = {
        id: `seed:${activePolicy.id}:bootstrap`,
        policyId: activePolicy.id,
        action: "hold",
        reason: `No fresh corroborated source; holding unavailable at failure 1/${activePolicy.holdAfterFailures}`,
        evidencePointers: [],
        observationIds: [],
        timestamp: now,
        policyVersion: activePolicy.version,
      };
      outbox.enqueue(decision, {
        id: `bundle:${decision.id}`,
        policy: activePolicy,
        observations: [],
        decision,
      });
      outbox.drain(now);
      if (store.currentRevision(activePolicy.id)) createdRevisions += 1;
    }
  }

  return { policies, createdPolicies, createdRevisions };
}

/** Compatibility wrapper for callers that need the wSOL/USDC demo policy. */
export function seedDemoPolicy(
  store: PlatformStore,
  options: SeedOptions = {},
): SeedResult {
  const result = seedDemoPolicies(store, options);
  const policy =
    result.policies.find((item) => item.id === "wsol-usdc") ??
    result.policies[0];
  return {
    policy,
    createdPolicy: result.createdPolicies > 0,
    createdRevision: result.createdRevisions > 0,
  };
}
