import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";
import { describe, it } from "vitest";
import {
  BillingService,
  createApiServer,
  encodeBase58,
  PlatformStore,
  verifySolanaWalletSignature,
} from "../../src/platform";

function createSolanaWallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPubkey = new Uint8Array(spki.subarray(spki.length - 32));
  const wallet = encodeBase58(rawPubkey);
  const signUtf8 = (message: string) => {
    const signature = sign(null, Buffer.from(message, "utf8"), privateKey);
    return encodeBase58(new Uint8Array(signature));
  };
  return { wallet, signUtf8 };
}

function fakeTxSignature(): string {
  return encodeBase58(new Uint8Array(randomBytes(64)));
}

async function listenServer(
  server: ReturnType<typeof createApiServer>,
): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

describe("Billing, SIWS auth, and metered API", () => {
  it("verifies real Ed25519 Solana signatures and rejects tampered messages", () => {
    const { wallet, signUtf8 } = createSolanaWallet();
    const msg = "steward.sieralabs.com wants you to sign in";
    const sig = signUtf8(msg);
    assert.equal(verifySolanaWalletSignature(wallet, msg, sig), true);
    assert.equal(verifySolanaWalletSignature(wallet, `${msg}!`, sig), false);
    assert.equal(
      verifySolanaWalletSignature("not-a-valid-wallet", msg, sig),
      false,
    );
  });

  it("authenticates via single-use SIWS challenge, issues keys, enforces trial & USDC upgrade via HTTP API", async () => {
    let nowMs = Date.parse("2026-12-12T10:00:00.000Z");
    const store = new PlatformStore({ path: ":memory:" });
    let allowPayment = true;
    const billing = new BillingService(store.rawDatabase(), {
      now: () => new Date(nowMs),
      usdcVerifier: async () =>
        allowPayment
          ? { verified: true }
          : { verified: false, reason: "insufficient USDC transfer amount" },
    });
    const server = createApiServer(store, {
      billing,
      now: () => new Date(nowMs),
    });
    const baseUrl = await listenServer(server);

    try {
      const plansRes = await fetch(`${baseUrl}/api/billing/plans`);
      assert.equal(plansRes.status, 200);
      const plansBody = (await plansRes.json()) as {
        plans: Array<{ id: string; priceUsdc: number }>;
        usdcVerificationConfigured: boolean;
      };
      assert.equal(plansBody.plans.length, 4);
      assert.equal(plansBody.usdcVerificationConfigured, true);

      const { wallet, signUtf8 } = createSolanaWallet();
      const chRes = await fetch(`${baseUrl}/api/dashboard/challenge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet }),
      });
      assert.equal(chRes.status, 200);
      const challenge = (await chRes.json()) as {
        nonce: string;
        message: string;
      };

      const verifyRes = await fetch(`${baseUrl}/api/dashboard/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet,
          nonce: challenge.nonce,
          signature: signUtf8(challenge.message),
        }),
      });
      assert.equal(verifyRes.status, 200);
      const verified = (await verifyRes.json()) as {
        sessionToken: string;
        account: { tier: string };
      };
      assert.equal(verified.account.tier, "sandbox");

      // Replaying same nonce fails closed
      const replayRes = await fetch(`${baseUrl}/api/dashboard/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet,
          nonce: challenge.nonce,
          signature: signUtf8(challenge.message),
        }),
      });
      assert.equal(replayRes.status, 401);

      const authHeaders = {
        authorization: `Bearer ${verified.sessionToken}`,
        "content-type": "application/json",
      };

      // Issue API key and test metered /policies header injection + keyless pass-through
      const keyRes = await fetch(`${baseUrl}/api/dashboard/keys`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ label: "agent-prod" }),
      });
      assert.equal(keyRes.status, 201);
      const keyData = (await keyRes.json()) as {
        apiKey: string;
        record: { id: string; keyPrefix: string };
      };
      assert.match(keyData.apiKey, /^stwd_live_/);

      const keylessRes = await fetch(`${baseUrl}/policies`);
      assert.equal(keylessRes.status, 200);
      assert.equal(keylessRes.headers.get("x-steward-tier"), null);

      const meteredRes = await fetch(`${baseUrl}/policies`, {
        headers: { "x-api-key": keyData.apiKey },
      });
      assert.equal(meteredRes.status, 200);
      assert.equal(meteredRes.headers.get("x-steward-tier"), "sandbox");
      assert.equal(meteredRes.headers.get("x-ratelimit-limit"), "30");
      assert.equal(meteredRes.headers.get("x-ratelimit-remaining"), "29");

      // Activate 14d trial once; second call returns 409
      const trialRes = await fetch(`${baseUrl}/api/dashboard/trial`, {
        method: "POST",
        headers: authHeaders,
      });
      assert.equal(trialRes.status, 200);
      const trialBody = (await trialRes.json()) as {
        account: { tier: string; plan: { rpmLimit: number } };
      };
      assert.equal(trialBody.account.tier, "trial");
      assert.equal(trialBody.account.plan.rpmLimit, 300);

      const trialAgain = await fetch(`${baseUrl}/api/dashboard/trial`, {
        method: "POST",
        headers: authHeaders,
      });
      assert.equal(trialAgain.status, 409);

      // Advance clock 15 days -> 7d session expires AND 14d trial reverts to sandbox
      nowMs += 15 * 24 * 60 * 60_000;
      const expiredSessionRes = await fetch(`${baseUrl}/api/dashboard/me`, {
        headers: authHeaders,
      });
      assert.equal(expiredSessionRes.status, 401);

      const reCh = (await (
        await fetch(`${baseUrl}/api/dashboard/challenge`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ wallet }),
        })
      ).json()) as { nonce: string; message: string };
      const reVerify = (await (
        await fetch(`${baseUrl}/api/dashboard/verify`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            wallet,
            nonce: reCh.nonce,
            signature: signUtf8(reCh.message),
          }),
        })
      ).json()) as { sessionToken: string };
      const freshAuthHeaders = {
        authorization: `Bearer ${reVerify.sessionToken}`,
        "content-type": "application/json",
      };

      const meExpired = await (
        await fetch(`${baseUrl}/api/dashboard/me`, {
          headers: freshAuthHeaders,
        })
      ).json();
      assert.equal(meExpired.account.tier, "sandbox");

      // Create 10 USDC Pro order, fail first verification, then succeed and prevent tx replay
      const orderRes = await fetch(`${baseUrl}/api/billing/checkout`, {
        method: "POST",
        headers: freshAuthHeaders,
        body: JSON.stringify({ tier: "pro" }),
      });
      assert.equal(orderRes.status, 201);
      const order = (await orderRes.json()) as {
        orderId: string;
        amountUsdc: number;
      };
      assert.equal(order.amountUsdc, 10);

      allowPayment = false;
      const tx1 = fakeTxSignature();
      const failedConfirm = await fetch(`${baseUrl}/api/billing/confirm`, {
        method: "POST",
        headers: freshAuthHeaders,
        body: JSON.stringify({ orderId: order.orderId, txSignature: tx1 }),
      });
      assert.equal(failedConfirm.status, 402);

      allowPayment = true;
      const okConfirm = await fetch(`${baseUrl}/api/billing/confirm`, {
        method: "POST",
        headers: freshAuthHeaders,
        body: JSON.stringify({ orderId: order.orderId, txSignature: tx1 }),
      });
      assert.equal(okConfirm.status, 200);
      const okData = (await okConfirm.json()) as {
        account: { tier: string; plan: { rpmLimit: number } };
      };
      assert.equal(okData.account.tier, "pro");
      assert.equal(okData.account.plan.rpmLimit, 300);

      // Cannot reuse tx1 for another order
      const secondOrder = (await (
        await fetch(`${baseUrl}/api/billing/checkout`, {
          method: "POST",
          headers: freshAuthHeaders,
          body: JSON.stringify({ tier: "institutional" }),
        })
      ).json()) as { orderId: string };
      const replayTx = await fetch(`${baseUrl}/api/billing/confirm`, {
        method: "POST",
        headers: freshAuthHeaders,
        body: JSON.stringify({
          orderId: secondOrder.orderId,
          txSignature: tx1,
        }),
      });
      assert.equal(replayTx.status, 409);

      // Revoke API key -> subsequent metered request returns 401
      const delRes = await fetch(
        `${baseUrl}/api/dashboard/keys/${keyData.record.id}`,
        { method: "DELETE", headers: freshAuthHeaders },
      );
      assert.equal(delRes.status, 200);
      const afterRevoke = await fetch(`${baseUrl}/policies`, {
        headers: { "x-api-key": keyData.apiKey },
      });
      assert.equal(afterRevoke.status, 401);
    } finally {
      await server.shutdown();
      store.close();
    }
  });

  it("proxies allowlisted Solana RPC methods for SIWS-authenticated users via POST /api/billing/rpc", async () => {
    const mockRpc = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as { id: number; method: string };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: { context: { slot: 123 }, value: { blockhash: "mock" } },
          }),
        );
      });
    });
    await new Promise<void>((resolve) =>
      mockRpc.listen(0, "127.0.0.1", () => resolve()),
    );
    const rpcAddr = mockRpc.address() as AddressInfo;
    const store = new PlatformStore({ path: ":memory:" });
    const server = createApiServer(store, {
      solanaRpcUrl: `http://127.0.0.1:${rpcAddr.port}`,
    });
    const baseUrl = await listenServer(server);

    try {
      const { wallet, signUtf8 } = createSolanaWallet();
      const ch = (await (
        await fetch(`${baseUrl}/api/dashboard/challenge`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ wallet }),
        })
      ).json()) as { nonce: string; message: string };
      const verified = (await (
        await fetch(`${baseUrl}/api/dashboard/verify`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            wallet,
            nonce: ch.nonce,
            signature: signUtf8(ch.message),
          }),
        })
      ).json()) as { sessionToken: string };

      const unauthRes = await fetch(`${baseUrl}/api/billing/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getLatestBlockhash",
        }),
      });
      assert.equal(unauthRes.status, 401);

      const disallowedRes = await fetch(`${baseUrl}/api/billing/rpc`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${verified.sessionToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "getSignaturesForAddress",
        }),
      });
      assert.equal(disallowedRes.status, 400);

      const okRes = await fetch(`${baseUrl}/api/billing/rpc`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${verified.sessionToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "getLatestBlockhash",
          params: [{ commitment: "confirmed" }],
        }),
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as {
        result: { value: { blockhash: string } };
      };
      assert.equal(okJson.result.value.blockhash, "mock");
    } finally {
      await server.shutdown();
      await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      store.close();
    }
  });
});
