// Instant fallback for /video. Next.js renders this synchronously as
// the Suspense fallback while page.tsx fetches the 30 latest VIDEO and
// MIXED posts + author badges (force-dynamic Prisma reads).
//
// Why it exists: without a loading.tsx the sidebar click leaves the
// previous screen frozen until the fetch resolves. The real header is
// copied 1:1; below it, pulsing rows mirror PostCard's edge-to-edge
// (-mx-4) avatar + byline + 16:9 media geometry — every post here
// carries video, so each skeleton row gets a media block too.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One video-post placeholder — avatar + byline + a 16:9 media frame. The
 *  row divider tracks PostCard's own `border-b border-ink-600` so the rule
 *  between rows doesn't visibly darken when real posts swap in. */
function VideoPostSkeleton() {
  return (
    <div className="flex items-start gap-3 border-b border-ink-600 px-4 py-3">
      <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3 w-40 rounded-full bg-ink-800" />
        <div className="h-3 w-3/4 rounded-full bg-ink-800" />
        <div className="aspect-video w-full rounded-2xl border border-ink-700 bg-ink-900" />
      </div>
    </div>
  );
}

export default function VideoLoading() {
  return (
    <div>
      {/* Header — copied 1:1 from the page so it doesn't shift on swap. */}
      <h1 className="text-2xl font-bold mb-4">Video</h1>

      <div className="-mx-4 animate-pulse">
        {Array.from({ length: 4 }).map((_, i) => (
          <VideoPostSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading videos…</span>
    </div>
  );
}
