import type { IncomingMessage, ServerResponse } from "node:http";
import type { FeedRevision } from "../types";
import { serializeRevision } from "./serialization";

export type SseFilter = string | "*";

export const SSE_MAX_PENDING_REVISIONS = 256;
export const SSE_MAX_CLIENTS = 256;
export const SSE_MAX_WILDCARD_CLIENTS = 64;
export const SSE_MAX_POLICY_CLIENTS = 192;

interface SseClient {
  filter: SseFilter;
  request: IncomingMessage;
  response: ServerResponse;
  cursor: Map<string, number>;
  queue: FeedRevision[];
  draining: boolean;
  blocked: boolean;
  drainListenerAttached: boolean;
}

/**
 * Fan-out for feed revisions. Each connection receives an initial snapshot,
 * a named `revision` event, and a compatibility unnamed `data` event (the
 * console's EventSource uses `onmessage`). Heartbeat comments keep proxies from
 * closing idle streams.
 */
export class RevisionBroadcaster {
  private readonly clients = new Set<SseClient>();
  private readonly heartbeatTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly heartbeatMs = 20_000,
    private readonly maxClients = SSE_MAX_CLIENTS,
    private readonly maxWildcardClients = SSE_MAX_WILDCARD_CLIENTS,
    private readonly maxPolicyClients = SSE_MAX_POLICY_CLIENTS,
  ) {
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  add(
    filter: SseFilter,
    request: IncomingMessage,
    response: ServerResponse,
    initial: readonly FeedRevision[] | (() => readonly FeedRevision[]) = [],
  ): boolean {
    const wildcardClients = [...this.clients].filter(
      (client) => client.filter === "*",
    ).length;
    const policyClients = this.clients.size - wildcardClients;
    if (
      this.clients.size >= this.maxClients ||
      (filter === "*"
        ? wildcardClients >= this.maxWildcardClients
        : policyClients >= this.maxPolicyClients)
    )
      return false;
    const snapshot = typeof initial === "function" ? initial() : initial;
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const client: SseClient = {
      filter,
      request,
      response,
      cursor: new Map(),
      queue: [],
      draining: false,
      blocked: false,
      drainListenerAttached: false,
    };
    this.clients.add(client);

    try {
      if (!response.write("retry: 2000\n\n")) this.waitForDrain(client);
    } catch {
      this.remove(client);
      return false;
    }

    for (const revision of snapshot) {
      this.enqueue(client, revision, true);
      this.drain(client);
      if (!this.clients.has(client)) break;
    }

    const remove = () => this.remove(client);
    request.on("close", remove);
    request.on("error", remove);
    response.on("close", remove);
    response.on("error", remove);
    response.flushHeaders?.();
    return true;
  }

  broadcast(revision: FeedRevision): void {
    for (const client of [...this.clients]) {
      if (client.filter === "*" || client.filter === revision.policyId) {
        this.enqueue(client, revision);
        this.drain(client);
      }
    }
  }

  private enqueue(
    client: SseClient,
    revision: FeedRevision,
    snapshot = false,
  ): void {
    const cursor = client.cursor.get(revision.policyId) ?? 0;
    if (revision.revision <= cursor) return;
    if (!snapshot && client.queue.length >= SSE_MAX_PENDING_REVISIONS) {
      this.remove(client, true);
      return;
    }
    client.cursor.set(revision.policyId, revision.revision);
    client.queue.push(revision);
  }

  private drain(client: SseClient): void {
    if (client.draining || client.blocked) return;
    client.draining = true;
    try {
      while (client.queue.length) {
        const revision = client.queue.shift();
        if (revision && !this.writeRevision(client, revision)) return;
      }
    } finally {
      client.draining = false;
    }
  }

  private writeRevision(client: SseClient, revision: FeedRevision): boolean {
    if (client.response.writableEnded || client.response.destroyed) {
      this.remove(client);
      return false;
    }
    const data = JSON.stringify(serializeRevision(revision));
    const eventId = `${revision.policyId}:${revision.revision}`.replace(
      /[\r\n]/g,
      "",
    );
    // Named event for standards-based consumers plus the default-message frame
    // used by the existing operator console.
    const frame =
      `id: ${eventId}\n` +
      `event: revision\ndata: ${data}\n\n` +
      `data: ${data}\n\n`;
    try {
      if (!client.response.write(frame)) this.waitForDrain(client);
      return !client.blocked;
    } catch {
      this.remove(client);
      return false;
    }
  }

  private waitForDrain(client: SseClient): void {
    client.blocked = true;
    if (client.drainListenerAttached) return;
    client.drainListenerAttached = true;
    client.response.once("drain", () => {
      client.drainListenerAttached = false;
      client.blocked = false;
      if (this.clients.has(client)) this.drain(client);
    });
  }

  private heartbeat(): void {
    for (const client of [...this.clients]) {
      if (client.blocked) continue;
      if (client.response.writableEnded || client.response.destroyed) {
        this.remove(client);
        continue;
      }
      try {
        if (!client.response.write(": heartbeat\n\n"))
          this.waitForDrain(client);
      } catch {
        this.remove(client);
      }
    }
  }

  private remove(client: SseClient, destroy = false): void {
    if (!this.clients.delete(client)) return;
    try {
      if (destroy) client.response.destroy();
      else client.response.end();
    } catch {
      // The socket may already be gone.
    }
  }

  close(): void {
    clearInterval(this.heartbeatTimer);
    for (const client of [...this.clients]) this.remove(client);
    this.clients.clear();
  }
}
