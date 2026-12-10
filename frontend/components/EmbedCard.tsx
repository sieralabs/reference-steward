"use client";

import { useState } from "react";
import type { ApiError, Policy } from "../lib/contracts";
import { short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import type { FeedViewState } from "../lib/use-policy-registry";
import { Attribution, State, StatusBadge } from "./ui";

export function EmbedCard({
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
  // Keep the embed honest when a feed disappears: a 404 or failed refresh
  // overrides the cached revision instead of showing a stale live card.
  const feedMissing =
    (feedState === "unavailable" && (!revision || error?.status === 404)) ||
    (feedState === "error" && error?.status === 404);
  const showError = feedState === "error" && !feedMissing;
  const state: FeedViewState = feedMissing
    ? "unavailable"
    : showError
      ? "error"
      : (revision?.status ?? feedState);
  const embedPath = `/embed/${encodeURIComponent(policy.id)}`;
  const [copyState, setCopyState] = useState("Copy embed path");

  const copyEmbedPath = async () => {
    try {
      await navigator.clipboard.writeText(embedPath);
      setCopyState("Copied");
    } catch {
      setCopyState("Copy failed");
    }
    window.setTimeout(() => setCopyState("Copy embed path"), 1600);
  };

  return (
    <div className="consumer-card" data-testid="embed-card">
      <div className="eyebrow">
        Publisher embed <span className="embed-label">iframe</span>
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
          Embed unavailable — no approved revision is being served.
        </State>
      ) : revision ? (
        <>
          <div className="embed-preview">
            <div>
              <strong>{policy.name}</strong>
              <small data-testid="embed-revision">
                Revision {revision.revision} ·{" "}
                {revision.status === "live"
                  ? revision.priceUsd == null
                    ? "Price not published"
                    : usd(revision.priceUsd)
                  : "Unavailable"}
              </small>
            </div>
            <StatusBadge state={state} testId="embed-status" />
          </div>
          <div className="consumer-pool">
            Same monotonic store as the wallet card ·{" "}
            <code title={revision.evidenceHash}>
              {short(revision.evidenceHash)}
            </code>
          </div>
        </>
      ) : feedState === "loading" ? (
        <State kind="loading">Loading embed state…</State>
      ) : (
        <State kind="unavailable">
          Embed unavailable — no approved revision is being served.
        </State>
      )}

      <div className="embed-frame-wrap">
        <iframe
          className="embed-frame"
          data-testid="embed-iframe"
          src={embedPath}
          title={`Publisher embed for ${policy.name}`}
          loading="lazy"
        />
      </div>
      <div className="embed-actions">
        <a
          className="text-button"
          href={embedPath}
          target="_blank"
          rel="noreferrer"
        >
          Open embed ↗
        </a>
        <button type="button" className="text-button" onClick={copyEmbedPath}>
          {copyState}
        </button>
      </div>

      <Attribution note="The iframe uses the same API and revision store." />
    </div>
  );
}
