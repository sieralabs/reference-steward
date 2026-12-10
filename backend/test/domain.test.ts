import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterCompleteCandles,
  hashEvidence,
  canonicalize,
  observationFingerprint,
  ObservationValidationError,
  PolicyValidationError,
  sameMints,
  validateObservation,
  validatePolicy,
  type Policy,
} from "../domain";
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
const observation = (
  overrides: Partial<ReturnType<typeof fixtureObservation>> = {},
) =>
  fixtureObservation(
    fixtures.wsolUsdcOrca,
    fixtures.wsolMint,
    fixtures.usdcMint,
    "orca",
    overrides,
  );
const tradeAt = (timestamp: string) => ({
  ...observation().trades[0],
  timestamp,
});
const candleAt = (timestamp: string) => ({
  ...observation().candles[0],
  timestamp,
});

test("policy validation rejects unsafe thresholds and identities", () => {
  const invalid: Policy[] = [
    policy({ id: "" }),
    policy({ version: 0 }),
    policy({ network: "ethereum" as never }),
    policy({ baseMint: fixtures.usdcMint, quoteMint: fixtures.usdcMint }),
    policy({ approvedPools: [] }),
    policy({ approvedPools: [fixtures.wsolUsdcOrca, fixtures.wsolUsdcOrca] }),
    policy({ corroborationThreshold: 0 }),
    policy({ hysteresisWindow: 0 }),
    policy({ maxObservationAgeMs: 0 }),
    policy({ holdAfterFailures: 0 }),
    policy({ signerPublicKey: "" }),
    policy({ signature: "" }),
  ];
  for (const item of invalid)
    assert.throws(() => validatePolicy(item), PolicyValidationError);
  assert.doesNotThrow(() => validatePolicy(policy()));
});

test("exact orientation checks accept only a reversed exact mint pair", () => {
  const base = observation();
  assert.equal(
    sameMints(base, {
      network: "solana",
      baseMint: fixtures.usdcMint,
      quoteMint: fixtures.wsolMint,
    }),
    true,
  );
  assert.equal(
    sameMints(base, {
      network: "solana",
      baseMint: fixtures.ubfMintA,
      quoteMint: fixtures.usdcMint,
    }),
    false,
  );
  assert.doesNotThrow(() =>
    validateObservation(
      observation({
        baseMint: fixtures.usdcMint,
        quoteMint: fixtures.wsolMint,
      }),
      policy(),
      now,
    ),
  );
  assert.throws(
    () =>
      validateObservation(
        observation({ baseMint: fixtures.ubfMintA }),
        policy(),
        now,
      ),
    ObservationValidationError,
  );
});

test("observation validation rejects stale, future, and incomplete evidence", () => {
  const invalid = [
    observation({ id: "" }),
    observation({ network: "ethereum" as never }),
    observation({ poolAddress: "not-approved" }),
    observation({ dex: "" }),
    observation({ endpoint: "" }),
    observation({ source: "other" as never }),
    observation({ fetchedAt: "not-a-date" }),
    observation({ fetchedAt: "2026-12-09T23:31:00.000Z" }),
    observation({ fetchedAt: "2026-12-09T21:00:00.000Z" }),
    observation({ trades: [] }),
    observation({ trades: [tradeAt("2026-12-09T20:00:00.000Z")] }),
    observation({ trades: [tradeAt("2026-12-09T23:31:00.000Z")] }),
    observation({ trades: [tradeAt("2026-12-09T23:05:00.000Z")] }),
    observation({ trades: [{ ...observation().trades[0], price: 0 }] }),
    observation({ trades: [{ ...observation().trades[0], volume: -1 }] }),
    observation({ trades: [{ ...observation().trades[0], id: "" }] }),
    observation({
      trades: [observation().trades[0], { ...observation().trades[0] }],
    }),
    observation({ candles: [] }),
    observation({
      candles: [{ ...observation().candles[0], complete: false }],
    }),
    observation({ candles: [candleAt("2026-12-09T23:31:00.000Z")] }),
    observation({ candles: [candleAt("2026-12-09T23:05:00.000Z")] }),
    observation({
      candles: [observation().candles[0], { ...observation().candles[0] }],
    }),
    observation({ candles: [{ ...observation().candles[0], high: 0.5 }] }),
    observation({ candles: [{ ...observation().candles[0], volume: -1 }] }),
  ];
  for (const item of invalid)
    assert.throws(
      () => validateObservation(item, policy(), now),
      ObservationValidationError,
    );
  assert.doesNotThrow(() => validateObservation(observation(), policy(), now));
});

test("observation fingerprints ignore replay metadata but detect content changes", () => {
  const base = observation();
  const replay = {
    ...base,
    id: "replayed-id",
    fetchedAt: "2026-12-09T23:10:00.000Z",
  };
  assert.equal(observationFingerprint(base), observationFingerprint(replay));
  assert.notEqual(
    observationFingerprint(base),
    observationFingerprint({
      ...base,
      trades: [{ ...base.trades[0], volume: 3 }],
    }),
  );
  assert.notEqual(
    observationFingerprint(base),
    observationFingerprint({ ...base, poolAddress: fixtures.wsolUsdcRaydium }),
  );
});

test("candle filtering is explicit and canonical hashing is stable", () => {
  const candles = [
    observation().candles[0],
    {
      ...observation().candles[0],
      timestamp: "2026-12-09T23:00:00.000Z",
      complete: false,
    },
  ];
  assert.equal(filterCompleteCandles(candles).length, 1);
  assert.equal(hashEvidence({ b: 2, a: 1 }), hashEvidence({ a: 1, b: 2 }));
});

test("canonicalization preserves undefined values as a stable string", () => {
  assert.equal(canonicalize(undefined), "undefined");
  assert.equal(
    canonicalize({ present: 1, omitted: undefined }),
    '{"omitted":undefined,"present":1}',
  );
});

test("omitted evaluation clocks skip freshness and age checks", () => {
  assert.doesNotThrow(() =>
    validateObservation(
      observation({
        fetchedAt: "2099-01-01T00:00:00.000Z",
        trades: [tradeAt("2099-01-01T00:00:00.000Z")],
        candles: [candleAt("2098-12-31T23:00:00.000Z")],
      }),
      policy(),
    ),
  );
});

test("candle duplicates are keyed by parsed instants", () => {
  assert.throws(
    () =>
      validateObservation(
        observation({
          candles: [
            candleAt("2026-12-09T22:00:00.000Z"),
            candleAt("2026-12-09T17:00:00-05:00"),
          ],
        }),
        policy(),
        now,
      ),
    /Duplicate candle timestamp/,
  );
});
