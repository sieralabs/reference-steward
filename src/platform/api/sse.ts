import type { IncomingMessage, ServerResponse } from "node:http";
import type { FeedRevision } from "../types";
import { serializeRevision } from "./serialization";

export type SseFilter = string | "*";

interface SseClient {
  filter: SseFilter;
  request: IncomingMessage;
  response: ServerResponse;
  cursor: Map<string, number>;
  queue: FeedRevision[];
  draining: boolean;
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

  constructor(private readonly heartbeatMs = 20_000) {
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
    initial: readonly FeedRevision[] = [],
  ): void {
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    response.write("retry: 2000\n\n");
    const client: SseClient = {
      filter,
      request,
      response,
      cursor: new Map(),
      queue: [],
      draining: false,
    };
    this.clients.add(client);

    for (const revision of initial) this.enqueue(client, revision);
    this.drain(client);

    const remove = () => this.remove(client);
    request.on("close", remove);
    request.on("error", remove);
    response.on("close", remove);
    response.on("error", remove);
    response.flushHeaders?.();
  }

  broadcast(revision: FeedRevision): void {
    for (const client of [...this.clients]) {
      if (client.filter === "*" || client.filter === revision.policyId) {
        this.enqueue(client, revision);
        this.drain(client);
      }
    }
  }

  private enqueue(client: SseClient, revision: FeedRevision): void {
    const cursor = client.cursor.get(revision.policyId) ?? 0;
    if (revision.revision <= cursor) return;
    client.cursor.set(revision.policyId, revision.revision);
    client.queue.push(revision);
  }

  private drain(client: SseClient): void {
    if (client.draining) return;
    client.draining = true;
    try {
      while (client.queue.length) {
        const revision = client.queue.shift();
        if (revision) this.writeRevision(client, revision);
      }
    } finally {
      client.draining = false;
    }
  }

  private writeRevision(client: SseClient, revision: FeedRevision): void {
    if (client.response.writableEnded || client.response.destroyed) {
      this.remove(client);
      return;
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
      client.response.write(frame);
    } catch {
      this.remove(client);
    }
  }

  private heartbeat(): void {
    for (const client of [...this.clients]) {
      if (client.response.writableEnded || client.response.destroyed) {
        this.remove(client);
        continue;
      }
      try {
        client.response.write(": heartbeat\n\n");
      } catch {
        this.remove(client);
      }
    }
  }

  private remove(client: SseClient): void {
    if (!this.clients.delete(client)) return;
    try {
      client.response.end();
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
