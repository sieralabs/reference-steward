import type { Metadata } from "next";
import { MobileBottomNav } from "../../components/MobileBottomNav";
import { PitchDeckClient } from "../../components/pitch/PitchDeckClient";
import { SubpageFooter } from "../../components/SubpageFooter";
import { SubpageHeader } from "../../components/SubpageHeader";

export const metadata: Metadata = {
  title: "Pitch Deck",
  description:
    "10-slide interactive pitch deck for Reference Steward: exact-mint Solana feeds, CoinGecko Pro corroboration, hysteresis failover, Solana Devnet Memo receipts, SDK/MCP, OpenAPI, and Mainnet USDC tiers.",
};

export default function PitchPage() {
  return (
    <div className="pitch-page-shell min-h-screen bg-[#1a1a1a] text-white">
      <SubpageHeader badge="Pitch Deck" />
      <main>
        <PitchDeckClient />
      </main>
      <SubpageFooter />
      <MobileBottomNav />
    </div>
  );
}
