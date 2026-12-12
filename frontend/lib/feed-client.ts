import type {
  ApiError,
  Decision,
  FeedClient,
  FeedRevision,
  FeedSubscriptionHandlers,
  History,
  Lineage,
  Policy,
  Receipt,
} from "./contracts";
import {
  ContractError,
  normalizeDecision,
  normalizeHistory,
  normalizeLineage,
  normalizePolicy,
  normalizeReceipt,
  normalizeRevision,
} from "./normalize";

const configuredBase = (process.env.NEXT_PUBLIC_STEWARD_API_URL ?? "").replace(
  /\/+$/,
  "",
);

export const API_BASE_URL = configuredBase;
export const API_BASE_DESCRIPTION = configuredBase || "this origin";

export function apiHref(path: string): string {
  return configuredBase ? `${configuredBase}${path}` : path;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly kind: ApiError["kind"],
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export function toApiError(
  error: unknown,
  fallback = "The API request failed.",
): ApiError {
  if (error instanceof ApiClientError) {
    return { message: error.message, status: error.status, kind: error.kind };
  }
  if (error instanceof ContractError)
    return { message: error.message, kind: "contract" };
  if (error instanceof Error && error.message)
    return { message: error.message, kind: "network" };
  return { message: fallback, kind: "network" };
}

function detailFrom(text: string): string {
  if (!text.trim()) return "";
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      const detail = record.error ?? record.message;
      if (typeof detail === "string" && detail.trim())
        return `: ${detail.trim().slice(0, 160)}`;
    }
  } catch {
    // Non-JSON error bodies are summarized below instead of being rendered as HTML.
  }
  const plain = text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain ? `: ${plain.slice(0, 160)}` : "";
}

export class RestSseFeedClient implements FeedClient {
  constructor(private readonly baseUrl: string = configuredBase) {}

  private url(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const headers = new Headers(init?.headers);
    headers.set("accept", "application/json");
    let response: Response;
    try {
      response = await fetch(this.url(path), {
        ...init,
        cache: "no-store",
        headers,
      });
    } catch (error) {
      throw new ApiClientError(
        `Cannot reach the product API at ${this.baseUrl || "this origin"}. ${error instanceof Error ? error.message : ""}`.trim(),
        undefined,
        "network",
      );
    }

    const text = await response.text();
    if (!response.ok) {
      throw new ApiClientError(
        `Request to ${path} failed (HTTP ${response.status})${detailFrom(text)}`,
        response.status,
        "http",
      );
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      throw new ApiClientError(
        `The API returned HTML for ${path}. The product API is probably not mounted on this origin; configure NEXT_PUBLIC_STEWARD_API_URL or STEWARD_API_PROXY_TARGET.`,
        response.status,
        "contract",
      );
    }
    if (!text.trim())
      throw new ApiClientError(
        `The API returned an empty response for ${path}.`,
        response.status,
        "contract",
      );
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ApiClientError(
        `The API returned invalid JSON for ${path}.`,
        response.status,
        "parse",
      );
    }
  }

  private parsePolicyList(body: unknown, label: string): Policy[] {
    const list = Array.isArray(body)
      ? body
      : body &&
          typeof body === "object" &&
          Array.isArray((body as Record<string, unknown>).policies)
        ? ((body as Record<string, unknown>).policies as unknown[])
        : null;
    if (!list)
      throw new ApiClientError(
        `The ${label} response must be an array or an object with a policies array.`,
        undefined,
        "contract",
      );
    return list.map((item) => normalizePolicy(item));
  }

  async getPolicies(): Promise<Policy[]> {
    return this.parsePolicyList(await this.request("/policies"), "policies");
  }

  async getPolicyVersions(policyId: string): Promise<Policy[]> {
    return this.parsePolicyList(
      await this.request(`/policies/${encodeURIComponent(policyId)}/versions`),
      "policy versions",
    );
  }

  async getFeed(policyId: string): Promise<FeedRevision> {
    return normalizeRevision(
      await this.request(`/feed/${encodeURIComponent(policyId)}`),
      policyId,
    );
  }

  async getHistory(policyId: string): Promise<History> {
    return normalizeHistory(
      await this.request(
        `/feed/${encodeURIComponent(policyId)}/history?format=full`,
      ),
    );
  }

  async getReceipt(receiptId: string): Promise<Receipt> {
    return normalizeReceipt(
      await this.request(`/receipt/${encodeURIComponent(receiptId)}`),
    );
  }

  async getLineage(policyId: string): Promise<Lineage> {
    return normalizeLineage(
      await this.request(`/lineage/${encodeURIComponent(policyId)}`),
      policyId,
    );
  }

  async simulate(policyId: string, observation: unknown): Promise<Decision> {
    const path = `/policies/${encodeURIComponent(policyId)}/simulate`;
    const payload = Array.isArray(observation)
      ? { observations: observation }
      : { observation };
    try {
      const body = await this.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      return normalizeDecision(body);
    } catch (error) {
      if (
        !Array.isArray(observation) &&
        error instanceof ApiClientError &&
        error.status === 405
      ) {
        const body = await this.request(
          `${path}?observation=${encodeURIComponent(JSON.stringify(observation))}`,
        );
        return normalizeDecision(body);
      }
      throw error;
    }
  }

  async savePolicy(
    draft: Record<string, unknown>,
    signature: string,
    mode: "create" | "edit",
  ): Promise<Policy> {
    const id = typeof draft.id === "string" ? draft.id : "";
    if (mode === "edit" && !id)
      throw new ApiClientError(
        "The policy draft needs an id before it can be updated.",
        undefined,
        "contract",
      );
    // The backend normalizes one canonical policy object and verifies the
    // signature over that object. A separate top-level signature field would
    // be ignored, so merge it into the exact draft the operator signed.
    const signedDraft = { ...draft, signature };
    const body = await this.request("/policies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ policy: signedDraft }),
    });
    return normalizePolicy(body);
  }

  subscribe(policyId: string, handlers: FeedSubscriptionHandlers): () => void {
    return this.subscribeTo(
      `/feed/${encodeURIComponent(policyId)}/events`,
      handlers,
      policyId,
    );
  }

  subscribeAll(handlers: FeedSubscriptionHandlers): () => void {
    return this.subscribeTo("/stream", handlers);
  }

  private subscribeTo(
    path: string,
    handlers: FeedSubscriptionHandlers,
    expectedPolicyId?: string,
  ): () => void {
    if (typeof EventSource === "undefined") {
      handlers.onError({
        message: "Live updates require a browser EventSource.",
        kind: "sse",
      });
      return () => undefined;
    }

    let closed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      handlers.onConnecting?.();
      try {
        source = new EventSource(this.url(path));
      } catch (error) {
        handlers.onError({
          message: `Live updates could not start: ${error instanceof Error ? error.message : "unknown error"}`,
          kind: "sse",
        });
        return;
      }

      let opened = false;
      source.onopen = () => {
        opened = true;
        attempt = 0;
        handlers.onOpen?.();
      };

      const handleEvent = (event: MessageEvent<string>) => {
        try {
          const revision = normalizeRevision(
            JSON.parse(event.data) as unknown,
            expectedPolicyId ?? "",
          );
          if (expectedPolicyId && revision.policyId !== expectedPolicyId)
            throw new ContractError(
              "Revision event belongs to a different policy.",
            );
          handlers.onRevision(revision);
        } catch (error) {
          handlers.onError({
            message: `Invalid live revision event: ${error instanceof Error ? error.message : "unknown error"}`,
            kind: "contract",
          });
        }
      };

      source.addEventListener("revision", handleEvent as EventListener);
      source.onmessage = handleEvent;
      source.onerror = () => {
        if (closed) return;
        source?.close();
        source = null;
        const delay = Math.min(1000 * 2 ** attempt, 15_000);
        attempt += 1;
        handlers.onError({
          message: `${opened ? "Live feed disconnected" : "Live feed connection failed"}. Reconnecting in ${Math.round(delay / 1000)}s.`,
          kind: "sse",
        });
        retryTimer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      source?.close();
      source = null;
    };
  }
}

export const feedClient = new RestSseFeedClient();
