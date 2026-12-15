"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
import { Card } from "./ui/card";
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

export const OPEN_POLICIES_EVENT = "steward:open-policies";

function dispatchOpenPolicies() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_POLICIES_EVENT));
  }
}

const NAV_ITEMS = [
  { href: "#console", label: "Console" },
  { href: "#policy-registry", label: "Policies" },
  { href: "#guardrails", label: "Guardrails" },
  { href: "#pricing", label: "Pricing" },
] as const;

export function LandingHeader({
  liveCount,
  totalCount,
  loading = false,
}: {
  liveCount: number;
  totalCount: number;
  loading?: boolean;
}) {
  const [stuck, setStuck] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [docsPinned, setDocsPinned] = useState(false);
  const [docsHover, setDocsHover] = useState(false);
  const docsOpen = docsPinned || docsHover;
  const megaRef = useRef<HTMLDivElement>(null);
  const docsTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!docsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (megaRef.current && !megaRef.current.contains(e.target as Node)) {
        setDocsPinned(false);
        setDocsHover(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const hadFocusInside =
          megaRef.current !== null &&
          document.activeElement !== null &&
          megaRef.current.contains(document.activeElement);
        setDocsPinned(false);
        setDocsHover(false);
        if (hadFocusInside) docsTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [docsOpen]);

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
                onClick={
                  item.href === "#policy-registry"
                    ? () => dispatchOpenPolicies()
                    : undefined
                }
                className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[#dcdcdc] transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                {item.label}
              </a>
            ))}

            <div
              ref={megaRef}
              className="relative"
              onMouseEnter={() => setDocsHover(true)}
              onMouseLeave={() => setDocsHover(false)}
            >
              <button
                ref={docsTriggerRef}
                type="button"
                aria-expanded={docsOpen}
                aria-haspopup="true"
                onClick={() => setDocsPinned((prev) => !prev)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                  docsOpen
                    ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
                    : "text-[#dcdcdc] hover:bg-white/[0.08] hover:text-white",
                )}
              >
                <span>Docs</span>
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 transition-transform duration-150",
                    docsOpen ? "rotate-180" : "",
                  )}
                />
              </button>

              {docsOpen ? (
                <div className="absolute left-1/2 top-full z-50 -translate-x-1/2 pt-2">
                  <div className="w-[460px] rounded-3xl border border-white/[0.14] bg-[#141414] p-4 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.11em] text-[#6a6a6a]">
                          Documentation
                        </div>
                        <Link
                          href="/docs"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-white">
                            Technical Handbook
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            Architecture, guardrails, exact mints &amp; billing
                          </div>
                        </Link>
                        <Link
                          href="/sdk-mcp"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-white">
                            SDK &amp; MCP Tutorial
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            @sieralabssteward/sdk &amp; 5 stdio MCP tools
                          </div>
                        </Link>
                        <Link
                          href="/pitch"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-white">
                            Pitch Deck
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            10-slide architecture, live proof &amp; tiers
                          </div>
                        </Link>
                      </div>

                      <div className="space-y-1">
                        <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.11em] text-[#6a6a6a]">
                          API Specs
                        </div>
                        <a
                          href="/api/docs"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-[#e8ccf8]">
                            Swagger UI (OpenAPI)
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            Interactive REST API Try-It-Out explorer
                          </div>
                        </a>
                        <a
                          href="/api/docs/json"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-white">
                            OpenAPI JSON
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            Machine-readable OpenAPI 3.0.3 JSON spec
                          </div>
                        </a>
                        <a
                          href="/openapi.yaml"
                          onClick={() => {
                            setDocsPinned(false);
                            setDocsHover(false);
                          }}
                          className="block rounded-2xl p-2.5 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="text-[13px] font-semibold text-white">
                            OpenAPI YAML &amp; llms.txt
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#979797]">
                            OpenAPI 3.1 contract for CLI &amp; agent tools
                          </div>
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </nav>

          <div className="flex items-center gap-2">
            <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#212121] px-3 py-1.5 text-xs text-[#dcdcdc] tabular-nums">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  loading
                    ? "bg-[#979797]"
                    : liveCount > 0
                      ? "bg-[#31cf76]"
                      : "bg-[#ff9412]",
                )}
              />
              {loading ? "Loading feeds…" : `${liveCount}/${totalCount} live`}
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
              <a href="#console">Console</a>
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
          className="left-0 top-0 h-full w-full max-w-none max-h-none translate-x-0 translate-y-0 rounded-none border-0 bg-[#141414] p-6 pb-28 overflow-y-auto md:hidden"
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
                  if (item.href === "#policy-registry") dispatchOpenPolicies();
                  setMobileOpen(false);
                }}
                className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
              >
                {item.label}
              </a>
            ))}
            <Link
              href="/docs"
              onClick={() => setMobileOpen(false)}
              className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
            >
              Technical Docs
            </Link>
            <Link
              href="/sdk-mcp"
              onClick={() => setMobileOpen(false)}
              className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
            >
              SDK &amp; MCP Tutorial
            </Link>
            <Link
              href="/pitch"
              onClick={() => setMobileOpen(false)}
              className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
            >
              Pitch Deck
            </Link>
            <a
              href="/api/docs"
              onClick={() => setMobileOpen(false)}
              className="rounded-2xl border border-white/[0.08] bg-[#212121] px-4 py-3.5 text-base font-medium text-white"
            >
              Swagger UI (OpenAPI)
            </a>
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
}: {
  policiesCount: number;
  liveCount: number;
  loading?: boolean;
}) {
  return (
    <section
      id="top"
      className="relative overflow-hidden pt-10 pb-10 sm:pt-14 sm:pb-12"
    >
      <div className="hero-grid pointer-events-none absolute inset-0" />
      <div className="hero-plasma pointer-events-none absolute -top-24 inset-x-0 h-[520px]" />

      <div className="relative z-10 mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-10 text-center">
        <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#141414]/85 px-2.5 py-1 text-xs text-[#dcdcdc] backdrop-blur-md">
          <Badge variant="light" className="px-2 py-0.5 text-[10px]">
            LIVE
          </Badge>
          <span>Exact-Mint Solana Price Feeds</span>
          <span className="hidden sm:inline text-[#6a6a6a]">·</span>
          <span className="font-mono text-[#d6adf2] tabular-nums">
            {loading
              ? "Syncing policy feeds…"
              : `${liveCount}/${policiesCount} feeds corroborated`}
          </span>
        </div>

        <h1 className="mx-auto mt-6 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-2 text-[clamp(2.5rem,6.6vw,5.25rem)] font-semibold leading-[0.98] tracking-[-0.045em] text-white">
          <span>Trustworthy</span>
          <BrandTile size={54} />
          <span>Feeds</span>
        </h1>

        <p className="mx-auto mt-5 max-w-2xl text-[15px] sm:text-[18px] leading-[1.55] text-[#dcdcdc]">
          Built for Solana DEXs, wallets, and trading agents: verify exact
          Base58 token mints across{" "}
          <span className="font-medium text-white">CoinGecko Pro</span> pools,
          block spoofing &amp; stale liquidity, and audit every decision with
          SHA-256 evidence bundles.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild>
            <a href="#console">
              Inspect live console <ArrowRight className="h-4 w-4" />
            </a>
          </Button>
          <Button size="lg" variant="glass" asChild>
            <a href="#pricing">API tiers &amp; dashboard</a>
          </Button>
        </div>

        <SponsorBadgesStrip className="mt-7" />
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

export function GuardrailsSection() {
  return (
    <section
      id="guardrails"
      className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6 lg:px-10 lg:py-28"
    >
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-5">
          <Badge variant="lavender">Deterministic Policy Engine</Badge>
          <h2 className="text-[clamp(2.25rem,4.5vw,3.75rem)] font-medium leading-[1.02] tracking-[-0.045em] text-white">
            Guardrails over guesswork.
          </h2>
          <p className="max-w-md text-[15px] leading-relaxed text-[#979797]">
            Built by SIERA Labs to keep downstream wallets, embeds, and
            autonomous agents immune to thin-pool spoofing and silent oracle
            staleness.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Button variant="default" asChild>
              <a href="#console">Open live inspector</a>
            </Button>
            <Button variant="outline" asChild>
              <a href={DASHBOARD_HREF}>
                <Terminal className="h-4 w-4" /> Developer Dashboard
              </a>
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-white/[0.08] text-xs text-[#979797]">
            <div>
              <div className="font-mono text-white">SQLite WAL</div>
              <div>Append-only triggers &amp; outbox</div>
            </div>
            <div>
              <div className="font-mono text-white">Replay verified</div>
              <div>Identical SHA-256 decision hash</div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 space-y-5">
          {GUARDRAIL_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.index}
                className={cn(
                  "relative overflow-hidden rounded-[28px] border border-[#141414]/20 p-7 sm:p-9 text-[#141414] min-h-[290px] flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5",
                  card.bg,
                )}
              >
                <div className="pastel-grid pointer-events-none absolute inset-0" />
                <div className="relative z-10 flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#141414]/75">
                    {card.index}
                  </span>
                  <span className="rounded-full bg-[#141414]/12 px-3 py-1 font-mono text-[11px] font-semibold tracking-wider text-[#141414]">
                    {card.chip}
                  </span>
                </div>
                <div className="relative z-10 mt-8 space-y-2.5">
                  <Icon className="h-8 w-8 stroke-[1.75] text-[#141414]" />
                  <h3 className="text-2xl sm:text-[28px] font-semibold leading-tight tracking-[-0.03em]">
                    {card.title}
                  </h3>
                  <p className="max-w-xl text-[15px] leading-relaxed text-[#141414]/80">
                    {card.body}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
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
      "SSE revision stream (~4m poll)",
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

export function PricingSection() {
  return (
    <section
      id="pricing"
      className="mx-auto max-w-[1280px] border-t border-white/[0.06] px-4 py-20 sm:px-6 lg:px-10 lg:py-28"
    >
      <div className="text-center max-w-3xl mx-auto">
        <span className="text-xs font-medium uppercase tracking-[0.12em] text-[#979797]">
          Open Console · Metered Production API
        </span>
        <div className="mt-4 text-[clamp(4rem,10vw,7.5rem)] font-bold leading-[0.9] tracking-[-0.06em] text-white">
          $0
        </div>
        <h2 className="mt-3 text-2xl sm:text-3xl font-medium tracking-[-0.03em] text-[#dcdcdc]">
          Free console verification. Metered scale when bots ship.
        </h2>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-[#979797]">
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-4 w-4 text-[#31cf76]" /> Passwordless Ed25519
            SIWS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-4 w-4 text-[#31cf76]" /> Direct Mainnet USDC
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-4 w-4 text-[#31cf76]" /> Replay-verified SQLite
          </span>
        </div>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PRICING_TIERS.map((tier) => (
          <Card
            key={tier.id}
            className={cn(
              "flex flex-col justify-between p-6",
              tier.highlight
                ? "border-[#d6adf2]/45 bg-[#24212a] shadow-[0_0_0_1px_rgba(214,173,242,0.2),inset_0_1px_0_rgba(255,255,255,0.1)]"
                : "bg-[#212121]",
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
              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="text-3xl font-semibold tracking-tight text-white tabular-nums">
                  {tier.price}
                </span>
                <span className="text-xs text-[#979797]">/{tier.cadence}</span>
              </div>
              <div className="mt-2 font-mono text-xs text-[#d6adf2]">
                {tier.rate}
              </div>
              <ul className="mt-5 space-y-2.5 text-xs text-[#dcdcdc]">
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
              className="mt-6 w-full"
              asChild
            >
              <a href={`${DASHBOARD_HREF}?plan=${tier.id}`}>{tier.cta}</a>
            </Button>
          </Card>
        ))}
      </div>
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

export function FaqAndFooter({
  liveCount,
  totalCount,
  loading = false,
}: {
  liveCount: number;
  totalCount: number;
  loading?: boolean;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <>
      <section
        id="faq"
        className="mx-auto max-w-[1280px] border-t border-white/[0.06] px-4 py-20 sm:px-6 lg:px-10"
      >
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5 lg:sticky lg:top-24 h-fit space-y-3">
            <h2 className="text-[clamp(2rem,4vw,3.25rem)] font-medium tracking-[-0.045em] text-white">
              Questions
            </h2>
            <p className="text-[15px] leading-relaxed text-[#979797]">
              How fail-closed policies, CoinGecko ingestion limits, Memo
              receipts, and metered USDC keys work together.
            </p>
          </div>
          <div className="lg:col-span-7 divide-y divide-white/[0.08] border-y border-white/[0.08]">
            {FAQS.map((item, index) => {
              const isOpen = openIndex === index;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenIndex(isOpen ? null : index)}
                    className="flex w-full items-center justify-between gap-4 py-5 text-left text-base font-medium text-white hover:text-[#d6adf2] transition-colors cursor-pointer"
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
                    <p className="pb-5 text-sm leading-relaxed text-[#979797]">
                      {item.a}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="relative overflow-hidden border-t border-white/[0.06] bg-[#141414]">
        <div className="honeycomb-glow pointer-events-none absolute inset-0" />
        <div className="relative z-10 mx-auto max-w-[1280px] px-4 py-20 text-center sm:px-6 lg:px-10">
          <h2 className="text-3xl sm:text-5xl font-semibold tracking-[-0.04em] text-white">
            Deploy honest price feeds.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm sm:text-base text-[#dcdcdc]">
            Run Reference Steward against exact Solana mints with replayable
            CoinGecko evidence and SHA-256 audit bundles.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button size="lg" asChild>
              <a href="#console">Inspect console</a>
            </Button>
            <Button size="lg" variant="glass" asChild>
              <a href={DASHBOARD_HREF}>Open API Console</a>
            </Button>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/[0.08] bg-[#1a1a1a] pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] text-sm text-[#979797] md:pb-0">
        <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:px-10">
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
                  <li>
                    <a href="#console" className="hover:text-white">
                      Operator Console
                    </a>
                  </li>
                  <li>
                    <a
                      href="#policy-registry"
                      onClick={() => dispatchOpenPolicies()}
                      className="hover:text-white"
                    >
                      Signed Policies
                    </a>
                  </li>
                  <li>
                    <a href={DASHBOARD_HREF} className="hover:text-white">
                      Developer Dashboard
                    </a>
                  </li>
                  <li>
                    <Link href="/docs" className="hover:text-white">
                      Technical Docs
                    </Link>
                  </li>
                  <li>
                    <Link href="/sdk-mcp" className="hover:text-white">
                      SDK + MCP Tutorial
                    </Link>
                  </li>
                  <li>
                    <Link href="/pitch" className="hover:text-white">
                      Pitch Deck
                    </Link>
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
                  <li>
                    <a href="#guardrails" className="hover:text-white">
                      Exact Mint Identity
                    </a>
                  </li>
                  <li>
                    <a href="#guardrails" className="hover:text-white">
                      N-Pool Corroboration
                    </a>
                  </li>
                  <li>
                    <a href="#guardrails" className="hover:text-white">
                      Hysteresis Switching
                    </a>
                  </li>
                  <li>
                    <a href="#pricing" className="hover:text-white">
                      API Tiers
                    </a>
                  </li>
                </ul>
              </div>
              <div className="space-y-3">
                <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#6a6a6a]">
                  Ecosystem &amp; API
                </div>
                <ul className="space-y-2 text-xs">
                  <li>
                    <a href="/api/docs" className="hover:text-white">
                      Swagger UI (/api/docs)
                    </a>
                  </li>
                  <li>
                    <a
                      href="/api/docs/json"
                      target="_blank"
                      rel="noreferrer noopener"
                      className="hover:text-white"
                    >
                      OpenAPI JSON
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
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-6 text-xs">
            <span>© 2026 SIERA Labs. All rights reserved.</span>
            <span className="inline-flex items-center gap-2 text-[#dcdcdc] tabular-nums">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  loading
                    ? "bg-[#979797]"
                    : liveCount > 0
                      ? "bg-[#31cf76]"
                      : "bg-[#ff9412]",
                )}
              />
              Solana Mainnet USDC Billing · Devnet Memo Proofs · CoinGecko API ·{" "}
              {loading ? "Checking feeds…" : `${liveCount}/${totalCount} live`}
            </span>
          </div>
        </div>
      </footer>
    </>
  );
}
