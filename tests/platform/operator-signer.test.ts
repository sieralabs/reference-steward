import { generateKeyPairSync } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import {
  verifyPolicySignature,
  verifyRevisionSignature,
} from "../../src/platform/api/signature";
import { startRuntime, type RuntimeHandle } from "../../src/runtime/server";

describe("operator Ed25519 signer runtime", () => {
  it("signs seeded policies with STEWARD_OPERATOR_PRIVATE_KEY and sets fixtureOnly=false", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString()
      .replace(/\n/g, "\\n");
    const dir = mkdtempSync(join(tmpdir(), "steward-ed25519-"));
    let runtime: RuntimeHandle | undefined;
    try {
      runtime = await startRuntime({
        port: 0,
        host: "127.0.0.1",
        frontend: false,
        loadEnv: false,
        env: {
          NODE_ENV: "production",
          DATABASE_URL: join(dir, "steward.sqlite"),
          SEED_DEMO: "1",
          PROVIDER_NETWORK_DISABLED: "1",
          STEWARD_OPERATOR_PRIVATE_KEY: pem,
        },
        logger: { info: () => {}, error: () => {} },
      });

      const healthRes = await fetch(`${runtime.url}/health`);
      const health = (await healthRes.json()) as { fixtureOnly: boolean };
      assert.equal(health.fixtureOnly, false);

      const policies = runtime.store.listPolicies();
      assert.equal(policies.length, 4);
      for (const policy of policies) {
        assert.match(policy.signerPublicKey, /^ed25519:[0-9a-f]{64}$/);
        assert.equal(
          verifyPolicySignature(policy, { allowFixtureSigner: false }),
          true,
        );
        const revision = runtime.store.currentRevision(policy.id);
        assert.ok(revision?.signature);
        assert.equal(
          verifyRevisionSignature(revision, policy.signerPublicKey),
          true,
        );
        const decision = runtime.store.getDecision(revision.decisionId);
        assert.ok(decision);
        assert.equal(decision.reason.includes("Demo seed"), false);
      }
    } finally {
      if (runtime) await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
