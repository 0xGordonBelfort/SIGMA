// Instant fallback for /bookmarks. Next.js renders this synchronously as
// the Suspense fallback while page.tsx fetches the viewer's 50 latest
// bookmarks + author badges.
//
// Why it exists: the page is force-dynamic, so without a loading.tsx the
// sidebar click leaves the previous screen frozen until Prisma resolves.
// The real header is copied 1:1 from the page; below it, pulsing rows
// mirror PostCard's edge-to-edge (-mx-4) avatar + byline + body geometry
// so the list doesn't reflow when real posts swap in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One bookmarked-post placeholder — avatar + byline + body lines. The
 *  divider tracks PostCard's own `border-b border-ink-600` so the rule
 *  between rows doesn't visibly darken when real posts swap in. */
function PostRowSkeleton() {
  return (
    <div className="flex items-start gap-3 border-b border-ink-600 px-4 py-3">
      <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3 w-40 rounded-full bg-ink-800" />
        <div className="h-3 w-full rounded-full bg-ink-800" />
        <div className="h-3 w-2/3 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function BookmarksLoading() {
  return (
    <div>
      {/* Header — copied 1:1 from the page so it doesn't shift on swap. */}
      <h1 className="text-2xl font-bold mb-4">Bookmarks</h1>

      <div className="-mx-4 animate-pulse">
        {Array.from({ length: 6 }).map((_, i) => (
          <PostRowSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading bookmarks…</span>
    </div>
  );
}
