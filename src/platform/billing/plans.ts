export type BillingTier = "sandbox" | "trial" | "pro" | "institutional";

export interface BillingPlan {
  id: BillingTier;
  name: string;
  priceUsdc: number;
  billingCycle: "free" | "14d-trial" | "monthly";
  durationDays: number | null;
  rpmLimit: number;
  monthlyQuota: number;
  tagline: string;
  features: readonly string[];
}

export const USDC_MAINNET_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const DEFAULT_TREASURY_WALLET =
  "283KaftTNJVVi1SX8JzGhK61L6e5AiUGXvdzte4mafsK";

export const BILLING_PLANS: Readonly<Record<BillingTier, BillingPlan>> = {
  sandbox: {
    id: "sandbox",
    name: "Explorer",
    priceUsdc: 0,
    billingCycle: "free",
    durationDays: null,
    rpmLimit: 30,
    monthlyQuota: 5_000,
    tagline: "Public console reads, SSE revisions & baseline verification.",
    features: [
      "30 req / min metered allowance",
      "5,000 monthly feed & lineage calls",
      "Exact-mint CoinGecko observation receipts",
      "Self-serve API key on Ed25519 SIWS login",
    ],
  },
  trial: {
    id: "trial",
    name: "Pro Trial (14d)",
    priceUsdc: 0,
    billingCycle: "14d-trial",
    durationDays: 14,
    rpmLimit: 300,
    monthlyQuota: 50_000,
    tagline: "One-time 14-day Pro throughput boost after wallet sign-in.",
    features: [
      "300 req / min burst capacity",
      "50,000 metered API calls for 14 days",
      "Priority SSE & lineage inspection",
      "Zero credit card — Solana wallet SIWS only",
    ],
  },
  pro: {
    id: "pro",
    name: "Pro Feed",
    priceUsdc: 10,
    billingCycle: "monthly",
    durationDays: 30,
    rpmLimit: 300,
    monthlyQuota: 100_000,
    tagline: "Production agent bots, wallets, and failover monitors.",
    features: [
      "300 req / min sustained throughput",
      "100,000 metered requests / 30 days",
      "Up to 5 isolated API keys per wallet",
      "Settled directly in Mainnet SPL USDC",
    ],
  },
  institutional: {
    id: "institutional",
    name: "Institutional SLA",
    priceUsdc: 50,
    billingCycle: "monthly",
    durationDays: 30,
    rpmLimit: 1_500,
    monthlyQuota: 2_000_000,
    tagline: "High-frequency oracle routers and protocol risk daemons.",
    features: [
      "1,500 req / min dedicated rate tier",
      "2,000,000 monthly metered requests",
      "Full replay & Memo receipt audit guarantees",
      "Direct Mainnet SPL USDC settlement",
    ],
  },
};

export const BILLING_PLAN_LIST: readonly BillingPlan[] = [
  BILLING_PLANS.sandbox,
  BILLING_PLANS.trial,
  BILLING_PLANS.pro,
  BILLING_PLANS.institutional,
];

export function isBillingTier(value: unknown): value is BillingTier {
  return (
    value === "sandbox" ||
    value === "trial" ||
    value === "pro" ||
    value === "institutional"
  );
}

export function isPaidTier(value: unknown): value is "pro" | "institutional" {
  return value === "pro" || value === "institutional";
}
