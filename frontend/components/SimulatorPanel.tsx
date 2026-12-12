"use client";

import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import type { ApiError, Decision, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { formatTimestamp } from "../lib/format";
import { ErrorNote, State } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

function defaultPolicyPrice(policyId: string): number {
  if (policyId.includes("punch")) return 0.0025;
  if (policyId.includes("fartcoin")) return 0.055;
  if (policyId.includes("wif")) return 0.25;
  return 58.12;
}

function policyDexPair(policy: Policy): [string, string] {
  const id = policy.id.toLowerCase();
  const name = policy.name.toLowerCase();
  if (id.includes("punch") || name.includes("pumpswap")) {
    return ["pumpswap", "meteora"];
  }
  if (id.includes("wsol") || name.includes("raydium clmm")) {
    return ["orca", "raydium-clmm"];
  }
  if (name.includes("raydium + orca")) {
    return ["raydium", "orca"];
  }
  return ["orca", "raydium"];
}

function roundPrice(value: number): number {
  return Number(value.toPrecision(6));
}

function makePoolObservation(
  policy: Policy,
  poolAddress: string,
  index: number,
  options: { fetchedAt: string; baseMint?: string; priceUsd?: number },
) {
  const basePrice =
    typeof options.priceUsd === "number" &&
    Number.isFinite(options.priceUsd) &&
    options.priceUsd > 0
      ? options.priceUsd
      : defaultPolicyPrice(policy.id);
  const price = roundPrice(index === 0 ? basePrice : basePrice * 1.0005);
  const candleTime = new Date(
    Date.parse(options.fetchedAt) - 60_000,
  ).toISOString();
  const dexes = policyDexPair(policy);
  return {
    id: `sim-obs-${policy.id}-${index + 1}`,
    network: policy.network,
    baseMint: options.baseMint ?? policy.baseMint,
    quoteMint: policy.quoteMint,
    poolAddress,
    dex: index === 0 ? dexes[0] : dexes[1],
    fetchedAt: options.fetchedAt,
    source: "coingecko",
    priceUsd: price,
    trades: [
      {
        id: `sim-trade-${index + 1}`,
        price,
        volume: 125.5,
        side: "buy",
        timestamp: options.fetchedAt,
      },
    ],
    candles: [
      {
        timestamp: candleTime,
        open: roundPrice(price * 0.998),
        high: roundPrice(price * 1.003),
        low: roundPrice(price * 0.997),
        close: price,
        volume: 2450,
        complete: true,
      },
    ],
  };
}

function buildScenarioDraft(
  policy: Policy,
  scenario: "live" | "stale" | "spoof",
  livePriceUsd?: number | null,
): string {
  const nowMs = Date.now();
  const fetchedAt =
    scenario === "stale"
      ? new Date(
          nowMs -
            Math.max(
              2 * 3_600_000,
              (policy.maxObservationAgeMs ?? 300_000) + 60_000,
            ),
        ).toISOString()
      : new Date(nowMs - 15_000).toISOString();
  const threshold = Math.max(1, policy.corroborationThreshold ?? 1);
  const pools =
    scenario === "live" &&
    policy.approvedPools.length >= threshold &&
    threshold > 1
      ? policy.approvedPools.slice(0, threshold)
      : [policy.approvedPools[0] ?? ""];
  const baseMint =
    scenario === "spoof"
      ? "SpoofedSymbolMint1111111111111111111111111111"
      : policy.baseMint;
  const priceUsd =
    typeof livePriceUsd === "number" &&
    Number.isFinite(livePriceUsd) &&
    livePriceUsd > 0
      ? livePriceUsd
      : undefined;
  const observations = pools.map((poolAddress, index) =>
    makePoolObservation(policy, poolAddress, index, {
      fetchedAt,
      baseMint,
      priceUsd,
    }),
  );
  return JSON.stringify(
    observations.length === 1 ? observations[0] : observations,
    null,
    2,
  );
}

export function SimulatorPanel({
  policy,
  livePriceUsd,
}: {
  policy: Policy;
  livePriceUsd?: number | null;
}) {
  const [draft, setDraft] = useState("");
  const [scenario, setScenario] = useState<"live" | "stale" | "spoof">("live");
  const [dirty, setDirty] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [result, setResult] = useState<Decision | null>(null);
  const [resultError, setResultError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setScenario("live");
    setDirty(false);
    setDraft(buildScenarioDraft(policy, "live", livePriceUsd));
    setDraftError(null);
    setResult(null);
    setResultError(null);
    // Only switching policies should reset scenario and result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policy.id]);

  useEffect(() => {
    if (!dirty && !result && livePriceUsd && livePriceUsd > 0) {
      setDraft(buildScenarioDraft(policy, scenario, livePriceUsd));
    }
  }, [dirty, livePriceUsd, policy, result, scenario]);

  const parseDraft = (): unknown | null => {
    try {
      const value: unknown = JSON.parse(draft);
      const isValidObj =
        Boolean(value) && typeof value === "object" && !Array.isArray(value);
      const isValidArr =
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(
          (item) => item && typeof item === "object" && !Array.isArray(item),
        );
      if (!isValidObj && !isValidArr) {
        setDraftError(
          "Provide an observation JSON object or non-empty array of observations.",
        );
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

  const applyScenario = (next: "live" | "stale" | "spoof") => {
    setScenario(next);
    setDirty(false);
    setDraft(buildScenarioDraft(policy, next, livePriceUsd));
    setDraftError(null);
    setResult(null);
    setResultError(null);
  };

  const reset = () => applyScenario("live");

  const useCurrentTime = () => {
    const value = parseDraft();
    if (!value) return;
    const nowIso = new Date().toISOString();
    const bump = (item: Record<string, unknown>) => ({
      ...item,
      fetchedAt: nowIso,
    });
    const next = Array.isArray(value)
      ? value.map((item) => bump(item as Record<string, unknown>))
      : bump(value as Record<string, unknown>);
    setDraft(JSON.stringify(next, null, 2));
  };

  const run = async () => {
    const observation = parseDraft();
    if (!observation) return;
    setLoading(true);
    setResult(null);
    setResultError(null);
    try {
      setResult(await feedClient.simulate(policy.id, observation));
    } catch (cause) {
      setResultError(
        toApiError(cause, "The simulation endpoint is unavailable."),
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="p-5 bg-[#1b1b1b] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <span className="text-sm font-semibold text-white">
          Dry-run policy simulator
        </span>
        <Badge variant="lavender">Does not touch live feed</Badge>
      </div>

      <p className="text-xs leading-relaxed text-[#979797]">
        This form sends an operator-supplied observation to{" "}
        <code className="font-mono text-[#dcdcdc]">
          /policies/{policy.id}/simulate
        </code>
        . The backend policy engine remains authoritative. A hold or refusal is
        a valid result; no decision is invented in the browser.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#979797]">
          Scenarios:
        </span>
        <Button
          type="button"
          size="sm"
          variant={scenario === "live" ? "lavender" : "outline"}
          onClick={() => applyScenario("live")}
        >
          Live pool (Publish)
        </Button>
        <Button
          type="button"
          size="sm"
          variant={scenario === "stale" ? "lavender" : "outline"}
          onClick={() => applyScenario("stale")}
        >
          Stale pool (Hold)
        </Button>
        <Button
          type="button"
          size="sm"
          variant={scenario === "spoof" ? "lavender" : "outline"}
          onClick={() => applyScenario("spoof")}
        >
          Impostor mint (Reject)
        </Button>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="simulation-observation"
          className="block text-xs font-medium text-[#dcdcdc]"
        >
          Observation JSON
        </label>
        <textarea
          id="simulation-observation"
          className="w-full rounded-2xl border border-white/[0.12] bg-[#141414] p-3.5 font-mono text-xs text-[#dcdcdc] focus:outline-none focus:ring-2 focus:ring-[#007cf7]"
          value={draft}
          onChange={(event) => {
            setDirty(true);
            setDraft(event.target.value);
          }}
          spellCheck={false}
          rows={15}
        />
      </div>

      {draftError ? (
        <p className="text-xs text-[#ff8b92]" role="alert">
          {draftError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="button" variant="outline" size="sm" onClick={reset}>
          Reset from policy
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={useCurrentTime}
        >
          Set current timestamp
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => void run()}
          disabled={loading}
        >
          <Play className="h-3.5 w-3.5" />
          {loading ? "Running…" : "Run dry run"}
        </Button>
      </div>

      {loading ? (
        <State kind="loading">Waiting for the policy engine…</State>
      ) : null}

      {resultError ? (
        <div
          className="space-y-2 rounded-2xl border border-[#fd2f3b]/30 bg-[#fd2f3b]/10 p-4"
          data-testid="simulator-result"
          data-state="error"
        >
          <Badge variant="error">error</Badge>
          <ErrorNote error={resultError} onRetry={() => void run()} />
          <small className="block text-xs text-[#979797]">
            No simulation decision was produced.
          </small>
        </div>
      ) : null}

      {result ? (
        <div
          className="space-y-1.5 rounded-2xl border border-white/[0.1] bg-[#141414] p-4"
          data-testid="simulator-result"
          data-state="decision"
        >
          <div className="flex items-center gap-2">
            <Badge
              variant={
                result.action === "restore" ||
                result.action === "publish" ||
                result.action === "switch"
                  ? "live"
                  : result.action === "rollback"
                    ? "error"
                    : "unavailable"
              }
            >
              {result.action}
            </Badge>
            <b className="text-sm text-white break">{result.reason}</b>
          </div>
          <small className="block font-mono text-xs text-[#979797] break">
            Decision {result.id} · {formatTimestamp(result.timestamp)}
          </small>
          <small className="block text-xs text-[#979797] break">
            Evidence pointers:{" "}
            {result.evidencePointers.join(", ") || "none returned"}
          </small>
          {result.activePoolAddress ? (
            <small className="block font-mono text-xs text-[#d6adf2] break">
              Active pool: {result.activePoolAddress}
            </small>
          ) : null}
        </div>
      ) : null}

      {!result && !resultError && !loading ? (
        <p className="text-xs text-[#6a6a6a]">
          No simulation has run for this observation draft.
        </p>
      ) : null}
    </Card>
  );
}
