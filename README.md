https://github.com/user-attachments/assets/98743aa8-36e4-40b5-9f03-4cb61001fe73
<p align="center">Also on YouTube: <a href="https://youtu.be/DcXC5Pl7uh4">https://youtu.be/DcXC5Pl7uh4</a></p>

<div align="center">

<h1>Reference Steward</h1>

<p><strong>Autonomous exact-mint market-data steward for Solana — CoinGecko Pro pool corroboration, deterministic hysteresis switching, fail-closed policy guardrails, and replayable evidence receipts.</strong></p>

<p>
  <a href="https://steward.sieralabs.com"><img src="https://img.shields.io/badge/Live_Console-steward.sieralabs.com-d6adf2?style=for-the-badge" alt="Live Console" /></a>
  <a href="https://steward.sieralabs.com/pitch"><img src="https://img.shields.io/badge/Pitch_Deck-10_Slides-e3b866?style=for-the-badge" alt="Pitch Deck" /></a>
  <a href="https://steward.sieralabs.com/docs"><img src="https://img.shields.io/badge/Technical_Docs-Handbook-9b87f5?style=for-the-badge" alt="Technical Docs" /></a>
  <a href="https://steward.sieralabs.com/api/docs"><img src="https://img.shields.io/badge/Swagger_UI-OpenAPI_3.0.3-74b9ff?style=for-the-badge" alt="Swagger UI" /></a>
  <a href="https://steward.sieralabs.com/dashboard"><img src="https://img.shields.io/badge/Dashboard-SIWS_%2B_USDC_Billing-61c985?style=for-the-badge" alt="Developer Console" /></a>
  <a href="https://steward.sieralabs.com/health"><img src="https://img.shields.io/badge/API_Health-Live_JSON-31cf76?style=for-the-badge" alt="API Health" /></a>
</p>

<p>
  <a href="https://www.coingecko.com/en/api"><img src="https://img.shields.io/badge/Data-CoinGecko_Pro_API-8DC63F?style=flat-square&logo=coingecko&logoColor=white" alt="CoinGecko Pro API" /></a>
  <a href="https://solana.com"><img src="https://img.shields.io/badge/Solana-Ed25519_SIWS_%2B_Memo_Proofs-9945FF?style=flat-square&logo=solana&logoColor=white" alt="Solana" /></a>
  <a href="https://superteam.fun"><img src="https://img.shields.io/badge/Track-Superteam_x_CoinGecko-e3b866?style=flat-square" alt="Superteam x CoinGecko Track" /></a>
  <a href="#verify--tests"><img src="https://img.shields.io/badge/Tests-Backend_%2B_Platform_%2B_Playwright-10b981?style=flat-square" alt="Tests Passing" /></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16_+_shadcn%2Fui-3178c6?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow?style=flat-square" alt="License: MIT" /></a>
</p>

<p>
  <a href="https://steward.sieralabs.com">Live Console</a> ·
  <a href="https://steward.sieralabs.com/pitch">Pitch Deck</a> ·
  <a href="https://steward.sieralabs.com/docs">Docs</a> ·
  <a href="https://steward.sieralabs.com/api/docs">Swagger UI</a> ·
  <a href="https://steward.sieralabs.com/api/docs/json">OpenAPI JSON</a> ·
  <a href="#why-reference-steward">Why Reference Steward</a> ·
  <a href="#how-coingecko-api-is-used">How CoinGecko API is used</a> ·
  <a href="#how-solana-is-used">How Solana is used</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#business-model--api-tiers">API &amp; Pricing</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#setup-from-zero">Setup from Zero</a>
</p>

</div>

---

> _"Bind every reference feed to exact Base58 Solana mints and approved DEX pools. Corroborate fresh trades and closed OHLCV candles from CoinGecko Pro—and fail closed to `unavailable` rather than ever serving a stale or spoofed price."_

Built by **SIERA Labs** for the **Superteam × CoinGecko Track**, **Reference Steward** unifies an autonomous CoinGecko ingestion daemon (`ProviderIngestion`), an append-only SQLite WAL state & outbox engine (`PlatformStore`, `OutboxService`), Server-Sent Events (`/stream`, ~4m poll cadence), downstream wallet cards & publisher embeds (`/embed/:policyId`), cryptographic Ed25519 SIWS API key provisioning, and Mainnet USDC billing tiers.

| Reliability Capability          | Typical Price Aggregators                         | Raw DEX Pool Pollers                                 | Reference Steward (SIERA Labs)                                                                                                                  |
| :------------------------------ | :------------------------------------------------ | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Token Identity Verification** | Matches by ticker symbol (`SOL`, `UBF`)           | Assumes first search result or highest TVL pool      | **Exact Base58 `baseMint` + `quoteMint` + approved pool allowlist** (orientation inversion allowed only when both mints match)                  |
| **Stale / Thin-Pool Behavior**  | Keeps returning last cached price indefinitely    | Spikes on incomplete open candles or anomalous swaps | **Fails closed to `unavailable`** whenever recent trades or closed OHLCV buckets are missing or older than `maxObservationAgeMs`                |
| **Pool Failover Stability**     | Rapid ping-ponging across noisy liquidity sources | Manual RPC restarts                                  | **Deterministic `hysteresisWindow` voting + `holdAfterFailures` rollback** inside a pure state machine (`backend/policy.ts`)                    |
| **Downstream Sync**             | Widgets and wallet UIs read conflicting caches    | Poll delays drift across tabs                        | **Single monotonic SQLite revision + SSE stream** backing Wallet Cards, Publisher Embeds (`/embed/:policyId`), and API reads                    |
| **Audit & Replay**              | Ephemeral logs                                    | Untracked mutations                                  | **Append-only SQLite triggers + canonical SHA-256 `evidenceHash` bundles** verifiable offline via CLI (`scripts/replay-check.ts`) & Solana Memo |

---

## Live Surfaces

| Surface                                   | URL                                                                                    | Purpose                                                                                                         |
| :---------------------------------------- | :------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| **Operator Console**                      | [steward.sieralabs.com](https://steward.sieralabs.com)                                 | Signed policy registry, live feed overview, dry-run policy simulator, lineage drawer & downstream embed preview |
| **Pitch Deck (`/pitch`)**                 | [steward.sieralabs.com/pitch](https://steward.sieralabs.com/pitch)                     | Uniform 10-slide interactive pitch deck covering guardrails, Memo proofs, SIWS/USDC tiers, SDK/MCP & test proof |
| **Technical Handbook (`/docs`)**          | [steward.sieralabs.com/docs](https://steward.sieralabs.com/docs)                       | Searchable architecture guide, guardrail thresholds, REST API reference, SDK/MCP & security invariants          |
| **Swagger UI (`/api/docs`)**              | [steward.sieralabs.com/api/docs](https://steward.sieralabs.com/api/docs)               | Interactive OpenAPI Try-It-Out explorer backed by `/api/docs/json` (OpenAPI 3.0.3) and `/openapi.yaml` (3.1.0)  |
| **OpenAPI 3.0.3 JSON (`/api/docs/json`)** | [steward.sieralabs.com/api/docs/json](https://steward.sieralabs.com/api/docs/json)     | Machine-readable OpenAPI 3.0.3 JSON specification for client codegen and API inspectors                         |
| **Developer Dashboard (`/dashboard`)**    | [steward.sieralabs.com/dashboard](https://steward.sieralabs.com/dashboard)             | Passwordless Ed25519 SIWS login, self-serve API key issuance, monthly usage telemetry & Mainnet USDC checkout   |
| **SDK + MCP Tutorial (`/sdk-mcp`)**       | [steward.sieralabs.com/sdk-mcp](https://steward.sieralabs.com/sdk-mcp)                 | TypeScript SDK (`@sieralabssteward/sdk`) quickstart & stdio MCP server setup                                    |
| **Publisher Embed (`/embed/:policyId`)**  | [steward.sieralabs.com/embed/wsol-usdc](https://steward.sieralabs.com/embed/wsol-usdc) | Drop-in iframe widget synchronized with the shared revision store and SSE stream                                |
| **Feed & Lineage API**                    | [steward.sieralabs.com/policies](https://steward.sieralabs.com/policies)               | Machine-readable signed policies, `/feed/:id`, `/feed/:id/history`, `/lineage/:id`, and `/receipt/:id`          |
| **Live Health & Rate Budget**             | [steward.sieralabs.com/health](https://steward.sieralabs.com/health)                   | SQLite counts, CoinGecko rolling 30-day rate ledger budget, and autonomous ingestion timestamps                 |

---

## Why Reference Steward

- **Symbol Spoofing Prevention:** Symbols on Solana are non-unique. A malicious pool claiming a shared symbol is excluded automatically by `metadataForPolicy` (`src/runtime/ingestion.ts`) and `sameMints` (`backend/domain.ts`) unless both mint addresses match the operator-signed policy byte for byte.
- **No Fabricated Live Data:** Unhealthy or illiquid pools (for instance, long-tail pools with zero recent trades within `maxObservationAgeMs`) stay explicitly `unavailable` (`priceUsd: null`). The UI never falls back to stale prices when live evidence expires.
- **Single-Process Durability:** Backed by SQLite in `WAL` mode with append-only update/delete triggers on `observations`, `decisions`, `feed_revisions`, and `receipts`, plus a transactional `outbox` table guaranteeing deterministic decision replay.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <a href="docs/screenshots/01-hero-steward.png"><img src="docs/screenshots/01-hero-steward.png" alt="Reference Steward Hero and Sponsor Attribution" /></a>
      <br /><sub><strong>1. Exact-Mint Solana Steward &amp; Sponsor Stack</strong> — Live feed corroboration count, CoinGecko Pro + Solana attribution badges, and instant console navigation.</sub>
    </td>
    <td width="50%">
      <a href="docs/screenshots/02-operator-console.png"><img src="docs/screenshots/02-operator-console.png" alt="Operator Console Policy Table and Revisions" /></a>
      <br /><sub><strong>2. Interactive Operator Workspace</strong> — Signed policy registry, live status badges, policy controls, dry-run simulator, lineage drawer &amp; embed surface.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="docs/screenshots/03-guardrails-stack.png"><img src="docs/screenshots/03-guardrails-stack.png" alt="Deterministic Guardrails Stack" /></a>
      <br /><sub><strong>3. Fail-Closed Guardrails Architecture</strong> — Exact Base58 identity, N-pool corroboration, hysteresis switching &amp; SHA-256 evidence bundles.</sub>
    </td>
    <td width="50%">
      <a href="docs/screenshots/04-developer-dashboard.png"><img src="docs/screenshots/04-developer-dashboard.png" alt="Developer Console SIWS Auth and Metered Playground" /></a>
      <br /><sub><strong>4. Developer Console (<code>/dashboard</code>)</strong> — Ed25519 Solana wallet login, self-serve API keys, Mainnet USDC upgrades &amp; metered API playground.</sub>
    </td>
  </tr>
</table>

---

## How CoinGecko API is Used

All external market evidence runs through [`CoinGeckoClient`](backend/coingecko.ts) and [`ProviderIngestion`](src/runtime/ingestion.ts):

- **Pool Metadata Batches (`GET /onchain/networks/solana/pools/multi/:addresses?include=base_token,quote_token,dex`):** Verifies Base58 `base_token` and `quote_token` relationships from metadata relationships without trusting pool symbol strings.
- **Trade Evidence (`GET /onchain/networks/solana/pools/:pool/trades`):** Filters out anomalous trades and selects `price_to_in_usd` / `price_from_in_usd` strictly by matching token mint address rather than array position.
- **Completed Candles (`GET /onchain/networks/solana/pools/:pool/ohlcv/:timeframe`):** Enforces complete-bucket boundaries (`complete === true`) against the evaluation clock so open, unclosed candles cannot distort a live price.
- **Durable Rolling Rate Ledger (`src/platform/provider/rate-ledger.ts`):** Persists every HTTP attempt—including retries—in SQLite (`rate_ledger`) to enforce `COINGECKO_RATE_CAP` before requests leave the host.

---

## How Solana is Used

- **Ed25519 Policy Signing (`src/platform/api/signature.ts`):** Policies sign a canonical payload (`reference-steward:policy:v1:...`) verified over Ed25519 SPKI keys on `POST /policies` and validated against production admission bindings (`STEWARD_INGESTION_POLICY_SIGNERS`).
- **Solana Memo Receipts (`src/platform/solana/memo.ts`, `src/platform/solana/memo-rpc.ts`):** Decisions hash evidence bundles with canonical SHA-256 and anchor verified **Solana Devnet Memo** transactions (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) when `STEWARD_MEMO_KEYPAIR_PATH` and `STEWARD_MEMO_RPC_URL` are configured (live production runs with Devnet Memo anchoring enabled). When no keypair is configured in local/offline environments, receipts record `memoStatus: "pending"` honestly rather than mocking on-chain confirmation.
- **SIWS Authentication & Mainnet USDC Billing (`src/platform/billing/`):** `/dashboard` challenges and verifies real 64-byte Ed25519 wallet signatures (`verifySolanaWalletSignature`), issues scoped `stwd_live_*` keys, and verifies Mainnet SPL USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) transfers to the treasury ATA with transaction replay prevention.

---

## Business Model & API Tiers

| Tier                                    | Price            | Throughput      | Monthly Quota     | Access Mode                              |
| :-------------------------------------- | :--------------- | :-------------- | :---------------- | :--------------------------------------- |
| **Explorer (`sandbox`)**                | `0 USDC`         | `30 req/min`    | `5,000` calls     | Instant Ed25519 SIWS API key             |
| **Pro Trial (`trial`)**                 | `0 USDC` (`14d`) | `300 req/min`   | `50,000` calls    | One-time self-serve trial boost          |
| **Pro Feed (`pro`)**                    | `10 USDC / mo`   | `300 req/min`   | `100,000` calls   | Mainnet SPL USDC settlement              |
| **Institutional SLA (`institutional`)** | `50 USDC / mo`   | `1,500 req/min` | `2,000,000` calls | High-frequency routers &amp; SLA support |

Metered requests accept `x-api-key: stwd_live_...` and emit `x-steward-tier`, `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-quota-limit`, and `x-quota-remaining` headers cleanly while public console reads remain open.

---

## Architecture

```text
  CoinGecko Pro API (/onchain/networks/solana/*)
            │
            ▼
  src/runtime/ingestion.ts (ProviderIngestion + DurableRateLedger)
            │
            ▼
  backend/policy.ts (Pure deterministic engine: corroborate / hysteresis / fail-closed)
            │
            ▼
  src/platform/db/store.ts (SQLite WAL + append-only triggers + outbox)
       ├──► /stream & /feed/:id/events (SSE broadcast)
       ├──► /policies, /feed/:id, /lineage/:id, /receipt/:id (+ metered x-api-key)
       ├──► /api/dashboard/* & /api/billing/* (Ed25519 SIWS + Mainnet USDC)
       └──► frontend/ (Next.js 16 + shadcn/ui Console, /embed/:id, /dashboard)
```

---

## TypeScript SDK & MCP Server

Install the published SDK or run the published stdio MCP server directly from npm:

```bash
npm install @sieralabssteward/sdk
npx -y @sieralabssteward/mcp
```

```ts
import { ReferenceStewardClient } from "@sieralabssteward/sdk";

const client = new ReferenceStewardClient({
  baseUrl: "https://steward.sieralabs.com",
});
const feeds = await client.listFeeds();
```

Full interactive tutorial at [`steward.sieralabs.com/sdk-mcp`](https://steward.sieralabs.com/sdk-mcp), plus package docs in [`packages/sdk/`](packages/sdk/README.md) and [`packages/mcp/`](packages/mcp/README.md).

---

## Setup from Zero

### Prerequisites

- Node.js `>= 22.0.0`
- `pnpm` `11.25.0` (via `corepack enable`)

### Install, Configure & Run Locally

```bash
git clone https://github.com/sieralabs/reference-steward.git
cd reference-steward
pnpm install --frozen-lockfile
cp .env.example .env
```

For explicit local/demo testing (never in production):

```bash
SEED_DEMO=1 STEWARD_ALLOW_FIXTURE_SIGNER=1 STEWARD_ADMIN_TOKEN=local-dev pnpm dev
```

Production build & start (serves both API and Next.js frontend on `PORT`, default `3012`):

```bash
pnpm build
pnpm start
```

See [`ops/DEPLOYMENT.md`](ops/DEPLOYMENT.md) for systemd unit configuration, signed production policy admission (`SEED_DEMO=0`), backup procedures, and Traefik reverse proxy setup.

---

## Verify & Tests

Run the full verification pipeline matching [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

```bash
pnpm format:check
pnpm fixture:guard
pnpm typecheck
pnpm test
pnpm exec tsx --test backend/test/*.test.ts
pnpm --dir frontend test
pnpm replay:check
pnpm test:e2e
```

---

MIT — See [`LICENSE`](LICENSE). Built by **SIERA Labs**.
