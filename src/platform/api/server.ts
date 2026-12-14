import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import { OutboxService } from "../outbox/service";
import { PlatformStore } from "../db/store";
import {
  buildOpenApiJson,
  LLMS_TXT,
  OPENAPI_YAML,
  renderSwaggerHtml,
} from "./docs";
import {
  decisionFromEngine,
  enqueuePolicyCycle,
  PolicyEngineError,
  resolveCycleOutcome,
  runtimeStateForPolicy,
  validateEngineResult,
} from "../engine/cycle";
import {
  canonicalize,
  Decision,
  FeedRevision,
  Observation,
  Policy,
  PolicyEngine,
  Receipt,
} from "../types";
import {
  normalizeObservationInput,
  normalizeObservationList,
  normalizePolicyInput,
  PolicyInputError,
  serializeDecision,
  serializeLineage,
  serializePolicy,
  serializeReceipt,
  serializeRevision,
} from "./serialization";
import { verifyPolicySignature } from "./signature";
import { RevisionBroadcaster } from "./sse";
import { signerMatchesBinding } from "../../runtime/admission";
import { BILLING_PLAN_LIST, USDC_MAINNET_MINT } from "../billing/plans";
import { BillingError, BillingService } from "../billing/service";

const ALLOWED_BROWSER_RPC_METHODS = new Set([
  "getLatestBlockhash",
  "getTokenAccountBalance",
  "sendTransaction",
  "getSignatureStatuses",
  "getFeeForMessage",
  "getAccountInfo",
]);

export type RequestHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => void | Promise<void>;

export interface ApiLogger {
  error(message: string): void;
}

export interface ProviderHealthStatus {
  enabled: boolean;
  name: "coingecko";
}

export interface ApiServerOptions {
  /** Defaults to a new service bound to the same store. */
  outbox?: OutboxService;
  /** Backend policy engine adapter. Simulation and admin cycle are disabled without it. */
  engine?: PolicyEngine;
  /** Required for POST /admin/cycle. When absent the route is disabled. */
  adminToken?: string;
  allowFixtureSigner?: boolean;
  fixtureSignerSecret?: string;
  /** Health hint for the local/demo fixture signer. */
  fixtureOnly?: boolean;
  frontendAvailable?: boolean;
  providerStatus?: () => ProviderHealthStatus;
  now?: () => Date;
  idFactory?: () => string;
  heartbeatMs?: number;
  fallback?: RequestHandler;
  maxBodyBytes?: number;
  logger?: ApiLogger;
  admittedPolicySigners?: ReadonlyMap<string, string>;
  maxPolicies?: number;
  billing?: BillingService;
  treasuryWallet?: string;
  solanaRpcUrl?: string;
}

export interface ApiServer extends Server {
  shutdown(): Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly allow?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const defaultLogger: ApiLogger = {
  error: (message) => console.error(`[api] ${message}`),
};

export function createApiServer(
  store: PlatformStore,
  options: ApiServerOptions = {},
): ApiServer {
  const outbox = options.outbox ?? new OutboxService(store);
  const broadcaster = new RevisionBroadcaster(options.heartbeatMs ?? 20_000);
  const logger = options.logger ?? defaultLogger;
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const maxPolicies = Math.max(1, options.maxPolicies ?? 256);
  const now = (): Date => options.now?.() ?? new Date();
  const nextId = options.idFactory ?? (() => randomUUID());
  const solanaRpcUrl =
    options.solanaRpcUrl ??
    process.env.SOLANA_RPC_URL ??
    process.env.HELIUS_RPC_URL;
  const billing =
    options.billing ??
    new BillingService(store.rawDatabase(), {
      treasuryWallet:
        options.treasuryWallet ?? process.env.STEWARD_TREASURY_WALLET,
      solanaRpcUrl,
      now,
    });
  const unsubscribe = store.subscribeRevisions((revision) =>
    broadcaster.broadcast(revision),
  );
  const externalRevisionPoll = setInterval(() => {
    try {
      store.pollExternalRevisions();
    } catch (error) {
      logger.error(`external revision poll failed: ${messageOf(error)}`);
    }
  }, 250);
  externalRevisionPoll.unref?.();

  const server = createServer((request, response) => {
    void route(request, response).catch((error: unknown) => {
      handleRouteError(error, response, logger);
    });
  }) as ApiServer;

  async function route(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    response.setHeader("x-content-type-options", "nosniff");
    const method = (request.method ?? "GET").toUpperCase();
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      sendError(request, response, 400, "invalid request URL");
      return;
    }
    const pathname = url.pathname;
    const parts = pathname.split("/").filter(Boolean).map(decodeSegment);

    if (!isApiPath(pathname)) {
      if (options.fallback) {
        await options.fallback(request, response);
        return;
      }
      sendError(request, response, 404, "not found");
      return;
    }

    if (pathname === "/health") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      if (method === "HEAD" && !isMethodAllowed(method, ["GET", "HEAD"]))
        return;
      sendJson(request, response, 200, health());
      return;
    }

    if (pathname === "/openapi.yaml") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendText(
        request,
        response,
        200,
        "text/yaml; charset=utf-8",
        OPENAPI_YAML,
      );
      return;
    }

    if (pathname === "/llms.txt") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendText(request, response, 200, "text/plain; charset=utf-8", LLMS_TXT);
      return;
    }

    if (pathname === "/api/docs") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendText(
        request,
        response,
        200,
        "text/html; charset=utf-8",
        renderSwaggerHtml(),
      );
      return;
    }

    if (pathname === "/api/docs/json") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendJson(request, response, 200, buildOpenApiJson());
      return;
    }

    if (pathname === "/stream") {
      requireMethod(request, response, method, ["GET"]);
      if (
        !broadcaster.add("*", request, response, () =>
          store
            .listPolicies()
            .map((policy) => store.currentRevision(policy.id))
            .filter((revision): revision is FeedRevision => Boolean(revision)),
        )
      ) {
        sendError(request, response, 503, "SSE connection limit reached");
      }
      return;
    }

    if (parts[0] === "policies") {
      if (!applyOptionalApiKeyMetering(request, response, pathname)) return;
      await handlePolicies(request, response, method, url, parts);
      return;
    }

    if (parts[0] === "feed" && parts[1]) {
      if (!applyOptionalApiKeyMetering(request, response, pathname)) return;
      await handleFeed(request, response, method, url, parts);
      return;
    }

    if (parts[0] === "receipt" && parts[1]) {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      if (!applyOptionalApiKeyMetering(request, response, pathname)) return;
      const id = parts[1];
      let receipt: Receipt | undefined;
      if (id === "latest") {
        const policyId = url.searchParams.get("policyId")?.trim();
        if (policyId) {
          const rev = store.currentRevision(policyId);
          receipt =
            (rev
              ? (store.getReceiptByDecision(rev.decisionId) ??
                store.getReceipt(`receipt:${rev.decisionId}`))
              : undefined) ??
            store
              .listReceipts()
              .filter((item) => item.policyId === policyId)
              .at(-1);
        } else {
          receipt = store.listReceipts().at(-1);
        }
      } else {
        receipt =
          store.getReceipt(id) ??
          store.getReceipt(`receipt:${id}`) ??
          store.getReceiptByDecision(id);
      }
      if (!receipt) {
        sendError(request, response, 404, "receipt not found");
        return;
      }
      sendJson(request, response, 200, serializeReceipt(receipt));
      return;
    }

    if (parts[0] === "lineage" && parts[1]) {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      if (!applyOptionalApiKeyMetering(request, response, pathname)) return;
      handleLineage(request, response, parts[1]);
      return;
    }

    if (pathname === "/admin/cycle") {
      await handleAdminCycle(request, response, method);
      return;
    }

    if (
      pathname.startsWith("/api/billing/") ||
      pathname.startsWith("/api/dashboard/")
    ) {
      await handleBillingApi(request, response, method, pathname, parts);
      return;
    }

    sendError(request, response, 404, "not found");
  }

  async function handlePolicies(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
    url: URL,
    parts: string[],
  ): Promise<void> {
    if (parts.length === 1) {
      if (method === "GET" || method === "HEAD") {
        sendJson(
          request,
          response,
          200,
          store.listPolicies().map(serializePolicy),
        );
        return;
      }
      if (method === "POST") {
        await createPolicy(request, response);
        return;
      }
      methodNotAllowed(request, response, ["GET", "HEAD", "POST"]);
      return;
    }

    const policyId = parts[1];
    if (parts.length === 2) {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      const policy = store.getPolicy(policyId);
      if (!policy) {
        sendError(request, response, 404, "policy not found");
        return;
      }
      sendJson(request, response, 200, serializePolicy(policy));
      return;
    }

    if (parts.length === 3 && parts[2] === "versions") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendJson(
        request,
        response,
        200,
        store.getPolicyVersions(policyId).map(serializePolicy),
      );
      return;
    }

    if (parts.length === 3 && parts[2] === "simulate") {
      // POST is the documented operator method; GET is also accepted because
      // the existing console issues a safe, body-free dry-run request.
      if (method !== "POST" && method !== "GET" && method !== "HEAD") {
        methodNotAllowed(request, response, ["GET", "HEAD", "POST"]);
        return;
      }
      await simulate(request, response, policyId, url, method);
      return;
    }

    sendError(request, response, 404, "not found");
  }

  async function createPolicy(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const body = await readJsonBody(request, maxBodyBytes);
    const wrapped =
      isRecord(body) && isRecord(body.policy) ? body.policy : body;
    const policy = normalizePolicyInput(wrapped);

    if (
      !verifyPolicySignature(policy, {
        allowFixtureSigner: options.allowFixtureSigner,
        fixtureSignerSecret: options.fixtureSignerSecret,
      })
    ) {
      sendError(request, response, 401, "policy signature is not valid");
      return;
    }

    const current = store.getPolicy(policy.id);
    if (current) {
      if (policy.signerPublicKey !== current.signerPublicKey) {
        sendError(
          request,
          response,
          403,
          "an existing policy must be updated by the same signer; signer rotation requires an explicit operator migration",
        );
        return;
      }
      if (
        policy.version === current.version &&
        canonicalize(policy) === canonicalize(current)
      ) {
        sendJson(request, response, 200, serializePolicy(current));
        return;
      }
      if (policy.version !== current.version + 1) {
        sendError(
          request,
          response,
          409,
          `policy version must be ${current.version + 1} (current retained version ${current.version})`,
        );
        return;
      }
    } else if (policy.version !== 1) {
      sendError(request, response, 409, "a new policy must start at version 1");
      return;
    }
    const expectedSigner = options.admittedPolicySigners?.get(policy.id);
    if (
      !current &&
      expectedSigner &&
      !signerMatchesBinding(policy.signerPublicKey, expectedSigner)
    ) {
      sendError(
        request,
        response,
        403,
        "policy signer is not the operator-admitted signer for this policy ID",
      );
      return;
    }
    if (!current && !expectedSigner && store.counts().policies >= maxPolicies) {
      sendError(request, response, 503, "policy registration capacity reached");
      return;
    }

    const timestamp = now();
    store.transaction(() => {
      store.putPolicy(policy);
      if (current) {
        // A signed policy update invalidates the previously approved pool until
        // fresh evidence is evaluated against the new version. This prevents a
        // live revision from outliving the policy that authorized it.
        const decision: Decision = {
          id: `policy-update:${policy.id}:v${policy.version}:${nextId()}`,
          policyId: policy.id,
          action: "hold",
          kind: "policy-invalidation",
          reason: `Policy version ${policy.version} retained; awaiting fresh corroborated evidence`,
          evidencePointers: [],
          observationIds: [],
          timestamp: timestamp.toISOString(),
          policyVersion: policy.version,
        };
        outbox.enqueue(decision, {
          id: `bundle:${decision.id}`,
          policy,
          observations: [],
          decision,
        });
        const drained = outbox.drain(now().toISOString(), policy.id);
        if (drained.errors.length > 0) {
          throw new Error(
            `policy update could not invalidate the feed: ${drained.errors[0].error}`,
          );
        }
      }
    });
    sendJson(request, response, current ? 200 : 201, serializePolicy(policy));
  }

  async function simulate(
    request: IncomingMessage,
    response: ServerResponse,
    policyId: string,
    url: URL,
    method: string,
  ): Promise<void> {
    const policy = store.getPolicy(policyId);
    if (!policy) {
      sendError(request, response, 404, "policy not found");
      return;
    }
    if (!options.engine) {
      sendError(request, response, 503, "policy engine is not configured");
      return;
    }

    const supplied =
      method === "POST"
        ? await readOptionalJson(request, maxBodyBytes)
        : undefined;
    let rawObservations: unknown;
    const queryObservation = url.searchParams.get("observation");
    if (queryObservation) {
      rawObservations = [
        parseJsonText(queryObservation, "observation query parameter"),
      ];
    } else if (isRecord(supplied)) {
      rawObservations =
        supplied.observations ??
        (supplied.observation ? [supplied.observation] : supplied);
    } else {
      rawObservations = supplied;
    }
    if (rawObservations === undefined || rawObservations === null) {
      throw new HttpError(400, "observation is required");
    }

    const timestamp = now();
    const observations = Array.isArray(rawObservations)
      ? normalizeObservationList(rawObservations, { policyId, now: timestamp })
      : [
          normalizeObservationInput(rawObservations, {
            policyId,
            now: timestamp,
          }),
        ];
    const state = runtimeStateForPolicy(store, policy);
    const result = validateEngineResult(
      options.engine(policy, state, observations, timestamp),
    );
    const decision = decisionFromEngine(
      policyId,
      result,
      timestamp,
      `sim:${policyId}:${nextId()}`,
      policy.version,
    );
    sendJson(request, response, 200, serializeDecision(decision));
  }

  async function handleFeed(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
    url: URL,
    parts: string[],
  ): Promise<void> {
    const policyId = parts[1];
    if (parts.length === 2) {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      const revision = store.currentRevision(policyId);
      if (!revision) {
        sendJson(request, response, 404, {
          error: "feed unavailable",
          message: "no approved revision exists for this policy",
          policyId,
          status: "unavailable",
        });
        return;
      }
      sendJson(request, response, 200, serializeRevision(revision));
      return;
    }

    if (parts.length === 3 && parts[2] === "history") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      const history = store.getHistory(policyId);
      // The operator console consumes Decision[]; `format=full` retains the
      // richer revisions+decisions shape for audit clients.
      if (
        url.searchParams.get("format") === "full" ||
        url.searchParams.get("include") === "revisions"
      ) {
        sendJson(request, response, 200, {
          revisions: history.revisions.map(serializeRevision),
          decisions: history.decisions.map(serializeDecision),
        });
      } else {
        sendJson(
          request,
          response,
          200,
          history.decisions.map(serializeDecision),
        );
      }
      return;
    }

    if (parts.length === 3 && parts[2] === "revisions") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendJson(
        request,
        response,
        200,
        store.listRevisions(policyId).map(serializeRevision),
      );
      return;
    }

    if (
      parts.length === 3 &&
      (parts[2] === "events" || parts[2] === "stream")
    ) {
      requireMethod(request, response, method, ["GET"]);
      if (policyId === "*") {
        sendError(request, response, 404, "feed not found");
        return;
      }
      if (
        !broadcaster.add(policyId, request, response, () => {
          const current = store.currentRevision(policyId);
          return current ? [current] : [];
        })
      ) {
        sendError(request, response, 503, "SSE connection limit reached");
      }
      return;
    }

    sendError(request, response, 404, "not found");
  }

  function handleLineage(
    request: IncomingMessage,
    response: ServerResponse,
    policyId: string,
  ): void {
    const revision = store.currentRevision(policyId);
    if (!revision) {
      sendError(request, response, 404, "lineage not found");
      return;
    }
    const decision = store.getDecision(revision.decisionId);
    const receipt =
      store.getReceiptByDecision(revision.decisionId) ??
      store.getReceipt(`receipt:${revision.decisionId}`);
    const observations = collectObservations(decision, receipt);
    sendJson(
      request,
      response,
      200,
      serializeLineage({ revision, decision, receipt, observations }),
    );
  }

  function collectObservations(
    decision: Decision | undefined,
    receipt: Receipt | undefined,
  ): Observation[] {
    const found = new Map<string, Observation>();
    for (const id of decision?.observationIds ?? []) {
      const observation = store.getObservation(id, decision?.policyId);
      if (observation) found.set(observation.id, observation);
    }
    const bundle = receipt?.evidenceBundle as
      { observations?: Observation[] } | undefined;
    for (const observation of bundle?.observations ?? []) {
      if (observation?.id && !found.has(observation.id))
        found.set(observation.id, observation);
    }
    return [...found.values()];
  }

  async function handleAdminCycle(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
  ): Promise<void> {
    if (method !== "POST") {
      methodNotAllowed(request, response, ["POST"]);
      return;
    }
    requireAdmin(request);
    if (!options.engine) {
      sendError(request, response, 503, "policy engine is not configured");
      return;
    }

    const body = await readJsonBody(request, maxBodyBytes);
    if (!isRecord(body))
      throw new HttpError(400, "request body must be an object");
    const policyId =
      typeof body.policyId === "string" ? body.policyId : undefined;
    const policies = policyId
      ? [store.getPolicy(policyId)]
      : store.listPolicies();
    if (policies.some((policy) => !policy)) {
      sendError(request, response, 404, "policy not found");
      return;
    }
    const selected = policies.filter((policy): policy is Policy =>
      Boolean(policy),
    );
    if (!selected.length)
      throw new HttpError(400, "no policies are registered");
    const rawObservations =
      body.observations ?? (body.observation ? [body.observation] : undefined);
    if (rawObservations === undefined)
      throw new HttpError(400, "observations are required");

    const engine = options.engine;
    const timestamp = now();
    const results: Array<{
      policyId: string;
      decision: ReturnType<typeof serializeDecision>;
      revision: ReturnType<typeof serializeRevision> | null;
      receiptId: string | null;
    }> = [];
    const errors: Array<{ policyId: string; error: string }> = [];
    const enqueued: Decision[] = [];

    for (const policy of selected) {
      try {
        const observations = Array.isArray(rawObservations)
          ? normalizeObservationList(rawObservations, {
              policyId: policy.id,
              now: timestamp,
            })
          : [
              normalizeObservationInput(rawObservations, {
                policyId: policy.id,
                now: timestamp,
              }),
            ];
        const cycle = enqueuePolicyCycle(
          {
            store,
            outbox,
            engine,
            now: () => timestamp,
            idFactory: nextId,
          },
          policy,
          observations,
          timestamp,
        );
        const decision = cycle.decision;
        enqueued.push(decision);
        results.push({
          policyId: policy.id,
          decision: serializeDecision(decision),
          revision: null,
          receiptId: null,
        });
      } catch (error) {
        errors.push({ policyId: policy.id, error: messageOf(error) });
      }
    }

    const drained = outbox.drain(now().toISOString());
    for (const result of results) {
      const decision = enqueued.find((item) => item.id === result.decision.id);
      if (!decision) continue;
      const outcome = resolveCycleOutcome(store, decision);
      result.revision = outcome.revision
        ? serializeRevision(outcome.revision)
        : null;
      result.receiptId = outcome.receiptId;
    }

    sendJson(request, response, 200, {
      ok: errors.length === 0 && drained.errors.length === 0,
      results,
      drain: {
        processed: drained.processed,
        applied: drained.applied,
        skipped: drained.skipped,
        errors: drained.errors,
      },
      errors,
    });
  }

  function health(): Record<string, unknown> {
    let databaseOk = false;
    try {
      databaseOk = store.ping();
    } catch {
      databaseOk = false;
    }
    return {
      ok: databaseOk,
      status: databaseOk ? "ok" : "degraded",
      fixtureOnly: Boolean(options.fixtureOnly),
      frontend: options.frontendAvailable ?? null,
      version: "0.1.0",
      uptimeSeconds: Math.floor(process.uptime()),
      database: { ok: databaseOk, engine: "sqlite" },
      counts: databaseOk ? store.counts() : undefined,
      provider: options.providerStatus?.() ?? {
        enabled: false,
        name: "coingecko",
      },
      timestamp: now().toISOString(),
    };
  }

  function requireAdmin(request: IncomingMessage): void {
    const configured = options.adminToken?.trim();
    if (!configured) throw new HttpError(503, "admin cycle is disabled");
    const authorization = request.headers.authorization;
    const bearer = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : undefined;
    const header = request.headers["x-admin-token"];
    const supplied = bearer ?? (Array.isArray(header) ? header[0] : header);
    if (
      typeof supplied !== "string" ||
      !constantTimeEqual(supplied, configured)
    ) {
      throw new HttpError(401, "admin authorization is required");
    }
  }

  function bearerToken(request: IncomingMessage): string | undefined {
    const authorization = request.headers.authorization;
    return authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : undefined;
  }

  function applyOptionalApiKeyMetering(
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string,
  ): boolean {
    const rawHeader = request.headers["x-api-key"];
    const supplied =
      (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) ??
      (() => {
        const token = bearerToken(request);
        return token?.startsWith("stwd_live_") ? token : undefined;
      })();
    if (!supplied || !supplied.trim()) return true;
    const result = billing.meterApiKey(supplied, pathname);
    for (const [header, value] of Object.entries(result.headers)) {
      response.setHeader(header, value);
    }
    if (!result.ok) {
      sendError(
        request,
        response,
        result.status,
        result.error ?? "API key authorization failed",
      );
      return false;
    }
    return true;
  }

  function requireDashboardWallet(request: IncomingMessage): string {
    const header = request.headers["x-steward-session"];
    const sessionHeader = Array.isArray(header) ? header[0] : header;
    return billing.authenticateSession(sessionHeader ?? bearerToken(request));
  }

  async function handleBillingApi(
    request: IncomingMessage,
    response: ServerResponse,
    method: string,
    pathname: string,
    parts: string[],
  ): Promise<void> {
    if (pathname === "/api/billing/plans") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      sendJson(request, response, 200, {
        plans: BILLING_PLAN_LIST,
        treasuryWallet: billing.getTreasuryWallet(),
        usdcMint: USDC_MAINNET_MINT,
        usdcVerificationConfigured: billing.isUsdcVerificationEnabled(),
      });
      return;
    }

    if (pathname === "/api/dashboard/challenge") {
      requireMethod(request, response, method, ["POST"]);
      const body = await readJsonBody(request, maxBodyBytes);
      if (!isRecord(body) || typeof body.wallet !== "string") {
        throw new HttpError(400, "wallet is required");
      }
      const host = String(
        request.headers.host || "steward.sieralabs.com",
      ).split(":")[0];
      sendJson(
        request,
        response,
        200,
        billing.createChallenge(body.wallet, host),
      );
      return;
    }

    if (pathname === "/api/dashboard/verify") {
      requireMethod(request, response, method, ["POST"]);
      const body = await readJsonBody(request, maxBodyBytes);
      if (
        !isRecord(body) ||
        typeof body.wallet !== "string" ||
        typeof body.nonce !== "string" ||
        typeof body.signature !== "string"
      ) {
        throw new HttpError(400, "wallet, nonce, and signature are required");
      }
      sendJson(
        request,
        response,
        200,
        billing.verifyChallenge({
          wallet: body.wallet,
          nonce: body.nonce,
          signature: body.signature,
        }),
      );
      return;
    }

    if (pathname === "/api/dashboard/me") {
      requireMethod(request, response, method, ["GET", "HEAD"]);
      const wallet = requireDashboardWallet(request);
      sendJson(request, response, 200, {
        account: billing.getAccountSummary(wallet),
        keys: billing.listApiKeys(wallet),
        orders: billing.listOrders(wallet),
        treasuryWallet: billing.getTreasuryWallet(),
        usdcMint: USDC_MAINNET_MINT,
        usdcVerificationConfigured: billing.isUsdcVerificationEnabled(),
      });
      return;
    }

    if (pathname === "/api/dashboard/trial") {
      requireMethod(request, response, method, ["POST"]);
      const wallet = requireDashboardWallet(request);
      sendJson(request, response, 200, {
        account: billing.activateTrial(wallet),
      });
      return;
    }

    if (pathname === "/api/dashboard/keys") {
      const wallet = requireDashboardWallet(request);
      if (method === "GET" || method === "HEAD") {
        sendJson(request, response, 200, { keys: billing.listApiKeys(wallet) });
        return;
      }
      if (method === "POST") {
        const body = await readOptionalJson(request, maxBodyBytes);
        const label =
          isRecord(body) && typeof body.label === "string"
            ? body.label
            : "default";
        sendJson(request, response, 201, billing.issueApiKey(wallet, label));
        return;
      }
      methodNotAllowed(request, response, ["GET", "HEAD", "POST"]);
      return;
    }

    if (
      parts.length === 4 &&
      parts[0] === "api" &&
      parts[1] === "dashboard" &&
      parts[2] === "keys"
    ) {
      requireMethod(request, response, method, ["DELETE"]);
      const wallet = requireDashboardWallet(request);
      sendJson(request, response, 200, {
        key: billing.revokeApiKey(wallet, parts[3]),
      });
      return;
    }

    if (pathname === "/api/billing/checkout") {
      requireMethod(request, response, method, ["POST"]);
      const wallet = requireDashboardWallet(request);
      const body = await readJsonBody(request, maxBodyBytes);
      if (!isRecord(body)) {
        throw new HttpError(400, "request body must be an object");
      }
      sendJson(
        request,
        response,
        201,
        billing.createUsdcOrder(wallet, body.tier),
      );
      return;
    }

    if (pathname === "/api/billing/confirm") {
      requireMethod(request, response, method, ["POST"]);
      const wallet = requireDashboardWallet(request);
      const body = await readJsonBody(request, maxBodyBytes);
      if (
        !isRecord(body) ||
        typeof body.orderId !== "string" ||
        typeof body.txSignature !== "string"
      ) {
        throw new HttpError(400, "orderId and txSignature are required");
      }
      sendJson(
        request,
        response,
        200,
        await billing.confirmUsdcOrder({
          wallet,
          orderId: body.orderId,
          txSignature: body.txSignature,
        }),
      );
      return;
    }

    if (pathname === "/api/billing/rpc") {
      requireMethod(request, response, method, ["POST"]);
      requireDashboardWallet(request);
      const upstream = solanaRpcUrl?.trim();
      if (!upstream) {
        throw new HttpError(503, "solana RPC proxy is not configured");
      }
      const body = await readJsonBody(request, Math.min(maxBodyBytes, 65_536));
      const rpcItems = Array.isArray(body) ? body : [body];
      if (rpcItems.length === 0 || rpcItems.length > 10) {
        throw new HttpError(400, "RPC batch must contain 1 to 10 requests");
      }
      for (const item of rpcItems) {
        if (
          !isRecord(item) ||
          item.jsonrpc !== "2.0" ||
          typeof item.method !== "string" ||
          !ALLOWED_BROWSER_RPC_METHODS.has(item.method)
        ) {
          throw new HttpError(400, "unsupported Solana RPC method");
        }
      }
      const rpcRes = await fetch(upstream, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const rpcJson = (await rpcRes.json().catch(() => null)) as unknown;
      if (rpcJson === null) {
        throw new HttpError(502, "upstream Solana RPC returned non-JSON body");
      }
      sendJson(request, response, rpcRes.status, rpcJson);
      return;
    }

    sendError(request, response, 404, "not found");
  }

  let shutdownPromise: Promise<void> | undefined;
  server.shutdown = () => {
    shutdownPromise ??= (async () => {
      unsubscribe();
      clearInterval(externalRevisionPoll);
      broadcaster.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
        const force = setTimeout(() => server.closeAllConnections?.(), 1_000);
        force.unref?.();
        server.once("close", () => clearTimeout(force));
      });
    })();
    return shutdownPromise;
  };
  server.on("close", () => {
    unsubscribe();
    clearInterval(externalRevisionPoll);
    broadcaster.close();
  });

  return server;
}

function isApiPath(pathname: string): boolean {
  return (
    pathname === "/health" ||
    pathname === "/openapi.yaml" ||
    pathname === "/llms.txt" ||
    pathname === "/api/docs" ||
    pathname === "/api/docs/json" ||
    pathname === "/stream" ||
    pathname === "/admin/cycle" ||
    pathname === "/policies" ||
    pathname.startsWith("/policies/") ||
    pathname.startsWith("/feed/") ||
    pathname.startsWith("/receipt/") ||
    pathname.startsWith("/lineage/") ||
    pathname.startsWith("/api/billing/") ||
    pathname.startsWith("/api/dashboard/")
  );
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new HttpError(400, "invalid path encoding");
  }
}

function isMethodAllowed(method: string, allowed: string[]): boolean {
  return (
    allowed.includes(method) || (method === "HEAD" && allowed.includes("GET"))
  );
}

function requireMethod(
  request: IncomingMessage,
  response: ServerResponse,
  method: string,
  allowed: string[],
): void {
  if (isMethodAllowed(method, allowed)) return;
  response.setHeader("allow", allowed.join(", "));
  throw new HttpError(405, "method not allowed", allowed.join(", "));
}

function methodNotAllowed(
  request: IncomingMessage,
  response: ServerResponse,
  allowed: string[],
): void {
  response.setHeader("allow", allowed.join(", "));
  sendError(request, response, 405, "method not allowed");
}

function sendJson(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  if ((request.method ?? "GET").toUpperCase() === "HEAD") response.end();
  else response.end(body);
}

function sendText(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  response.writeHead(status, {
    "content-type": contentType,
    "cache-control": "public, max-age=300",
  });
  if ((request.method ?? "GET").toUpperCase() === "HEAD") response.end();
  else response.end(body);
}

function sendError(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  message: string,
): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  sendJson(request, response, status, { error: message, message });
}

async function readJsonBody(
  request: IncomingMessage,
  limit: number,
): Promise<unknown> {
  const contentType = String(
    request.headers["content-type"] ?? "",
  ).toLowerCase();
  if (!contentType.includes("application/json")) {
    throw new HttpError(415, "content-type must be application/json");
  }
  const declared = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declared) && declared > limit)
    throw new HttpError(413, "request body is too large");
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > limit) throw new HttpError(413, "request body is too large");
    chunks.push(buffer);
  }
  if (!total) throw new HttpError(400, "request body is required");
  return parseJsonText(Buffer.concat(chunks).toString("utf8"), "request body");
}

async function readOptionalJson(
  request: IncomingMessage,
  limit: number,
): Promise<unknown> {
  if (request.headers["content-length"] === "0") return undefined;
  if (
    !request.headers["content-length"] &&
    !request.headers["transfer-encoding"]
  )
    return undefined;
  return readJsonBody(request, limit);
}

function parseJsonText(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, `${label} must be valid JSON`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function handleRouteError(
  error: unknown,
  response: ServerResponse,
  logger: ApiLogger,
): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  if (error instanceof HttpError || error instanceof BillingError) {
    if (error instanceof HttpError && error.status === 405 && error.allow)
      response.setHeader("allow", error.allow);
    response.writeHead(error.status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(
      JSON.stringify({ error: error.message, message: error.message }),
    );
    return;
  }
  if (error instanceof PolicyInputError) {
    response.writeHead(400, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(
      JSON.stringify({ error: error.message, message: error.message }),
    );
    return;
  }
  if (error instanceof PolicyEngineError) {
    response.writeHead(502, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(
      JSON.stringify({ error: error.message, message: error.message }),
    );
    return;
  }
  logger.error(`request failed: ${messageOf(error)}`);
  response.writeHead(500, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(
    JSON.stringify({
      error: "internal server error",
      message: "internal server error",
    }),
  );
}
