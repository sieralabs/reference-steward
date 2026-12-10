import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3112);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${port}`;
const defaultDatabasePath = "/tmp/reference-steward-e2e.sqlite";
const configuredDatabasePath = process.env.E2E_DATABASE_PATH;
const databasePath = configuredDatabasePath
  ? configuredDatabasePath.replace(/^file:/, "") || defaultDatabasePath
  : defaultDatabasePath;
const adminToken = process.env.STEWARD_ADMIN_TOKEN ?? "e2e-admin";
const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `rm -f -- ${shellQuote(databasePath)} ${shellQuote(`${databasePath}-shm`)} ${shellQuote(`${databasePath}-wal`)} && pnpm start`,
        env: {
          PORT: String(port),
          HOST: "127.0.0.1",
          DATABASE_URL: `file:${databasePath}`,
          STEWARD_DB_PATH: databasePath,
          STEWARD_ADMIN_TOKEN: adminToken,
          SEED_DEMO: "0",
          STEWARD_ALLOW_FIXTURE_SIGNER: "0",
          PROVIDER_NETWORK_DISABLED: "1",
          NODE_ENV: "production",
        },
        url: `${baseURL}/health`,
        reuseExistingServer: false,
        timeout: 120_000,
      },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
