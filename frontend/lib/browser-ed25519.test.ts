import { describe, expect, it } from "vitest";
import { verifyPolicySignature } from "../../src/platform/api/signature";
import { signPolicyDraftInBrowser } from "./browser-ed25519";

describe("browser-ed25519", () => {
  it("produces an Ed25519 signature accepted by backend verifyPolicySignature", async () => {
    const draft = {
      id: "browser-signed-demo",
      name: "Browser Signed Demo",
      network: "solana",
      baseMint: "So11111111111111111111111111111111111111112",
      quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      approvedPools: ["Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE"],
      corroborationThreshold: 1,
      hysteresisWindow: 1,
      version: 1,
      maxObservationAgeMs: 300000,
      holdAfterFailures: 2,
    };

    const signed = await signPolicyDraftInBrowser(draft);
    const verified = verifyPolicySignature({
      id: "browser-signed-demo",
      name: "Browser Signed Demo",
      network: "solana",
      baseMint: String(draft.baseMint),
      quoteMint: String(draft.quoteMint),
      approvedPoolAddresses: [...draft.approvedPools],
      corroborationThreshold: 1,
      hysteresisWindow: 1,
      signerPublicKey: signed.signerPublicKey,
      version: 1,
      signature: signed.signature,
      maxObservationAgeMs: 300000,
      holdAfterFailures: 2,
    });

    expect(verified).toBe(true);
  });
});
