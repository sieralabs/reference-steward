import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Reference Steward — Operator Console",
    template: "%s · Reference Steward",
  },
  description:
    "Operator console for exact-mint Solana market-data policies, monotonic feed revisions, evidence receipts, and downstream wallet and embed surfaces.",
  applicationName: "Reference Steward",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f7faf8",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
