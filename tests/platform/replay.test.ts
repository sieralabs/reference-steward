import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import { PlatformStore } from "../../src/platform/db/store";
import {
  DecisionEvaluator,
  ReplayDecision,
  ReplayService,
} from "../../src/platform/replay/service";
import {
  Decision,
  EvidenceBundle,
  evidenceHash,
  Observation,
  Policy,
  Receipt,
} from "../../src/platform/types";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

function fixturePolicy(overrides: Partial<Policy> = {}): Policy {
  return {
    id: "policy-1",
    network: "solana",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: ["pool-1"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    signerPublicKey: "Signer111111111111111111111111111111111111",
    version: 1,
    ...overrides,
  };
}

function fixtureObservation(policy: Policy): Observation {
  return {
    id: "obs-1",
    policyId: policy.id,
    poolAddress: "pool-1",
    network: "solana",
    baseMint: policy.baseMint,
    quoteMint: policy.quoteMint,
    dex: "fixture",
    fetchedAt: TIMESTAMP,
    source: "fixture",
  };
}

function fixtureDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: "decision-1",
    policyId: "policy-1",
    action: "publish",
    reason: "Fresh corroborated exact-mint fixture observation",
    evidencePointers: ["obs-1"],
    timestamp: TIMESTAMP,
    observationIds: ["obs-1"],
    activePoolAddress: "pool-1",
    priceUsd: 1.23,
    ...overrides,
  };
}

function fixtureBundle(
  overrides: Partial<EvidenceBundle> = {},
): EvidenceBundle {
  const policy = overrides.policy ?? fixturePolicy();
  return {
    id: "bundle-1",
    policy,
    observations: [fixtureObservation(policy)],
    decision: fixtureDecision(),
    ...overrides,
  };
}

function receiptFor(
  bundle: EvidenceBundle,
  hash = evidenceHash(bundle),
): Receipt {
  return {
    id: `receipt:${bundle.decision.id}`,
    policyId: bundle.policy.id,
    decisionId: bundle.decision.id,
    evidenceBundleId: bundle.id,
    evidenceBundle: bundle,
    evidenceHash: hash,
    memoStatus: "pending",
    createdAt: TIMESTAMP,
  };
}

function seed(
  store: PlatformStore,
  bundle: EvidenceBundle,
  options: {
    receipt?: Receipt;
    decision?: boolean;
    policy?: boolean;
  } = {},
): Receipt {
  const receipt = options.receipt ?? receiptFor(bundle);
  if (options.policy !== false) store.putPolicy(bundle.policy);
  for (const observation of bundle.observations)
    store.putObservation(observation);
  if (options.decision !== false) store.putDecision(bundle.decision);
  store.putReceipt(receipt);
  return receipt;
}

function evaluatorFor(decision: Decision): DecisionEvaluator {
  return (policy) => ({
    policyId: decision.policyId,
    action: decision.action,
    reason: decision.reason,
    evidencePointers: [...decision.evidencePointers],
    activePoolAddress: decision.activePoolAddress,
    observationIds: [...decision.observationIds],
    policyVersion: policy.version,
    priceUsd: decision.priceUsd,
  });
}

describe("replay service", () => {
  it("recomputes the hash and matches every deterministic field", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);

    assert.equal(result.ok, true);
    assert.equal(result.same, true);
    assert.equal(result.status, "match");
    assert.equal(result.evidenceHashMatches, true);
    assert.equal(result.evidenceHash, evidenceHash(bundle));
    assert.equal(result.recordedEvidenceHash, evidenceHash(bundle));
    assert.equal(result.decisionSource, "store");
    assert.deepEqual(result.mismatches, []);
    assert.deepEqual(result.reasons, []);
    assert.equal(result.expected?.id, bundle.decision.id);
  });

  it("preserves replay compatibility when the optional metadata deadline is absent", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.ok, true);
  });

  it("rejects a malformed present metadata deadline", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle({ metadataDeadlineAt: "not-a-date" });
    seed(store, bundle);
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.status, "invalid-bundle");
    assert.ok(result.reasons.includes("invalid-bundle"));
  });

  it("ignores generated decision id and timestamp", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    const evaluator: DecisionEvaluator = (policy) =>
      ({
        ...evaluatorFor(bundle.decision)(policy, bundle.observations),
        id: "different-generated-id",
        timestamp: "2030-01-01T00:00:00.000Z",
      }) as ReplayDecision;
    const result = new ReplayService(store, evaluator).replay(bundle.id);
    assert.equal(result.ok, true);
    assert.equal(result.same, true);
  });

  it("reports a decision signature presence mismatch", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle({
      decision: fixtureDecision({ signature: "recorded-signature" }),
    });
    seed(store, bundle);
    const result = new ReplayService(store, (policy, observations) => ({
      ...evaluatorFor(bundle.decision)(policy, observations),
      signature: undefined,
    })).replay(bundle.id);

    assert.equal(result.ok, false);
    assert.ok(result.reasons.includes("signature-mismatch"));
    const signatureMismatch = result.mismatches.find(
      (entry) => entry.code === "signature-mismatch",
    );
    assert.equal(signatureMismatch?.expected, "recorded-signature");
    assert.equal(signatureMismatch?.actual, undefined);
  });

  const mismatchCases: Array<{
    name: string;
    code: string;
    mutate: (decision: ReplayDecision) => ReplayDecision;
  }> = [
    {
      name: "action",
      code: "action-mismatch",
      mutate: (decision) => ({ ...decision, action: "hold" }),
    },
    {
      name: "reason",
      code: "reason-mismatch",
      mutate: (decision) => ({ ...decision, reason: "different reason" }),
    },
    {
      name: "evidence pointers",
      code: "evidence-pointers-mismatch",
      mutate: (decision) => ({
        ...decision,
        evidencePointers: ["other-observation"],
      }),
    },
    {
      name: "active pool",
      code: "active-pool-mismatch",
      mutate: (decision) => ({ ...decision, activePoolAddress: "pool-2" }),
    },
    {
      name: "observation ids",
      code: "observation-ids-mismatch",
      mutate: (decision) => ({
        ...decision,
        observationIds: ["other-observation"],
      }),
    },
    {
      name: "policy version",
      code: "policy-version-mismatch",
      mutate: (decision) => ({ ...decision, policyVersion: 99 }),
    },
    {
      name: "price",
      code: "price-mismatch",
      mutate: (decision) => ({ ...decision, priceUsd: 9.99 }),
    },
  ];

  for (const mismatchCase of mismatchCases) {
    it(`reports a structured ${mismatchCase.name} mismatch`, () => {
      const store = new PlatformStore({ path: ":memory:" });
      const bundle = fixtureBundle();
      seed(store, bundle);
      const base = evaluatorFor(bundle.decision);
      const evaluator: DecisionEvaluator = (policy, observations) =>
        mismatchCase.mutate(base(policy, observations));
      const result = new ReplayService(store, evaluator).replay(bundle.id);

      assert.equal(result.ok, false);
      assert.equal(result.same, false);
      assert.equal(result.status, "mismatch");
      assert.equal(result.evidenceHashMatches, true);
      assert.ok(
        result.reasons.includes(mismatchCase.code as never),
        `expected ${mismatchCase.code}, got ${result.reasons.join(",")}`,
      );
      const mismatch = result.mismatches.find(
        (entry) => entry.code === mismatchCase.code,
      );
      assert.ok(mismatch);
      assert.notEqual(mismatch.expected, mismatch.actual);
    });
  }

  it("replays a retained historical bundle after the current policy advances", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    store.putPolicy(fixturePolicy({ version: 2 }));
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.ok, true);
    assert.equal(result.status, "match");
    assert.deepEqual(result.reasons, []);
  });

  it("evaluates with the retained policy rather than the current policy", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    store.putPolicy(fixturePolicy({ version: 2, corroborationThreshold: 99 }));
    let evaluatedVersion: number | undefined;
    const result = new ReplayService(store, (policy) => {
      evaluatedVersion = policy.version;
      return evaluatorFor(bundle.decision)(policy, bundle.observations);
    }).replay(bundle.id);
    assert.equal(result.ok, true);
    assert.equal(evaluatedVersion, 1);
  });

  it("replays a marked policy invalidation without invoking observation evaluation", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const policy = fixturePolicy({ version: 2 });
    const {
      activePoolAddress: _activePoolAddress,
      priceUsd: _priceUsd,
      ...decisionBase
    } = fixtureDecision({
      id: "policy-update:policy-1:v2:update-1",
      action: "hold",
      kind: "policy-invalidation",
      reason: "Policy version 2 retained; awaiting fresh corroborated evidence",
      evidencePointers: [],
      observationIds: [],
      policyVersion: 2,
    });
    const decision = decisionBase;
    const bundle = fixtureBundle({
      id: "bundle:policy-update:policy-1:v2:update-1",
      policy,
      observations: [],
      decision,
    });
    seed(store, bundle);

    const result = new ReplayService(store, () => {
      throw new Error("generic observation evaluator must not run");
    }).replay(bundle.id);

    assert.equal(result.ok, true);
    assert.equal(result.status, "match");
    assert.deepEqual(result.reasons, []);
  });

  it("rejects a marked invalidation whose durable reason is tampered", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const policy = fixturePolicy({ version: 2 });
    const {
      activePoolAddress: _activePoolAddress,
      priceUsd: _priceUsd,
      ...decisionBase
    } = fixtureDecision({
      action: "hold",
      kind: "policy-invalidation",
      reason: "tampered invalidation reason",
      evidencePointers: [],
      observationIds: [],
      policyVersion: 2,
    });
    const decision = decisionBase;
    const bundle = fixtureBundle({ policy, observations: [], decision });
    seed(store, bundle);

    const result = new ReplayService(store, () => {
      throw new Error("generic observation evaluator must not run");
    }).replay(bundle.id);

    assert.equal(result.ok, false);
    assert.equal(result.status, "mismatch");
    assert.ok(result.reasons.includes("reason-mismatch"));
  });

  it("rejects a tampered stored evidence hash", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle, { receipt: receiptFor(bundle, "0".repeat(64)) });
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.ok, false);
    assert.equal(result.evidenceHashMatches, false);
    assert.ok(result.reasons.includes("evidence-hash-mismatch"));
    assert.equal(result.evidenceHash, evidenceHash(bundle));
  });

  it("handles a missing bundle without throwing", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const result = new ReplayService(store, () => {
      throw new Error("must not be called");
    }).replay("missing-bundle");
    assert.equal(result.status, "missing-bundle");
    assert.equal(result.ok, false);
    assert.deepEqual(result.reasons, ["bundle-not-found"]);
  });

  it("handles a receipt without a bundle body without throwing", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    const receipt: Receipt = { ...receiptFor(bundle), evidenceBundle: null };
    store.putReceipt(receipt);
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.status, "missing-bundle");
    assert.equal(result.ok, false);
  });

  it("replays against a bundle decision when the durable decision is missing", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle, { decision: false });
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.status, "decision-record-missing");
    assert.equal(result.decisionSource, "bundle");
    assert.equal(result.same, false);
    assert.equal(result.ok, false);
    assert.ok(result.reasons.includes("decision-record-missing"));
    assert.equal(result.expected?.id, bundle.decision.id);
  });

  it("handles a bundle with no recorded decision without throwing", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    const malformed = {
      ...bundle,
      decision: undefined,
    } as unknown as EvidenceBundle;
    store.putReceipt({ ...receiptFor(bundle), evidenceBundle: malformed });
    const result = new ReplayService(
      store,
      evaluatorFor(bundle.decision),
    ).replay(bundle.id);
    assert.equal(result.status, "missing-decision");
    assert.equal(result.ok, false);
    assert.ok(result.reasons.includes("decision-not-found"));
  });

  it("turns evaluator failures into a structured evaluation-error result", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const bundle = fixtureBundle();
    seed(store, bundle);
    const result = new ReplayService(store, () => {
      throw new Error("evaluator exploded");
    }).replay(bundle.id);
    assert.equal(result.status, "evaluation-error");
    assert.equal(result.ok, false);
    assert.ok(result.reasons.includes("evaluation-error"));
    assert.equal(
      result.mismatches.find((entry) => entry.code === "evaluation-error")
        ?.actual,
      "evaluator exploded",
    );
  });

  it("replays every stored receipt", () => {
    const store = new PlatformStore({ path: ":memory:" });
    const first = fixtureBundle();
    seed(store, first);
    const secondPolicy = fixturePolicy({ id: "policy-2" });
    const second = fixtureBundle({
      id: "bundle-2",
      policy: secondPolicy,
      observations: [{ ...fixtureObservation(secondPolicy), id: "obs-2" }],
      decision: fixtureDecision({
        id: "decision-2",
        policyId: "policy-2",
        evidencePointers: ["obs-2"],
        observationIds: ["obs-2"],
      }),
    });
    seed(store, second);
    const results = new ReplayService(store, (policy) =>
      evaluatorFor(policy.id === "policy-1" ? first.decision : second.decision)(
        policy,
        [],
      ),
    ).replayAll();
    assert.equal(results.length, 2);
    assert.ok(results.every((result) => result.ok));
  });
});
