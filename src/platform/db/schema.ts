import type Database from "better-sqlite3";

/**
 * Ordered, additive migrations. Version 1 is the original platform schema so
 * databases created by earlier builds can be upgraded in place. Never edit an
 * already released migration; append a new version instead.
 */
export interface Migration {
  version: number;
  sql: string;
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS policies(id TEXT PRIMARY KEY, body TEXT NOT NULL, version INTEGER NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS observations(id TEXT PRIMARY KEY, policy_id TEXT NOT NULL, body TEXT NOT NULL, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS decisions(id TEXT PRIMARY KEY, policy_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(policy_id, id));
CREATE TABLE IF NOT EXISTS feed_revisions(policy_id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(policy_id, revision));
CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, policy_id TEXT NOT NULL, decision_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, body TEXT NOT NULL, applied_at TEXT);
CREATE TABLE IF NOT EXISTS rate_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, called_at TEXT NOT NULL, endpoint TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS observations_policy_time ON observations(policy_id, fetched_at);
CREATE INDEX IF NOT EXISTS revisions_policy_revision ON feed_revisions(policy_id, revision);
`,
  },
  {
    version: 2,
    sql: `
ALTER TABLE feed_revisions ADD COLUMN decision_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS revisions_decision_unique ON feed_revisions(decision_id) WHERE decision_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS receipts_decision_unique ON receipts(decision_id);
CREATE TABLE IF NOT EXISTS policy_versions(
  policy_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  body TEXT NOT NULL,
  signature TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(policy_id, version),
  FOREIGN KEY(policy_id) REFERENCES policies(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS policy_state(
  policy_id TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(policy_id) REFERENCES policies(id) ON DELETE RESTRICT
);
ALTER TABLE outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outbox ADD COLUMN last_error TEXT;
CREATE INDEX IF NOT EXISTS rate_ledger_time ON rate_ledger(called_at);
CREATE INDEX IF NOT EXISTS decisions_policy_time ON decisions(policy_id, created_at);
CREATE INDEX IF NOT EXISTS receipts_policy ON receipts(policy_id);

CREATE TRIGGER IF NOT EXISTS observations_no_update
BEFORE UPDATE ON observations
BEGIN
  SELECT RAISE(ABORT, 'observations are append-only');
END;

CREATE TRIGGER IF NOT EXISTS observations_no_delete
BEFORE DELETE ON observations
BEGIN
  SELECT RAISE(ABORT, 'observations are append-only');
END;

CREATE TRIGGER IF NOT EXISTS decisions_no_update
BEFORE UPDATE ON decisions
BEGIN
  SELECT RAISE(ABORT, 'decisions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS decisions_no_delete
BEFORE DELETE ON decisions
BEGIN
  SELECT RAISE(ABORT, 'decisions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS feed_revisions_no_update
BEFORE UPDATE ON feed_revisions
BEGIN
  SELECT RAISE(ABORT, 'feed revisions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS feed_revisions_no_delete
BEFORE DELETE ON feed_revisions
BEGIN
  SELECT RAISE(ABORT, 'feed revisions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS receipts_no_update
BEFORE UPDATE ON receipts
BEGIN
  SELECT RAISE(ABORT, 'receipts are append-only');
END;

CREATE TRIGGER IF NOT EXISTS receipts_no_delete
BEFORE DELETE ON receipts
BEGIN
  SELECT RAISE(ABORT, 'receipts are append-only');
END;
    `,
  },
  {
    version: 3,
    sql: `
CREATE TABLE observations_scoped(
  id TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  body TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY(policy_id, id)
);
INSERT INTO observations_scoped(id, policy_id, body, fetched_at)
  SELECT id, policy_id, body, fetched_at FROM observations;
DROP TABLE observations;
ALTER TABLE observations_scoped RENAME TO observations;
CREATE INDEX IF NOT EXISTS observations_policy_time ON observations(policy_id, fetched_at);
CREATE TRIGGER observations_no_update
BEFORE UPDATE ON observations
BEGIN
  SELECT RAISE(ABORT, 'observations are append-only');
END;
CREATE TRIGGER observations_no_delete
BEFORE DELETE ON observations
BEGIN
  SELECT RAISE(ABORT, 'observations are append-only');
END;
`,
  },
  {
    version: 4,
    sql: `
ALTER TABLE outbox ADD COLUMN rejected_at TEXT;
ALTER TABLE outbox ADD COLUMN rejection_reason TEXT;
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(applied_at, rejected_at);
`,
  },
  {
    version: 5,
    sql: `
CREATE TABLE IF NOT EXISTS billing_accounts(
  wallet TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'sandbox',
  tier_expires_at TEXT,
  cycle_key TEXT NOT NULL DEFAULT 'sandbox',
  trial_used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS billing_challenges(
  nonce TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS billing_sessions(
  token_hash TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(wallet) REFERENCES billing_accounts(wallet) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS billing_api_keys(
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY(wallet) REFERENCES billing_accounts(wallet) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS billing_keys_wallet ON billing_api_keys(wallet, revoked_at);
CREATE TABLE IF NOT EXISTS billing_usage(
  key_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  last_endpoint TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(key_id, period_ym),
  FOREIGN KEY(key_id) REFERENCES billing_api_keys(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS billing_orders(
  order_id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  tier TEXT NOT NULL,
  amount_usdc INTEGER NOT NULL,
  treasury_wallet TEXT NOT NULL,
  usdc_mint TEXT NOT NULL,
  status TEXT NOT NULL,
  tx_signature TEXT,
  created_at TEXT NOT NULL,
  settled_at TEXT,
  FOREIGN KEY(wallet) REFERENCES billing_accounts(wallet) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_orders_tx_unique
  ON billing_orders(tx_signature)
  WHERE tx_signature IS NOT NULL;
`,
  },
  {
    version: 6,
    sql: `
CREATE TABLE IF NOT EXISTS receipt_anchors(
  receipt_id TEXT PRIMARY KEY,
  memo_signature TEXT NOT NULL,
  memo_status TEXT NOT NULL,
  explorer_url TEXT NOT NULL,
  slot INTEGER,
  verified_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS receipt_anchors_status ON receipt_anchors(memo_status);
`,
  },
];

/**
 * Applies every migration that has not been recorded yet. Each migration and
 * its bookkeeping row commit atomically, so a crash cannot leave a partially
 * recorded version behind.
 */
export function migrate(db: Database.Database): number {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY)",
  );
  const applied = new Set(
    (
      db
        .prepare("SELECT version FROM schema_migrations ORDER BY version")
        .all() as Array<{ version: number }>
    ).map((row) => row.version),
  );
  const apply = db.transaction((migration: Migration) => {
    db.exec(migration.sql);
    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations(version) VALUES (?)",
    ).run(migration.version);
  });
  for (const migration of migrations) {
    if (!applied.has(migration.version)) apply(migration);
  }
  return migrations.length;
}

export function appliedMigrationVersions(db: Database.Database): number[] {
  return (
    db
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all() as Array<{ version: number }>
  ).map((row) => row.version);
}
