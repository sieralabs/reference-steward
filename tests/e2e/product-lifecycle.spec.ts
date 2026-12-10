import { generateKeyPairSync } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { signPolicyPayload } from "../../src/platform/api/signature";
import { normalizePolicyInput } from "../../src/platform/api/serialization";
import type { Policy } from "../../src/platform/types";

const ADMIN_TOKEN = process.env.STEWARD_ADMIN_TOKEN ?? "e2e-admin";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PRIMARY = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const FALLBACK = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");

type CycleResult = {
  results: Array<{
    decision: { action: string; reason: string };
    revision: {
      revision: number;
      status: string;
      activePoolAddress: string | null;
      evidenceHash: string;
      decisionId: string;
    };
    receiptId: string | null;
  }>;
  errors: Array<{ error: string }>;
};

function uniquePolicyId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}`;
}

function signedPolicy(id: string, name: string): Policy {
  const draft = normalizePolicyInput({
    id,
    name,
    network: "solana",
    baseMint: WSOL,
    quoteMint: USDC,
    approvedPoolAddresses: [PRIMARY, FALLBACK],
    corroborationThreshold: 1,
    hysteresisWindow: 2,
    maxObservationAgeMs: 60 * 60_000,
    holdAfterFailures: 2,
    signerPublicKey: publicKey,
    version: 1,
    signature: "pending",
  });
  draft.signature = signPolicyPayload(draft, keys.privateKey);
  return draft;
}

function observation(
  id: string,
  poolAddress: string,
  options: { fetchedAt?: string; baseMint?: string; price?: number } = {},
) {
  const fetchedAt = options.fetchedAt ?? new Date().toISOString();
  const baseMint = options.baseMint ?? WSOL;
  const price = options.price ?? 184.23;
  return {
    id,
    network: "solana",
    baseMint,
    quoteMint: USDC,
    poolAddress,
    dex: "fixture",
    fetchedAt,
    source: "fixture",
    priceUsd: price,
    trades: [{ id: `${id}-trade`, price, volume: 1, timestamp: fetchedAt }],
    candles: [
      {
        timestamp: fetchedAt,
        open: price - 0.2,
        high: price + 0.4,
        low: price - 0.5,
        close: price,
        volume: 10,
        complete: true,
      },
    ],
  };
}

async function registerPolicy(
  request: APIRequestContext,
  policy: Policy,
): Promise<void> {
  const response = await request.post("/policies", { data: policy });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { id?: string; version?: number };
  expect(body.id).toBe(policy.id);
  expect(body.version).toBe(policy.version);
}

async function cycle(
  request: APIRequestContext,
  policyId: string,
  observations: unknown[],
): Promise<CycleResult> {
  const response = await request.post("/admin/cycle", {
    headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    data: { policyId, observations },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as CycleResult;
  expect(body.errors).toEqual([]);
  expect(body.results).toHaveLength(1);
  return body;
}

async function waitForRevision(page: Page, revision: number): Promise<void> {
  await expect(page.getByTestId("revision-number")).toHaveText(`#${revision}`, {
    timeout: 15_000,
  });
}

test("product API persists a real signed-policy lifecycle through SQLite and SSE", async ({
  page,
  request,
}) => {
  const policyId = uniquePolicyId("e2e-api");
  const policy = signedPolicy(policyId, "E2E API policy");
  const staleAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();

  const health = await request.get("/health");
  expect(health.ok()).toBeTruthy();
  const healthBody = await health.json();
  expect(healthBody.database.engine).toBe("sqlite");
  expect(healthBody.frontend).toBe(true);
  expect(healthBody.fixtureOnly).toBe(false);

  await registerPolicy(request, policy);
  const policies = await (await request.get("/policies")).json();
  expect(policies.some((item: { id: string }) => item.id === policyId)).toBe(
    true,
  );
  expect((await request.get(`/feed/${policyId}`)).status()).toBe(404);

  const bootstrap = await cycle(request, policyId, [
    observation(`${policyId}-stale-0`, PRIMARY, { fetchedAt: staleAt }),
  ]);
  expect(bootstrap.results[0].revision).toMatchObject({
    revision: 1,
    status: "unavailable",
  });
  expect(bootstrap.results[0].revision.activePoolAddress).toBeNull();

  await page.goto("/");
  await expect(
    page.locator(`[data-testid="policy-row"][data-policy-id="${policyId}"]`),
  ).toBeVisible();

  const sseEvent = page.evaluate(
    (id) =>
      new Promise<{ revision: number; status: string }>((resolve, reject) => {
        const source = new EventSource(
          `/feed/${encodeURIComponent(id)}/events`,
        );
        const timer = window.setTimeout(() => {
          source.close();
          reject(new Error("SSE revision event timed out"));
        }, 10_000);
        source.addEventListener("revision", (event) => {
          const revision = JSON.parse((event as MessageEvent<string>).data) as {
            revision: number;
            status: string;
          };
          if (revision.revision > 1) {
            window.clearTimeout(timer);
            source.close();
            resolve(revision);
          }
        });
      }),
    policyId,
  );

  const published = await cycle(request, policyId, [
    observation(`${policyId}-primary`, PRIMARY),
  ]);
  expect(published.results[0].decision.action).toBe("restore");
  expect(published.results[0].revision).toMatchObject({
    revision: 2,
    status: "live",
    activePoolAddress: PRIMARY,
  });
  await expect(sseEvent).resolves.toMatchObject({
    revision: 2,
    status: "live",
  });

  const held = await cycle(request, policyId, [
    observation(`${policyId}-fallback-1`, FALLBACK),
  ]);
  expect(held.results[0].decision.action).toBe("hold");
  expect(held.results[0].revision).toMatchObject({
    revision: 3,
    status: "unavailable",
    activePoolAddress: null,
  });

  const switched = await cycle(request, policyId, [
    observation(`${policyId}-fallback-2`, FALLBACK),
  ]);
  expect(switched.results[0].decision.action).toBe("switch");
  expect(switched.results[0].revision).toMatchObject({
    revision: 4,
    status: "live",
    activePoolAddress: FALLBACK,
  });
  expect(switched.results[0].receiptId).toBeTruthy();

  const firstHold = await cycle(request, policyId, [
    observation(`${policyId}-stale-1`, FALLBACK, { fetchedAt: staleAt }),
  ]);
  expect(firstHold.results[0].decision.action).toBe("hold");
  expect(firstHold.results[0].revision).toMatchObject({
    revision: 5,
    status: "unavailable",
  });

  const rollback = await cycle(request, policyId, [
    observation(`${policyId}-stale-2`, FALLBACK, { fetchedAt: staleAt }),
  ]);
  expect(rollback.results[0].decision.action).toBe("rollback");
  expect(rollback.results[0].revision).toMatchObject({
    revision: 6,
    status: "unavailable",
    activePoolAddress: null,
  });

  const restored = await cycle(request, policyId, [
    observation(`${policyId}-restore`, FALLBACK),
  ]);
  expect(restored.results[0].decision.action).toBe("restore");
  expect(restored.results[0].revision).toMatchObject({
    revision: 7,
    status: "live",
    activePoolAddress: FALLBACK,
  });

  const historyResponse = await request.get(`/feed/${policyId}/history`);
  expect(historyResponse.ok()).toBeTruthy();
  const history = (await historyResponse.json()) as Array<{ action: string }>;
  expect(history.map((item) => item.action)).toEqual([
    "hold",
    "restore",
    "hold",
    "switch",
    "hold",
    "rollback",
    "restore",
  ]);

  const receiptId = switched.results[0].receiptId as string;
  const receiptResponse = await request.get(
    `/receipt/${encodeURIComponent(receiptId)}`,
  );
  expect(receiptResponse.ok()).toBeTruthy();
  const receipt = await receiptResponse.json();
  expect(receipt.evidenceHash).toBe(switched.results[0].revision.evidenceHash);
  expect(receipt.memoStatus).toBe("pending");
  expect(receipt.memoVerified).toBe(false);

  const lineage = await (await request.get(`/lineage/${policyId}`)).json();
  expect(lineage.revision.revision).toBe(7);
  expect(lineage.decision.action).toBe("restore");
  expect(lineage.receipt.id).toBeTruthy();
  expect(lineage.observations.length).toBeGreaterThan(0);

  const wrongMint = await cycle(request, policyId, [
    observation(`${policyId}-wrong-mint`, PRIMARY, {
      baseMint: "WrongMint1111111111111111111111111111111111111",
    }),
  ]);
  expect(wrongMint.results[0].revision.status).toBe("unavailable");
  expect(wrongMint.results[0].revision.activePoolAddress).toBeNull();

  const finalFeed = await (await request.get(`/feed/${policyId}`)).json();
  expect(finalFeed.revision).toBe(8);
  expect(finalFeed.status).toBe("unavailable");
});

test("wallet card, console embed, and iframe share the same monotonic revision", async ({
  page,
  request,
}) => {
  const policyId = uniquePolicyId("e2e-ui");
  const policy = signedPolicy(policyId, "E2E UI policy");
  const staleAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  await registerPolicy(request, policy);
  await cycle(request, policyId, [
    observation(`${policyId}-bootstrap`, PRIMARY, { fetchedAt: staleAt }),
  ]);

  await page.goto("/");
  await page
    .locator(`[data-testid="policy-row"][data-policy-id="${policyId}"]`)
    .click();
  await waitForRevision(page, 1);
  await expect(page.getByTestId("wallet-revision")).toHaveText("Revision 1");
  await expect(page.getByTestId("embed-revision")).toContainText("Revision 1");
  await expect(page.getByTestId("wallet-status")).toHaveText("unavailable");
  await expect(page.getByTestId("embed-status")).toHaveText("unavailable");

  await cycle(request, policyId, [observation(`${policyId}-primary`, PRIMARY)]);
  await waitForRevision(page, 2);
  await expect(page.getByTestId("wallet-revision")).toHaveText("Revision 2");
  await expect(page.getByTestId("embed-revision")).toContainText("Revision 2");
  await expect(page.getByTestId("wallet-status")).toHaveText("live");
  await expect(page.getByTestId("embed-status")).toHaveText("live");

  const iframe = page.frameLocator('[data-testid="embed-iframe"]');
  await expect(iframe.getByTestId("embed-revision-number")).toHaveText("#2");
  await expect(iframe.getByTestId("embed-feed-status")).toHaveText("live");

  await cycle(request, policyId, [
    observation(`${policyId}-fallback-1`, FALLBACK),
  ]);
  await cycle(request, policyId, [
    observation(`${policyId}-fallback-2`, FALLBACK),
  ]);
  await waitForRevision(page, 4);
  await expect(page.getByTestId("wallet-revision")).toHaveText("Revision 4");
  await expect(page.getByTestId("embed-revision")).toContainText("Revision 4");
  await expect(
    page.getByTestId("wallet-card").locator(`code[title="${FALLBACK}"]`),
  ).toBeVisible();

  await cycle(request, policyId, [
    observation(`${policyId}-stale-1`, FALLBACK, { fetchedAt: staleAt }),
  ]);
  await cycle(request, policyId, [
    observation(`${policyId}-stale-2`, FALLBACK, { fetchedAt: staleAt }),
  ]);
  await waitForRevision(page, 6);
  await expect(page.getByTestId("wallet-status")).toHaveText("unavailable");
  await expect(page.getByTestId("embed-status")).toHaveText("unavailable");
  await expect(page.getByTestId("wallet-card")).toContainText("Unavailable");
  await expect(iframe.getByTestId("embed-feed-status")).toHaveText(
    "unavailable",
  );

  await cycle(request, policyId, [
    observation(`${policyId}-restore`, FALLBACK),
  ]);
  await waitForRevision(page, 7);
  await expect(page.getByTestId("wallet-revision")).toHaveText("Revision 7");
  await expect(page.getByTestId("embed-revision")).toContainText("Revision 7");
  await expect(iframe.getByTestId("embed-revision-number")).toHaveText("#7");
  await expect(iframe.getByTestId("embed-feed-status")).toHaveText("live");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("policy-detail")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  const errorPage = await page.context().newPage();
  await errorPage.route("**/policies", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "forced policy failure" }),
    }),
  );
  await errorPage.goto("/");
  await expect(
    errorPage.getByText(/forced policy failure/).first(),
  ).toBeVisible();
  await errorPage.close();
});
