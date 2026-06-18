// Instant fallback for /diamonds (the Diamond Exchange). Renders as the Suspense
// fallback while the server shell assembles the market — so a sidebar click
// commits instantly instead of freezing the previous page (same rationale as
// streams/loading.tsx). Header chrome is copied from DiamondsView so there's no
// layout shift when content swaps in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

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
    <div className="mx-auto max-w-[1600px]">
      {/* Header: title + balance chip placeholder (matches DiamondsView). */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Diamonds</h1>
        <div className="h-11 w-44 rounded-2xl bg-ink-800" />
      </div>

      {/* Tabs placeholder. */}
      <div className="mb-6">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1 animate-pulse">
          <div className="h-9 w-20 rounded-xl bg-ink-700" />
          <div className="h-9 w-16 rounded-xl bg-ink-800" />
          <div className="h-9 w-24 rounded-xl bg-ink-800" />
        </div>
      </div>

      <div className="space-y-10 animate-pulse">
        {/* Hero placeholder — same fixed heights as DiamondHero. */}
        <div className="h-[260px] w-full rounded-3xl border border-ink-800 bg-ink-900 sm:h-[300px] lg:h-[340px]" />

        {/* Grid placeholder. */}
        <section className="space-y-3">
          <div className="h-6 w-40 rounded-full bg-ink-800" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
