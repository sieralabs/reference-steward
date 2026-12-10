import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRuntime, type RuntimeHandle } from "../../src/runtime/server";
import {
  envInteger,
  envIntegerWithBlankFallback,
  envIntegerWithUnsetFallback,
} from "../../src/runtime/env";
import { PlatformStore } from "../../src/platform/db/store";

describe("runtime server", () => {
  it("uses the fallback for blank numeric environment values", () => {
    assert.equal(envInteger({ NODE_ENV: "test", VALUE: "" }, "VALUE", 7), 7);
    assert.equal(envInteger({ NODE_ENV: "test", VALUE: "   " }, "VALUE", 7), 7);
  });

  it("treats blank explicit runtime values as disabled or invalid", () => {
    assert.equal(
      envIntegerWithUnsetFallback(
        { NODE_ENV: "test", VALUE: "" },
        "VALUE",
        15_000,
        0,
      ),
      0,
    );
    assert.equal(
      envIntegerWithUnsetFallback(
        { NODE_ENV: "test", VALUE: "   " },
        "VALUE",
        15_000,
        0,
      ),
      0,
    );
    assert.equal(
      envIntegerWithUnsetFallback({ NODE_ENV: "test" }, "VALUE", 15_000, 0),
      15_000,
    );
    assert.equal(
      envIntegerWithBlankFallback(
        { NODE_ENV: "test", VALUE: "   " },
        "VALUE",
        15_000,
        0,
      ),
      0,
    );
    assert.equal(
      envIntegerWithBlankFallback(
        { NODE_ENV: "test", VALUE: "invalid" },
        "VALUE",
        15_000,
        0,
      ),
      15_000,
    );
  });

  it("rejects demo seeding in production", async () => {
    await assert.rejects(
      startRuntime({
        env: {
          NODE_ENV: "production",
          SEED_DEMO: "1",
          STEWARD_DB_PATH: ":memory:",
        },
        frontend: false,
        loadEnv: false,
      }),
      /SEED_DEMO must be disabled in production/,
    );
  });

  it("closes SQLite when provider construction fails before listen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "steward-runtime-provider-"));
    const databasePath = join(dir, "runtime.sqlite");
    const originalClose = PlatformStore.prototype.close;
    let closedStore: PlatformStore | undefined;
    PlatformStore.prototype.close = function closeWithSpy(this: PlatformStore) {
      closedStore = this;
      originalClose.call(this);
    };
    try {
      await assert.rejects(
        startRuntime({
          env: {
            NODE_ENV: "test",
            NEXT_DISABLED: "1",
            COINGECKO_API_KEY: "test-key",
            COINGECKO_API_BASE_URL: "https://cg.test/api?",
            STEWARD_INGESTION_POLICY_IDS: "wsol-usdc",
            STEWARD_INGESTION_POLICY_SIGNERS: "wsol-usdc=fixture-signer",
            STEWARD_DB_PATH: databasePath,
          },
          frontend: false,
          loadEnv: false,
        }),
        /query or fragment/,
      );
      assert.ok(closedStore);
      assert.equal(closedStore.isClosed, true);
    } finally {
      PlatformStore.prototype.close = originalClose;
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
      assert.equal(policyBody.length, 3);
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
              dex: "fixture",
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
