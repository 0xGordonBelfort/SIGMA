// Instant fallback for /parlor (Points Parlor). Next.js renders this
// synchronously as the Suspense fallback while page.tsx computes the
// full ranked leaderboard + the viewer's points (several Prisma
// aggregations behind unstable_cache).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// sidebar click leaves the previous screen frozen until the leaderboard
// math resolves. The real page header is copied 1:1; below it, pulsing
// blocks mirror the hero band (standing + halving cards side by side)
// and the two-column Playbook/Store vs Leaderboard grid so nothing
// reflows when content swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Trophy } from "lucide-react";

export default function ParlorLoading() {
  return (
    <div className="pb-10">
      {/* ── Header: copied 1:1 from the page so it doesn't shift. ── */}
      <header className="mb-6">
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
          <Trophy size={28} className="text-green-400" />
          Points Parlor
        </h1>
        <p className="text-sm text-ink-400 mt-1.5">
          Build, post, host, refer — earn points toward the airdrop.
        </p>
      </header>

      <div className="animate-pulse">
        {/* Hero band — standing card + halving card side by side. */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
          <div className="h-[132px] rounded-2xl border border-ink-700 bg-ink-900" />
          <div className="h-[132px] rounded-2xl border border-ink-700 bg-ink-900" />
        </div>

        {/* Two-column grid — Playbook + Store left, Leaderboard right. */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <div className="h-72 rounded-2xl border border-ink-700 bg-ink-900" />
            <div className="h-56 rounded-2xl border border-ink-700 bg-ink-900" />
          </div>
          <div className="space-y-6">
            <div className="space-y-2">
              <div className="h-4 w-32 rounded-full bg-ink-800" />
              {Array.from({ length: 8 }).map((_, i) => (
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
            <div className="h-28 rounded-2xl border border-ink-700 bg-ink-900" />
          </div>
        </div>
      </div>

      <span className="sr-only">Loading Points Parlor…</span>
    </div>
  );
}
