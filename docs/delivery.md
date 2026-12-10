# Delivery and QA contract

Reference Steward is delivered as a runnable TypeScript/Next.js product. Delivery checks are deterministic and must not require CoinGecko keys, Solana signer material, live provider URLs, or external RPC. This keeps CI reproducible and prevents tests from turning into unverified provider probes.

## Test layers

The pure backend suite exercises exact network/base/quote mint identity, orientation normalization only after exact matching, stale and incomplete evidence, corroboration, and the deterministic decision state machine. Run it with `pnpm exec tsx --test backend/test/*.test.ts`.

The platform suite runs on Vitest and covers SQLite migrations, append-only observations, transactional outbox idempotency and restart recovery, monotonic revisions, rate-ledger atomicity, signed policy validation, REST/SSE behavior, replay, SDK revision rejection, Memo parsing/verification, and the ingestion scheduler. Run it with `pnpm test`.

The frontend suite covers the shared revision store, lower-revision rejection, unavailable rendering, and API contract handling. Run it with `pnpm --dir frontend test`.

The browser suite is a real product E2E, not a mock-server test. Playwright starts `pnpm start` on `127.0.0.1:3112` with a temporary SQLite database and no `SEED_DEMO`. It registers a genuinely Ed25519-signed policy, uses the protected admin cycle to submit deterministic observations, verifies the resulting revisions and SSE events, and checks that the wallet card and embed iframe render the same monotonic revision. It also checks unavailable/rollback behavior, mobile overflow, and an API error state. Run it with `pnpm test:e2e` or, after a build, `pnpm exec playwright test`.

## Evidence and fixtures

Deterministic observations in tests are test inputs, not claims of live provider data. The watched-pool manifest records the public GeckoTerminal metadata provenance captured on 2026-12-09; symbols are labels only. The fixture guard scans `tests/` and `scripts/` for live provider URLs and credential assignments while allowing the captured public metadata file and the guard itself. Do not add a live provider URL to a test to make it pass.

The E2E suite may call `POST /admin/cycle` with test observations because it is explicitly exercising the product's decision, persistence, revision, and rendering pipeline. It must not be described as proof of CoinGecko availability or Solana finalization. Those require separate, credentialed runtime checks.

## Required gates

CI and local delivery run, in order:

```bash
pnpm format:check
pnpm fixture:guard
pnpm typecheck
pnpm test
pnpm exec tsx --test backend/test/*.test.ts
pnpm --dir frontend test
pnpm replay:check
pnpm build
pnpm exec playwright install --with-deps chromium
pnpm exec playwright test
```

A passing suite requires no lower revision, no stale live price after failed evidence, no duplicate outbox application, no silent policy-signature acceptance, and no fabricated receipt verification. Receipts without a finalized Memo transaction remain `pending` and must be displayed as such.
