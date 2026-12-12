"use client";

import { usePolicyRevision } from "../lib/hooks";

export function SharedRevision({ policyId }: { policyId: string }) {
  const revision = usePolicyRevision(policyId);
  return (
    <div
      className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#141414] px-3 py-1 text-xs text-[#979797]"
      aria-live="polite"
    >
      <span>Shared revision</span>
      <strong
        data-testid="revision-number"
        className="font-mono font-semibold text-white tabular-nums"
      >
        {revision ? `#${revision.revision}` : "—"}
      </strong>
      <span className="hidden sm:inline text-[#6a6a6a]">
        wallet card + embed
      </span>
    </div>
  );
}
