import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../../src/platform/api/server";
import { normalizePolicyInput } from "../../src/platform/api/serialization";
import {
  fixturePolicySignature,
  policySigningPayload,
  signPolicyPayload,
} from "../../src/platform/api/signature";
import { PlatformStore } from "../../src/platform/db/store";
import { Policy } from "../../src/platform/types";

const keys = generateKeyPairSync("ed25519");
const otherKeys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const otherPublicKey = otherKeys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const publicKeyPem = keys.publicKey
  .export({ format: "pem", type: "spki" })
  .toString();

interface Harness {
  server: ApiServer;
  store: PlatformStore;
  baseUrl: string;
  dir: string;
}

async function startHarness(allowFixtureSigner = false): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "steward-signature-"));
  const store = new PlatformStore({ path: join(dir, "signature.sqlite") });
  const server = createApiServer(store, {
    allowFixtureSigner,
    now: () => new Date("2026-12-10T00:00:00.000Z"),
  });
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });
  return {
    server,
    store,
    dir,
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

async function stopHarness(harness: Harness): Promise<void> {
  await harness.server.shutdown();
  harness.store.close();
  rmSync(harness.dir, { recursive: true, force: true });
}

function draft(overrides: Record<string, unknown> = {}): Policy {
  return normalizePolicyInput({
    id: "signed-policy",
    name: "Signed policy",
    network: "solana",
    baseMint: "base-mint",
    quoteMint: "quote-mint",
    approvedPoolAddresses: ["pool-primary"],
    corroborationThreshold: 1,
    hysteresisWindow: 1,
    signerPublicKey: publicKey,
    version: 1,
    signature: "pending",
    ...overrides,
  });
}

async function postPolicy(baseUrl: string, policy: Policy): Promise<Response> {
  return fetch(`${baseUrl}/policies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(policy),
  });
}

describe("policy signatures", () => {
  it("accepts a valid Ed25519 signature over the deterministic payload", async () => {
    const harness = await startHarness();
    try {
      const policy = draft();
      policy.signature = signPolicyPayload(policy, keys.privateKey);
      const response = await postPolicy(harness.baseUrl, policy);
      assert.equal(response.status, 201);
      assert.equal((await response.json()).id, "signed-policy");
    } finally {
      await stopHarness(harness);
    }
  });

  it("rejects a tampered payload and a signature from another key", async () => {
    const harness = await startHarness();
    try {
      const tampered = draft();
      tampered.signature = signPolicyPayload(tampered, keys.privateKey);
      tampered.corroborationThreshold = 2;
      const rejected = await postPolicy(harness.baseUrl, tampered);
      assert.equal(rejected.status, 401);
      assert.match((await rejected.json()).error, /signature/);

      const wrongKey = draft();
      wrongKey.signature = signPolicyPayload(wrongKey, otherKeys.privateKey);
      assert.equal((await postPolicy(harness.baseUrl, wrongKey)).status, 401);
    } finally {
      await stopHarness(harness);
    }
  });

  it("accepts PEM public keys", async () => {
    const harness = await startHarness();
    try {
      const policy = draft({ signerPublicKey: publicKeyPem });
      policy.signature = signPolicyPayload(policy, keys.privateKey);
      assert.equal((await postPolicy(harness.baseUrl, policy)).status, 201);
    } finally {
      await stopHarness(harness);
    }
  });

  it("rejects a valid signature from a different signer as a policy takeover", async () => {
    const harness = await startHarness();
    try {
      const original = draft();
      original.signature = signPolicyPayload(original, keys.privateKey);
      assert.equal((await postPolicy(harness.baseUrl, original)).status, 201);

      const takeover = draft({
        version: 2,
        signerPublicKey: otherPublicKey,
      });
      takeover.signature = signPolicyPayload(takeover, otherKeys.privateKey);
      const response = await postPolicy(harness.baseUrl, takeover);
      assert.equal(response.status, 403);
      assert.match((await response.json()).error, /same signer/);
      assert.equal(harness.store.getPolicy("signed-policy")?.version, 1);
    } finally {
      await stopHarness(harness);
    }
  });

  it("invalidates a live revision when a signed policy update is accepted", async () => {
    const harness = await startHarness();
    try {
      const original = draft();
      original.signature = signPolicyPayload(original, keys.privateKey);
      harness.store.putPolicy(original);
      harness.store.appendRevision({
        policyId: original.id,
        status: "live",
        activePoolAddress: "pool-primary",
        evidenceHash: "seed-evidence",
        decisionId: "seed-decision",
        timestamp: "2026-12-10T00:00:00.000Z",
        policyVersion: 1,
      });

      const updated = draft({
        version: 2,
        corroborationThreshold: 2,
      });
      updated.signature = signPolicyPayload(updated, keys.privateKey);
      assert.equal((await postPolicy(harness.baseUrl, updated)).status, 200);

      const response = await fetch(
        `${harness.baseUrl}/feed/${encodeURIComponent(original.id)}`,
      );
      assert.equal(response.status, 200);
      const feed = await response.json();
      assert.equal(feed.status, "unavailable");
      assert.equal(feed.activePoolAddress ?? null, null);
      assert.equal(feed.revision, 2);
      assert.equal(feed.policyVersion, 2);
    } finally {
      await stopHarness(harness);
    }
  });

  it("accepts the fixture signer only when explicitly enabled", async () => {
    const disabled = await startHarness(false);
    try {
      const policy = draft({
        signerPublicKey: "fixture-signer",
        signature: "fixture-signature",
      });
      assert.equal((await postPolicy(disabled.baseUrl, policy)).status, 401);
    } finally {
      await stopHarness(disabled);
    }

    const enabled = await startHarness(true);
    try {
      const legacy = draft({
        signerPublicKey: "fixture-signer",
        signature: "fixture-signature",
      });
      assert.equal((await postPolicy(enabled.baseUrl, legacy)).status, 201);

      const computed = draft({
        id: "computed-fixture",
        signerPublicKey: "fixture-signer",
        signature: "pending",
      });
      computed.signature = fixturePolicySignature(computed);
      assert.equal((await postPolicy(enabled.baseUrl, computed)).status, 201);
    } finally {
      await stopHarness(enabled);
    }
  });

  it("normalizes optional tuning fields into the signed payload", () => {
    const first = draft({ maxObservationAgeMs: 300_000, holdAfterFailures: 2 });
    const second = draft({
      maxObservationAgeMs: 300_000,
      holdAfterFailures: 2,
    });
    assert.equal(policySigningPayload(first), policySigningPayload(second));
    const changed = { ...first, hysteresisWindow: 2 };
    assert.notEqual(policySigningPayload(first), policySigningPayload(changed));
  });
});
