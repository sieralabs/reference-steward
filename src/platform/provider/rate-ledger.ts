import {
  RateLimitExceededError,
  type RollingRateLedger,
} from "../../../backend/coingecko";
import { PlatformStore } from "../db/store";

export const DEFAULT_PROVIDER_CAP = 200_000;
export const DEFAULT_PROVIDER_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface DurableRateLedgerOptions {
  cap?: number;
  windowMs?: number;
  now?: () => number;
  endpoint?: string;
}

/**
 * SQLite-backed implementation of the CoinGecko client's rolling ledger. Every
 * HTTP attempt, including retries, reserves one row before the transport call.
 * The reservation survives process restarts and enforces the local 200,000
 * calls per 30-day cap even when the official grant is larger.
 */
export class DurableRateLedger implements RollingRateLedger {
  readonly cap: number;
  readonly windowMs: number;
  private readonly now: () => number;
  private readonly endpoint: string;

  constructor(
    private readonly store: PlatformStore,
    options: DurableRateLedgerOptions = {},
  ) {
    this.cap = options.cap ?? DEFAULT_PROVIDER_CAP;
    this.windowMs = options.windowMs ?? DEFAULT_PROVIDER_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
    this.endpoint = options.endpoint ?? "coingecko";
    if (!Number.isInteger(this.cap) || this.cap < 1) {
      throw new Error("Provider rate cap must be a positive integer");
    }
    if (!Number.isFinite(this.windowMs) || this.windowMs <= 0) {
      throw new Error("Provider rate window must be positive");
    }
  }

  get calls(): number {
    return this.budget().used;
  }

  get remaining(): number {
    return this.budget().remaining;
  }

  canRecord(): boolean {
    return this.remaining > 0;
  }

  record(): void {
    const recorded = this.store.tryRecordProviderCall(
      this.endpoint,
      this.now(),
      this.windowMs,
      this.cap,
    );
    if (!recorded) {
      throw new RateLimitExceededError(
        `Local CoinGecko rate limit of ${this.cap} calls per ${this.windowMs} ms reached`,
      );
    }
  }

  snapshot(): {
    used: number;
    remaining: number;
    cap: number;
    windowMs: number;
  } {
    const budget = this.budget();
    return { ...budget, cap: this.cap, windowMs: this.windowMs };
  }

  private budget(): { used: number; remaining: number } {
    return this.store.rateBudget(this.now(), this.windowMs, this.cap);
  }
}
