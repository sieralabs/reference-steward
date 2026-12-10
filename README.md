# Reference Steward

Reference Steward is an autonomous steward for a Solana market-data feed. It pins an exact network, base mint, and quote mint; evaluates fresh CoinGecko observations against a signed policy; changes the approved serving pool only when the evidence supports it; and marks the feed unavailable when it cannot vouch for current data. The feed is revision-based: consumers render only the current approved revision, reject lower revisions, and never turn unavailable data into a stale live price.

The repository contains a runnable product, not a fixture-only scaffold: a Node.js runtime with SQLite persistence, a REST/SSE API, autonomous provider ingestion, and a Next.js operator console. The browser console, wallet card, and embed iframe all read the same revision contract.

## Requirements and local start

Use Node.js 22 and pnpm 11. Install dependencies with `pnpm install`, then copy `.env.example` to `.env` and adjust local values. Never commit `.env`, provider keys, or signer material.

```bash
pnpm install
cp .env.example .env
pnpm build
pnpm start
```

`pnpm start` runs `src/runtime/server.ts` in production mode. It opens SQLite before the HTTP server, mounts the REST/SSE API and the Next.js console on one port (default `3012`), drains the transactional outbox on a timer, and starts CoinGecko ingestion only when `COINGECKO_API_KEY` is set, provider networking is enabled, `STEWARD_INGESTION_POLICY_IDS` contains at least one comma-separated ID, and matching signer bindings are configured. With `SEED_DEMO=1` and the ID list truly unset, all stored policies are admitted for local demo use; set an empty ID list to disable demo ingestion. Leave the key or production admission bindings unset to run without provider traffic. Seeded data never contains a fabricated live price.

For local development, `pnpm dev` runs the same runtime in development mode. To start the seeded demo, use `SEED_DEMO=1 STEWARD_DB_PATH=/tmp/reference-steward-demo.sqlite pnpm dev` so the demo database stays isolated from production data. `pnpm fixture:server` starts a deterministic API-shaped fixture server on `127.0.0.1:4312` for isolated endpoint checks. It is not the product runtime.

## Architecture

- `backend/` contains the pure domain and policy engine: exact network/mint identity, orientation normalization only after both mints match, freshness and complete-candle checks, corroboration, and deterministic decisions.
- `src/platform/` contains the SQLite store, append-only observations, transactional outbox, monotonic per-policy revisions, receipts, replay, signed-policy validation, REST/SSE, the Memo verifier, and the SDK.
- `src/runtime/` wires the product together. `manifest.ts` defines the watched pools and demo policies; `ingestion.ts` schedules bulk pool metadata and evidence cycles; `seed.ts` creates only unavailable bootstrap revisions; `server.ts` owns startup and graceful shutdown.
- `frontend/` is the Next.js App Router operator console, policy editor/simulator, lineage drawer, wallet card, and embed route.

The identity manifest was captured from public GeckoTerminal pool metadata on 2026-12-09. Symbols are display labels only. The UBF pools are two distinct mints with the same symbol, and the wSOL/USDC policies use two approved pools for same-mint failover. Source metadata is recorded in `src/runtime/manifest.ts` and `tests/fixtures/watched-pools.json`.

## Provider ingestion and safety

The runtime reserves every CoinGecko HTTP attempt in a durable SQLite ledger before the transport call. The local budget defaults to 200,000 calls per rolling 30 days and survives process restarts, including retries. Bulk pool metadata is refreshed every 60 seconds; evidence cycles run every 120 seconds for up to three policies. The cycle fetches provider trades and completed OHLCV candles, normalizes exact mint identity, and evaluates the deterministic policy. Missing, stale, wrong-mint, incomplete, or uncorroborated evidence produces an explicit `hold`/`unavailable` revision rather than stale live data.

Configuration is documented in `.env.example`. The important switches are `COINGECKO_API_KEY`, `PROVIDER_NETWORK_DISABLED`, `STEWARD_INGESTION_POLICY_IDS`, `STEWARD_INGESTION_POLICY_SIGNERS`, `COINGECKO_RATE_CAP`, `POOL_METADATA_INTERVAL_MS`, `EVIDENCE_INTERVAL_MS`, `EVIDENCE_POLICY_LIMIT`, and `OHLCV_LIMIT`. A valid policy signature permits registration, but only the operator-configured ID and signer bindings can consume production provider capacity.

## API and CLI

The same server exposes:

```text
GET  /health
GET  /policies
POST /policies                         signed policy registration/update
GET  /policies/:id
GET  /policies/:id/versions
POST /policies/:id/simulate
GET  /feed/:id
GET  /feed/:id/history
GET  /feed/:id/revisions
GET  /feed/:id/events                  SSE revision stream
GET  /receipt/:id
GET  /lineage/:id
POST /admin/cycle                      protected by STEWARD_ADMIN_TOKEN
```

`/health` reports SQLite status, counts, frontend availability, and provider/rate-budget status when ingestion is enabled. SSE sends the current revision on connect and then each new revision; a lower revision is never emitted.

The CLI is available through `pnpm exec tsx src/cli/steward.ts`:

```bash
pnpm exec tsx src/cli/steward.ts check
pnpm exec tsx src/cli/steward.ts verify
pnpm exec tsx src/cli/steward.ts replay <bundle-id>
pnpm exec tsx src/cli/steward.ts receipt <receipt-id>
```

`check` runs one real evaluation cycle. With no database configuration it uses the deterministic backend engine and a local evidence seed. Set `STEWARD_MODE=store` (or configure `DATABASE_URL`/`STEWARD_DB_PATH`) for the durable store; a live `check` then requires `COINGECKO_API_KEY`. `verify` replays every stored bundle and compares evidence hashes. `receipt` asks the Memo verifier to check a finalized RPC transaction when an RPC adapter is injected; without one it reports the honest `pending`/not-configured state.

## Verification

The normal gate sequence is:

```bash
pnpm format:check
pnpm fixture:guard
pnpm typecheck
pnpm test
pnpm exec tsx --test backend/test/*.test.ts
pnpm --dir frontend test
pnpm replay:check
pnpm build
pnpm test:e2e
```

`pnpm test:e2e` builds the product and starts a real production runtime on `127.0.0.1:3112` with a temporary SQLite database. The Playwright suite registers a genuinely Ed25519-signed policy, drives the lifecycle through publish, switch, hold, rollback, and restore, observes SQLite-backed history and SSE revisions, and checks the wallet card plus the same-origin embed iframe. The observations in that suite are deterministic test inputs; the suite does not call CoinGecko or Solana RPC.

CI runs format, fixture guard, typecheck, unit tests, backend tests, frontend tests, replay, build, and Playwright on Node 22. Provider network access and secrets are not required.

## Solana receipts and limitations

Receipts are persisted with the evidence bundle and an independently recomputable hash. The Memo verifier validates the Memo program, finalized commitment, evidence hash, and transaction status. The production runtime currently records new receipts as `pending` and does not submit Memo transactions or perform live RPC verification because no signer/RPC adapter is configured by default. Do not claim a receipt is verified without a finalized transaction. This is the main remaining integration limitation; the feed itself never waits for Memo finalization.

Other limitations: the runtime is a single Node process backed by local SQLite, so it is not a horizontally scaled service; CI and browser E2E intentionally use synthetic observations rather than live provider data; and the local provider cap is a safety budget, not a guarantee of CoinGecko availability.

## Deployment

Production is intended for a VPS, not Vercel. See [`ops/DEPLOYMENT.md`](ops/DEPLOYMENT.md) for the systemd unit, writable paths, environment file, health checks, and Traefik expectations. The service listens on port `3012` and stores its database under `data/` by default. Keep the CoinGecko key and any future signer material in the runtime environment, never in the repository.

## License

MIT. See [`LICENSE`](LICENSE).
