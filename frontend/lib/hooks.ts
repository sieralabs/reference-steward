"use client";

import { useSyncExternalStore } from "react";
import type { FeedRevision } from "./contracts";
import { revisionStore } from "./revision-store";

const noopSubscribe = () => () => undefined;
const nullSnapshot = () => null;

export function usePolicyRevision(
  policyId: string | null,
): FeedRevision | null {
  const store = policyId ? revisionStore(policyId) : null;
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : nullSnapshot,
    store ? store.getSnapshot : nullSnapshot,
  );
}
