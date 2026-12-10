import {
  filterCompleteCandles,
  normalizePoolIdentity,
  type Candle,
  type Observation,
  type OhlcvTimeframe,
  type PoolIdentity,
  type Trade,
} from "./domain";

export interface HttpResponse {
  status: number;
  json(): Promise<unknown>;
}
export interface HttpRequestInit {
  headers: Record<string, string>;
  signal?: AbortSignal;
  redirect?: "error";
}
export type HttpTransport = (
  url: string,
  init: HttpRequestInit,
) => Promise<HttpResponse>;

export const DEFAULT_RATE_LIMIT_CAP = 200_000;
/** A rolling 30-day window is used as the local "monthly" budget. */
export const RATE_LIMIT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_TRADE_RANGE_MS = 30 * 24 * 60 * 60 * 1000;

export class RateLimitExceededError extends Error {
  constructor(message = "Local CoinGecko rate limit reached") {
    super(message);
    this.name = "RateLimitExceededError";
  }
}

export class CoinGeckoHttpError extends Error {
  constructor(readonly status: number) {
    super(`CoinGecko request failed: ${status}`);
    this.name = "CoinGeckoHttpError";
  }
}

export interface RateLedger {
  readonly calls: number;
  readonly cap: number;
  readonly remaining: number;
  /** Records one provider attempt. Throws before the call when the cap is reached. */
  record(): void;
}

export interface RollingRateLedger extends RateLedger {
  readonly windowMs: number;
  canRecord(): boolean;
}

export interface RateLedgerOptions {
  cap?: number;
  windowMs?: number;
  now?: () => number;
}

/**
 * Local rolling-window budget. Every HTTP attempt, including retries, must call
 * `record()` before the transport. When the window already holds `cap` calls,
 * `record()` throws and the request is never issued.
 */
export function createRateLedger(
  options: number | RateLedgerOptions = {},
): RollingRateLedger {
  const config: RateLedgerOptions =
    typeof options === "number" ? { cap: options } : options;
  const cap = config.cap ?? DEFAULT_RATE_LIMIT_CAP;
  const windowMs = config.windowMs ?? RATE_LIMIT_WINDOW_MS;
  const now = config.now ?? (() => Date.now());
  if (!Number.isInteger(cap) || cap < 1)
    throw new Error("Rate ledger cap must be a positive integer");
  if (!Number.isFinite(windowMs) || windowMs <= 0)
    throw new Error("Rate ledger window must be positive");
  const timestamps: number[] = [];
  let head = 0;
  const prune = (current: number): void => {
    const cutoff = current - windowMs;
    while (head < timestamps.length && timestamps[head] <= cutoff) head += 1;
    if (head > 1024 && head * 2 >= timestamps.length) {
      timestamps.splice(0, head);
      head = 0;
    }
  };
  const count = (current: number): number => {
    prune(current);
    return timestamps.length - head;
  };
  return {
    cap,
    windowMs,
    get calls() {
      return count(now());
    },
    get remaining() {
      return Math.max(0, cap - count(now()));
    },
    canRecord() {
      return count(now()) < cap;
    },
    record() {
      const current = now();
      prune(current);
      if (timestamps.length - head >= cap)
        throw new RateLimitExceededError(
          `Local CoinGecko rate limit of ${cap} calls per ${windowMs} ms reached`,
        );
      timestamps.push(current);
    },
  };
}

export interface CoinGeckoConfig {
  apiKey: string;
  baseUrl?: string;
  transport?: HttpTransport;
  retries?: number;
  backoffMs?: number;
  timeoutMs?: number;
  ledger?: RateLedger;
  now?: () => Date;
}

export interface TradePage {
  data?: unknown[];
  meta?: { next_cursor?: string | null };
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const TIMEFRAME_MS: Readonly<Record<OhlcvTimeframe, number>> = {
  day: 86_400_000,
  hour: 3_600_000,
  minute: 60_000,
};
const DEFAULT_TIMEOUT_MS = 10_000;
const defaultTransport: HttpTransport = (url, init) => fetch(url, init);
const encode = (value: string): string => encodeURIComponent(value);
const optionalText = (value: string | null | undefined): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};
const requireText = (value: string, label: string): string => {
  if (typeof value !== "string") throw new Error(`${label} is required`);
  const trimmed = value.trim();
  if (trimmed.length === 0) throw new Error(`${label} is required`);
  return trimmed;
};

const validateTradePage = (value: unknown): TradePage => {
  if (value === null || typeof value !== "object")
    throw new Error("Malformed CoinGecko trade page");
  const page = value as { data?: unknown; meta?: unknown };
  if (!Array.isArray(page.data))
    throw new Error("Malformed CoinGecko trade page data");
  if (page.meta !== undefined) {
    if (page.meta === null || typeof page.meta !== "object")
      throw new Error("Malformed CoinGecko trade page metadata");
    const cursor = (page.meta as { next_cursor?: unknown }).next_cursor;
    if (cursor !== undefined && cursor !== null && typeof cursor !== "string")
      throw new Error("Malformed CoinGecko continuation cursor");
  }
  return page as TradePage;
};

export function ohlcvBucketMs(
  timeframe: OhlcvTimeframe,
  aggregate = 1,
): number {
  if (timeframe !== "day" && timeframe !== "hour" && timeframe !== "minute")
    throw new Error("Invalid OHLCV timeframe");
  const base = TIMEFRAME_MS[timeframe];
  if (!Number.isInteger(aggregate) || aggregate < 1)
    throw new Error("OHLCV aggregate must be a positive integer");
  if (timeframe === "minute" && ![1, 5, 15].includes(aggregate))
    throw new Error("Minute OHLCV aggregate must be 1, 5, or 15");
  if (timeframe === "hour" && ![1, 4, 12].includes(aggregate))
    throw new Error("Hour OHLCV aggregate must be 1, 4, or 12");
  if (timeframe === "day" && aggregate !== 1)
    throw new Error("Day OHLCV aggregate must be 1");
  return base * aggregate;
}

export function isBucketComplete(
  bucketStartMs: number,
  bucketMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(bucketStartMs) &&
    Number.isFinite(bucketMs) &&
    Number.isFinite(nowMs) &&
    bucketStartMs + bucketMs <= nowMs
  );
}

function parseOhlcvRow(
  row: unknown,
  bucketMs: number,
  nowMs: number,
  index: number,
): Candle {
  if (!Array.isArray(row) || row.length < 6)
    throw new Error(`Malformed OHLCV row at index ${index}`);
  const values = row.slice(0, 6);
  if (
    !values.every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  )
    throw new Error(`Malformed OHLCV row at index ${index}`);
  const [seconds, open, high, low, close, volume] = values as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (seconds <= 0)
    throw new Error(`Malformed OHLCV timestamp at index ${index}`);
  if (!Number.isSafeInteger(seconds))
    throw new Error(`Malformed OHLCV timestamp at index ${index}`);
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0)
    throw new Error(`Malformed OHLCV prices at index ${index}`);
  if (volume < 0) throw new Error(`Malformed OHLCV volume at index ${index}`);
  if (high < low || high < open || high < close || low > open || low > close)
    throw new Error(`Inconsistent OHLCV values at index ${index}`);
  const bucketStartMs = seconds * 1000;
  if (!Number.isSafeInteger(bucketStartMs))
    throw new Error(`Malformed OHLCV timestamp at index ${index}`);
  return {
    timestamp: new Date(bucketStartMs).toISOString(),
    open,
    high,
    low,
    close,
    volume,
    complete: isBucketComplete(bucketStartMs, bucketMs, nowMs),
  };
}

export class CoinGeckoClient {
  private readonly baseUrl: string;
  private readonly transport: HttpTransport;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  readonly ledger: RateLedger;

  constructor(private readonly config: CoinGeckoConfig) {
    if (typeof config.apiKey !== "string" || config.apiKey.trim().length === 0)
      throw new Error("CoinGecko API key is required");
    const rawBaseUrl =
      config.baseUrl ?? "https://pro-api.coingecko.com/api/v3";
    if (/[?#]$/.test(rawBaseUrl))
      throw new Error(
        "CoinGecko base URL must not include a query or fragment",
      );
    const baseUrl = rawBaseUrl.replace(/\/$/, "");
    let parsedBaseUrl: URL;
    try {
      parsedBaseUrl = new URL(baseUrl);
    } catch {
      throw new Error("CoinGecko base URL must be a valid HTTPS URL");
    }
    if (parsedBaseUrl.protocol !== "https:")
      throw new Error("CoinGecko base URL must use HTTPS");
    if (parsedBaseUrl.search || parsedBaseUrl.hash)
      throw new Error(
        "CoinGecko base URL must not include a query or fragment",
      );
    this.baseUrl = baseUrl;
    this.transport = config.transport ?? defaultTransport;
    this.retries = config.retries ?? 3;
    this.backoffMs = config.backoffMs ?? 250;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(this.retries) || this.retries < 0)
      throw new Error("CoinGecko retries must be a non-negative integer");
    if (!Number.isFinite(this.backoffMs) || this.backoffMs < 0)
      throw new Error("CoinGecko backoff must be non-negative");
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0)
      throw new Error("CoinGecko timeout must be positive");
    this.now = config.now ?? (() => new Date());
    this.ledger = config.ledger ?? createRateLedger();
  }

  private buildUrl(
    path: string,
    params: Record<string, string | number | undefined | null>,
  ): string {
    const query = Object.entries(params)
      .filter(
        ([, value]) =>
          value !== undefined &&
          value !== null &&
          String(value).trim().length > 0,
      )
      .map(([key, value]) => `${encode(key)}=${encode(String(value))}`)
      .join("&");
    return `${this.baseUrl}${path}${query ? `?${query}` : ""}`;
  }

  private async get<T>(
    path: string,
    params: Record<string, string | number | undefined | null>,
  ): Promise<T> {
    const url = this.buildUrl(path, params);
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      // Record before the transport so retries and cap failures are accounted
      // for exactly like issued requests. This throw must not be retried.
      this.ledger.record();
      let response: HttpResponse;
      const controller = new AbortController();
      let rejectDeadline: (error: Error) => void = () => undefined;
      const deadline = new Promise<never>((_, reject) => {
        rejectDeadline = reject;
      });
      const timeout = setTimeout(() => {
        controller.abort();
        rejectDeadline(new Error("CoinGecko request deadline exceeded"));
      }, this.timeoutMs);
      try {
        response = await Promise.race([
          this.transport(url, {
            headers: {
              "x-cg-pro-api-key": this.config.apiKey,
              accept: "application/json",
            },
            signal: controller.signal,
            redirect: "error",
          }),
          deadline,
        ]);
        if (response.status >= 200 && response.status < 300) {
          try {
            const payload = (await Promise.race([
              response.json(),
              deadline,
            ])) as T;
            clearTimeout(timeout);
            return payload;
          } catch {
            throw new Error("CoinGecko returned invalid JSON");
          }
        }
      } catch (error) {
        clearTimeout(timeout);
        if (error instanceof RateLimitExceededError) throw error;
        lastError = error;
        if (attempt < this.retries)
          await new Promise((resolve) =>
            setTimeout(resolve, this.backoffMs * 2 ** attempt),
          );
        continue;
      }
      controller.abort();
      clearTimeout(timeout);
      if (!RETRYABLE_STATUSES.has(response.status))
        throw new CoinGeckoHttpError(response.status);
      lastError = new Error(`CoinGecko retryable response: ${response.status}`);
      if (attempt < this.retries)
        await new Promise((resolve) =>
          setTimeout(resolve, this.backoffMs * 2 ** attempt),
        );
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("CoinGecko request failed");
  }

  searchPools(mint: string, page?: number, cursor?: string) {
    const query = requireText(mint, "Mint address");
    const pageNumber = page ?? 1;
    if (!Number.isInteger(pageNumber) || pageNumber < 1)
      throw new Error("Search page must be a positive integer");
    return this.get<unknown>("/onchain/search/pools", {
      query,
      network: "solana",
      include: "base_token,quote_token,dex",
      page: pageNumber,
      cursor: optionalText(cursor),
    });
  }

  getPools(addresses: readonly string[]) {
    if (
      !Array.isArray(addresses) ||
      addresses.length < 1 ||
      addresses.length > 50
    )
      throw new Error("Pool batch must contain 1 to 50 addresses");
    if (
      addresses.some(
        (address) => typeof address !== "string" || address.trim().length === 0,
      )
    )
      throw new Error("Pool batch addresses must be non-empty");
    return this.get<unknown>(
      `/onchain/networks/solana/pools/multi/${addresses.map((address) => encode(address.trim())).join(",")}`,
      { include: "base_token,quote_token,dex" },
    );
  }

  getTrades(poolAddress: string, page?: number, cursor?: string) {
    const pool = requireText(poolAddress, "Pool address");
    const pageNumber = page ?? 1;
    if (!Number.isInteger(pageNumber) || pageNumber < 1)
      throw new Error("Trade page must be a positive integer");
    return this.get<unknown>(
      `/onchain/networks/solana/pools/${encode(pool)}/trades`,
      {
        page: pageNumber,
        cursor: optionalText(cursor),
        limit: 300,
      },
    ).then((page) => validateTradePage(page));
  }

  getTradesRange(poolAddress: string, from: string, to: string) {
    const pool = requireText(poolAddress, "Pool address");
    const fromText = requireText(from, "Trade range start");
    const toText = requireText(to, "Trade range end");
    const fromMs = Date.parse(fromText);
    const toMs = Date.parse(toText);
    if (!Number.isFinite(fromMs))
      throw new Error("Trade range start must be a valid ISO timestamp");
    if (!Number.isFinite(toMs))
      throw new Error("Trade range end must be a valid ISO timestamp");
    if (fromMs >= toMs)
      throw new Error("Trade range start must be before the end");
    if (toMs - fromMs > MAX_TRADE_RANGE_MS)
      throw new Error("Trade range cannot exceed 30 days");
    return this.get<unknown>(
      `/onchain/networks/solana/pools/${encode(pool)}/trades/range`,
      { from: fromText, to: toText },
    );
  }

  getToken(address: string, includeTopPools = false) {
    const token = requireText(address, "Token address");
    return this.get<unknown>(
      `/onchain/networks/solana/tokens/${encode(token)}`,
      { include: includeTopPools ? "top_pools" : undefined },
    );
  }

  /**
   * Computes completeness from the bucket close time against the injected
   * clock. `data` contains completed candles (the historical contract) while
   * `all` preserves every provider row with its explicit flag so callers can
   * inspect or filter incomplete buckets themselves.
   */
  getOhlcv(
    poolAddress: string,
    timeframe: OhlcvTimeframe,
    aggregate = 1,
    limit = 1000,
  ): Promise<{ data: Candle[]; all: Candle[] }> {
    const pool = requireText(poolAddress, "Pool address");
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new Error("OHLCV limit must be between 1 and 1000");
    const bucketMs = ohlcvBucketMs(timeframe, aggregate);
    const requestStartMs = this.now().getTime();
    return this.get<{ data?: { attributes?: { ohlcv_list?: unknown } } }>(
      `/onchain/networks/solana/pools/${encode(pool)}/ohlcv/${timeframe}`,
      { aggregate, limit },
    ).then((payload) => {
      const rows = payload?.data?.attributes?.ohlcv_list;
      if (rows === undefined || rows === null) return { data: [], all: [] };
      if (!Array.isArray(rows)) throw new Error("Malformed OHLCV response");
      const all = rows.map((row, index) =>
        parseOhlcvRow(row, bucketMs, requestStartMs, index),
      );
      return { data: filterCompleteCandles(all), all };
    });
  }

  /**
   * Assembles an observation from caller-supplied evidence. Candles are kept
   * exactly as supplied; incomplete candles are rejected by the policy boundary
   * rather than silently filtered here.
   */
  async observe(
    identity: PoolIdentity,
    options: {
      trades?: readonly Trade[];
      candles?: readonly Candle[];
      endpoint?: string;
    } = {},
  ): Promise<Observation> {
    const normalized = normalizePoolIdentity(identity);
    const fetchedAt = this.now().toISOString();
    return {
      ...normalized,
      id: `${normalized.poolAddress}:${fetchedAt}`,
      trades: options.trades ?? [],
      candles: options.candles ?? [],
      fetchedAt,
      source: "coingecko",
      endpoint: options.endpoint ?? "unknown",
    };
  }

  async getAllTrades(poolAddress: string): Promise<unknown[]> {
    const pool = requireText(poolAddress, "Pool address");
    const result: unknown[] = [];
    const seenTradeIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    let pageNumber = 1;
    for (;;) {
      const page = await this.getTrades(pool, pageNumber, cursor);
      for (const item of page?.data ?? []) {
        if (item !== null && typeof item === "object" && "id" in item) {
          const id = (item as { id?: unknown }).id;
          if (typeof id === "string") {
            if (seenTradeIds.has(id)) continue;
            seenTradeIds.add(id);
          }
        }
        result.push(item);
      }
      const nextCursor = optionalText(page?.meta?.next_cursor);
      if (!nextCursor) break;
      if (seenCursors.has(nextCursor))
        throw new Error("CoinGecko pagination repeated a cursor");
      seenCursors.add(nextCursor);
      cursor = nextCursor;
      pageNumber += 1;
      if (pageNumber > 1000)
        throw new Error("CoinGecko pagination exceeded 1000 pages");
    }
    return result;
  }
}
