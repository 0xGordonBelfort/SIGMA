// Instant fallback for /profile/[username]. Next.js renders this
// synchronously as the Suspense fallback while page.tsx runs its big
// Promise.all (follow counts, posts page, badges, mutuals, points…).
//
// Why it exists: the profile page is force-dynamic, so without a
// loading.tsx a click on any @handle leaves the PREVIOUS screen frozen
// until every Prisma query resolves. This skeleton commits instantly and
// mirrors the real silhouette 1:1 — ProfileBanner's aspect-[3/1] banner +
// overlapping 96px rounded-2xl avatar, the name/actions row, the metric
// line, then ProfileTabs' h-12 five-column bar over pulsing post rows —
// so nothing reflows when the real page swaps in.
//
// There is no [username]/layout.tsx, so this single boundary also covers
// the sub-pages (followers / following / referrals / streams) — checked;
// they share the same top-of-profile silhouette closely enough.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One post-row placeholder — mirrors PostCard's avatar + byline + body
 *  geometry so the timeline doesn't jump when real posts arrive. */
function PostRowSkeleton() {
  return (
    <div className="flex items-start gap-3 border-b border-ink-700 px-4 py-3">
      <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3 w-40 rounded-full bg-ink-800" />
        <div className="h-3 w-full rounded-full bg-ink-800" />
        <div className="h-3 w-2/3 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function ProfileLoading() {
  return (
    // `-mx-4` matches the page wrapper so the banner runs edge-to-edge.
    <div className="-mx-4 animate-pulse">
      {/* ── Banner + overlapping avatar — same geometry as ProfileBanner
          (aspect-[3/1] banner, 96px rounded-2xl avatar ring). ── */}
      <div className="relative">
        <div className="w-full aspect-[3/1] bg-ink-800" />
        <div className="px-4 -mt-12 sm:-mt-16 relative">
          <div className="inline-block ring-4 ring-black rounded-2xl">
            <div className="h-24 w-24 rounded-2xl bg-ink-700" />
          </div>
        </div>
      </div>

      {/* ── Identity row — display name + @handle on the left, the
          Edit profile / Follow button cluster on the right. ── */}
      <div className="px-4 mt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="h-5 w-44 rounded-full bg-ink-800" />
            <div className="h-3.5 w-28 rounded-full bg-ink-800" />
          </div>
          <div className="h-8 w-24 shrink-0 rounded-full bg-ink-800" />
        </div>

        {/* Bio lines. */}
        <div className="mt-4 space-y-2">
          <div className="h-3.5 w-full rounded-full bg-ink-800" />
          <div className="h-3.5 w-3/4 rounded-full bg-ink-800" />
        </div>

        {/* Joined date + meta row (website / wallet / PTS pill). */}
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="h-3.5 w-28 rounded-full bg-ink-800" />
          <div className="h-3.5 w-20 rounded-full bg-ink-800" />
          <div className="h-3.5 w-20 rounded-full bg-ink-800" />
          <div className="h-3.5 w-16 rounded-full bg-ink-800" />
        </div>

        {/* Stats row — mirrors the five wallet-style stat tiles. */}
        <div className="mt-4 grid grid-cols-5 gap-1.5 sm:gap-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-[54px] rounded-xl border border-ink-700/70 bg-ink-800 sm:h-[64px]"
            />
          ))}
        </div>
      </div>

      {/* ── Tabs bar — same h-12 five-column strip as ProfileTabs. ── */}
      <div className="border-t border-ink-600 mt-4">
        <div className="grid grid-cols-5 border-b border-ink-600">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex h-12 items-center justify-center">
              <div className="h-3 w-12 rounded-full bg-ink-800" />
            </div>
          ))}
        </div>

        {/* Timeline placeholder rows. */}
        {Array.from({ length: 5 }).map((_, i) => (
          <PostRowSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading profile…</span>
    </div>
  );
}
