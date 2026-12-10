"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Lineage, Policy, Receipt } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, isAbsoluteHttpUrl, short } from "../lib/format";
import { Attribution, ErrorNote, State } from "./ui";

function memoCopy(status: Receipt["memoStatus"]): {
  title: string;
  detail: string;
  symbol: string;
} {
  if (status === "verified") {
    return {
      title: "Memo verified",
      detail:
        "The receipt API reports a verified Solana Memo anchor for this evidence hash.",
      symbol: "✓",
    };
  }
  if (status === "not-verified") {
    return {
      title: "Memo not verified",
      detail:
        "The receipt API reports that verification did not pass. Do not treat this evidence as anchored.",
      symbol: "!",
    };
  }
  return {
    title: "Verification pending",
    detail:
      "The receipt exists, but the Memo transaction has not been verified yet. This is not a confirmation.",
    symbol: "…",
  };
}

export function ReceiptPanel({ policy }: { policy: Policy }) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [detailError, setDetailError] = useState<ApiError | null>(null);
  const requestGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setError(null);
    setDetailError(null);
    try {
      const nextLineage = await feedClient.getLineage(policy.id);
      if (generation !== requestGeneration.current) return;
      setLineage(nextLineage);
      setReceipt(nextLineage.receipt);
      if (nextLineage.receipt) {
        try {
          const nextReceipt = await feedClient.getReceipt(
            nextLineage.receipt.id,
          );
          if (generation !== requestGeneration.current) return;
          setReceipt(nextReceipt);
        } catch (cause) {
          if (generation !== requestGeneration.current) return;
          setDetailError(
            toApiError(cause, "Receipt detail endpoint unavailable."),
          );
        }
      }
    } catch (cause) {
      if (generation !== requestGeneration.current) return;
      setLineage(null);
      setReceipt(null);
      setError(toApiError(cause, "Lineage and receipt data are unavailable."));
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  }, [policy.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = receipt ? memoCopy(receipt.memoStatus) : null;

  return (
    <div className="receipt-view panel" data-testid="receipt-view">
      <div className="panel-title">
        Receipt verification
        {receipt ? (
          <span className={`memo memo-${receipt.memoStatus}`}>
            {receipt.memoStatus}
          </span>
        ) : null}
      </div>

      {loading ? (
        <State kind="loading">Loading lineage and receipt data…</State>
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
      ) : receipt && copy ? (
        <>
          <div className={`receipt-hero receipt-${receipt.memoStatus}`}>
            <div className="checkmark">{copy.symbol}</div>
            <div>
              <h2>{copy.title}</h2>
              <p>{copy.detail}</p>
            </div>
          </div>
          {detailError ? (
            <ErrorNote error={detailError} onRetry={() => void load()} />
          ) : null}
          <button
            type="button"
            className="outline-button"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? "Refreshing receipt data…" : "Refresh receipt data"}
          </button>
          <dl className="spec-list">
            <dt>Receipt</dt>
            <dd>
              <code>{receipt.id}</code>
            </dd>
            <dt>Policy</dt>
            <dd>
              <code>{receipt.policyId ?? policy.id}</code>
            </dd>
            <dt>Decision</dt>
            <dd>
              <code>{receipt.decisionId ?? "not published"}</code>
            </dd>
            <dt>Bundle</dt>
            <dd>
              <code>{receipt.bundleId ?? "not published"}</code>
            </dd>
            <dt>Evidence hash</dt>
            <dd>
              <code className="break">{receipt.evidenceHash}</code>
            </dd>
            <dt>Memo signature</dt>
            <dd>
              <code className="break">
                {receipt.memoSignature ?? "not submitted"}
              </code>
            </dd>
            <dt>Memo status</dt>
            <dd>
              <span className={`memo memo-${receipt.memoStatus}`}>
                {receipt.memoStatus}
              </span>
            </dd>
            <dt>Created</dt>
            <dd>{formatTimestamp(receipt.createdAt)}</dd>
            <dt>Verification</dt>
            <dd>
              {isAbsoluteHttpUrl(receipt.explorerUrl) ? (
                <a href={receipt.explorerUrl} target="_blank" rel="noreferrer">
                  Open Solana Explorer ↗
                </a>
              ) : (
                "No explorer URL published by the receipt API."
              )}
            </dd>
          </dl>
          {lineage ? (
            <p className="field-note">
              Lineage revision #{lineage.revision.revision} · evidence{" "}
              <code title={lineage.revision.evidenceHash}>
                {short(lineage.revision.evidenceHash)}
              </code>
            </p>
          ) : null}
          <Attribution note="Receipt evidence may contain CoinGecko observation data." />
        </>
      ) : lineage ? (
        <>
          <State kind="empty">
            No receipt is recorded for revision #{lineage.revision.revision}.
            Memo anchoring is pending, not requested, or not exposed by the API.
          </State>
          <dl className="spec-list">
            <dt>Revision</dt>
            <dd>#{lineage.revision.revision}</dd>
            <dt>Evidence hash</dt>
            <dd>
              <code className="break">{lineage.revision.evidenceHash}</code>
            </dd>
            <dt>Decision</dt>
            <dd>
              <code>{lineage.revision.decisionId ?? "not published"}</code>
            </dd>
          </dl>
          <button
            type="button"
            className="outline-button"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? "Refreshing receipt data…" : "Refresh receipt data"}
          </button>
          <Attribution note="No receipt is fabricated when the API has not returned one." />
        </>
      ) : (
        <State
          kind="empty"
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
          No lineage or receipt data was returned for this policy.
        </State>
      )}
    </div>
  );
}
