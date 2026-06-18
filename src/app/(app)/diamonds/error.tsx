"use client";

// Route-segment error boundary for /diamonds — mirrors the /streams boundary so a
// failed server render lands on a proper HTML retry UI instead of a generic 5xx
// page. No data, no fetches — purely client-side, guaranteed to render.
import { useEffect } from "react";

export default function DiamondsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[/diamonds] segment error:", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-400/5 p-6">
        <h1 className="mb-2 text-2xl font-bold text-white">
          The Diamond Exchange couldn&apos;t load
        </h1>
        <p className="mb-4 text-sm text-ink-300">
          Something went wrong while loading this page. The team has been
          notified — please try again in a moment.
        </p>
        {error.digest && (
          <p className="mb-4 font-mono text-[11px] text-ink-500">
            ref: {error.digest}
          </p>
        )}
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-white px-4 text-sm font-bold text-white transition hover:bg-white hover:text-black"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
