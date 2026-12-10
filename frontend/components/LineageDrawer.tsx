"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Lineage, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, isAbsoluteHttpUrl, short, usd } from "../lib/format";
import { Attribution, ErrorNote, State, StatusBadge } from "./ui";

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
  const requestGeneration = useRef(0);
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setError(null);
    try {
      const nextLineage = await feedClient.getLineage(policy.id);
      if (generation !== requestGeneration.current) return;
      setLineage(nextLineage);
    } catch (cause) {
      if (generation !== requestGeneration.current) return;
      setLineage(null);
      setError(toApiError(cause, "Lineage endpoint unavailable."));
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  }, [policy.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (
      dialogRef.current &&
      !dialogRef.current.contains(document.activeElement)
    ) {
      closeButtonRef.current?.focus();
    }
  }, [error, lineage, loading]);

  const receipt = lineage?.receipt ?? null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        ref={dialogRef}
        className="drawer"
        data-testid="lineage-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lineage-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          ref={closeButtonRef}
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Close lineage"
        >
          ×
        </button>
        <div className="eyebrow">Endpoint lineage</div>
        <h2 id="lineage-title">Revision {lineage?.revision.revision ?? "—"}</h2>

        {loading ? (
          <State kind="loading">
            Loading lineage from /lineage/{policy.id}…
          </State>
        ) : error ? (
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
            {error.message}
          </State>
        ) : lineage ? (
          <>
            <div className="lineage-summary">
              <div>
                <small>Policy</small>
                <strong>{policy.name}</strong>
              </div>
              <div>
                <small>Status</small>
                <StatusBadge state={lineage.revision.status} />
              </div>
              <div>
                <small>Evidence</small>
                <code title={lineage.revision.evidenceHash}>
                  {short(lineage.revision.evidenceHash)}
                </code>
              </div>
            </div>

            <div className="lineage">
              <div>
                <b>Observations</b>
                {lineage.observations.length ? (
                  lineage.observations.map((observation) => (
                    <span key={observation.id} className="lineage-observation">
                      <code>{observation.id}</code>
                      <small>
                        {observation.dex} · {short(observation.poolAddress, 12)}{" "}
                        ·{" "}
                        {observation.priceUsd == null
                          ? "price not published"
                          : usd(observation.priceUsd)}{" "}
                        ·{" "}
                        {observation.completeCandles == null
                          ? "candle count unavailable"
                          : `${observation.completeCandles} complete candles`}
                      </small>
                      <small>
                        <code title={observation.baseMint}>
                          {short(observation.baseMint, 10)}
                        </code>{" "}
                        /{" "}
                        <code title={observation.quoteMint}>
                          {short(observation.quoteMint, 10)}
                        </code>{" "}
                        · {formatTimestamp(observation.fetchedAt)}
                      </small>
                    </span>
                  ))
                ) : (
                  <span>No supporting observations returned.</span>
                )}
              </div>

              <div>
                <b>Decision</b>
                <span>
                  {lineage.decision
                    ? `${lineage.decision.action} · ${lineage.decision.reason}`
                    : "No decision recorded for this revision."}
                </span>
                {lineage.decision ? (
                  <small>
                    {lineage.decision.evidencePointers.length} evidence pointers
                    · {formatTimestamp(lineage.decision.timestamp)}
                  </small>
                ) : null}
              </div>

              <div>
                <b>Receipt</b>
                <span>
                  {receipt
                    ? `${receipt.memoStatus} · ${short(receipt.evidenceHash)}`
                    : "No receipt recorded for this revision. Memo anchoring may still be pending."}
                </span>
                {receipt ? (
                  <small>
                    {receipt.id} · bundle {receipt.bundleId ?? "not published"}
                  </small>
                ) : null}
              </div>

              <div>
                <b>Memo transaction</b>
                <span>
                  {receipt && isAbsoluteHttpUrl(receipt.explorerUrl) ? (
                    <a
                      href={receipt.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Solana Explorer ↗
                    </a>
                  ) : receipt ? (
                    "No explorer URL published by the receipt API."
                  ) : (
                    "Not submitted or not yet indexed."
                  )}
                </span>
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
      </aside>
    </div>
  );
}
