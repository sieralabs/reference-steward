"use client";

import { useState } from "react";
import { AlertCircle, Check, Copy, Loader2, ShieldAlert } from "lucide-react";
import type { ApiError } from "../lib/contracts";
import type { FeedViewState } from "../lib/use-policy-registry";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export function State({
  kind,
  children,
  action,
}: {
  kind: "loading" | "error" | "empty" | "unavailable";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  const styles: Record<typeof kind, string> = {
    loading: "border-[#42a0ff]/25 bg-[#42a0ff]/[0.07] text-[#cfe7ff]",
    error: "border-[#fd2f3b]/30 bg-[#fd2f3b]/[0.09] text-[#ffc4c8]",
    unavailable: "border-[#ff9412]/28 bg-[#ff9412]/[0.08] text-[#ffd7a3]",
    empty: "border-white/[0.08] bg-[#141414]/60 text-[#dcdcdc]",
  };

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm",
        styles[kind],
      )}
      role={kind === "error" ? "alert" : undefined}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {kind === "loading" ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#74b9ff]" />
        ) : kind === "error" ? (
          <AlertCircle className="h-4 w-4 shrink-0 text-[#ff6069]" />
        ) : (
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#ffb457]" />
        )}
        <div className="min-w-0 break">{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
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
  const variant =
    state === "live"
      ? "live"
      : state === "error"
        ? "error"
        : state === "loading"
          ? "loading"
          : "unavailable";
  return (
    <Badge variant={variant} data-testid={testId} className="capitalize">
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          state === "live"
            ? "bg-[#31cf76]"
            : state === "error"
              ? "bg-[#fd2f3b]"
              : state === "loading"
                ? "bg-[#42a0ff]"
                : "bg-[#ff9412]",
        )}
      />
      {state}
    </Badge>
  );
}

export function Attribution({ note }: { note?: string }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 text-[11px] text-[#979797]">
      <span className="inline-flex items-center gap-1.5">
        <img
          src="/brand/coingecko-mark.svg"
          alt="CoinGecko"
          width={14}
          height={14}
          className="h-3.5 w-3.5"
        />
        <span>
          Provider data:{" "}
          <strong className="text-[#dcdcdc]">CoinGecko API</strong>
        </span>
      </span>
      {note ? <span className="text-[#8a8f98]">{note}</span> : null}
    </div>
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
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#fd2f3b]/30 bg-[#fd2f3b]/[0.09] px-4 py-2.5 text-sm text-[#ffc4c8]"
      role="alert"
    >
      <span className="break">{error.message}</span>
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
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
      onClick={copy}
      aria-label={`${label} ${value}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#1a1a1a] px-2.5 py-1 text-[11px] font-medium text-[#dcdcdc] transition-colors hover:border-white/25 hover:bg-[#2a2a2a] hover:text-white cursor-pointer"
    >
      {message === "Copied" ? (
        <Check className="h-3 w-3 text-[#31cf76]" />
      ) : (
        <Copy className="h-3 w-3 text-[#979797]" />
      )}
      {message || label}
    </button>
  );
}
