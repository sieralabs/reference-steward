"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Policy } from "../lib/contracts";
import { feedClient, toApiError } from "../lib/feed-client";
import { ErrorNote, State } from "./ui";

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
  onPersisted,
  onSaved,
}: {
  policy: Policy | null;
  onClose: () => void;
  onPersisted: (policyId: string) => void;
  onSaved: () => void;
}) {
  const mode: Mode = policy ? "edit" : "create";
  const [draft, setDraft] = useState(policy ? editDraft(policy) : NEW_DRAFT);
  const [signature, setSignature] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const saveGeneration = useRef(0);
  const mountedRef = useRef(true);
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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
    const generation = ++saveGeneration.current;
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
      const persisted = await feedClient.savePolicy(
        value,
        signature.trim(),
        mode,
      );
      if (generation !== saveGeneration.current) return;
      onPersisted(persisted.id);
      if (!mountedRef.current) return;
      setMessage("The API accepted the signed policy version.");
      onSaved();
    } catch (cause) {
      if (!mountedRef.current || generation !== saveGeneration.current) return;
      setError(
        toApiError(cause, "Policy signing or persistence is unavailable."),
      );
    } finally {
      if (mountedRef.current && generation === saveGeneration.current)
        setSaving(false);
    }
  }, [draft, mode, onPersisted, onSaved, signature]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        ref={dialogRef}
        className="drawer policy-editor"
        data-testid="policy-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-editor-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          ref={closeButtonRef}
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Close policy editor"
        >
          ×
        </button>
        <div className="eyebrow">Signed policy authoring</div>
        <h2 id="policy-editor-title">
          {mode === "edit" ? "Edit policy" : "New policy"}
        </h2>
        <p className="field-note">
          This console does not hold signing keys. The backend verifies the
          Ed25519 signature over the exact policy payload and persists a new
          version; submission failures are shown below and are never reported as
          fake success.
        </p>

        <label htmlFor="policy-json">Policy JSON</label>
        <textarea
          id="policy-json"
          className="json-input"
          rows={16}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
        />

        <label htmlFor="policy-signature">Operator signature</label>
        <input
          id="policy-signature"
          className="text-input"
          value={signature}
          onChange={(event) => setSignature(event.target.value)}
          placeholder="Signature over the submitted policy"
          autoComplete="off"
        />

        {issues.length > 0 ? (
          <ul className="issue-list" role="alert">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : null}
        {message ? <p className="field-note">{message}</p> : null}
        {error ? (
          <ErrorNote error={error} onRetry={() => void submit()} />
        ) : null}

        <div className="button-row">
          <button type="button" className="outline-button" onClick={validate}>
            Validate draft
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? "Submitting…" : "Submit signed policy"}
          </button>
          <button type="button" className="quiet-button" onClick={onClose}>
            Cancel
          </button>
        </div>

        {saving ? (
          <State kind="loading">
            Waiting for the backend signing endpoint…
          </State>
        ) : null}
      </aside>
    </div>
  );
}
