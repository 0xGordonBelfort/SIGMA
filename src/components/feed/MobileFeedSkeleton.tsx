"use client";

// Skeleton placeholders for the mobile-only For You feed. Mirrors the
// dimensions of MobileFeedCard so the page doesn't reflow when real
// posts replace the skeletons. Pulses with `animate-pulse` so the
// loading state feels live rather than frozen.
//
// Wrapped in `lg:hidden` by callers — desktop's PostCard list shows
// the existing inline `<Loader2 />` spinner instead.

interface SkeletonProps {
  /** How many skeleton cards to render. Two is enough to fill a phone
   *  viewport during the initial paint without burning DOM nodes. */
  count?: number;
}

export function MobileFeedSkeleton({ count = 2 }: SkeletonProps) {
  return (
    <div className="lg:hidden">
      {Array.from({ length: count }).map((_, i) => (
        <article
          key={i}
          className="relative w-full bg-ink-900 border-b border-ink-800 animate-pulse"
        >
          {/* Media block placeholder — same 78vh as the real card */}
          <div
            className="relative w-full bg-ink-900"
            style={{ height: "78vh" }}
          >
            {/* Author chip overlay */}
            <div className="absolute top-3 left-4 flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-ink-800" />
              <div className="h-3 w-24 rounded-full bg-ink-800" />
            </div>
          </div>

          {/* Engagement strip placeholder */}
          <div className="px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-5 w-12 rounded-full bg-ink-800" />
              <div className="h-5 w-10 rounded-full bg-ink-800" />
              <div className="h-5 w-10 rounded-full bg-ink-800" />
            </div>
            <div className="h-5 w-12 rounded-full bg-ink-800" />
          </div>

          {/* Caption placeholder */}
          <div className="px-4 pb-4 space-y-2">
            <div className="h-3 w-3/4 rounded-full bg-ink-800" />
            <div className="h-3 w-1/2 rounded-full bg-ink-800" />
          </div>
        </article>
      ))}
    </div>
  );
}
