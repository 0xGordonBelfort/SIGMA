// Instant fallback for /leaderboard (Diamond Leaderboard). Next.js
// renders this synchronously as the Suspense fallback while page.tsx
// computes the full ranked leaderboard (several Prisma aggregations
// behind unstable_cache).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// sidebar click leaves the previous screen frozen until the leaderboard
// math resolves. The real page header is copied 1:1; below it, pulsing
// blocks mirror the halving hero and the single ranked list so nothing
// reflows when content swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

export default function LeaderboardLoading() {
  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      {/* ── Header: copied 1:1 from the page so it doesn't shift. ── */}
      <header className="mb-6">
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
          <DiamondGlyph size={26} className="text-green-400" glow />
          Diamond Leaderboard
        </h1>
        <p className="text-sm text-ink-400 mt-1.5">
          Build, post, host, refer — every point counts at the halving
          snapshot.
        </p>
      </header>

      <div className="animate-pulse">
        {/* Halving hero band. */}
        <div className="h-[190px] rounded-2xl border border-ink-700 bg-ink-900" />

        {/* Ranked list rows 1–25. */}
        <div className="mt-6 space-y-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-900 px-3 py-2.5"
            >
              <div className="h-8 w-8 shrink-0 rounded-xl bg-ink-800" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="h-3 w-3/4 rounded-full bg-ink-800" />
                <div className="h-2.5 w-1/2 rounded-full bg-ink-800" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <span className="sr-only">Loading Diamond Leaderboard…</span>
    </div>
  );
}
