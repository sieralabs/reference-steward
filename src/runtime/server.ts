import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { CoinGeckoClient } from "../../backend/coingecko";
import {
  ApiServer,
  createApiServer,
  RequestHandler,
} from "../platform/api/server";
import { signRevisionPayload } from "../platform/api/signature";
import { PlatformStore, resolveDatabasePath } from "../platform/db/store";
import { OutboxService } from "../platform/outbox/service";
import { DurableRateLedger } from "../platform/provider/rate-ledger";
import {
  assertSupportedSchedulerInterval,
  StewardScheduler,
} from "../platform/scheduler/service";
import {
  createSolanaMemoRpcClient,
  createSolanaMemoSubmitter,
  loadSolanaKeypairFile,
  MemoAnchorCoordinator,
} from "../platform/solana/memo-rpc";
import { envFlag, envInteger, envString, loadEnvFile } from "./env";
import { ProviderIngestion } from "./ingestion";
import { createBackendPolicyEngine } from "./policy-engine";
import { ed25519SignerFromPem, seedDemoPolicies } from "./seed";

export interface RuntimeLogger {
  info(message: string): void;
  error(message: string): void;
}

export interface RuntimeOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  port?: number;
  host?: string;
  seedDemo?: boolean;
  /** Set false to run the API only (used by focused integration tests). */
  frontend?: boolean;
  loadEnv?: boolean;
  logger?: RuntimeLogger;
}

export interface RuntimeHandle {
  server: ApiServer;
  store: PlatformStore;
  outbox: OutboxService;
  scheduler: StewardScheduler;
  ingestion?: ProviderIngestion;
  port: number;
  url: string;
  frontend: boolean;
  shutdown(): Promise<void>;
}

interface NextLikeServer {
  prepare(): Promise<void>;
  getRequestHandler(): RequestHandler;
  close?(): Promise<void>;
}

const defaultLogger: RuntimeLogger = {
  info: (message) => console.log(`[runtime] ${message}`),
  error: (message) => console.error(`[runtime] ${message}`),
};

/**
 * Starts the single-port production service: REST/SSE API plus the Next.js
 * operator console (custom Next server rooted at `frontend/`). The database is
 * opened before Next so a bad build cannot lose queued outbox work.
 */
export async function startRuntime(
  options: RuntimeOptions = {},
): Promise<RuntimeHandle> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const logger = options.logger ?? defaultLogger;
  if (options.loadEnv !== false) loadEnvFile(resolve(cwd, ".env"), env);

  const outboxDrainIntervalMs = envInteger(
    env,
    "OUTBOX_DRAIN_INTERVAL_MS",
    15_000,
  );
  assertSupportedSchedulerInterval(outboxDrainIntervalMs);
  const providerKey = env.COINGECKO_API_KEY?.trim();
  const providerEnabled =
    Boolean(providerKey) && !envFlag(env, "PROVIDER_NETWORK_DISABLED");
  const seedDemo = options.seedDemo ?? envFlag(env, "SEED_DEMO");
  const configuredIngestionPolicyIds = env.STEWARD_INGESTION_POLICY_IDS?.split(
    ",",
  )
    .map((value) => value.trim())
    .filter(Boolean);
  const ingestionPolicySigners = new Map(
    (env.STEWARD_INGESTION_POLICY_SIGNERS ?? "")
      .split(",")
      .map((entry) => {
        const separator = entry.indexOf("=");
        return separator > 0
          ? [
              entry.slice(0, separator).trim(),
              entry.slice(separator + 1).trim(),
            ]
          : undefined;
      })
      .filter(
        (parts): parts is [string, string] =>
          Boolean(parts?.[0]) && Boolean(parts?.[1]),
      ),
  );
  const admissionConfigured =
    (seedDemo && configuredIngestionPolicyIds === undefined) ||
    (configuredIngestionPolicyIds !== undefined &&
      configuredIngestionPolicyIds.length > 0 &&
      configuredIngestionPolicyIds.every((id) =>
        ingestionPolicySigners.has(id),
      ));
  const metadataIntervalMs = envInteger(
    env,
    "POOL_METADATA_INTERVAL_MS",
    60_000,
  );
  const evidenceIntervalMs = envInteger(env, "EVIDENCE_INTERVAL_MS", 120_000);
  if (providerEnabled && admissionConfigured) {
    assertSupportedSchedulerInterval(metadataIntervalMs);
    assertSupportedSchedulerInterval(evidenceIntervalMs);
  }

  const store = new PlatformStore({ path: resolveDatabasePath(env) });
  const engine = createBackendPolicyEngine();
  const fixtureSignerSecret = env.STEWARD_FIXTURE_SIGNER_SECRET;
  const operatorPrivateKeyPem =
    env.STEWARD_OPERATOR_PRIVATE_KEY?.replace(/\\n/g, "\n").trim() || undefined;
  const operatorSigner = operatorPrivateKeyPem
    ? ed25519SignerFromPem(operatorPrivateKeyPem)
    : undefined;
  const hasOperatorSigner = Boolean(operatorSigner);
  const allowFixtureSigner =
    !hasOperatorSigner &&
    (seedDemo ||
      (envFlag(env, "STEWARD_ALLOW_FIXTURE_SIGNER") &&
        env.NODE_ENV !== "production"));

  let seeded = false;
  if (seedDemo) {
    const result = seedDemoPolicies(store, {
      fixtureSignerSecret,
      operatorPrivateKeyPem,
    });
    seeded = result.createdPolicies > 0 || result.createdRevisions > 0;
    logger.info(
      `demo seed applied (${result.createdPolicies} new policies, ${result.createdRevisions} bootstrap revisions, signer: ${hasOperatorSigner ? "ed25519" : "fixture"})`,
    );
  }

  const port = options.port ?? envInteger(env, "PORT", 3012);
  const host = options.host ?? envString(env, "HOST", "0.0.0.0");
  const dev = env.NODE_ENV !== "production";
  const frontendDir = resolve(cwd, envString(env, "FRONTEND_DIR", "frontend"));
  const shouldStartFrontend =
    options.frontend ??
    (!envFlag(env, "NEXT_DISABLED") && existsSync(frontendDir));

  const ingestionPolicyIds =
    configuredIngestionPolicyIds ??
    (seedDemo ? store.listPolicies().map((policy) => policy.id) : []);
  const liveAdmissionIds =
    configuredIngestionPolicyIds === undefined
      ? providerEnabled && !seedDemo
        ? new Set<string>()
        : seedDemo
          ? new Set(ingestionPolicyIds)
          : undefined
      : new Set(ingestionPolicyIds);
  const memoKeypairPath = env.STEWARD_MEMO_KEYPAIR_PATH?.trim() || undefined;
  const memoCluster = envString(env, "STEWARD_MEMO_CLUSTER", "devnet");
  const memoRpcUrl = envString(
    env,
    "STEWARD_MEMO_RPC_URL",
    "https://api.devnet.solana.com",
  );
  let memoCoordinator: MemoAnchorCoordinator | undefined;
  if (
    memoKeypairPath &&
    !envFlag(env, "PROVIDER_NETWORK_DISABLED") &&
    existsSync(memoKeypairPath)
  ) {
    try {
      const memoSigner = loadSolanaKeypairFile(memoKeypairPath);
      const memoRpc = createSolanaMemoRpcClient(memoRpcUrl);
      const memoSubmitter = createSolanaMemoSubmitter(memoRpc, memoSigner);
      memoCoordinator = new MemoAnchorCoordinator({
        store,
        rpc: memoRpc,
        submitter: memoSubmitter,
        cluster: memoCluster,
        logger,
      });
      logger.info(
        `solana memo anchoring enabled (${memoCluster}, signer: ${memoSigner.publicKeyBase58})`,
      );
    } catch (error) {
      logger.error(`solana memo signer disabled: ${messageOf(error)}`);
    }
  }

  const outbox = new OutboxService(store, {
    ...(liveAdmissionIds
      ? {
          livePolicyAdmitted: (policyId: string) =>
            liveAdmissionIds.has(policyId),
        }
      : {}),
    ...(operatorSigner
      ? {
          signRevision: (revision) =>
            signRevisionPayload(revision, operatorSigner.privateKey),
        }
      : {}),
    ...(memoCoordinator
      ? {
          onApplied: (outcome) => {
            if (outcome.receipt) {
              memoCoordinator?.anchorReceipt(outcome.receipt);
            }
          },
        }
      : {}),
  });
  let ingestion: ProviderIngestion | undefined;
  if (providerEnabled && providerKey && admissionConfigured) {
    const ledger = new DurableRateLedger(store, {
      cap: envInteger(env, "COINGECKO_RATE_CAP", 200_000),
    });
    const client = new CoinGeckoClient({
      apiKey: providerKey,
      baseUrl: envString(
        env,
        "COINGECKO_API_BASE_URL",
        "https://pro-api.coingecko.com/api/v3",
      ),
      ledger,
      retries: envInteger(env, "COINGECKO_RETRIES", 3),
      backoffMs: envInteger(env, "COINGECKO_BACKOFF_MS", 250),
    });
    const metadataMaxAgeMs =
      envInteger(env, "POOL_METADATA_MAX_AGE_MS", 0) ||
      Math.max(5 * 60_000, metadataIntervalMs + 120_000);
    ingestion = new ProviderIngestion({
      store,
      outbox,
      engine,
      client,
      ledger,
      logger,
      metadataIntervalMs,
      metadataMaxAgeMs,
      evidenceIntervalMs,
      policiesPerCycle: envInteger(env, "EVIDENCE_POLICY_LIMIT", 4),
      admittedPolicyIds: ingestionPolicyIds,
      ...(ingestionPolicySigners.size > 0
        ? { admittedPolicySigners: ingestionPolicySigners }
        : {}),
      ohlcvLimit: envInteger(env, "OHLCV_LIMIT", 100),
    });
  } else {
    logger.info(
      providerEnabled && providerKey
        ? "provider ingestion disabled (missing admitted policy IDs or signer bindings)"
        : "provider ingestion disabled (no COINGECKO_API_KEY)",
    );
  }

  let nextApp: NextLikeServer | undefined;
  let nextHandler: RequestHandler | undefined;
  if (shouldStartFrontend) {
    try {
      const loaded = await createNextServer(frontendDir, dev, host, port);
      nextApp = loaded.app;
      nextHandler = loaded.handler;
      logger.info(`frontend enabled from ${frontendDir}`);
    } catch (error) {
      logger.error(`frontend unavailable: ${messageOf(error)}`);
    }
  }

  const fallback: RequestHandler | undefined = shouldStartFrontend
    ? (nextHandler ??
      ((_request: IncomingMessage, response: ServerResponse) => {
        response.writeHead(503, { "content-type": "text/html; charset=utf-8" });
        response.end(
          "<!doctype html><title>Reference Steward</title><h1>Operator console unavailable</h1>",
        );
      }))
    : undefined;

  const server = createApiServer(store, {
    outbox,
    engine,
    adminToken: env.STEWARD_ADMIN_TOKEN,
    allowFixtureSigner,
    fixtureSignerSecret,
    fixtureOnly: !hasOperatorSigner && (seedDemo || allowFixtureSigner),
    frontendAvailable: Boolean(nextHandler),
    heartbeatMs: envInteger(env, "SSE_HEARTBEAT_MS", 20_000),
    ...(ingestionPolicySigners.size > 0
      ? { admittedPolicySigners: ingestionPolicySigners }
      : {}),
    providerStatus: () =>
      ingestion?.status() ?? { enabled: false, name: "coingecko" },
    fallback,
  });

  const scheduler = new StewardScheduler({
    intervalMs: outboxDrainIntervalMs,
    evaluate: () => {
      const drained = outbox.drain();
      if (drained.errors.length) {
        logger.error(
          `outbox recovery found ${drained.errors.length} failed event(s)`,
        );
      }
    },
    onError: (error) => logger.error(`scheduler failed: ${messageOf(error)}`),
  });

  try {
    await listen(server, port, host);
  } catch (error) {
    store.close();
    throw error;
  }

  const address = server.address() as AddressInfo;
  const actualPort = address.port;
  scheduler.start();
  ingestion?.start();
  memoCoordinator?.anchorLatestPolicies();

  let closing: Promise<void> | undefined;
  const shutdown = (): Promise<void> => {
    closing ??= (async () => {
      await ingestion?.stopAndDrain();
      await scheduler.stopAndDrain();
      await memoCoordinator?.stopAndDrain();
      await server.shutdown();
      if (nextApp?.close) {
        try {
          await nextApp.close();
        } catch {
          // Next may already be closed by the HTTP server.
        }
      }
      store.close();
    })();
    return closing;
  };

  const url = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}`;
  logger.info(
    `listening on ${url} (database: ${store.databasePath}, frontend: ${nextHandler ? "enabled" : "api-only"}${seeded ? ", demo seed: on" : ""})`,
  );

  return {
    server,
    store,
    outbox,
    scheduler,
    ...(ingestion ? { ingestion } : {}),
    port: actualPort,
    url,
    frontend: Boolean(nextHandler),
    shutdown,
  };
}

async function createNextServer(
  dir: string,
  dev: boolean,
  hostname: string,
  port: number,
): Promise<{ app: NextLikeServer; handler: RequestHandler }> {
  const imported = (await import("next")) as unknown as {
    default?: unknown;
  };
  const factory = (imported.default ?? imported) as (
    config: Record<string, unknown>,
  ) => NextLikeServer;
  const app = factory({ dev, dir, hostname, port });
  await app.prepare();
  return { app, handler: app.getRequestHandler() };
}

function listen(server: ApiServer, port: number, host: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolvePromise();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  loadEnvFile();
  const logger = defaultLogger;
  const runtime = await startRuntime({ logger });
  let shuttingDown = false;
  const stop = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`received ${signal}; shutting down`);
    runtime
      .shutdown()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error(`shutdown failed: ${messageOf(error)}`);
        process.exit(1);
      });
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(`[runtime] startup failed: ${messageOf(error)}`);
    process.exitCode = 1;
  });
}
