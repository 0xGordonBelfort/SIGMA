// Instant fallback for /leaderboard (Diamond Leaderboard). Next.js
// renders this synchronously as the Suspense fallback while page.tsx
// computes the full ranked leaderboard (several Prisma aggregations
// behind unstable_cache).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// sidebar click leaves the previous screen frozen until the leaderboard
// math resolves.
//
// It MIRRORS THE PAGE'S SHELL, not a generic skeleton: one charcoal panel
// with the same header strip and the same section rules, so nothing
// reflows or restyles when the real content swaps in. When the page's
// layout changes, this changes with it — it was previously a 1:1 copy of
// the OLD text-3xl header, which meant every load flashed a design the
// page no longer had.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Camera, Clock } from "lucide-react";

/** Same local glyph the page uses — lucide 0.451.0 ships no parachute. */
function ParachuteGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path d="M2 12a10 10 0 0 1 20 0" />
      <path d="M12 2v10" />
      <path d="M7.6 2.8 5.4 12" />
      <path d="M16.4 2.8 18.6 12" />
      <path d="M2 12 12 22 22 12" />
    </svg>
  );
}

export default function LeaderboardLoading() {
  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      <section className="overflow-hidden rounded-3xl border border-ink-700 bg-ink-950">
        {/* Header strip — real, not a pulsing block: it costs nothing to
            render and holding it steady is the whole point of this file. */}
        <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
          <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
            {[
              <ParachuteGlyph key="p" size={15} />,
              <Camera key="c" size={15} />,
              <Clock key="k" size={15} />,
            ].map((node, i) => (
              <span
                key={i}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400"
              >
                {node}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
              Diamond Leaderboard
            </h1>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">
              Build, post, host, refer — every point counts.
            </p>
          </div>
        </div>

        <div className="animate-pulse">
          {/* Countdown zone — the green frame the clock sits in. */}
          <div className="px-5 py-5">
            <div className="mx-auto h-[92px] w-full max-w-lg rounded-2xl border border-green-500/40" />
          </div>

          {/* Section rule + ranked rows. */}
          <div className="border-y border-white/10 bg-white/[0.02] px-5 py-2.5">
            <div className="h-2.5 w-20 rounded-full bg-ink-800" />
          </div>
          <div className="px-4 py-4">
            <div className="divide-y divide-ink-700 overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="h-[34px] w-[34px] shrink-0 rounded-lg bg-ink-700" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="h-3 w-3/4 rounded-full bg-ink-700" />
                    <div className="h-2.5 w-1/2 rounded-full bg-ink-700" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <span className="sr-only">Loading Diamond Leaderboard…</span>
    </div>
  );
}
