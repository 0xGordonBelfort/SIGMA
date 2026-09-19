// Instant fallback for /bag-work (the Bag Work bounty board). Next.js
// renders this synchronously as the Suspense fallback while page.tsx runs
// its force-dynamic 5-way Promise.all (board + Top Earners + highest-open
// + recent payouts + eligibility). Without a loading.tsx a sidebar click
// on "Bag Work" has nothing to commit, so the previous screen freezes
// until every query resolves — the same nav-freeze class fixed for
// /streams (see streams/loading.tsx).
//
// Mirrors BagWorkPageLayout's silhouette: hero banner block, the tab /
// filter / search controls row, then the same auto-fill bounty-card grid
// with square-art card placeholders (BountyCard's aspect-square media +
// text rows) so nothing reflows when the real board lands.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One bounty-card placeholder — mirrors BountyCard's square art +
 *  title/meta rows so cards don't reflow on swap. */
function CardSkeleton() {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="aspect-square w-full rounded-xl bg-ink-900 ring-1 ring-inset ring-white/5" />
      <div className="space-y-1.5 px-0.5">
        <div className="h-3 w-3/4 rounded-full bg-ink-800" />
        <div className="h-2.5 w-1/2 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function BagWorkLoading() {
  return (
    <div className="mx-auto w-full max-w-[1180px] pb-12 animate-pulse">
      {/* Hero placeholder — same rounded-3xl banner frame as BagWorkHero. */}
      <div className="h-[168px] w-full rounded-3xl border border-ink-800 bg-ink-900 lg:h-[208px]" />

      {/* Controls row — tab toggle + currency filter + search ghosts. */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div className="h-[52px] w-44 rounded-2xl border border-ink-700 bg-ink-850" />
        <div className="h-[52px] w-56 rounded-2xl border border-ink-700 bg-ink-850" />
        <div className="ml-auto h-11 w-56 rounded-2xl border border-ink-700 bg-ink-800 sm:w-80 lg:w-96" />
      </div>

      {/* Bounty grid — same auto-fill column template as the real board. */}
      <div className="mt-5 grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
        {Array.from({ length: 8 }).map((_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading Bag Work…</span>
    </div>
  );
}
