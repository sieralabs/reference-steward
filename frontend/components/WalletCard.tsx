"use client";

import { Wallet } from "lucide-react";
import type { ApiError, Policy } from "../lib/contracts";
import { short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import type { FeedViewState } from "../lib/use-policy-registry";
import { Attribution, State, StatusBadge } from "./ui";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";

export function WalletCard({
  policy,
  feedState,
  error,
  onRetry,
}: {
  policy: Policy;
  feedState: FeedViewState;
  error: ApiError | null;
  onRetry: () => void;
}) {
  const revision = usePolicyRevision(policy.id);
  // A 404 or a failed refresh must win over a cached revision. Otherwise a
  // removed feed would keep rendering as live from the in-memory store.
  const feedMissing =
    (feedState === "unavailable" && (!revision || error?.status === 404)) ||
    (feedState === "error" && error?.status === 404);
  const showError = feedState === "error" && !feedMissing;
  const state: FeedViewState = feedMissing
    ? "unavailable"
    : showError
      ? "error"
      : (revision?.status ?? feedState);

  return (
    <Card
      className="flex flex-col justify-between bg-[#1b1b1b] p-5"
      data-testid="wallet-card"
    >
      <CardContent className="p-0 space-y-4">
        <div className="flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-[0.08em] text-[#979797]">
          <span className="inline-flex items-center gap-2">
            <Wallet className="h-3.5 w-3.5 text-[#d6adf2]" />
            Wallet token card
          </span>
          <span className="h-2 w-2 rounded-full bg-[#31cf76]" />
        </div>

        {showError ? (
          <State
            kind="error"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
              >
                Retry
              </Button>
            }
          >
            {error?.message ?? "The feed endpoint is unavailable."}
          </State>
        ) : feedMissing ? (
          <State kind="unavailable">
            Unavailable — no approved revision is being served.
          </State>
        ) : revision ? (
          <>
            <div className="text-3xl font-semibold tracking-tight text-white tabular-nums">
              {revision.status === "live"
                ? usd(revision.priceUsd)
                : "Unavailable"}
            </div>
            {revision.status === "live" && revision.priceUsd == null ? (
              <p className="text-xs text-[#979797]">
                The feed is live but the API did not publish a price for this
                revision.
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#141414] px-3.5 py-2.5 text-sm">
              <span
                data-testid="wallet-revision"
                className="font-mono text-xs text-[#dcdcdc] tabular-nums"
              >
                Revision {revision.revision}
              </span>
              <StatusBadge state={state} testId="wallet-status" />
            </div>
            <div className="space-y-1.5 text-xs text-[#979797]">
              <div className="flex items-center justify-between gap-2">
                <span>Pool</span>
                {revision.status === "live" ? (
                  <code
                    title={revision.activePoolAddress ?? undefined}
                    className="font-mono text-[#dcdcdc]"
                  >
                    {short(revision.activePoolAddress, 18)}
                  </code>
                ) : (
                  <span className="text-[#ffb457]">
                    No approved source is serving data
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Evidence</span>
                <code
                  title={revision.evidenceHash}
                  className="font-mono text-[#dcdcdc]"
                >
                  {short(revision.evidenceHash)}
                </code>
              </div>
            </div>
          </>
        ) : feedState === "loading" ? (
          <State kind="loading">Loading approved feed…</State>
        ) : (
          <State kind="unavailable">
            Unavailable — no approved revision is being served.
          </State>
        )}
      </CardContent>

      <Attribution note="Prices appear only when the API publishes provider-backed data." />
    </Card>
  );
}
