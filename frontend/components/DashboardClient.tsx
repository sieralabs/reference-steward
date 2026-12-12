"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { short } from "../lib/format";
import {
  connectSolanaWallet,
  discoverSolanaWallets,
  sendMainnetUsdcUpgrade,
  signSiwsMessage,
  subscribeSolanaWallets,
  type StandardWalletLike,
  type WalletSelection,
} from "../lib/solana-wallet";
import { BrandTile, SponsorBadgesStrip } from "./LandingSections";
import { State } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/input";

interface PlanInfo {
  id: "sandbox" | "trial" | "pro" | "institutional";
  name: string;
  priceUsdc: number;
  rpmLimit: number;
  monthlyQuota: number;
  tagline: string;
}

interface DashboardState {
  account: {
    wallet: string;
    tier: "sandbox" | "trial" | "pro" | "institutional";
    plan: PlanInfo;
    tierExpiresAt: string | null;
    trialUsed: boolean;
    monthlyRequestsUsed: number;
  };
  keys: Array<{
    id: string;
    keyPrefix: string;
    label: string;
    requestsThisMonth: number;
    lastEndpoint: string | null;
    createdAt: string;
    revokedAt: string | null;
  }>;
  orders: Array<{
    orderId: string;
    tier: "pro" | "institutional";
    amountUsdc: number;
    status: string;
    txSignature: string | null;
    createdAt: string;
  }>;
  treasuryWallet: string;
  usdcMint: string;
  usdcVerificationConfigured: boolean;
}

const SESSION_STORAGE_KEY = "reference_steward_session_v1";

export function DashboardClient() {
  const [wallets, setWallets] = useState<StandardWalletLike[]>([]);
  const [selection, setSelection] = useState<WalletSelection | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<PlanInfo["id"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyLabel, setKeyLabel] = useState("trading-agent");
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [testEndpoint, setTestEndpoint] = useState("/feed/wsol-usdc");
  const [testApiKey, setTestApiKey] = useState("");
  const [testOutput, setTestOutput] = useState<{
    status: number;
    headers: Record<string, string>;
    body: unknown;
  } | null>(null);

  const loadPlans = useCallback(async () => {
    try {
      const res = await fetch("/api/billing/plans", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { plans?: PlanInfo[] };
      if (Array.isArray(data.plans)) setPlans(data.plans);
    } catch {
      // Static pricing view stays intact when backend billing endpoint is offline.
    }
  }, []);

  const loadDashboard = useCallback(async (token: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/me", {
        headers: { authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem(SESSION_STORAGE_KEY);
          setSessionToken(null);
          setDashboard(null);
        }
        const body = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message || `HTTP ${res.status}`);
      }
      setDashboard((await res.json()) as DashboardState);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Failed to load console",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("plan");
    if (
      param === "sandbox" ||
      param === "trial" ||
      param === "pro" ||
      param === "institutional"
    ) {
      setSelectedPlan(param);
    }
    setWallets(discoverSolanaWallets());
    const unsubscribeWallets = subscribeSolanaWallets((next) =>
      setWallets(next),
    );
    void loadPlans();
    const saved = localStorage.getItem(SESSION_STORAGE_KEY);
    if (saved) {
      setSessionToken(saved);
      void loadDashboard(saved);
    }
    return unsubscribeWallets;
  }, [loadPlans, loadDashboard]);

  const signInWithWallet = async (wallet: StandardWalletLike) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const sel = await connectSolanaWallet(wallet);
      setSelection(sel);

      const chRes = await fetch("/api/dashboard/challenge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: sel.account.address }),
      });
      if (!chRes.ok) {
        const body = (await chRes.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message || "Failed to create SIWS challenge");
      }
      const challenge = (await chRes.json()) as {
        nonce: string;
        message: string;
      };
      const signature = await signSiwsMessage(sel, challenge.message);

      const verifyRes = await fetch("/api/dashboard/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet: sel.account.address,
          nonce: challenge.nonce,
          signature,
        }),
      });
      if (!verifyRes.ok) {
        const body = (await verifyRes.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message || "SIWS verification rejected");
      }
      const verified = (await verifyRes.json()) as { sessionToken: string };
      localStorage.setItem(SESSION_STORAGE_KEY, verified.sessionToken);
      setSessionToken(verified.sessionToken);
      setNotice("Signed in via Ed25519 Solana message verification.");
      await loadDashboard(verified.sessionToken);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Wallet sign-in failed",
      );
    } finally {
      setLoading(false);
    }
  };

  const signOut = () => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setSessionToken(null);
    setDashboard(null);
    setNewRawKey(null);
  };

  const issueKey = async () => {
    if (!sessionToken) return;
    setLoading(true);
    setError(null);
    setNewRawKey(null);
    try {
      const res = await fetch("/api/dashboard/keys", {
        method: "POST",
        headers: {
          authorization: `Bearer ${sessionToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ label: keyLabel }),
      });
      const body = (await res.json()) as { apiKey?: string; message?: string };
      if (!res.ok || !body.apiKey) {
        throw new Error(body.message || "Failed to generate API key");
      }
      setNewRawKey(body.apiKey);
      setTestApiKey(body.apiKey);
      setNotice(
        "API key generated. Save it now — the raw secret is shown once.",
      );
      await loadDashboard(sessionToken);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Key generation failed",
      );
    } finally {
      setLoading(false);
    }
  };

  const revokeKey = async (id: string) => {
    if (!sessionToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/keys/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      if (!res.ok) throw new Error("Failed to revoke API key");
      setNotice("API key revoked.");
      await loadDashboard(sessionToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Revoke failed");
    } finally {
      setLoading(false);
    }
  };

  const activateTrial = async () => {
    if (!sessionToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/trial", {
        method: "POST",
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(body.message || "Trial activation failed");
      setNotice("14-day Pro Trial activated (300 req/min · 50k calls).");
      await loadDashboard(sessionToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Trial failed");
    } finally {
      setLoading(false);
    }
  };

  const upgradeWithUsdc = async (tier: "pro" | "institutional") => {
    if (!sessionToken || !dashboard) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      let activeSelection = selection;
      if (!activeSelection) {
        const matched = wallets[0];
        if (!matched) {
          throw new Error(
            "Connect a detected Solana wallet before sending Mainnet USDC.",
          );
        }
        activeSelection = await connectSolanaWallet(matched);
        setSelection(activeSelection);
      }

      const orderRes = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          authorization: `Bearer ${sessionToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ tier }),
      });
      const order = (await orderRes.json()) as {
        orderId: string;
        amountUsdc: number;
        treasuryWallet: string;
        usdcMint: string;
        message?: string;
      };
      if (!orderRes.ok) throw new Error(order.message || "Checkout failed");

      setNotice(
        `Approve ${order.amountUsdc} USDC transfer in ${activeSelection.wallet.name}…`,
      );
      const txSignature = await sendMainnetUsdcUpgrade({
        selection: activeSelection,
        treasuryWallet: order.treasuryWallet,
        usdcMint: order.usdcMint,
        amountUsdc: order.amountUsdc,
        orderId: order.orderId,
      });

      const confirmRes = await fetch("/api/billing/confirm", {
        method: "POST",
        headers: {
          authorization: `Bearer ${sessionToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderId: order.orderId, txSignature }),
      });
      const confirmBody = (await confirmRes.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!confirmRes.ok) {
        throw new Error(
          confirmBody.message || "Settlement confirmation failed",
        );
      }
      setNotice(
        `Upgraded to ${tier.toUpperCase()} via finalized Solana USDC tx.`,
      );
      await loadDashboard(sessionToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "USDC upgrade failed");
    } finally {
      setLoading(false);
    }
  };

  const runApiTest = async () => {
    setError(null);
    try {
      const headers: Record<string, string> = {};
      if (testApiKey.trim()) headers["x-api-key"] = testApiKey.trim();
      const res = await fetch(testEndpoint, { headers, cache: "no-store" });
      const interestingHeaders: Record<string, string> = {};
      for (const h of [
        "x-steward-tier",
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-quota-limit",
        "x-quota-remaining",
      ]) {
        const val = res.headers.get(h);
        if (val !== null) interestingHeaders[h] = val;
      }
      const body = await res.json().catch(() => null);
      setTestOutput({ status: res.status, headers: interestingHeaders, body });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "API request failed");
    }
  };

  const quotaPct = dashboard
    ? Math.min(
        100,
        Math.round(
          (dashboard.account.monthlyRequestsUsed /
            Math.max(1, dashboard.account.plan.monthlyQuota)) *
            100,
        ),
      )
    : 0;

  return (
    <div className="min-h-screen bg-[#1a1a1a] text-white">
      <header className="border-b border-white/[0.08] bg-[#141414]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-10">
          <a
            href="/"
            className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-white"
          >
            <BrandTile size={28} />
            <span>Reference Steward</span>
            <Badge variant="lavender">Developer Console</Badge>
          </a>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href="/">← Back to Operator Console</a>
            </Button>
            {sessionToken ? (
              <Button variant="ghost" size="sm" onClick={signOut}>
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] space-y-6 px-4 py-10 sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#d6adf2]">
              SIERA Labs · Ed25519 SIWS &amp; Mainnet USDC Billing
            </div>
            <h1 className="mt-1 text-3xl sm:text-4xl font-semibold tracking-tight text-white">
              API Keys &amp; Metered Access
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[#979797]">
              Authenticate passwordlessly with your Solana wallet to generate
              self-serve API keys, monitor monthly quota usage, or upgrade with
              Mainnet SPL USDC.
            </p>
          </div>
          <SponsorBadgesStrip className="justify-start" />
        </div>

        {error ? <State kind="error">{error}</State> : null}
        {notice ? (
          <div className="rounded-2xl border border-[#31cf76]/30 bg-[#31cf76]/10 px-4 py-3 text-sm text-[#9ff3c0]">
            {notice}
          </div>
        ) : null}

        {!dashboard ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-6 p-6 bg-[#212121] space-y-4">
              <div className="flex items-center gap-2.5">
                <Wallet className="h-5 w-5 text-[#d6adf2]" />
                <h2 className="text-lg font-semibold text-white">
                  Sign in with Solana Wallet
                </h2>
              </div>
              <p className="text-sm text-[#979797]">
                Supports Wallet Standard Solana wallets installed in your
                browser (such as Solflare, Phantom, Backpack, or MetaMask Snap).
                Sign a single-use Ed25519 SIWS message — zero gas fee, zero
                email, and zero passwords.
              </p>

              {wallets.length > 0 ? (
                <div className="flex flex-wrap gap-2.5">
                  {wallets.map((wallet) => (
                    <Button
                      key={wallet.name}
                      type="button"
                      variant={
                        wallet.name.toLowerCase().includes("metamask")
                          ? "outline"
                          : "default"
                      }
                      disabled={loading}
                      onClick={() => void signInWithWallet(wallet)}
                    >
                      <Wallet className="h-4 w-4" />
                      Connect {wallet.name}
                    </Button>
                  ))}
                </div>
              ) : (
                <State kind="unavailable">
                  No browser Solana wallet detected yet. Install{" "}
                  <a
                    href="https://solflare.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="underline text-white"
                  >
                    Solflare
                  </a>{" "}
                  or{" "}
                  <a
                    href="https://phantom.app/"
                    target="_blank"
                    rel="noreferrer"
                    className="underline text-white"
                  >
                    Phantom
                  </a>{" "}
                  then refresh to sign in.
                </State>
              )}
            </Card>

            <Card className="lg:col-span-6 p-6 bg-[#212121] space-y-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-[#61c985]" />
                <h2 className="text-lg font-semibold text-white">
                  Access Tiers Overview
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(plans.length
                  ? plans
                  : ([
                      {
                        id: "sandbox",
                        name: "Explorer",
                        priceUsdc: 0,
                        rpmLimit: 30,
                        monthlyQuota: 5000,
                        tagline: "Free SIWS sandbox",
                      },
                      {
                        id: "trial",
                        name: "Pro Trial (14d)",
                        priceUsdc: 0,
                        rpmLimit: 300,
                        monthlyQuota: 50000,
                        tagline: "14-day Pro throughput",
                      },
                      {
                        id: "pro",
                        name: "Pro Feed",
                        priceUsdc: 10,
                        rpmLimit: 300,
                        monthlyQuota: 100000,
                        tagline: "10 USDC / mo",
                      },
                      {
                        id: "institutional",
                        name: "Institutional SLA",
                        priceUsdc: 50,
                        rpmLimit: 1500,
                        monthlyQuota: 2000000,
                        tagline: "50 USDC / mo",
                      },
                    ] satisfies PlanInfo[])
                ).map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setSelectedPlan(plan.id)}
                    className={
                      selectedPlan === plan.id
                        ? "rounded-xl border border-[#d6adf2]/60 bg-[#d6adf2]/10 p-3.5 text-left text-xs space-y-1 transition-colors cursor-pointer"
                        : "rounded-xl border border-white/[0.08] p-3.5 text-left text-xs space-y-1 transition-colors hover:border-white/20 cursor-pointer"
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-white">{plan.name}</strong>
                      <span className="font-mono text-[#d6adf2]">
                        {plan.priceUsdc} USDC
                      </span>
                    </div>
                    <div className="text-[#979797]">
                      {plan.rpmLimit} RPM ·{" "}
                      {plan.monthlyQuota.toLocaleString("en-US")}/mo
                    </div>
                  </button>
                ))}
              </div>
            </Card>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-5 p-6 bg-[#212121] space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] uppercase tracking-[0.1em] text-[#979797]">
                    Authenticated Wallet
                  </span>
                  <div className="mt-1 font-mono text-sm text-white">
                    {short(dashboard.account.wallet, 18)}
                  </div>
                </div>
                <Badge variant="lavender" className="uppercase">
                  {dashboard.account.plan.name}
                </Badge>
              </div>

              <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#141414] p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#979797]">Monthly API Quota</span>
                  <span className="font-mono text-white tabular-nums">
                    {dashboard.account.monthlyRequestsUsed.toLocaleString(
                      "en-US",
                    )}{" "}
                    /{" "}
                    {dashboard.account.plan.monthlyQuota.toLocaleString(
                      "en-US",
                    )}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#2a2a2a]">
                  <div
                    className="h-full rounded-full bg-[#d6adf2]"
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                <div className="text-[11px] text-[#979797]">
                  Rate ceiling: {dashboard.account.plan.rpmLimit} req/min
                </div>
              </div>

              <div className="space-y-2.5">
                {!dashboard.account.trialUsed &&
                dashboard.account.tier === "sandbox" ? (
                  <Button
                    type="button"
                    variant={selectedPlan === "trial" ? "default" : "lavender"}
                    className="w-full"
                    disabled={loading}
                    onClick={() => void activateTrial()}
                  >
                    <Sparkles className="h-4 w-4" />
                    Activate Free 14-Day Pro Trial
                  </Button>
                ) : null}

                <div className="grid grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    variant={selectedPlan === "pro" ? "lavender" : "default"}
                    disabled={loading || !dashboard.usdcVerificationConfigured}
                    onClick={() => void upgradeWithUsdc("pro")}
                  >
                    Pro · 10 USDC
                  </Button>
                  <Button
                    type="button"
                    variant={
                      selectedPlan === "institutional"
                        ? "lavender"
                        : "secondary"
                    }
                    disabled={loading || !dashboard.usdcVerificationConfigured}
                    onClick={() => void upgradeWithUsdc("institutional")}
                  >
                    SLA · 50 USDC
                  </Button>
                </div>
                {!dashboard.usdcVerificationConfigured ? (
                  <p className="text-[11px] text-[#979797]">
                    Mainnet USDC on-chain settlement verification activates when{" "}
                    <code className="font-mono text-[#dcdcdc]">
                      SOLANA_RPC_URL
                    </code>{" "}
                    is configured on the server.
                  </p>
                ) : null}
              </div>
            </Card>

            <Card className="lg:col-span-7 p-6 bg-[#212121] space-y-5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#61c985]" />
                <h2 className="text-lg font-semibold text-white">
                  Self-Serve API Keys
                </h2>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <Input
                  value={keyLabel}
                  onChange={(event) => setKeyLabel(event.target.value)}
                  placeholder="Key label (e.g. solana-arb-bot)"
                  className="max-w-xs"
                />
                <Button
                  type="button"
                  disabled={loading}
                  onClick={() => void issueKey()}
                >
                  Generate API key
                </Button>
              </div>

              {newRawKey ? (
                <div className="space-y-2 rounded-2xl border border-[#31cf76]/30 bg-[#141414] p-4">
                  <div className="text-xs font-medium text-[#85df9f]">
                    New secret key (copy now — never displayed again):
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <code className="break font-mono text-xs text-white">
                      {newRawKey}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(newRawKey);
                        setCopiedKey(true);
                      }}
                    >
                      {copiedKey ? (
                        <Check className="h-3.5 w-3.5 text-[#31cf76]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-[#141414]">
                {dashboard.keys.length === 0 ? (
                  <div className="p-4 text-xs text-[#979797]">
                    No API keys generated yet. Issue a key above to send metered{" "}
                    <code className="font-mono">x-api-key</code> calls.
                  </div>
                ) : (
                  dashboard.keys.map((key) => (
                    <div
                      key={key.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div>
                        <strong className="text-white">{key.label}</strong>
                        <div className="font-mono text-[#979797]">
                          {key.keyPrefix} ·{" "}
                          {key.requestsThisMonth.toLocaleString("en-US")} calls
                        </div>
                      </div>
                      {key.revokedAt ? (
                        <Badge variant="error">Revoked</Badge>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void revokeKey(key.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[#ff8b92]" />
                          Revoke
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}

        <Card className="p-6 bg-[#212121] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">
                Interactive Metered API Playground
              </h2>
              <p className="text-xs text-[#979797]">
                Inspect live feed, policy, and lineage JSON responses. Send an{" "}
                <code className="font-mono text-[#dcdcdc]">x-api-key</code>{" "}
                header to view metered{" "}
                <code className="font-mono text-[#dcdcdc]">X-RateLimit-*</code>{" "}
                response headers.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {["/policies", "/feed/wsol-usdc", "/lineage/wsol-usdc"].map(
                (ep) => (
                  <Button
                    key={ep}
                    type="button"
                    size="sm"
                    variant={testEndpoint === ep ? "lavender" : "outline"}
                    onClick={() => setTestEndpoint(ep)}
                  >
                    {ep}
                  </Button>
                ),
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <Input
              value={testEndpoint}
              onChange={(event) => setTestEndpoint(event.target.value)}
              placeholder="/feed/wsol-usdc"
              className="font-mono text-xs"
            />
            <Input
              value={testApiKey}
              onChange={(event) => setTestApiKey(event.target.value)}
              placeholder="Optional x-api-key (stwd_live_...)"
              className="font-mono text-xs"
            />
            <Button type="button" onClick={() => void runApiTest()}>
              <Play className="h-3.5 w-3.5" /> Test endpoint
            </Button>
          </div>

          {testOutput ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={testOutput.status < 300 ? "live" : "error"}>
                  HTTP {testOutput.status}
                </Badge>
                {Object.keys(testOutput.headers).length > 0 ? (
                  Object.entries(testOutput.headers).map(([k, v]) => (
                    <Badge key={k} variant="default" className="font-mono">
                      {k}: {v}
                    </Badge>
                  ))
                ) : (
                  <Badge variant="default" className="font-mono text-[#979797]">
                    Public read (supply x-api-key for X-RateLimit-* headers)
                  </Badge>
                )}
              </div>
              <pre className="max-h-72 overflow-auto font-mono text-[11px] text-[#dcdcdc]">
                {JSON.stringify(testOutput.body, null, 2)}
              </pre>
            </div>
          ) : null}
        </Card>
      </main>
    </div>
  );
}
