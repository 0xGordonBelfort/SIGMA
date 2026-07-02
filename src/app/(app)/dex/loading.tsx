// Instant fallback for /dex (the Birdeye-style trading surface). Next.js
// renders this synchronously as the Suspense fallback while the server
// component (page.tsx) runs its force-dynamic TokenLaunch query. Without
// a loading.tsx a sidebar click has nothing to commit, so the previous
// screen freezes until the query resolves.
//
// Mirrors DexPageLayout's default (table view) silhouette: the sticky
// PageChrome copied 1:1 (title + Solana pill + view-toggle ghost, search
// row, sub-tab strip with Trending active — the real default tab), then
// pulsing ~52px table rows matching DexTokenTable's dense geometry.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.
import { Search } from "lucide-react";

/** Static sub-tab labels — same strip DexPageLayout renders, with the
 *  default "Trending" tab shown active so the chrome doesn't flicker. */
const TAB_LABELS = ["Top MC", "Trending", "Movers", "New listings", "Favorites"];

/** One token-row placeholder — mirrors DexTokenTable's ~52px rows:
 *  star + logo + ticker/name column + right-aligned numeric cells. */
function RowSkeleton() {
  return (
    <div className="flex h-[52px] items-center gap-3 border-b border-ink-700/40 px-2">
      <div className="h-3.5 w-3.5 shrink-0 rounded-full bg-ink-800" />
      <div className="h-7 w-7 shrink-0 rounded-full bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3 w-20 rounded-full bg-ink-800" />
        <div className="h-2.5 w-28 rounded-full bg-ink-800" />
      </div>
      <div className="h-3 w-16 shrink-0 rounded-full bg-ink-800" />
      <div className="hidden h-3 w-16 shrink-0 rounded-full bg-ink-800 sm:block" />
      <div className="hidden h-3 w-16 shrink-0 rounded-full bg-ink-800 md:block" />
      <div className="hidden h-3 w-12 shrink-0 rounded-full bg-ink-800 lg:block" />
    </div>
  );
}

export default function DexLoading() {
  return (
    <>
      {/* ── Chrome — copied 1:1 from DexPageLayout's PageChrome so the
          sticky header stays pinned in place when the real page lands. ── */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-ink-700/60 bg-ink-800 px-4 pt-2 pb-2">
        {/* Row 1 — title + chain pill + view-toggle ghost. */}
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[15px] font-extrabold tracking-tight text-white">
              Sigma DEX
            </h1>
            <p className="text-[10px] leading-tight text-ink-400">
              Trade live launches
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden h-8 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-800 px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-ink-200 sm:inline-flex">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-green-400" />
              Solana
            </span>
            <div className="inline-flex rounded-full border border-ink-700 bg-ink-950 p-0.5 animate-pulse">
              <div className="h-7 w-16 rounded-full bg-ink-800" />
              <div className="h-7 w-20 rounded-full bg-ink-800" />
            </div>
          </div>
        </div>

        {/* Row 2 — search (readOnly chrome, keeps its box). */}
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5">
          <Search size={13} className="shrink-0 text-ink-500" />
          <input
            readOnly
            tabIndex={-1}
            aria-hidden
            placeholder="Search tokens, traders…"
            className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>

        {/* Row 3 — sub-tab strip, Trending underlined like the default. */}
        <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
          <div className="inline-flex items-center gap-4 border-b border-transparent pr-4">
            {TAB_LABELS.map((label) => (
              <span
                key={label}
                className={
                  label === "Trending"
                    ? "-mb-px inline-flex shrink-0 border-b-2 border-green-400/80 py-1.5 text-[12px] font-extrabold text-green-300"
                    : "-mb-px inline-flex shrink-0 border-b-2 border-transparent py-1.5 text-[12px] font-extrabold text-ink-300"
                }
              >
                {label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ── Table skeleton — wrapped in DexTokenTable's OWN outer card shell
          (rounded-2xl bordered container) so the table's frame doesn't pop
          into existence when the real table lands. Inside: column-label strip
          + dense rows. ── */}
      <div className="pt-3 animate-pulse">
        <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40 backdrop-blur-sm">
          <div className="flex items-center gap-3 border-b border-ink-700/80 px-2 pb-2 pt-2">
            <div className="h-2.5 w-8 rounded-full bg-ink-800" />
            <div className="h-2.5 w-20 rounded-full bg-ink-800" />
            <div className="ml-auto h-2.5 w-14 rounded-full bg-ink-800" />
            <div className="hidden h-2.5 w-14 rounded-full bg-ink-800 sm:block" />
            <div className="hidden h-2.5 w-14 rounded-full bg-ink-800 md:block" />
          </div>
          {Array.from({ length: 10 }).map((_, i) => (
            <RowSkeleton key={i} />
          ))}
        </div>
      </div>

      <span className="sr-only">Loading the Sigma DEX…</span>
    </>
  );
}
