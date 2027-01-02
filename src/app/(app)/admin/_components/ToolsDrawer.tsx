"use client";

// Founder Tools — the single drawer that holds every low-traffic
// admin manager the dashboard used to render inline. Moving these
// into one collapsible drawer keeps the main dashboard surface
// compact and high-signal; the tools are still always one click
// away via the header's "Tools" button.
//
// Shell pattern matches the CreateMarketDrawer (portal sheet,
// rounded-t-[18px], gradient hairline header, backdrop blur, ESC
// + backdrop dismiss, body scroll lock). Bigger max-w (640) than
// the form drawer because each tool is itself a small UI block,
// not a single form field.
//
// Lazy mount: each manager is only rendered when the drawer is
// open, so their own client-side data fetches don't fire on the
// dashboard's first paint. This keeps the dashboard load fast
// even though the drawer contains heavy components.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Building2,
  ChevronDown,
  Pickaxe,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  TicketPercent,
  Triangle,
  X,
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

import { HandleBlacklistManager } from "../HandleBlacklistManager";
import { OrgWhitelistManager } from "../OrgWhitelistManager";
import { PlatformDeltaManager } from "../PlatformDeltaManager";
import { OrgDiscountCodeManager } from "../OrgDiscountCodeManager";
import { MerchManager } from "../MerchManager";
import { UserManager } from "../UserManager";
import { GrindAddressesPanel } from "../GrindAddressesPanel";
import { BetaWhitelistManager } from "../BetaWhitelistManager";

export interface ToolsDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Grind Addresses: the GrindedMint pool. Shown only to the
   *  blockchainrebels@gmail.com account (canViewGrindAddresses, decided on the
   *  server); /api/admin/grind-pool returns 403 to everyone else regardless. */
  showGrindAddresses?: boolean;
}

interface ToolSection {
  id: string;
  label: string;
  icon: React.ReactNode;
  // Render lazily so the manager's own fetch effects only fire
  // when the user has actually opened the drawer + the section.
  render: () => React.ReactNode;
}

const SECTIONS: ToolSection[] = [
  {
    id: "users",
    label: "Users",
    icon: <Search size={13} />,
    render: () => <UserManager />,
  },
  {
    id: "blacklist",
    label: "Handle Blacklist",
    icon: <Tag size={13} />,
    render: () => <HandleBlacklistManager />,
  },
  {
    id: "whitelist",
    label: "Org Badge Whitelist",
    icon: <Building2 size={13} />,
    render: () => <OrgWhitelistManager />,
  },
  {
    id: "platform-delta",
    label: "Platform Δ Badges",
    icon: <Triangle size={13} />,
    render: () => <PlatformDeltaManager />,
  },
  {
    id: "codes",
    label: "Discount Codes",
    icon: <TicketPercent size={13} />,
    render: () => <OrgDiscountCodeManager />,
  },
  {
    id: "merch",
    label: "Merch Catalog",
    icon: <Sparkles size={13} />,
    render: () => <MerchManager />,
  },
  {
    id: "beta-whitelist",
    label: "Beta Whitelist",
    icon: <ShieldCheck size={13} />,
    render: () => <BetaWhitelistManager />,
  },
];

const GRIND_ADDRESSES_SECTION: ToolSection = {
  id: "grind-addresses",
  label: "Grind Addresses",
  icon: <Pickaxe size={13} />,
  render: () => <GrindAddressesPanel />,
};

export function ToolsDrawer({ open, onClose, showGrindAddresses = false }: ToolsDrawerProps) {
  const sections = showGrindAddresses ? [GRIND_ADDRESSES_SECTION, ...SECTIONS] : SECTIONS;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Reset accordion state on every fresh open so the drawer always
  // greets the user with everything collapsed — calm, scannable.
  useEffect(() => {
    if (open) setExpanded(new Set());
  }, [open]);

  // ESC + body scroll lock — same hygiene the create-market drawer
  // uses; matches the rest of the app's portal sheets.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!mounted) return null;

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return createPortal(
    <>
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/60 backdrop-blur-md transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={onClose}
        aria-hidden
      />

      {/* Drawer panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Founder tools"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-[18px] bg-ink-800",
          "flex flex-col max-h-[90dvh] mx-auto max-w-[640px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow: [
            "0 -24px 64px -12px rgba(0, 0, 0, 0.75)",
            "0 -1px 0 0 rgba(255, 255, 255, 0.08) inset",
            "0 0 32px -8px rgba(74, 222, 128, 0.18)",
          ].join(", "),
        }}
      >
        <div className="flex items-center justify-center pt-2.5 pb-1.5 shrink-0">
          <div className="h-[5px] w-12 rounded-full bg-ink-600/80" />
        </div>

        {/* Header — gradient hairline, same as CreateMarketDrawer */}
        <div className="shrink-0 relative px-5 pt-1 pb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 pt-0.5">
              <h2 className="text-[22px] font-extrabold text-white leading-[1.15] tracking-tight">
                Founder tools
              </h2>
              <p className="text-[13px] text-ink-300 leading-snug mt-1.5">
                Lower-traffic admin surfaces. Tap a section to expand.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white bg-ink-900/60 hover:bg-ink-800 border border-ink-700/60 hover:border-ink-600 transition shrink-0"
            >
              <X size={15} />
            </button>
          </div>
          <div
            aria-hidden
            className="absolute left-5 right-5 bottom-0 h-px"
            style={{
              background:
                "linear-gradient(90deg, transparent, rgba(255,255,255,0.08) 20%, rgba(255,255,255,0.08) 80%, transparent)",
            }}
          />
        </div>

        {/* Sections — single scroll column of collapsibles */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2">
          {sections.map((s) => {
            const isOpen = expanded.has(s.id);
            return (
              <div
                key={s.id}
                className="rounded-2xl border border-ink-700/80 bg-ink-900/40 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggle(s.id)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center gap-2.5 px-4 py-3 text-left hover:bg-ink-900/70 transition group"
                >
                  <span className="text-ink-300 group-hover:text-green-300 transition">
                    {s.icon}
                  </span>
                  <span className="flex-1 text-[13px] font-bold text-white">
                    {s.label}
                  </span>
                  <ChevronDown
                    size={14}
                    className={cn(
                      "text-ink-500 group-hover:text-white transition-transform",
                      isOpen && "rotate-180"
                    )}
                  />
                </button>
                {/* `open &&`: a closed drawer stays mounted (translated
                    off-screen), so without it an expanded section kept
                    running its effects — Grind Addresses would keep polling
                    the database with nobody looking. */}
                {open && isOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-ink-800/60">
                    {s.render()}
                  </div>
                )}
              </div>
            );
          })}

          {/* Max Lore — link out rather than an inline tool because
              the lore editor is its own canvas. */}
          <Link
            href="/admin/max-lore"
            className="block rounded-2xl border border-green-500/25 bg-green-500/5 hover:bg-green-500/10 hover:border-green-500/40 px-4 py-3 transition group"
            style={{
              boxShadow:
                "0 0 24px -10px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.04)",
            }}
          >
            <div className="flex items-center gap-2.5">
              <Sparkles size={13} className="text-green-300" />
              <span className="flex-1 text-[13px] font-bold text-white">
                Maxx · Core Lore
              </span>
              <span className="text-[11px] font-bold text-green-300 group-hover:text-green-200 transition">
                Open editor ↗
              </span>
            </div>
          </Link>
        </div>
      </div>
    </>,
    document.body
  );
}
