# Reference Steward work map

## Repository rules

- CoinGecko, Solana, wallet, and admin secrets stay in the runtime environment. Tests use deterministic inputs and local transports.
- Exact network, base mint, and quote mint identity is mandatory. Symbols are labels only.
- Feed consumers render only the current approved revision. A lower revision is rejected; unavailable data is never rendered as a stale live price.
- No fabricated provider data or receipt verification. A receipt without a finalized Memo transaction is `pending`.
- Repository-facing text is English.
- If a commit is authorized, use the repository's required identity and signing policy; no agent attribution.

## Ownership boundaries

### Backend domain and policy engine

Paths: `backend/`.

Owns canonical identity, CoinGecko response parsing, source corroboration, freshness and complete-candle checks, and the pure deterministic policy state machine. The engine has no network, persistence, clock, signing, or UI side effects. Exact mint identity precedes any orientation normalization.

### Platform persistence and delivery

Paths: `src/platform/`, `src/cli/`, `packages/sdk/`, `tests/platform/`.

Owns SQLite migrations, append-only observations, transactional outbox, monotonic per-policy revisions, receipts, durable provider rate budget, signed-policy validation, REST/SSE, replay, the SDK, the Memo verifier, and CLI commands. Outbox application, decision, revision, receipt, and observation writes are transactional and idempotent across restarts.

### Product runtime and ingestion

Paths: `src/runtime/`.

Owns process startup, SQLite-before-HTTP ordering, Next.js mounting, graceful shutdown, the watched-pool manifest, demo seed, and autonomous CoinGecko ingestion. Ingestion refreshes bulk metadata every 60 seconds and evaluates evidence every 120 seconds for up to three policies. Missing or invalid evidence fails closed. Provider calls reserve the durable 200,000-call/30-day local budget before transport.

### Frontend and downstream clients

Paths: `frontend/`.

Owns the App Router console, policy editor/simulator, lineage drawer, receipt panel, wallet card, embed route/iframe, and shared revision store. Wallet and embed apply the same monotonic revision and expose explicit loading, unavailable, error, empty, and mobile states. Provider attribution is labeled generically because the console cannot assume one upstream; exact observation sources remain visible in lineage.

### Delivery and operations

Paths: root manifests, `scripts/`, `tests/`, `.github/workflows/`, `ops/`, `docs/`, `.env.example`, `README.md`, `RUNBOOK.md`, and `WORK_MAP.md`.

Owns deterministic CI, fixture guard, adversarial checks, Playwright product E2E, deployment manifests, and truthful documentation. CI must run format, guard, typecheck, unit, backend, frontend, replay, build, and browser E2E without provider credentials.

## Dependency graph

1. The backend freezes domain schemas, canonical evidence, hash format, and policy-engine interfaces.
2. The platform consumes those contracts and builds SQLite, outbox, revisions, REST/SSE, SDK, replay, and Memo verification.
3. The runtime wires the platform and backend into a single production process and starts optional provider ingestion.
4. The frontend consumes the API and shared revision contract.
5. Delivery runs unit, adversarial, replay, build, and browser E2E checks only after the product is runnable.

## Acceptance gates

- Wrong-mint and symbol-only substitutions never become live.
- Same-mint fallback accepts only the exact normalized pair.
- Stale, incomplete, or uncorroborated evidence becomes unavailable.
- Duplicate events and outbox restarts are idempotent.
- Revisions never decrease and history has no duplicate decisions.
- Identical evidence replays to the same decision and hash.
- The Memo verifier independently recomputes the evidence hash and checks finalized transaction status; unverified receipts stay pending.
- Wallet card and embed apply the same revision.
- CI and E2E pass without CoinGecko or Solana network access.
- The full lifecycle passes through publish, switch, hold, rollback, and restore on a real SQLite-backed product runtime.
