// Instant fallback for /launchpad (the Sigma Terminal). Next.js renders
// this synchronously as the Suspense fallback while the server component
// (page.tsx) runs its force-dynamic assembly — two TokenLaunch queries,
// the prediction-markets fetch and the viewer/badges lookup. Without a
// loading.tsx a sidebar click has nothing to commit, so the previous
// screen freezes until all of that resolves.
//
// Mirrors the ACTUAL default surface: page.tsx defaults initialTab to
// "trending", but LaunchpadPageLayout remaps "trending" → "dex", so the
// board that first paints is the DEX tab (DexScreener), NOT the 3-column
// TerminalBoard. So this silhouette matches DexScreener:
//   • the Terminal nav row (round 31): the retired SIGMA TΣRMINAL wordmark
//     is GONE from the live chrome (row 1 is the shell-level SigmaTopBar,
//     rendered by AppShell — NOT by this fallback), so the header ghost is
//     ONLY the current row 2 — the CENTERED tab-pill group plus the
//     right-pinned TVL/Volume pill pair, same geometry as TerminalHeader.
//     (This file used to repaint the old wordmark header here, which is
//     exactly what flashed the retired logo on every cold load.)
//   • TWO pinned h-14 rail strips — the trending cue rail (tokens) AND the
//     always-on Dex Boost rail beneath it,
//   • DexScreener's body: a SECOND nav bar (Time Range + sub-tab pills left,
//     Instant Buy + Volume/TXNS cluster right) over ONE full-width screener
//     table (column-label header strip + full-width bordered rows).
// All inside the same fixed-height flex column so nothing shifts on swap.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
//
// None of it is on a phone, whose boards are its own.

import { Loader2 } from "lucide-react";

/** One h-14 rail card placeholder — mirrors the 256×56 cue cards both the
 *  TrendingCueRail and DexBoostRail render. */
function RailCardSkeleton() {
  return (
    <div className="h-14 w-[256px] shrink-0 rounded-xl border border-white/10 bg-ink-800" />
  );
}

/** One full-width screener-row placeholder — mirrors DexScreener's dense
 *  bordered rows (rank-star + logo + identity cluster on the left, a run of
 *  right-aligned numeric cells, then the action cluster on the far right). */
function ScreenerRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-ink-800 px-3 py-2">
      {/* rank star + token logo + identity lines */}
      <div className="h-4 w-4 shrink-0 rounded-sm bg-ink-700" />
      <div className="h-8 w-8 shrink-0 rounded-md bg-ink-900" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3 w-40 rounded-full bg-ink-700" />
        <div className="h-2.5 w-56 rounded-full bg-ink-700/70" />
      </div>
      {/* right-aligned metric cells — progressively revealed at wider widths */}
      <div className="hidden h-3 w-14 shrink-0 rounded-full bg-ink-700 sm:block" />
      <div className="hidden h-3 w-14 shrink-0 rounded-full bg-ink-700 md:block" />
      <div className="hidden h-3 w-12 shrink-0 rounded-full bg-ink-700 lg:block" />
      <div className="hidden h-3 w-12 shrink-0 rounded-full bg-ink-700 xl:block" />
      <div className="hidden h-3 w-16 shrink-0 rounded-full bg-ink-700 xl:block" />
      {/* far-right action cluster (heart · diamond · buy · menu) */}
      <div className="h-6 w-32 shrink-0 rounded-lg bg-ink-700" />
    </div>
  );
}

export default function LaunchpadLoading() {
  return (
    <div className="contents">
      <Loader2 size={22} className="mx-auto mt-[30dvh] block animate-spin text-[#8b938b] lg:hidden" aria-hidden="true" />
      <Outline />
      <span className="sr-only">Loading the Sigma Terminal…</span>
    </div>
  );
}

function Outline() {
  return (
    // Same fixed-height flex column as the real board tabs, so the page
    // never parallax-scrolls during the swap. Base height is dvh to match
    // LaunchpadPageLayout's four shells (100vh = the LARGE mobile viewport,
    // which buried the bottom of the scroller under the browser chrome);
    // the lg: value stays vh, exactly as there.
    <div className="flex h-[calc(100dvh-5.5rem)] flex-col max-lg:hidden lg:h-[calc(100vh-2.5rem)]">
      {/* ── Terminal nav ghost — the CURRENT row-2 chrome only (round 31).
          Row 1 (search / trending / Σ / wallet) is the shell-level
          SigmaTopBar, rendered by AppShell around this fallback, so the
          fallback must NOT paint its own header — the old wordmark block
          here is what flashed the retired SIGMA TΣRMINAL logo on cold
          loads. This mirrors TerminalHeader: a centered tab-pill group
          (h-8 pills in the p-1 bordered tray) + the right-pinned h-8
          TVL/Volume pill pair on the same eyeline. ── */}
      <div className="-mx-4 bg-ink-900 px-4 pt-2 pb-0.5">
        <div className="relative mt-1 flex items-center justify-center gap-2.5">
          {/* Right-pinned TVL + Volume pill ghosts — same fixed h-8 ×
              w-[96px] rects as SwapCornerStats' CornerStat pills. */}
          <div className="absolute right-0 top-1/2 hidden -translate-y-1/2 min-[1470px]:block">
            <div className="flex items-center gap-1.5 animate-pulse">
              <div className="h-8 w-[96px] rounded-lg border border-[#4ade80]/20 bg-[#22c55e]/[0.06]" />
              <div className="h-8 w-[96px] rounded-lg border border-[#4ade80]/20 bg-[#22c55e]/[0.06]" />
            </div>
          </div>
          {/* Centered tablist ghost — DEX · Swap · Terminal | Creators ·
              Pre-Sales · Predictions · Perps. Carries TerminalHeader's own
              overflow guard so the ghost can't spill over the sidebar/dock
              on the frame before the real row swaps in. */}
          <div className="flex min-w-0 overflow-x-auto no-scrollbar [scrollbar-width:none]">
          <div className="inline-flex shrink-0 gap-1 rounded-xl border border-ink-700 bg-ink-800 p-1 animate-pulse">
            <div className="h-8 w-14 rounded-lg bg-ink-700/70" />
            <div className="h-8 w-16 rounded-lg bg-ink-700/70" />
            {/* Terminal (ex-"Quick Trade"): w-20, not w-24 — the label is
                shorter and it no longer carries the ⚡, so a w-24 ghost would
                visibly narrow when the real row swaps in. */}
            <div className="h-8 w-20 rounded-lg bg-ink-700/70" />
            <div className="mx-1 h-4 w-px self-center bg-ink-600" />
            <div className="h-8 w-20 rounded-lg bg-ink-700/70" />
            <div className="h-8 w-20 rounded-lg bg-ink-700/70" />
            <div className="h-8 w-24 rounded-lg bg-ink-700/70" />
            <div className="h-8 w-16 rounded-lg bg-ink-700/70" />
          </div>
          </div>
        </div>
      </div>

      {/* ── Trending cue rail — small header label + a strip of 256×56
          cards, matching TrendingCueRail. ── */}
      <div className="shrink-0 pt-1.5 pb-1">
        <div className="mb-1.5 h-4 w-32 rounded-full bg-ink-800 animate-pulse" />
        <div className="flex gap-2 overflow-hidden animate-pulse">
          {Array.from({ length: 8 }).map((_, i) => (
            <RailCardSkeleton key={i} />
          ))}
        </div>
      </div>

      {/* ── Dex Boost rail — the always-on second strip directly beneath the
          trending rail (gold header label + the same 256×56 cards). ── */}
      <div className="shrink-0 pt-1.5 pb-1">
        <div className="mb-1.5 h-4 w-28 rounded-full bg-amber-400/20 animate-pulse" />
        <div className="flex gap-2 overflow-hidden animate-pulse">
          {Array.from({ length: 8 }).map((_, i) => (
            <RailCardSkeleton key={i} />
          ))}
        </div>
      </div>

      {/* ── DexScreener body — second nav bar + full-width screener table. ── */}
      <div className="flex min-h-0 flex-1 flex-col pt-8">
        {/* Second nav row — Time Range + sub-tab pills (left) and the
            Instant Buy / Volume / TXNS cluster (right), all h-10. */}
        <div className="flex shrink-0 items-center gap-3 pb-3 animate-pulse">
          <div className="h-10 w-24 shrink-0 rounded-xl border border-ink-700 bg-ink-800" />
          <div className="h-10 w-56 shrink-0 rounded-xl border border-ink-700 bg-ink-800" />
          <div className="ml-auto inline-flex items-center gap-3">
            <div className="h-10 w-10 shrink-0 rounded-xl border border-ink-700 bg-ink-800" />
            <div className="hidden h-10 w-24 shrink-0 rounded-xl border border-ink-700 bg-ink-800 md:block" />
            <div className="hidden h-10 w-24 shrink-0 rounded-xl border border-ink-700 bg-ink-800 md:block" />
            <div className="h-10 w-32 shrink-0 rounded-xl border border-ink-700 bg-ink-800" />
          </div>
        </div>

        {/* Full-width screener table — column-label header strip + dense
            bordered rows filling the scroll area. */}
        <div className="min-h-0 flex-1 overflow-hidden animate-pulse">
          <div className="flex items-center gap-3 px-3 pb-2 pt-1">
            <div className="h-2.5 w-16 rounded-full bg-ink-800" />
            <div className="ml-auto h-2.5 w-12 rounded-full bg-ink-800" />
            <div className="hidden h-2.5 w-12 rounded-full bg-ink-800 sm:block" />
            <div className="hidden h-2.5 w-12 rounded-full bg-ink-800 md:block" />
            <div className="hidden h-2.5 w-12 rounded-full bg-ink-800 lg:block" />
          </div>
          <div className="space-y-1.5">
            {Array.from({ length: 10 }).map((_, i) => (
              <ScreenerRowSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
