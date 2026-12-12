# Reference Steward runbook

This runbook covers the runnable product runtime: SQLite persistence, the REST/SSE API, the Next.js console, optional CoinGecko ingestion, and the Playwright lifecycle suite. Keep provider keys, admin tokens, and future signer material in the runtime environment. Never print them in logs or commit them.

## Local preflight

Install with `pnpm install --frozen-lockfile`. Copy `.env.example` to `.env`, set a strong `STEWARD_ADMIN_TOKEN` for admin-cycle testing, and leave `COINGECKO_API_KEY` empty unless provider traffic is intended. Use Node 22 and pnpm 11.

Run the deterministic gates before starting the product:

```bash
pnpm format:check
pnpm fixture:guard
pnpm typecheck
pnpm test
pnpm exec tsx --test backend/test/*.test.ts
pnpm --dir frontend test
pnpm replay:check
```

Build the console with `pnpm build`. Start the single-port product with `pnpm start`; it listens on `HOST`/`PORT` (defaults `0.0.0.0:3012`) and opens `DATABASE_URL` or `STEWARD_DB_PATH` (default `data/reference-steward.sqlite`). With no provider key, startup logs `provider ingestion disabled` and the API/console still run.

## Health and smoke checks

```bash
curl -fsS http://127.0.0.1:3012/health
curl -fsS http://127.0.0.1:3012/policies
curl -fsS http://127.0.0.1:3012/feed/<policy-id>
```

`/health` must report `ok: true`, `database.ok: true`, `database.engine: "sqlite"`, and `frontend: true`. With ingestion enabled it also reports the provider status and remaining local rate budget. A `404` from `/feed/:id` is an honest no-revision response, not a server failure.

For a manual lifecycle check, use `POST /admin/cycle` with `Authorization: Bearer $STEWARD_ADMIN_TOKEN` and a deterministic observation. Never send provider credentials to this endpoint. The cycle response includes the decision, the monotonic revision, and the receipt id.

## Demo seed

`SEED_DEMO=1 pnpm start` creates the three manifest policies (`ubf-a-sol`, `ubf-b-sol`, `wsol-usdc`) and one unavailable bootstrap revision per policy when no revision exists. Seeding is idempotent for the same signer and never overwrites a retained operator version. Do not enable the demo seed in a production service that accepts real operator policies.

## Provider ingestion

Set `COINGECKO_API_KEY`, leave `PROVIDER_NETWORK_DISABLED=0`, and set `STEWARD_INGESTION_POLICY_IDS` to a non-empty comma-separated list of operator-approved policy IDs. Add matching `STEWARD_INGESTION_POLICY_SIGNERS` entries as `policyId=signerPublicKey` or portable `policyId=sha256:hex`; the hash is SHA-256 over the stored signerPublicKey UTF-8 bytes with no trailing newline. Provider setup and policy admission are separate: a key plus enabled networking can make `/health` report `provider.enabled: true`, while policies whose IDs lack a matching signer binding are excluded from evidence cycles and receive no updates. In demo mode, a truly unset ID list snapshots only policies stored at startup; policies registered later are not ingested until restart. Set an empty ID list to disable demo ingestion. The runtime performs a bulk pool metadata refresh every `POOL_METADATA_INTERVAL_MS` (default 60 seconds) and an evidence cycle every `EVIDENCE_INTERVAL_MS` (default 120 seconds) for up to `EVIDENCE_POLICY_LIMIT` admitted policies. Every HTTP attempt, including retries, reserves a row in the durable SQLite rate ledger; the default cap is `COINGECKO_RATE_CAP=200000` calls per rolling 30 days.

If the budget is exhausted, provider errors repeat, candles are incomplete, observations are stale, or mint identity does not match exactly, the affected policy becomes `hold`/`unavailable`. Do not bypass this by editing the database or serving a cached price. Inspect `/health` and the policy lineage instead.

## Restart and persistence check

1. Record `GET /feed/<policy-id>` and `GET /feed/<policy-id>/revisions`.
2. Stop the service with `SIGTERM` and wait for graceful shutdown.
3. Start the same command with the same database path.
4. Confirm the latest revision number, status, evidence hash, and receipt id are unchanged, and that history has no duplicate decision.
5. Run `pnpm exec tsx src/cli/steward.ts verify` against the store to replay all stored bundles.

The transactional outbox makes application idempotent across restarts. A lower revision after restart indicates a database-path mistake, not a valid rollback.

## Browser E2E

`pnpm test:e2e` builds the product and starts a real production runtime on `127.0.0.1:3112` with `/tmp/reference-steward-e2e.sqlite`. Playwright registers an Ed25519-signed policy, drives publish/switch/hold/rollback/restore through SQLite and SSE, checks the wallet card and embed iframe, and exercises mobile/error states. The suite uses deterministic test observations and does not call CoinGecko or Solana RPC. To test an already-running product, set `E2E_BASE_URL`; the config will not start its own server.

## Receipts and Solana

Receipts store the evidence bundle and hash at decision time. The Memo verifier checks the Memo program, finalized commitment, evidence hash, and transaction status when an RPC adapter is supplied. The default production runtime does not submit Memo transactions and records receipts as `pending`; do not report a receipt as verified without a finalized transaction. Feed serving never waits for finalization.

## Incident checklist

- `health.ok=false`: inspect the SQLite path, permissions, and disk space before restarting.
- `frontend=false`: confirm `pnpm build` ran and `frontend/.next` exists; the API remains available in api-only mode.
- Provider failures: keep the feed unavailable and inspect the provider status/rate budget; do not lower freshness or identity checks.
- Revision gap or duplicate: stop writes, preserve the database, and run `steward verify` plus replay before resuming.
- Suspected secret exposure: rotate the CoinGecko key, admin token, and any signer material outside the repository; never paste secrets into an issue.

## Production deployment

Follow [`ops/DEPLOYMENT.md`](ops/DEPLOYMENT.md). The systemd unit runs the absolute `tsx` binary from the deployed `node_modules`, uses the environment file, and grants write access only to `data/` and the Next cache. Verify HTTPS and SSE through the reverse proxy after every deploy.

2026-12-12 19:19 WIB — [reference-steward] [docs] — aligned simulator route documentation, removed stale tutorial route note, verified local page and live documented endpoints — passed.
2026-12-12 19:30 WIB — [reference-steward] [docs] — documented simulator observation payloads and query alternative, verified formatting, types, and tests — passed.
2026-12-12 19:34 WIB — [reference-steward] [docs] — constrained simulator observation schema to required live API fields, verified formatting, types, and tests — passed.
2026-12-12 19:39 WIB — [reference-steward] [docs] — documented required simulator input alternatives and missing-input response, verified formatting, types, and tests — passed.
2026-12-12 19:45 WIB — [reference-steward] [docs] — aligned simulator schema validation details with live input constraints, verified formatting, types, and tests — passed.
2026-12-12 21:42 WIB — [reference-steward] [health] — clarified provider ingestion as scheduled periodic execution with mode, cycle state, and poll intervals — passed.
2026-12-12 21:42 WIB — [reference-steward] [sdk] — prepared @reference-steward/sdk for public npm publishing and updated SDK tutorial installation guidance — passed.
2026-12-12 21:47 WIB — [reference-steward] [verification] — verified build, tests, local health and sdk-mcp endpoints, live SDK quickstart, and npm pack dry-run — passed.
2026-12-12 23:57 WIB — [mcp] — renamed the MCP workspace package to @sieralabssteward/mcp and aligned tutorial references — passed.
2026-12-12 23:57 WIB — [health] — added the stable CoinGecko provider identifier to health responses and API documentation — passed.
2026-12-12 23:57 WIB — [llms] — documented @sieralabssteward/sdk installation and one-line client usage in llms.txt — passed.
2026-12-12 23:57 WIB — [verification] — verified tests, build, local health and sdk-mcp endpoints, and clean-clone workspace commands — passed.
2026-12-13 00:05 WIB — [health] — tightened the provider status callback contract to require the documented provider identifier — passed.
2026-12-13 00:13 WIB — [health] — constrained the provider status callback identifier to the documented CoinGecko provider — passed.
