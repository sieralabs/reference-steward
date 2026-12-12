import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Reference Steward — Verified Solana Market-Data Feeds",
    template: "%s · Reference Steward",
  },
  description:
    "Autonomous exact-mint market-data steward for Solana — CoinGecko telemetry, N-pool corroboration, deterministic failover, and verifiable Memo audit receipts.",
  applicationName: "Reference Steward",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#141414",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#1a1a1a] text-white antialiased selection:bg-[#d6adf2] selection:text-[#141414]">
        {children}
      </body>
    </html>
  );
}
