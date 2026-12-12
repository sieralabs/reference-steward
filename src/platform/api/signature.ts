import {
  createHmac,
  createPublicKey,
  KeyObject,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { canonicalize, FeedRevision, Policy } from "../types";

export const DEFAULT_MAX_OBSERVATION_AGE_MS = 5 * 60_000;
export const DEFAULT_HOLD_AFTER_FAILURES = 2;
export const FIXTURE_SIGNER_PUBLIC_KEY = "fixture-signer";
export const LEGACY_FIXTURE_SIGNATURE = "fixture-signature";
const DEFAULT_FIXTURE_SIGNER_SECRET = "reference-steward-local-fixture-only";

export interface PolicySignatureOptions {
  /**
   * Demo-only escape hatch. It must be enabled explicitly (SEED_DEMO=1 or
   * STEWARD_ALLOW_FIXTURE_SIGNER=1 in a local/demo environment).
   */
  allowFixtureSigner?: boolean;
  /** Optional local HMAC secret; never logged or persisted by the runtime. */
  fixtureSignerSecret?: string;
}

/**
 * Canonical payload signed by the operator. Optional policy tuning fields are
 * normalized to their defaults so an operator and the API always sign the same
 * bytes regardless of whether the fields were omitted.
 */
export function policySigningPayload(policy: Policy): string {
  const payload = {
    id: policy.id,
    network: policy.network,
    baseMint: policy.baseMint,
    quoteMint: policy.quoteMint,
    approvedPoolAddresses: [...policy.approvedPoolAddresses],
    corroborationThreshold: policy.corroborationThreshold,
    hysteresisWindow: policy.hysteresisWindow,
    signerPublicKey: policy.signerPublicKey,
    version: policy.version,
    maxObservationAgeMs:
      policy.maxObservationAgeMs ?? DEFAULT_MAX_OBSERVATION_AGE_MS,
    holdAfterFailures: policy.holdAfterFailures ?? DEFAULT_HOLD_AFTER_FAILURES,
    name: policy.name ?? null,
  };
  return `reference-steward:policy:v1:${canonicalize(payload)}`;
}

export function fixturePolicySignature(
  policy: Policy,
  secret = DEFAULT_FIXTURE_SIGNER_SECRET,
): string {
  const digest = createHmac("sha256", secret)
    .update(policySigningPayload(policy))
    .digest("hex");
  return `fixture:${digest}`;
}

export function signPolicyPayload(
  policy: Policy,
  privateKey: KeyObject | string,
): string {
  return signEd25519Text(policySigningPayload(policy), privateKey);
}

export function revisionSigningPayload(
  revision: Omit<FeedRevision, "signature">,
): string {
  const payload = {
    policyId: revision.policyId,
    revision: revision.revision,
    status: revision.status,
    activePoolAddress: revision.activePoolAddress ?? null,
    evidenceHash: revision.evidenceHash,
    decisionId: revision.decisionId,
    timestamp: revision.timestamp,
    priceUsd: revision.priceUsd ?? null,
    observationId: revision.observationId ?? null,
    policyVersion: revision.policyVersion ?? null,
  };
  return `reference-steward:revision:v1:${canonicalize(payload)}`;
}

export function signRevisionPayload(
  revision: Omit<FeedRevision, "signature">,
  privateKey: KeyObject | string,
): string {
  return signEd25519Text(revisionSigningPayload(revision), privateKey);
}

export function verifyRevisionSignature(
  revision: FeedRevision,
  signerPublicKey: string,
): boolean {
  const signature = revision.signature?.trim();
  if (!signature) return false;
  return verifyEd25519Text(
    revisionSigningPayload(revision),
    signature,
    signerPublicKey,
  );
}

export function verifyPolicySignature(
  policy: Policy,
  options: PolicySignatureOptions = {},
): boolean {
  const signature = policy.signature?.trim();
  if (!signature) return false;
  const payload = policySigningPayload(policy);

  if (policy.signerPublicKey === FIXTURE_SIGNER_PUBLIC_KEY) {
    if (!options.allowFixtureSigner) return false;
    // The literal fixture signature exists only for the original demo fixture
    // and is accepted only inside the explicitly enabled fixture mode.
    if (signature === LEGACY_FIXTURE_SIGNATURE) return true;
    const expected = fixturePolicySignature(
      policy,
      options.fixtureSignerSecret,
    );
    return constantTimeEqual(signature, expected);
  }

  return verifyEd25519Text(payload, signature, policy.signerPublicKey);
}

function signEd25519Text(
  payload: string,
  privateKey: KeyObject | string,
): string {
  return sign(null, Buffer.from(payload, "utf8"), privateKey).toString(
    "base64",
  );
}

function verifyEd25519Text(
  payload: string,
  signature: string,
  signerPublicKey: string,
): boolean {
  const key = parsePublicKey(signerPublicKey);
  const signatureBytes = decodeSignature(signature);
  if (!key || !signatureBytes) return false;
  try {
    return verify(null, Buffer.from(payload, "utf8"), key, signatureBytes);
  } catch {
    return false;
  }
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function decodeSignature(value: string): Buffer | undefined {
  const trimmed = value.startsWith("base64:")
    ? value.slice("base64:".length)
    : value;
  if (/^[0-9a-f]{128}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  const decoded = Buffer.from(trimmed, "base64");
  return decoded.length === 64 ? decoded : undefined;
}

/** Ed25519 SubjectPublicKeyInfo prefix for a raw 32-byte public key. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function parsePublicKey(value: string): KeyObject | undefined {
  const trimmed = value.trim();
  try {
    if (trimmed.includes("BEGIN PUBLIC KEY")) return createPublicKey(trimmed);
    const withoutScheme = trimmed.startsWith("ed25519:")
      ? trimmed.slice("ed25519:".length)
      : trimmed;
    if (/^[0-9a-f]{64}$/i.test(withoutScheme)) {
      const raw = Buffer.from(withoutScheme, "hex");
      return createPublicKey({
        key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
        format: "der",
        type: "spki",
      });
    }
    const decoded = Buffer.from(withoutScheme, "base64");
    if (decoded.length === 32) {
      return createPublicKey({
        key: Buffer.concat([ED25519_SPKI_PREFIX, decoded]),
        format: "der",
        type: "spki",
      });
    }
    return createPublicKey({ key: decoded, format: "der", type: "spki" });
  } catch {
    return undefined;
  }
}
