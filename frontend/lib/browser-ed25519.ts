const DEFAULT_MAX_OBSERVATION_AGE_MS = 5 * 60_000;
const DEFAULT_HOLD_AFTER_FAILURES = 2;

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`)
    .join(",")}}`;
}

export function buildPolicySigningPayload(
  draft: Record<string, unknown>,
  signerPublicKey: string,
): string {
  const approvedPoolAddresses = Array.isArray(draft.approvedPools)
    ? draft.approvedPools
    : Array.isArray(draft.approvedPoolAddresses)
      ? draft.approvedPoolAddresses
      : [];
  const payload = {
    id: draft.id,
    network: draft.network ?? "solana",
    baseMint: draft.baseMint,
    quoteMint: draft.quoteMint,
    approvedPoolAddresses,
    corroborationThreshold: draft.corroborationThreshold,
    hysteresisWindow: draft.hysteresisWindow,
    signerPublicKey,
    version: draft.version,
    maxObservationAgeMs:
      typeof draft.maxObservationAgeMs === "number"
        ? draft.maxObservationAgeMs
        : DEFAULT_MAX_OBSERVATION_AGE_MS,
    holdAfterFailures:
      typeof draft.holdAfterFailures === "number"
        ? draft.holdAfterFailures
        : DEFAULT_HOLD_AFTER_FAILURES,
    name:
      typeof draft.name === "string" && draft.name.trim()
        ? draft.name.trim()
        : null,
  };
  return `reference-steward:policy:v1:${canonicalizeJson(payload)}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export interface BrowserEd25519Keypair {
  signerPublicKey: string;
  privateKey: CryptoKey;
}

let cachedBrowserKeypair: BrowserEd25519Keypair | null = null;

export async function getOrCreateBrowserEd25519Keypair(): Promise<BrowserEd25519Keypair> {
  if (cachedBrowserKeypair) return cachedBrowserKeypair;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto is unavailable in this browser context.");
  }
  const generated = (await subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const spki = new Uint8Array(
    await subtle.exportKey("spki", generated.publicKey),
  );
  // Ed25519 SPKI header is 12 bytes before the 32-byte raw public key.
  const rawPublic = spki.length === 44 ? spki.slice(12) : spki;
  cachedBrowserKeypair = {
    signerPublicKey: `ed25519:${bytesToHex(rawPublic)}`,
    privateKey: generated.privateKey,
  };
  return cachedBrowserKeypair;
}

export async function signPolicyDraftInBrowser(
  draft: Record<string, unknown>,
): Promise<{
  signedDraft: Record<string, unknown>;
  signerPublicKey: string;
  signature: string;
}> {
  const keypair = await getOrCreateBrowserEd25519Keypair();
  const signedDraft: Record<string, unknown> = {
    ...draft,
    signerPublicKey: keypair.signerPublicKey,
  };
  const payload = buildPolicySigningPayload(
    signedDraft,
    keypair.signerPublicKey,
  );
  const sigBytes = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      "Ed25519",
      keypair.privateKey,
      new TextEncoder().encode(payload),
    ),
  );
  return {
    signedDraft,
    signerPublicKey: keypair.signerPublicKey,
    signature: bytesToBase64(sigBytes),
  };
}
