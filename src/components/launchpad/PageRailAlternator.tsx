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
import { DEMO_MODE } from "@/lib/demoMode";
import type { TerminalColumns } from "@/lib/terminal/useTerminalColumns";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "./terminalData";
import { getMockTerminalColumns, isLiveTerminal } from "@/lib/terminal/source";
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

  // Fixtures reach these page rails under EITHER explicit dev opt-in — the
  // Terminal's own source seam (NEXT_PUBLIC_TERMINAL_DATA_SOURCE=mock) or the
  // app-wide demo flag (NEXT_PUBLIC_DEMO_MODE=1). Both default to OFF, so a
  // real deployment renders the alternator's honest empty strip instead.
  // The two flags stay independent on purpose: lib/terminal/source.ts keeps
  // mock as a separate safe-by-default opt-in precisely so the primary DEX
  // surface can never silently revert to fabricated fixtures.
  const showFixtures = DEMO_MODE || !isLiveTerminal;

  const presaleEntries = useMemo<TerminalEntry[]>(
    () =>
      showFixtures
        ? activePresales().map((l) => terminalEntryFromLaunch(l, "new"))
        : [],
    [showFixtures]
  );

  // The trending side ranks from board COLUMNS, not from presaleEntries, so
  // demo mode has to supply those too — on a fresh beta the live feed is
  // legitimately empty. Passed as an override so the Terminal's own resolver
  // is untouched (see TrendingCueRail's `columns` prop).
  const columns = useMemo<TerminalColumns | undefined>(
    () => (DEMO_MODE ? getMockTerminalColumns("trending") : undefined),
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
      columns={columns}
    />
  );
}
