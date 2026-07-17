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
import { CUE_GRID_5COL_CLASS } from "./PageChrome";
import { CreatorTokenCueCard } from "./CreatorTokenCueCard";
import { PreSaleCueCard } from "./PreSaleCueCard";
import { useCardEngagement } from "./useCardEngagement";
import { launchToPresaleCueVM, launchToTokenCueVM } from "./adapters";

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
  const vms = useMemo(
    () =>
      launches.map((l) =>
        isPresale ? launchToPresaleCueVM(l) : launchToTokenCueVM(l)
      ),
    [launches, isPresale]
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
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  return (
    <>
      {/* 5-per-row cap (round 7): the Terminal's full-width column let the
          locked auto-fill grid flow ~7 across — capped column template,
          cards themselves untouched. */}
      <div className={cn("py-3", CUE_GRID_5COL_CLASS)} data-testid="terminal-cue-grid">
        {vms.map((vm, i) => {
          const launch = launches[i];
          const isSelected = vm.mint === selectedMint;
          const open = () => onOpenLaunch(launch);
          const shared = {
            hearts: heartsOf(vm.mint, vm.hearts),
            diamonds: diamondsOf(vm.mint, vm.diamonds),
            hearted: isHearted(vm.mint),
            onHeart,
            onDemoProfile,
            onToast: showToast,
            onOpen: open,
            hoverLift: false as const,
          };
          return (
            <div
              key={vm.mint}
              role="button"
              tabIndex={0}
              onClick={open}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open();
                }
              }}
              className={cn(
                // Same selection/hover surface grammar the old grid wrapper
                // used: borderless at rest, raised ink-800 surface + deep
                // shadow on hover, persistent when selected for the rail.
                "w-full block rounded-2xl p-2 transition-all duration-200 ease-out active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
                isSelected
                  ? "-translate-y-1.5 bg-ink-800 shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]"
                  : "hover:-translate-y-1.5 hover:bg-ink-800 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]"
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
      {toastPortal}
    </>
  );
}
