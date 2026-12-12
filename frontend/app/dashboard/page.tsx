import type { Metadata } from "next";
import { DashboardClient } from "../../components/DashboardClient";

export const metadata: Metadata = {
  title: "Developer Console",
  description:
    "Passwordless Solana Ed25519 authentication, self-serve API keys, and Mainnet USDC metered billing for Reference Steward.",
};

export default function DashboardPage() {
  return <DashboardClient />;
}
