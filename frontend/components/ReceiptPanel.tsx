"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock3, ExternalLink, ShieldAlert } from "lucide-react";
import type { ApiError, Lineage, Policy, Receipt } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp, isAbsoluteHttpUrl, short } from "../lib/format";
import { Attribution, ErrorNote, State } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

function memoCopy(status: Receipt["memoStatus"]): {
  title: string;
  detail: string;
} {
  if (status === "verified") {
    return {
      title: "Solana Devnet Memo verified",
      detail:
        "The receipt API reports a finalized Solana Devnet Memo anchor for this evidence hash.",
    };
  }
  if (status === "not-verified") {
    return {
      title: "Devnet Memo not verified",
      detail:
        "The receipt API reports that verification did not pass. Do not treat this evidence as anchored.",
    };
  }
  return {
    title: "Devnet Memo verification pending",
    detail:
      "The receipt exists, but the Solana Devnet Memo transaction has not been finalized yet. This is not a confirmation.",
  };
}

export function ReceiptPanel({ policy }: { policy: Policy }) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [detailError, setDetailError] = useState<ApiError | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setDetailError(null);
    try {
      const nextLineage = await feedClient.getLineage(policy.id);
      setLineage(nextLineage);
      setReceipt(nextLineage.receipt);
      if (nextLineage.receipt) {
        try {
          setReceipt(await feedClient.getReceipt(nextLineage.receipt.id));
        } catch (cause) {
          setDetailError(
            toApiError(cause, "Receipt detail endpoint unavailable."),
          );
        }
      }
    } catch (cause) {
      setLineage(null);
      setReceipt(null);
      setError(toApiError(cause, "Lineage and receipt data are unavailable."));
    } finally {
      setLoading(false);
    }
  }, [policy.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = receipt ? memoCopy(receipt.memoStatus) : null;

  return (
    <Card className="p-5 bg-[#1b1b1b]" data-testid="receipt-view">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/[0.06]">
        <span className="text-sm font-semibold text-white">
          Receipt verification
        </span>
        {receipt ? (
          <Badge
            variant={
              receipt.memoStatus === "verified"
                ? "live"
                : receipt.memoStatus === "not-verified"
                  ? "error"
                  : "unavailable"
            }
          >
            Devnet Memo · {receipt.memoStatus}
          </Badge>
        ) : null}
      </div>

      <div className="mt-4 space-y-4">
        {loading ? (
          <State kind="loading">Loading lineage and receipt data…</State>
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
        ) : receipt && copy ? (
          <>
            <div className="flex items-start gap-3.5 border-b border-white/[0.06] pb-4">
              <div className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#242424]">
                {receipt.memoStatus === "verified" ? (
                  <CheckCircle2 className="h-5 w-5 text-[#31cf76]" />
                ) : receipt.memoStatus === "not-verified" ? (
                  <ShieldAlert className="h-5 w-5 text-[#ff6069]" />
                ) : (
                  <Clock3 className="h-5 w-5 text-[#ffb457]" />
                )}
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  {copy.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#979797]">
                  {copy.detail}
                </p>
              </div>
            </div>

            {detailError ? (
              <ErrorNote error={detailError} onRetry={() => void load()} />
            ) : null}

            <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-[150px_1fr]">
              <dt className="text-[#979797]">Receipt</dt>
              <dd className="break font-mono text-[#dcdcdc]">{receipt.id}</dd>
              <dt className="text-[#979797]">Policy</dt>
              <dd className="font-mono text-[#dcdcdc]">
                {receipt.policyId ?? policy.id}
              </dd>
              <dt className="text-[#979797]">Decision</dt>
              <dd className="break font-mono text-[#dcdcdc]">
                {receipt.decisionId ?? "not published"}
              </dd>
              <dt className="text-[#979797]">Bundle</dt>
              <dd className="break font-mono text-[#dcdcdc]">
                {receipt.bundleId ?? "not published"}
              </dd>
              <dt className="text-[#979797]">Evidence hash</dt>
              <dd className="break font-mono text-[#d6adf2]">
                {receipt.evidenceHash}
              </dd>
              <dt className="text-[#979797]">Memo signature</dt>
              <dd className="break font-mono text-[#dcdcdc]">
                {receipt.memoSignature ?? "not submitted"}
              </dd>
              <dt className="text-[#979797]">Memo status</dt>
              <dd className="font-mono text-white">
                {receipt.memoStatus} (Solana Devnet)
              </dd>
              <dt className="text-[#979797]">Cluster</dt>
              <dd className="font-mono text-[#d6adf2]">Solana Devnet</dd>
              <dt className="text-[#979797]">Created</dt>
              <dd className="text-[#dcdcdc]">
                {formatTimestamp(receipt.createdAt)}
              </dd>
              <dt className="text-[#979797]">Verification</dt>
              <dd>
                {isAbsoluteHttpUrl(receipt.explorerUrl) ? (
                  <a
                    href={receipt.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#74b9ff] hover:underline"
                  >
                    Open Solana Devnet Explorer{" "}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  <span className="text-[#979797]">
                    No explorer URL published by the receipt API.
                  </span>
                )}
              </dd>
            </dl>

            {lineage ? (
              <p className="text-xs text-[#979797]">
                Lineage revision #{lineage.revision.revision} · evidence{" "}
                <code
                  title={lineage.revision.evidenceHash}
                  className="font-mono text-[#dcdcdc]"
                >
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
              Memo anchoring is pending, not requested, or not exposed by the
              API.
            </State>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-white/[0.06] pt-4 text-xs sm:grid-cols-[150px_1fr]">
              <dt className="text-[#979797]">Revision</dt>
              <dd className="font-mono text-white">
                #{lineage.revision.revision}
              </dd>
              <dt className="text-[#979797]">Evidence hash</dt>
              <dd className="break font-mono text-[#d6adf2]">
                {lineage.revision.evidenceHash}
              </dd>
              <dt className="text-[#979797]">Decision</dt>
              <dd className="break font-mono text-[#dcdcdc]">
                {lineage.revision.decisionId ?? "not published"}
              </dd>
            </dl>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load()}
            >
              Refresh receipt data
            </Button>
            <Attribution note="No receipt is fabricated when the API has not returned one." />
          </>
        ) : (
          <State
            kind="empty"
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
            No lineage or receipt data was returned for this policy.
          </State>
        )}
      </div>
    </Card>
  );
}
