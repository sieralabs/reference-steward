"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, GitBranch, X } from "lucide-react";
import type { ApiError, Lineage, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, isAbsoluteHttpUrl, short, usd } from "../lib/format";
import { Attribution, ErrorNote, State, StatusBadge } from "./ui";
import { Button } from "./ui/button";

export function LineageDrawer({
  policy,
  onClose,
}: {
  policy: Policy;
  onClose: () => void;
}) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLineage(await feedClient.getLineage(policy.id));
    } catch (cause) {
      setLineage(null);
      setError(toApiError(cause, "Lineage endpoint unavailable."));
    } finally {
      setLoading(false);
    }
  }, [policy.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const receipt = lineage?.receipt ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        className="relative h-full w-full max-w-[540px] overflow-y-auto border-l border-white/[0.1] bg-[#141414] p-6 text-white shadow-2xl"
        data-testid="lineage-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lineage-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-[#212121] text-[#dcdcdc] hover:bg-[#2a2a2a] hover:text-white cursor-pointer"
          onClick={onClose}
          aria-label="Close lineage"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
          <GitBranch className="h-3.5 w-3.5" />
          Endpoint lineage
        </div>
        <h2
          id="lineage-title"
          className="mt-1 text-2xl font-semibold tracking-tight text-white tabular-nums"
        >
          Revision {lineage?.revision.revision ?? "—"}
        </h2>

        <div className="mt-5 space-y-4">
          {loading ? (
            <State kind="loading">
              Loading lineage from /lineage/{policy.id}…
            </State>
          ) : error ? (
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
              {error.message}
            </State>
          ) : lineage ? (
            <>
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-[#212121] p-4 sm:grid-cols-3">
                <div className="min-w-0">
                  <small className="block text-[11px] text-[#979797]">
                    Policy
                  </small>
                  <strong className="mt-0.5 block truncate text-sm text-white">
                    {policy.name}
                  </strong>
                </div>
                <div>
                  <small className="block text-[11px] text-[#979797]">
                    Status
                  </small>
                  <div className="mt-1">
                    <StatusBadge state={lineage.revision.status} />
                  </div>
                </div>
                <div className="min-w-0">
                  <small className="block text-[11px] text-[#979797]">
                    Evidence
                  </small>
                  <code
                    title={lineage.revision.evidenceHash}
                    className="mt-1 block truncate font-mono text-xs text-[#dcdcdc]"
                  >
                    {short(lineage.revision.evidenceHash)}
                  </code>
                </div>
              </div>

              <div className="space-y-3">
                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4 space-y-2">
                  <b className="block text-xs uppercase tracking-[0.08em] text-[#979797]">
                    Observations
                  </b>
                  {lineage.observations.length ? (
                    lineage.observations.map((observation) => (
                      <div
                        key={observation.id}
                        className="space-y-1 rounded-xl border border-white/[0.06] bg-[#141414] p-3 text-xs"
                      >
                        <code className="block break font-mono text-[#d6adf2]">
                          {observation.id}
                        </code>
                        <small className="block text-[#dcdcdc]">
                          {observation.dex} ·{" "}
                          {short(observation.poolAddress, 12)} ·{" "}
                          {observation.priceUsd == null
                            ? "price not published"
                            : usd(observation.priceUsd)}{" "}
                          ·{" "}
                          {observation.completeCandles == null
                            ? "candle count unavailable"
                            : `${observation.completeCandles} complete candles`}
                        </small>
                        <small className="block text-[#979797]">
                          <code title={observation.baseMint}>
                            {short(observation.baseMint, 10)}
                          </code>{" "}
                          /{" "}
                          <code title={observation.quoteMint}>
                            {short(observation.quoteMint, 10)}
                          </code>{" "}
                          · {formatTimestamp(observation.fetchedAt)}
                        </small>
                      </div>
                    ))
                  ) : (
                    <span className="block text-sm text-[#979797]">
                      No supporting observations returned.
                    </span>
                  )}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4 space-y-1">
                  <b className="block text-xs uppercase tracking-[0.08em] text-[#979797]">
                    Decision
                  </b>
                  <span className="block text-sm text-white break">
                    {lineage.decision
                      ? `${lineage.decision.action} · ${lineage.decision.reason}`
                      : "No decision recorded for this revision."}
                  </span>
                  {lineage.decision ? (
                    <small className="block text-xs text-[#979797]">
                      {lineage.decision.evidencePointers.length} evidence
                      pointers · {formatTimestamp(lineage.decision.timestamp)}
                    </small>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4 space-y-1">
                  <b className="block text-xs uppercase tracking-[0.08em] text-[#979797]">
                    Receipt
                  </b>
                  <span className="block text-sm text-white break">
                    {receipt
                      ? `${receipt.memoStatus} · ${short(receipt.evidenceHash)}`
                      : "No receipt recorded for this revision. Memo anchoring may still be pending."}
                  </span>
                  {receipt ? (
                    <small className="block font-mono text-xs text-[#979797] break">
                      {receipt.id} · bundle{" "}
                      {receipt.bundleId ?? "not published"}
                    </small>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4 space-y-1">
                  <b className="block text-xs uppercase tracking-[0.08em] text-[#979797]">
                    Memo transaction
                  </b>
                  <div className="text-sm text-[#dcdcdc]">
                    {receipt && isAbsoluteHttpUrl(receipt.explorerUrl) ? (
                      <a
                        href={receipt.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-[#74b9ff] hover:underline"
                      >
                        Open Solana Explorer{" "}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : receipt ? (
                      "No explorer URL published by the receipt API."
                    ) : (
                      "Not submitted or not yet indexed."
                    )}
                  </div>
                </div>
              </div>

              {error ? (
                <ErrorNote error={error} onRetry={() => void load()} />
              ) : null}
              <Attribution note="Observation prices are shown only when the lineage API returns them." />
            </>
          ) : (
            <State kind="empty">No lineage was returned for this policy.</State>
          )}
        </div>
      </aside>
    </div>
  );
}
