"use client";

// Group-wide error boundary for every route under (app). Catches any
// uncaught error from a child segment that doesn't have its own
// `error.tsx` and renders a proper HTML error UI — so users never see
// the raw upstream XML / 5xx page that was leaking through before.
//
// Individual segments (e.g. /streams) can still ship their own
// `error.tsx` to override this with a more contextual UI.

import { useEffect } from "react";

export default function AppGroupError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[(app) group] segment error:", error);
  }, [error]);

  return (
    <div className="max-w-xl mx-auto py-12 px-4">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-400/5 p-6">
        <h1 className="text-2xl font-bold text-white mb-2">
          Something went wrong
        </h1>
        <p className="text-sm text-ink-300 mb-4">
          This page hit an unexpected error. Try again, or head back
          to the feed.
        </p>
        {error.digest && (
          <p className="text-[11px] text-ink-500 mb-4 font-mono">
            ref: {error.digest}
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-white text-white font-bold text-sm hover:bg-white hover:text-black transition"
          >
            Try again
          </button>
          <a
            href="/feed"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl text-ink-300 hover:text-white transition text-sm"
          >
            Back to feed
          </a>
        </div>
      </div>
    </div>
  );
}
