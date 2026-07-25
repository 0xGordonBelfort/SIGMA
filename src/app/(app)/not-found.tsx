// Group-wide 404 for every route under (app). Catches every notFound()
// from a child segment — unknown profile, deleted post, unknown mint,
// missing listing/auction/thread — and renders a proper in-app page
// (inside the shared AppShell chrome from (app)/layout.tsx) instead of
// Next's bare default 404, which has no nav and no way back in.
//
// Visual grammar copied from the sibling (app)/error.tsx boundary so
// the two "something's off" surfaces read as one system.

import Link from "next/link";

export default function AppGroupNotFound() {
  return (
    <div className="max-w-xl mx-auto py-12 px-4">
      <div className="rounded-2xl border border-amber-400/40 bg-amber-400/5 p-6">
        <h1 className="text-2xl font-bold text-white mb-2">Page not found</h1>
        <p className="text-sm text-ink-300 mb-4">
          This page doesn&apos;t exist — the link may be stale, or whatever it
          pointed at was deleted or renamed.
        </p>
        <div className="flex items-center gap-2">
          <Link
            href="/feed"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-white text-white font-bold text-sm hover:bg-white hover:text-black transition"
          >
            Back to feed
          </Link>
        </div>
      </div>
    </div>
  );
}
