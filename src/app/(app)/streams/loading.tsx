// Instant fallback for /streams (the Live page). Next.js renders this
// synchronously as the Suspense fallback while the server component
// (page.tsx → getLivePageData) does its DB + LiveKit assembly.
//
// Why it exists: /streams is force-dynamic and its server fetch is the
// app's slowest (per-stream LiveKit fan-out + several Prisma queries).
// Without a loading.tsx the router has nothing to commit on a sidebar
// click, so the PREVIOUS screen sits frozen until the whole fetch
// resolves. This skeleton lets the transition commit instantly: the real
// header chrome (copied 1:1 from StreamsView so there's zero layout shift
// when content swaps in) plus pulsing hero + card-grid placeholders.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
//
// It also stands in for the pages behind this one (/streams/new, a room's own
// link). None of them looks like it on a phone, which waits on its own black.
import Link from "next/link";
import { Mic, Search } from "lucide-react";

/** One live-card placeholder — mirrors LiveCard's thumbnail (16:9) +
 *  footer (avatar + title/handle) geometry so cards don't reflow on swap. */
function CardSkeleton() {
  return (
    <div className="min-w-0">
      <div className="aspect-video w-full rounded-xl border border-ink-700 bg-ink-900" />
      <div className="mt-2.5 flex items-center gap-2.5 px-0.5">
        <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="h-3 w-3/4 rounded-full bg-ink-800" />
          <div className="h-2.5 w-1/2 rounded-full bg-ink-800" />
        </div>
      </div>
    </div>
  );
}

/** One titled row — heading placeholder + the same responsive grid LiveRow
 *  uses (grid-cols-2 → xl:grid-cols-6). Pulses as a unit. */
function RowSkeleton() {
  return (
    <section className="space-y-3 animate-pulse">
      <div className="h-6 w-40 rounded-full bg-ink-800" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    </section>
  );
}

export default function StreamsLoading() {
  return (
    <>
      <div className="fixed inset-0 bg-black lg:hidden" role="status" aria-label="Loading" />
      <DesktopWaiting />
    </>
  );
}

function DesktopWaiting() {
  return (
    <div className="mx-auto max-w-[1600px] max-lg:hidden">
      {/* ── Header: copied 1:1 from StreamsView (title + search + Go Live) so
          it stays pinned in place when the real page replaces this. ── */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Live</h1>
        <div className="flex shrink-0 items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              readOnly
              tabIndex={-1}
              aria-hidden
              placeholder="Search live streams…"
              className="h-11 w-full rounded-xl border border-ink-600 bg-ink-800 pl-10 pr-4 text-sm text-white placeholder:text-ink-400 transition focus:border-white focus:outline-none"
            />
          </div>
          <Link
            href="/streams/new"
            className="inline-flex h-11 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-2xl bg-ink-800 px-6 text-[15px] font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0" />
            Go Live
          </Link>
        </div>
      </div>

      <div className="space-y-10">
        {/* Hero placeholder — same fixed heights as LiveHero's banner. */}
        <div className="h-[300px] w-full rounded-3xl border border-ink-800 bg-ink-900 animate-pulse sm:h-[360px] lg:h-[440px]" />

        {/* A few titled rows to fill the fold without burning DOM nodes. */}
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>

      <span className="sr-only">Loading live streams…</span>
    </div>
  );
}
