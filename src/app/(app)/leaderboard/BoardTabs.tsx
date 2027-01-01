"use client";

// The desktop leaderboard's two tabs: Diamonds, and Pre-Launch with the small X that says
// where its points come from (founder, 2026-12-30). `?board=pre-launch` opens on the second.
// The pills are the communities hub's (CommunitiesView).

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { XLogo } from "@/components/marketing/XLogo";
import { PRE_LAUNCH_BOARD } from "@/lib/marketing/boardRows";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "diamonds", label: "Diamonds" },
  { key: PRE_LAUNCH_BOARD, label: "Pre-Launch" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export function BoardTabs({ diamonds, preLaunch }: { diamonds: ReactNode; preLaunch: ReactNode }) {
  const asked: Tab = useSearchParams().get("board") === PRE_LAUNCH_BOARD ? PRE_LAUNCH_BOARD : "diamonds";
  const [tab, setTab] = useState(asked);
  // The address can change under it: the sidebar's own link to this page, back and forward.
  const [was, setWas] = useState(asked);
  if (asked !== was) {
    setWas(asked);
    setTab(asked);
  }
  const open = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === PRE_LAUNCH_BOARD) url.searchParams.set("board", next);
    else url.searchParams.delete("board");
    window.history.replaceState(null, "", url);
  };
  return (
    <>
      <div className="mx-auto mb-4 w-full max-w-2xl">
        <div role="tablist" aria-label="Leaderboards" className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`board-tab-${key}`}
              aria-selected={tab === key}
              aria-controls="board-panel"
              onClick={() => open(key)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tab === key ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {label}
              {key === PRE_LAUNCH_BOARD ? <XLogo size={12} /> : null}
            </button>
          ))}
        </div>
      </div>
      <div id="board-panel" role="tabpanel" aria-labelledby={`board-tab-${tab}`}>
        {tab === PRE_LAUNCH_BOARD ? preLaunch : diamonds}
      </div>
    </>
  );
}
