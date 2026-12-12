"use client";

import { useCallback, useEffect, useState } from "react";
import type { ApiError, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import { revisionStore } from "../lib/revision-store";
import { Attribution, State, StatusBadge } from "./ui";
import { Button } from "./ui/button";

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
    <main className="min-h-screen bg-[#141414] p-3 text-white">
      <section
        className="mx-auto max-w-md rounded-2xl border border-white/[0.1] bg-[#212121] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        data-testid="embed-route"
      >
        <header className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-[#d6adf2] text-[11px] font-bold text-[#141414]">
              RS
            </span>
            <div>
              <strong className="block text-xs font-semibold text-white">
                Reference Steward
              </strong>
              <small className="block text-[11px] text-[#979797]">
                Publisher embed
              </small>
            </div>
          </div>
          <StatusBadge
            state={state === "loading" ? "loading" : state}
            testId="embed-feed-status"
          />
        </header>

        <div className="mt-3">
          <h1 className="text-base font-semibold tracking-tight text-white">
            {name}
          </h1>
          {policy ? (
            <small
              className="font-mono text-[11px] text-[#979797]"
              title={`${policy.baseMint} / ${policy.quoteMint}`}
            >
              {short(policy.baseMint, 12)} / {short(policy.quoteMint, 12)}
            </small>
          ) : (
            <small className="text-[11px] text-[#979797]">
              {policyError
                ? "Policy identity unavailable"
                : "Loading policy identity…"}
            </small>
          )}
        </div>

        <div className="mt-3 space-y-2.5">
          {!revision && loading ? (
            <State kind="loading">Loading approved feed…</State>
          ) : !revision && feedError?.status === 404 ? (
            <State
              kind="unavailable"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void load()}
                >
                  Retry
                </Button>
              }
            >
              No feed revision is published for this policy (HTTP 404). The
              embed does not invent one.
            </State>
          ) : !revision && feedError ? (
            <State
              kind="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void load()}
                >
                  Retry
                </Button>
              }
            >
              {feedError.message}
            </State>
          ) : revision ? (
            <>
              <div className="text-2xl font-semibold tracking-tight text-white tabular-nums">
                {revision.status === "live"
                  ? usd(revision.priceUsd)
                  : "Unavailable"}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#979797]">
                <span>
                  Revision{" "}
                  <strong
                    data-testid="embed-revision-number"
                    className="font-mono text-white"
                  >
                    #{revision.revision}
                  </strong>
                </span>
                <span>Updated {formatTimestamp(revision.timestamp)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-[#141414] p-2.5 text-xs">
                <div>
                  <small className="block text-[10px] uppercase tracking-wider text-[#979797]">
                    Active pool
                  </small>
                  <code
                    title={revision.activePoolAddress ?? undefined}
                    className="font-mono text-[#dcdcdc]"
                  >
                    {short(revision.activePoolAddress, 18)}
                  </code>
                </div>
                <div>
                  <small className="block text-[10px] uppercase tracking-wider text-[#979797]">
                    Evidence
                  </small>
                  <code
                    title={revision.evidenceHash}
                    className="font-mono text-[#dcdcdc]"
                  >
                    {short(revision.evidenceHash)}
                  </code>
                </div>
              </div>
              {revision.status === "live" && revision.priceUsd == null ? (
                <p className="text-xs text-[#979797]">
                  The feed is live, but the API did not publish a price for this
                  revision.
                </p>
              ) : null}
              {feedError ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#fd2f3b]/30 bg-[#fd2f3b]/10 px-3 py-2 text-xs text-[#ffc4c8]">
                  <span>
                    Feed refresh failed. Showing the last loaded revision.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void load()}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <State kind="unavailable">
              No approved revision is being served for this policy.
            </State>
          )}

          {sseError ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ff9412]/30 bg-[#ff9412]/10 px-3 py-2 text-xs text-[#ffd7a3]">
              <span>{sseError.message}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSseNonce((value) => value + 1)}
              >
                Retry live feed
              </Button>
            </div>
          ) : null}
        </div>

        <Attribution note="The embed reads the same feed endpoint and revision-store rules as the console." />
      </section>
    </main>
  );
}
