"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, X } from "lucide-react";
import type { ApiError, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { ErrorNote, State } from "./ui";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Mode = "create" | "edit";

function editDraft(policy: Policy): string {
  return JSON.stringify(
    {
      id: policy.id,
      name: policy.name ?? policy.id,
      network: policy.network,
      baseMint: policy.baseMint,
      quoteMint: policy.quoteMint,
      approvedPools: policy.approvedPools,
      corroborationThreshold: policy.corroborationThreshold,
      hysteresisWindow: policy.hysteresisWindow,
      version: (policy.version ?? 0) + 1,
      signerPublicKey: policy.signer,
      maxObservationAgeMs: policy.maxObservationAgeMs,
      holdAfterFailures: policy.holdAfterFailures,
    },
    null,
    2,
  );
}

const NEW_DRAFT = JSON.stringify(
  {
    id: "",
    name: "New policy",
    network: "solana",
    baseMint: "",
    quoteMint: "",
    approvedPools: [],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    version: 1,
    signerPublicKey: "",
    maxObservationAgeMs: 300000,
    holdAfterFailures: 2,
  },
  null,
  2,
);

function validateDraft(draft: unknown): string[] {
  if (!draft || typeof draft !== "object" || Array.isArray(draft))
    return ["The policy draft must be a JSON object."];
  const record = draft as Record<string, unknown>;
  const issues: string[] = [];
  if (typeof record.id !== "string" || !record.id.trim())
    issues.push("id is required.");
  if (record.network !== "solana") issues.push('network must be "solana".');
  if (typeof record.baseMint !== "string" || !record.baseMint.trim())
    issues.push("baseMint is required.");
  if (typeof record.quoteMint !== "string" || !record.quoteMint.trim())
    issues.push("quoteMint is required.");
  if (record.baseMint === record.quoteMint)
    issues.push("baseMint and quoteMint must differ.");
  if (
    !Array.isArray(record.approvedPools) ||
    record.approvedPools.length === 0
  ) {
    issues.push("approvedPools must contain at least one pool address.");
  } else if (
    record.approvedPools.some(
      (pool) => typeof pool !== "string" || !pool.trim(),
    )
  ) {
    issues.push("Every approved pool must be a non-empty string.");
  }
  const signer = record.signerPublicKey ?? record.signer;
  if (typeof signer !== "string" || !signer.trim())
    issues.push("signerPublicKey is required.");
  for (const field of [
    "version",
    "corroborationThreshold",
    "hysteresisWindow",
    "maxObservationAgeMs",
    "holdAfterFailures",
  ]) {
    const value = record[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      issues.push(`${field} must be a positive integer.`);
    }
  }
  return issues;
}

export function PolicyEditor({
  policy,
  onClose,
  onSaved,
}: {
  policy: Policy | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const mode: Mode = policy ? "edit" : "create";
  const [draft, setDraft] = useState(policy ? editDraft(policy) : NEW_DRAFT);
  const [signature, setSignature] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);

  const parse = (): Record<string, unknown> | null => {
    try {
      const value: unknown = JSON.parse(draft);
      const found = validateDraft(value);
      setIssues(found);
      if (
        found.length > 0 ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
      )
        return null;
      return value as Record<string, unknown>;
    } catch (cause) {
      setIssues([
        `Invalid JSON: ${cause instanceof Error ? cause.message : "unknown parse error"}`,
      ]);
      return null;
    }
  };

  const validate = () => {
    setError(null);
    const value = parse();
    setMessage(
      value
        ? "Draft parses and passes local shape checks. It has not been signed or saved."
        : null,
    );
  };

  const submit = useCallback(async () => {
    setError(null);
    setMessage(null);
    const value = parse();
    if (!value) return;
    if (!signature.trim()) {
      setIssues((current) => [
        ...current,
        "A new operator signature is required.",
      ]);
      return;
    }
    setSaving(true);
    try {
      await feedClient.savePolicy(value, signature.trim(), mode);
      setMessage("The API accepted the signed policy version.");
      onSaved();
    } catch (cause) {
      setError(
        toApiError(cause, "Policy signing or persistence is unavailable."),
      );
    } finally {
      setSaving(false);
    }
  }, [draft, mode, onSaved, signature]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        className="relative h-full w-full max-w-[560px] overflow-y-auto border-l border-white/[0.1] bg-[#141414] p-6 text-white shadow-2xl"
        data-testid="policy-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-editor-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-[#212121] text-[#dcdcdc] hover:bg-[#2a2a2a] hover:text-white cursor-pointer"
          onClick={onClose}
          aria-label="Close policy editor"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
          <KeyRound className="h-3.5 w-3.5" />
          Signed policy authoring
        </div>
        <h2
          id="policy-editor-title"
          className="mt-1 text-2xl font-semibold tracking-tight text-white"
        >
          {mode === "edit" ? "Edit policy" : "New policy"}
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-[#979797]">
          This console does not hold signing keys. The backend verifies the
          Ed25519 signature over the exact policy payload and persists a new
          version; submission failures are shown below and are never reported as
          fake success.
        </p>

        <div className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="policy-json"
              className="block text-xs font-medium text-[#dcdcdc]"
            >
              Policy JSON
            </label>
            <textarea
              id="policy-json"
              className="w-full rounded-2xl border border-white/[0.12] bg-[#0d0d0d] p-3.5 font-mono text-xs text-[#dcdcdc] focus:outline-none focus:ring-2 focus:ring-[#007cf7]"
              rows={15}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="policy-signature"
              className="block text-xs font-medium text-[#dcdcdc]"
            >
              Operator signature
            </label>
            <Input
              id="policy-signature"
              className="font-mono text-xs bg-[#0d0d0d]"
              value={signature}
              onChange={(event) => setSignature(event.target.value)}
              placeholder="Signature over the submitted policy"
              autoComplete="off"
            />
          </div>

          {issues.length > 0 ? (
            <ul
              className="list-disc space-y-1 rounded-2xl border border-[#fd2f3b]/30 bg-[#fd2f3b]/10 py-3 pl-8 pr-4 text-xs text-[#ffc4c8]"
              role="alert"
            >
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}

          {message ? (
            <p className="rounded-xl border border-[#31cf76]/25 bg-[#31cf76]/10 px-3.5 py-2 text-xs text-[#85df9f]">
              {message}
            </p>
          ) : null}

          {error ? (
            <ErrorNote error={error} onRetry={() => void submit()} />
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={validate}
            >
              Validate draft
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void submit()}
              disabled={saving}
            >
              {saving ? "Submitting…" : "Submit signed policy"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
          </div>

          {saving ? (
            <State kind="loading">
              Waiting for the backend signing endpoint…
            </State>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
