import type { Candle, Observation, Policy } from "./domain";

export const fixtures = {
  ubfPoolA: "J7A6wcRiXyA2CDmL9M4xV4NCyARwUuPtWnVGNaToJyZh",
  ubfPoolB: "6AwiVfbCrPLjSwGeFm4ACRbbHAf1nbXNVTssbk6yChFk",
  wsolUsdcOrca: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  wsolUsdcRaydium: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
  wsolMint: "So11111111111111111111111111111111111111112",
  usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  // Observed from the public GeckoTerminal pool metadata on 2026-12-09.
  ubfMintA: "DCBmg7rht4Nq97Hk9MLwQojaNxBqMN5VP5unYjFapump",
  ubfMintB: "GqnGXHfVyQWvCSEmqzAEMyHe8XdPmYJzNMxCYcqFpump",
} as const;

export const fixtureNow = "2026-12-09T23:30:00.000Z";

const candle = (timestamp: string): Candle => ({
  timestamp,
  open: 1,
  high: 1.1,
  low: 0.9,
  close: 1.02,
  volume: 100,
  complete: true,
});

export const fixtureObservation = (
  poolAddress: string,
  baseMint: string,
  quoteMint: string,
  id = poolAddress,
  overrides: Partial<Observation> = {},
): Observation => ({
  id,
  network: "solana",
  baseMint,
  quoteMint,
  dex: "fixture-dex",
  poolAddress,
  trades: [
    {
      id: `${id}-trade`,
      price: 1,
      volume: 2,
      timestamp: "2026-12-09T23:00:00.000Z",
    },
  ],
  candles: [candle("2026-12-09T22:00:00.000Z")],
  fetchedAt: "2026-12-09T23:00:00.000Z",
  source: "fixture",
  endpoint: "fixture",
  ...overrides,
});

export const fixturePolicy: Policy = {
  id: "wsol-usdc",
  version: 1,
  network: "solana",
  baseMint: fixtures.wsolMint,
  quoteMint: fixtures.usdcMint,
  approvedPools: [fixtures.wsolUsdcOrca, fixtures.wsolUsdcRaydium],
  corroborationThreshold: 1,
  hysteresisWindow: 2,
  maxObservationAgeMs: 3_600_000,
  holdAfterFailures: 2,
  signerPublicKey: "fixture-signer",
  signature: "fixture-signature",
};
