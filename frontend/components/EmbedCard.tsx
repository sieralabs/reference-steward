"use client";

import { useState } from "react";
import { AppWindow, Copy, ExternalLink } from "lucide-react";
import type { ApiError, Policy } from "../lib/contracts";
import { short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import type { FeedViewState } from "../lib/use-policy-registry";
import { Attribution, State, StatusBadge } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";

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
    <Card
      className="flex flex-col justify-between bg-[#1b1b1b] p-5"
      data-testid="embed-card"
    >
      <CardContent className="p-0 space-y-4">
        <div className="flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-[0.08em] text-[#979797]">
          <span className="inline-flex items-center gap-2">
            <AppWindow className="h-3.5 w-3.5 text-[#74b9ff]" />
            Publisher embed
          </span>
          <Badge variant="glass" className="font-mono text-[10px]">
            iframe
          </Badge>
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
            Embed unavailable — no approved revision is being served.
          </State>
        ) : revision ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#141414] px-3.5 py-2.5">
              <div className="min-w-0">
                <strong className="block truncate text-sm text-white">
                  {policy.name}
                </strong>
                <small
                  data-testid="embed-revision"
                  className="font-mono text-xs text-[#979797] tabular-nums"
                >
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
            <div className="flex items-center justify-between gap-2 text-xs text-[#979797]">
              <span>Same monotonic store as the wallet card</span>
              <code
                title={revision.evidenceHash}
                className="font-mono text-[#dcdcdc]"
              >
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

        <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141414]">
          <iframe
            className="block h-[250px] w-full border-0"
            data-testid="embed-iframe"
            src={embedPath}
            title={`Publisher embed for ${policy.name}`}
            loading="lazy"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={embedPath} target="_blank" rel="noreferrer">
              Open embed <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={copyEmbedPath}
          >
            <Copy className="h-3.5 w-3.5" />
            {copyState}
          </Button>
        </div>
      </CardContent>

      <Attribution note="The iframe uses the same API and revision store." />
    </Card>
  );
}
