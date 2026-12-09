"use client";

import { usePolicyRevision } from "../lib/hooks";

export function SharedRevision({ policyId }: { policyId: string }) {
  const revision = usePolicyRevision(policyId);
  return (
    <div className="shared-revision" aria-live="polite">
      <span>Shared revision</span>
      <strong data-testid="revision-number">
        {revision ? `#${revision.revision}` : "—"}
      </strong>
      <span>wallet card + embed</span>
    </div>
  );
}
