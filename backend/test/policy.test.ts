import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, initialPolicyState } from "../policy";
import type { Observation, Policy, PolicyState } from "../domain";
import {
  fixtureNow,
  fixtureObservation,
  fixturePolicy,
  fixtures,
} from "../fixtures";

const now = fixtureNow;
const thirdPool = "ThirdApprovedPool111111111111111111111111111";
const policy = (overrides: Partial<Policy> = {}): Policy => ({
  ...fixturePolicy,
  ...overrides,
});
const orca = (overrides: Partial<Observation> = {}): Observation =>
  fixtureObservation(
    fixtures.wsolUsdcOrca,
    fixtures.wsolMint,
    fixtures.usdcMint,
    "orca",
    overrides,
  );
const raydium = (overrides: Partial<Observation> = {}): Observation =>
  fixtureObservation(
    fixtures.wsolUsdcRaydium,
    fixtures.wsolMint,
    fixtures.usdcMint,
    "raydium",
    overrides,
  );
const third = (overrides: Partial<Observation> = {}): Observation =>
  fixtureObservation(
    thirdPool,
    fixtures.wsolMint,
    fixtures.usdcMint,
    "third",
    overrides,
  );
const liveState = (poolAddress = fixtures.wsolUsdcOrca): PolicyState => ({
  status: "live",
  activePoolAddress: poolAddress,
  consecutiveFailures: 0,
  candidateVotes: 0,
});

test("restore, publish, switch, hold, rollback, and restore form a deterministic lifecycle", () => {
  const lifecyclePolicy = policy({ hysteresisWindow: 1, holdAfterFailures: 2 });
  const restored = evaluate(
    lifecyclePolicy,
    initialPolicyState(),
    [orca()],
    now,
  );
  assert.equal(restored.decision.action, "restore");
  assert.equal(restored.state.status, "live");
  assert.equal(restored.decision.poolAddress, fixtures.wsolUsdcOrca);

  const published = evaluate(lifecyclePolicy, restored.state, [orca()], now);
  assert.equal(published.decision.action, "publish");
  assert.equal(published.state.status, "live");

  const switched = evaluate(lifecyclePolicy, published.state, [raydium()], now);
  assert.equal(switched.decision.action, "switch");
  assert.equal(switched.state.activePoolAddress, fixtures.wsolUsdcRaydium);
  assert.equal(switched.decision.poolAddress, fixtures.wsolUsdcRaydium);

  const held = evaluate(lifecyclePolicy, switched.state, [], now);
  assert.equal(held.decision.action, "hold");
  assert.equal(held.state.status, "unavailable");
  assert.equal(held.state.activePoolAddress, fixtures.wsolUsdcRaydium);
  assert.equal(held.decision.poolAddress, undefined);

  const rolledBack = evaluate(lifecyclePolicy, held.state, [], now);
  assert.equal(rolledBack.decision.action, "rollback");
  assert.equal(rolledBack.state.status, "unavailable");
  assert.equal(rolledBack.state.activePoolAddress, undefined);
  assert.equal(rolledBack.decision.poolAddress, undefined);

  const restoredAgain = evaluate(
    lifecyclePolicy,
    rolledBack.state,
    [orca()],
    now,
  );
  assert.equal(restoredAgain.decision.action, "restore");
  assert.equal(restoredAgain.state.activePoolAddress, fixtures.wsolUsdcOrca);
});

test("current-source preference avoids needless switches", () => {
  const result = evaluate(policy(), liveState(), [raydium(), orca()], now);
  assert.equal(result.decision.action, "publish");
  assert.equal(result.decision.poolAddress, fixtures.wsolUsdcOrca);
  assert.equal(result.state.activePoolAddress, fixtures.wsolUsdcOrca);
});

test("hysteresis requires consecutive evaluations and resets when the candidate changes", () => {
  const hysteresisPolicy = policy({
    hysteresisWindow: 2,
    approvedPools: [fixtures.wsolUsdcOrca, fixtures.wsolUsdcRaydium, thirdPool],
  });
  const first = evaluate(hysteresisPolicy, liveState(), [raydium()], now);
  assert.equal(first.decision.action, "hold");
  assert.equal(first.state.status, "unavailable");
  assert.equal(first.state.activePoolAddress, fixtures.wsolUsdcOrca);
  assert.equal(first.state.candidatePoolAddress, fixtures.wsolUsdcRaydium);
  assert.equal(first.state.candidateVotes, 1);
  assert.equal(first.state.consecutiveFailures, 0);

  const changed = evaluate(hysteresisPolicy, first.state, [third()], now);
  assert.equal(changed.decision.action, "hold");
  assert.equal(changed.state.candidatePoolAddress, thirdPool);
  assert.equal(changed.state.candidateVotes, 1);

  const backAgain = evaluate(hysteresisPolicy, changed.state, [raydium()], now);
  assert.equal(backAgain.decision.action, "hold");
  assert.equal(backAgain.state.candidatePoolAddress, fixtures.wsolUsdcRaydium);
  assert.equal(backAgain.state.candidateVotes, 1);

  const switched = evaluate(
    hysteresisPolicy,
    backAgain.state,
    [raydium()],
    now,
  );
  assert.equal(switched.decision.action, "switch");
  assert.equal(switched.state.status, "live");
  assert.equal(switched.state.activePoolAddress, fixtures.wsolUsdcRaydium);
  assert.equal(switched.state.candidateVotes, 0);
});

test("pending switches never serve the old source as live and do not count as failures", () => {
  const hysteresisPolicy = policy({ hysteresisWindow: 3 });
  const state = { ...liveState(), consecutiveFailures: 1 };
  const result = evaluate(hysteresisPolicy, state, [raydium()], now);
  assert.equal(result.decision.action, "hold");
  assert.equal(result.state.status, "unavailable");
  assert.equal(result.state.activePoolAddress, fixtures.wsolUsdcOrca);
  assert.equal(result.state.consecutiveFailures, 0);
});

test("stale, incomplete, empty, future, wrong-mint, and unapproved evidence is never live", () => {
  const cases: Array<[string, Observation]> = [
    ["stale", orca({ fetchedAt: "2026-12-09T21:00:00.000Z" })],
    ["future", orca({ fetchedAt: "2026-12-09T23:31:00.000Z" })],
    ["empty candles", orca({ candles: [] })],
    [
      "incomplete candle",
      orca({ candles: [{ ...orca().candles[0], complete: false }] }),
    ],
    ["empty trades", orca({ trades: [] })],
    [
      "old trades",
      orca({
        trades: [
          { ...orca().trades[0], timestamp: "2026-12-09T20:00:00.000Z" },
        ],
      }),
    ],
    ["wrong mint", orca({ baseMint: fixtures.ubfMintA })],
    [
      "unapproved pool",
      fixtureObservation(
        "unapproved-pool",
        fixtures.wsolMint,
        fixtures.usdcMint,
        "unapproved",
      ),
    ],
  ];
  for (const [label, observation] of cases) {
    const result = evaluate(policy(), liveState(), [observation], now);
    assert.equal(result.state.status, "unavailable", label);
    assert.equal(result.decision.poolAddress, undefined, label);
    assert.equal(result.decision.action, "hold", label);
    assert.ok(
      result.decision.evidence.some((pointer) => pointer.accepted === false),
      label,
    );
  }
});

test("exact orientation may be reversed but a different mint pair is rejected", () => {
  const reversed = orca({
    baseMint: fixtures.usdcMint,
    quoteMint: fixtures.wsolMint,
  });
  const accepted = evaluate(policy(), initialPolicyState(), [reversed], now);
  assert.equal(accepted.decision.action, "restore");
  assert.equal(accepted.state.status, "live");

  const wrongMint = orca({ baseMint: fixtures.ubfMintA });
  const rejected = evaluate(policy(), initialPolicyState(), [wrongMint], now);
  assert.equal(rejected.state.status, "unavailable");
});

test("threshold two requires the candidate plus one independent observation", () => {
  const thresholdTwo = policy({ corroborationThreshold: 2 });
  const alone = evaluate(thresholdTwo, initialPolicyState(), [orca()], now);
  assert.equal(alone.state.status, "unavailable");
  assert.equal(alone.decision.action, "hold");

  const duplicate = {
    ...orca(),
    id: "replayed-orca",
    fetchedAt: "2026-12-09T23:10:00.000Z",
  };
  const duplicated = evaluate(
    thresholdTwo,
    initialPolicyState(),
    [orca(), duplicate],
    now,
  );
  assert.equal(duplicated.state.status, "unavailable");
  assert.equal(
    duplicated.decision.evidence.every((pointer) => pointer.accepted === false),
    true,
  );

  const independent = evaluate(
    thresholdTwo,
    initialPolicyState(),
    [orca(), raydium()],
    now,
  );
  assert.equal(independent.state.status, "live");
  assert.equal(independent.decision.action, "restore");
  assert.ok(
    independent.decision.evidence.some((pointer) => pointer.accepted === true),
  );
});

test("invalid policies and timestamps are rejected at the evaluate boundary", () => {
  assert.throws(
    () =>
      evaluate(
        policy({ corroborationThreshold: 0 }),
        initialPolicyState(),
        [orca()],
        now,
      ),
    /Corroboration threshold/,
  );
  assert.throws(
    () =>
      evaluate(
        policy({ approvedPools: [] }),
        initialPolicyState(),
        [orca()],
        now,
      ),
    /approved pool/,
  );
  assert.throws(
    () => evaluate(policy(), initialPolicyState(), [orca()], "not-a-date"),
    /timestamp/,
  );
  const malformed = evaluate(
    policy(),
    initialPolicyState(),
    [null as unknown as Observation],
    now,
  );
  assert.equal(malformed.state.status, "unavailable");
  assert.equal(malformed.decision.action, "hold");
});

test("malformed rejected timestamps do not break canonical evidence assembly", () => {
  const malformed = orca({
    fetchedAt: "not-a-date",
    trades: [{ ...orca().trades[0], timestamp: "also-not-a-date" }],
  });
  const result = evaluate(policy(), initialPolicyState(), [malformed], now);
  assert.equal(result.state.status, "unavailable");
  assert.equal(result.decision.action, "hold");
  assert.match(result.decision.evidenceHash, /^[0-9a-f]{64}$/);
});

test("live state without an approved active pool is repaired, never emitted as live", () => {
  const withoutPool: PolicyState = {
    status: "live",
    consecutiveFailures: 0,
    candidateVotes: 0,
  };
  const restored = evaluate(policy(), withoutPool, [orca()], now);
  assert.equal(restored.decision.action, "restore");
  assert.equal(restored.state.status, "live");
  assert.equal(restored.state.activePoolAddress, fixtures.wsolUsdcOrca);

  const unapproved: PolicyState = {
    status: "live",
    activePoolAddress: "unapproved-pool",
    consecutiveFailures: 0,
    candidateVotes: 0,
  };
  const rejected = evaluate(policy(), unapproved, [], now);
  assert.equal(rejected.state.status, "unavailable");
  assert.equal(rejected.state.activePoolAddress, undefined);
  assert.equal(rejected.decision.poolAddress, undefined);

  const repaired = evaluate(policy(), unapproved, [orca()], now);
  assert.equal(repaired.decision.action, "restore");
  assert.equal(repaired.state.activePoolAddress, fixtures.wsolUsdcOrca);
});

test("identical evidence replays to the same decision and hash regardless of input order", () => {
  const replayPolicy = policy({ corroborationThreshold: 2 });
  const first = evaluate(
    replayPolicy,
    initialPolicyState(),
    [orca(), raydium()],
    now,
  );
  const second = evaluate(
    replayPolicy,
    initialPolicyState(),
    [raydium(), orca()],
    now,
  );
  const duplicated = evaluate(
    replayPolicy,
    initialPolicyState(),
    [orca(), { ...orca() }, raydium()],
    now,
  );
  const replayedMetadata = evaluate(
    replayPolicy,
    initialPolicyState(),
    [
      orca(),
      { ...orca(), id: "new-id", fetchedAt: "2026-12-09T23:10:00.000Z" },
      raydium(),
    ],
    now,
  );
  assert.equal(first.decision.evidenceHash, second.decision.evidenceHash);
  assert.equal(first.decision.evidenceHash, duplicated.decision.evidenceHash);
  assert.equal(
    first.decision.evidenceHash,
    replayedMetadata.decision.evidenceHash,
  );
  assert.deepEqual(first.decision, second.decision);
  assert.deepEqual(first.decision, duplicated.decision);
  assert.deepEqual(first.state, second.state);
});
