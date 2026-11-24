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
//     mode), only with the viewer's demo switch on. Otherwise the mock
//     presales are withheld — the alternator already skips a category that
//     ranks empty.
//   • onOpen — rail-card clicks land on the Terminal's TradeView V2
//     (?v2=<mint>), the identical destination rail clicks use inside the
//     Terminal since round 17. A host already inside the Terminal (the
//     DEX's Creators tab, which mounts the communities hub) passes its own
//     in-page opener instead.

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { TerminalRailAlternator } from "./TerminalRailAlternator";
import type { TrendingCategory } from "./TrendingCueRail";
import { activePresales } from "./fakeLaunches";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import type { TerminalColumns } from "@/lib/terminal/useTerminalColumns";
import {
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "./terminalData";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { useTrendingCategory } from "@/lib/launchpad/useTrendingCategory";

export function PageRailAlternator({
  category,
  columns: columnsOverride,
  presaleEntries: presaleEntriesOverride,
  onOpen: onOpenOverride,
}: {
  /** Optional host-page override of the trending selection. Round 32
   *  (item 7): when ABSENT the carousel reads the app-wide trending-
   *  category store — the shell bar's DEFAULT dropdown writes it, so
   *  every PageRailAlternator mount (profile, For You) re-themes from
   *  the standard header without any per-page threading. */
  category?: TrendingCategory;
  /** Optional host-supplied board columns. When present they REPLACE the
   *  demo-switch-derived value below; when absent the internal resolver is
   *  untouched, so every production call site (Profile, For You,
   *  Communities) keeps its exact current behaviour. Used by the dev-only
   *  /preview route to render a populated rail without flipping the
   *  app-wide NEXT_PUBLIC_DEMO_MODE flag. */
  columns?: TerminalColumns;
  /** Same escape hatch for the pre-sale side of the alternator. */
  presaleEntries?: TerminalEntry[];
  /** Optional host route for a rail-card click. Absent, the click lands on
   *  the DEX tab's TradeView V2 (below). The DEX's own Creators tab passes
   *  its in-page opener, so a click there opens the token's V2 without
   *  leaving the tab. */
  onOpen?: (entry: TerminalEntry) => void;
} = {}) {
  const router = useRouter();
  const [globalCategory] = useTrendingCategory();
  const effectiveCategory = category ?? globalCategory;

  // Fixtures reach these page rails only with the VIEWER'S demo switch on
  // (useDemoMode — off for everyone on a build without NEXT_PUBLIC_DEMO_MODE,
  // and off by default for an admin on a beta build). The Terminal's own
  // source seam (NEXT_PUBLIC_TERMINAL_DATA_SOURCE=mock) is ANDed with the
  // switch exactly as useTerminalColumns does (`!isLiveTerminal && demo`) —
  // which makes `demo || (!isLiveTerminal && demo)` just `demo` — so a
  // switch-off viewer renders the alternator's honest empty strip whatever
  // either env flag says.
  const demo = useDemoMode();

  // activePresales(false) is [] — the switch-off rail ranks no presales.
  const internalPresaleEntries = useMemo<TerminalEntry[]>(
    () =>
      activePresales(demo).map((l) => terminalEntryFromLaunch(l, demo, "new")),
    [demo]
  );
  const presaleEntries = presaleEntriesOverride ?? internalPresaleEntries;

  // The trending side ranks from board COLUMNS, not from presaleEntries, so
  // demo mode has to supply those too — on a fresh beta the live feed is
  // legitimately empty. Passed as an override so the Terminal's own resolver
  // is untouched (see TrendingCueRail's `columns` prop).
  const internalColumns = useMemo<TerminalColumns | undefined>(
    () => (demo ? getMockTerminalColumns("trending") : undefined),
    [demo]
  );
  const columns = columnsOverride ?? internalColumns;

  const toDexV2 = useCallback(
    (entry: TerminalEntry) => {
      router.push(`/launchpad?tab=dex&v2=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [router]
  );
  const onOpen = onOpenOverride ?? toDexV2;

  return (
    <TerminalRailAlternator
      onOpen={onOpen}
      category={effectiveCategory}
      presaleEntries={presaleEntries}
      columns={columns}
    />
  );
}
