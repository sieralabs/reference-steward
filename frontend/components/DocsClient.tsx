"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  FileCode2,
  GitBranch,
  KeyRound,
  Lock,
  Search,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { cn } from "../lib/utils";
import { MobileBottomNav } from "./MobileBottomNav";
import { SubpageFooter } from "./SubpageFooter";
import { SubpageHeader } from "./SubpageHeader";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

interface NavItem {
  id: string;
  label: string;
  keywords: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const DOCS_NAV_GROUPS: NavGroup[] = [
  {
    title: "Getting Started",
    items: [
      {
        id: "overview",
        label: "Overview",
        keywords: "reference steward solana feed mint fail-closed coingecko",
      },
      {
        id: "quickstart",
        label: "Quick Start (60s)",
        keywords: "curl health policies feed receipt lineage quickstart",
      },
      {
        id: "architecture",
        label: "Pipeline & Data Flow",
        keywords: "coingecko sqlite outbox ed25519 memo sse stream",
      },
    ],
  },
  {
    title: "Guardrails & Security",
    items: [
      {
        id: "guardrails",
        label: "Exact Mint & Corroboration",
        keywords:
          "basemint quotemint hysteresis pool corroboration fail closed",
      },
      {
        id: "receipts",
        label: "Signatures & Memo Proofs",
        keywords: "ed25519 sha256 evidence bundle devnet memo receipt lineage",
      },
      {
        id: "policies",
        label: "Live Policies & Simulator",
        keywords: "punch-sol fartcoin-sol wif-sol wsol-usdc simulate dry-run",
      },
    ],
  },
  {
    title: "API, SDK & MCP",
    items: [
      {
        id: "rest-api",
        label: "REST API & Swagger / OpenAPI",
        keywords: "openapi swagger json yaml endpoints rest health stream",
      },
      {
        id: "sdk",
        label: "TypeScript SDK",
        keywords: "@sieralabssteward/sdk client methods install",
      },
      {
        id: "mcp",
        label: "MCP Server",
        keywords: "@sieralabssteward/mcp stdio tools ai agent",
      },
    ],
  },
  {
    title: "Billing & Operations",
    items: [
      {
        id: "billing",
        label: "API Tiers & USDC Billing",
        keywords: "explorer pro trial institutional siws usdc api keys",
      },
      {
        id: "deployment",
        label: "Self-Hosting & Security",
        keywords: "systemd sqlite admin token seed_demo production",
      },
    ],
  },
];

const ALL_SECTION_IDS = DOCS_NAV_GROUPS.flatMap((g) =>
  g.items.map((item) => item.id),
);

function DocsCodeBlock({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141414]">
      <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2 text-[11px] uppercase tracking-[0.08em] text-[#979797]">
        <span className="truncate font-mono">{title}</span>
        <button
          type="button"
          onClick={() => void onCopy()}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#212121] px-2.5 py-1 text-[10px] font-medium text-[#dcdcdc] hover:border-[#d6adf2]/50 hover:text-white cursor-pointer"
        >
          {copied ? (
            <Check className="h-3 w-3 text-[#31cf76]" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[12.5px] leading-relaxed text-[#e5e5e5]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function EndpointChip({ method, path }: { method: string; path: string }) {
  const methodColor =
    method === "POST"
      ? "border-[#e3b866]/35 bg-[#e3b866]/10 text-[#f1cc85]"
      : method === "DELETE"
        ? "border-[#fd2f3b]/35 bg-[#fd2f3b]/10 text-[#ff9399]"
        : "border-[#31cf76]/35 bg-[#31cf76]/10 text-[#86efac]";

  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-xs">
      <span
        className={cn(
          "rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide",
          methodColor,
        )}
      >
        {method}
      </span>
      <code className="rounded-md border border-white/[0.08] bg-[#141414] px-2 py-0.5 text-[#f0e6fa]">
        {path}
      </code>
    </span>
  );
}

function InlineCode({
  children,
  breakAll = false,
}: {
  children: React.ReactNode;
  breakAll?: boolean;
}) {
  return (
    <code
      className={cn(
        "inline-block max-w-full rounded-md border border-white/[0.08] bg-[#141414] px-1.5 py-0.5 font-mono text-[12.5px] text-[#e8ccf8]",
        breakAll ? "break-all" : "whitespace-nowrap",
      )}
    >
      {children}
    </code>
  );
}

function DocsTocPanel({
  query,
  onQueryChange,
  filteredGroups,
  activeId,
  onSelect,
  navLabel,
  inputLabel,
  listClassName,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  filteredGroups: NavGroup[];
  activeId: string;
  onSelect: (id: string) => void;
  navLabel: string;
  inputLabel: string;
  listClassName?: string;
}) {
  return (
    <>
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6a6a6a]" />
        <input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Filter sections…"
          aria-label={inputLabel}
          className="w-full rounded-xl border border-white/[0.08] bg-[#1f1f1f] py-2 pr-3 pl-8 text-xs text-white placeholder:text-[#6a6a6a] focus:border-[#d6adf2]/50 focus:outline-none"
        />
      </label>

      <nav
        aria-label={navLabel}
        className={cn("mt-4 space-y-5", listClassName)}
      >
        {filteredGroups.map((group) => (
          <div key={group.title}>
            <div className="px-2 text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[#6a6a6a]">
              {group.title}
            </div>
            <ul className="mt-1.5 space-y-1">
              {group.items.map((item) => {
                const active = activeId === item.id;
                return (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      onClick={() => onSelect(item.id)}
                      className={cn(
                        "block rounded-xl px-2.5 py-1.5 text-[13px] transition-colors",
                        active
                          ? "bg-[#2a2a2a] font-medium text-[#e8ccf8] shadow-[inset_2px_0_0_#d6adf2]"
                          : "text-[#b8b8b8] hover:bg-white/[0.04] hover:text-white",
                      )}
                    >
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {filteredGroups.length === 0 ? (
          <p className="px-2 text-xs text-[#6a6a6a]">
            No matching section. Clear the filter to browse all guides.
          </p>
        ) : null}
      </nav>
    </>
  );
}

const CURL_QUICKSTART = `BASE="https://steward.sieralabs.com"

# 1. Runtime health, provider status, and store counts
curl -fsS "$BASE/health"

# 2. List all Ed25519-signed feed governance policies
curl -fsS "$BASE/policies"

# 3. Fetch latest verified (or held unavailable) feed revision
curl -fsS "$BASE/feed/wsol-usdc"

# 4. Inspect cryptographic receipt & Solana Devnet Memo proof
curl -fsS "$BASE/receipt/latest?policyId=wsol-usdc"

# 5. Full audit lineage (observations -> decision -> revision -> memo)
curl -fsS "$BASE/lineage/wsol-usdc"`;

const SIMULATE_CURL = `curl -fsS -X POST "https://steward.sieralabs.com/policies/wsol-usdc/simulate" \\
  -H "content-type: application/json" \\
  -d '{
    "observation": {
      "id": "sim-probe-01",
      "network": "solana",
      "baseMint": "So11111111111111111111111111111111111111112",
      "quoteMint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "poolAddress": "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
      "dex": "orca",
      "priceUsd": 182.45,
      "completeCandles": 2
    }
  }'`;

const SDK_SNIPPET = `import { ReferenceStewardClient } from "@sieralabssteward/sdk";

const client = new ReferenceStewardClient({
  baseUrl: "https://steward.sieralabs.com",
  // apiKey: "stwd_live_...", // optional for Explorer/Pro/Institutional quota
});

const health = await client.health();
const policies = await client.listFeeds();
const revision = await client.getFeed("wsol-usdc");
const receipt = await client.latestReceipt("wsol-usdc");

console.log({
  status: health.status,
  policies: policies.length,
  priceUsd: revision.priceUsd,
  memoStatus: receipt.memoStatus,
});`;

const MCP_SNIPPET = `{
  "mcpServers": {
    "reference-steward": {
      "command": "npx",
      "args": ["-y", "@sieralabssteward/mcp"],
      "env": {
        "REFERENCE_STEWARD_BASE_URL": "https://steward.sieralabs.com"
      }
    }
  }
}`;

export function DocsClient() {
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string>("overview");
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [liveHealth, setLiveHealth] = useState<{
    policies: number;
    revisions: number;
    receipts: number;
    status: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/health", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.counts) return;
        setLiveHealth({
          policies: Number(data.counts.policies ?? 0),
          revisions: Number(data.counts.revisions ?? 0),
          receipts: Number(data.counts.receipts ?? 0),
          status: String(data.status ?? "ok"),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onScroll = () => {
      const probeY = window.scrollY + 140;
      let current = ALL_SECTION_IDS[0];
      for (const id of ALL_SECTION_IDS) {
        const el = document.getElementById(id);
        if (!el) continue;
        const top = el.getBoundingClientRect().top + window.scrollY;
        if (probeY >= top) current = id;
      }
      setActiveId(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DOCS_NAV_GROUPS;
    return DOCS_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.keywords.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q),
      ),
    })).filter((group) => group.items.length > 0);
  }, [query]);

  return (
    <div className="min-h-screen bg-[#1a1a1a] text-white">
      <SubpageHeader
        badge="Documentation"
        actions={
          <Button size="sm" asChild>
            <a href="/api/docs">Swagger UI ↗</a>
          </Button>
        }
      />

      <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-14 sm:px-6 lg:px-10 lg:pt-8 lg:pb-16">
        {/* Compact mobile table-of-contents bar */}
        <div className="mb-5 lg:hidden">
          <button
            type="button"
            aria-expanded={mobileTocOpen}
            onClick={() => setMobileTocOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#141414] px-4 py-3 text-left text-xs font-medium text-[#dcdcdc]"
          >
            <span className="inline-flex items-center gap-2">
              <BookOpen className="h-3.5 w-3.5 text-[#d6adf2]" />
              <span>Browse &amp; filter sections</span>
            </span>
            <ChevronDown
              className={cn(
                "h-4 w-4 text-[#979797] transition-transform duration-150",
                mobileTocOpen ? "rotate-180" : "",
              )}
            />
          </button>

          {mobileTocOpen ? (
            <div className="mt-2 rounded-2xl border border-white/[0.08] bg-[#141414] p-4">
              <DocsTocPanel
                query={query}
                onQueryChange={setQuery}
                filteredGroups={filteredGroups}
                activeId={activeId}
                onSelect={(id) => {
                  setActiveId(id);
                  setMobileTocOpen(false);
                }}
                navLabel="Mobile documentation sections"
                inputLabel="Filter mobile documentation sections"
              />
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* Sticky GitBook Left Sidebar (Desktop) */}
          <aside className="hidden lg:block lg:sticky lg:top-24 lg:self-start">
            <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-4">
              <DocsTocPanel
                query={query}
                onQueryChange={setQuery}
                filteredGroups={filteredGroups}
                activeId={activeId}
                onSelect={setActiveId}
                navLabel="Documentation sections"
                inputLabel="Filter documentation sections"
                listClassName="max-h-[65vh] overflow-y-auto pr-1"
              />

              <div className="mt-5 border-t border-white/[0.07] pt-4 space-y-2 text-xs">
                <a
                  href="/api/docs"
                  className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#1c1c1c] px-3 py-2 text-[#dcdcdc] hover:border-[#d6adf2]/40 hover:text-white"
                >
                  <span>Swagger UI</span>
                  <span className="font-mono text-[11px] text-[#d6adf2]">
                    /api/docs ↗
                  </span>
                </a>
                <a
                  href="/api/docs/json"
                  className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#1c1c1c] px-3 py-2 text-[#dcdcdc] hover:border-[#d6adf2]/40 hover:text-white"
                >
                  <span>OpenAPI JSON</span>
                  <span className="font-mono text-[11px] text-[#979797]">
                    /api/docs/json
                  </span>
                </a>
                <a
                  href="/openapi.yaml"
                  className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#1c1c1c] px-3 py-2 text-[#dcdcdc] hover:border-[#d6adf2]/40 hover:text-white"
                >
                  <span>OpenAPI YAML</span>
                  <span className="font-mono text-[11px] text-[#979797]">
                    /openapi.yaml
                  </span>
                </a>
              </div>
            </div>
          </aside>

          {/* Main Documentation Body */}
          <article className="min-w-0 space-y-12">
            {/* Hero Banner */}
            <header className="rounded-3xl border border-white/[0.08] bg-[#141414] p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="lavender">Technical Handbook</Badge>
                <Badge variant="live">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#31cf76]" />
                  {liveHealth
                    ? `${liveHealth.status.toUpperCase()} · ${liveHealth.policies} policies`
                    : "OpenAPI 3.1 + 3.0.3"}
                </Badge>
              </div>
              <h1 className="mt-4 text-[clamp(2rem,4.5vw,3.4rem)] font-medium leading-[1.04] tracking-[-0.04em] text-white">
                Reference Steward Documentation
              </h1>
              <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#a8a8a8]">
                Autonomous exact-mint market-data steward for Solana markets.
                Learn how policy admission, N-pool corroboration, hysteresis,
                Ed25519 signing, Devnet Memo proofs, TypeScript SDK, and MCP
                tooling work together fail-closed.
              </p>

              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <a
                  href="/api/docs"
                  className="flex flex-col justify-between rounded-2xl border border-[#d6adf2]/30 bg-[#d6adf2]/[0.08] p-4 transition-colors hover:border-[#d6adf2]/60"
                >
                  <FileCode2 className="h-5 w-5 text-[#d6adf2]" />
                  <div className="mt-3">
                    <div className="text-sm font-semibold text-white">
                      Swagger UI
                    </div>
                    <div className="mt-0.5 text-xs text-[#cbb3de]">
                      Interactive Try-It-Out
                    </div>
                  </div>
                </a>
                <Link
                  href="/sdk-mcp"
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#212121] p-4 transition-colors hover:border-white/20"
                >
                  <Terminal className="h-5 w-5 text-[#31cf76]" />
                  <div className="mt-3">
                    <div className="text-sm font-semibold text-white">
                      SDK &amp; MCP Guide
                    </div>
                    <div className="mt-0.5 text-xs text-[#979797]">
                      @sieralabssteward packages
                    </div>
                  </div>
                </Link>
                <a
                  href="/openapi.yaml"
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#212121] p-4 transition-colors hover:border-white/20"
                >
                  <Server className="h-5 w-5 text-[#74b9ff]" />
                  <div className="mt-3">
                    <div className="text-sm font-semibold text-white">
                      OpenAPI 3.1 YAML
                    </div>
                    <div className="mt-0.5 text-xs text-[#979797]">
                      Machine-readable contract
                    </div>
                  </div>
                </a>
                <Link
                  href="/dashboard"
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#212121] p-4 transition-colors hover:border-white/20"
                >
                  <KeyRound className="h-5 w-5 text-[#e3b866]" />
                  <div className="mt-3">
                    <div className="text-sm font-semibold text-white">
                      API Keys Console
                    </div>
                    <div className="mt-0.5 text-xs text-[#979797]">
                      SIWS + USDC billing tiers
                    </div>
                  </div>
                </Link>
              </div>
            </header>

            {/* Section: Overview */}
            <section id="overview" className="scroll-mt-24 space-y-4">
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <BookOpen className="h-3.5 w-3.5" />
                Getting Started · Overview
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Why Reference Steward fails closed
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Long-tail Solana pairs suffer from lookalike ticker mints, thin
                single-pool liquidity spikes, and silent staleness in upstream
                caches. Reference Steward separates{" "}
                <strong className="text-white">data ingestion</strong> from{" "}
                <strong className="text-white">feed authority</strong>:
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
                  <div className="text-xs font-semibold text-[#e8ccf8]">
                    Exact Base58 Mints
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#979797]">
                    Every policy binds exact <InlineCode>baseMint</InlineCode>,{" "}
                    <InlineCode>quoteMint</InlineCode>, and{" "}
                    <InlineCode>approvedPoolAddresses</InlineCode>. Ticker names
                    are display-only.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
                  <div className="text-xs font-semibold text-[#61c985]">
                    Monotonic Revisions
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#979797]">
                    When evidence fails guardrails or staleness caps, Steward
                    publishes a higher revision with{" "}
                    <InlineCode>status: &quot;unavailable&quot;</InlineCode> and
                    clears <InlineCode>priceUsd</InlineCode>.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
                  <div className="text-xs font-semibold text-[#74b9ff]">
                    Verifiable Provenance
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#979797]">
                    Policies and revisions carry Ed25519 signatures, and every
                    decision hashes canonically via SHA-256 onto Solana Devnet
                    SPL Memo.
                  </p>
                </div>
              </div>
            </section>

            {/* Section: Quick Start */}
            <section
              id="quickstart"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Terminal className="h-3.5 w-3.5" />
                Getting Started · 60-Second Check
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Verify live telemetry from the command line
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Public read endpoints work immediately against{" "}
                <InlineCode>https://steward.sieralabs.com</InlineCode> without
                authentication. Optional metered API keys (
                <InlineCode>stwd_live_...</InlineCode>) raise rate caps on
                automated polling workloads.
              </p>
              <DocsCodeBlock
                title="bash · quickstart curl"
                code={CURL_QUICKSTART}
              />
            </section>

            {/* Section: Architecture & Data Flow */}
            <section
              id="architecture"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Activity className="h-3.5 w-3.5" />
                Architecture · Pipeline &amp; Storage
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Single-process deterministic architecture
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                In production, Reference Steward runs one Node.js runtime
                combining the SQLite ledger, scheduled CoinGecko Pro Onchain
                ingestion (default 5-minute metadata &amp; evidence cycles
                tracked by <InlineCode>rateBudget</InlineCode>), synchronous
                policy evaluation, an asynchronous Devnet Memo outbox draining
                every 15 seconds, and the Next.js console.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                {[
                  {
                    step: "01",
                    title: "CoinGecko Ingestion",
                    desc: "Polls approved Base58 pools, OHLCV candles, and recent trades under a persistent SQLite rate ledger.",
                  },
                  {
                    step: "02",
                    title: "Guardrail Engine",
                    desc: "Validates mint pairs, freshness, N-pool quorum, and hysteresis before issuing publish/hold/switch/rollback/restore.",
                  },
                  {
                    step: "03",
                    title: "Durable Outbox & Ed25519",
                    desc: "Signs revisions and commits observations, decision, revision, and canonical SHA-256 bundle in one SQLite transaction.",
                  },
                  {
                    step: "04",
                    title: "Memo Proof & SSE",
                    desc: "Broadcasts monotonic revisions on /stream and anchors the SHA-256 evidenceHash to Solana Devnet SPL Memo.",
                  },
                ].map((stage) => (
                  <div
                    key={stage.step}
                    className="rounded-2xl border border-white/[0.08] bg-[#141414] p-4"
                  >
                    <span className="font-mono text-xs text-[#d6adf2]">
                      {stage.step}
                    </span>
                    <h3 className="mt-1.5 text-sm font-semibold text-white">
                      {stage.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#979797]">
                      {stage.desc}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* Section: Guardrails */}
            <section
              id="guardrails"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Guardrails &amp; Policy Spec
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Exact mint admission, corroboration &amp; hysteresis
              </h2>
              <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#141414]">
                <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-[0.08em] text-[#979797]">
                      <th className="px-4 py-3">Policy Field</th>
                      <th className="px-4 py-3">Live Default</th>
                      <th className="px-4 py-3">Enforcement Behavior</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-[#dcdcdc]">
                    <tr>
                      <td className="px-4 py-3">
                        <InlineCode>baseMint / quoteMint</InlineCode>
                      </td>
                      <td className="px-4 py-3 font-mono">Canonical Base58</td>
                      <td className="px-4 py-3 text-[#a8a8a8]">
                        Any mismatched mint observation is rejected immediately;
                        never matches by ticker symbol.
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">
                        <InlineCode>corroborationThreshold</InlineCode>
                      </td>
                      <td className="px-4 py-3 font-mono">2 pools</td>
                      <td className="px-4 py-3 text-[#a8a8a8]">
                        Requires independent approved DEX pools to agree within
                        tolerance before publishing a new live revision.
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">
                        <InlineCode>hysteresisWindow</InlineCode>
                      </td>
                      <td className="px-4 py-3 font-mono">2 cycles</td>
                      <td className="px-4 py-3 text-[#a8a8a8]">
                        Prevents active-pool flapping across noisy ticks; a
                        fallback pool must qualify consecutively before{" "}
                        <InlineCode>switch</InlineCode>.
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">
                        <InlineCode>maxObservationAgeMs</InlineCode>
                      </td>
                      <td className="px-4 py-3 font-mono">3,600,000 ms</td>
                      <td className="px-4 py-3 text-[#a8a8a8]">
                        Observations older than 60 minutes are treated as stale
                        and trigger <InlineCode>hold</InlineCode> or{" "}
                        <InlineCode>rollback</InlineCode>.
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">
                        <InlineCode>holdAfterFailures</InlineCode>
                      </td>
                      <td className="px-4 py-3 font-mono">2 failures</td>
                      <td className="px-4 py-3 text-[#a8a8a8]">
                        Consecutive stalls transition the feed to{" "}
                        <InlineCode>status: &quot;unavailable&quot;</InlineCode>{" "}
                        and clear <InlineCode>activePoolAddress</InlineCode>.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section: Receipts */}
            <section
              id="receipts"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Lock className="h-3.5 w-3.5" />
                Provenance · Signing &amp; Memo Receipts
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Cryptographic receipts &amp; lineage inspection
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Every policy update and feed revision uses canonical
                serialization signed with Ed25519. Updating a policy via{" "}
                <InlineCode>POST /policies</InlineCode> requires version{" "}
                <InlineCode>current + 1</InlineCode> signed by the same{" "}
                <InlineCode>signerPublicKey</InlineCode>, and immediately
                records a fail-closed <InlineCode>hold</InlineCode> invalidation
                until fresh observations satisfy the new rules.
              </p>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Audit bundles are hashed with SHA-256 into{" "}
                <InlineCode>evidenceHash</InlineCode> and submitted to Solana
                Devnet via SPL Memo. Receipts start in{" "}
                <InlineCode>memoStatus: &quot;pending&quot;</InlineCode> and
                transition to{" "}
                <InlineCode>memoStatus: &quot;verified&quot;</InlineCode> once a
                Devnet transaction signature confirms.
              </p>
            </section>

            {/* Section: Live Policies & Simulator */}
            <section
              id="policies"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <GitBranch className="h-3.5 w-3.5" />
                Live Feeds · Simulator Dry-Run
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Active production policies &amp; non-mutating simulator
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  {
                    id: "punch-sol",
                    pair: "PUNCH / SOL",
                    pools: "PumpSwap + Meteora",
                  },
                  {
                    id: "fartcoin-sol",
                    pair: "FARTCOIN / SOL",
                    pools: "Raydium + Orca",
                  },
                  {
                    id: "wif-sol",
                    pair: "WIF / SOL",
                    pools: "Raydium + Orca",
                  },
                  {
                    id: "wsol-usdc",
                    pair: "wSOL / USDC",
                    pools: "Orca + Raydium CLMM",
                  },
                ].map((feed) => (
                  <div
                    key={feed.id}
                    className="rounded-2xl border border-white/[0.08] bg-[#141414] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {feed.pair}
                      </span>
                      <InlineCode>{feed.id}</InlineCode>
                    </div>
                    <p className="mt-1.5 text-xs text-[#979797]">
                      {feed.pools} · 2-pool corroboration · hysteresis 2
                    </p>
                  </div>
                ))}
              </div>
              <DocsCodeBlock
                title="bash · simulator dry-run (POST /policies/{id}/simulate)"
                code={SIMULATE_CURL}
              />
            </section>

            {/* Section: REST API & Swagger */}
            <section
              id="rest-api"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Server className="h-3.5 w-3.5" />
                API, SDK &amp; MCP · REST Surface
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-semibold tracking-tight text-white">
                  Complete REST API &amp; OpenAPI endpoints
                </h2>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" asChild>
                    <a href="/api/docs">Open Swagger UI ↗</a>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href="/api/docs/json">OpenAPI JSON</a>
                  </Button>
                </div>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#141414]">
                <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-[0.08em] text-[#979797]">
                      <th className="px-4 py-3">Endpoint</th>
                      <th className="px-4 py-3">Auth / Scope</th>
                      <th className="px-4 py-3">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-[#dcdcdc]">
                    {[
                      [
                        "GET",
                        "/health",
                        "Public",
                        "Runtime status, database check, provider rate budget, and counts",
                      ],
                      [
                        "GET",
                        "/policies",
                        "Public / Key",
                        "List all admitted Ed25519-signed policies",
                      ],
                      [
                        "POST",
                        "/policies",
                        "Ed25519 Signed",
                        "Register v1 policy or append signed version current + 1",
                      ],
                      [
                        "GET",
                        "/policies/{id}",
                        "Public / Key",
                        "Active policy metadata and approved pool list",
                      ],
                      [
                        "GET",
                        "/policies/{id}/versions",
                        "Public / Key",
                        "All retained signed versions for a policy",
                      ],
                      [
                        "POST",
                        "/policies/{id}/simulate",
                        "Public / Key",
                        "Non-mutating guardrail dry-run against synthetic observations",
                      ],
                      [
                        "GET",
                        "/feed/{id}",
                        "Public / Key",
                        "Latest signed FeedRevision (live or fail-closed unavailable)",
                      ],
                      [
                        "GET",
                        "/feed/{id}/history",
                        "Public / Key",
                        "Ordered decision history (add ?format=full for revisions)",
                      ],
                      [
                        "GET",
                        "/feed/{id}/revisions",
                        "Public / Key",
                        "All retained signed revisions for a policy",
                      ],
                      [
                        "GET",
                        "/feed/{id}/events",
                        "Public SSE",
                        "Single-policy Server-Sent Events stream",
                      ],
                      [
                        "GET",
                        "/stream",
                        "Public SSE",
                        "Global Server-Sent Events stream across all policies",
                      ],
                      [
                        "GET",
                        "/receipt/latest",
                        "Public / Key",
                        "Latest receipt (optional ?policyId=) + Solana Devnet Memo status",
                      ],
                      [
                        "GET",
                        "/receipt/{id}",
                        "Public / Key",
                        "Receipt by receipt ID or decision ID",
                      ],
                      [
                        "GET",
                        "/lineage/{id}",
                        "Public / Key",
                        "Full observation -> decision -> revision -> Memo audit payload",
                      ],
                      [
                        "POST",
                        "/admin/cycle",
                        "Admin Bearer",
                        "Execute an operator-authenticated evaluation cycle",
                      ],
                      [
                        "GET",
                        "/api/billing/plans",
                        "Public",
                        "List Explorer / Pro Trial / Pro / Institutional plans and treasury",
                      ],
                      [
                        "POST",
                        "/api/dashboard/challenge",
                        "Public SIWS",
                        "Issue Ed25519 Sign-In With Solana nonce",
                      ],
                      [
                        "POST",
                        "/api/dashboard/verify",
                        "Wallet Sig",
                        "Verify SIWS signature and start dashboard session",
                      ],
                      [
                        "GET",
                        "/api/dashboard/me",
                        "Session Bearer",
                        "Account tier, quota usage, API keys, and USDC orders",
                      ],
                      [
                        "POST",
                        "/api/dashboard/keys",
                        "Session Bearer",
                        "Mint a new stwd_live_ metered API key",
                      ],
                      [
                        "POST",
                        "/api/billing/checkout",
                        "Session Bearer",
                        "Create a Mainnet SPL USDC upgrade intent",
                      ],
                      [
                        "POST",
                        "/api/billing/confirm",
                        "Session Bearer",
                        "Verify on-chain USDC transfer and upgrade plan",
                      ],
                      [
                        "GET",
                        "/api/docs",
                        "Public HTML",
                        "Interactive Swagger UI documentation",
                      ],
                      [
                        "GET",
                        "/api/docs/json",
                        "Public JSON",
                        "OpenAPI 3.0.3 JSON specification",
                      ],
                      [
                        "GET",
                        "/openapi.yaml",
                        "Public YAML",
                        "OpenAPI 3.1.0 YAML specification",
                      ],
                      [
                        "GET",
                        "/llms.txt",
                        "Public Text",
                        "LLM-readable architecture and endpoint reference",
                      ],
                    ].map(([method, path, scope, desc]) => (
                      <tr key={`${method}-${path}`}>
                        <td className="px-4 py-2.5">
                          <EndpointChip method={method} path={path} />
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] text-[#979797]">
                          {scope}
                        </td>
                        <td className="px-4 py-2.5 text-[#b8b8b8]">{desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section: SDK */}
            <section
              id="sdk"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Terminal className="h-3.5 w-3.5" />
                API, SDK &amp; MCP · TypeScript SDK
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-semibold tracking-tight text-white">
                  @sieralabssteward/sdk
                </h2>
                <Link
                  href="/sdk-mcp"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#d6adf2] hover:underline"
                >
                  Open interactive SDK + MCP tutorial{" "}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Zero-runtime-dependency TypeScript client for Node.js 22+.
                Install with{" "}
                <InlineCode>npm install @sieralabssteward/sdk</InlineCode>.
                Includes built-in monotonic revision caching so downstream
                callers cannot regress to older prices after an{" "}
                <InlineCode>unavailable</InlineCode> state transition.
              </p>
              <DocsCodeBlock
                title="typescript · ReferenceStewardClient"
                code={SDK_SNIPPET}
              />
            </section>

            {/* Section: MCP Server */}
            <section
              id="mcp"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Terminal className="h-3.5 w-3.5" />
                API, SDK &amp; MCP · MCP Stdio Server
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                @sieralabssteward/mcp
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Expose verified policy, feed revision, Devnet Memo receipt, and
                simulator tools to Claude Desktop, Cursor, Antigravity, or any
                MCP-compatible agent runtime over stdio using{" "}
                <InlineCode>npx -y @sieralabssteward/mcp</InlineCode>:
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {[
                  ["reference_steward_health", "GET /health"],
                  ["reference_steward_list_feeds", "GET /policies"],
                  ["reference_steward_get_feed", "GET /feed/{id}"],
                  ["reference_steward_latest_receipt", "GET /receipt/latest"],
                  [
                    "reference_steward_simulate",
                    "POST /policies/{id}/simulate",
                  ],
                ].map(([tool, endpoint]) => (
                  <div
                    key={tool}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#141414] px-3.5 py-2.5 text-xs"
                  >
                    <InlineCode>{tool}</InlineCode>
                    <span className="font-mono text-[11px] text-[#979797]">
                      {endpoint}
                    </span>
                  </div>
                ))}
              </div>
              <DocsCodeBlock
                title="json · mcpServers configuration"
                code={MCP_SNIPPET}
              />
            </section>

            {/* Section: Billing */}
            <section
              id="billing"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <KeyRound className="h-3.5 w-3.5" />
                Billing &amp; Operations · Quotas &amp; SIWS
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                API tiers, Ed25519 SIWS &amp; Mainnet SPL USDC
              </h2>
              <p className="text-sm leading-relaxed text-[#bdbdbd]">
                Connect Solflare or Phantom on{" "}
                <Link
                  href="/dashboard"
                  className="text-[#d6adf2] hover:underline"
                >
                  /dashboard
                </Link>{" "}
                via passwordless Ed25519 Sign-In With Solana to mint{" "}
                <InlineCode>stwd_live_...</InlineCode> API keys, claim your
                14-day Pro Trial, or settle Mainnet SPL USDC upgrades (mint{" "}
                <InlineCode breakAll>
                  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
                </InlineCode>
                ).
              </p>
              <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#141414]">
                <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-[0.08em] text-[#979797]">
                      <th className="px-4 py-3">Tier</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Burst Limit</th>
                      <th className="px-4 py-3">Monthly Quota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-[#dcdcdc]">
                    <tr>
                      <td className="px-4 py-3 font-medium text-white">
                        Explorer
                      </td>
                      <td className="px-4 py-3 font-mono">0 USDC (forever)</td>
                      <td className="px-4 py-3 font-mono">30 req/min</td>
                      <td className="px-4 py-3 font-mono">5,000 / mo</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium text-white">
                        Pro Trial
                      </td>
                      <td className="px-4 py-3 font-mono">0 USDC (14 days)</td>
                      <td className="px-4 py-3 font-mono">300 req/min</td>
                      <td className="px-4 py-3 font-mono">50,000 calls</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium text-[#e8ccf8]">
                        Pro Feed
                      </td>
                      <td className="px-4 py-3 font-mono">10 USDC / mo</td>
                      <td className="px-4 py-3 font-mono">300 req/min</td>
                      <td className="px-4 py-3 font-mono">100,000 / mo</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium text-white">
                        Institutional SLA
                      </td>
                      <td className="px-4 py-3 font-mono">50 USDC / mo</td>
                      <td className="px-4 py-3 font-mono">1,500 req/min</td>
                      <td className="px-4 py-3 font-mono">2,000,000 / mo</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* Section: Deployment */}
            <section
              id="deployment"
              className="scroll-mt-24 border-t border-white/[0.07] pt-10 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
                <Lock className="h-3.5 w-3.5" />
                Billing &amp; Operations · Security Boundaries
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Production configuration invariants
              </h2>
              <ul className="space-y-2.5 text-sm text-[#bdbdbd]">
                <li className="rounded-2xl border border-white/[0.08] bg-[#141414] px-4 py-3">
                  <strong className="text-white">Fail-closed ingestion:</strong>{" "}
                  Production ingestion runs only when{" "}
                  <InlineCode>COINGECKO_API_KEY</InlineCode> is set,{" "}
                  <InlineCode>PROVIDER_NETWORK_DISABLED=0</InlineCode>, and
                  every policy in{" "}
                  <InlineCode>STEWARD_INGESTION_POLICY_IDS</InlineCode> binds to
                  an operator public key or SHA-256 fingerprint in{" "}
                  <InlineCode>STEWARD_INGESTION_POLICY_SIGNERS</InlineCode>.
                </li>
                <li className="rounded-2xl border border-white/[0.08] bg-[#141414] px-4 py-3">
                  <strong className="text-white">No fixture fallback:</strong>{" "}
                  Production keeps <InlineCode>SEED_DEMO=0</InlineCode> and{" "}
                  <InlineCode>STEWARD_ALLOW_FIXTURE_SIGNER=0</InlineCode>;
                  operator evaluation calls require{" "}
                  <InlineCode>STEWARD_ADMIN_TOKEN</InlineCode>.
                </li>
              </ul>
            </section>
          </article>
        </div>
      </main>

      <SubpageFooter />
      <MobileBottomNav />
    </div>
  );
}
