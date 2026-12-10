"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Decision, FeedRevision, Policy } from "./contracts";
import { feedClient, toApiError } from "./feed-client";
import { revisionStore } from "./revision-store";

export interface PolicyEntry {
  policy: Policy;
  revision: FeedRevision | null;
  feedLoading: boolean;
  feedError: ApiError | null;
  decisions: Decision[];
  historyLoading: boolean;
  historyError: ApiError | null;
}

export type FeedViewState = "loading" | "live" | "unavailable" | "error";

export function feedViewState(entry: PolicyEntry | undefined): FeedViewState {
  if (!entry) return "loading";
  if (entry.feedLoading) return "loading";
  if (entry.feedError)
    return entry.feedError.status === 404 ? "unavailable" : "error";
  if (!entry.revision) return "unavailable";
  return entry.revision.status;
}

interface RegistryState {
  policies: Policy[];
  entries: Record<string, PolicyEntry>;
  loading: boolean;
  error: ApiError | null;
}

export function mergePolicySnapshot(
  previous: Policy[],
  incoming: Policy[],
): Policy[] {
  const previousById = new Map(previous.map((policy) => [policy.id, policy]));
  return incoming.map((policy) => {
    const previousPolicy = previousById.get(policy.id);
    const previousVersion = previousPolicy?.version ?? -1;
    const incomingVersion = policy.version ?? -1;
    return previousPolicy && incomingVersion < previousVersion
      ? previousPolicy
      : policy;
  });
}

const initialState: RegistryState = {
  policies: [],
  entries: {},
  loading: true,
  error: null,
};

export function usePolicyRegistry() {
  const [state, setState] = useState<RegistryState>(initialState);
  const mounted = useRef(true);
  const registryGeneration = useRef(0);
  const policyGenerations = useRef(new Map<string, number>());
  const historyGenerations = useRef(new Map<string, number>());
  const policySnapshot = useRef<Policy[]>([]);

  const nextPolicyGeneration = useCallback((policyId: string): number => {
    const generation = (policyGenerations.current.get(policyId) ?? 0) + 1;
    policyGenerations.current.set(policyId, generation);
    return generation;
  }, []);

  const nextHistoryGeneration = useCallback((policyId: string): number => {
    const generation = (historyGenerations.current.get(policyId) ?? 0) + 1;
    historyGenerations.current.set(policyId, generation);
    return generation;
  }, []);

  const historyIsCurrent = useCallback(
    (policyId: string, history: { revisions: FeedRevision[] }): boolean => {
      if (history.revisions.length === 0) return true;
      const latest = history.revisions.reduce(
        (maximum, revision) => Math.max(maximum, revision.revision),
        Number.NEGATIVE_INFINITY,
      );
      const current = revisionStore(policyId).snapshot;
      return !current || latest >= current.revision;
    },
    [],
  );

  const updateEntry = useCallback(
    (policyId: string, patch: Partial<PolicyEntry>) => {
      if (!mounted.current) return;
      setState((current) => {
        const entry = current.entries[policyId];
        if (!entry) return current;
        return {
          ...current,
          entries: { ...current.entries, [policyId]: { ...entry, ...patch } },
        };
      });
    },
    [],
  );

  const hydrateEntry = useCallback(
    async (
      policyId: string,
      policyGeneration: number,
      currentRegistryGeneration: number,
    ) => {
      const historyGeneration = nextHistoryGeneration(policyId);
      updateEntry(policyId, {
        feedLoading: true,
        feedError: null,
        historyLoading: true,
        historyError: null,
      });
      // Read the feed before history. If history were fetched in parallel, a
      // slower history response could describe an older revision than the feed
      // response and overwrite the panel with stale decisions.
      const feedResult = await feedClient
        .getFeed(policyId)
        .then((value) => ({ status: "fulfilled" as const, value }))
        .catch((reason: unknown) => ({ status: "rejected" as const, reason }));
      if (
        !mounted.current ||
        policyGenerations.current.get(policyId) !== policyGeneration ||
        currentRegistryGeneration !== registryGeneration.current
      )
        return;

      if (feedResult.status === "fulfilled") {
        // A slower GET must never overwrite a newer revision that already
        // arrived over SSE. The store owns the monotonic comparison; the UI
        // mirrors its snapshot instead of the raw response.
        revisionStore(policyId).apply(feedResult.value);
        updateEntry(policyId, {
          revision: revisionStore(policyId).snapshot,
          feedLoading: false,
          feedError: null,
        });
      } else {
        const feedError = toApiError(
          feedResult.reason,
          "Feed endpoint unavailable.",
        );
        // A 404 means the feed does not exist. Keeping a cached revision would
        // mask that state and keep a dead feed looking live.
        if (feedError.status === 404) revisionStore(policyId).clear();
        updateEntry(policyId, {
          ...(feedError.status === 404 ? { revision: null } : {}),
          feedLoading: false,
          feedError,
        });
      }

      const historyResult = await feedClient
        .getHistory(policyId)
        .then((value) => ({ status: "fulfilled" as const, value }))
        .catch((reason: unknown) => ({ status: "rejected" as const, reason }));
      if (
        !mounted.current ||
        policyGenerations.current.get(policyId) !== policyGeneration ||
        currentRegistryGeneration !== registryGeneration.current
      )
        return;

      if (
        historyResult.status === "fulfilled" &&
        historyResult.value.revisions.length > 0 &&
        historyIsCurrent(policyId, historyResult.value)
      ) {
        updateEntry(policyId, {
          decisions: historyResult.value.decisions,
          historyLoading: false,
          historyError: null,
        });
        return;
      }

      if (historyGenerations.current.get(policyId) !== historyGeneration)
        return;

      if (historyResult.status === "fulfilled") {
        updateEntry(policyId, { historyLoading: false, historyError: null });
      } else {
        updateEntry(policyId, {
          historyLoading: false,
          historyError: toApiError(
            historyResult.reason,
            "Decision history unavailable.",
          ),
        });
      }
    },
    [historyIsCurrent, nextHistoryGeneration, updateEntry],
  );

  const loadSequence = useRef(0);
  const latestAppliedLoad = useRef(0);
  const latestReportedFailure = useRef(0);
  const pendingLoads = useRef(new Set<number>());

  const load = useCallback(async () => {
    if (!mounted.current) return;
    const loadId = ++loadSequence.current;
    pendingLoads.current.add(loadId);
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const loadedPolicies = await feedClient.getPolicies();
      pendingLoads.current.delete(loadId);
      if (!mounted.current || loadId < latestAppliedLoad.current) return;
      latestAppliedLoad.current = loadId;
      const policies = mergePolicySnapshot(
        policySnapshot.current,
        loadedPolicies,
      );
      policySnapshot.current = policies;
      const generation = ++registryGeneration.current;
      const entries: Record<string, PolicyEntry> = {};
      for (const policy of policies) {
        entries[policy.id] = {
          policy,
          revision: null,
          feedLoading: true,
          feedError: null,
          decisions: [],
          historyLoading: true,
          historyError: null,
        };
      }
      setState({
        policies,
        entries,
        loading: false,
        error: null,
      });
      await Promise.allSettled(
        policies.map((policy) =>
          hydrateEntry(policy.id, nextPolicyGeneration(policy.id), generation),
        ),
      );
    } catch (error) {
      pendingLoads.current.delete(loadId);
      if (
        !mounted.current ||
        loadId < latestAppliedLoad.current ||
        loadId < latestReportedFailure.current
      )
        return;
      latestReportedFailure.current = loadId;
      setState((current) => ({
        ...current,
        loading: [...pendingLoads.current].some(
          (pendingId) => pendingId > loadId,
        ),
        error: toApiError(error, "Unable to load policies."),
      }));
    }
  }, [hydrateEntry, nextPolicyGeneration]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const refreshPolicy = useCallback(
    async (policyId: string) => {
      await hydrateEntry(
        policyId,
        nextPolicyGeneration(policyId),
        registryGeneration.current,
      );
    },
    [hydrateEntry, nextPolicyGeneration],
  );

  const refreshHistory = useCallback(
    async (policyId: string) => {
      const generation = nextHistoryGeneration(policyId);
      updateEntry(policyId, { historyLoading: true, historyError: null });
      try {
        const history = await feedClient.getHistory(policyId);
        if (
          !mounted.current ||
          historyGenerations.current.get(policyId) !== generation
        )
          return;
        if (
          history.revisions.length === 0 ||
          !historyIsCurrent(policyId, history)
        ) {
          updateEntry(policyId, {
            historyLoading: false,
            historyError: null,
          });
          return;
        }
        updateEntry(policyId, {
          decisions: history.decisions,
          historyLoading: false,
          historyError: null,
        });
      } catch (error) {
        if (
          !mounted.current ||
          historyGenerations.current.get(policyId) !== generation
        )
          return;
        updateEntry(policyId, {
          historyLoading: false,
          historyError: toApiError(error, "Decision history unavailable."),
        });
      }
    },
    [historyIsCurrent, nextHistoryGeneration, updateEntry],
  );

  const applyRevision = useCallback(
    (policyId: string, revision: FeedRevision): boolean => {
      const applied = revisionStore(policyId).apply(revision);
      if (applied) {
        updateEntry(policyId, {
          revision: revisionStore(policyId).snapshot,
          feedLoading: false,
          feedError: null,
        });
        // Decisions and lineage move together with each new revision, so a
        // live event should also refresh the history panel.
        void refreshHistory(policyId);
      }
      return applied;
    },
    [refreshHistory, updateEntry],
  );

  return {
    policies: state.policies,
    entries: state.entries,
    loading: state.loading,
    error: state.error,
    refreshAll: load,
    refreshPolicy,
    applyRevision,
  };
}
