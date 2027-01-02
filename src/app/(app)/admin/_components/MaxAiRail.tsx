"use client";

// MaxAiRail — registers the Max AI Co-Pilot panel into the
// AppShell's right-rail slot at xl+. Below xl the rail isn't
// rendered by the shell, so we fall back to an inline card at
// the bottom of the page (rendered by this same component).
//
// Mirrors the override pattern used by DexPageLayout and
// PredictionMarketsPageLayout: setRightRail on mount + cleanup
// on unmount. The rail wrapper applies the standard 360px width
// + sticky h-screen + p-4 the other consumers use, so the rail's
// chrome lines up with the rest of the app.
//
// The /admin path is already in AppShell's override-route
// allowlist (so the default RightSidebar doesn't flash before
// the override registers), so this component just slots in
// cleanly without any shell changes.

import { useEffect } from "react";
import { Bot } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { MaxCoPilotPanel } from "./MaxCoPilotPanel";

interface MaxAiRailProps {
  loreEntryCount: number;
  lorePinnedCount: number;
  lastLoreEditAgo: string;
}

export function MaxAiRail({
  loreEntryCount,
  lorePinnedCount,
  lastLoreEditAgo,
}: MaxAiRailProps) {
  const { setRightRail } = useRightRailOverride();

  useEffect(() => {
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2">
        {/* Inner card — more generous padding (p-5) than the
            previous rail (p-4) so the panel feels less cramped
            against the rail edges. Brand green inner-ring +
            outer glow stays — Max is the canvas's hero. */}
        <div
          className="flex flex-col w-full rounded-2xl border border-green-500/25 bg-ink-900/30 p-5"
          style={{
            boxShadow:
              "0 0 32px -16px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.03)",
          }}
        >
          {/* Rail header — title block only; the "Lore ↗" link
              that used to live here was removed per the founder's
              spec ("don't force a page change to see basic lore
              stats"). Lore stats are now inline inside the panel
              below. A small green pulse beside the title carries
              the "Max is on" signal. */}
          <div className="flex items-center gap-2.5 mb-4 shrink-0">
            <span
              className="h-10 w-10 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/55 text-green-300 shrink-0"
              aria-hidden
              style={{
                boxShadow: "0 0 14px -2px rgba(74,222,128,0.45)",
              }}
            >
              <Bot size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-extrabold text-white tracking-tight leading-tight">
                Maxx AI
              </h2>
              <p className="text-[11px] text-ink-400 leading-tight mt-0.5">
                Co-Pilot · founder scope
              </p>
            </div>
            {/* Online pulse */}
            <span className="relative inline-flex h-2 w-2 shrink-0" aria-hidden>
              <span className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-green-400" />
            </span>
          </div>

          {/* Panel body — uses the "rail" variant which stacks
              chat (filling height) + controls (compact footer)
              vertically. */}
          <div className="flex-1 min-h-0">
            <MaxCoPilotPanel
              loreEntryCount={loreEntryCount}
              lorePinnedCount={lorePinnedCount}
              lastLoreEditAgo={lastLoreEditAgo}
              variant="rail"
            />
          </div>
        </div>
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, loreEntryCount, lorePinnedCount, lastLoreEditAgo]);

  // Below xl the rail doesn't render. Show an inline card at
  // the bottom of the left column so smaller screens still get
  // Max access without forcing a route change.
  return (
    <section
      className="xl:hidden rounded-2xl border border-green-500/25 bg-ink-900/30 p-5"
      style={{
        boxShadow:
          "0 0 32px -16px rgba(74, 222, 128, 0.25), inset 0 0 0 1px rgba(74, 222, 128, 0.03)",
      }}
    >
      <div className="flex items-center gap-2.5 mb-4">
        <span
          className="h-10 w-10 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/55 text-green-300 shrink-0"
          aria-hidden
          style={{ boxShadow: "0 0 14px -2px rgba(74,222,128,0.45)" }}
        >
          <Bot size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-extrabold text-white tracking-tight">
            Maxx AI · Co-Pilot
          </h2>
          <p className="text-[11.5px] text-ink-400 leading-snug mt-0.5">
            Ask Maxx about platform performance.
          </p>
        </div>
        <span
          className="relative inline-flex h-2 w-2 shrink-0"
          aria-hidden
        >
          <span className="absolute inset-0 rounded-full bg-green-400 animate-ping opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-green-400" />
        </span>
      </div>
      <MaxCoPilotPanel
        loreEntryCount={loreEntryCount}
        lorePinnedCount={lorePinnedCount}
        lastLoreEditAgo={lastLoreEditAgo}
        variant="default"
      />
    </section>
  );
}
