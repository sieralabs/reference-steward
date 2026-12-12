/**
 * Captured identity manifest for the pools used by the operator console and
 * the demo. Mint addresses were observed from CoinGecko Pro pool metadata on
 * 2026-12-12. Symbols are labels only and never used for matching.
 */
export const MANIFEST_SOURCE = "geckoterminal-public-api";
export const MANIFEST_CAPTURED_AT = "2026-12-12T07:16:00.000Z";

export interface WatchedPool {
  poolAddress: string;
  dex: string;
  baseMint: string;
  quoteMint: string;
  symbol: string;
  role: "longtail-multi-pool" | "same-mint-failover";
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
    poolAddress: "A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq",
    dex: "pumpswap",
    baseMint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "PUNCH/SOL",
    role: "longtail-multi-pool",
  },
  {
    poolAddress: "AaCGocTxrRjqqRPsncCAYBGZJPS2faqsJzdpDizFufss",
    dex: "meteora",
    baseMint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "PUNCH/SOL",
    role: "longtail-multi-pool",
  },
  {
    poolAddress: "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw",
    dex: "raydium",
    baseMint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "FARTCOIN/SOL",
    role: "longtail-multi-pool",
  },
  {
    poolAddress: "Tuy6gMupGQN7wCZ8rVP1EuLRYB132VSo9Smy4AJvQgn",
    dex: "orca",
    baseMint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "FARTCOIN/SOL",
    role: "longtail-multi-pool",
  },
  {
    poolAddress: "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx",
    dex: "raydium",
    baseMint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "WIF/SOL",
    role: "longtail-multi-pool",
  },
  {
    poolAddress: "D6NdKrKNQPmRZCCnG1GqXtF7MMoHB7qR6GU5TkG59Qz1",
    dex: "orca",
    baseMint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    quoteMint: "So11111111111111111111111111111111111111112",
    symbol: "WIF/SOL",
    role: "longtail-multi-pool",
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
    id: "punch-sol",
    name: "PUNCH / SOL (PumpSwap + Meteora)",
    baseMint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    approvedPoolAddresses: [
      "A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq",
      "AaCGocTxrRjqqRPsncCAYBGZJPS2faqsJzdpDizFufss",
    ],
    corroborationThreshold: 2,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
  {
    id: "fartcoin-sol",
    name: "FARTCOIN / SOL (Raydium + Orca)",
    baseMint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    quoteMint: "So11111111111111111111111111111111111111112",
    approvedPoolAddresses: [
      "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw",
      "Tuy6gMupGQN7wCZ8rVP1EuLRYB132VSo9Smy4AJvQgn",
    ],
    corroborationThreshold: 2,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
  {
    id: "wif-sol",
    name: "WIF / SOL (Raydium + Orca)",
    baseMint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    quoteMint: "So11111111111111111111111111111111111111112",
    approvedPoolAddresses: [
      "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx",
      "D6NdKrKNQPmRZCCnG1GqXtF7MMoHB7qR6GU5TkG59Qz1",
    ],
    corroborationThreshold: 2,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
  {
    id: "wsol-usdc",
    name: "wSOL / USDC (Orca + Raydium CLMM)",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    approvedPoolAddresses: [
      "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
      "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
    ],
    corroborationThreshold: 2,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
  },
];
