"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  GitCompare,
  Lock,
  Menu,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { API_BASE_URL } from "../lib/feed-client";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";

export const DASHBOARD_HREF = "/dashboard";
const HEALTH_HREF = API_BASE_URL ? `${API_BASE_URL}/health` : "/health";

export function BrandTile({ size = 28 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-[8px] bg-[#d6adf2] text-[#141414] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.68)}
        height={Math.round(size * 0.68)}
        viewBox="0 0 24 24"
        fill="none"
      >
        <circle cx="7" cy="7.5" r="1.8" fill="#141414" />
        <circle cx="17" cy="7.5" r="1.8" fill="#141414" />
        <path
          d="M4 14.5h4.2l2.1-4.8 3.2 7.6 2.3-4.8H20"
          stroke="#141414"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

const NAV_ITEMS = [
  { href: "#console", label: "Console" },
  { href: "#policy-registry", label: "Policies" },
  { href: "#guardrails", label: "Guardrails" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
] as const;

export function LandingHeader({
  liveCount,
  totalCount,
  loading = false,
  onNavigate,
}: {
  liveCount: number;
  totalCount: number;
  loading?: boolean;
  onNavigate?: (href: string) => void;
}) {
  const [stuck, setStuck] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <header
        data-stuck={stuck ? "true" : undefined}
        className="sticky top-3 z-40 mx-auto w-full max-w-[1280px] px-4 sm:px-6 lg:px-10 transition-all duration-200"
      >
        <div
          className={cn(
            "flex items-center justify-between gap-3 rounded-full px-3 py-2 transition-all duration-200",
            stuck
              ? "border border-white/[0.12] bg-[#161616]/90 backdrop-blur-2xl shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)]"
              : "bg-transparent",
          )}
        >
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 pl-1 text-[15px] font-semibold tracking-tight text-white"
          >
            <BrandTile size={28} />
            <span>Reference Steward</span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-1 backdrop-blur-xl"
          >
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(event) => {
                  if (onNavigate) {
                    event.preventDefault();
                    onNavigate(item.href);
                  }
                }}
                className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[#dcdcdc] transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#212121] px-3 py-1.5 text-xs text-[#dcdcdc] tabular-nums">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  loading && totalCount === 0
                    ? "bg-[#979797]"
                    : liveCount > 0
                      ? "bg-[#31cf76]"
                      : "bg-[#ff9412]",
                )}
              />
              {loading && totalCount === 0
                ? "Loading feeds…"
                : `${liveCount}/${totalCount} live`}
            </span>
            <Button
              size="sm"
              variant="glass"
              className="hidden sm:inline-flex"
              asChild
            >
              <a href={DASHBOARD_HREF}>API Keys</a>
            </Button>
            <Button size="sm" asChild>
              <a
                href="#console"
                onClick={(event) => {
                  if (onNavigate) {
                    event.preventDefault();
                    onNavigate("#console");
                  }
                }}
              >
                Console
              </a>
            </Button>
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.12] bg-[#212121] text-white md:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent
          aria-label="Mobile navigation"
          className="left-0 top-0 h-full w-full max-w-none max-h-none translate-x-0 translate-y-0 rounded-none border-0 bg-[#141414] p-6 overflow-y-auto md:hidden"
        >
          <div className="inline-flex items-center gap-2.5 text-base font-semibold text-white">
            <BrandTile size={28} />
            <span>Reference Steward</span>
          </div>
          <nav className="mt-8 flex flex-col gap-2">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => {
                  onNavigate?.(item.href);
                  setMobileOpen(false);
                }}
                className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
              >
                {item.label}
              </a>
            ))}
            <a
              href={DASHBOARD_HREF}
              onClick={() => setMobileOpen(false)}
              className="rounded-2xl border border-[#d6adf2]/30 bg-[#d6adf2]/15 px-4 py-3.5 text-base font-medium text-[#e4c6f8]"
            >
              API Access &amp; Tiers
            </a>
          </nav>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SponsorBadgesStrip({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-center gap-2.5",
        className,
      )}
    >
      <a
        href="https://www.coingecko.com/en/api"
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#212121]/90 px-3.5 py-1.5 text-xs font-medium text-[#dcdcdc] transition-colors hover:border-white/25 hover:text-white"
      >
        <img
          src="/brand/coingecko-mark.svg"
          alt="CoinGecko"
          width={15}
          height={15}
          className="h-3.5 w-3.5"
        />
        <span>Data by CoinGecko API</span>
      </a>
      <a
        href="https://solana.com"
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#212121]/90 px-3.5 py-1.5 text-xs font-medium text-[#dcdcdc] transition-colors hover:border-white/25 hover:text-white"
      >
        <img
          src="/brand/solana-mark.png"
          alt="Solana"
          width={15}
          height={15}
          className="h-3.5 w-3.5 rounded-full"
        />
        <span>Built on Solana</span>
      </a>
      <a
        href="https://superteam.fun"
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-2 rounded-full border border-[#d6adf2]/25 bg-[#d6adf2]/[0.08] px-3.5 py-1.5 text-xs font-medium text-[#e4c6f8] transition-colors hover:border-[#d6adf2]/50"
      >
        <span>Superteam × CoinGecko Track</span>
      </a>
    </div>
  );
}

export function HeroSection({
  policiesCount,
  liveCount,
  loading = false,
  onNavigate,
}: {
  policiesCount: number;
  liveCount: number;
  loading?: boolean;
  onNavigate?: (href: string) => void;
}) {
  return (
    <section
      id="top"
      className="relative overflow-hidden pt-6 pb-6 sm:pt-9 sm:pb-8"
    >
      <div className="hero-grid pointer-events-none absolute inset-0" />
      <div className="hero-plasma pointer-events-none absolute -top-24 inset-x-0 h-[440px]" />

      <div className="relative z-10 mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-10 text-center">
        <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#141414]/85 px-2.5 py-1 text-xs text-[#dcdcdc] backdrop-blur-md">
          <Badge variant="light" className="px-2 py-0.5 text-[10px]">
            LIVE
          </Badge>
          <span>Exact-Mint Solana Price Feeds</span>
          <span className="hidden sm:inline text-[#6a6a6a]">·</span>
          <span className="font-mono text-[#d6adf2] tabular-nums">
            {loading && policiesCount === 0
              ? "Syncing policy feeds…"
              : `${liveCount}/${policiesCount} feeds corroborated`}
          </span>
        </div>

        <h1 className="mx-auto mt-4 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-2 text-[clamp(2.25rem,5.4vw,4.25rem)] font-semibold leading-[0.98] tracking-[-0.045em] text-white">
          <span>Trustworthy</span>
          <BrandTile size={48} />
          <span>Feeds</span>
        </h1>

        <p className="mx-auto mt-3.5 max-w-2xl text-[15px] sm:text-[17px] leading-[1.55] text-[#dcdcdc]">
          Built for Solana DEXs, wallets, and trading agents: verify exact
          Base58 token mints across{" "}
          <span className="font-medium text-white">CoinGecko Pro</span> pools,
          block spoofing &amp; stale liquidity, and audit every decision with
          SHA-256 evidence bundles.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild>
            <a
              href="#console"
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate("#console");
                }
              }}
            >
              Inspect live console <ArrowRight className="h-4 w-4" />
            </a>
          </Button>
          <Button size="lg" variant="glass" asChild>
            <a
              href="#pricing"
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate("#pricing");
                }
              }}
            >
              API tiers &amp; dashboard
            </a>
          </Button>
        </div>

        <SponsorBadgesStrip className="mt-5" />
      </div>
    </section>
  );
}

const GUARDRAIL_CARDS = [
  {
    index: "01 / 04",
    chip: "EXACT IDENTITY",
    title: "Zero symbol assumptions",
    body: "Impostor pools often clone ticker symbols like UBF or USDC. Every policy binds exact Base58 baseMint, quoteMint, and approved DEX pool allowlists verified before ingestion.",
    bg: "bg-[#d6adf2]",
    icon: Lock,
  },
  {
    index: "02 / 04",
    chip: "CORROBORATION",
    title: "Independent pool votes & closed candles",
    body: "Live status requires fresh completed OHLCV buckets plus recent trades touching both policy mints across N independent approved liquidity pools.",
    bg: "bg-[#61c985]",
    icon: GitCompare,
  },
  {
    index: "03 / 04",
    chip: "HYSTERESIS",
    title: "Deterministic failover without flapping",
    body: "Switching away from a noisy primary pool requires consecutive candidate votes across cycles, while shared wallet cards and embeds track one monotonic revision store.",
    bg: "bg-[#e3b866]",
    icon: Activity,
  },
  {
    index: "04 / 04",
    chip: "FAIL CLOSED",
    title: "Unavailable beats stale prices",
    body: "When CoinGecko observations expire or trades go silent, the engine halts live pricing immediately and writes an append-only SHA-256 evidence bundle for Memo anchoring.",
    bg: "bg-[#74b9ff]",
    icon: ShieldCheck,
  },
] as const;

export function GuardrailsWorkspaceView({
  onOpenConsole,
}: {
  onOpenConsole?: () => void;
}) {
  return (
    <section id="guardrails" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <Badge variant="lavender">Deterministic Policy Engine</Badge>
          <h3 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Guardrails over guesswork.
          </h3>
          <p className="max-w-2xl text-sm leading-relaxed text-[#979797]">
            Built by SIERA Labs to keep downstream wallets, embeds, and
            autonomous agents immune to thin-pool spoofing and silent oracle
            staleness.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onOpenConsole ? (
            <Button type="button" size="sm" onClick={onOpenConsole}>
              Open live inspector
            </Button>
          ) : null}
          <Button variant="outline" size="sm" asChild>
            <a href={DASHBOARD_HREF}>
              <Terminal className="h-3.5 w-3.5" /> Developer Dashboard
            </a>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-y border-white/[0.08] sm:grid-cols-2 sm:divide-x">
        {GUARDRAIL_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.index} className="space-y-3 py-5 sm:px-5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#141414]",
                    card.bg,
                  )}
                >
                  <Icon className="h-4 w-4 stroke-[2]" />
                </span>
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#979797]">
                  {card.index} · {card.chip}
                </span>
              </div>
              <h4 className="text-base font-semibold text-white">
                {card.title}
              </h4>
              <p className="text-xs leading-relaxed text-[#979797]">
                {card.body}
              </p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-4 text-xs text-[#979797]">
        <div>
          <div className="font-mono text-white">SQLite WAL</div>
          <div>Append-only triggers &amp; outbox</div>
        </div>
        <div>
          <div className="font-mono text-white">Replay verified</div>
          <div>Identical SHA-256 decision hash</div>
        </div>
      </div>
    </section>
  );
}

export function GuardrailsSection() {
  return (
    <section
      id="guardrails"
      className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6 lg:px-10 lg:py-28"
    >
      <GuardrailsWorkspaceView />
    </section>
  );
}

const PRICING_TIERS = [
  {
    id: "sandbox",
    name: "Explorer",
    price: "0 USDC",
    cadence: "forever",
    rate: "30 req/min · 5,000 / mo",
    highlight: false,
    features: [
      "Public feed & lineage JSON",
      "Real-time SSE revision stream",
      "Self-serve API key via SIWS",
    ],
    cta: "Start free",
  },
  {
    id: "trial",
    name: "Pro Trial",
    price: "0 USDC",
    cadence: "14 days",
    rate: "300 req/min · 50,000 calls",
    highlight: false,
    features: [
      "Full Pro burst throughput",
      "One-click Solflare activation",
      "No credit card or deposit",
    ],
    cta: "Activate 14d trial",
  },
  {
    id: "pro",
    name: "Pro Feed",
    price: "10 USDC",
    cadence: "per month",
    rate: "300 req/min · 100,000 / mo",
    highlight: true,
    features: [
      "Sustained agent & wallet SLAs",
      "Up to 5 isolated API keys",
      "Mainnet SPL USDC settlement",
    ],
    cta: "Upgrade to Pro",
  },
  {
    id: "institutional",
    name: "Institutional SLA",
    price: "50 USDC",
    cadence: "per month",
    rate: "1,500 req/min · 2,000,000 / mo",
    highlight: false,
    features: [
      "High-frequency oracle routers",
      "Dedicated evidence priority",
      "Replay & Memo audit trail",
    ],
    cta: "Scale SLA",
  },
] as const;

export function PricingWorkspaceView() {
  return (
    <section id="pricing" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
            Open Console · Metered Production API
          </span>
          <h3 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            $0 console verification. Metered scale when bots ship.
          </h3>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1 text-xs text-[#979797]">
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-[#31cf76]" /> Passwordless
              Ed25519 SIWS
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-[#31cf76]" /> Direct Mainnet
              USDC
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-[#31cf76]" /> Replay-verified
              SQLite
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-white/[0.08] border-y border-white/[0.08] sm:grid-cols-2 lg:grid-cols-4 sm:divide-x">
        {PRICING_TIERS.map((tier) => (
          <div
            key={tier.id}
            className={cn(
              "flex flex-col justify-between py-5 sm:px-4",
              tier.highlight ? "bg-[#d6adf2]/[0.04]" : "",
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white">
                  {tier.name}
                </span>
                {tier.highlight ? (
                  <Badge variant="lavender">Recommended</Badge>
                ) : null}
              </div>
              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="text-2xl font-semibold tracking-tight text-white tabular-nums">
                  {tier.price}
                </span>
                <span className="text-xs text-[#979797]">/{tier.cadence}</span>
              </div>
              <div className="mt-1.5 font-mono text-xs text-[#d6adf2]">
                {tier.rate}
              </div>
              <ul className="mt-4 space-y-2 text-xs text-[#dcdcdc]">
                {tier.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#31cf76]" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Button
              variant={tier.highlight ? "default" : "secondary"}
              size="sm"
              className="mt-5 w-full"
              asChild
            >
              <a href={`${DASHBOARD_HREF}?plan=${tier.id}`}>{tier.cta}</a>
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function PricingSection() {
  return (
    <section
      id="pricing"
      className="mx-auto max-w-[1280px] border-t border-white/[0.06] px-4 py-20 sm:px-6 lg:px-10 lg:py-28"
    >
      <PricingWorkspaceView />
    </section>
  );
}

const FAQS = [
  {
    q: "How does Reference Steward prevent stale or spoofed long-tail prices?",
    a: "Every policy enforces exact Base58 mint pairs, requires fresh completed OHLCV candles plus recent on-chain trades across independent approved DEX pools (2-pool corroboration for PUNCH/SOL, FARTCOIN/SOL, WIF/SOL, and wSOL/USDC), and fails closed to Unavailable if liquidity stalls.",
  },
  {
    q: "How does Reference Steward use the CoinGecko API?",
    a: "The autonomous ingestion daemon fetches multi-pool Base58 token relationships, recent trade pages filtered strictly by mint pair, and completed OHLCV candles via CoinGecko Pro endpoints while tracking every HTTP attempt in a SQLite rolling rate ledger.",
  },
  {
    q: "How does Solana factor into policy signing and audit proofs?",
    a: "Signed policies verify Ed25519 operator signatures, lineage evidence bundles hash canonically with SHA-256 for Solana Memo anchoring, and the Developer Console authenticates wallets cleanly via Ed25519 Sign-In With Solana and Mainnet SPL USDC upgrades.",
  },
  {
    q: "Can downstream wallets and publisher iframes drift out of sync?",
    a: "No. Both the Wallet Token Card and Publisher Embed (/embed/:policyId) subscribe to the shared SSE stream and monotonic revision store — an unavailable revision overrides any cached live price immediately.",
  },
] as const;

export function FaqWorkspaceView() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
            Architecture &amp; Audit FAQ
          </span>
          <h3 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Questions
          </h3>
          <p className="max-w-2xl text-sm leading-relaxed text-[#979797]">
            How fail-closed policies, CoinGecko ingestion limits, Devnet Memo
            receipts, and metered USDC keys work together.
          </p>
        </div>
        <Button size="sm" variant="outline" asChild>
          <a href={DASHBOARD_HREF}>Open API Console</a>
        </Button>
      </div>

      <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
        {FAQS.map((item, index) => {
          const isOpen = openIndex === index;
          return (
            <div key={item.q}>
              <button
                type="button"
                onClick={() => setOpenIndex(isOpen ? null : index)}
                className="flex w-full items-center justify-between gap-4 py-4 text-left text-sm sm:text-base font-medium text-white hover:text-[#d6adf2] transition-colors cursor-pointer"
                aria-expanded={isOpen}
              >
                <span>{item.q}</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-[#979797] transition-transform duration-150",
                    isOpen ? "rotate-180 text-white" : "",
                  )}
                />
              </button>
              {isOpen ? (
                <p className="pb-4 text-xs sm:text-sm leading-relaxed text-[#979797]">
                  {item.a}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function SiteFooter({
  liveCount,
  totalCount,
  onNavigate,
}: {
  liveCount: number;
  totalCount: number;
  onNavigate?: (href: string) => void;
}) {
  const navLink = (href: string, label: string) => (
    <a
      href={href}
      onClick={(event) => {
        if (onNavigate) {
          event.preventDefault();
          onNavigate(href);
        }
      }}
      className="hover:text-white"
    >
      {label}
    </a>
  );

  return (
    <footer className="border-t border-white/[0.08] bg-[#1a1a1a] text-sm text-[#979797]">
      <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 lg:px-10">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4">
            <div className="inline-flex items-center gap-2.5 text-base font-semibold text-white">
              <BrandTile size={28} />
              <span>Reference Steward</span>
            </div>
            <p className="max-w-sm text-lg font-medium leading-snug text-white">
              Deterministic market-data reliability for Solana policies,
              wallets, and autonomous agents.
            </p>
            <SponsorBadgesStrip className="justify-start pt-1" />
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7">
            <div className="space-y-3">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#6a6a6a]">
                Platform
              </div>
              <ul className="space-y-2 text-xs">
                <li>{navLink("#console", "Operator Console")}</li>
                <li>{navLink("#policy-registry", "Signed Policies")}</li>
                <li>
                  <a href={DASHBOARD_HREF} className="hover:text-white">
                    Developer Dashboard
                  </a>
                </li>
                <li>
                  <a href={HEALTH_HREF} className="hover:text-white">
                    Health Telemetry
                  </a>
                </li>
              </ul>
            </div>
            <div className="space-y-3">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#6a6a6a]">
                Safety Specs
              </div>
              <ul className="space-y-2 text-xs">
                <li>{navLink("#guardrails", "Exact Mint Identity")}</li>
                <li>{navLink("#guardrails", "N-Pool Corroboration")}</li>
                <li>{navLink("#guardrails", "Hysteresis Switching")}</li>
                <li>{navLink("#pricing", "API Tiers")}</li>
              </ul>
            </div>
            <div className="space-y-3">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#6a6a6a]">
                Ecosystem
              </div>
              <ul className="space-y-2 text-xs">
                <li>
                  <a
                    href="https://www.coingecko.com/en/api"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:text-white"
                  >
                    CoinGecko Pro API
                  </a>
                </li>
                <li>
                  <a
                    href="https://solana.com"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:text-white"
                  >
                    Solana Network
                  </a>
                </li>
                <li>
                  <a
                    href="https://github.com/sieralabs/reference-steward"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:text-white"
                  >
                    GitHub Repository
                  </a>
                </li>
                <li>
                  <a
                    href="/openapi.yaml"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:text-white"
                  >
                    OpenAPI YAML
                  </a>
                </li>
                <li>
                  <a
                    href="/llms.txt"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="hover:text-white"
                  >
                    LLMs Guide (/llms.txt)
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-6 text-xs">
          <span>© 2026 SIERA Labs. All rights reserved.</span>
          <span className="inline-flex items-center gap-2 text-[#dcdcdc] tabular-nums">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                liveCount > 0 ? "bg-[#31cf76]" : "bg-[#ff9412]",
              )}
            />
            Solana Mainnet USDC Billing · Devnet Memo Proofs · CoinGecko API ·{" "}
            {liveCount}/{totalCount} live
          </span>
        </div>
      </div>
    </footer>
  );
}

export function FaqAndFooter({
  liveCount,
  totalCount,
}: {
  liveCount: number;
  totalCount: number;
}) {
  return (
    <>
      <section className="mx-auto max-w-[1280px] border-t border-white/[0.06] px-4 py-20 sm:px-6 lg:px-10">
        <FaqWorkspaceView />
      </section>
      <SiteFooter liveCount={liveCount} totalCount={totalCount} />
    </>
  );
}
