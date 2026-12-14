"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ExternalLink,
  GitBranch,
  History as HistoryIcon,
  Layers,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
} from "lucide-react";
import type { ApiError, Decision, Policy } from "../lib/contracts";
import { API_BASE_DESCRIPTION, apiHref, feedClient } from "../lib/feed-client";
import { formatTimestamp, short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import { lastDecision } from "../lib/normalize";
import {
  feedViewState,
  usePolicyRegistry,
  type PolicyEntry,
} from "../lib/use-policy-registry";
import { cn } from "../lib/utils";
import { EmbedCard } from "./EmbedCard";
import {
  FaqAndFooter,
  GuardrailsSection,
  HeroSection,
  LandingHeader,
  OPEN_POLICIES_EVENT,
  PricingSection,
} from "./LandingSections";
import { LineageDrawer } from "./LineageDrawer";
import { MobileBottomNav } from "./MobileBottomNav";
import { PolicyEditor } from "./PolicyEditor";
import { ReceiptPanel } from "./ReceiptPanel";
import { SharedRevision } from "./SharedRevision";
import { SimulatorPanel } from "./SimulatorPanel";
import { Attribution, CopyButton, ErrorNote, State, StatusBadge } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { WalletCard } from "./WalletCard";

type Tab = "overview" | "simulator" | "receipt";
type SidebarNav = "console" | "policies" | "receipts";
type EditorState = { mode: "create" } | { mode: "edit"; policy: Policy };
type SseState = {
  state: "idle" | "connecting" | "open" | "error";
  message: string | null;
};

function scrollToSection(id: string) {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: React.ReactNode;
  detail: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-[#979797]">
        {label}
      </span>
      <strong className="mt-1.5 block text-2xl font-semibold tracking-tight text-white tabular-nums">
        {value}
      </strong>
      <small className="mt-1 block truncate text-xs text-[#979797]">
        {detail}
      </small>
    </div>
  );
}

function PolicyRow({
  entry,
  selected,
  onSelect,
}: {
  entry: PolicyEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  const state = feedViewState(entry);
  const decision = lastDecision(entry.decisions);
  return (
    <button
      type="button"
      className={cn(
        "grid w-full grid-cols-1 gap-2 px-4 py-3.5 text-left transition-colors cursor-pointer sm:grid-cols-[1.5fr_0.8fr_1fr_0.55fr_1.3fr_24px] sm:items-center",
        selected
          ? "bg-[#2a2a2a] shadow-[inset_2px_0_0_#d6adf2]"
          : "bg-transparent hover:bg-white/[0.03]",
      )}
      data-testid="policy-row"
      aria-label={`${entry.policy.name} ${entry.policy.id}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="min-w-0">
        <b className="block truncate text-sm font-semibold text-white">
          {entry.policy.name}
        </b>
        <small
          className="block truncate font-mono text-[11px] text-[#979797]"
          title={`${entry.policy.baseMint} / ${entry.policy.quoteMint}`}
        >
          {short(entry.policy.baseMint, 10)} /{" "}
          {short(entry.policy.quoteMint, 10)}
        </small>
      </span>
      <span>
        <StatusBadge state={state} />
      </span>
      <span className="hidden sm:block truncate">
        <code
          title={entry.revision?.activePoolAddress ?? undefined}
          className="font-mono text-xs text-[#dcdcdc]"
        >
          {short(entry.revision?.activePoolAddress, 10)}
        </code>
      </span>
      <span className="font-mono text-xs font-semibold text-white tabular-nums">
        #{entry.revision?.revision ?? "—"}
      </span>
      <span className="min-w-0 text-xs text-[#dcdcdc]">
        <span className="capitalize">
          {decision?.action ??
            (entry.revision?.decisionId ? "decision pending" : "—")}
        </span>
        <small className="block truncate text-[11px] text-[#979797]">
          {decision
            ? formatTimestamp(decision.timestamp)
            : entry.historyError
              ? "history endpoint error"
              : entry.historyLoading
                ? "loading history…"
                : ""}
        </small>
      </span>
      <ChevronRight className="hidden h-4 w-4 text-[#6a6a6a] sm:block" />
    </button>
  );
}

type HistoryEntry =
  | { kind: "event"; decision: Decision }
  | {
      kind: "hold-streak";
      id: string;
      count: number;
      reason: string;
      newestTimestamp: string;
      oldestTimestamp: string;
    };

function compactHoldStreaks(decisions: Decision[]): HistoryEntry[] {
  const result: HistoryEntry[] = [];
  let index = 0;
  while (index < decisions.length) {
    const current = decisions[index];
    result.push({ kind: "event", decision: current });
    if (current.action === "hold") {
      let end = index + 1;
      while (
        end < decisions.length &&
        decisions[end].action === "hold" &&
        decisions[end].reason === current.reason
      ) {
        end += 1;
      }
      const repeatedCount = end - (index + 1);
      if (repeatedCount > 0) {
        result.push({
          kind: "hold-streak",
          id: `streak:${current.id}:${repeatedCount}`,
          count: repeatedCount,
          reason: current.reason,
          newestTimestamp: decisions[index + 1].timestamp,
          oldestTimestamp: decisions[end - 1].timestamp,
        });
      }
      index = end;
    } else {
      index += 1;
    }
  }
  return result;
}

const HISTORY_PAGE_SIZE = 5;

function PaginationBar({
  totalItems,
  pageSize,
  page,
  onPageChange,
}: {
  totalItems: number;
  pageSize: number;
  page: number;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalPages <= 1) return null;
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
      <span className="text-[11px] text-[#979797] tabular-nums">
        Showing {startIndex + 1}–{Math.min(startIndex + pageSize, totalItems)}{" "}
        of {totalItems}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
        >
          Prev
        </Button>
        {Array.from({ length: totalPages }, (_, index) => {
          const pageNumber = index + 1;
          return (
            <Button
              key={pageNumber}
              type="button"
              size="sm"
              variant={pageNumber === currentPage ? "lavender" : "outline"}
              onClick={() => onPageChange(pageNumber)}
              className="min-w-[32px] px-2 tabular-nums"
            >
              {pageNumber}
            </Button>
          );
        })}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

function DecisionHistory({
  entry,
  onRetry,
}: {
  entry: PolicyEntry;
  onRetry: () => void;
}) {
  const [compact, setCompact] = useState(true);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [entry.policy.id, compact]);

  const items = useMemo<HistoryEntry[]>(() => {
    if (compact) return compactHoldStreaks(entry.decisions);
    return entry.decisions.map((decision) => ({ kind: "event", decision }));
  }, [compact, entry.decisions]);

  const totalPages = Math.max(1, Math.ceil(items.length / HISTORY_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * HISTORY_PAGE_SIZE;
  const visibleItems = items.slice(startIndex, startIndex + HISTORY_PAGE_SIZE);
  const hasCollapsedHolds = compact && items.length < entry.decisions.length;

  return (
    <Card className="p-5 bg-[#1b1b1b]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-white">
            Append-only decision history
          </span>
          <Badge variant="default" className="font-mono tabular-nums">
            {entry.decisions.length} events
          </Badge>
        </div>
        {entry.decisions.length > 1 ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={compact ? "lavender" : "outline"}
              onClick={() => setCompact(true)}
            >
              Dedupe holds
            </Button>
            <Button
              type="button"
              size="sm"
              variant={!compact ? "lavender" : "outline"}
              onClick={() => setCompact(false)}
            >
              All ({entry.decisions.length})
            </Button>
          </div>
        ) : null}
      </div>
      <div className="mt-3 divide-y divide-white/[0.06]">
        {entry.historyLoading ? (
          <div className="py-2">
            <State kind="loading">Loading decision history…</State>
          </div>
        ) : entry.historyError ? (
          <div className="py-2">
            <ErrorNote error={entry.historyError} onRetry={onRetry} />
          </div>
        ) : entry.decisions.length === 0 ? (
          <div className="py-2">
            <State kind="empty">No decisions recorded for this policy.</State>
          </div>
        ) : (
          <>
            {visibleItems.map((item) =>
              item.kind === "hold-streak" ? (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs text-[#ffb457]"
                >
                  <span>
                    +{item.count} repeated hold checks collapsed ({item.reason})
                  </span>
                  <span className="font-mono text-[11px] text-[#979797]">
                    {formatTimestamp(item.oldestTimestamp)} →{" "}
                    {formatTimestamp(item.newestTimestamp)}
                  </span>
                </div>
              ) : (
                <div
                  className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[92px_1fr_auto] sm:items-center"
                  key={item.decision.id}
                >
                  <div>
                    <Badge
                      variant={
                        item.decision.action === "restore" ||
                        item.decision.action === "publish" ||
                        item.decision.action === "switch"
                          ? "live"
                          : item.decision.action === "rollback"
                            ? "error"
                            : "unavailable"
                      }
                    >
                      {item.decision.action}
                    </Badge>
                  </div>
                  <div className="min-w-0">
                    <b className="block text-xs font-medium text-white break">
                      {item.decision.reason}
                    </b>
                    <small className="block text-[11px] text-[#979797]">
                      {item.decision.evidencePointers.length} evidence pointers
                      · {formatTimestamp(item.decision.timestamp)}
                    </small>
                  </div>
                  <code className="truncate font-mono text-[11px] text-[#6a6a6a]">
                    {item.decision.id}
                  </code>
                </div>
              ),
            )}
            {totalPages > 1 ? (
              <PaginationBar
                totalItems={items.length}
                pageSize={HISTORY_PAGE_SIZE}
                page={currentPage}
                onPageChange={setPage}
              />
            ) : hasCollapsedHolds ? (
              <div className="pt-2 text-center text-[11px] text-[#6a6a6a]">
                Showing state transitions and summarized hold streaks. Click All
                for every raw event.
              </div>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}

function FeedPanel({
  entry,
  revision,
  onRetry,
}: {
  entry: PolicyEntry;
  revision: ReturnType<typeof usePolicyRevision>;
  onRetry: () => void;
}) {
  const state = feedViewState(entry);
  const policy = entry.policy;
  return (
    <Card className="p-5 bg-[#1b1b1b]">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <span className="text-sm font-semibold text-white">Current feed</span>
        <StatusBadge state={state} testId="feed-status" />
      </div>

      <div className="mt-4 space-y-4">
        {entry.feedError && revision ? (
          <ErrorNote error={entry.feedError} onRetry={onRetry} />
        ) : null}

        {revision ? (
          <>
            {revision.status === "unavailable" ? (
              <State kind="unavailable">
                Unavailable — no fresh corroborated source is serving data.
              </State>
            ) : (
              <div className="grid grid-cols-1 gap-4 border-b border-white/[0.06] pb-4 sm:grid-cols-3">
                <div>
                  <small className="block text-[11px] text-[#979797]">
                    Serving price
                  </small>
                  <strong className="mt-0.5 block text-xl font-semibold text-white tabular-nums">
                    {usd(revision.priceUsd)}
                  </strong>
                </div>
                <div className="min-w-0">
                  <small className="block text-[11px] text-[#979797]">
                    Active pool
                  </small>
                  <code
                    title={revision.activePoolAddress ?? undefined}
                    className="mt-1 block truncate font-mono text-xs text-[#dcdcdc]"
                  >
                    {short(revision.activePoolAddress, 16)}
                  </code>
                </div>
                <div>
                  <small className="block text-[11px] text-[#979797]">
                    Revision
                  </small>
                  <strong className="mt-0.5 block font-mono text-lg font-semibold text-[#5ee89b] tabular-nums">
                    #{revision.revision}
                  </strong>
                </div>
              </div>
            )}
            {revision.status === "live" && revision.priceUsd == null ? (
              <p className="text-xs text-[#979797]">
                The API reports a live feed but did not publish a price for this
                revision.
              </p>
            ) : null}

            <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-[120px_1fr]">
              <dt className="text-[#979797]">Base mint</dt>
              <dd className="flex items-center justify-between gap-2 min-w-0">
                <code className="break font-mono text-[#dcdcdc]">
                  {policy.baseMint}
                </code>
                <CopyButton value={policy.baseMint} />
              </dd>
              <dt className="text-[#979797]">Quote mint</dt>
              <dd className="flex items-center justify-between gap-2 min-w-0">
                <code className="break font-mono text-[#dcdcdc]">
                  {policy.quoteMint}
                </code>
                <CopyButton value={policy.quoteMint} />
              </dd>
              <dt className="text-[#979797]">Active pool</dt>
              <dd className="flex items-center justify-between gap-2 min-w-0">
                <code className="break font-mono text-[#dcdcdc]">
                  {revision.activePoolAddress ?? "not published"}
                </code>
                {revision.activePoolAddress ? (
                  <CopyButton value={revision.activePoolAddress} />
                ) : null}
              </dd>
              <dt className="text-[#979797]">Evidence hash</dt>
              <dd className="flex items-center justify-between gap-2 min-w-0">
                <code className="break font-mono text-[#d6adf2]">
                  {revision.evidenceHash}
                </code>
                <CopyButton value={revision.evidenceHash} />
              </dd>
              <dt className="text-[#979797]">Decision</dt>
              <dd className="min-w-0">
                <code className="break font-mono text-[#dcdcdc]">
                  {revision.decisionId ?? "not published"}
                </code>
              </dd>
              <dt className="text-[#979797]">Observation</dt>
              <dd className="min-w-0">
                <code className="break font-mono text-[#dcdcdc]">
                  {revision.observationId ?? "not published"}
                </code>
              </dd>
              <dt className="text-[#979797]">Updated</dt>
              <dd className="text-[#dcdcdc]">
                {formatTimestamp(revision.timestamp)}
              </dd>
              <dt className="text-[#979797]">Signature</dt>
              <dd className="min-w-0">
                <code className="break font-mono text-[#979797]">
                  {revision.signature ?? "not published"}
                </code>
              </dd>
            </dl>
            {entry.feedError ? (
              <p className="text-xs text-[#ffb457]">
                The refresh failed; the revision above is the last successful
                response.
              </p>
            ) : null}
          </>
        ) : state === "loading" ? (
          <State kind="loading">Loading feed revision…</State>
        ) : state === "error" && entry.feedError ? (
          <State
            kind="error"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
              >
                Retry feed
              </Button>
            }
          >
            {entry.feedError.message}
          </State>
        ) : (
          <State
            kind="unavailable"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
              >
                Check again
              </Button>
            }
          >
            {entry.feedError?.status === 404
              ? "No feed revision is published for this policy (HTTP 404)."
              : "No approved revision is being served for this policy."}
          </State>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 text-[11px] text-[#979797]">
        <span className="uppercase tracking-[0.08em] text-[#6a6a6a]">
          Live JSON:
        </span>
        {[
          {
            label: `/feed/${policy.id}`,
            path: `/feed/${encodeURIComponent(policy.id)}`,
          },
          {
            label: `/lineage/${policy.id}`,
            path: `/lineage/${encodeURIComponent(policy.id)}`,
          },
          {
            label: `/feed/${policy.id}/history`,
            path: `/feed/${encodeURIComponent(policy.id)}/history`,
          },
          ...(revision?.decisionId
            ? [
                {
                  label: "/receipt/latest",
                  path: `/receipt/latest?policyId=${encodeURIComponent(policy.id)}`,
                },
              ]
            : []),
        ].map((item) => (
          <a
            key={item.path}
            href={apiHref(item.path)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#141414] px-2 py-0.5 font-mono text-[#dcdcdc] transition-colors hover:border-[#d6adf2]/40 hover:text-white"
          >
            <span>{item.label}</span>
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        ))}
      </div>
      <Attribution note="Prices are rendered only when returned by the feed API." />
    </Card>
  );
}

function PolicyControls({
  policy,
  onEdit,
}: {
  policy: Policy;
  onEdit: () => void;
}) {
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<Policy[] | null>(null);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsPage, setVersionsPage] = useState(1);

  useEffect(() => {
    setVersionsOpen(false);
    setVersions(null);
    setVersionsError(null);
    setVersionsPage(1);
  }, [policy.id, policy.version]);

  const toggleVersions = async () => {
    const next = !versionsOpen;
    setVersionsOpen(next);
    if (!next || versions !== null || versionsLoading) return;
    setVersionsLoading(true);
    setVersionsError(null);
    try {
      setVersions(await feedClient.getPolicyVersions(policy.id));
    } catch (cause) {
      setVersionsError(
        cause instanceof Error
          ? cause.message
          : "Failed to load policy versions",
      );
    } finally {
      setVersionsLoading(false);
    }
  };

  return (
    <Card className="p-5 bg-[#1b1b1b]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <span className="text-sm font-semibold text-white">
          Policy controls
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={versionsOpen ? "lavender" : "outline"}
            size="sm"
            onClick={() => void toggleVersions()}
          >
            <HistoryIcon className="h-3.5 w-3.5" />
            Versions
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onEdit}>
            Edit policy
          </Button>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-1 gap-x-4 gap-y-2.5 text-xs sm:grid-cols-[135px_1fr]">
        <dt className="text-[#979797]">Exact identity</dt>
        <dd className="space-y-1 min-w-0">
          <code className="block break font-mono text-[#dcdcdc]">
            {policy.baseMint}
          </code>
          <code className="block break font-mono text-[#dcdcdc]">
            {policy.quoteMint}
          </code>
        </dd>
        <dt className="text-[#979797]">Approved pools</dt>
        <dd className="space-y-1 min-w-0">
          {policy.approvedPools.length ? (
            policy.approvedPools.map((pool) => (
              <code key={pool} className="block break font-mono text-[#74b9ff]">
                {pool}
              </code>
            ))
          ) : (
            <span className="text-[#979797]">No approved pools returned.</span>
          )}
        </dd>
        <dt className="text-[#979797]">Corroboration</dt>
        <dd className="text-white">
          {policy.corroborationThreshold == null
            ? "Not published"
            : `${policy.corroborationThreshold} independent observations`}
        </dd>
        <dt className="text-[#979797]">Hysteresis</dt>
        <dd className="text-white">
          {policy.hysteresisWindow == null
            ? "Not published"
            : `${policy.hysteresisWindow} checks`}
        </dd>
        <dt className="text-[#979797]">Max observation age</dt>
        <dd className="text-white">
          {policy.maxObservationAgeMs == null
            ? "Not published"
            : `${Math.round(policy.maxObservationAgeMs / 1000)}s`}
        </dd>
        <dt className="text-[#979797]">Hold after failures</dt>
        <dd className="text-white">
          {policy.holdAfterFailures == null
            ? "Not published"
            : `${policy.holdAfterFailures} checks`}
        </dd>
        <dt className="text-[#979797]">Signer</dt>
        <dd className="min-w-0">
          <code className="break font-mono text-[#dcdcdc]">
            {policy.signer ?? "not published"}
          </code>
        </dd>
        <dt className="text-[#979797]">Policy signature</dt>
        <dd className="min-w-0">
          <code className="break font-mono text-[#979797]">
            {policy.signature ?? "not published"}
          </code>
        </dd>
      </dl>
      {versionsOpen ? (
        <div className="mt-4 border-t border-white/[0.06] pt-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-white">
              Retained signed versions
            </span>
            <a
              href={apiHref(
                `/policies/${encodeURIComponent(policy.id)}/versions`,
              )}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#d6adf2] hover:underline"
            >
              /policies/{policy.id}/versions{" "}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
          {versionsLoading ? (
            <State kind="loading">Loading policy versions…</State>
          ) : versionsError ? (
            <State kind="error">{versionsError}</State>
          ) : !versions || versions.length === 0 ? (
            <State kind="empty">No retained policy versions returned.</State>
          ) : (
            <div className="divide-y divide-white/[0.06] text-xs">
              {versions
                .slice(
                  (Math.min(
                    versionsPage,
                    Math.max(1, Math.ceil(versions.length / HISTORY_PAGE_SIZE)),
                  ) -
                    1) *
                    HISTORY_PAGE_SIZE,
                  Math.min(
                    versionsPage,
                    Math.max(1, Math.ceil(versions.length / HISTORY_PAGE_SIZE)),
                  ) * HISTORY_PAGE_SIZE,
                )
                .map((ver) => (
                  <div
                    key={`${ver.id}:v${ver.version ?? "0"}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="font-mono font-semibold text-white">
                      v{ver.version ?? "?"}
                    </span>
                    <span className="text-[#979797]">
                      {ver.approvedPools.length} pools · quorum{" "}
                      {ver.corroborationThreshold ?? "—"} · hysteresis{" "}
                      {ver.hysteresisWindow ?? "—"}
                    </span>
                    <code className="truncate font-mono text-[11px] text-[#6a6a6a]">
                      {short(ver.signature, 10)}
                    </code>
                  </div>
                ))}
              <PaginationBar
                totalItems={versions.length}
                pageSize={HISTORY_PAGE_SIZE}
                page={versionsPage}
                onPageChange={setVersionsPage}
              />
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
}

export function ConsoleApp() {
  const registry = usePolicyRegistry();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const userSelectedRef = useRef(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [activeNav, setActiveNav] = useState<SidebarNav>("console");
  const [drawer, setDrawer] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [sse, setSse] = useState<SseState>({ state: "idle", message: null });
  const [sseNonce, setSseNonce] = useState(0);

  const {
    policies,
    entries,
    loading,
    error,
    refreshAll,
    refreshPolicy,
    applyRevision,
  } = registry;

  useEffect(() => {
    if (policies.length === 0) {
      userSelectedRef.current = false;
      if (selectedId) setSelectedId(null);
      return;
    }
    const livePolicy = policies.find(
      (policy) => feedViewState(entries[policy.id]) === "live",
    );
    if (!selectedId || !policies.some((policy) => policy.id === selectedId)) {
      setSelectedId((livePolicy ?? policies[0]).id);
    } else if (
      !userSelectedRef.current &&
      livePolicy &&
      selectedId !== livePolicy.id
    ) {
      setSelectedId(livePolicy.id);
    }
  }, [policies, entries, selectedId]);

  const selectedPolicy = useMemo(
    () =>
      selectedId
        ? (policies.find((policy) => policy.id === selectedId) ?? null)
        : null,
    [policies, selectedId],
  );
  const selectedEntry = selectedId ? entries[selectedId] : undefined;
  const sharedRevision = usePolicyRevision(selectedId);
  const selectedState = feedViewState(selectedEntry);

  useEffect(() => {
    setSse({ state: "connecting", message: null });
    // One global subscription keeps every row, metric, and history panel in
    // sync. Per-policy subscriptions would miss revisions for unselected rows.
    const unsubscribe = feedClient.subscribeAll({
      onConnecting: () => setSse({ state: "connecting", message: null }),
      onOpen: () => setSse({ state: "open", message: null }),
      onError: (apiError: ApiError) =>
        setSse({ state: "error", message: apiError.message }),
      onRevision: (revision) => {
        applyRevision(revision.policyId, revision);
      },
    });
    return unsubscribe;
  }, [sseNonce, applyRevision]);

  const retrySelected = useCallback(() => {
    if (!selectedId) return;
    void refreshPolicy(selectedId);
    setSseNonce((value) => value + 1);
  }, [refreshPolicy, selectedId]);

  const openConsole = () => {
    setTab("overview");
    setActiveNav("console");
  };

  const openPolicies = () => {
    setActiveNav("policies");
  };

  const openReceipts = () => {
    setTab("receipt");
    setActiveNav("receipts");
  };

  useEffect(() => {
    const activatePolicies = () => {
      setActiveNav("policies");
      document
        .getElementById("console")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const syncPoliciesHash = () => {
      if (window.location.hash === "#policy-registry") {
        activatePolicies();
      }
    };
    syncPoliciesHash();
    window.addEventListener("hashchange", syncPoliciesHash);
    window.addEventListener(OPEN_POLICIES_EVENT, activatePolicies);
    return () => {
      window.removeEventListener("hashchange", syncPoliciesHash);
      window.removeEventListener(OPEN_POLICIES_EVENT, activatePolicies);
    };
  }, []);

  const liveCount = policies.filter(
    (policy) => feedViewState(entries[policy.id]) === "live",
  ).length;
  const feedsLoading =
    loading ||
    policies.some((policy) => feedViewState(entries[policy.id]) === "loading");
  const attentionCount = policies.filter((policy) => {
    const state = feedViewState(entries[policy.id]);
    return state === "unavailable" || state === "error";
  }).length;

  const connectionLabel =
    sse.state === "open"
      ? "SSE connected · ~4m poll"
      : sse.state === "error"
        ? "SSE interrupted · ~4m poll"
        : sse.state === "connecting"
          ? "Connecting SSE…"
          : "SSE idle · ~4m poll";

  return (
    <div className="min-h-screen bg-[#1a1a1a] text-white">
      <LandingHeader
        liveCount={liveCount}
        totalCount={policies.length}
        loading={feedsLoading}
      />

      <HeroSection
        policiesCount={policies.length}
        liveCount={liveCount}
        loading={feedsLoading}
      />

      <main
        id="console"
        className="mx-auto max-w-[1280px] px-4 pb-12 sm:px-6 lg:px-10"
      >
        <div className="overflow-hidden rounded-[28px] border border-white/[0.1] bg-[#0d0d0d] shadow-[0_32px_80px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#141414] px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
                <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
                <span className="h-3 w-3 rounded-full bg-[#28c840]" />
              </div>
              <span className="text-xs font-medium text-[#979797]">
                Steward Operator Workspace ·{" "}
                <span className="text-[#dcdcdc]">{API_BASE_DESCRIPTION}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="default"
                title={`Product API: ${API_BASE_DESCRIPTION}`}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    sse.state === "open"
                      ? "bg-[#31cf76]"
                      : sse.state === "error"
                        ? "bg-[#fd2f3b]"
                        : "bg-[#ff9412]",
                  )}
                />
                {selectedPolicy?.network ?? "Network not loaded"}
              </Badge>
              <Badge
                variant={
                  sse.state === "open"
                    ? "live"
                    : sse.state === "error"
                      ? "error"
                      : "default"
                }
              >
                {connectionLabel}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshAll()}
                disabled={loading}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", loading ? "animate-spin" : "")}
                />
                {loading ? "Refreshing…" : "Refresh data"}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr]">
            <aside className="hidden lg:flex flex-col justify-between border-r border-white/[0.08] bg-[#141414] p-4">
              <div className="space-y-1.5">
                <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.1em] text-[#6a6a6a]">
                  Workspace
                </div>
                <button
                  type="button"
                  onClick={openConsole}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                    activeNav === "console"
                      ? "bg-[#2a2a2a] text-white shadow-[inset_2px_0_0_#d6adf2]"
                      : "text-[#979797] hover:bg-white/[0.05] hover:text-white",
                  )}
                >
                  <Layers
                    className={cn(
                      "h-4 w-4",
                      activeNav === "console" ? "text-[#d6adf2]" : "",
                    )}
                  />
                  <span>Console</span>
                </button>
                <button
                  type="button"
                  onClick={openPolicies}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                    activeNav === "policies"
                      ? "bg-[#2a2a2a] text-white shadow-[inset_2px_0_0_#d6adf2]"
                      : "text-[#979797] hover:bg-white/[0.05] hover:text-white",
                  )}
                >
                  <Shield
                    className={cn(
                      "h-4 w-4",
                      activeNav === "policies" ? "text-[#d6adf2]" : "",
                    )}
                  />
                  <span>Policies</span>
                </button>
                <button
                  type="button"
                  onClick={openReceipts}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
                    activeNav === "receipts"
                      ? "bg-[#2a2a2a] text-white shadow-[inset_2px_0_0_#d6adf2]"
                      : "text-[#979797] hover:bg-white/[0.05] hover:text-white",
                  )}
                >
                  <SlidersHorizontal
                    className={cn(
                      "h-4 w-4",
                      activeNav === "receipts" ? "text-[#d6adf2]" : "",
                    )}
                  />
                  <span>Receipts</span>
                </button>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#1b1b1b] p-3.5 text-xs space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#979797]">
                  Provider ingestion
                </div>
                <div className="inline-flex items-center gap-1.5 font-semibold text-white">
                  <img
                    src="/brand/coingecko-mark.svg"
                    alt=""
                    width={14}
                    height={14}
                    className="h-3.5 w-3.5"
                  />
                  CoinGecko Pro API
                </div>
                <p className="text-[11px] leading-relaxed text-[#6a6a6a]">
                  Exact source attribution is returned per observation in
                  lineage. No placeholder numbers are fabricated here.
                </p>
              </div>
            </aside>

            <section className="space-y-6 bg-[#171717] p-4 sm:p-6">
              <div className="flex flex-wrap items-center gap-2 lg:hidden">
                {(
                  [
                    { id: "console", label: "Console", onClick: openConsole },
                    {
                      id: "policies",
                      label: "Policies",
                      onClick: openPolicies,
                    },
                    {
                      id: "receipts",
                      label: "Receipts",
                      onClick: openReceipts,
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className={cn(
                      "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                      activeNav === item.id
                        ? "border-[#d6adf2]/40 bg-[#d6adf2]/15 text-[#e4c6f8]"
                        : "border-white/[0.08] bg-[#141414] text-[#979797] hover:text-white",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
                    Operator console / {API_BASE_DESCRIPTION}
                  </div>
                  <h2 className="mt-1 text-2xl font-semibold tracking-tight text-white">
                    {activeNav === "policies"
                      ? "Policy registry & guardrails"
                      : activeNav === "receipts"
                        ? "Devnet Memo receipts & audit history"
                        : "Feed overview"}
                  </h2>
                  <p className="mt-1 text-xs text-[#979797]">
                    {activeNav === "policies"
                      ? "Inspect signed policy thresholds, approved Solana pools, and publish new policy versions."
                      : activeNav === "receipts"
                        ? "Verify Solana Devnet Memo transaction proofs and append-only decision history."
                        : "Revisions come from the product API. An unavailable feed is shown as unavailable, never as a stale live price."}
                  </p>
                </div>
                {selectedPolicy ? (
                  <Button type="button" onClick={() => setDrawer(true)}>
                    <GitBranch className="h-4 w-4" />
                    View latest lineage ↗
                  </Button>
                ) : null}
              </div>

              {error && policies.length > 0 ? (
                <ErrorNote error={error} onRetry={() => void refreshAll()} />
              ) : null}

              {sse.state === "error" && policies.length > 0 ? (
                <State
                  kind="error"
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSseNonce((value) => value + 1)}
                    >
                      Retry live feed
                    </Button>
                  }
                >
                  <strong>Live updates interrupted.</strong> {sse.message} The
                  last loaded revision, if any, remains visible with its API
                  timestamp.
                </State>
              ) : null}

              {loading && policies.length === 0 ? (
                <State kind="loading">Loading policies from /policies…</State>
              ) : error && policies.length === 0 ? (
                <State
                  kind="error"
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void refreshAll()}
                    >
                      Retry
                    </Button>
                  }
                >
                  {error.message}
                </State>
              ) : !loading && policies.length === 0 ? (
                <div id="policy-registry">
                  <State
                    kind="empty"
                    action={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void refreshAll()}
                      >
                        Check again
                      </Button>
                    }
                  >
                    The API returned no signed policies. Create a policy through
                    the backend, then refresh.
                  </State>
                </div>
              ) : (
                <>
                  {activeNav === "console" ? (
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                      <Metric
                        label="Policies watched"
                        value={policies.length}
                        detail="Returned by /policies"
                      />
                      <Metric
                        label="Feeds live"
                        value={
                          feedsLoading ? (
                            "—"
                          ) : (
                            <>
                              {liveCount}
                              <em className="not-italic text-sm font-normal text-[#979797]">
                                {" "}
                                / {policies.length}
                              </em>
                            </>
                          )
                        }
                        detail={
                          feedsLoading
                            ? "Checking feeds…"
                            : "Current approved state"
                        }
                      />
                      <Metric
                        label="Needs attention"
                        value={attentionCount}
                        detail="Unavailable or endpoint error"
                      />
                      <Metric
                        label="Selected revision"
                        value={
                          sharedRevision ? `#${sharedRevision.revision}` : "—"
                        }
                        detail={
                          sharedRevision
                            ? formatTimestamp(sharedRevision.timestamp)
                            : "Awaiting feed revision"
                        }
                      />
                    </div>
                  ) : null}

                  {activeNav !== "policies" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#141414] p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {policies.map((policy) => {
                          const entry = entries[policy.id];
                          const state = feedViewState(entry);
                          const selected = policy.id === selectedId;
                          return (
                            <button
                              key={policy.id}
                              type="button"
                              data-testid="policy-row"
                              aria-label={`${policy.name} ${policy.id}`}
                              aria-pressed={selected}
                              onClick={() => {
                                userSelectedRef.current = true;
                                setSelectedId(policy.id);
                              }}
                              className={cn(
                                "inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                                selected
                                  ? "border-[#d6adf2]/45 bg-[#2a2a2a] text-white"
                                  : "border-white/[0.08] bg-[#1b1b1b] text-[#979797] hover:border-white/20 hover:text-white",
                              )}
                            >
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  state === "live"
                                    ? "bg-[#31cf76]"
                                    : state === "error"
                                      ? "bg-[#fd2f3b]"
                                      : "bg-[#ff9412]",
                                )}
                              />
                              <span>{policy.name}</span>
                              {entry?.revision?.priceUsd != null &&
                              state === "live" ? (
                                <span className="font-mono text-[#dcdcdc] tabular-nums">
                                  {usd(entry.revision.priceUsd)}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEditor({ mode: "create" })}
                      >
                        <Plus className="h-3.5 w-3.5" /> New policy
                      </Button>
                    </div>
                  ) : null}

                  {activeNav === "policies" ? (
                    <div id="policy-registry" className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
                            Policy registry
                          </div>
                          <h3 className="text-lg font-semibold text-white">
                            Signed policies
                          </h3>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setEditor({ mode: "create" })}
                        >
                          <Plus className="h-3.5 w-3.5" /> New policy
                        </Button>
                      </div>

                      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141414]">
                        <div className="hidden sm:grid grid-cols-[1.5fr_0.8fr_1fr_0.55fr_1.3fr_24px] border-b border-white/[0.08] px-4 py-2.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#6a6a6a]">
                          <span>Policy</span>
                          <span>State</span>
                          <span>Pool</span>
                          <span>Revision</span>
                          <span>Last decision</span>
                          <span />
                        </div>
                        <div className="divide-y divide-white/[0.06]">
                          {policies.map((policy) => (
                            <PolicyRow
                              key={policy.id}
                              entry={entries[policy.id]}
                              selected={policy.id === selectedId}
                              onSelect={() => {
                                userSelectedRef.current = true;
                                setSelectedId(policy.id);
                              }}
                            />
                          ))}
                        </div>
                      </div>

                      {selectedPolicy ? (
                        <PolicyControls
                          policy={selectedPolicy}
                          onEdit={() =>
                            setEditor({
                              mode: "edit",
                              policy: selectedPolicy,
                            })
                          }
                        />
                      ) : null}
                    </div>
                  ) : activeNav === "receipts" ? (
                    selectedPolicy && selectedEntry ? (
                      <section
                        id="policy-detail"
                        data-testid="policy-detail"
                        className="space-y-5"
                      >
                        <ReceiptPanel policy={selectedPolicy} />
                        <DecisionHistory
                          entry={selectedEntry}
                          onRetry={retrySelected}
                        />
                      </section>
                    ) : (
                      <State kind="empty">
                        Select a policy to inspect its receipt and audit
                        history.
                      </State>
                    )
                  ) : selectedPolicy && selectedEntry ? (
                    <section
                      id="policy-detail"
                      data-testid="policy-detail"
                      className="space-y-5 pt-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-5">
                        <div>
                          <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
                            Selected policy
                          </div>
                          <h3 className="text-xl font-semibold text-white">
                            {selectedPolicy.name}
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="default">
                            {selectedPolicy.version == null
                              ? "Version not published"
                              : `Signed v${selectedPolicy.version}`}
                          </Badge>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setDrawer(true)}
                          >
                            Lineage
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setEditor({
                                mode: "edit",
                                policy: selectedPolicy,
                              })
                            }
                          >
                            Edit policy
                          </Button>
                        </div>
                      </div>

                      <Tabs
                        value={tab}
                        onValueChange={(value) => setTab(value as Tab)}
                      >
                        <TabsList aria-label="Policy detail views">
                          <TabsTrigger value="overview">Overview</TabsTrigger>
                          <TabsTrigger value="simulator">
                            Policy simulator{" "}
                            <span className="rounded-full bg-[#d6adf2] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#141414]">
                              DRY RUN
                            </span>
                          </TabsTrigger>
                          <TabsTrigger value="receipt">
                            Receipt view
                          </TabsTrigger>
                        </TabsList>

                        <TabsContent value="overview" className="space-y-5">
                          <FeedPanel
                            entry={selectedEntry}
                            revision={sharedRevision}
                            onRetry={retrySelected}
                          />

                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#979797]">
                                  Downstream clients
                                </div>
                                <h3 className="text-lg font-semibold text-white">
                                  One approved revision, two surfaces
                                </h3>
                              </div>
                              <div className="flex flex-wrap items-center gap-2.5">
                                <SharedRevision policyId={selectedPolicy.id} />
                                <span
                                  className={cn(
                                    "text-xs",
                                    selectedState === "error"
                                      ? "text-[#ff8b92]"
                                      : "text-[#5ee89b]",
                                  )}
                                >
                                  {selectedState === "error"
                                    ? "● feed endpoint error"
                                    : "● synchronized via shared store"}
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                              <WalletCard
                                policy={selectedPolicy}
                                feedState={selectedState}
                                error={selectedEntry.feedError}
                                onRetry={retrySelected}
                              />
                              <EmbedCard
                                policy={selectedPolicy}
                                feedState={selectedState}
                                error={selectedEntry.feedError}
                                onRetry={retrySelected}
                              />
                            </div>
                          </div>
                        </TabsContent>

                        <TabsContent value="simulator">
                          <SimulatorPanel
                            policy={selectedPolicy}
                            livePriceUsd={
                              selectedEntry?.revision?.priceUsd ??
                              sharedRevision?.priceUsd ??
                              null
                            }
                          />
                        </TabsContent>

                        <TabsContent value="receipt">
                          <ReceiptPanel policy={selectedPolicy} />
                        </TabsContent>
                      </Tabs>
                    </section>
                  ) : (
                    <State kind="empty">
                      Select a policy to inspect its feed, lineage, simulator,
                      and receipt.
                    </State>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </main>

      <GuardrailsSection />
      <PricingSection />
      <FaqAndFooter
        liveCount={liveCount}
        totalCount={policies.length}
        loading={feedsLoading}
      />

      {drawer && selectedPolicy ? (
        <LineageDrawer
          policy={selectedPolicy}
          onClose={() => setDrawer(false)}
        />
      ) : null}
      {editor ? (
        <PolicyEditor
          policy={editor.mode === "edit" ? editor.policy : null}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            setTab("overview");
            void refreshAll();
          }}
        />
      ) : null}

      <MobileBottomNav />
    </div>
  );
}
