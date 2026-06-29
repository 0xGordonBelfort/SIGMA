// Instant fallback for /communities while the server loads the directory, so
// the sidebar click commits immediately instead of freezing the prior page
// (same rationale as diamonds/streams loading.tsx). Header chrome mirrors
// CommunitiesView to avoid layout shift. Pure presentational JSX.

function CardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">
      <div className="h-16 bg-ink-900" />
      <div className="px-3 pb-3">
        <div className="-mt-6 h-12 w-12 rounded-xl bg-ink-850 ring-2 ring-ink-800" />
        <div className="mt-3 h-3 w-24 rounded-full bg-ink-700" />
        <div className="mt-2 h-2.5 w-12 rounded-full bg-ink-800" />
        <div className="mt-3 h-2.5 w-20 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function CommunitiesLoading() {
  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-extrabold text-white">Communities</h1>
        <div className="flex items-center gap-2">
          <div className="h-11 w-full rounded-xl bg-ink-800 sm:w-64" />
          <div className="h-11 w-32 rounded-xl bg-ink-800" />
        </div>
      </div>
      <div className="mb-6 h-11 w-56 rounded-2xl bg-ink-850" />
      <div className="grid animate-pulse grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
