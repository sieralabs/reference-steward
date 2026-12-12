import { createPrivateKey, createPublicKey, KeyObject } from "node:crypto";
import { PlatformStore } from "../platform/db/store";
import { OutboxService } from "../platform/outbox/service";
import {
  fixturePolicySignature,
  FIXTURE_SIGNER_PUBLIC_KEY,
  signPolicyPayload,
  signRevisionPayload,
} from "../platform/api/signature";
import { Decision, Policy } from "../platform/types";
import { WATCHED_POLICIES } from "./manifest";

export interface SeedOptions {
  fixtureSignerSecret?: string;
  /** Optional Ed25519 PKCS#8 PEM private key for signing seeded policies instead of fixture-signer. */
  operatorPrivateKeyPem?: string;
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

export function ed25519SignerFromPem(pem: string): {
  signerPublicKey: string;
  privateKey: KeyObject;
} {
  const privateKey = createPrivateKey(pem);
  const spki = createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  const raw = spki.length === 44 ? spki.subarray(12) : spki;
  return {
    signerPublicKey: `ed25519:${raw.toString("hex")}`,
    privateKey,
  };
}

/**
 * Demo/manifest policy seeding gated behind SEED_DEMO=1. When an Ed25519
 * operator key is supplied (`operatorPrivateKeyPem`), policies carry real
 * verifiable Ed25519 signatures; otherwise the local fixture signer is used.
 */
export function seedDemoPolicies(
  store: PlatformStore,
  options: SeedOptions = {},
): SeedManifestResult {
  const policies: Policy[] = [];
  let createdPolicies = 0;
  let createdRevisions = 0;
  const now = (options.now ?? new Date()).toISOString();
  const operatorSigner = options.operatorPrivateKeyPem?.trim()
    ? ed25519SignerFromPem(options.operatorPrivateKeyPem)
    : undefined;
  const outbox = new OutboxService(store, {
    ...(operatorSigner
      ? {
          signRevision: (revision) =>
            signRevisionPayload(revision, operatorSigner.privateKey),
        }
      : {}),
  });

  // A previous process may have committed an outbox row and crashed before
  // draining it. Apply that row before deciding whether a bootstrap is needed;
  // re-enqueueing the same decision with a new timestamp would violate the
  // append-only outbox body check and prevent the service from restarting.
  outbox.drain(now);

  for (const definition of WATCHED_POLICIES) {
    const existing = store.getPolicy(definition.id);
    const upgradeFromFixture = Boolean(
      operatorSigner &&
      existing &&
      existing.signerPublicKey === FIXTURE_SIGNER_PUBLIC_KEY,
    );
    const targetVersion = upgradeFromFixture ? existing!.version + 1 : 1;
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
      signerPublicKey:
        operatorSigner?.signerPublicKey ?? FIXTURE_SIGNER_PUBLIC_KEY,
      version: targetVersion,
      signature: "",
    };
    policy.signature = operatorSigner
      ? signPolicyPayload(policy, operatorSigner.privateKey)
      : fixturePolicySignature(policy, options.fixtureSignerSecret);

    if (!existing) {
      store.putPolicy(policy);
      createdPolicies += 1;
    } else if (existing.version === 1 || upgradeFromFixture) {
      // Re-running the demo with the same signer is idempotent, and upgrading
      // a fixture-signed row to an operator Ed25519 signer is clean.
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
        reason: operatorSigner
          ? "Steward initialized: awaiting first corroborated pool observation"
          : "Demo seed: awaiting the first fresh corroborated observation",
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
