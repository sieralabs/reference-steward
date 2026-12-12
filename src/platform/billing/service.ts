import { createHash, randomBytes, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { decodeBase58 } from "../solana/memo";
import {
  BILLING_PLANS,
  BillingPlan,
  BillingTier,
  DEFAULT_TREASURY_WALLET,
  isBillingTier,
  isPaidTier,
  USDC_MAINNET_MINT,
} from "./plans";
import {
  buildSiwsMessage,
  isValidSolanaPubkey,
  verifySolanaWalletSignature,
} from "./siws";

const CHALLENGE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_ACTIVE_KEYS_PER_WALLET = 5;

export interface BillingAccountSummary {
  wallet: string;
  tier: BillingTier;
  plan: BillingPlan;
  tierExpiresAt: string | null;
  trialUsed: boolean;
  monthlyRequestsUsed: number;
  createdAt: string;
}

export interface ApiKeySummary {
  id: string;
  keyPrefix: string;
  label: string;
  requestsThisMonth: number;
  lastEndpoint: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface UsdcOrderRecord {
  orderId: string;
  wallet: string;
  tier: "pro" | "institutional";
  amountUsdc: number;
  treasuryWallet: string;
  usdcMint: string;
  status: "pending" | "settled" | "rejected";
  txSignature: string | null;
  createdAt: string;
  settledAt: string | null;
}

export type UsdcTransferVerifier = (order: {
  wallet: string;
  amountUsdc: number;
  treasuryWallet: string;
  usdcMint: string;
  txSignature: string;
}) => Promise<{ verified: boolean; reason?: string }>;

export interface ApiKeyAuthResult {
  ok: boolean;
  status: number;
  error?: string;
  tier?: BillingTier;
  headers: Record<string, string>;
}

export interface BillingServiceOptions {
  treasuryWallet?: string;
  solanaRpcUrl?: string;
  now?: () => Date;
  usdcVerifier?: UsdcTransferVerifier;
}

export class BillingError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

const BASE58_TX_RE = /^[1-9A-HJ-NP-Za-km-z]{64,96}$/;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function monthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

function accountCycleKey(
  tier: BillingTier,
  storedCycleKey: string | null | undefined,
  now: Date,
): string {
  if (tier === "sandbox") return `sandbox:${monthKey(now)}`;
  return storedCycleKey && storedCycleKey !== "sandbox"
    ? storedCycleKey
    : `${tier}:${monthKey(now)}`;
}

export class BillingService {
  private readonly treasuryWallet: string;
  private readonly solanaRpcUrl?: string;
  private readonly now: () => Date;
  private readonly customVerifier?: UsdcTransferVerifier;
  private readonly rpmBuckets = new Map<string, number[]>();

  constructor(
    private readonly db: Database.Database,
    options: BillingServiceOptions = {},
  ) {
    const rawTreasury = options.treasuryWallet?.trim();
    const treasury = rawTreasury || DEFAULT_TREASURY_WALLET;
    if (!isValidSolanaPubkey(treasury)) {
      throw new BillingError(500, "configured USDC treasury wallet is invalid");
    }
    this.treasuryWallet = treasury;
    this.solanaRpcUrl = options.solanaRpcUrl?.trim() || undefined;
    this.now = options.now ?? (() => new Date());
    this.customVerifier = options.usdcVerifier;
  }

  getTreasuryWallet(): string {
    return this.treasuryWallet;
  }

  isUsdcVerificationEnabled(): boolean {
    return Boolean(this.solanaRpcUrl || this.customVerifier);
  }

  createChallenge(
    walletRaw: string,
    domain = "steward.sieralabs.com",
  ): {
    wallet: string;
    nonce: string;
    message: string;
    expiresAt: string;
  } {
    const wallet = walletRaw.trim();
    if (!isValidSolanaPubkey(wallet)) {
      throw new BillingError(400, "invalid Solana wallet public key");
    }
    const issued = this.now();
    const issuedIso = issued.toISOString();
    const expiresAt = new Date(
      issued.getTime() + CHALLENGE_TTL_MS,
    ).toISOString();
    const nonce = randomBytes(18).toString("hex");
    const message = buildSiwsMessage({
      domain,
      wallet,
      nonce,
      issuedAt: issuedIso,
      expiresAt,
    });
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          "DELETE FROM billing_challenges WHERE expires_at <= ? OR used_at IS NOT NULL OR wallet = ?",
        )
        .run(issuedIso, wallet);
      this.db
        .prepare(
          "INSERT INTO billing_challenges(nonce, wallet, message, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)",
        )
        .run(nonce, wallet, message, expiresAt);
    });
    tx();
    return { wallet, nonce, message, expiresAt };
  }

  verifyChallenge(input: {
    wallet: string;
    nonce: string;
    signature: string;
  }): {
    sessionToken: string;
    expiresAt: string;
    account: BillingAccountSummary;
  } {
    const wallet = input.wallet.trim();
    const nonce = input.nonce.trim();
    const signature = input.signature.trim();
    if (!isValidSolanaPubkey(wallet)) {
      throw new BillingError(400, "invalid Solana wallet public key");
    }
    if (!nonce || !signature) {
      throw new BillingError(400, "nonce and signature are required");
    }

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();

    const row = this.db
      .prepare(
        "SELECT nonce, wallet, message, expires_at, used_at FROM billing_challenges WHERE nonce = ?",
      )
      .get(nonce) as
      | {
          nonce: string;
          wallet: string;
          message: string;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;

    if (!row || row.wallet !== wallet) {
      throw new BillingError(401, "login challenge not found for wallet");
    }
    if (row.used_at) {
      throw new BillingError(401, "login challenge already used");
    }
    if (Date.parse(row.expires_at) <= nowDate.getTime()) {
      throw new BillingError(401, "login challenge expired");
    }
    if (!verifySolanaWalletSignature(wallet, row.message, signature)) {
      throw new BillingError(401, "wallet signature verification failed");
    }

    const sessionToken = `stwd_sess_${randomBytes(24).toString("hex")}`;
    const tokenHash = sha256Hex(sessionToken);
    const expiresAt = new Date(
      nowDate.getTime() + SESSION_TTL_MS,
    ).toISOString();

    const tx = this.db.transaction(() => {
      const updated = this.db
        .prepare(
          "UPDATE billing_challenges SET used_at = ? WHERE nonce = ? AND used_at IS NULL",
        )
        .run(nowIso, nonce);
      if (updated.changes !== 1) {
        throw new BillingError(401, "login challenge already used");
      }
      this.ensureAccount(wallet, nowIso);
      this.db
        .prepare(
          "INSERT INTO billing_sessions(token_hash, wallet, expires_at, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(tokenHash, wallet, expiresAt, nowIso);
    });
    tx();

    return {
      sessionToken,
      expiresAt,
      account: this.getAccountSummary(wallet),
    };
  }

  authenticateSession(tokenRaw: string | undefined): string {
    const token = tokenRaw?.trim();
    if (!token) throw new BillingError(401, "session token is required");
    const tokenHash = sha256Hex(token);
    const row = this.db
      .prepare(
        "SELECT wallet, expires_at FROM billing_sessions WHERE token_hash = ?",
      )
      .get(tokenHash) as { wallet: string; expires_at: string } | undefined;
    if (!row) throw new BillingError(401, "invalid session token");
    if (Date.parse(row.expires_at) <= this.now().getTime()) {
      throw new BillingError(401, "session expired; sign in again");
    }
    return row.wallet;
  }

  getAccountSummary(wallet: string): BillingAccountSummary {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    this.ensureAccount(wallet, nowIso);
    const row = this.db
      .prepare(
        "SELECT wallet, tier, tier_expires_at, cycle_key, trial_used_at, created_at FROM billing_accounts WHERE wallet = ?",
      )
      .get(wallet) as {
      wallet: string;
      tier: string;
      tier_expires_at: string | null;
      cycle_key: string;
      trial_used_at: string | null;
      created_at: string;
    };

    let effectiveTier: BillingTier = isBillingTier(row.tier)
      ? row.tier
      : "sandbox";
    let tierExpiresAt = row.tier_expires_at;
    let cycleKey = accountCycleKey(effectiveTier, row.cycle_key, nowDate);
    if (
      effectiveTier !== "sandbox" &&
      tierExpiresAt &&
      Date.parse(tierExpiresAt) <= nowDate.getTime()
    ) {
      effectiveTier = "sandbox";
      tierExpiresAt = null;
      cycleKey = `sandbox:${monthKey(nowDate)}`;
      this.db
        .prepare(
          "UPDATE billing_accounts SET tier = 'sandbox', tier_expires_at = NULL, cycle_key = ?, updated_at = ? WHERE wallet = ?",
        )
        .run(cycleKey, nowIso, wallet);
    }

    const usageRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(u.requests), 0) AS total
         FROM billing_api_keys k
         LEFT JOIN billing_usage u ON u.key_id = k.id AND u.period_ym = ?
         WHERE k.wallet = ?`,
      )
      .get(cycleKey, wallet) as { total: number };

    return {
      wallet: row.wallet,
      tier: effectiveTier,
      plan: BILLING_PLANS[effectiveTier],
      tierExpiresAt,
      trialUsed: Boolean(row.trial_used_at),
      monthlyRequestsUsed: Number(usageRow?.total ?? 0),
      createdAt: row.created_at,
    };
  }

  activateTrial(wallet: string): BillingAccountSummary {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const current = this.getAccountSummary(wallet);
    if (current.trialUsed) {
      throw new BillingError(
        409,
        "14-day Pro Trial already used for this wallet",
      );
    }
    if (current.tier === "pro" || current.tier === "institutional") {
      throw new BillingError(409, "wallet is already on a paid plan");
    }
    const expiresAt = new Date(
      nowDate.getTime() + 14 * 24 * 60 * 60_000,
    ).toISOString();
    const cycleKey = `trial:${nowIso}`;
    this.db
      .prepare(
        "UPDATE billing_accounts SET tier = 'trial', tier_expires_at = ?, cycle_key = ?, trial_used_at = ?, updated_at = ? WHERE wallet = ?",
      )
      .run(expiresAt, cycleKey, nowIso, nowIso, wallet);
    return this.getAccountSummary(wallet);
  }

  issueApiKey(
    wallet: string,
    labelRaw = "default",
  ): { apiKey: string; record: ApiKeySummary } {
    const label = (labelRaw.trim() || "default").slice(0, 48);
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    this.ensureAccount(wallet, nowIso);

    const activeCount = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM billing_api_keys WHERE wallet = ? AND revoked_at IS NULL",
      )
      .get(wallet) as { count: number };
    if (Number(activeCount?.count ?? 0) >= MAX_ACTIVE_KEYS_PER_WALLET) {
      throw new BillingError(
        400,
        `maximum of ${MAX_ACTIVE_KEYS_PER_WALLET} active API keys reached; revoke an unused key first`,
      );
    }

    const rawKey = `stwd_live_${randomBytes(20).toString("hex")}`;
    const id = `key_${randomUUID()}`;
    const keyHash = sha256Hex(rawKey);
    const keyPrefix = `${rawKey.slice(0, 14)}…`;

    this.db
      .prepare(
        "INSERT INTO billing_api_keys(id, wallet, key_hash, key_prefix, label, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)",
      )
      .run(id, wallet, keyHash, keyPrefix, label, nowIso);

    return {
      apiKey: rawKey,
      record: {
        id,
        keyPrefix,
        label,
        requestsThisMonth: 0,
        lastEndpoint: null,
        createdAt: nowIso,
        revokedAt: null,
      },
    };
  }

  listApiKeys(wallet: string): ApiKeySummary[] {
    const account = this.getAccountSummary(wallet);
    const row = this.db
      .prepare("SELECT cycle_key FROM billing_accounts WHERE wallet = ?")
      .get(wallet) as { cycle_key: string } | undefined;
    const cycleKey = accountCycleKey(account.tier, row?.cycle_key, this.now());
    const rows = this.db
      .prepare(
        `SELECT k.id, k.key_prefix, k.label, k.created_at, k.revoked_at,
                COALESCE(u.requests, 0) AS requests, u.last_endpoint
         FROM billing_api_keys k
         LEFT JOIN billing_usage u ON u.key_id = k.id AND u.period_ym = ?
         WHERE k.wallet = ?
         ORDER BY k.created_at DESC`,
      )
      .all(cycleKey, wallet) as Array<{
      id: string;
      key_prefix: string;
      label: string;
      created_at: string;
      revoked_at: string | null;
      requests: number;
      last_endpoint: string | null;
    }>;

    return rows.map((item) => ({
      id: item.id,
      keyPrefix: item.key_prefix,
      label: item.label,
      requestsThisMonth: Number(item.requests ?? 0),
      lastEndpoint: item.last_endpoint,
      createdAt: item.created_at,
      revokedAt: item.revoked_at,
    }));
  }

  revokeApiKey(wallet: string, keyId: string): ApiKeySummary {
    const nowIso = this.now().toISOString();
    const updated = this.db
      .prepare(
        "UPDATE billing_api_keys SET revoked_at = ? WHERE id = ? AND wallet = ? AND revoked_at IS NULL",
      )
      .run(nowIso, keyId, wallet);
    if (updated.changes !== 1) {
      throw new BillingError(404, "active API key not found for wallet");
    }
    const listed = this.listApiKeys(wallet).find((item) => item.id === keyId);
    if (!listed) throw new BillingError(404, "API key not found");
    return listed;
  }

  createUsdcOrder(wallet: string, tierRaw: unknown): UsdcOrderRecord {
    if (!isPaidTier(tierRaw)) {
      throw new BillingError(
        400,
        "checkout tier must be 'pro' or 'institutional'",
      );
    }
    if (!this.isUsdcVerificationEnabled()) {
      throw new BillingError(
        503,
        "Solana RPC settlement verification is not configured on this runtime",
      );
    }
    const plan = BILLING_PLANS[tierRaw];
    const nowIso = this.now().toISOString();
    this.ensureAccount(wallet, nowIso);

    const orderId = `ord_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO billing_orders(order_id, wallet, tier, amount_usdc, treasury_wallet, usdc_mint, status, tx_signature, created_at, settled_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
      )
      .run(
        orderId,
        wallet,
        tierRaw,
        plan.priceUsdc,
        this.treasuryWallet,
        USDC_MAINNET_MINT,
        nowIso,
      );

    return {
      orderId,
      wallet,
      tier: tierRaw,
      amountUsdc: plan.priceUsdc,
      treasuryWallet: this.treasuryWallet,
      usdcMint: USDC_MAINNET_MINT,
      status: "pending",
      txSignature: null,
      createdAt: nowIso,
      settledAt: null,
    };
  }

  listOrders(wallet: string): UsdcOrderRecord[] {
    const rows = this.db
      .prepare(
        `SELECT order_id, wallet, tier, amount_usdc, treasury_wallet, usdc_mint, status, tx_signature, created_at, settled_at
         FROM billing_orders WHERE wallet = ? ORDER BY created_at DESC LIMIT 20`,
      )
      .all(wallet) as Array<{
      order_id: string;
      wallet: string;
      tier: "pro" | "institutional";
      amount_usdc: number;
      treasury_wallet: string;
      usdc_mint: string;
      status: "pending" | "settled" | "rejected";
      tx_signature: string | null;
      created_at: string;
      settled_at: string | null;
    }>;

    return rows.map((row) => ({
      orderId: row.order_id,
      wallet: row.wallet,
      tier: row.tier,
      amountUsdc: row.amount_usdc,
      treasuryWallet: row.treasury_wallet,
      usdcMint: row.usdc_mint,
      status: row.status,
      txSignature: row.tx_signature,
      createdAt: row.created_at,
      settledAt: row.settled_at,
    }));
  }

  async confirmUsdcOrder(input: {
    wallet: string;
    orderId: string;
    txSignature: string;
  }): Promise<{ order: UsdcOrderRecord; account: BillingAccountSummary }> {
    const txSig = input.txSignature.trim();
    const sigBytes = BASE58_TX_RE.test(txSig) ? decodeBase58(txSig) : undefined;
    if (!sigBytes || sigBytes.length !== 64) {
      throw new BillingError(400, "invalid Solana transaction signature");
    }

    const row = this.db
      .prepare(
        `SELECT order_id, wallet, tier, amount_usdc, treasury_wallet, usdc_mint, status, tx_signature, created_at, settled_at
         FROM billing_orders WHERE order_id = ? AND wallet = ?`,
      )
      .get(input.orderId, input.wallet) as
      | {
          order_id: string;
          wallet: string;
          tier: "pro" | "institutional";
          amount_usdc: number;
          treasury_wallet: string;
          usdc_mint: string;
          status: string;
          tx_signature: string | null;
          created_at: string;
          settled_at: string | null;
        }
      | undefined;

    if (!row) throw new BillingError(404, "checkout order not found");
    if (row.status === "settled") {
      throw new BillingError(409, "checkout order is already settled");
    }

    const duplicate = this.db
      .prepare(
        "SELECT order_id FROM billing_orders WHERE tx_signature = ? AND order_id != ?",
      )
      .get(txSig, row.order_id);
    if (duplicate) {
      throw new BillingError(
        409,
        "transaction signature has already been applied to another order",
      );
    }

    const verifier = this.customVerifier ?? this.defaultRpcVerifier();
    if (!verifier) {
      throw new BillingError(
        503,
        "Solana RPC settlement verification is not configured on this runtime",
      );
    }

    const checked = await verifier({
      wallet: row.wallet,
      amountUsdc: row.amount_usdc,
      treasuryWallet: row.treasury_wallet,
      usdcMint: row.usdc_mint,
      txSignature: txSig,
    });
    if (!checked.verified) {
      throw new BillingError(
        402,
        checked.reason || "USDC transfer could not be verified on Solana",
      );
    }

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const cycleKey = `paid:${row.order_id}`;

    const apply = this.db.transaction(() => {
      const updated = this.db
        .prepare(
          "UPDATE billing_orders SET status = 'settled', tx_signature = ?, settled_at = ? WHERE order_id = ? AND status = 'pending'",
        )
        .run(txSig, nowIso, row.order_id);
      if (updated.changes !== 1) {
        throw new BillingError(409, "checkout order is already settled");
      }

      const acc = this.db
        .prepare(
          "SELECT tier, tier_expires_at FROM billing_accounts WHERE wallet = ?",
        )
        .get(row.wallet) as
        { tier: string; tier_expires_at: string | null } | undefined;
      const existingExpMs = acc?.tier_expires_at
        ? Date.parse(acc.tier_expires_at)
        : 0;
      const extendBaseMs =
        acc?.tier === row.tier && existingExpMs > nowDate.getTime()
          ? existingExpMs
          : nowDate.getTime();
      const tierExpiresAt = new Date(
        extendBaseMs + 30 * 24 * 60 * 60_000,
      ).toISOString();

      this.db
        .prepare(
          "UPDATE billing_accounts SET tier = ?, tier_expires_at = ?, cycle_key = ?, updated_at = ? WHERE wallet = ?",
        )
        .run(row.tier, tierExpiresAt, cycleKey, nowIso, row.wallet);
    });
    apply();

    const settledRow = this.db
      .prepare(
        `SELECT order_id, wallet, tier, amount_usdc, treasury_wallet, usdc_mint, status, tx_signature, created_at, settled_at
         FROM billing_orders WHERE order_id = ? AND wallet = ?`,
      )
      .get(row.order_id, row.wallet) as {
      order_id: string;
      wallet: string;
      tier: "pro" | "institutional";
      amount_usdc: number;
      treasury_wallet: string;
      usdc_mint: string;
      status: "pending" | "settled" | "rejected";
      tx_signature: string | null;
      created_at: string;
      settled_at: string | null;
    };

    return {
      order: {
        orderId: settledRow.order_id,
        wallet: settledRow.wallet,
        tier: settledRow.tier,
        amountUsdc: settledRow.amount_usdc,
        treasuryWallet: settledRow.treasury_wallet,
        usdcMint: settledRow.usdc_mint,
        status: settledRow.status,
        txSignature: settledRow.tx_signature,
        createdAt: settledRow.created_at,
        settledAt: settledRow.settled_at,
      },
      account: this.getAccountSummary(row.wallet),
    };
  }

  meterApiKey(rawKey: string, endpoint: string): ApiKeyAuthResult {
    const trimmed = rawKey.trim();
    const keyHash = sha256Hex(trimmed);
    const keyRow = this.db
      .prepare(
        "SELECT id, wallet, revoked_at FROM billing_api_keys WHERE key_hash = ?",
      )
      .get(keyHash) as
      { id: string; wallet: string; revoked_at: string | null } | undefined;

    if (!keyRow || keyRow.revoked_at) {
      return {
        ok: false,
        status: 401,
        error: "invalid or revoked API key",
        headers: {},
      };
    }

    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const account = this.getAccountSummary(keyRow.wallet);
    const accRow = this.db
      .prepare("SELECT cycle_key FROM billing_accounts WHERE wallet = ?")
      .get(keyRow.wallet) as { cycle_key: string } | undefined;
    const cycleKey = accountCycleKey(account.tier, accRow?.cycle_key, nowDate);
    const plan = account.plan;

    const bucket = (this.rpmBuckets.get(keyRow.id) ?? []).filter(
      (ts) => ts > nowMs - 60_000,
    );
    if (bucket.length >= plan.rpmLimit) {
      return {
        ok: false,
        status: 429,
        error: `per-minute rate limit (${plan.rpmLimit} req/min) exceeded for ${plan.name} tier`,
        tier: account.tier,
        headers: {
          "x-steward-tier": account.tier,
          "x-ratelimit-limit": String(plan.rpmLimit),
          "x-ratelimit-remaining": "0",
          "x-quota-limit": String(plan.monthlyQuota),
          "x-quota-remaining": String(
            Math.max(0, plan.monthlyQuota - account.monthlyRequestsUsed),
          ),
        },
      };
    }

    if (account.monthlyRequestsUsed >= plan.monthlyQuota) {
      return {
        ok: false,
        status: 429,
        error: `monthly quota (${plan.monthlyQuota.toLocaleString("en-US")} calls) exhausted for ${plan.name} tier`,
        tier: account.tier,
        headers: {
          "x-steward-tier": account.tier,
          "x-ratelimit-limit": String(plan.rpmLimit),
          "x-ratelimit-remaining": String(
            Math.max(0, plan.rpmLimit - bucket.length),
          ),
          "x-quota-limit": String(plan.monthlyQuota),
          "x-quota-remaining": "0",
        },
      };
    }

    bucket.push(nowMs);
    this.rpmBuckets.set(keyRow.id, bucket);

    this.db
      .prepare(
        `INSERT INTO billing_usage(key_id, period_ym, requests, last_endpoint, updated_at)
         VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(key_id, period_ym) DO UPDATE SET
           requests = billing_usage.requests + 1,
           last_endpoint = excluded.last_endpoint,
           updated_at = excluded.updated_at`,
      )
      .run(keyRow.id, cycleKey, endpoint.slice(0, 128), nowIso);

    const remainingRpm = Math.max(0, plan.rpmLimit - bucket.length);
    const remainingQuota = Math.max(
      0,
      plan.monthlyQuota - (account.monthlyRequestsUsed + 1),
    );
    return {
      ok: true,
      status: 200,
      tier: account.tier,
      headers: {
        "x-steward-tier": account.tier,
        "x-ratelimit-limit": String(plan.rpmLimit),
        "x-ratelimit-remaining": String(remainingRpm),
        "x-quota-limit": String(plan.monthlyQuota),
        "x-quota-remaining": String(remainingQuota),
      },
    };
  }

  private ensureAccount(wallet: string, nowIso: string): void {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO billing_accounts(wallet, tier, tier_expires_at, cycle_key, trial_used_at, created_at, updated_at) VALUES (?, 'sandbox', NULL, 'sandbox', NULL, ?, ?)",
      )
      .run(wallet, nowIso, nowIso);
  }

  private defaultRpcVerifier(): UsdcTransferVerifier | undefined {
    if (!this.solanaRpcUrl) return undefined;
    const rpcUrl = this.solanaRpcUrl;
    return async ({
      wallet,
      amountUsdc,
      treasuryWallet,
      usdcMint,
      txSignature,
    }) => {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTransaction",
          params: [
            txSignature,
            {
              encoding: "jsonParsed",
              commitment: "finalized",
              maxSupportedTransactionVersion: 0,
            },
          ],
        }),
      });
      if (!response.ok) {
        return {
          verified: false,
          reason: `Solana RPC returned ${response.status}`,
        };
      }
      const payload = (await response.json()) as {
        result?: {
          transaction?: {
            message?: {
              accountKeys?: Array<
                string | { pubkey?: string; signer?: boolean }
              >;
            };
          };
          meta?: {
            err?: unknown;
            preTokenBalances?: Array<{
              accountIndex?: number;
              mint?: string;
              owner?: string;
              uiTokenAmount?: { amount?: string };
            }>;
            postTokenBalances?: Array<{
              accountIndex?: number;
              mint?: string;
              owner?: string;
              uiTokenAmount?: { amount?: string };
            }>;
          };
        } | null;
      };
      const meta = payload?.result?.meta;
      if (!meta || meta.err !== null) {
        return {
          verified: false,
          reason: "Transaction not finalized or failed",
        };
      }

      const accountKeys =
        payload?.result?.transaction?.message?.accountKeys ?? [];
      const walletIsSigner = accountKeys.some((entry, index) => {
        if (typeof entry === "string") return index === 0 && entry === wallet;
        return entry?.pubkey === wallet && entry?.signer === true;
      });
      if (!walletIsSigner) {
        return {
          verified: false,
          reason:
            "Transaction was not signed by the authenticated order wallet",
        };
      }

      const requiredAtomic = BigInt(amountUsdc) * 1_000_000n;
      const preByIndex = new Map<
        number,
        { mint: string; owner: string; amount: bigint }
      >();
      for (const bal of meta.preTokenBalances ?? []) {
        if (typeof bal.accountIndex !== "number" || !bal.mint || !bal.owner)
          continue;
        preByIndex.set(bal.accountIndex, {
          mint: bal.mint,
          owner: bal.owner,
          amount: BigInt(bal.uiTokenAmount?.amount ?? "0"),
        });
      }

      let treasuryDelta = 0n;
      let walletDebit = 0n;
      for (const bal of meta.postTokenBalances ?? []) {
        if (typeof bal.accountIndex !== "number" || !bal.mint || !bal.owner)
          continue;
        const after = BigInt(bal.uiTokenAmount?.amount ?? "0");
        const prev = preByIndex.get(bal.accountIndex);
        const before =
          prev && prev.mint === bal.mint && prev.owner === bal.owner
            ? prev.amount
            : 0n;
        if (bal.mint === usdcMint && bal.owner === treasuryWallet) {
          treasuryDelta += after - before;
        }
        if (bal.mint === usdcMint && bal.owner === wallet) {
          walletDebit += before - after;
        }
      }

      if (treasuryDelta < requiredAtomic || walletDebit < requiredAtomic) {
        return {
          verified: false,
          reason: `Verified USDC transfer delta treasury=${treasuryDelta.toString()} payerDebit=${walletDebit.toString()}; expected ${requiredAtomic.toString()}`,
        };
      }
      return { verified: true };
    };
  }
}
