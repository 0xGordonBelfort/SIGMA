// Root 404 — catches unknown URLs OUTSIDE the (app) route group (the
// signed-in group ships its own (app)/not-found.tsx with the AppShell
// chrome). Renders inside the root layout (ink-900 canvas) instead of
// Next's bare default 404 so a stale public link still lands somewhere
// branded with a way back in.
//
// Visual grammar copied from the (app)/error.tsx boundary card.

import Link from "next/link";

export default function RootNotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="max-w-xl w-full">
        <div className="rounded-2xl border border-amber-400/40 bg-amber-400/5 p-6">
          <h1 className="text-2xl font-bold text-white mb-2">Page not found</h1>
          <p className="text-sm text-ink-300 mb-4">
            This page doesn&apos;t exist — the link may be stale, or whatever it
            pointed at was deleted or renamed.
          </p>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-white text-white font-bold text-sm hover:bg-white hover:text-black transition"
            >
              Back to Sigma
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
