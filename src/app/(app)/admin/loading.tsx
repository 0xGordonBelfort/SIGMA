// Instant fallback for /admin (Founder dashboard). Next.js renders this
// synchronously as the Suspense fallback while page.tsx runs its single
// ten-query Prisma fan-out (users, DAU, revenue aggregations, live
// stream, lore) — one of the heavier server fetches in the app.
//
// Why it exists: the page is force-dynamic, so without a loading.tsx a
// click on the admin link leaves the previous screen frozen until the
// fan-out resolves. Only the static header text is reproduced (it leaks
// nothing — non-admins are redirected by the page itself); the pulsing
// blocks below mirror the 3-across KPI cue-card row and the manager
// panels so nothing reflows when the real dashboard swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One KPI cue-card placeholder — icon tile + big value + delta line. */
function KpiSkeleton() {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 p-4 space-y-3">
      <div className="h-8 w-8 rounded-xl bg-ink-800" />
      <div className="h-7 w-24 rounded-full bg-ink-800" />
      <div className="h-3 w-32 rounded-full bg-ink-800" />
    </div>
  );
}

export default function AdminLoading() {
  return (
    <div className="space-y-5">
      {/* ── Header: static text copied 1:1 from the page. ── */}
      <header className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-[26px] font-extrabold text-white tracking-tight leading-[1.15]">
            Founder dashboard
          </h1>
          <div className="h-3 w-32 rounded-full bg-ink-800 mt-2 animate-pulse" />
        </div>
        <div className="flex items-center gap-2 shrink-0 animate-pulse">
          <div className="h-8 w-24 rounded-full bg-ink-800" />
          <div className="h-8 w-20 rounded-full bg-ink-800" />
        </div>
      </header>

      <div className="space-y-5 animate-pulse">
        {/* KPI cue cards — 3 across at sm+, same as the real grid. */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <KpiSkeleton key={i} />
          ))}
        </section>

        {/* Manager panels — a few tall card shells to fill the fold
            without burning DOM nodes. */}
        <div className="h-52 rounded-2xl border border-ink-600 bg-ink-900/40" />
        <div className="h-52 rounded-2xl border border-ink-600 bg-ink-900/40" />
        <div className="h-52 rounded-2xl border border-ink-600 bg-ink-900/40" />
      </div>

      <span className="sr-only">Loading founder dashboard…</span>
    </div>
  );
}
