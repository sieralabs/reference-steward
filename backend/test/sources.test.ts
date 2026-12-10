import assert from "node:assert/strict";
import { test } from "node:test";
import { SourceRegistry } from "../sources";
import type { Observation, Policy } from "../domain";
import {
  fixtureNow,
  fixtureObservation,
  fixturePolicy,
  fixtures,
} from "../fixtures";

const now = Date.parse(fixtureNow);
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

test("the candidate is excluded from its own baseline", () => {
  const registry = new SourceRegistry(policy());
  registry.add(orca());
  const result = registry.corroborate(orca(), now);
  assert.equal(result.votes, 1);
  assert.equal(result.supportPointers.length, 0);
  assert.equal(result.accepted, true);
  assert.ok(
    result.evidence.some(
      (pointer) => pointer.reason === "Duplicate observation id ignored",
    ),
  );
});

test("a threshold of two needs one independent observation", () => {
  const thresholdTwo = policy({ corroborationThreshold: 2 });
  const registry = new SourceRegistry(thresholdTwo);
  registry.add(orca());
  const alone = registry.corroborate(orca(), now);
  assert.equal(alone.votes, 1);
  assert.equal(alone.accepted, false);

  registry.add(raydium());
  const supported = registry.corroborate(orca(), now);
  assert.equal(supported.votes, 2);
  assert.equal(supported.accepted, true);
  assert.equal(supported.supportPointers.length, 1);
  assert.equal(supported.supportPointers[0].observationId, "raydium");
});

test("duplicate ids and duplicate content never satisfy the threshold", () => {
  const thresholdTwo = policy({ corroborationThreshold: 2 });
  const registry = new SourceRegistry(thresholdTwo);
  const candidate = orca();
  registry.add(candidate);
  registry.add({ ...raydium(), id: candidate.id });
  const duplicateId = registry.corroborate(candidate, now);
  assert.equal(duplicateId.votes, 1);
  assert.equal(duplicateId.accepted, false);

  const contentRegistry = new SourceRegistry(thresholdTwo);
  contentRegistry.add(candidate);
  contentRegistry.add({
    ...candidate,
    id: "replayed-id",
    fetchedAt: "2026-12-09T23:10:00.000Z",
  });
  const duplicateContent = contentRegistry.corroborate(candidate, now);
  assert.equal(duplicateContent.votes, 1);
  assert.equal(duplicateContent.accepted, false);
  assert.ok(
    duplicateContent.evidence.some(
      (pointer) => pointer.reason === "Duplicate observation content ignored",
    ),
  );
});

test("repeated same-pool same-source polls are not independent corroboration", () => {
  const thresholdTwo = policy({ corroborationThreshold: 2 });
  const registry = new SourceRegistry(thresholdTwo);
  const candidate = orca();
  registry.add(candidate);
  registry.add({
    ...candidate,
    id: "second-poll",
    fetchedAt: "2026-12-09T23:10:00.000Z",
    trades: [{ ...candidate.trades[0], id: "second-poll-trade" }],
    candles: [{ ...candidate.candles[0], volume: 200 }],
  });
  const result = registry.corroborate(candidate, now);
  assert.equal(result.votes, 1);
  assert.equal(result.accepted, false);
  assert.ok(
    result.evidence.some(
      (pointer) =>
        pointer.reason ===
        "Same source and pool is not independent corroboration",
    ),
  );
});

test("only fresh, complete, trade-bearing, exact-mint observations corroborate", () => {
  const invalidSupports: Array<[string, Observation]> = [
    [
      "stale",
      raydium({
        fetchedAt: "2026-12-09T20:00:00.000Z",
        trades: [
          { ...raydium().trades[0], timestamp: "2026-12-09T20:00:00.000Z" },
        ],
        candles: [
          { ...raydium().candles[0], timestamp: "2026-12-09T19:00:00.000Z" },
        ],
      }),
    ],
    ["future", raydium({ fetchedAt: "2026-12-09T23:31:00.000Z" })],
    ["empty trades", raydium({ trades: [] })],
    ["empty candles", raydium({ candles: [] })],
    [
      "incomplete candle",
      raydium({ candles: [{ ...raydium().candles[0], complete: false }] }),
    ],
    ["wrong mint", raydium({ baseMint: fixtures.ubfMintA })],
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
  for (const [label, support] of invalidSupports) {
    const thresholdTwo = policy({ corroborationThreshold: 2 });
    const registry = new SourceRegistry(thresholdTwo);
    registry.add(orca());
    registry.add(support);
    const result = registry.corroborate(orca(), now);
    assert.equal(result.votes, 1, label);
    assert.equal(result.accepted, false, label);
    assert.equal(result.supportPointers.length, 0, label);
  }
});

test("invalid candidates are rejected with explicit evidence", () => {
  const registry = new SourceRegistry(policy());
  const cases: Array<[string, Observation]> = [
    [
      "unapproved",
      fixtureObservation(
        "unapproved-pool",
        fixtures.wsolMint,
        fixtures.usdcMint,
        "unapproved",
      ),
    ],
    ["empty candles", orca({ candles: [] })],
    ["empty trades", orca({ trades: [] })],
    ["stale", orca({ fetchedAt: "2026-12-09T20:00:00.000Z" })],
  ];
  for (const [label, candidate] of cases) {
    const result = registry.corroborate(candidate, now);
    assert.equal(result.accepted, false, label);
    assert.equal(result.votes, 0, label);
    assert.equal(result.evidence.length, 1, label);
    assert.equal(result.evidence[0].accepted, false, label);
  }
});

test("corroboration evidence is deterministic", () => {
  const registry = new SourceRegistry(policy({ corroborationThreshold: 2 }));
  registry.add(orca());
  registry.add(raydium());
  assert.deepEqual(
    registry.corroborate(orca(), now),
    registry.corroborate(orca(), now),
  );
  assert.equal(registry.recent(fixtures.wsolUsdcOrca).length, 1);
});

test("invalid baseline entries do not reserve ids before a valid replay", () => {
  const thresholdTwo = policy({ corroborationThreshold: 2 });
  const registry = new SourceRegistry(thresholdTwo);
  const valid = raydium({ id: "reused-id" });
  registry.add(orca());
  registry.add({ ...valid, trades: [] });
  registry.add(valid);
  const result = registry.corroborate(orca(), now);
  assert.equal(result.votes, 2);
  assert.equal(result.supportPointers.length, 1);
});

test("only one valid observation per pool/source pair can support a candidate", () => {
  const thresholdThree = policy({ corroborationThreshold: 3 });
  const registry = new SourceRegistry(thresholdThree);
  const first = raydium();
  const second = raydium({
    id: "raydium-second",
    trades: [{ ...first.trades[0], id: "raydium-second-trade" }],
    candles: [{ ...first.candles[0], volume: 200 }],
  });
  registry.add(orca());
  registry.add(first);
  registry.add(second);
  const result = registry.corroborate(orca(), now);
  assert.equal(result.votes, 2);
  assert.equal(result.supportPointers.length, 1);
});
