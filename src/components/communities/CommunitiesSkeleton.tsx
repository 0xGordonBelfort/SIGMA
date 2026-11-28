// Placeholder for the DEX's Creators tab while its communities hub loads
// (founder 2026-11-23 — Creators IS the communities hub now). Moved here from
// the retired /communities route's loading.tsx when that route became a
// redirect: the tab paints this the instant it is clicked, because the
// directory arrives with the tab switch's own server round trip.
//
// Chrome mirrors CommunitiesView in its Terminal-embed mode, top to bottom:
// the Communities | Frats | Pre-launch pills + Create CTA, the hub's own
// Trending ⇄ Dex Boost carousel (it renders on the Creators tab too since
// 2026-11-24 — no suppressed sections), the ALL COMMUNITIES head +
// gate/search/sort controls, and the card grid — the grid alone: the
// leaderboards live in the Docking Station since the same day, so there is
// no rail to hold a place for. The grid is the hub's own (cardGrid.ts), so
// the skeleton → hub swap lands the cards in the same columns. Pure
// presentational JSX.

import { CARD_GRID_CLASS, CARD_GRID_HOST_CLASS } from "./cardGrid";
import { TOP_ROW_MARGIN } from "./topRow";

function CardSkeleton() {
  // Mirrors CommunityGridCard's vertical rhythm: 1:1 art, title row, ticker
  // line, MC line, creator row. NO ♥/◆ metrics row since 2026-10-16 — the
  // heart moved onto the art, so a skeleton row here would reserve height
  // the real card no longer uses and reintroduce the layout shift this file
  // exists to prevent.
  return (
    <div className="min-w-0">
      <div className="aspect-square rounded-xl bg-ink-800" />
      <div className="mt-2.5 h-3.5 w-32 rounded-full bg-ink-700" />
      <div className="mt-2 flex items-center justify-between">
        <div className="h-2.5 w-16 rounded-full bg-ink-800" />
        <div className="h-2.5 w-10 rounded-full bg-ink-800" />
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <div className="h-4 w-20 rounded-full bg-ink-800" />
        <div className="h-3 w-12 rounded-full bg-ink-800" />
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-6 w-6 rounded-full bg-ink-800" />
        <div className="h-2.5 w-24 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export function CommunitiesSkeleton() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading communities">
      {/* Page tabs (Communities | Frats | Pre-launch) + Create CTA */}
      <div
        className={`${TOP_ROW_MARGIN.inTerminal} flex flex-wrap items-center gap-3`}
      >
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          <div className="h-9 w-32 rounded-xl bg-ink-700" />
          <div className="h-9 w-24 rounded-xl bg-ink-800" />
          <div className="h-9 w-28 rounded-xl bg-ink-800" />
        </div>
        <span className="flex-1" />
        <div className="h-10 w-28 shrink-0 rounded-xl bg-ink-800" />
      </div>

      {/* Trending ⇄ Dex Boost carousel — the same mt-5 slot, and the rail's
          own 168px: its title row, then the 132px cards. */}
      <div className="mt-5 h-[168px] pt-1.5">
        <div className="mb-1.5 flex h-5 items-center gap-2 px-1">
          <div className="h-4 w-4 rounded-md bg-ink-800" />
          <div className="h-3 w-28 rounded-full bg-ink-800" />
        </div>
        <div className="h-[132px] rounded-xl bg-ink-800/50" />
      </div>

      {/* Everything below the carousel breathes with side cushion (the
          shipped page's px wrapper). */}
      <div className="px-1 sm:px-6 min-[1440px]:px-10">
        {/* ALL COMMUNITIES head */}
        <div className="mb-3.5 mt-5 flex items-center gap-2.5">
          <div className="h-3 w-36 rounded-full bg-ink-800" />
        </div>

        {/* Controls: gate pills · grid search · sort */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
            <div className="h-[34px] w-14 rounded-xl bg-ink-700" />
            <div className="h-[34px] w-28 rounded-xl bg-ink-800" />
            <div className="h-[34px] w-16 rounded-xl bg-ink-800" />
          </div>
          <div className="h-[42px] min-w-0 flex-1 rounded-xl bg-ink-800 max-sm:basis-full sm:max-w-[250px]" />
          <div className="hidden flex-1 sm:block" />
          <div className="h-[42px] w-28 shrink-0 rounded-xl bg-ink-800" />
        </div>

        {/* The card grid — the hub's own classes (dock closed, the tab's
            default), and nothing beside it. */}
        <div className={CARD_GRID_HOST_CLASS}>
          <div className={CARD_GRID_CLASS}>
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
