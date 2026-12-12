import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRuntime, type RuntimeHandle } from "../../src/runtime/server";

describe("runtime server", () => {
  it("rejects unsupported scheduler intervals during startup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-runtime-invalid-"));
    const databasePath = join(dir, "invalid.sqlite");
    try {
      await assert.rejects(
        () =>
          startRuntime({
            cwd: dir,
            env: {
              ...process.env,
              NODE_ENV: "test",
              NEXT_DISABLED: "1",
              STEWARD_DB_PATH: databasePath,
              OUTBOX_DRAIN_INTERVAL_MS: "2147483648",
            },
            port: 0,
            host: "127.0.0.1",
            frontend: false,
            loadEnv: false,
            logger: { info: () => undefined, error: () => undefined },
          }),
        /Scheduler interval/,
      );
      assert.equal(existsSync(databasePath), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not validate unused provider intervals without ingestion admission", async () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-runtime-unadmitted-"));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "test",
      NEXT_DISABLED: "1",
      STEWARD_DB_PATH: join(dir, "unadmitted.sqlite"),
      COINGECKO_API_KEY: "runtime-test-key",
      POOL_METADATA_INTERVAL_MS: "2147483648",
      EVIDENCE_INTERVAL_MS: "2147483648",
      OUTBOX_DRAIN_INTERVAL_MS: "0",
    };
    delete env.SEED_DEMO;
    delete env.STEWARD_INGESTION_POLICY_IDS;
    delete env.STEWARD_INGESTION_POLICY_SIGNERS;
    let runtime: RuntimeHandle | undefined;
    try {
      runtime = await startRuntime({
        cwd: dir,
        env,
        port: 0,
        host: "127.0.0.1",
        frontend: false,
        loadEnv: false,
        logger: { info: () => undefined, error: () => undefined },
      });
      const health = await fetch(`http://127.0.0.1:${runtime.port}/health`);
      assert.equal(health.status, 200);
      const healthBody = await health.json();
      assert.equal(healthBody.provider.enabled, false);
      assert.equal(healthBody.provider.name, "coingecko");
      await runtime.shutdown();
      runtime = undefined;
    } finally {
      if (runtime) await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("opens SQLite, seeds only with SEED_DEMO, and shuts down cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-runtime-"));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "test",
      NEXT_DISABLED: "1",
      SEED_DEMO: "1",
      STEWARD_ADMIN_TOKEN: "runtime-admin",
      STEWARD_DB_PATH: join(dir, "runtime.sqlite"),
      OUTBOX_DRAIN_INTERVAL_MS: "0",
    };
    let runtime: RuntimeHandle | undefined;
    try {
      runtime = await startRuntime({
        cwd: dir,
        env,
        port: 0,
        host: "127.0.0.1",
        frontend: false,
        loadEnv: false,
        logger: { info: () => undefined, error: () => undefined },
      });
      assert.equal(runtime.frontend, false);
      const baseUrl = `http://127.0.0.1:${runtime.port}`;

      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
      const healthBody = await health.json();
      assert.equal(healthBody.fixtureOnly, true);
      assert.equal(healthBody.database.ok, true);

      const policies = await fetch(`${baseUrl}/policies`);
      const policyBody = await policies.json();
      assert.equal(policyBody.length, 4);
      const demoPolicy = policyBody.find(
        (policy: { id: string }) => policy.id === "wsol-usdc",
      );
      assert.equal(demoPolicy.signer, "fixture-signer");

      const feed = await fetch(`${baseUrl}/feed/wsol-usdc`);
      assert.equal(feed.status, 200);
      assert.equal((await feed.json()).status, "unavailable");

      const now = new Date().toISOString();
      const cycle = await fetch(`${baseUrl}/admin/cycle`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer runtime-admin",
        },
        body: JSON.stringify({
          policyId: "wsol-usdc",
          observations: [
            {
              id: "runtime-obs",
              network: "solana",
              poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
              baseMint: "So11111111111111111111111111111111111111112",
              quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
              dex: "orca",
              fetchedAt: now,
              source: "fixture",
              trades: [
                { id: "runtime-trade", price: 1.5, volume: 1, timestamp: now },
              ],
              candles: [
                {
                  timestamp: now,
                  open: 1,
                  high: 1.5,
                  low: 1,
                  close: 1.5,
                  volume: 1,
                  complete: true,
                },
              ],
            },
            {
              id: "runtime-obs-2",
              network: "solana",
              poolAddress: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
              baseMint: "So11111111111111111111111111111111111111112",
              quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
              dex: "raydium-clmm",
              fetchedAt: now,
              source: "fixture",
              trades: [
                {
                  id: "runtime-trade-2",
                  price: 1.5,
                  volume: 1,
                  timestamp: now,
                },
              ],
              candles: [
                {
                  timestamp: now,
                  open: 1,
                  high: 1.5,
                  low: 1,
                  close: 1.5,
                  volume: 1,
                  complete: true,
                },
              ],
            },
          ],
        }),
      });
      assert.equal(cycle.status, 200);
      const cycleBody = await cycle.json();
      assert.equal(cycleBody.results[0].revision.status, "live");
      assert.equal(cycleBody.results[0].revision.revision, 2);

      await runtime.shutdown();
      assert.equal(runtime.store.isClosed, true);
      runtime = undefined;
    } finally {
      if (runtime) await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not seed when SEED_DEMO is absent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-runtime-empty-"));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "test",
      NEXT_DISABLED: "1",
      STEWARD_DB_PATH: join(dir, "empty.sqlite"),
    };
    delete env.SEED_DEMO;
    let runtime: RuntimeHandle | undefined;
    try {
      runtime = await startRuntime({
        cwd: dir,
        env,
        port: 0,
        host: "127.0.0.1",
        frontend: false,
        loadEnv: false,
        logger: { info: () => undefined, error: () => undefined },
      });
      const policies = await fetch(`http://127.0.0.1:${runtime.port}/policies`);
      assert.deepEqual(await policies.json(), []);
      await runtime.shutdown();
      runtime = undefined;
    } finally {
      if (runtime) await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
