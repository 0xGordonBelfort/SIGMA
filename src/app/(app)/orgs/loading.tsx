// Instant fallback for /orgs. Next.js renders this synchronously as
// the Suspense fallback while page.tsx loads the viewer's owned orgs +
// active memberships (force-dynamic Prisma reads).
//
// Why it exists: without a loading.tsx the sidebar click leaves the
// previous screen frozen until the queries resolve. The header row
// (title + New pill) is copied 1:1 from the page — the pill stays a
// real link so an eager click still lands on /orgs/new — and pulsing
// rows below mirror the org Card geometry (badge tile + name + meta)
// so the list doesn't reflow when real orgs swap in.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import Link from "next/link";
import { Plus } from "lucide-react";

/** One org-row placeholder — badge tile + name/meta lines in a Card shell. */
function OrgRowSkeleton() {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 p-4 flex items-center gap-3">
      <div className="w-8 h-8 shrink-0 rounded-md bg-ink-700" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3.5 w-40 rounded-full bg-ink-800" />
        <div className="h-2.5 w-24 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function OrgsLoading() {
  return (
    <div>
      {/* ── Header: copied 1:1 from the page so it doesn't shift. ── */}
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-2xl font-bold">Organizations</h1>
        <Link
          href="/orgs/new"
          className="bg-white text-black px-4 h-10 inline-flex items-center rounded-full font-semibold text-sm gap-1.5 hover:bg-ink-200 transition"
        >
          <Plus size={14} /> New
        </Link>
      </div>

      <div className="animate-pulse">
        {/* Price tagline placeholder — one short line where
            OrgsPriceTagline renders. */}
        <div className="h-3 w-64 rounded-full bg-ink-800 mb-6" />

        <h2 className="text-sm font-bold text-ink-300 mb-2">You own</h2>
        <div className="space-y-2 mb-8">
          {Array.from({ length: 2 }).map((_, i) => (
            <OrgRowSkeleton key={i} />
          ))}
        </div>

        <div className="h-4 w-36 rounded-full bg-ink-800 mb-2" />
        <div className="space-y-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <OrgRowSkeleton key={i} />
          ))}
        </div>
      </div>

      <span className="sr-only">Loading organizations…</span>
    </div>
  );
}
