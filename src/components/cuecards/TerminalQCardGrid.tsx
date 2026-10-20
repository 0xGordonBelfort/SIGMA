"use client";

// TerminalQCardGrid — the Sigma Terminal's Creator / Pre-Sale tab grid on
// the LOCKED cue-card grammar (replaces the old dense CreatorTokenCard
// map inside LaunchpadPageLayout). Every existing behavior is preserved:
//
//   • click ANYWHERE on a tile → the caller's openLaunch (right-rail
//     selection sync + openToken → ?tab=<tab>&token=<mint>, exactly the
//     push the old grid did) — the cards' thumb/title use the same
//     handler via onOpen, so no stray Link navigation loses the tab.
//   • selection keeps the raised surface (same classes as before);
//     hover lifts with the surface fade-in (cards run hoverLift=false
//     so they don't double-translate inside the wrapper).
//   • search filtering + empty states stay in LaunchpadPageLayout.
//
// Engagement (◆/♥) is lifted here through useCardEngagement — counts
// seed from the SAME seedHearts/seedDiamonds the live Trading modal
// uses (via the adapters), and taps ride the app-wide DiamondRewards
// bus with the standard 1h sigma:heart:<mint> cooldown.

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import {
  useDockGridFourCol,
  useDockUx,
  useWideDesktop,
} from "@/components/dock/DockUxContext";
import { CUE_GRID_DOCK_OPEN_CLASS, CUE_GRID_5COL_CLASS } from "./PageChrome";
import { CreatorTokenCueCard } from "./CreatorTokenCueCard";
import { PreSaleCueCard } from "./PreSaleCueCard";
import { useCardEngagement } from "./useCardEngagement";
import { useGridFlip } from "./useGridFlip";
import { launchToPresaleCueVM, launchToTokenCueVM } from "./adapters";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export function TerminalQCardGrid({
  launches,
  isPresale,
  selectedMint,
  onOpenLaunch,
}: {
  /** Already search-filtered list (LaunchpadPageLayout's visibleQ). */
  launches: FakeSigmaLaunch[];
  isPresale: boolean;
  /** Right-rail selection — the selected tile keeps the raised surface. */
  selectedMint: string | null;
  /** Selection sync + openToken (keeps ?tab= and primes the entry cache). */
  onOpenLaunch: (launch: FakeSigmaLaunch) => void;
}) {
  const demo = useDemoMode();
  const vms = useMemo(
    () =>
      launches.map((l) =>
        isPresale ? launchToPresaleCueVM(l, demo) : launchToTokenCueVM(l, demo)
      ),
    [launches, isPresale, demo]
  );
  const baselines = useMemo(
    () =>
      vms.map((v) => ({ id: v.mint, hearts: v.hearts, diamonds: v.diamonds })),
    [vms]
  );
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);
  // Round 19 — pump.fun-style conveyor FLIP: insertions slide into slot
  // 1 while every other card shifts one slot; drops animate the shift.
  const registerFlip = useGridFlip(vms.map((v) => v.mint));
  // Round 35 (item 4): the DOCK drives the column drop (the r29 slide-out
  // rail is gone from these tabs) — the narrower grid while the dock
  // column is present (pageDock, ≥1200px) AND extended; 5/row when
  // retracted.
  const { dockExtended, pageDock } = useDockUx();
  const wideDesktop = useWideDesktop();
  const dockNarrows = pageDock && dockExtended && wideDesktop;
  // Round 42: dock-open is now TWO tiers, 3 or 4, stepped by a media
  // query INSIDE CUE_GRID_DOCK_OPEN_CLASS — so the component still keeps
  // a single boolean and a window drag across the threshold costs no
  // re-render. This hook reads the same breakpoint purely so `data-cols`
  // below stays truthful; an attribute cannot be set from CSS.
  const dockFourCol = useDockGridFourCol();

  return (
    <>
      {/* 5-per-row cap (round 7): the Terminal's full-width column let the
          locked auto-fill grid flow ~7 across — capped column template,
          cards themselves untouched. Round 35: while the dock column is
          OPEN the grid narrows so cards keep their size. Round 42: that
          dock-open state is 3/row below 1850px and 4/row at or above it
          (see DOCK_GRID_4COL_MIN_PX for the measurement) — at 1440 the
          old flat 4/row was rendering 98.75px tracks against the locked
          card grammar's 200px minimum. */}
      {/* @container anchors the grid classes' @[...]px column tiers to THIS
          column's width (works identically inside AppShell's main and the
          standalone preview shells). */}
      <div className="@container">
      <div
        className={cn(
          "py-3",
          dockNarrows ? CUE_GRID_DOCK_OPEN_CLASS : CUE_GRID_5COL_CLASS
        )}
        data-testid="terminal-cue-grid"
        data-cols={dockNarrows ? (dockFourCol ? "4" : "3") : "5"}
      >
        {vms.map((vm, i) => {
          const launch = launches[i];
          const isSelected = vm.mint === selectedMint;
          const open = () => onOpenLaunch(launch);
          const shared = {
            hearts: heartsOf(vm.mint, vm.hearts),
            diamonds: diamondsOf(vm.mint, vm.diamonds),
            hearted: isHearted(vm.mint),
            onHeart,
            onStar,
            onDemoProfile,
            onToast: showToast,
            onOpen: open,
            hoverLift: false as const,
          };
          return (
            <div
              key={vm.mint}
              ref={registerFlip(vm.mint)}
              data-mint={vm.mint}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                // CueCardMenu portals its composer/DM/React-Studio modals
                // to <body>; their clicks bubble through the REACT tree to
                // this wrapper. Only open when the click actually landed
                // inside the tile's own DOM.
                if (!e.currentTarget.contains(e.target as Node)) return;
                open();
              }}
              onKeyDown={(e) => {
                // Only when the TILE itself is focused — not a nested
                // control or a portaled modal (preventDefault here would
                // swallow Space/newlines typed into the composer).
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open();
                }
              }}
              className={cn(
                // Round 8 (user): NO hover plate — the raise is the whole
                // hover/selected cue. The old bg-ink-800 surface + deep
                // shadow are gone; cards lift over the page background.
                "w-full block rounded-2xl p-2 transition-all duration-200 ease-out active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
                isSelected ? "-translate-y-1.5" : "hover:-translate-y-1.5"
              )}
            >
              {vm.kind === "presale" ? (
                <PreSaleCueCard vm={vm} {...shared} />
              ) : (
                <CreatorTokenCueCard vm={vm} {...shared} />
              )}
            </div>
          );
        })}
      </div>
      </div>
      {toastPortal}
    </>
  );
}
