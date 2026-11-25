"use client";

// LeaderboardsDockPanel — the DEX Creators tab's leaderboards, in the Docking
// Station (founder 2026-11-24, the Creators layout pass: "Move both
// leaderboards into the docking station on the right so they fill it
// completely. X engagement leaderboard and Top Communities leaderboard are
// two separate views inside the docking station — toggle between them,
// don't stack them.").
//
// CommunitiesView hands this panel to the dock as the tab's page panel
// (setDockOverride) whenever the dock column exists, and the main area
// carries no leaderboard of its own, so the boards appear only while the
// dock is open.
//
// NOTHING HERE IS EVER UNMOUNTED BY THE DOCK'S OWN TRAFFIC, which is what
// keeps every switch clean:
//   • ONE VIEW AT A TIME, EVERY VIEW KEPT MOUNTED. The toggle hides the other
//     view with display:none, so switching back is instant: nothing
//     refetches, no loading rows flash, and the hidden view keeps its
//     scroll, campaign, search and board.
//   • A TAKEOVER COVERS THE PANEL INSTEAD OF REPLACING IT. A card's trading
//     ticket and the + Create flow still take the whole dock, but they render
//     here (`takeover`) over the hidden boards rather than in the dock's one
//     override slot in their place, so closing them shows the boards exactly
//     as they were left. The takeover gets the same full-height box the slot
//     gives (its height comes from the dock shell, useDockFrameHeight).
//   • MOUNTED WHILE THE DOCK IS RETRACTED. The column only tweens to zero
//     width, so the boards load once and are already painted when the dock
//     opens. `inert` keeps the hidden controls out of Tab order and the
//     accessibility tree meanwhile.
// Each view learns whether it is on screen through DockViewVisibleContext,
// so a board can refresh when it comes back into sight.
//
// The strip is the dock's own (DockStation's): the icon tile and the view
// name on the left, the control on the right of the same eye line (founder
// 2026-10-09: the dock's selectors sit in the strip's top right). The views
// fill the rest of the shell and each owns its scroll.

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Trophy } from "lucide-react";
import { useDockUx } from "@/components/dock/DockUxContext";
import { DockViewVisibleContext } from "@/components/dock/DockViewVisibleContext";
import { cn } from "@/lib/utils";

export interface DockBoardView<Id extends string> {
  id: Id;
  /** The toggle's label for this view. */
  label: string;
  /** The view itself: a panel that fills the height it is given
   *  (h-full + its own scroll). */
  content: ReactNode;
}

export function LeaderboardsDockPanel<Id extends string>({
  views,
  takeover = null,
}: {
  /** The toggle's views, in order; the first is shown first. Keep the ids
   *  stable: a view's content may change (the hub swaps Top Communities for
   *  Top Pre-launches by section) while the selection stays put. */
  views: readonly DockBoardView<Id>[];
  /** A full-dock flow that covers the boards while it is open (a card's
   *  ticket, + Create). The boards stay mounted beneath it. */
  takeover?: ReactNode;
}) {
  const baseId = useId();
  const [active, setActive] = useState<Id | null>(views[0]?.id ?? null);
  const selected = views.some((v) => v.id === active) ? active : views[0]?.id ?? null;
  // Retracted, the column is only tweened to zero width and faded; `inert`
  // stops its search box, selects and buttons taking Tab presses and
  // screen-reader focus while nobody can see them.
  const { dockExtended } = useDockUx();
  const covered = takeover != null;
  const tabId = (id: Id) => `${baseId}-tab-${id}`;
  const panelId = (id: Id) => `${baseId}-panel-${id}`;

  // The tablist keyboard model: arrows move AND select (both views are
  // already loaded, so selection on focus costs nothing).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key) || views.length === 0) return;
    e.preventDefault();
    const n = views.length;
    const i = Math.max(0, views.findIndex((v) => v.id === selected));
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? n - 1
          : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    const id = views[next].id;
    setActive(id);
    document.getElementById(tabId(id))?.focus();
  };

  return (
    <div inert={!dockExtended} className="h-full min-h-0">
      {covered && <div className="h-full min-h-0">{takeover}</div>}

      {/* py-3: the shell drops its own vertical padding while a page panel
          is mounted (AppShell's DockColumn), so the boards restore the
          module stack's cushion themselves. */}
      <div className={cn("flex h-full min-h-0 flex-col gap-2 py-3", covered && "hidden")}>
        <div className="flex shrink-0 items-center gap-3 px-1">
          <span className="flex min-w-0 items-center gap-2 py-1">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
              <Trophy size={12} aria-hidden />
            </span>
            <h2 className="truncate text-[12px] font-extrabold uppercase tracking-wider text-white">
              Leaderboards
            </h2>
          </span>
          <div
            role="tablist"
            aria-label="Leaderboard"
            onKeyDown={onKeyDown}
            className="ml-auto inline-flex shrink-0 gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5"
          >
            {views.map((v) => {
              const on = v.id === selected;
              return (
                <button
                  key={v.id}
                  id={tabId(v.id)}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls={panelId(v.id)}
                  tabIndex={on ? 0 : -1}
                  onClick={() => setActive(v.id)}
                  className={cn(
                    "h-7 rounded-lg px-2.5 text-[10.5px] font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                    on
                      ? "bg-green-500 text-black"
                      : "text-ink-400 hover:bg-white/[0.05] hover:text-white"
                  )}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1">
          {views.map((v) => (
            <div
              key={v.id}
              id={panelId(v.id)}
              role="tabpanel"
              aria-labelledby={tabId(v.id)}
              className={cn("h-full min-h-0", v.id !== selected && "hidden")}
            >
              <DockViewVisibleContext.Provider
                value={dockExtended && !covered && v.id === selected}
              >
                {v.content}
              </DockViewVisibleContext.Provider>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
