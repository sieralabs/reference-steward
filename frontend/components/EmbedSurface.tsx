"use client";

import { useCallback, useEffect, useState } from "react";
import type { ApiError, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import { revisionStore } from "../lib/revision-store";
import { Attribution, State, StatusBadge } from "./ui";

export function EmbedSurface({ policyId }: { policyId: string }) {
  const revision = usePolicyRevision(policyId);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState<ApiError | null>(null);
  const [policyError, setPolicyError] = useState<ApiError | null>(null);
  const [sseError, setSseError] = useState<ApiError | null>(null);
  const [sseNonce, setSseNonce] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setFeedError(null);
    setPolicyError(null);
    const [feedResult, policyResult] = await Promise.allSettled([
      feedClient.getFeed(policyId),
      feedClient.getPolicies(),
    ]);

    if (feedResult.status === "fulfilled") {
      revisionStore(policyId).apply(feedResult.value);
      setFeedError(null);
    } else {
      setFeedError(toApiError(feedResult.reason, "Feed endpoint unavailable."));
    }

    if (policyResult.status === "fulfilled") {
      setPolicy(
        policyResult.value.find((item) => item.id === policyId) ?? null,
      );
      setPolicyError(null);
    } else {
      setPolicy(null);
      setPolicyError(
        toApiError(policyResult.reason, "Policy identity unavailable."),
      );
    }
    setLoading(false);
  }, [policyId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setSseError(null);
    const unsubscribe = feedClient.subscribe(policyId, {
      onOpen: () => setSseError(null),
      onError: (error) => setSseError(error),
      onRevision: (next) => {
        revisionStore(policyId).apply(next);
      },
    });
    return unsubscribe;
  }, [policyId, sseNonce]);

  const state =
    revision?.status ??
    (feedError
      ? feedError.status === 404
        ? "unavailable"
        : "error"
      : "loading");
  const name = policy?.name ?? `Policy ${short(policyId, 8)}`;

  return (
    <main className="embed-page">
      <section className="embed-shell" data-testid="embed-route">
        <header className="embed-head">
          <div className="embed-brand">
            <span className="brand-mark small">RS</span>
            <div>
              <strong>Reference Steward</strong>
              <small>Publisher embed</small>
            </div>
          </div>
          <StatusBadge
            state={state === "loading" ? "loading" : state}
            testId="embed-feed-status"
          />
        </header>

        <div className="embed-title">
          <h1>{name}</h1>
          {policy ? (
            <small title={`${policy.baseMint} / ${policy.quoteMint}`}>
              {short(policy.baseMint, 12)} / {short(policy.quoteMint, 12)}
            </small>
          ) : (
            <small>
              {policyError
                ? "Policy identity unavailable"
                : "Loading policy identity…"}
            </small>
          )}
        </div>

        {!revision && loading ? (
          <State kind="loading">Loading approved feed…</State>
        ) : !revision && feedError?.status === 404 ? (
          <State
            kind="unavailable"
            action={
              <button
                type="button"
                className="text-button"
                onClick={() => void load()}
              >
                Retry
              </button>
            }
          >
            No feed revision is published for this policy (HTTP 404). The embed
            does not invent one.
          </State>
        ) : !revision && feedError ? (
          <State
            kind="error"
            action={
              <button
                type="button"
                className="text-button"
                onClick={() => void load()}
              >
                Retry
              </button>
            }
          >
            {feedError.message}
          </State>
        ) : revision ? (
          <>
            <div className="embed-price">
              {revision.status === "live"
                ? usd(revision.priceUsd)
                : "Unavailable"}
            </div>
            <div className="embed-meta">
              <span>
                Revision{" "}
                <strong data-testid="embed-revision-number">
                  #{revision.revision}
                </strong>
              </span>
              <span>Updated {formatTimestamp(revision.timestamp)}</span>
            </div>
            <div className="embed-rows">
              <div>
                <small>Active pool</small>
                <code title={revision.activePoolAddress ?? undefined}>
                  {short(revision.activePoolAddress, 18)}
                </code>
              </div>
              <div>
                <small>Evidence</small>
                <code title={revision.evidenceHash}>
                  {short(revision.evidenceHash)}
                </code>
              </div>
            </div>
            {revision.status === "live" && revision.priceUsd == null ? (
              <p className="field-note">
                The feed is live, but the API did not publish a price for this
                revision.
              </p>
            ) : null}
            {feedError ? (
              <div className="inline-error">
                <span>
                  Feed refresh failed. Showing the last loaded revision.
                </span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void load()}
                >
                  Retry
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <State kind="unavailable">
            No approved revision is being served for this policy.
          </State>
        )}

        {sseError ? (
          <div className="inline-error">
            <span>{sseError.message}</span>
            <button
              type="button"
              className="text-button"
              onClick={() => setSseNonce((value) => value + 1)}
            >
              Retry live feed
            </button>
          </div>
        ) : null}

        <Attribution note="The embed reads the same feed endpoint and revision-store rules as the console." />
      </section>
    </main>
  );
}
