"use client";

import { useState } from "react";
import type { ApiError } from "../lib/contracts";
import type { FeedViewState } from "../lib/use-policy-registry";

export function State({
  kind,
  children,
  action,
}: {
  kind: "loading" | "error" | "empty" | "unavailable";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={`state state-${kind}`}
      role={kind === "error" ? "alert" : undefined}
    >
      <span className="state-dot" />
      <div className="state-body">{children}</div>
      {action ? <div className="state-action">{action}</div> : null}
    </div>
  );
}

export function StatusBadge({
  state,
  testId,
}: {
  state: FeedViewState;
  testId?: string;
}) {
  return (
    <span className={`badge badge-${state}`} data-testid={testId}>
      {state}
    </span>
  );
}

export function Attribution({ note }: { note?: string }) {
  return (
    <p className="attribution">
      Provider data: <strong>configured market-data source</strong>
      {note ? ` · ${note}` : ""}
    </p>
  );
}

export function ErrorNote({
  error,
  onRetry,
}: {
  error: ApiError;
  onRetry?: () => void;
}) {
  return (
    <div className="inline-error" role="alert">
      <span>{error.message}</span>
      {onRetry ? (
        <button type="button" className="text-button" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function CopyButton({
  value,
  label = "Copy",
}: {
  value: string;
  label?: string;
}) {
  const [message, setMessage] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied");
    } catch {
      setMessage("Copy failed");
    }
    window.setTimeout(() => setMessage(""), 1600);
  };
  return (
    <button
      type="button"
      className="copy-button"
      onClick={copy}
      aria-label={`${label} ${value}`}
    >
      {message || label}
    </button>
  );
}
