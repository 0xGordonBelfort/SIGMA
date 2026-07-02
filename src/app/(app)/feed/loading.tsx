// Instant fallback for /feed (the For You home feed). Next.js renders this
// synchronously as the Suspense fallback while the server component
// (page.tsx → buildForYouPage) runs the ranked-feed builder — materialized
// scores + per-viewer boosts + discovery injection, all force-dynamic.
// Without a loading.tsx the router has nothing to commit on a sidebar
// click, so the PREVIOUS screen sits frozen until scoring resolves.
//
// The tab chrome is copied 1:1 from FeedTabs (mobile fixed bar + desktop
// three-column strip, "For you" active — the tab the server always hands
// back first) so nothing shifts when the real page swaps in. Beneath it,
// pulsing PostCard-silhouette rows (h-10 avatar + text lines + action row,
// one with a media block) match the real column's geometry.
//
// Pure presentational JSX, no client JS — ships in the initial chunk.

/** One post placeholder — mirrors PostCard's outer geometry (border-b
 *  divider, px-4 py-3, h-10 avatar + flex-1 text column) so the column
 *  doesn't reflow when real posts replace it. */
function PostSkeleton({ media = false }: { media?: boolean }) {
  return (
    <div className="border-b border-ink-600 px-4 py-3">
      <div className="flex gap-3">
        <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="h-3 w-24 rounded-full bg-ink-800" />
            <div className="h-3 w-16 rounded-full bg-ink-800" />
          </div>
          <div className="mt-2.5 space-y-2">
            <div className="h-3 w-full rounded-full bg-ink-800" />
            <div className="h-3 w-2/3 rounded-full bg-ink-800" />
          </div>
          {media && (
            <div className="mt-3 aspect-video rounded-xl border border-ink-600 bg-ink-800/60" />
          )}
          {/* Action row — reply / repost / like / views ghosts. */}
          <div className="mt-3 flex items-center gap-8">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-4 w-9 rounded-full bg-ink-800" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Static (non-interactive) stand-in for FeedTabs' TabButton — same h-14
 *  cell + underline-pill treatment so the strip is pixel-identical. */
function TabGhost({ active, label }: { active?: boolean; label: string }) {
  return (
    <div
      className={
        active
          ? "relative flex h-14 items-center justify-center text-sm font-bold text-white"
          : "flex h-14 items-center justify-center text-sm font-bold text-ink-400"
      }
    >
      {label}
      {active && (
        <span className="absolute bottom-0 left-1/2 h-1 w-14 -translate-x-1/2 rounded-full bg-white" />
      )}
    </div>
  );
}

export default function FeedLoading() {
  return (
    <div>
      {/* ── Mobile fixed header: logo slot + the three tabs, copied from
          FeedTabs so the bar doesn't jump when the client takes over. ── */}
      <div className="lg:hidden fixed top-0 inset-x-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600 h-14 flex items-stretch">
        <div className="ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center self-center rounded-2xl">
          <div className="h-[26px] w-[26px] rounded-md bg-ink-800" />
        </div>
        <div className="flex-1 grid grid-cols-3">
          <TabGhost active label="For you" />
          <TabGhost label="Following" />
          <TabGhost label="Clips" />
        </div>
      </div>

      {/* ── Desktop tab strip — same minimal underline treatment. ── */}
      <div className="hidden lg:grid grid-cols-3 border-b border-ink-600 -mx-4">
        <TabGhost active label="For you" />
        <TabGhost label="Following" />
        <TabGhost label="Clips" />
      </div>

      {/* ── Post column — edge-to-edge like the real list (-mx-4). ── */}
      <div className="-mx-4 animate-pulse">
        <PostSkeleton />
        <PostSkeleton media />
        <PostSkeleton />
        <PostSkeleton media />
        <PostSkeleton />
      </div>

      <span className="sr-only">Loading your feed…</span>
    </div>
  );
}
