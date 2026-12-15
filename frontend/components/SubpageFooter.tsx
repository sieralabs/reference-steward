"use client";

import Link from "next/link";
import { BrandTile, SponsorBadgesStrip } from "./LandingSections";

export function SubpageFooter() {
  return (
    <footer className="site-subpage-footer border-t border-white/[0.08] bg-[#141414] pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] text-xs text-[#979797] md:pb-8">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 text-sm font-semibold text-white"
          >
            <BrandTile size={24} />
            <span>Reference Steward</span>
          </Link>

          <SponsorBadgesStrip className="justify-start sm:justify-end" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
          <span>
            © 2026 SIERA Labs · Solana Mainnet USDC Billing · Devnet Memo Proofs
          </span>
          <nav
            aria-label="Footer quick links"
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
          >
            <Link href="/" className="hover:text-white">
              Console
            </Link>
            <Link href="/docs" className="hover:text-white">
              Docs
            </Link>
            <Link href="/sdk-mcp" className="hover:text-white">
              SDK + MCP
            </Link>
            <Link href="/pitch" className="hover:text-white">
              Pitch Deck
            </Link>
            <a href="/api/docs" className="hover:text-white">
              Swagger UI
            </a>
            <Link href="/dashboard" className="hover:text-white">
              API Keys
            </Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
