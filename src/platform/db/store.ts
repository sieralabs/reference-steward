import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  canonicalize,
  Decision,
  EvidenceBundle,
  FeedRevision,
  Observation,
  Policy,
  PolicyRuntimeState,
  Receipt,
  ReceiptAnchor,
} from "../types";
import { migrate } from "./schema";

export const DEFAULT_DATABASE_PATH = "data/reference-steward.sqlite";

export interface PlatformStoreOptions {
  /** SQLite file path, or ':memory:' for isolated tests. */
  path?: string;
}

export interface OutboxEvent {
  id: string;
  eventKey: string;
  decision: Decision;
  bundle: EvidenceBundle;
  appliedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string | null;
  attempts?: number;
  lastError?: string | null;
}

export interface OutboxStats {
  pending: number;
  applied: number;
  rejected: number;
  failed: number;
}

export interface StoreCounts {
  policies: number;
  observations: number;
  decisions: number;
  revisions: number;
  receipts: number;
  pendingOutbox: number;
}

export type RevisionListener = (revision: FeedRevision) => void;

export class PlatformStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformStoreError";
  }
}

export class PolicyVersionConflictError extends PlatformStoreError {
  constructor(policyId: string, version: number) {
    super(
      `Policy ${policyId} version ${version} conflicts with a retained version`,
    );
    this.name = "PolicyVersionConflictError";
  }
}

export class AppendOnlyViolationError extends PlatformStoreError {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} is append-only and cannot be replaced`);
    this.name = "AppendOnlyViolationError";
  }
}

/**
 * Resolves the durable database location. Tests default to an in-memory
 * database so the historical `new PlatformStore()` contract stays isolated;
 * production code passes an explicit path or relies on the durable default.
 */
export function resolveDatabasePath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = env.STEWARD_DB_PATH?.trim();
  if (explicit) return normalizeDatabaseUrl(explicit);
  // Vitest must never inherit a deployment DATABASE_URL and write test rows
  // into a real database. An explicit STEWARD_DB_PATH still wins above.
  if (env.VITEST || env.NODE_ENV === "test") return ":memory:";
  const url = env.DATABASE_URL?.trim();
  if (url) {
    const normalized = normalizeDatabaseUrl(url);
    if (normalized) return normalized;
  }
  return DEFAULT_DATABASE_PATH;
}

function normalizeDatabaseUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed === ":memory:" || trimmed === "file::memory:") return ":memory:";
  if (trimmed.startsWith("file:"))
    return trimmed.slice("file:".length) || DEFAULT_DATABASE_PATH;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return DEFAULT_DATABASE_PATH;
  return trimmed;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function parseRow<T>(row: { body: string }): T {
  return JSON.parse(row.body) as T;
}

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalize(left) === canonicalize(right);
}

/**
 * SQLite-backed platform store. The public method surface intentionally keeps
 * the original PlatformStore contract used by the CLI, SDK, replay service and
 * tests, while every write is durable and transactional.
 */
export class PlatformStore {
  private readonly db: Database.Database;
  readonly databasePath: string;
  private transactionDepth = 0;
  private pendingRevisions: FeedRevision[] = [];
  private readonly listeners = new Set<RevisionListener>();
  private readonly seenRevisions = new Map<string, number>();
  private closed = false;

  constructor(options: string | PlatformStoreOptions = {}) {
    const requested = typeof options === "string" ? options : options.path;
    this.databasePath = requested?.trim() || resolveDatabasePath();
    if (this.databasePath !== ":memory:") {
      mkdirSync(dirname(resolve(this.databasePath)), { recursive: true });
    }
    this.db = new Database(this.databasePath);
    // WAL keeps readers (API/SSE) from blocking the single writer. Foreign key
    // enforcement is explicit because SQLite defaults it off.
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("synchronous = NORMAL");
    this.db.pragma("busy_timeout = 5000");
    migrate(this.db);
    for (const row of this.db
      .prepare(
        "SELECT policy_id, COALESCE(MAX(revision), 0) AS revision FROM feed_revisions GROUP BY policy_id",
      )
      .all() as Array<{ policy_id: string; revision: number }>) {
      this.seenRevisions.set(row.policy_id, Number(row.revision));
    }
  }

  // ---------------------------------------------------------------------------
  // Transactions and revision events
  // ---------------------------------------------------------------------------

  /**
   * Runs `fn` in a real SQLite transaction. Nested calls use savepoints so
   * callers can compose store operations without accidentally committing an
   * inner unit of work. Revision listeners fire only after the outermost
   * transaction commits.
   */
  transaction<T>(fn: () => T): T {
    this.assertOpen();
    if (this.transactionDepth > 0) {
      const depth = this.transactionDepth;
      const savepoint = `steward_sp_${depth}`;
      const mark = this.pendingRevisions.length;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.transactionDepth = depth + 1;
      try {
        const result = fn();
        this.db.exec(`RELEASE ${savepoint}`);
        this.transactionDepth = depth;
        return result;
      } catch (error) {
        try {
          this.db.exec(`ROLLBACK TO ${savepoint}`);
          this.db.exec(`RELEASE ${savepoint}`);
        } catch {
          // Preserve the original error; the outer transaction will roll back.
        }
        this.transactionDepth = depth;
        this.pendingRevisions.length = mark;
        throw error;
      }
    }

    this.db.exec("BEGIN IMMEDIATE");
    this.transactionDepth = 1;
    const mark = this.pendingRevisions.length;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      this.transactionDepth = 0;
      this.flushRevisionEvents();
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // The connection may already have rolled back after a fatal error.
      }
      this.transactionDepth = 0;
      this.pendingRevisions.length = mark;
      throw error;
    }
  }

  subscribeRevisions(listener: RevisionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private flushRevisionEvents(): void {
    if (!this.pendingRevisions.length) return;
    const policies = new Set(
      this.pendingRevisions.map((revision) => revision.policyId),
    );
    this.pendingRevisions = [];

    // A different SQLite connection (for example, the CLI) may have committed
    // an earlier revision since our last poll. Re-read the durable high-water
    // range before publishing local events so a local revision cannot advance
    // `seenRevisions` past an unseen external revision.
    for (const policyId of policies) {
      const seen = this.seenRevisions.get(policyId) ?? 0;
      const rows = this.db
        .prepare(
          "SELECT body FROM feed_revisions WHERE policy_id = ? AND revision > ? ORDER BY revision",
        )
        .all(policyId, seen) as Array<{ body: string }>;
      for (const row of rows) this.notifyRevision(parseRow<FeedRevision>(row));
    }
  }

  private notifyRevision(revision: FeedRevision): void {
    this.seenRevisions.set(revision.policyId, revision.revision);
    for (const listener of [...this.listeners]) {
      try {
        listener(clone(revision));
      } catch {
        // A broken subscriber must never roll back committed feed state.
      }
    }
  }

  /** Delivers revisions committed by another SQLite connection. */
  pollExternalRevisions(): number {
    let delivered = 0;
    // Discover policy keys from the covering index, then use the composite
    // policy/revision index for each high-water mark. This avoids reparsing
    // the complete append-only revisions table on every API poll.
    const policies = this.db
      .prepare("SELECT DISTINCT policy_id FROM feed_revisions")
      .all() as Array<{ policy_id: string }>;
    for (const { policy_id: policyId } of policies) {
      const seen = this.seenRevisions.get(policyId) ?? 0;
      const rows = this.db
        .prepare(
          "SELECT body FROM feed_revisions WHERE policy_id = ? AND revision > ? ORDER BY revision",
        )
        .all(policyId, seen) as Array<{ body: string }>;
      for (const row of rows) {
        const revision = parseRow<FeedRevision>(row);
        delivered += 1;
        this.notifyRevision(revision);
      }
    }
    return delivered;
  }

  // ---------------------------------------------------------------------------
  // Policies and retained versions
  // ---------------------------------------------------------------------------

  putPolicy(policy: Policy): void {
    if (!policy?.id) throw new PlatformStoreError("Policy id is required");
    if (!Number.isInteger(policy.version) || policy.version < 1) {
      throw new PlatformStoreError("Policy version must be a positive integer");
    }
    this.transaction(() => {
      const current = this.getPolicyRow(policy.id);
      if (current) {
        const existing = parseRow<Policy>(current);
        if (policy.version < existing.version) {
          throw new PolicyVersionConflictError(policy.id, policy.version);
        }
        if (policy.version === existing.version) {
          if (!sameJson(existing, policy))
            throw new PolicyVersionConflictError(policy.id, policy.version);
          this.retainPolicyVersion(policy);
          return;
        }
      }
      const now = new Date().toISOString();
      const body = JSON.stringify(policy);
      if (current) {
        this.db
          .prepare(
            "UPDATE policies SET body = ?, version = ?, updated_at = ? WHERE id = ?",
          )
          .run(body, policy.version, now, policy.id);
      } else {
        this.db
          .prepare(
            "INSERT INTO policies(id, body, version, updated_at) VALUES (?, ?, ?, ?)",
          )
          .run(policy.id, body, policy.version, now);
      }
      this.retainPolicyVersion(policy);
    });
  }

  private retainPolicyVersion(policy: Policy): void {
    const existing = this.db
      .prepare(
        "SELECT body FROM policy_versions WHERE policy_id = ? AND version = ?",
      )
      .get(policy.id, policy.version) as { body: string } | undefined;
    if (existing) {
      if (!sameJson(parseRow<Policy>(existing), policy)) {
        throw new PolicyVersionConflictError(policy.id, policy.version);
      }
      return;
    }
    this.db
      .prepare(
        "INSERT INTO policy_versions(policy_id, version, body, signature, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        policy.id,
        policy.version,
        JSON.stringify(policy),
        policy.signature ?? null,
        new Date().toISOString(),
      );
  }

  private getPolicyRow(
    id: string,
  ): { body: string; version: number } | undefined {
    return this.db
      .prepare("SELECT body, version FROM policies WHERE id = ?")
      .get(id) as { body: string; version: number } | undefined;
  }

  getPolicy(id: string): Policy | undefined {
    const row = this.getPolicyRow(id);
    return row && clone(parseRow<Policy>(row));
  }

  listPolicies(): Policy[] {
    const rows = this.db
      .prepare("SELECT body FROM policies ORDER BY id")
      .all() as Array<{ body: string }>;
    return rows.map((row) => clone(parseRow<Policy>(row)));
  }

  getPolicyVersions(policyId: string): Policy[] {
    const rows = this.db
      .prepare(
        "SELECT body FROM policy_versions WHERE policy_id = ? ORDER BY version",
      )
      .all(policyId) as Array<{ body: string }>;
    return rows.map((row) => clone(parseRow<Policy>(row)));
  }

  getPolicyVersion(policyId: string, version: number): Policy | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM policy_versions WHERE policy_id = ? AND version = ?",
      )
      .get(policyId, version) as { body: string } | undefined;
    return row && clone(parseRow<Policy>(row));
  }

  // ---------------------------------------------------------------------------
  // Append-only evidence
  // ---------------------------------------------------------------------------

  putObservation(observation: Observation): boolean {
    if (!observation?.id)
      throw new PlatformStoreError("Observation id is required");
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO observations(id, policy_id, body, fetched_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        observation.id,
        observation.policyId ?? "",
        JSON.stringify(observation),
        observation.fetchedAt || new Date().toISOString(),
      );
    if (result.changes > 0) return true;
    const existing = this.getObservation(observation.id, observation.policyId);
    if (existing && !sameJson(existing, observation)) {
      throw new AppendOnlyViolationError("Observation", observation.id);
    }
    return false;
  }

  getObservation(id: string, policyId?: string): Observation | undefined {
    const row = policyId
      ? (this.db
          .prepare(
            "SELECT body FROM observations WHERE id = ? AND policy_id = ?",
          )
          .get(id, policyId) as { body: string } | undefined)
      : (this.db
          .prepare(
            "SELECT body FROM observations WHERE id = ? ORDER BY policy_id LIMIT 1",
          )
          .get(id) as { body: string } | undefined);
    return row && clone(parseRow<Observation>(row));
  }

  listObservations(policyId?: string): Observation[] {
    const rows = (
      policyId
        ? this.db
            .prepare(
              "SELECT body FROM observations WHERE policy_id = ? ORDER BY fetched_at",
            )
            .all(policyId)
        : this.db
            .prepare("SELECT body FROM observations ORDER BY fetched_at")
            .all()
    ) as Array<{ body: string }>;
    return rows.map((row) => clone(parseRow<Observation>(row)));
  }

  putDecision(decision: Decision): boolean {
    if (!decision?.id) throw new PlatformStoreError("Decision id is required");
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO decisions(id, policy_id, body, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        decision.id,
        decision.policyId ?? "",
        JSON.stringify(decision),
        decision.timestamp || new Date().toISOString(),
      );
    if (result.changes > 0) return true;
    const existing = this.getDecision(decision.id);
    if (existing && !sameJson(existing, decision)) {
      throw new AppendOnlyViolationError("Decision", decision.id);
    }
    return false;
  }

  getDecision(id: string): Decision | undefined {
    const row = this.db
      .prepare("SELECT body FROM decisions WHERE id = ?")
      .get(id) as { body: string } | undefined;
    return row && clone(parseRow<Decision>(row));
  }

  listDecisions(policyId: string): Decision[] {
    const rows = this.db
      .prepare(
        "SELECT body FROM decisions WHERE policy_id = ? ORDER BY created_at, rowid",
      )
      .all(policyId) as Array<{ body: string }>;
    return rows.map((row) => clone(parseRow<Decision>(row)));
  }

  // ---------------------------------------------------------------------------
  // Monotonic feed revisions
  // ---------------------------------------------------------------------------

  appendRevision(
    revision: Omit<FeedRevision, "revision">,
    sign?: (revision: FeedRevision) => string,
  ): FeedRevision {
    return this.transaction(() =>
      this.appendRevisionInTransaction(revision, sign),
    );
  }

  private appendRevisionInTransaction(
    revision: Omit<FeedRevision, "revision">,
    sign?: (revision: FeedRevision) => string,
  ): FeedRevision {
    if (!revision.policyId)
      throw new PlatformStoreError("Revision policy id is required");
    if (revision.decisionId) {
      const existing = this.getRevisionByDecision(revision.decisionId);
      if (existing) {
        if (existing.evidenceHash !== revision.evidenceHash) {
          throw new AppendOnlyViolationError(
            "Revision for decision",
            revision.decisionId,
          );
        }
        return existing;
      }
    }
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(revision), 0) AS revision FROM feed_revisions WHERE policy_id = ?",
      )
      .get(revision.policyId) as { revision: number };
    const next = Number(row.revision) + 1;
    const unsigned: FeedRevision = { ...revision, revision: next };
    const signature = sign ? sign(unsigned) : unsigned.signature;
    const value: FeedRevision =
      signature !== undefined ? { ...unsigned, signature } : unsigned;
    this.db
      .prepare(
        "INSERT INTO feed_revisions(policy_id, revision, body, created_at, decision_id) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        value.policyId,
        value.revision,
        JSON.stringify(value),
        value.timestamp || new Date().toISOString(),
        value.decisionId,
      );
    this.pendingRevisions.push(clone(value));
    return value;
  }

  getRevision(policyId: string, revision: number): FeedRevision | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM feed_revisions WHERE policy_id = ? AND revision = ?",
      )
      .get(policyId, revision) as { body: string } | undefined;
    return row && clone(parseRow<FeedRevision>(row));
  }

  getRevisionByDecision(decisionId: string): FeedRevision | undefined {
    const row = this.db
      .prepare("SELECT body FROM feed_revisions WHERE decision_id = ?")
      .get(decisionId) as { body: string } | undefined;
    return row && clone(parseRow<FeedRevision>(row));
  }

  currentRevision(policyId: string): FeedRevision | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM feed_revisions WHERE policy_id = ? ORDER BY revision DESC LIMIT 1",
      )
      .get(policyId) as { body: string } | undefined;
    return row && clone(parseRow<FeedRevision>(row));
  }

  listRevisions(policyId: string): FeedRevision[] {
    const rows = this.db
      .prepare(
        "SELECT body FROM feed_revisions WHERE policy_id = ? ORDER BY revision",
      )
      .all(policyId) as Array<{ body: string }>;
    return rows.map((row) => clone(parseRow<FeedRevision>(row)));
  }

  getHistory(policyId: string): {
    revisions: FeedRevision[];
    decisions: Decision[];
  } {
    return {
      revisions: this.listRevisions(policyId),
      decisions: this.listDecisions(policyId),
    };
  }

  // ---------------------------------------------------------------------------
  // Receipts
  // ---------------------------------------------------------------------------

  putReceipt(receipt: Receipt): void {
    if (!receipt?.id) throw new PlatformStoreError("Receipt id is required");
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO receipts(id, policy_id, decision_id, body, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        receipt.id,
        receipt.policyId ?? "",
        receipt.decisionId ?? "",
        JSON.stringify(receipt),
        receipt.createdAt || new Date().toISOString(),
      );
    if (result.changes > 0) return;
    const existing = this.getRawReceipt(receipt.id);
    if (existing && !sameJson(existing, receipt)) {
      throw new AppendOnlyViolationError("Receipt", receipt.id);
    }
    const byDecision = this.getRawReceiptByDecision(receipt.decisionId);
    if (byDecision && byDecision.id !== receipt.id) {
      throw new AppendOnlyViolationError(
        "Receipt for decision",
        receipt.decisionId,
      );
    }
    if (byDecision && !sameJson(byDecision, receipt)) {
      throw new AppendOnlyViolationError(
        "Receipt for decision",
        receipt.decisionId,
      );
    }
  }

  private getRawReceipt(id: string): Receipt | undefined {
    const row = this.db
      .prepare("SELECT body FROM receipts WHERE id = ?")
      .get(id) as { body: string } | undefined;
    return row && clone(parseRow<Receipt>(row));
  }

  private getRawReceiptByDecision(decisionId: string): Receipt | undefined {
    const row = this.db
      .prepare("SELECT body FROM receipts WHERE decision_id = ?")
      .get(decisionId) as { body: string } | undefined;
    return row && clone(parseRow<Receipt>(row));
  }

  private withReceiptAnchor(receipt: Receipt): Receipt {
    const anchor = this.getReceiptAnchor(receipt.id);
    if (!anchor) return receipt;
    return {
      ...receipt,
      memoSignature: anchor.memoSignature,
      memoStatus: anchor.memoStatus,
      explorerUrl: anchor.explorerUrl,
    };
  }

  putReceiptAnchor(anchor: ReceiptAnchor): void {
    if (!anchor?.receiptId) {
      throw new PlatformStoreError("Receipt anchor id is required");
    }
    this.db
      .prepare(
        `INSERT INTO receipt_anchors(
          receipt_id, memo_signature, memo_status, explorer_url, slot, verified_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(receipt_id) DO UPDATE SET
          memo_signature = excluded.memo_signature,
          memo_status = excluded.memo_status,
          explorer_url = excluded.explorer_url,
          slot = COALESCE(excluded.slot, receipt_anchors.slot),
          verified_at = COALESCE(excluded.verified_at, receipt_anchors.verified_at),
          updated_at = excluded.updated_at`,
      )
      .run(
        anchor.receiptId,
        anchor.memoSignature,
        anchor.memoStatus,
        anchor.explorerUrl,
        anchor.slot ?? null,
        anchor.verifiedAt ?? null,
        anchor.updatedAt || new Date().toISOString(),
      );
  }

  getReceiptAnchor(receiptId: string): ReceiptAnchor | undefined {
    const row = this.db
      .prepare(
        `SELECT receipt_id, memo_signature, memo_status, explorer_url, slot, verified_at, updated_at
         FROM receipt_anchors WHERE receipt_id = ?`,
      )
      .get(receiptId) as
      | {
          receipt_id: string;
          memo_signature: string;
          memo_status: Receipt["memoStatus"];
          explorer_url: string;
          slot: number | null;
          verified_at: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return undefined;
    return {
      receiptId: row.receipt_id,
      memoSignature: row.memo_signature,
      memoStatus: row.memo_status,
      explorerUrl: row.explorer_url,
      ...(row.slot !== null ? { slot: row.slot } : {}),
      ...(row.verified_at !== null ? { verifiedAt: row.verified_at } : {}),
      updatedAt: row.updated_at,
    };
  }

  getReceipt(id: string): Receipt | undefined {
    const receipt = this.getRawReceipt(id);
    return receipt ? this.withReceiptAnchor(receipt) : undefined;
  }

  getReceiptByDecision(decisionId: string): Receipt | undefined {
    const receipt = this.getRawReceiptByDecision(decisionId);
    return receipt ? this.withReceiptAnchor(receipt) : undefined;
  }

  listReceipts(): Receipt[] {
    const rows = this.db
      .prepare("SELECT body FROM receipts ORDER BY created_at, rowid")
      .all() as Array<{
      body: string;
    }>;
    return rows.map((row) =>
      this.withReceiptAnchor(clone(parseRow<Receipt>(row))),
    );
  }

  // ---------------------------------------------------------------------------
  // Policy runtime state
  // ---------------------------------------------------------------------------

  getPolicyState(policyId: string): PolicyRuntimeState {
    const row = this.db
      .prepare("SELECT body FROM policy_state WHERE policy_id = ?")
      .get(policyId) as { body: string } | undefined;
    if (!row) {
      return {
        status: "unavailable",
        consecutiveFailures: 0,
        candidateVotes: 0,
      };
    }
    return clone(parseRow<PolicyRuntimeState>(row));
  }

  putPolicyState(policyId: string, state: PolicyRuntimeState): void {
    this.db
      .prepare(
        `INSERT INTO policy_state(policy_id, body, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(policy_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
      )
      .run(policyId, JSON.stringify(state), new Date().toISOString());
  }

  // ---------------------------------------------------------------------------
  // Transactional outbox
  // ---------------------------------------------------------------------------

  enqueue(event: OutboxEvent): boolean {
    if (!event?.id || !event.eventKey || !event.decision?.id) {
      throw new PlatformStoreError(
        "Outbox event id, event key and decision id are required",
      );
    }
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO outbox(id, event_key, body, applied_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        event.id,
        event.eventKey,
        JSON.stringify(event),
        event.appliedAt ?? null,
      );
    if (result.changes > 0) return true;
    const row = this.db
      .prepare("SELECT body FROM outbox WHERE event_key = ?")
      .get(event.eventKey) as { body: string } | undefined;
    if (row) {
      const existing = parseRow<OutboxEvent>(row);
      if (!sameJson(existing, event)) {
        throw new AppendOnlyViolationError("Outbox event", event.eventKey);
      }
      return false;
    }
    throw new PlatformStoreError(`Outbox event ${event.id} already exists`);
  }

  getOutbox(id: string): OutboxEvent | undefined {
    const row = this.db
      .prepare(
        "SELECT body, applied_at, rejected_at, rejection_reason, attempts, last_error FROM outbox WHERE id = ?",
      )
      .get(id) as
      | {
          body: string;
          applied_at: string | null;
          rejected_at: string | null;
          rejection_reason: string | null;
          attempts: number;
          last_error: string | null;
        }
      | undefined;
    if (!row) return undefined;
    const event = parseRow<OutboxEvent>(row);
    return {
      ...clone(event),
      appliedAt: row.applied_at ?? undefined,
      rejectedAt: row.rejected_at ?? undefined,
      rejectionReason: row.rejection_reason,
      attempts: Number(row.attempts ?? 0),
      lastError: row.last_error,
    };
  }

  pendingOutbox(): OutboxEvent[] {
    const rows = this.db
      .prepare(
        "SELECT id, body, attempts, last_error FROM outbox WHERE applied_at IS NULL AND rejected_at IS NULL ORDER BY rowid",
      )
      .all() as Array<{
      id: string;
      body: string;
      attempts: number;
      last_error: string | null;
    }>;
    return rows.map((row) => {
      const event = parseRow<OutboxEvent>(row);
      return {
        ...clone(event),
        attempts: Number(row.attempts ?? 0),
        lastError: row.last_error,
      };
    });
  }

  listOutbox(): OutboxEvent[] {
    const rows = this.db
      .prepare(
        "SELECT id, body, applied_at, rejected_at, rejection_reason, attempts, last_error FROM outbox ORDER BY rowid",
      )
      .all() as Array<{
      id: string;
      body: string;
      applied_at: string | null;
      rejected_at: string | null;
      rejection_reason: string | null;
      attempts: number;
      last_error: string | null;
    }>;
    return rows.map((row) => {
      const event = parseRow<OutboxEvent>(row);
      return {
        ...clone(event),
        appliedAt: row.applied_at ?? undefined,
        rejectedAt: row.rejected_at ?? undefined,
        rejectionReason: row.rejection_reason,
        attempts: Number(row.attempts ?? 0),
        lastError: row.last_error,
      };
    });
  }

  markOutboxApplied(id: string, at = new Date().toISOString()): void {
    this.db
      .prepare(
        "UPDATE outbox SET applied_at = ? WHERE id = ? AND applied_at IS NULL",
      )
      .run(at, id);
  }

  markOutboxRejected(
    id: string,
    reason: string,
    at = new Date().toISOString(),
  ): void {
    const message = reason.length > 500 ? `${reason.slice(0, 500)}...` : reason;
    this.db
      .prepare(
        "UPDATE outbox SET rejected_at = ?, rejection_reason = ? WHERE id = ? AND applied_at IS NULL AND rejected_at IS NULL",
      )
      .run(at, message, id);
  }

  markOutboxFailed(id: string, error: string): void {
    const message = error.length > 500 ? `${error.slice(0, 500)}...` : error;
    this.db
      .prepare(
        "UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ? AND applied_at IS NULL",
      )
      .run(message, id);
  }

  outboxStats(): OutboxStats {
    const row = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN applied_at IS NULL AND rejected_at IS NULL THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN applied_at IS NOT NULL THEN 1 ELSE 0 END) AS applied,
           SUM(CASE WHEN applied_at IS NULL AND rejected_at IS NULL AND attempts > 0 THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN rejected_at IS NOT NULL THEN 1 ELSE 0 END) AS rejected
         FROM outbox`,
      )
      .get() as {
      pending: number | null;
      applied: number | null;
      failed: number | null;
      rejected: number | null;
    };
    return {
      pending: Number(row.pending ?? 0),
      applied: Number(row.applied ?? 0),
      rejected: Number(row.rejected ?? 0),
      failed: Number(row.failed ?? 0),
    };
  }

  // ---------------------------------------------------------------------------
  // Durable provider rate ledger
  // ---------------------------------------------------------------------------

  recordProviderCall(endpoint: string, at = Date.now()): void {
    if (!endpoint)
      throw new PlatformStoreError("Provider endpoint is required");
    this.db
      .prepare("INSERT INTO rate_ledger(called_at, endpoint) VALUES (?, ?)")
      .run(new Date(at).toISOString(), endpoint);
  }

  /**
   * Atomically reserves one provider call inside the rolling budget. The
   * scheduler is a single writer, but the transaction keeps the count and
   * insert consistent if another local worker shares the database.
   */
  tryRecordProviderCall(
    endpoint: string,
    at = Date.now(),
    windowMs = 30 * 24 * 60 * 60 * 1000,
    cap = 200_000,
  ): boolean {
    if (!endpoint)
      throw new PlatformStoreError("Provider endpoint is required");
    if (!Number.isInteger(cap) || cap < 1) {
      throw new PlatformStoreError(
        "Provider rate cap must be a positive integer",
      );
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new PlatformStoreError("Provider rate window must be positive");
    }
    return this.transaction(() => {
      const threshold = new Date(at - windowMs).toISOString();
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS used FROM rate_ledger WHERE called_at >= ?",
        )
        .get(threshold) as { used: number };
      if (Number(row.used ?? 0) >= cap) return false;
      this.db
        .prepare("INSERT INTO rate_ledger(called_at, endpoint) VALUES (?, ?)")
        .run(new Date(at).toISOString(), endpoint);
      return true;
    });
  }

  rateBudget(
    now = Date.now(),
    windowMs = 30 * 24 * 60 * 60 * 1000,
    cap = 200_000,
  ): { used: number; remaining: number } {
    const threshold = new Date(now - windowMs).toISOString();
    const row = this.db
      .prepare("SELECT COUNT(*) AS used FROM rate_ledger WHERE called_at >= ?")
      .get(threshold) as {
      used: number;
    };
    const used = Number(row.used ?? 0);
    return { used, remaining: Math.max(0, cap - used) };
  }

  // ---------------------------------------------------------------------------
  // Diagnostics and shutdown
  // ---------------------------------------------------------------------------

  ping(): boolean {
    this.assertOpen();
    const row = this.db.prepare("SELECT 1 AS ok").get() as { ok: number };
    return row.ok === 1;
  }

  counts(): StoreCounts {
    const read = (table: string, where = ""): number => {
      const row = this.db
        .prepare(`SELECT COUNT(*) AS count FROM ${table} ${where}`)
        .get() as { count: number };
      return Number(row.count ?? 0);
    };
    return {
      policies: read("policies"),
      observations: read("observations"),
      decisions: read("decisions"),
      revisions: read("feed_revisions"),
      receipts: read("receipts"),
      pendingOutbox: read(
        "outbox",
        "WHERE applied_at IS NULL AND rejected_at IS NULL",
      ),
    };
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Exposes the underlying SQLite connection for co-located billing tables. */
  rawDatabase(): Database.Database {
    this.assertOpen();
    return this.db;
  }

  close(): void {
    if (this.closed) return;
    if (this.transactionDepth > 0) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failures during shutdown.
      }
      this.transactionDepth = 0;
    }
    try {
      this.db.pragma("wal_checkpoint(TRUNCATE)");
    } catch {
      // Checkpointing is best effort; SQLite still recovers committed WAL data.
    }
    this.listeners.clear();
    this.pendingRevisions = [];
    this.db.close();
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) throw new PlatformStoreError("Platform store is closed");
  }
}
