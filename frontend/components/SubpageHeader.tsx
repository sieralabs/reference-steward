"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandTile } from "./LandingSections";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export function SubpageHeader({
  badge,
  actions,
}: {
  badge: string;
  actions?: React.ReactNode;
}) {
  const pathname = usePathname() || "/";

  const navLinks = [
    { href: "/", label: "Console", active: pathname === "/" },
    { href: "/docs", label: "Docs", active: pathname === "/docs" },
    { href: "/sdk-mcp", label: "SDK + MCP", active: pathname === "/sdk-mcp" },
    { href: "/pitch", label: "Pitch Deck", active: pathname === "/pitch" },
    { href: "/api/docs", label: "Swagger UI", active: false, external: true },
    {
      href: "/dashboard",
      label: "API Keys",
      active: pathname === "/dashboard",
    },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#141414]/95 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-10">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-white"
        >
          <BrandTile size={28} />
          <span>Reference Steward</span>
          <Badge variant="lavender">{badge}</Badge>
        </Link>

        <nav
          aria-label="Subpage navigation"
          className="hidden md:flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-1"
        >
          {navLinks.map((item) =>
            item.external ? (
              <a
                key={item.href}
                href={item.href}
                className="rounded-full px-3 py-1.5 text-[13px] font-medium text-[#dcdcdc] transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap"
              >
                {item.label}
              </a>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap",
                  item.active
                    ? "bg-[#d6adf2]/18 text-[#e8ccf8]"
                    : "text-[#dcdcdc] hover:bg-white/[0.08] hover:text-white",
                )}
              >
                {item.label}
              </Link>
            ),
          )}
        </nav>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="hidden sm:inline-flex"
            asChild
          >
            <Link href="/">← Operator Console</Link>
          </Button>
          {actions}
        </div>
      </div>
    </header>
  );
}
