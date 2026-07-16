// Instant fallback for /communities while the server loads the directory, so
// the sidebar click commits immediately instead of freezing the prior page
// (same rationale as diamonds/streams loading.tsx). Chrome mirrors the v9
// CommunitiesView (header/eyebrow, trending rail, controls, 1:1-art grid +
// right rail) to avoid layout shift. Pure presentational JSX.

function CardSkeleton() {
  return (
    <div className="min-w-0">
      <div className="aspect-square rounded-xl border border-ink-700 bg-ink-800" />
      <div className="mt-2.5 h-3 w-28 rounded-full bg-ink-700" />
      <div className="mt-3 flex items-center gap-2.5">
        <div className="h-10 w-10 rounded-lg bg-ink-800" />
        <div className="flex-1">
          <div className="h-2.5 w-20 rounded-full bg-ink-800" />
          <div className="mt-1.5 h-2 w-24 rounded-full bg-ink-800" />
        </div>
      </div>
      <div className="mt-3 h-2.5 w-full rounded-full bg-ink-800" />
    </div>
  );
}

export default function CommunitiesLoading() {
  return (
    <div className="mx-auto max-w-[1440px]">
      {/* Header */}
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="h-3 w-44 rounded-full bg-ink-800" />
          <h1 className="mt-3 text-[26px] font-extrabold tracking-tight text-white">
            Communities
          </h1>
          <div className="mt-2 h-3 w-72 rounded-full bg-ink-800" />
        </div>
        <div className="h-11 w-full rounded-xl bg-ink-800 sm:w-[250px]" />
      </div>

      {/* Trending rail */}
      <div className="mb-3.5 mt-6 flex items-center justify-between">
        <div className="h-3 w-36 rounded-full bg-ink-800" />
        <div className="flex gap-1.5">
          <div className="h-[34px] w-[34px] rounded-[10px] bg-ink-800" />
          <div className="h-[34px] w-[34px] rounded-[10px] bg-ink-800" />
        </div>
      </div>
      <div className="no-scrollbar flex animate-pulse gap-3.5 overflow-hidden px-1 pb-4 pt-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-[200px] w-[200px] shrink-0 rounded-xl border border-ink-700 bg-ink-800"
          />
        ))}
      </div>

      {/* Controls */}
      <div className="mb-4 mt-5 flex items-center gap-3">
        <div className="h-11 w-64 rounded-2xl bg-ink-850" />
        <div className="flex-1" />
        <div className="h-[42px] w-32 rounded-xl bg-ink-800" />
      </div>

      {/* Grid + right rail */}
      <div className="grid animate-pulse items-start gap-5 min-[1080px]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4 gap-y-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
        <div className="flex flex-col gap-4 max-[1079px]:hidden">
          <div className="h-64 rounded-2xl border border-ink-700 bg-ink-800" />
          <div className="h-64 rounded-2xl border border-ink-700 bg-ink-800" />
        </div>
      </div>
    </div>
  );
}
