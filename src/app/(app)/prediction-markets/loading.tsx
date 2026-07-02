// Instant fallback for /prediction-markets. Next.js renders this
// synchronously as the Suspense fallback while page.tsx runs
// getOpenPredictionMarkets() (Prisma fan-out over every OPEN market).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// sidebar click leaves the previous screen frozen until the fetch
// resolves. The sticky header chrome is copied 1:1 from
// PredictionMarketsPageLayout's PageChrome (title + search pill) so
// nothing shifts on swap; below it, pulsing tiles mirror the default
// 2-column cue-card grid the standalone page renders.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Search } from "lucide-react";

/** One market cue-card placeholder — question lines + YES/NO pill pair,
 *  roughly the compact grid tile's height so the grid doesn't reflow. */
function MarketTileSkeleton() {
  return (
    <div className="rounded-2xl border border-white/10 bg-ink-900 p-4 space-y-3">
      <div className="h-3 w-full rounded-full bg-ink-800" />
      <div className="h-3 w-3/4 rounded-full bg-ink-800" />
      <div className="flex items-center gap-2 pt-2">
        <div className="h-8 flex-1 rounded-full bg-ink-800" />
        <div className="h-8 flex-1 rounded-full bg-ink-800" />
      </div>
      <div className="h-2.5 w-1/2 rounded-full bg-ink-800" />
    </div>
  );
}

export default function PredictionMarketsLoading() {
  return (
    <>
      {/* ── Sticky header: copied 1:1 from PageChrome so it stays pinned
          in place when the real page replaces this. ── */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-ink-700/60 bg-ink-800 px-4 pb-3 pt-3">
        <div className="mb-2.5 flex items-center justify-between">
          <h1 className="text-[15px] font-extrabold tracking-tight text-white">
            Predictions
          </h1>
        </div>
        <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-4">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            readOnly
            tabIndex={-1}
            aria-hidden
            placeholder="Search markets"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Card grid — same py-3 + 2-col gap-3 the real page uses. */}
      <div className="py-3 grid grid-cols-2 gap-3 animate-pulse">
        {Array.from({ length: 6 }).map((_, i) => (
          <MarketTileSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading prediction markets…</span>
    </>
  );
}
