"use client";

// PageRailAlternator — round 27: the Sigma Terminal's alternating
// Trending ⇄ Dex Boost carousel as a DROP-IN for non-Terminal pages
// (the Profile header block, the For You middle column). It renders the
// EXACT TerminalRailAlternator — same 196px slot, same one-full-marquee-
// rotation handover, same empty-rail snap-back guards — and only supplies
// the wiring the Terminal page normally owns:
//
//   • category — fixed "trending" (these pages have no category dropdown;
//     the rail's own internal theming still applies).
//   • presaleEntries — projected from the SAME env-mock dataset the :3050
//     review server feeds the rails (the terminal source seam's mock
//     mode). In live mode the mock presales are withheld — the alternator
//     already skips a category that ranks empty.
//   • onOpen — rail-card clicks land on the Terminal's TradeView V2
//     (?v2=<mint>), the identical destination rail clicks use inside the
//     Terminal since round 17.

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { TerminalRailAlternator } from "./TerminalRailAlternator";
import type { TrendingCategory } from "./TrendingCueRail";
import { activePresales } from "./fakeLaunches";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "./terminalData";
import { isLiveTerminal } from "@/lib/terminal/source";
import { useTrendingCategory } from "@/lib/launchpad/useTrendingCategory";

export function PageRailAlternator({
  category,
}: {
  /** Optional host-page override of the trending selection. Round 32
   *  (item 7): when ABSENT the carousel reads the app-wide trending-
   *  category store — the shell bar's DEFAULT dropdown writes it, so
   *  every PageRailAlternator mount (profile, For You) re-themes from
   *  the standard header without any per-page threading. */
  category?: TrendingCategory;
} = {}) {
  const router = useRouter();
  const [globalCategory] = useTrendingCategory();
  const effectiveCategory = category ?? globalCategory;

  const presaleEntries = useMemo<TerminalEntry[]>(
    () =>
      isLiveTerminal
        ? []
        : activePresales().map((l) => terminalEntryFromLaunch(l, "new")),
    []
  );

  const onOpen = useCallback(
    (entry: TerminalEntry) => {
      router.push(`/launchpad?tab=dex&v2=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [router]
  );

  return (
    <TerminalRailAlternator
      onOpen={onOpen}
      category={effectiveCategory}
      presaleEntries={presaleEntries}
    />
  );
}
