import { BILLING_PLANS } from "../../src/platform/billing/plans";

export interface PitchStatPill {
  label: string;
  value: string;
  tone?: "lavender" | "mint" | "sky" | "gold" | "rose" | "neutral";
}

export interface PitchCardItem {
  kicker?: string;
  title: string;
  body: string;
  code?: string;
  tone?: "lavender" | "mint" | "sky" | "gold" | "rose" | "neutral";
}

export interface PitchRuleRow {
  label: string;
  threshold: string;
  outcome: string;
  tone: "mint" | "lavender" | "gold" | "rose";
}

export interface PitchPolicyChip {
  id: string;
  pair: string;
  pools: string;
  mintShort: string;
  badge: string;
  note: string;
  tone: "mint" | "lavender" | "sky";
}

export interface PitchCompareRow {
  capability: string;
  aggregators: string;
  pollers: string;
  steward: string;
}

export interface PitchSlideBase {
  id: string;
  number: string;
  navLabel: string;
  kicker: string;
  title: string;
  subtitle: string;
  speakerNote: string;
}

export type PitchSlide =
  | (PitchSlideBase & {
      layout: "cover";
      badges: readonly string[];
      highlightProof: {
        label: string;
        headline: string;
        subline: string;
        metric: string;
        metricUnit: string;
        badge: string;
        checks: readonly string[];
      };
      ctaLinks: readonly { label: string; href: string; primary?: boolean }[];
    })
  | (PitchSlideBase & {
      layout: "cards-3";
      cards: readonly PitchCardItem[];
      callout?: {
        label: string;
        text: string;
        tone?: "rose" | "lavender" | "mint";
      };
    })
  | (PitchSlideBase & {
      layout: "rules";
      rules: readonly PitchRuleRow[];
      policies: readonly PitchPolicyChip[];
      formulaNote: string;
    })
  | (PitchSlideBase & {
      layout: "grid-2x2";
      cards: readonly PitchCardItem[];
      bounds: readonly PitchStatPill[];
    })
  | (PitchSlideBase & {
      layout: "api-terminal";
      steps: readonly PitchCardItem[];
      terminalTitle: string;
      curlCommand: string;
      sampleJson: string;
    })
  | (PitchSlideBase & {
      layout: "pricing-settlement";
      tiers: readonly {
        name: string;
        price: string;
        rpm: string;
        quota: string;
        note: string;
        featured?: boolean;
      }[];
      settlementSteps: readonly string[];
    })
  | (PitchSlideBase & {
      layout: "moat-proof";
      rows: readonly PitchCompareRow[];
      proofMetrics: readonly PitchStatPill[];
    })
  | (PitchSlideBase & {
      layout: "roadmap-cta";
      shipped: readonly PitchCardItem[];
      nextUp: readonly PitchCardItem[];
      actions: readonly {
        label: string;
        href: string;
        external?: boolean;
        primary?: boolean;
      }[];
    });

export const PITCH_DECK_META = {
  product: "Reference Steward by SIERA Labs",
  track: "Superteam × CoinGecko Track",
  url: "https://steward.sieralabs.com",
  repoUrl: "https://github.com/sieralabs/reference-steward",
  totalSlides: 10,
} as const;

export const PITCH_SLIDES: readonly PitchSlide[] = [
  {
    id: "cover",
    number: "01",
    navLabel: "Cover",
    kicker: "01 / COVER · SOLANA MARKET-DATA INFRASTRUCTURE",
    title: "Reference Steward — Fail-Closed Exact-Mint Solana Feeds",
    subtitle:
      "Autonomous CoinGecko Pro corroboration, deterministic hysteresis failover, Ed25519 signed revisions, and Solana Devnet Memo audit proofs.",
    speakerNote:
      "Reference Steward is built by SIERA Labs for the Superteam x CoinGecko Track. Unlike ticker-based aggregators that serve stale or spoofed prices, Reference Steward binds every policy to exact Base58 mints and fails closed to unavailable whenever evidence goes stale.",
    layout: "cover",
    badges: [
      "CoinGecko Pro Onchain API",
      "4 Live Policies Corroborated",
      "Ed25519 + Solana Memo Proofs",
      "SIWS + Mainnet USDC Tiers",
    ],
    highlightProof: {
      label: "LIVE VERIFIED FEED · WSOL / USDC",
      headline: "wsol-usdc",
      subline: "So111111...1112 / EPjFWdd5...TDt1v",
      metric: "2/2",
      metricUnit: "POOLS",
      badge: "LIVE · CORROBORATED · MEMO VERIFIED",
      checks: [
        "Exact Base58 mints across Orca + Raydium CLMM approved pools",
        "Completed OHLCV candles + recent mint-matched trades verified",
        "Canonical SHA-256 evidenceHash anchored on Solana Devnet Memo",
        "Monotonic revision + SSE stream synced across API, wallet & embed",
      ],
    },
    ctaLinks: [
      { label: "Open Operator Console", href: "/", primary: true },
      { label: "SDK + MCP Tutorial", href: "/sdk-mcp" },
      { label: "Swagger UI (/api/docs)", href: "/api/docs" },
    ],
  },
  {
    id: "problem",
    number: "02",
    navLabel: "Problem",
    kicker: "02 / PROBLEM · WHY LONG-TAIL SOLANA FEEDS BREAK",
    title: "Stale caches and lookalike ticker spoofing silently break apps",
    subtitle:
      "Solana DEXs, wallets, and trading bots rely on long-tail pairs where ticker names collide and upstream caches keep serving dead prices.",
    speakerNote:
      "Ticker symbols on Solana are non-unique. Anyone can deploy an impostor token with a matching symbol, or a thin single pool can spike on an unclosed candle. Worse, many APIs silently return yesterday's cached price instead of signaling unavailability.",
    layout: "cards-3",
    cards: [
      {
        kicker: "IDENTITY SPOOFING",
        title: "Ticker collisions & impostor pools",
        body: "Symbol-only lookups confuse lookalike tokens sharing tickers like WIF or UBF. Array-position price parsing breaks when pool token order flips.",
        code: "baseMint !== policy.baseMint -> reject",
        tone: "rose",
      },
      {
        kicker: "SILENT STALENESS",
        title: "Stale prices masked as live quotes",
        body: "When long-tail liquidity stalls or upstream rate limits hit, caches keep emitting stale USD quotes instead of halting downstream execution.",
        code: "age > 3,600,000 ms -> unavailable",
        tone: "gold",
      },
      {
        kicker: "PING-PONG FAILOVER",
        title: "Single-pool spikes & widget drift",
        body: "Reacting to one noisy pool or open candle causes flapping failovers while wallet cards, iframes, and bots read conflicting revisions.",
        code: "incomplete candle || votes < 2 -> hold",
        tone: "lavender",
      },
    ],
    callout: {
      label: "FAIL-CLOSED PRINCIPLE",
      text: "Unavailable beats a stale or spoofed price. When corroboration drops, Reference Steward clears priceUsd to null and increments the signed revision.",
      tone: "rose",
    },
  },
  {
    id: "ingestion",
    number: "03",
    navLabel: "Ingestion",
    kicker: "03 / ARCHITECTURE · COINGECKO PRO INGESTION & HYSTERESIS",
    title: "CoinGecko Pro telemetry guarded by a durable SQLite rate ledger",
    subtitle:
      "ProviderIngestion fetches pool metadata, mint-matched trades, and closed OHLCV buckets on 5-minute cycles before the pure state machine decides.",
    speakerNote:
      "Every external call goes through our DurableRateLedger in SQLite before hitting CoinGecko Pro. Only completed OHLCV buckets and non-anomalous trades matching both policy mints enter the pure deterministic engine.",
    layout: "grid-2x2",
    cards: [
      {
        kicker: "EXACT MINT BATCHING",
        title: "CoinGecko multi-pool verification",
        body: "GET /onchain/networks/solana/pools/multi verifies Base58 base_token & quote_token relationships without trusting pool symbol strings.",
        code: "sameMints(obs, policy) // inversion-safe",
        tone: "lavender",
      },
      {
        kicker: "COMPLETED CANDLES ONLY",
        title: "Trades + closed OHLCV boundaries",
        body: "Fetches pool trades & OHLCV candles, filtering anomalous trades and checking complete === true against the request-start clock.",
        code: "complete === true && trades.length > 0",
        tone: "mint",
      },
      {
        kicker: "DETERMINISTIC HYSTERESIS",
        title: "Anti-flapping candidate voting",
        body: "Switching active pools requires consecutive candidateVotes >= hysteresisWindow (2 cycles), preventing ping-ponging across noisy DEX pools.",
        code: "publish | hold | switch | rollback | restore",
        tone: "sky",
      },
      {
        kicker: "DURABLE RATE BUDGET",
        title: "Rolling 30-day SQLite rate ledger",
        body: "Persists every HTTP attempt and retry in rate_ledger before requests leave the host, tracking live usage against COINGECKO_RATE_CAP.",
        code: "GET /health -> provider.rateBudget",
        tone: "gold",
      },
    ],
    bounds: [
      {
        label: "Ingestion Cadence",
        value: "300s (5m) cycles",
        tone: "lavender",
      },
      { label: "Outbox Drain", value: "15s Memo worker", tone: "mint" },
      { label: "Rate Cap Ledger", value: "SQLite 30d rolling", tone: "sky" },
      { label: "Failure Mode", value: "Fail-closed (null)", tone: "rose" },
    ],
  },
  {
    id: "policies",
    number: "04",
    navLabel: "Policies",
    kicker: "04 / GUARDRAILS · EXACT-MINT POLICIES & NON-MUTATING SIMULATOR",
    title: "Signed policy rules + 4 live Solana feeds with dry-run simulation",
    subtitle:
      "Every policy is Ed25519-signed and enforces exact Base58 pairs, 2-pool corroboration, and POST /policies/:id/simulate dry-runs.",
    speakerNote:
      "Four production policies run live right now: wsol-usdc, wif-sol, fartcoin-sol, and punch-sol. Operators and agents can test synthetic or adversarial observations via POST /policies/:id/simulate without mutating SQLite state.",
    layout: "rules",
    rules: [
      {
        label: "Exact Base58 Mint Pair",
        threshold: "base / quote",
        outcome:
          "Rejects mismatched mints; orientation inversion allowed only if both match",
        tone: "mint",
      },
      {
        label: "N-Pool Corroboration",
        threshold: "2 pools",
        outcome:
          "Requires candidate + 1 independent approved pool within tolerance",
        tone: "mint",
      },
      {
        label: "Hysteresis Window",
        threshold: "2 cycles",
        outcome: "Fallback pool must qualify consecutively before switch",
        tone: "lavender",
      },
      {
        label: "Max Observation Age",
        threshold: "3,600,000 ms",
        outcome:
          "Observations > 60m old are rejected as stale -> hold / rollback",
        tone: "gold",
      },
      {
        label: "Hold After Failures",
        threshold: "2 failures",
        outcome: "Consecutive stalls set status: unavailable & clear priceUsd",
        tone: "rose",
      },
    ],
    policies: [
      {
        id: "wsol-usdc",
        pair: "wSOL / USDC",
        pools: "Orca + Raydium CLMM",
        mintShort: "So1111...1112 / EPjFWd...TDt1v",
        badge: "2-POOL LIVE",
        note: "POST /policies/wsol-usdc/simulate",
        tone: "mint",
      },
      {
        id: "wif-sol",
        pair: "WIF / SOL",
        pools: "Raydium + Orca",
        mintShort: "EKpQGS...zcjm / So1111...1112",
        badge: "2-POOL LIVE",
        note: "Corroboration 2 · Hysteresis 2",
        tone: "mint",
      },
      {
        id: "fartcoin-sol",
        pair: "FARTCOIN / SOL",
        pools: "Raydium + Orca",
        mintShort: "9BB6NF...pump / So1111...1112",
        badge: "2-POOL LIVE",
        note: "Corroboration 2 · Hysteresis 2",
        tone: "lavender",
      },
      {
        id: "punch-sol",
        pair: "PUNCH / SOL",
        pools: "PumpSwap + Meteora",
        mintShort: "NV2RYH...pump / So1111...1112",
        badge: "2-POOL LIVE",
        note: "Corroboration 2 · Hysteresis 2",
        tone: "sky",
      },
    ],
    formulaNote:
      "Policy updates require version = current + 1 signed by the same Ed25519 key and trigger an immediate fail-closed hold until fresh evidence arrives.",
  },
  {
    id: "receipts",
    number: "05",
    navLabel: "Receipts",
    kicker: "05 / PROVENANCE · APPEND-ONLY LEDGER & SOLANA MEMO PROOFS",
    title: "Hash-linked SQLite outbox, Ed25519 signatures & Devnet Memo",
    subtitle:
      "Every evaluation commits observations, decision, signed revision, and canonical SHA-256 bundle in one atomic transaction.",
    speakerNote:
      "SQLite runs in WAL mode with append-only triggers blocking updates or deletes on observations, decisions, feed_revisions, and receipts. Our outbox worker drains SHA-256 evidence hashes to Solana Devnet SPL Memo and records verified tx signatures.",
    layout: "grid-2x2",
    cards: [
      {
        kicker: "APPEND-ONLY SQLITE WAL",
        title: "Tamper-evident database triggers",
        body: "SQLite triggers forbid UPDATE/DELETE on observations, decisions, feed_revisions, and receipts while outbox guarantees atomic writes.",
        code: "SQLite WAL + transactional outbox",
        tone: "lavender",
      },
      {
        kicker: "ED25519 SIGNING",
        title: "Signed policies & feed revisions",
        body: "Policies sign canonical v1 payloads verified over Ed25519 SPKI keys; revisions sign decisionId, evidenceHash, status, and priceUsd.",
        code: "STEWARD_INGESTION_POLICY_SIGNERS",
        tone: "mint",
      },
      {
        kicker: "SOLANA DEVNET MEMO",
        title: "On-chain evidenceHash anchoring",
        body: "Anchors canonical SHA-256 evidenceHash via SPL Memo (MemoSq4g...mfcHr), transitioning memoStatus from pending to verified with explorerUrl.",
        code: "GET /receipt/latest?policyId=wsol-usdc",
        tone: "sky",
      },
      {
        kicker: "DETERMINISTIC REPLAY",
        title: "Offline CLI & lineage verification",
        body: "Full observation -> decision -> revision -> Memo trail at GET /lineage/:id, verified offline by scripts/replay-check.ts.",
        code: "pnpm replay:check -> identical hash",
        tone: "gold",
      },
    ],
    bounds: [
      { label: "Memo Program", value: "MemoSq4g...mfcHr", tone: "sky" },
      { label: "Evidence Hash", value: "Canonical SHA-256", tone: "mint" },
      { label: "Offline Mode", value: "Honest pending status", tone: "gold" },
      { label: "Audit Trail", value: "GET /lineage/:id", tone: "lavender" },
    ],
  },
  {
    id: "billing",
    number: "06",
    navLabel: "Billing",
    kicker: "06 / DEVELOPER CONSOLE · ED25519 SIWS + MAINNET USDC TIERS",
    title: "Free console verification; metered Mainnet USDC API scale",
    subtitle:
      "Passwordless Sign-In With Solana (Solflare / Phantom) issues stwd_live_* API keys with instant 14-day Pro trials and on-chain USDC upgrades.",
    speakerNote:
      "Developers keep public console reads free forever. When bots or wallets scale up, they connect Solflare or Phantom via Ed25519 SIWS on /dashboard, mint stwd_live_ keys, and settle Pro or Institutional tiers directly in Mainnet SPL USDC.",
    layout: "pricing-settlement",
    tiers: [
      {
        name: BILLING_PLANS.sandbox.name,
        price: "0 USDC",
        rpm: `${BILLING_PLANS.sandbox.rpmLimit} req/min`,
        quota: "5,000 / mo",
        note: "Forever free · self-serve stwd_live_ key via Ed25519 SIWS + SSE stream.",
      },
      {
        name: "Pro Trial",
        price: "0 USDC",
        rpm: `${BILLING_PLANS.trial.rpmLimit} req/min`,
        quota: "50,000 / 14d",
        note: "One-click 14-day Pro throughput boost on wallet login; no card required.",
      },
      {
        name: BILLING_PLANS.pro.name,
        price: `${BILLING_PLANS.pro.priceUsdc} USDC / mo`,
        rpm: `${BILLING_PLANS.pro.rpmLimit} req/min`,
        quota: "100,000 / mo",
        note: "Production agents & wallets · up to 5 isolated keys · Mainnet SPL USDC.",
        featured: true,
      },
      {
        name: BILLING_PLANS.institutional.name,
        price: `${BILLING_PLANS.institutional.priceUsdc} USDC / mo`,
        rpm: `${BILLING_PLANS.institutional.rpmLimit.toLocaleString("en-US")} req/min`,
        quota: "2,000,000 / mo",
        note: "High-frequency oracle routers & risk daemons with full replay & Memo SLA.",
      },
    ],
    settlementSteps: [
      "1. Auth: POST /api/dashboard/challenge + /verify checks 64-byte Ed25519 SIWS signature.",
      "2. Keys: Mint up to 5 scoped stwd_live_* keys with x-steward-tier & quota headers.",
      "3. Pay: POST /api/billing/checkout builds Mainnet SPL USDC (EPjFWd...TDt1v) transfer intent.",
      "4. Confirm: POST /api/billing/confirm verifies treasury ATA transfer with tx replay lock.",
    ],
  },
  {
    id: "sdk-mcp",
    number: "07",
    navLabel: "SDK + MCP",
    kicker: "07 / AI AGENT × SDK + MCP · PUBLISHED NPM PACKAGES",
    title: "@sieralabssteward/mcp & @sieralabssteward/sdk live in production",
    subtitle:
      "Five stdio MCP tools and a zero-dependency TypeScript client bring fail-closed feeds, Devnet Memo receipts, and dry-run simulation to any agent.",
    speakerNote:
      "Both @sieralabssteward/sdk and @sieralabssteward/mcp are published on npm and default to https://steward.sieralabs.com. Any Claude, Cursor, or Antigravity agent can run npx -y @sieralabssteward/mcp to inspect health, policies, live prices, receipts, and dry-run simulations.",
    layout: "api-terminal",
    steps: [
      {
        kicker: "NPM PACKAGES (LIVE)",
        title: "Zero-dep SDK + stdio MCP server",
        body: "Install @sieralabssteward/sdk (monotonic FeedClient) or run @sieralabssteward/mcp over stdio with optional REFERENCE_STEWARD_API_KEY.",
        code: "npm i @sieralabssteward/sdk | npx -y @sieralabssteward/mcp",
      },
      {
        kicker: "5 VERIFIED MCP TOOLS",
        title: "Read feeds, receipts & simulate",
        body: "reference_steward_health · list_feeds · get_feed · latest_receipt · simulate — backed directly by live REST endpoints.",
        code: "POST /policies/{id}/simulate (non-mutating)",
      },
      {
        kicker: "MONOTONIC CLIENT GUARD",
        title: "Never regresses after unavailable",
        body: "FeedClient rejects lower/duplicate revisions and clears liveData immediately whenever a newer unavailable revision arrives.",
        code: "client.getLiveData('wsol-usdc')",
      },
    ],
    terminalTitle: "GET /feed/wsol-usdc (live production response)",
    curlCommand: "curl -fsS https://steward.sieralabs.com/feed/wsol-usdc",
    sampleJson: `{
  "policyId": "wsol-usdc",
  "revision": 1019,
  "activePoolAddress": "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
  "status": "live",
  "priceUsd": 56.35386968659544,
  "evidenceHash": "2c91a2f857c254ca2e954dcbdfcbc3dc...",
  "signature": "vwjS184x0Fr1UcNzIY8W0YEPB88dbt11...",
  "decisionId": "dec:wsol-usdc:156675c4-2d74-4376-bf0b-c6a393603fe3",
  "policyVersion": 1
}`,
  },
  {
    id: "openapi-embed",
    number: "08",
    navLabel: "API + Embed",
    kicker: "08 / ECOSYSTEM SURFACES · OPENAPI 3.0.3 + EMBED /embed/:policyId",
    title: "Swagger UI, OpenAPI 3.0.3 / 3.1.0, SSE & drop-in embeds",
    subtitle:
      "Every downstream surface—Swagger UI, machine-readable OpenAPI, llms.txt, Wallet Token Cards, and iframe embeds—shares one revision truth.",
    speakerNote:
      "Integrators get full Swagger UI Try-It-Out at /api/docs, OpenAPI 3.0.3 JSON at /api/docs/json, OpenAPI 3.1.0 YAML at /openapi.yaml, llms.txt for AI agents, and drop-in iframes at /embed/:policyId synced via Server-Sent Events.",
    layout: "grid-2x2",
    cards: [
      {
        kicker: "SWAGGER UI + OPENAPI",
        title: "Interactive & machine-readable specs",
        body: "Live Swagger UI (/api/docs) backed by OpenAPI 3.0.3 JSON (/api/docs/json), OpenAPI 3.1.0 YAML (/openapi.yaml), and /llms.txt.",
        code: "GET /api/docs · /api/docs/json · /openapi.yaml",
        tone: "lavender",
      },
      {
        kicker: "PUBLISHER EMBED",
        title: "Drop-in /embed/:policyId iframe",
        body: "Zero-drift widget showing live USD price, active pool, revision #, and fail-closed unavailable alerts synced to the shared store.",
        code: "https://steward.sieralabs.com/embed/wsol-usdc",
        tone: "mint",
      },
      {
        kicker: "REAL-TIME SSE",
        title: "Global & per-policy event streams",
        body: "Subscribe to GET /stream or GET /feed/:id/events for instant monotonic revision pushes across dashboards, wallets, and embeds.",
        code: "text/event-stream · heartbeat 20s",
        tone: "sky",
      },
      {
        kicker: "LINEAGE DRAWER & RECEIPTS",
        title: "Inspect every observation & Memo tx",
        body: "GET /lineage/:id and /receipt/:id expose raw pool observations, rejected candidates, Ed25519 signatures, and Devnet Explorer links.",
        code: "GET /lineage/wsol-usdc · /receipt/latest",
        tone: "gold",
      },
    ],
    bounds: [
      { label: "Swagger UI", value: "/api/docs", tone: "lavender" },
      { label: "OpenAPI JSON", value: "3.0.3 (/api/docs/json)", tone: "sky" },
      { label: "Publisher Embed", value: "/embed/wsol-usdc", tone: "mint" },
      {
        label: "Agent Context",
        value: "/llms.txt + /openapi.yaml",
        tone: "gold",
      },
    ],
  },
  {
    id: "moat-tests",
    number: "09",
    navLabel: "Guarantees",
    kicker: "09 / COMPETITIVE MOAT · HONEST GUARANTEES & TEST COVERAGE",
    title: "Built fail-closed from ingestion to UI—verified by 239+ tests",
    subtitle:
      "Every layer enforces deterministic invariants rather than trusting upstream tickers, open candles, or stale local caches.",
    speakerNote:
      "Across Vitest platform/adversarial suites, backend policy tests, frontend tests, deterministic replay checks, and Playwright E2E tests, every claim is verified in CI. When offline without a Memo keypair, receipts report pending honestly rather than mocking on-chain finality.",
    layout: "moat-proof",
    rows: [
      {
        capability: "Token Identity",
        aggregators: "Matches by ticker symbol",
        pollers: "Assumes top-TVL pool or slot",
        steward: "Exact Base58 baseMint + quoteMint + pool allowlist",
      },
      {
        capability: "Staleness Handling",
        aggregators: "Serves stale cached price",
        pollers: "Spikes on incomplete candles",
        steward: "Fails closed to unavailable (priceUsd: null)",
      },
      {
        capability: "Pool Failover",
        aggregators: "Opaque routing / flapping",
        pollers: "Manual RPC / script restart",
        steward: "Deterministic hysteresisWindow + rollback",
      },
      {
        capability: "Downstream Sync",
        aggregators: "Tabs & embeds drift apart",
        pollers: "Independent polling timers",
        steward: "Shared monotonic FeedClient + SSE /stream",
      },
      {
        capability: "Audit & Replay",
        aggregators: "Ephemeral server logs",
        pollers: "Untracked local memory",
        steward: "Append-only SQLite + SHA-256 + Solana Devnet Memo",
      },
    ],
    proofMetrics: [
      {
        label: "Platform + Adversarial",
        value: "182 passed (19 files)",
        tone: "mint",
      },
      {
        label: "Backend Engine + CG",
        value: "48 passed (4 files)",
        tone: "lavender",
      },
      {
        label: "Frontend + E2E + Replay",
        value: "9 unit + Playwright + replay:check",
        tone: "sky",
      },
      {
        label: "Honest Guarantees",
        value: "SEED_DEMO=0 · fixtureOnly=false",
        tone: "gold",
      },
    ],
  },
  {
    id: "roadmap-cta",
    number: "10",
    navLabel: "Shipped + CTA",
    kicker: "10 / SHIPPED & LIVE · PRODUCTION DEPLOYMENT + ROADMAP",
    title: "Live at steward.sieralabs.com — test feeds, SDK & MCP today",
    subtitle:
      "Production runtime serving 4 corroborated Solana policies, Devnet Memo proofs, SIWS Mainnet USDC billing, npm packages, and OpenAPI docs.",
    speakerNote:
      "Reference Steward is shipped and live on steward.sieralabs.com. Judges and integrators can inspect the live console, verify Devnet Memo transactions, test the Swagger UI, watch the MCP walkthrough, or install @sieralabssteward/sdk and @sieralabssteward/mcp immediately.",
    layout: "roadmap-cta",
    shipped: [
      {
        kicker: "SHIPPED IN PRODUCTION",
        title: "4 Live Policies + Devnet Memo Proofs",
        body: "wsol-usdc, wif-sol, fartcoin-sol, and punch-sol ingesting CoinGecko Pro every 5m with verified Solana Devnet SPL Memo receipts.",
        tone: "mint",
      },
      {
        kicker: "SHIPPED IN PRODUCTION",
        title: "Console, Embed, SIWS & Mainnet USDC",
        body: "Operator Console, /embed/:policyId, /dashboard with Solflare/Phantom Ed25519 SIWS, and Mainnet SPL USDC plan checkout.",
        tone: "mint",
      },
      {
        kicker: "SHIPPED ON NPM & DOCS",
        title: "@sieralabssteward/sdk, MCP & Swagger",
        body: "Published SDK + 5-tool stdio MCP server, /docs handbook, /sdk-mcp tutorial, /api/docs Swagger UI, and /openapi.yaml.",
        tone: "mint",
      },
    ],
    nextUp: [
      {
        kicker: "NEXT MILESTONE",
        title: "Operator Policy Registry Expansion",
        body: "Expand signed Base58 pool allowlists across long-tail Solana LST, DePIN, and stablecoin pairs with multi-signer quorum.",
        tone: "lavender",
      },
      {
        kicker: "NEXT MILESTONE",
        title: "Mainnet Memo & Webhook Dispatchers",
        body: "Optional Solana Mainnet Memo anchoring mode and signed webhook alerts on status transitions (live <-> unavailable).",
        tone: "sky",
      },
      {
        kicker: "NEXT MILESTONE",
        title: "Hosted Streamable HTTP MCP Endpoint",
        body: "Expose the 5 verified MCP tools over authenticated remote Streamable HTTP alongside the local stdio package.",
        tone: "gold",
      },
    ],
    actions: [
      { label: "Live Operator Console", href: "/", primary: true },
      { label: "Developer Dashboard", href: "/dashboard" },
      { label: "SDK + MCP Tutorial", href: "/sdk-mcp" },
      { label: "Swagger UI (/api/docs)", href: "/api/docs" },
      {
        label: "Demo Video (YouTube)",
        href: "https://youtu.be/DcXC5Pl7uh4",
        external: true,
      },
      {
        label: "GitHub Repository",
        href: "https://github.com/sieralabs/reference-steward",
        external: true,
      },
    ],
  },
];
