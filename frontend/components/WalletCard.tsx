"use client";

import type { ApiError, Policy } from "../lib/contracts";
import { short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import type { FeedViewState } from "../lib/use-policy-registry";
import { Attribution, State, StatusBadge } from "./ui";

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
    <div className="consumer-card" data-testid="wallet-card">
      <div className="eyebrow">
        Wallet token card <span className="live-dot" />
      </div>

      {showError ? (
        <State
          kind="error"
          action={
            <button type="button" className="text-button" onClick={onRetry}>
              Retry
            </button>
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
          <div className="consumer-price">
            {revision.status === "live"
              ? usd(revision.priceUsd)
              : "Unavailable"}
          </div>
          {revision.status === "live" && revision.priceUsd == null ? (
            <p className="field-note">
              The feed is live but the API did not publish a price for this
              revision.
            </p>
          ) : null}
          <div className="consumer-row">
            <span data-testid="wallet-revision">
              Revision {revision.revision}
            </span>
            <StatusBadge state={state} testId="wallet-status" />
          </div>
          <div className="consumer-pool">
            {revision.status === "live" ? (
              <>
                Pool{" "}
                <code title={revision.activePoolAddress ?? undefined}>
                  {short(revision.activePoolAddress, 18)}
                </code>
              </>
            ) : (
              "No approved source is serving data"
            )}
          </div>
          <div className="consumer-pool">
            Evidence{" "}
            <code title={revision.evidenceHash}>
              {short(revision.evidenceHash)}
            </code>
          </div>
        </>
      ) : feedState === "loading" ? (
        <State kind="loading">Loading approved feed…</State>
      ) : (
        <State kind="unavailable">
          Unavailable — no approved revision is being served.
        </State>
      )}

      <Attribution note="Prices appear only when the API publishes provider-backed data." />
    </div>
  );
}
