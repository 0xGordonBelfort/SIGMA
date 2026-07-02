// Instant fallback for /clips. Next.js renders this synchronously as
// the Suspense fallback while page.tsx reads the 30 most-viewed clips
// from Prisma (force-dynamic, so nothing is cached at build time).
//
// Why it exists: without a loading.tsx the previous screen sits frozen
// on a sidebar click until the DB read resolves. The header (icon tile
// + title + blurb) is static copy from the page, reproduced 1:1 so it
// doesn't shift; the explainer cards and the portrait snap-feed frame
// below pulse in place with the same geometry (max-w-[420px] centered,
// h-[min(82vh,820px)]) so the layout doesn't reflow on swap.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Film } from "lucide-react";

export default function ClipsLoading() {
  return (
    <div className="space-y-8">
      {/* ── Header: copied 1:1 from the page (all static copy). ── */}
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <Film size={18} className="text-white" />
          </span>
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Clips</h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          Short-form video is currently the most viral content format
          online. Clips between 7–15 seconds long get the highest
          completion rates and are shared significantly more than longer
          videos.
        </p>
      </header>

      <div className="space-y-8 animate-pulse">
        {/* Explainer cards — "Right now you can" + the Atlas teaser. */}
        <div className="h-44 rounded-2xl border border-ink-600 bg-ink-900" />
        <div className="h-32 rounded-2xl border border-ink-600 bg-ink-900" />

        {/* Divider — anchors the line between explainer and feed. */}
        <div className="border-t border-ink-700" />

        {/* Feed frame — same centered portrait viewport ClipsFeed uses. */}
        <section>
          <div className="h-4 w-28 rounded-full bg-ink-800 mb-3" />
          <div className="relative w-full max-w-[420px] mx-auto rounded-2xl border border-ink-700 bg-ink-900 h-[min(82vh,820px)]" />
        </section>
      </div>

      <span className="sr-only">Loading clips…</span>
    </div>
  );
}
