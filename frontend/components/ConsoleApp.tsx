"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApiError, Decision, Policy } from "../lib/contracts";
import { API_BASE_DESCRIPTION, feedClient } from "../lib/feed-client";
import { formatTimestamp, short, usd } from "../lib/format";
import { usePolicyRevision } from "../lib/hooks";
import { lastDecision } from "../lib/normalize";
import {
  feedViewState,
  usePolicyRegistry,
  type PolicyEntry,
} from "../lib/use-policy-registry";
import { EmbedCard } from "./EmbedCard";
import { LineageDrawer } from "./LineageDrawer";
import { PolicyEditor } from "./PolicyEditor";
import { ReceiptPanel } from "./ReceiptPanel";
import { SharedRevision } from "./SharedRevision";
import { SimulatorPanel } from "./SimulatorPanel";
import { Attribution, CopyButton, ErrorNote, State, StatusBadge } from "./ui";
import { WalletCard } from "./WalletCard";

type Tab = "overview" | "simulator" | "receipt";
type EditorState = { mode: "create" } | { mode: "edit"; policy: Policy };
type SseState = {
  state: "idle" | "connecting" | "open" | "error";
  message: string | null;
};

function scrollTo(id: string) {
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
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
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
      className={`policy-row ${selected ? "selected" : ""}`}
      data-testid="policy-row"
      data-policy-id={entry.policy.id}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span>
        <b>{entry.policy.name}</b>
        <small title={`${entry.policy.baseMint} / ${entry.policy.quoteMint}`}>
          {short(entry.policy.baseMint, 10)} /{" "}
          {short(entry.policy.quoteMint, 10)}
        </small>
      </span>
      <span>
        <StatusBadge state={state} />
      </span>
      <span>
        <code title={entry.revision?.activePoolAddress ?? undefined}>
          {short(entry.revision?.activePoolAddress, 10)}
        </code>
      </span>
      <span>#{entry.revision?.revision ?? "—"}</span>
      <span>
        {decision?.action ??
          (entry.revision?.decisionId ? "decision pending" : "—")}
        <small>
          {decision
            ? formatTimestamp(decision.timestamp)
            : entry.historyError
              ? "history endpoint error"
              : entry.historyLoading
                ? "loading history…"
                : ""}
        </small>
      </span>
      <span className="chevron">›</span>
    </button>
  );
}

function DecisionHistory({
  entry,
  onRetry,
}: {
  entry: PolicyEntry;
  onRetry: () => void;
}) {
  return (
    <div className="panel history-panel">
      <div className="panel-title">
        Append-only decision history{" "}
        <span className="muted">{entry.decisions.length} events</span>
      </div>
      {entry.historyLoading ? (
        <State kind="loading">Loading decision history…</State>
      ) : entry.historyError ? (
        <ErrorNote error={entry.historyError} onRetry={onRetry} />
      ) : entry.decisions.length === 0 ? (
        <State kind="empty">No decisions recorded for this policy.</State>
      ) : (
        entry.decisions.map((decision: Decision) => (
          <div className="history-row" key={decision.id}>
            <span className={`action action-${decision.action}`}>
              {decision.action}
            </span>
            <div>
              <b>{decision.reason}</b>
              <small>
                {decision.evidencePointers.length} evidence pointers ·{" "}
                {formatTimestamp(decision.timestamp)}
              </small>
            </div>
            <code>{decision.id}</code>
          </div>
        ))
      )}
    </div>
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
    <div className="panel">
      <div className="panel-title">
        Current feed <StatusBadge state={state} testId="feed-status" />
      </div>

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
            <div className="feed-summary">
              <div>
                <small>Serving price</small>
                <strong>{usd(revision.priceUsd)}</strong>
              </div>
              <div>
                <small>Active pool</small>
                <code title={revision.activePoolAddress ?? undefined}>
                  {short(revision.activePoolAddress, 16)}
                </code>
              </div>
              <div>
                <small>Revision</small>
                <strong className="revision-value">#{revision.revision}</strong>
              </div>
            </div>
          )}
          {revision.status === "live" && revision.priceUsd == null ? (
            <p className="field-note">
              The API reports a live feed but did not publish a price for this
              revision.
            </p>
          ) : null}
          <dl className="spec-list feed-spec">
            <dt>Base mint</dt>
            <dd className="copy-row">
              <code className="break">{policy.baseMint}</code>
              <CopyButton value={policy.baseMint} />
            </dd>
            <dt>Quote mint</dt>
            <dd className="copy-row">
              <code className="break">{policy.quoteMint}</code>
              <CopyButton value={policy.quoteMint} />
            </dd>
            <dt>Active pool</dt>
            <dd className="copy-row">
              <code className="break">
                {revision.activePoolAddress ?? "not published"}
              </code>
              {revision.activePoolAddress ? (
                <CopyButton value={revision.activePoolAddress} />
              ) : null}
            </dd>
            <dt>Evidence hash</dt>
            <dd className="copy-row">
              <code className="break">{revision.evidenceHash}</code>
              <CopyButton value={revision.evidenceHash} />
            </dd>
            <dt>Decision</dt>
            <dd>
              <code>{revision.decisionId ?? "not published"}</code>
            </dd>
            <dt>Observation</dt>
            <dd>
              <code>{revision.observationId ?? "not published"}</code>
            </dd>
            <dt>Updated</dt>
            <dd>{formatTimestamp(revision.timestamp)}</dd>
            <dt>Signature</dt>
            <dd>
              <code className="break">
                {revision.signature ?? "not published"}
              </code>
            </dd>
          </dl>
          {entry.feedError ? (
            <p className="field-note">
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
            <button type="button" className="text-button" onClick={onRetry}>
              Retry feed
            </button>
          }
        >
          {entry.feedError.message}
        </State>
      ) : (
        <State
          kind="unavailable"
          action={
            <button type="button" className="text-button" onClick={onRetry}>
              Check again
            </button>
          }
        >
          {entry.feedError?.status === 404
            ? "No feed revision is published for this policy (HTTP 404)."
            : "No approved revision is being served for this policy."}
        </State>
      )}
      <Attribution note="Prices are rendered only when returned by the feed API." />
    </div>
  );
}

function PolicyControls({
  policy,
  onEdit,
}: {
  policy: Policy;
  onEdit: () => void;
}) {
  return (
    <div className="panel">
      <div className="panel-title">
        Policy controls
        <button type="button" className="quiet-button" onClick={onEdit}>
          Edit policy
        </button>
      </div>
      <dl className="spec-list">
        <dt>Exact identity</dt>
        <dd className="stacked-codes">
          <code className="break">{policy.baseMint}</code>
          <code className="break">{policy.quoteMint}</code>
        </dd>
        <dt>Approved pools</dt>
        <dd>
          {policy.approvedPools.length ? (
            <span className="stacked-codes">
              {policy.approvedPools.map((pool) => (
                <code key={pool} className="break">
                  {pool}
                </code>
              ))}
            </span>
          ) : (
            "No approved pools returned."
          )}
        </dd>
        <dt>Corroboration</dt>
        <dd>
          {policy.corroborationThreshold == null
            ? "Not published"
            : `${policy.corroborationThreshold} independent observations`}
        </dd>
        <dt>Hysteresis</dt>
        <dd>
          {policy.hysteresisWindow == null
            ? "Not published"
            : `${policy.hysteresisWindow} checks`}
        </dd>
        <dt>Max observation age</dt>
        <dd>
          {policy.maxObservationAgeMs == null
            ? "Not published"
            : `${Math.round(policy.maxObservationAgeMs / 1000)}s`}
        </dd>
        <dt>Hold after failures</dt>
        <dd>
          {policy.holdAfterFailures == null
            ? "Not published"
            : `${policy.holdAfterFailures} checks`}
        </dd>
        <dt>Signer</dt>
        <dd>
          <code className="break">{policy.signer ?? "not published"}</code>
        </dd>
        <dt>Policy signature</dt>
        <dd>
          <code className="break">{policy.signature ?? "not published"}</code>
        </dd>
      </dl>
    </div>
  );
}

export function ConsoleApp() {
  const registry = usePolicyRegistry();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [drawer, setDrawer] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [policyPersistence, setPolicyPersistence] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const [sse, setSse] = useState<SseState>({ state: "idle", message: null });
  const [sseNonce, setSseNonce] = useState(0);
  const stableFocusRef = useRef<HTMLButtonElement>(null);
  const restoreFocusAfterSave = useRef(false);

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
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !policies.some((policy) => policy.id === selectedId)) {
      setSelectedId(policies[0].id);
    }
  }, [policies, selectedId]);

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

  useEffect(() => {
    if (!restoreFocusAfterSave.current || loading || editor) return;
    restoreFocusAfterSave.current = false;
    stableFocusRef.current?.focus();
  }, [editor, loading]);

  useEffect(() => {
    if (editor) restoreFocusAfterSave.current = false;
  }, [editor]);

  const retrySelected = useCallback(() => {
    if (!selectedId) return;
    void refreshPolicy(selectedId);
    setSseNonce((value) => value + 1);
  }, [refreshPolicy, selectedId]);

  const openReceipts = () => {
    setTab("receipt");
    scrollTo("policy-detail");
  };

  const liveCount = policies.filter(
    (policy) => feedViewState(entries[policy.id]) === "live",
  ).length;
  const attentionCount = policies.filter((policy) => {
    const state = feedViewState(entries[policy.id]);
    return state === "unavailable" || state === "error";
  }).length;

  const connectionLabel =
    sse.state === "open"
      ? "Live updates connected"
      : sse.state === "error"
        ? "Live updates interrupted"
        : sse.state === "connecting"
          ? "Connecting live updates"
          : "Live updates idle";

  return (
    <main id="console">
      <header className="topbar">
        <div className="brand-mark">RS</div>
        <div>
          <div className="brand">Reference Steward</div>
          <div className="subtitle">Autonomous market-data feed operations</div>
        </div>
        <div className="top-actions">
          <span
            className="network-pill"
            title={`Product API: ${API_BASE_DESCRIPTION}`}
          >
            <span className={`live-dot connection-${sse.state}`} />{" "}
            {selectedPolicy?.network ?? "Network not loaded"}
          </span>
          <span className={`connection-pill connection-${sse.state}`}>
            {connectionLabel}
          </span>
          <button
            type="button"
            className="outline-button"
            ref={stableFocusRef}
            onClick={() => void refreshAll()}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh data"}
          </button>
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-label">Workspace</div>
          <button
            type="button"
            className="nav-item active"
            onClick={() => scrollTo("console")}
          >
            ▦ <span>Console</span>
          </button>
          <button
            type="button"
            className="nav-item"
            onClick={() => scrollTo("policy-registry")}
          >
            ◈ <span>Policies</span>
          </button>
          <button type="button" className="nav-item" onClick={openReceipts}>
            ◎ <span>Receipts</span>
          </button>
          <div className="sidebar-footer">
            <div className="budget-title">Provider ingestion</div>
            <div className="budget-value">Configured source</div>
            <small>
              Exact source attribution is returned per observation in lineage.
              Request budget is not exposed by this API, so no usage number is
              invented here.
            </small>
          </div>
        </aside>

        <section className="content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                Operator console / {API_BASE_DESCRIPTION}
              </div>
              <h1>Feed overview</h1>
              <p>
                Revisions come from the product API. An unavailable feed is
                shown as unavailable, never as a stale live price.
              </p>
            </div>
            {selectedPolicy ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => setDrawer(true)}
              >
                View latest lineage ↗
              </button>
            ) : null}
          </div>

          {error && policies.length > 0 ? (
            <div className="error-banner" role="alert">
              <span>{error.message}</span>
              <button type="button" onClick={() => void refreshAll()}>
                Retry
              </button>
            </div>
          ) : null}

          {sse.state === "error" && policies.length > 0 ? (
            <div className="sse-banner" role="alert">
              <span className="state-dot" />
              <div>
                <strong>Live updates interrupted.</strong> {sse.message} The
                last loaded revision, if any, remains visible with its API
                timestamp.
              </div>
              <button
                type="button"
                className="text-button"
                onClick={() => setSseNonce((value) => value + 1)}
              >
                Retry live feed
              </button>
            </div>
          ) : null}

          {loading && policies.length === 0 ? (
            <State kind="loading">Loading policies from /policies…</State>
          ) : error && policies.length === 0 ? (
            <State
              kind="error"
              action={
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void refreshAll()}
                >
                  Retry
                </button>
              }
            >
              {error.message}
            </State>
          ) : !loading && policies.length === 0 ? (
            <State
              kind="empty"
              action={
                <>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => setEditor({ mode: "create" })}
                  >
                    + New policy
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void refreshAll()}
                  >
                    Check again
                  </button>
                </>
              }
            >
              The API returned no signed policies. Create a signed policy to
              start the registry.
            </State>
          ) : (
            <>
              <div className="metric-grid">
                <Metric
                  label="Policies watched"
                  value={policies.length}
                  detail="Returned by /policies"
                />
                <Metric
                  label="Feeds live"
                  value={
                    <>
                      {liveCount}
                      <em> / {policies.length}</em>
                    </>
                  }
                  detail="Current approved state"
                />
                <Metric
                  label="Needs attention"
                  value={attentionCount}
                  detail="Unavailable or endpoint error"
                />
                <Metric
                  label="Selected revision"
                  value={sharedRevision ? `#${sharedRevision.revision}` : "—"}
                  detail={
                    sharedRevision
                      ? formatTimestamp(sharedRevision.timestamp)
                      : "Awaiting feed revision"
                  }
                />
              </div>

              <div id="policy-registry">
                <div className="section-head">
                  <div>
                    <div className="eyebrow">Policy registry</div>
                    <h2>Signed policies</h2>
                  </div>
                  <button
                    type="button"
                    className="quiet-button"
                    onClick={() => setEditor({ mode: "create" })}
                  >
                    + New policy
                  </button>
                </div>
                <div className="policy-table">
                  <div className="table-head">
                    <span>Policy</span>
                    <span>State</span>
                    <span>Pool</span>
                    <span>Revision</span>
                    <span>Last decision</span>
                    <span />
                  </div>
                  {policies.map((policy) => (
                    <PolicyRow
                      key={policy.id}
                      entry={entries[policy.id]}
                      selected={policy.id === selectedId}
                      onSelect={() => {
                        setSelectedId(policy.id);
                        setTab("overview");
                      }}
                    />
                  ))}
                </div>
              </div>

              {selectedPolicy && selectedEntry ? (
                <section id="policy-detail" data-testid="policy-detail">
                  <div className="detail-heading">
                    <div>
                      <div className="eyebrow">Selected policy</div>
                      <h2>{selectedPolicy.name}</h2>
                    </div>
                    <div className="detail-actions">
                      {selectedPolicy.version == null ? (
                        <span className="version-tag">
                          Version not published
                        </span>
                      ) : (
                        <span className="version-tag">
                          Signed v{selectedPolicy.version}
                        </span>
                      )}
                      <button
                        type="button"
                        className="outline-button"
                        onClick={() => setDrawer(true)}
                      >
                        Lineage
                      </button>
                      <button
                        type="button"
                        className="outline-button"
                        onClick={() =>
                          setEditor({ mode: "edit", policy: selectedPolicy })
                        }
                      >
                        Edit policy
                      </button>
                    </div>
                  </div>

                  <div
                    className="tabs"
                    role="tablist"
                    aria-label="Policy detail views"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "overview"}
                      className={tab === "overview" ? "tab active" : "tab"}
                      onClick={() => setTab("overview")}
                    >
                      Overview
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "simulator"}
                      className={tab === "simulator" ? "tab active" : "tab"}
                      onClick={() => setTab("simulator")}
                    >
                      Policy simulator <span className="new-tag">DRY RUN</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === "receipt"}
                      className={tab === "receipt" ? "tab active" : "tab"}
                      onClick={() => setTab("receipt")}
                    >
                      Receipt view
                    </button>
                  </div>

                  {tab === "overview" ? (
                    <>
                      <div className="detail-grid">
                        <FeedPanel
                          entry={selectedEntry}
                          revision={sharedRevision}
                          onRetry={retrySelected}
                        />
                        <PolicyControls
                          policy={selectedPolicy}
                          onEdit={() =>
                            setEditor({ mode: "edit", policy: selectedPolicy })
                          }
                        />
                      </div>
                      <DecisionHistory
                        entry={selectedEntry}
                        onRetry={retrySelected}
                      />
                      <div className="consumer-section">
                        <div className="section-head">
                          <div>
                            <div className="eyebrow">Downstream clients</div>
                            <h2>One approved revision, two surfaces</h2>
                          </div>
                          <div className="consumer-status">
                            <SharedRevision policyId={selectedPolicy.id} />
                            <span className="sync-note">
                              {selectedState === "error"
                                ? "● feed endpoint error"
                                : "● synchronized via shared store"}
                            </span>
                          </div>
                        </div>
                        <div className="consumer-grid">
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
                    </>
                  ) : tab === "simulator" ? (
                    <SimulatorPanel
                      policy={selectedPolicy}
                      invalidationKey={
                        policyPersistence?.id === selectedPolicy.id
                          ? policyPersistence.nonce
                          : 0
                      }
                    />
                  ) : (
                    <ReceiptPanel
                      key={`${selectedPolicy.id}:${selectedPolicy.version ?? "draft"}:${policyPersistence?.id === selectedPolicy.id ? policyPersistence.nonce : 0}`}
                      policy={selectedPolicy}
                    />
                  )}
                </section>
              ) : (
                <State kind="empty">
                  Select a policy to inspect its feed, lineage, simulator, and
                  receipt.
                </State>
              )}
            </>
          )}
        </section>
      </div>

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
          onPersisted={(policyId) => {
            setPolicyPersistence((current) => ({
              id: policyId,
              nonce: (current?.nonce ?? 0) + 1,
            }));
            void refreshAll();
          }}
          onSaved={() => {
            setEditor(null);
            setTab("overview");
            restoreFocusAfterSave.current = true;
          }}
        />
      ) : null}
    </main>
  );
}
