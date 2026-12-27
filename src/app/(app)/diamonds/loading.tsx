// Instant fallback for /diamonds (the Diamond Exchange). Renders as the Suspense
// fallback while the server shell assembles the market — so a sidebar click
// commits instantly instead of freezing the previous page (same rationale as
// streams/loading.tsx). Header chrome is copied from DiamondsView so there's no
// layout shift when content swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
// A phone waits on its own page instead (MarketWaiting).

import { MarketWaiting } from "@/components/diamonds/phone/MarketWaiting";

function CardSkeleton() {
  return (
    <div className="min-w-0">
      <div className="aspect-video w-full rounded-xl border border-ink-700 bg-ink-900" />
      <div className="mt-2.5 flex items-center gap-2 px-0.5">
        <div className="h-7 w-7 shrink-0 rounded-full bg-ink-800" />
        <div className="h-2.5 w-20 rounded-full bg-ink-800" />
      </div>
      <div className="mt-2.5 flex items-end justify-between gap-2 px-0.5">
        <div className="space-y-1.5">
          <div className="h-3 w-14 rounded-full bg-ink-800" />
          <div className="h-2 w-16 rounded-full bg-ink-800" />
        </div>
        <div className="h-8 w-14 rounded-lg bg-ink-800" />
      </div>
    </div>
  );
}

export default function DiamondsLoading() {
  return (
    <MarketWaiting>
      {/* ⚠️ MIRRORS DiamondsView's ROOT, INCLUDING THE lg+ FLEX CHAIN.
       /diamonds is in FIXED_PANE_PREFIXES, so <main> is lg:overflow-hidden
       and the document never scrolls at lg+. A fallback without this chain
       is clipped at the fold with no scrollbar — the same defect that put
       the 404 bubbles out of reach on the real view. */}
    <div className="mx-auto max-w-[1600px] pt-4 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      {/* Header row — DiamondsView's is a CENTERED eyeline (mb-[30px],
          justify-center, lg:shrink-0) with the tab strip and a reserved
          240px search slot. The old skeleton here rendered a left-aligned
          <h1>Diamonds</h1> + balance chip that the real view has not had for
          some time, so every load visibly re-laid itself out on swap. */}
      <div className="mb-[30px] flex flex-wrap items-center justify-center gap-3 lg:shrink-0">
        {/* FIVE pills, widths tracking the real labels: Diamonds ·
            Collections · Auctions · Bag Work · The Vault. Hand-mirrored
            against DiamondMarketTabs — it gained Bag Work on 2026-10-11 and
            this strip has to gain it in the same pass or the fallback jumps. */}
        <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1 animate-pulse">
          <div className="h-9 w-[92px] shrink-0 rounded-xl bg-ink-700" />
          <div className="h-9 w-[104px] shrink-0 rounded-xl bg-ink-800" />
          <div className="h-9 w-[88px] shrink-0 rounded-xl bg-ink-800" />
          <div className="h-9 w-[94px] shrink-0 rounded-xl bg-ink-800" />
          <div className="h-9 w-[92px] shrink-0 rounded-xl bg-ink-800" />
        </div>
        {/* The reserved search slot. Its WIDTH is load-bearing: the real row
            is justify-center, so an absent control shifts the whole strip. */}
        <div className="h-11 w-[240px] rounded-2xl bg-ink-800 animate-pulse" />
      </div>

      <div className="space-y-10 animate-pulse lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        {/* Hero placeholder — same fixed heights as DiamondHero. */}
        <div className="h-[260px] w-full rounded-3xl border border-ink-800 bg-ink-900 sm:h-[300px] lg:h-[340px]" />

        {/* Grid placeholder. Tracks the real browse grid, which goes 5-up at
            1200px and 6-up at 1600px now that /diamonds takes the full
            column instead of the 680px reading cap. */}
        <section className="space-y-3">
          <div className="h-6 w-40 rounded-full bg-ink-800" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 min-[1200px]:grid-cols-5 min-[1600px]:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        </section>
      </div>
    </div>
    </MarketWaiting>
  );
}
