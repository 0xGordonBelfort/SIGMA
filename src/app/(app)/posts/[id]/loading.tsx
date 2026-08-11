// Instant fallback for /posts/[id] (post detail). Next.js renders this
// synchronously as the Suspense fallback while page.tsx fetches the
// main post + up to 200 shaped replies (force-dynamic Prisma reads).
//
// Why it exists: without a loading.tsx a click on a post leaves the
// feed frozen until both queries resolve. The sticky header (back arrow
// + "Post" label) is copied 1:1 from the page — the arrow stays a real
// link so an eager click still returns to /feed — and pulsing rows
// below mirror PostCard's avatar + byline + body geometry for the main
// post and its comment thread so nothing reflows on swap.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** One comment placeholder — avatar + byline + body lines. */
function CommentSkeleton() {
  return (
    <div className="flex items-start gap-3 border-b border-ink-700 px-4 py-3">
      <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3 w-40 rounded-full bg-ink-800" />
        <div className="h-3 w-full rounded-full bg-ink-800" />
        <div className="h-3 w-1/2 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function PostDetailLoading() {
  return (
    <div className="-mx-4">
      {/* ── Sticky header: copied 1:1 from the page so it stays pinned
          in place when the real post replaces this (top-14 below lg clears
          the opaque h-14 MobileTopBar — see page.tsx). ── */}
      <header className="sticky top-14 lg:top-0 z-10 bg-black/90 backdrop-blur border-b border-ink-600 px-3 h-14 flex items-center gap-3">
        <Link
          href="/feed"
          className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        <h1 className="font-bold text-base">Post</h1>
      </header>

      <div className="animate-pulse">
        {/* Main post — taller than a comment: full byline + body + a
            media frame + the action bar's height. */}
        <div className="flex items-start gap-3 border-b border-ink-700 px-4 py-3">
          <div className="h-10 w-10 shrink-0 rounded-full bg-ink-800" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-44 rounded-full bg-ink-800" />
            <div className="h-3 w-full rounded-full bg-ink-800" />
            <div className="h-3 w-5/6 rounded-full bg-ink-800" />
            <div className="aspect-video w-full rounded-2xl border border-ink-700 bg-ink-900" />
            <div className="h-3 w-2/3 rounded-full bg-ink-800" />
          </div>
        </div>

        {/* Comment thread. */}
        {Array.from({ length: 4 }).map((_, i) => (
          <CommentSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading post…</span>
    </div>
  );
}
