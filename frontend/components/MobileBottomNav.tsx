"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  CreditCard,
  KeyRound,
  Terminal,
} from "lucide-react";
import { cn } from "../lib/utils";

type HomeSectionKey = "console" | "pricing";

export function MobileBottomNav() {
  const pathname = usePathname() || "/";
  const isHome = pathname === "/";
  const [homeSection, setHomeSection] = useState<HomeSectionKey>("console");

  useEffect(() => {
    if (typeof window === "undefined" || window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  useEffect(() => {
    if (!isHome) return;

    const syncFromScroll = () => {
      if (window.scrollY < 160) {
        setHomeSection("console");
        return;
      }
      const pricingEl = document.getElementById("pricing");
      if (pricingEl) {
        const top = pricingEl.getBoundingClientRect().top + window.scrollY;
        const probeY = window.scrollY + Math.round(window.innerHeight * 0.4);
        if (probeY >= top) {
          setHomeSection("pricing");
          return;
        }
      }
      setHomeSection("console");
    };

    const rafId = window.requestAnimationFrame(syncFromScroll);
    window.addEventListener("scroll", syncFromScroll, { passive: true });
    window.addEventListener("hashchange", syncFromScroll);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", syncFromScroll);
      window.removeEventListener("hashchange", syncFromScroll);
    };
  }, [isHome]);

  const scrollToHomeSection = (id: string, key: HomeSectionKey) => {
    setHomeSection(key);
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const consoleActive = isHome && homeSection === "console";
  const pricingActive = isHome && homeSection === "pricing";
  const docsActive = pathname === "/docs";
  const sdkActive = pathname === "/sdk-mcp";
  const keysActive = pathname === "/dashboard";

  const itemBase =
    "flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium leading-none tracking-tight transition-colors whitespace-nowrap";

  return (
    <nav
      aria-label="Mobile bottom navigation"
      data-testid="mobile-bottom-nav"
      className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 gap-1 border-t border-white/[0.1] bg-[#141414]/95 px-2 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] shadow-[0_-12px_32px_rgba(0,0,0,0.55)] backdrop-blur-xl md:hidden"
    >
      <a
        href={isHome ? "#console" : "/#console"}
        onClick={
          isHome
            ? (e) => {
                e.preventDefault();
                scrollToHomeSection("console", "console");
              }
            : undefined
        }
        aria-current={consoleActive ? "location" : undefined}
        className={cn(
          itemBase,
          consoleActive
            ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
            : "text-[#979797] hover:text-white",
        )}
      >
        <Activity className="h-[18px] w-[18px]" aria-hidden="true" />
        <span>Console</span>
      </a>

      <Link
        href="/docs"
        aria-current={docsActive ? "page" : undefined}
        className={cn(
          itemBase,
          docsActive
            ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
            : "text-[#979797] hover:text-white",
        )}
      >
        <BookOpen className="h-[18px] w-[18px]" aria-hidden="true" />
        <span>Docs</span>
      </Link>

      <Link
        href="/sdk-mcp"
        aria-current={sdkActive ? "page" : undefined}
        className={cn(
          itemBase,
          sdkActive
            ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
            : "text-[#979797] hover:text-white",
        )}
      >
        <Terminal className="h-[18px] w-[18px]" aria-hidden="true" />
        <span>SDK/MCP</span>
      </Link>

      <a
        href={isHome ? "#pricing" : "/#pricing"}
        onClick={
          isHome
            ? (e) => {
                e.preventDefault();
                scrollToHomeSection("pricing", "pricing");
              }
            : undefined
        }
        aria-current={pricingActive ? "location" : undefined}
        className={cn(
          itemBase,
          pricingActive
            ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
            : "text-[#979797] hover:text-white",
        )}
      >
        <CreditCard className="h-[18px] w-[18px]" aria-hidden="true" />
        <span>Pricing</span>
      </a>

      <Link
        href="/dashboard"
        aria-current={keysActive ? "page" : undefined}
        className={cn(
          itemBase,
          keysActive
            ? "bg-[#d6adf2]/15 text-[#e8ccf8]"
            : "text-[#979797] hover:text-white",
        )}
      >
        <KeyRound className="h-[18px] w-[18px]" aria-hidden="true" />
        <span>API Keys</span>
      </Link>
    </nav>
  );
}
