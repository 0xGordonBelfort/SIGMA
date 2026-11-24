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
// gate/search/sort controls, the card grid + right-rail Top Communities
// panel. Pure presentational JSX.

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

        {/* Grid + right rail (rail becomes an order-first horizontal
            carousel below 1080px, matching the live aside). */}
        <div className="grid items-start gap-5 min-[1080px]:gap-8 min-[1080px]:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 min-[1240px]:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-4 max-[1079px]:order-first">
            <div className="rounded-2xl border border-ink-700 bg-ink-800 p-1.5">
              <div className="mb-1 flex items-center border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
                <div className="h-3 w-28 rounded-full bg-ink-700" />
              </div>
              <div className="no-scrollbar flex gap-2 overflow-hidden p-1 pb-2 min-[1080px]:flex-col min-[1080px]:gap-1 min-[1080px]:overflow-visible min-[1080px]:p-0">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[52px] w-[232px] shrink-0 rounded-xl bg-ink-850 min-[1080px]:w-auto"
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
