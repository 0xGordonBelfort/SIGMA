// Instant fallback for /communities while the server loads the directory, so
// the sidebar click commits immediately instead of freezing the prior page
// (same rationale as diamonds/streams loading.tsx). Chrome mirrors the shipped
// CommunitiesView (segmented Communities | Frats tabs + Create CTA, the
// PageRailAlternator strip, ALL COMMUNITIES head + gate/search/sort controls,
// the fixed-ceiling card grid + right-rail Top Communities panel) to avoid
// layout shift. Pure presentational JSX.

function CardSkeleton() {
  // Mirrors CommunityGridCard's vertical rhythm: 1:1 art, title row, ticker
  // line, MC line, creator row. NO ♥/◆ metrics row since 2026-10-16 — the
  // heart moved onto the art, so a skeleton row here would reserve height
  // the real card no longer uses and reintroduce the layout shift this file
  // exists to prevent.
  return (
    <div className="min-w-0">
      <div className="aspect-square rounded-xl bg-ink-800" />
      <div className="mt-2.5 h-3.5 w-32 rounded-full bg-ink-700" />
      <div className="mt-2 flex items-center justify-between">
        <div className="h-2.5 w-16 rounded-full bg-ink-800" />
        <div className="h-2.5 w-10 rounded-full bg-ink-800" />
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <div className="h-4 w-20 rounded-full bg-ink-800" />
        <div className="h-3 w-12 rounded-full bg-ink-800" />
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-6 w-6 rounded-full bg-ink-800" />
        <div className="h-2.5 w-24 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function CommunitiesLoading() {
  return (
    <div className="animate-pulse">
      {/* Page tabs (Communities | Frats) + Create CTA */}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          <div className="h-9 w-32 rounded-xl bg-ink-700" />
          <div className="h-9 w-24 rounded-xl bg-ink-800" />
        </div>
        <span className="flex-1" />
        <div className="h-10 w-28 shrink-0 rounded-xl bg-ink-800" />
      </div>

      {/* Trending ⇄ Dex Boost carousel (PageRailAlternator: own header +
          the 196px rail slot). */}
      <div className="mt-5">
        <div className="mb-1.5 flex items-center gap-2 px-1">
          <div className="h-5 w-5 rounded-md bg-ink-800" />
          <div className="h-3 w-32 rounded-full bg-ink-800" />
        </div>
        <div className="h-[196px] rounded-xl bg-ink-800/50" />
      </div>

      {/* Below the full-bleed carousel everything breathes with side
          cushion (the shipped page's px wrapper). */}
      <div className="px-1 sm:px-6 min-[1440px]:px-10">
        {/* ALL COMMUNITIES head */}
        <div className="mb-3.5 mt-5 flex items-center gap-2.5">
          <div className="h-3 w-36 rounded-full bg-ink-800" />
        </div>

        {/* Controls: gate pills · grid search · sort */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
            <div className="h-[34px] w-14 rounded-xl bg-ink-700" />
            <div className="h-[34px] w-28 rounded-xl bg-ink-800" />
            <div className="h-[34px] w-16 rounded-xl bg-ink-800" />
          </div>
          <div className="h-[42px] min-w-0 flex-1 rounded-xl bg-ink-800 max-sm:basis-full sm:max-w-[250px]" />
          <div className="hidden flex-1 sm:block" />
          <div className="h-[42px] w-28 shrink-0 rounded-xl bg-ink-800" />
        </div>

        {/* Grid + right rail (rail becomes an order-first horizontal
            carousel below 1080px, matching the live aside). */}
        <div className="grid items-start gap-5 min-[1080px]:gap-8 min-[1080px]:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 min-[1240px]:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-4 max-[1079px]:order-first">
            <div className="rounded-2xl border border-ink-700 bg-ink-800 p-1.5">
              <div className="mb-1 flex items-center border-b border-white/[0.06] px-2.5 pb-2 pt-1.5">
                <div className="h-3 w-28 rounded-full bg-ink-700" />
              </div>
              <div className="no-scrollbar flex gap-2 overflow-hidden p-1 pb-2 min-[1080px]:flex-col min-[1080px]:gap-1 min-[1080px]:overflow-visible min-[1080px]:p-0">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[52px] w-[232px] shrink-0 rounded-xl bg-ink-850 min-[1080px]:w-auto"
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
