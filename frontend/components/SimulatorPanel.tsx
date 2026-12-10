"use client";

import { useEffect, useRef, useState } from "react";
import type { ApiError, Decision, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp } from "../lib/format";
import { ErrorNote, State } from "./ui";

function draftFromPolicy(policy: Policy): string {
  return JSON.stringify(
    {
      id: "manual-observation",
      network: policy.network,
      baseMint: policy.baseMint,
      quoteMint: policy.quoteMint,
      poolAddress: policy.approvedPools[0] ?? "",
      dex: "",
      fetchedAt: "",
      source: "manual",
      trades: [],
      candles: [],
    },
    null,
    2,
  );
}

export function SimulatorPanel({
  policy,
  invalidationKey,
}: {
  policy: Policy;
  invalidationKey: number;
}) {
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const [result, setResult] = useState<Decision | null>(null);
  const [resultError, setResultError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const runGeneration = useRef(0);
  const previousVersion = useRef(policy.version);

  useEffect(() => {
    runGeneration.current += 1;
    setLoading(false);
    setDraft(draftFromPolicy(policy));
    setDraftError(null);
    setResult(null);
    setResultError(null);
    // Only switching policies should discard an operator's draft. Registry
    // refreshes replace the policy object even when its identity is unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policy.id]);

  useEffect(() => {
    if (previousVersion.current === policy.version) return;
    previousVersion.current = policy.version;
    runGeneration.current += 1;
    setLoading(false);
    setResult(null);
    setResultError(null);
  }, [policy.version]);

  useEffect(() => {
    if (invalidationKey === 0) return;
    runGeneration.current += 1;
    setLoading(false);
    setResult(null);
    setResultError(null);
  }, [invalidationKey]);

  const parseDraft = (): unknown | null => {
    try {
      const value: unknown = JSON.parse(draft);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        setDraftError("The observation must be a JSON object.");
        return null;
      }
      setDraftError(null);
      return value;
    } catch (error) {
      setDraftError(
        `Invalid JSON: ${error instanceof Error ? error.message : "unknown parse error"}`,
      );
      return null;
    }
  };

  const reset = () => {
    setDraft(draftFromPolicy(policy));
    setDraftError(null);
    setResult(null);
    setResultError(null);
  };

  const useCurrentTime = () => {
    const value = parseDraft();
    if (!value || typeof value !== "object") return;
    const next = {
      ...(value as Record<string, unknown>),
      fetchedAt: new Date().toISOString(),
    };
    setDraft(JSON.stringify(next, null, 2));
  };

  const run = async () => {
    const generation = ++runGeneration.current;
    const observation = parseDraft();
    if (!observation) return;
    setLoading(true);
    setResult(null);
    setResultError(null);
    try {
      const nextResult = await feedClient.simulate(policy.id, observation);
      if (generation !== runGeneration.current) return;
      setResult(nextResult);
    } catch (cause) {
      if (generation !== runGeneration.current) return;
      setResultError(
        toApiError(cause, "The simulation endpoint is unavailable."),
      );
    } finally {
      if (generation === runGeneration.current) setLoading(false);
    }
  };

  return (
    <div className="simulator panel">
      <div className="panel-title">
        Dry-run policy simulator{" "}
        <span className="dry-run">Does not touch live feed</span>
      </div>
      <p className="panel-intro">
        This form sends an operator-supplied observation to{" "}
        <code>/policies/{policy.id}/simulate</code>. The backend policy engine
        remains authoritative. A hold or refusal is a valid result; no decision
        is invented in the browser.
      </p>

      <label htmlFor="simulation-observation">Observation JSON</label>
      <textarea
        id="simulation-observation"
        className="json-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        spellCheck={false}
        rows={18}
      />
      {draftError ? (
        <p className="field-error" role="alert">
          {draftError}
        </p>
      ) : null}

      <div className="button-row">
        <button type="button" className="outline-button" onClick={reset}>
          Reset from policy
        </button>
        <button
          type="button"
          className="outline-button"
          onClick={useCurrentTime}
        >
          Set current timestamp
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void run()}
          disabled={loading}
        >
          {loading ? "Running…" : "Run dry run"}
        </button>
      </div>

      {loading ? (
        <State kind="loading">Waiting for the policy engine…</State>
      ) : null}

      {resultError ? (
        <div
          className="simulation-result result-error"
          data-testid="simulator-result"
          data-state="error"
        >
          <span className="action action-rollback">error</span>
          <ErrorNote error={resultError} onRetry={() => void run()} />
          <small>No simulation decision was produced.</small>
        </div>
      ) : null}

      {result ? (
        <div
          className={`simulation-result result-${result.action}`}
          data-testid="simulator-result"
          data-state="decision"
        >
          <span className={`action action-${result.action}`}>
            {result.action}
          </span>
          <b>{result.reason}</b>
          <small>
            Decision {result.id} · {formatTimestamp(result.timestamp)}
          </small>
          <small>
            Evidence pointers:{" "}
            {result.evidencePointers.join(", ") || "none returned"}
          </small>
          {result.activePoolAddress ? (
            <small>Active pool: {result.activePoolAddress}</small>
          ) : null}
        </div>
      ) : null}

      {!result && !resultError && !loading ? (
        <p className="field-note">
          No simulation has run for this observation draft.
        </p>
      ) : null}
    </div>
  );
}
