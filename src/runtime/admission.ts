import { createHash } from "node:crypto";

export function signerMatchesBinding(
  signerPublicKey: string,
  binding: string,
): boolean {
  if (signerPublicKey === binding) return true;
  if (!binding.startsWith("sha256:")) return false;
  const digest = createHash("sha256")
    .update(signerPublicKey, "utf8")
    .digest("hex");
  return digest === binding.slice("sha256:".length).toLowerCase();
}
