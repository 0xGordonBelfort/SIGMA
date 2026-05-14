"use client";

// Route-segment error boundary for /streams. Anything thrown during
// the StreamsPage server render (or during a child component's
// hydration) lands here instead of bubbling up to the host's generic
// 5xx page — that's what was producing the "XML error page" symptom
// when an upstream (Vercel/edge/whatever) wrapped the raw 500 in an
// S3-style XML envelope.
//
// We render a proper HTML error UI with a "Try again" button that
// invokes Next's `reset()` to re-attempt the segment. Doesn't depend
// on any data, doesn't make further fetches — purely client-side, so
// it's guaranteed to render no matter what failed upstream.

import { useEffect } from "react";

export default function StreamsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log to the browser console so we capture the failure even when
    // it didn't surface a usable server-side log.
    console.error("[/streams] segment error:", error);
  }, [error]);

  return (
    <div className="max-w-xl mx-auto py-12 px-4">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-400/5 p-6">
        <h1 className="text-2xl font-bold text-white mb-2">
          Live streams couldn&apos;t load
        </h1>
        <p className="text-sm text-ink-300 mb-4">
          Something went wrong while loading this page. The team has
          been notified — please try again in a moment.
        </p>
        {error.digest && (
          <p className="text-[11px] text-ink-500 mb-4 font-mono">
            ref: {error.digest}
          </p>
        )}
        <button
          type="button"
          onClick={reset}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-white text-white font-bold text-sm hover:bg-white hover:text-black transition"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
