import { PlatformStore, resolveDatabasePath } from "../platform/db/store";
import { OutboxService } from "../platform/outbox/service";
import { DurableRateLedger } from "../platform/provider/rate-ledger";
import {
  decisionFromEngine,
  resolveCycleOutcome,
} from "../platform/engine/cycle";
import { CoinGeckoClient } from "../../backend/coingecko";
import { signerMatchesBinding } from "../runtime/admission";
import { createBackendPolicyEngine } from "../runtime/policy-engine";
import {
  enqueueReplayablePolicyCycle,
  ProviderIngestion,
} from "../runtime/ingestion";
import {
  Decision,
  EvidenceBundle,
  evidenceHash,
  FeedRevision,
  Observation,
  Policy,
  Receipt,
} from "../platform/types";
import {
  DEFAULT_EXPLORER_BASE_URL,
  encodeBase58,
  MemoService,
  MemoSubmitter,
  MEMO_PROGRAM_ID,
  memoPayload,
  SolanaRpc,
} from "../platform/solana/memo";
import {
  DecisionEvaluator,
  ReplayResult,
  ReplayService,
} from "../platform/replay/service";

export type CliMode = "store" | "fixture";
export type CliEnvironment = Record<string, string | undefined>;

export interface CliCheckFailure {
  bundleId: string;
  status: string;
  reasons: string[];
}

export interface CliCheckReport {
  ok: boolean;
  mode: CliMode;
  checked: number;
  failures: CliCheckFailure[];
  results: ReplayResult[];
  cycle?: {
    decisions: Decision[];
    revisions: Array<FeedRevision | null>;
    receiptIds: Array<string | null>;
  };
}

export interface CliDependencies {
  store: PlatformStore;
  mode: CliMode;
  check: () => Promise<CliCheckReport> | CliCheckReport;
  verify: () => Promise<CliCheckReport> | CliCheckReport;
  replay: Pick<ReplayService, "replay">;
  memo: Pick<MemoService, "verify">;
  captureFixtures: () => Promise<unknown> | unknown;
  env?: CliEnvironment;
}

export interface CliRuntimeOptions {
  env?: CliEnvironment;
  mode?: CliMode;
  store?: PlatformStore;
  evaluator?: DecisionEvaluator;
  replay?: Pick<ReplayService, "replay">;
  memo?: Pick<MemoService, "verify">;
  rpc?: SolanaRpc;
  submitter?: MemoSubmitter;
  check?: () => Promise<CliCheckReport> | CliCheckReport;
  captureFixtures?: () => Promise<unknown> | unknown;
}

export const FIXTURE_POLICY_ID = "fixture-policy";
export const FIXTURE_OBSERVATION_ID = "fixture-observation-1";
export const FIXTURE_DECISION_ID = "fixture-decision-1";
export const FIXTURE_BUNDLE_ID = "fixture-bundle-1";
export const FIXTURE_RECEIPT_ID = `receipt:${FIXTURE_DECISION_ID}`;
export const FIXTURE_TIMESTAMP = "2026-01-01T00:00:00.000Z";
export const FIXTURE_POOL_ADDRESS =
  "FixturePool1111111111111111111111111111111";
export const FIXTURE_SIGNATURE = `5${"2".repeat(87)}`;
export const FIXTURE_REASON =
  "Fresh corroborated exact-mint fixture observation";

const FIXTURE_BASE_MINT = "So11111111111111111111111111111111111111112";
const FIXTURE_QUOTE_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * Chooses a durable store whenever deployment configuration exists. With no
 * database configuration (and no explicit store mode) the CLI uses an
 * isolated in-memory fixture so it remains usable without keys or network.
 */
export function resolveCliMode(
  env: CliEnvironment = process.env,
  explicit?: CliMode,
): CliMode {
  if (explicit) return explicit;
  const mode = (env.STEWARD_MODE ?? "").trim().toLowerCase();
  if (mode === "store" || mode === "fixture") return mode;
  const fixtureFlag = (env.STEWARD_FIXTURE_MODE ?? "").trim().toLowerCase();
  if (fixtureFlag === "1" || fixtureFlag === "true" || fixtureFlag === "yes") {
    return "fixture";
  }
  if ((env.STEWARD_DB_PATH ?? "").trim() || (env.DATABASE_URL ?? "").trim()) {
    return "store";
  }
  return "fixture";
}

export const fixtureEvaluator: DecisionEvaluator = (policy, observations) => {
  const observationIds = observations.map((observation) => observation.id);
  const approved = observations.find((observation) =>
    policy.approvedPoolAddresses.includes(observation.poolAddress),
  );
  return {
    policyId: policy.id,
    action: "publish",
    reason: FIXTURE_REASON,
    evidencePointers: observationIds,
    activePoolAddress: approved?.poolAddress ?? observations[0]?.poolAddress,
    observationIds,
    policyVersion: policy.version,
  };
};

/**
 * Legacy evaluator retained for callers that explicitly request recorded-field
 * comparison. Durable CLI dependencies use backendReplayEvaluator instead.
 */
export const recordedDecisionEvaluator: DecisionEvaluator = (
  policy,
  _observations,
  context,
) => {
  const decision = context?.recordedDecision;
  if (!decision) throw new Error("Replay requires a recorded decision");
  return {
    policyId: decision.policyId,
    action: decision.action,
    reason: decision.reason,
    evidencePointers: [...decision.evidencePointers],
    activePoolAddress: decision.activePoolAddress,
    observationIds: [...decision.observationIds],
    policyVersion: policy.version,
    priceUsd: decision.priceUsd,
    ...(decision.signature !== undefined
      ? { signature: decision.signature }
      : {}),
  };
};

/** Adapts the real backend engine to the replay contract with historical context. */
export function backendReplayEvaluator(
  policy: Policy,
  observations: Observation[],
  context?: { timestamp?: string; recordedDecision?: Decision },
): ReturnType<DecisionEvaluator> {
  const recorded = context?.recordedDecision;
  const persistedState = (
    recorded as
      | (Decision & {
          initialRuntimeState?: unknown;
        })
      | undefined
  )?.initialRuntimeState;
  const state = isRuntimeState(persistedState)
    ? persistedState
    : recorded?.activePoolAddress && recorded.action !== "restore"
      ? {
          status:
            recorded.action === "rollback"
              ? ("unavailable" as const)
              : ("live" as const),
          activePoolAddress: recorded.activePoolAddress,
          consecutiveFailures: 0,
          candidateVotes: 0,
        }
      : {
          status: "unavailable" as const,
          consecutiveFailures: 0,
          candidateVotes: 0,
        };
  const result = createBackendPolicyEngine()(
    policy,
    state,
    observations,
    new Date(context?.timestamp ?? FIXTURE_TIMESTAMP),
  );
  return {
    policyId: policy.id,
    action: result.action,
    reason: result.reason,
    evidencePointers: [...result.evidencePointers],
    observationIds: [...result.observationIds],
    policyVersion: policy.version,
    ...(result.activePoolAddress
      ? { activePoolAddress: result.activePoolAddress }
      : {}),
    priceUsd: result.priceUsd ?? null,
    ...(recorded?.signature !== undefined
      ? { signature: recorded.signature }
      : {}),
  };
}

function isRuntimeState(
  value: unknown,
): value is import("../platform/types").PolicyRuntimeState {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  return (
    (state.status === "live" || state.status === "unavailable") &&
    Number.isInteger(state.consecutiveFailures) &&
    Number.isInteger(state.candidateVotes)
  );
}

function fixturePolicy(): Policy {
  return {
    id: FIXTURE_POLICY_ID,
    network: "solana",
    baseMint: FIXTURE_BASE_MINT,
    quoteMint: FIXTURE_QUOTE_MINT,
    approvedPoolAddresses: [FIXTURE_POOL_ADDRESS],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    signerPublicKey: "FixtureSigner111111111111111111111111111111",
    version: 1,
    name: "Fixture exact-mint wSOL/USDC pool",
    signature: "fixture-policy-signature",
    maxObservationAgeMs: 300_000,
    holdAfterFailures: 2,
  };
}

function fixtureObservation(policy: Policy): Observation {
  return {
    id: FIXTURE_OBSERVATION_ID,
    policyId: policy.id,
    poolAddress: FIXTURE_POOL_ADDRESS,
    network: "solana",
    baseMint: policy.baseMint,
    quoteMint: policy.quoteMint,
    dex: "fixture",
    fetchedAt: FIXTURE_TIMESTAMP,
    source: "fixture",
    trades: [
      {
        id: "fixture-seed-trade",
        price: 1.02,
        volume: 10,
        side: "buy",
        timestamp: "2025-12-31T23:59:30.000Z",
      },
    ],
    candles: [
      {
        timestamp: "2025-12-31T23:55:00.000Z",
        open: 1,
        high: 1.03,
        low: 0.99,
        close: 1.02,
        volume: 10,
        complete: true,
      },
    ],
    priceUsd: 1.02,
  };
}

function fixtureDecision(
  policy: Policy,
  observations: Observation[],
): Decision {
  const evaluated = createBackendPolicyEngine()(
    policy,
    { status: "unavailable", consecutiveFailures: 0, candidateVotes: 0 },
    observations,
    new Date(FIXTURE_TIMESTAMP),
  );
  return {
    ...decisionFromEngine(
      policy.id,
      evaluated,
      new Date(FIXTURE_TIMESTAMP),
      FIXTURE_DECISION_ID,
      policy.version,
    ),
    signature: "fixture-decision-signature",
  };
}

export interface FixtureSeed {
  policy: Policy;
  observation: Observation;
  decision: Decision;
  bundle: EvidenceBundle;
  receipt: Receipt;
}

/** Seeds one deterministic bundle; safe to call repeatedly on a durable store. */
export function seedFixtureStore(store: PlatformStore): FixtureSeed {
  const policy = fixturePolicy();
  const observation = fixtureObservation(policy);
  const initialRuntimeState = {
    status: "unavailable" as const,
    consecutiveFailures: 0,
    candidateVotes: 0,
  };
  const decision = Object.assign(fixtureDecision(policy, [observation]), {
    initialRuntimeState,
  });
  const bundle: EvidenceBundle = {
    id: FIXTURE_BUNDLE_ID,
    policy,
    observations: [observation],
    decision,
    initialRuntimeState,
  };
  const hash = evidenceHash(bundle);

  const existingReceipt = store.getReceipt(FIXTURE_RECEIPT_ID);
  if (existingReceipt) {
    return {
      policy: (store.getPolicy(policy.id) ?? policy) as Policy,
      observation,
      decision: (store.getDecision(decision.id) ?? decision) as Decision,
      bundle: existingReceipt.evidenceBundle as EvidenceBundle,
      receipt: existingReceipt,
    };
  }

  store.putPolicy(policy);
  store.putObservation(observation);
  store.putDecision(decision);
  store.appendRevision({
    policyId: policy.id,
    activePoolAddress: decision.activePoolAddress,
    status: "live",
    evidenceHash: hash,
    signature: decision.signature,
    decisionId: decision.id,
    timestamp: decision.timestamp,
    priceUsd: decision.priceUsd ?? null,
    observationId: observation.id,
  });
  const receipt: Receipt = {
    id: FIXTURE_RECEIPT_ID,
    policyId: policy.id,
    decisionId: decision.id,
    evidenceBundleId: bundle.id,
    evidenceBundle: bundle,
    evidenceHash: hash,
    memoSignature: FIXTURE_SIGNATURE,
    memoStatus: "pending",
    explorerUrl: `${DEFAULT_EXPLORER_BASE_URL}${encodeURIComponent(FIXTURE_SIGNATURE)}`,
    createdAt: FIXTURE_TIMESTAMP,
  };
  store.putReceipt(receipt);
  return { policy, observation, decision, bundle, receipt };
}

/**
 * Deterministic RPC used only in fixture mode. It returns a finalized legacy
 * transaction carrying the exact Memo payload for the seeded receipt.
 */
export function createFixtureRpc(store: PlatformStore): SolanaRpc {
  return {
    async getTransaction(signature, options) {
      if (
        options.commitment !== "finalized" ||
        options.maxSupportedTransactionVersion !== 0
      ) {
        return null;
      }
      const receipt = store
        .listReceipts()
        .find((candidate) => candidate.memoSignature === signature);
      if (!receipt) return null;
      const payload = memoPayload(receipt.evidenceHash);
      return {
        slot: 1,
        blockTime: Math.floor(Date.parse(FIXTURE_TIMESTAMP) / 1000),
        meta: {
          err: null,
          loadedAddresses: { writable: [], readonly: [] },
        },
        transaction: {
          signatures: [signature],
          message: {
            accountKeys: [
              MEMO_PROGRAM_ID,
              "FixtureSigner111111111111111111111111111111",
            ],
            instructions: [
              {
                programIdIndex: 0,
                accounts: [1],
                data: encodeBase58(Buffer.from(payload, "utf8")),
              },
            ],
          },
        },
      };
    },
  };
}

export function checkStore(
  store: PlatformStore,
  replay: Pick<ReplayService, "replay">,
  mode: CliMode,
): CliCheckReport {
  const receipts = store.listReceipts();
  const results = receipts.map((receipt) =>
    replay.replay(receipt.evidenceBundleId, receipts),
  );
  const failures = results
    .filter((result) => !result.ok)
    .map((result) => ({
      bundleId: result.bundleId,
      status: result.status,
      reasons: result.reasons,
    }));
  return {
    ok: failures.length === 0 && receipts.length > 0,
    mode,
    checked: results.length,
    failures,
    results,
  };
}

function fixtureCycleObservation(policy: Policy): Observation {
  return { ...fixtureObservation(policy), id: "fixture-cycle-observation" };
}

/** Runs one deterministic evaluation cycle for the no-key judge mode. */
export function runFixtureCycle(store: PlatformStore): CliCheckReport {
  const policy = store.getPolicy(FIXTURE_POLICY_ID) ?? fixturePolicy();
  const outbox = new OutboxService(store);
  const timestamp = new Date(FIXTURE_TIMESTAMP);
  const cycle = enqueueReplayablePolicyCycle(
    {
      store,
      outbox,
      engine: createBackendPolicyEngine(),
      now: () => timestamp,
      idFactory: (() => {
        let sequence = 0;
        return () => `fixture-cycle-${++sequence}`;
      })(),
    },
    policy,
    [fixtureCycleObservation(policy)],
    timestamp,
  );
  outbox.drain(FIXTURE_TIMESTAMP);
  const outcome = resolveCycleOutcome(store, cycle.decision);
  return {
    ok: true,
    mode: "fixture",
    checked: 1,
    failures: [],
    results: [],
    cycle: {
      decisions: [outcome.decision],
      revisions: [outcome.revision],
      receiptIds: [outcome.receiptId],
    },
  };
}

async function runLiveCycle(
  store: PlatformStore,
  env: CliEnvironment,
): Promise<CliCheckReport> {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "COINGECKO_API_KEY is required for a live check; use STEWARD_FIXTURE_MODE=1 for the no-key fixture cycle",
    );
  }
  const admittedPolicyIds = parseCsv(env.STEWARD_INGESTION_POLICY_IDS);
  const admittedPolicySigners = parseBindings(
    env.STEWARD_INGESTION_POLICY_SIGNERS,
  );
  if (
    !admittedPolicyIds.length ||
    admittedPolicyIds.some((id) => !admittedPolicySigners.has(id))
  ) {
    throw new Error(
      "STEWARD_INGESTION_POLICY_IDS and matching STEWARD_INGESTION_POLICY_SIGNERS bindings are required for a live check",
    );
  }
  const outbox = new OutboxService(store, {
    livePolicyAdmitted: (policyId) => admittedPolicyIds.includes(policyId),
  });
  const ledger = new DurableRateLedger(store, {
    cap: Number(env.COINGECKO_RATE_CAP ?? 200_000),
  });
  const client = new CoinGeckoClient({
    apiKey,
    baseUrl:
      env.COINGECKO_API_BASE_URL ?? "https://pro-api.coingecko.com/api/v3",
    ledger,
    retries: Number(env.COINGECKO_RETRIES ?? 3),
    backoffMs: Number(env.COINGECKO_BACKOFF_MS ?? 250),
  });
  const ingestion = new ProviderIngestion({
    store,
    outbox,
    engine: createBackendPolicyEngine(),
    client,
    ledger,
    policiesPerCycle: Math.max(1, store.listPolicies().length),
    admittedPolicyIds,
    admittedPolicySigners,
    metadataIntervalMs: 0,
    evidenceIntervalMs: 0,
    logger: { info: () => undefined, error: () => undefined },
  });
  await ingestion.refreshMetadata();
  await ingestion.runEvidenceCycle();
  const providerStatus = ingestion.status();
  if (providerStatus.lastError) {
    throw new Error(
      `Live provider cycle reported errors: ${providerStatus.lastError}`,
    );
  }
  const policies = store
    .listPolicies()
    .filter(
      (policy) =>
        admittedPolicyIds.includes(policy.id) &&
        signerMatchesBinding(
          policy.signerPublicKey,
          admittedPolicySigners.get(policy.id) ?? "",
        ),
    );
  const outcomes = policies.map((policy) => {
    const revision = store.currentRevision(policy.id) ?? null;
    const decision = revision
      ? store.getDecision(revision.decisionId)
      : undefined;
    const receipt = revision
      ? store.getReceiptByDecision(revision.decisionId)
      : undefined;
    return { revision, decision, receiptId: receipt?.id ?? null };
  });
  const failures =
    policies.length === 0
      ? [
          {
            bundleId: "",
            status: "no-policies",
            reasons: ["No policy is registered"],
          },
        ]
      : outcomes
          .map((outcome, index) => ({ outcome, index }))
          .filter(({ outcome }) => !outcome.decision)
          .map(({ index }) => ({
            bundleId: policies[index]?.id ?? "",
            status: "not-evaluated",
            reasons: ["Policy did not produce a decision"],
          }));
  return {
    ok: failures.length === 0,
    mode: "store",
    checked: policies.length,
    failures,
    results: [],
    cycle: {
      decisions: outcomes
        .map((outcome) => outcome.decision)
        .filter((decision): decision is Decision => Boolean(decision)),
      revisions: outcomes.map((outcome) => outcome.revision),
      receiptIds: outcomes.map((outcome) => outcome.receiptId),
    },
  };
}

function parseCsv(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBindings(value: string | undefined): Map<string, string> {
  return new Map(
    parseCsv(value)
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
}

export function captureStoreFixtures(
  store: PlatformStore,
  mode: CliMode,
  seed?: FixtureSeed,
): unknown {
  const bundles = store.listReceipts().map((receipt) => receipt.evidenceBundle);
  return {
    mode,
    generatedAt: FIXTURE_TIMESTAMP,
    bundles,
    fixtureBundleId: seed?.bundle.id,
  };
}

export async function createCliDependencies(
  options: CliRuntimeOptions = {},
): Promise<CliDependencies> {
  const env = options.env ?? process.env;
  const mode = resolveCliMode(env, options.mode);
  const store =
    options.store ??
    new PlatformStore({
      path:
        mode === "fixture"
          ? ":memory:"
          : resolveDatabasePath(env as NodeJS.ProcessEnv),
    });
  const seed = mode === "fixture" ? seedFixtureStore(store) : undefined;
  const evaluator = options.evaluator ?? backendReplayEvaluator;
  const replay = options.replay ?? new ReplayService(store, evaluator);
  const rpc =
    options.rpc ?? (mode === "fixture" ? createFixtureRpc(store) : undefined);
  const memo =
    options.memo ??
    new MemoService(rpc, options.submitter, DEFAULT_EXPLORER_BASE_URL, {
      cluster: env.SOLANA_CLUSTER,
    });
  const verify = () => checkStore(store, replay, mode);
  const check =
    options.check ??
    (mode === "fixture"
      ? () => runFixtureCycle(store)
      : () => runLiveCycle(store, env));
  const captureFixtures =
    options.captureFixtures ?? (() => captureStoreFixtures(store, mode, seed));

  return {
    store,
    mode,
    check,
    verify,
    replay,
    memo,
    captureFixtures,
    env,
  };
}
