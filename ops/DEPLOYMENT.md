# Production deployment

Reference Steward runs as one Node.js process on a VPS. It serves the REST/SSE API and the Next.js operator console on port `3012` and stores durable state in SQLite. It is not a Vercel/serverless deployment.

## Prerequisites

Install Node.js 22, pnpm 11, and a process supervisor (systemd). Create a dedicated unprivileged account and a deployment directory:

```bash
sudo useradd --system --home /opt/reference-steward --shell /usr/sbin/nologin reference-steward
sudo install -d -o reference-steward -g reference-steward /opt/reference-steward
```

Deploy the repository to `/opt/reference-steward`, then install and build as the service account:

```bash
cd /opt/reference-steward
sudo chown -R reference-steward:reference-steward /opt/reference-steward
sudo -u reference-steward pnpm install --frozen-lockfile
sudo -u reference-steward pnpm build
sudo install -d -o reference-steward -g reference-steward /opt/reference-steward/data
sudo install -d -o reference-steward -g reference-steward /opt/reference-steward/frontend/.next/cache
```

`tsx` is a production dependency because the systemd unit executes the runtime directly. `pnpm install --prod` is not sufficient if the Next build has not already been produced; run the full install and build during release.

## Environment

Create `/opt/reference-steward/.env` with mode `600`, owned by the service account:

```bash
sudo install -m 600 -o reference-steward -g reference-steward .env.example /opt/reference-steward/.env
sudo editor /opt/reference-steward/.env
```

Set at least:

```text
NODE_ENV=production
HOST=0.0.0.0
PORT=3012
DATABASE_URL=file:/opt/reference-steward/data/reference-steward.sqlite
STEWARD_ADMIN_TOKEN=<long-random-value>
COINGECKO_API_KEY=<secret, or empty to disable ingestion>
PROVIDER_NETWORK_DISABLED=0
STEWARD_INGESTION_POLICY_IDS=<comma-separated operator-approved policy IDs>
STEWARD_INGESTION_POLICY_SIGNERS=<policyId=signerPublicKey or sha256:hex pairs for every admitted ID>
SEED_DEMO=0
STEWARD_ALLOW_FIXTURE_SIGNER=0
```

Production must set `SEED_DEMO=0`. Demo policies belong only in an explicitly isolated local or test environment with a separate database and credentials. Never enable demo seeding or the fixture signer in production; fixture signatures are not safe production authorization. The service reads the file through systemd; do not source it into a shell that logs commands.

Provider ingestion is enabled only when `COINGECKO_API_KEY` is configured, `PROVIDER_NETWORK_DISABLED=0`, and every ID in `STEWARD_INGESTION_POLICY_IDS` has a matching `policyId=signerPublicKey` or `policyId=sha256:hex` entry in `STEWARD_INGESTION_POLICY_SIGNERS`. A valid policy signature alone permits registration but does not grant access to production provider capacity. Leave either admission setting empty to fail closed. To remove a policy from ingestion, stop the service first to quiesce scheduled and in-flight cycles, remove its ID and signer binding, restart with ingestion disabled, then record an unavailable revision before restoring normal admission. Use the policy's current network/mints with a deliberately wrong `baseMint` in an authenticated `POST /admin/cycle` request, for example `{"policyId":"<id>","observations":[{"id":"withdrawal-check-<timestamp>","poolAddress":"<approved-pool>","network":"solana","baseMint":"withdrawn-wrong-mint","quoteMint":"<current-quote-mint>","dex":"operator-check","fetchedAt":"<now>","priceUsd":null,"candles":[],"trades":[]}]}`. Confirm `results[0].revision.status == "unavailable"`, then `GET /feed/<id>` must return HTTP 200 with `status: "unavailable"` and a newer revision than the previous live one. On restart, the runtime admission callback terminally rejects any pending live outbox event for the removed ID, so it cannot be published after the unavailable revision.

## Systemd

Install the unit:

```bash
sudo cp ops/systemd/reference-steward.service /etc/systemd/system/reference-steward.service
sudo systemctl daemon-reload
sudo systemctl enable --now reference-steward
sudo systemctl status reference-steward --no-pager
```

The unit runs:

```text
/opt/reference-steward/node_modules/.bin/tsx /opt/reference-steward/src/runtime/server.ts
```

with `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3012`, and an explicit `PATH=/usr/local/bin:/usr/bin:/bin` so the `tsx` shebang can find `node`. `ProtectSystem=strict` makes the filesystem read-only except `data/` and `frontend/.next/cache`; both directories must be writable by `reference-steward`. The repository itself must be readable by the service account (the `chown -R` above also lets pnpm and Next write their caches). `ProtectHome`, `PrivateTmp`, `NoNewPrivileges`, and address-family restrictions are enabled. If the service fails at startup, inspect `journalctl -u reference-steward` and confirm the database/cache paths, repository ownership, and `.env` permissions.

## Health and proxy checks

```bash
curl -fsS http://127.0.0.1:3012/health
curl -fsS http://127.0.0.1:3012/policies
curl -N http://127.0.0.1:3012/feed/<policy-id>/events
```

Health must report `ok: true`, `database.engine: "sqlite"`, and `frontend: true`. The SSE request should remain open and emit a `revision` event for an existing policy. With ingestion enabled, confirm `provider.enabled: true` and a positive local rate budget.

Install `ops/traefik/reference-steward.yml` in the Traefik dynamic configuration directory. Update the `Host` rule and the `loadBalancer` server address for the target VPS network; the checked-in file uses `reference-steward.sieralabs.com` and `http://172.18.0.1:3012`. Verify HTTP redirects permanently to HTTPS, the HTTPS console returns `200`, `/health` returns `200`, and SSE passes through without buffering. DNS and certificate issuance are deployment-operator responsibilities.

## Release and rollback

1. Run the full CI verification gate sequence (`pnpm format:check`, `pnpm fixture:guard`, `pnpm typecheck`, `pnpm test`, `pnpm exec tsx --test backend/test/*.test.ts`, `pnpm --dir frontend test`, `pnpm replay:check`, and `pnpm test:e2e`) on the release revision.
2. Back up `data/reference-steward.sqlite` with the SQLite backup API or a stopped-process copy.
3. Deploy, install, build, and restart the service.
4. Verify health, policy listing, feed history, a new cycle, and SSE.
5. Restart once and confirm the latest revision and receipt survive.

Rollback by checking out the previous release, rebuilding, and restarting. Do not replace a database with an older copy while the service is running; stop the service first and preserve the current database for audit. Receipts without a finalized Memo transaction remain `pending` after any restart.
