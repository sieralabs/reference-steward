import type { FeedRevision } from "./contracts";

type Listener = () => void;

export class MonotonicRevisionStore {
  private current: FeedRevision | null = null;
  private listeners = new Set<Listener>();

  getSnapshot = (): FeedRevision | null => this.current;

  get snapshot(): FeedRevision | null {
    return this.current;
  }

  apply(next: FeedRevision): boolean {
    if (
      this.current &&
      (next.policyId !== this.current.policyId ||
        next.revision <= this.current.revision)
    ) {
      return false;
    }
    this.current = next;
    this.listeners.forEach((listener) => listener());
    return true;
  }

  clear(): void {
    if (!this.current) return;
    this.current = null;
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

const stores = new Map<string, MonotonicRevisionStore>();

export function revisionStore(policyId: string): MonotonicRevisionStore {
  let store = stores.get(policyId);
  if (!store) {
    store = new MonotonicRevisionStore();
    stores.set(policyId, store);
  }
  return store;
}

export function resetRevisionStores(): void {
  stores.clear();
}
