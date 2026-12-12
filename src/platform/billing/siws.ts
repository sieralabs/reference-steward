import { createPublicKey, verify } from "node:crypto";
import { decodeBase58, decodeBase64 } from "../solana/memo";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const BASE58_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaPubkey(value: string): boolean {
  const trimmed = value.trim();
  if (!BASE58_PUBKEY_RE.test(trimmed)) return false;
  const bytes = decodeBase58(trimmed);
  return Boolean(bytes && bytes.length === 32);
}

export function buildSiwsMessage(input: {
  domain: string;
  wallet: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}): string {
  return [
    `${input.domain} wants you to sign in with your Solana account:`,
    input.wallet,
    "",
    "Authenticate to the Reference Steward Developer Console.",
    "No on-chain transaction or fee will be sent.",
    "",
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${input.expiresAt}`,
  ].join("\n");
}

function decodeWalletSignature(signature: string): Buffer | undefined {
  const trimmed = signature.trim();
  if (!trimmed) return undefined;
  if (/^[0-9a-f]{128}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  const base58 = decodeBase58(trimmed);
  if (base58 && base58.length === 64) return Buffer.from(base58);
  const base64 = decodeBase64(trimmed);
  if (base64 && base64.length === 64) return Buffer.from(base64);
  return undefined;
}

export function verifySolanaWalletSignature(
  walletBase58: string,
  messageUtf8: string,
  signature: string,
): boolean {
  const pubkeyBytes = decodeBase58(walletBase58.trim());
  const sigBytes = decodeWalletSignature(signature);
  if (!pubkeyBytes || pubkeyBytes.length !== 32 || !sigBytes) return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubkeyBytes)]),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(messageUtf8, "utf8"), key, sigBytes);
  } catch {
    return false;
  }
}
