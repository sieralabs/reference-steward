/**
 * Captured identity manifest for the pools used by the operator console and
 * the demo. Mint addresses were observed from the public GeckoTerminal pool
 * metadata on 2026-12-09. Symbols are labels only and never used for matching.
 */
export const MANIFEST_SOURCE = "geckoterminal-public-api";
export const MANIFEST_CAPTURED_AT = "2026-12-09T17:37:00.000Z";

export interface WatchedPool {
  poolAddress: string;
  dex: string;
  baseMint: string;
  quoteMint: string;
  symbol: string;
  role: "same-symbol-different-mint" | "same-mint-failover";
}

export interface WatchedPolicyDefinition {
  id: string;
  name: string;
  baseMint: string;
  quoteMint: string;
  approvedPoolAddresses: string[];
  corroborationThreshold: number;
  hysteresisWindow: number;
  maxObservationAgeMs: number;
  holdAfterFailures: number;
}

export const WATCHED_POOLS: readonly WatchedPool[] = [
  {
    poolAddress: "J7A6wcRiXyA2CDmL9M4xV4NCyARwUuPtWnVGNaToJyZh",
    dex: "pumpswap",
    baseMint: "DCBmg7rht4Nq97Hk9MLwQojaNxBqMN5VP5unYjFapump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "UBF",
    role: "same-symbol-different-mint",
  },
  {
    poolAddress: "6AwiVfbCrPLjSwGeFm4ACRbbHAf1nbXNVTssbk6yChFk",
    dex: "pumpswap",
    baseMint: "GqnGXHfVyQWvCSEmqzAEMyHe8XdPmYJzNMxCYcqFpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "UBF",
    role: "same-symbol-different-mint",
  },
  {
    poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
    dex: "orca",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    symbol: "wSOL/USDC",
    role: "same-mint-failover",
  },
  {
    poolAddress: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
    dex: "raydium-clmm",
    baseMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "wSOL/USDC",
    role: "same-mint-failover",
  },
];

export const WATCHED_POLICIES: readonly WatchedPolicyDefinition[] = [
  {
    id: "ubf-a-sol",
    name: "UBF / SOL (PumpSwap pool A)",
    baseMint: "DCBmg7rht4Nq97Hk9MLwQojaNxBqMN5VP5unYjFapump",
    quoteMint: "So11111111111111111111111111111111111111112",
    approvedPoolAddresses: ["J7A6wcRiXyA2CDmL9M4xV4NCyARwUuPtWnVGNaToJyZh"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
  {
    id: "ubf-b-sol",
    name: "UBF / SOL (PumpSwap pool B)",
    baseMint: "GqnGXHfVyQWvCSEmqzAEMyHe8XdPmYJzNMxCYcqFpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    approvedPoolAddresses: ["6AwiVfbCrPLjSwGeFm4ACRbbHAf1nbXNVTssbk6yChFk"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
  {
    id: "wsol-usdc",
    name: "wSOL / USDC (same-mint failover)",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: [
      "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
      "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
    ],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
];
