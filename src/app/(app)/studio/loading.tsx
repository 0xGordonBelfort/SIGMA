// Instant fallback for /studio (Creator Studio). Next.js renders this
// synchronously as the Suspense fallback while page.tsx fans out six
// Prisma calls (stream/post counts, payout + super-chat aggregations,
// recent super chats).
//
// Why it exists: the page is force-dynamic, so without a loading.tsx
// the sidebar click leaves the previous screen frozen until the whole
// fan-out resolves. The real header is copied 1:1; pulsing blocks below
// mirror the 2x2 stat-card grid, the Recent Super Chats list, the
// logged-in strip, and the quick-action grid so nothing reflows on swap.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

/** One stat-card placeholder — big number + label, Card-shell geometry. */
function StatCardSkeleton() {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 p-4 space-y-2">
      <div className="h-8 w-20 rounded-full bg-ink-800" />
      <div className="h-3 w-32 rounded-full bg-ink-800" />
    </div>
  );
}

/** One super-chat row placeholder — avatar tile + sender/stream lines. */
function SuperChatRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="h-8 w-8 shrink-0 rounded-xl bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3 w-28 rounded-full bg-ink-800" />
        <div className="h-2.5 w-44 rounded-full bg-ink-800" />
      </div>
      <div className="h-3 w-14 shrink-0 rounded-full bg-ink-800" />
    </div>
  );
}

export default function StudioLoading() {
  return (
    <div>
      {/* ── Header: copied 1:1 from the page so it doesn't shift. ── */}
      <h1 className="text-2xl font-bold mb-2">Creator Studio</h1>
      <p className="text-sm text-ink-400 mb-6">
        Tools for creators on Sigma — go live, post, and track your earnings.
      </p>

      <div className="animate-pulse">
        {/* Stat cards — streams / posts / affiliate / super-chat payouts. */}
        <div className="grid sm:grid-cols-2 gap-3 mb-8">
          {Array.from({ length: 4 }).map((_, i) => (
            <StatCardSkeleton key={i} />
          ))}
        </div>

        {/* Recent Super Chats — section label + divided list shell. */}
        <div className="mb-8">
          <div className="h-4 w-44 rounded-full bg-ink-800 mb-3" />
          <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden">
            {Array.from({ length: 4 }).map((_, i) => (
              <SuperChatRowSkeleton key={i} />
            ))}
          </div>
        </div>

        {/* Logged-in-as strip. */}
        <div className="rounded-2xl border border-ink-600 bg-ink-900/40 p-4 mb-6">
          <div className="h-3 w-64 rounded-full bg-ink-800" />
        </div>

        {/* Quick actions — go live / compose / past streams / affiliate. */}
        <div className="grid sm:grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-ink-600 bg-ink-900/40 p-4 space-y-2"
            >
              <div className="h-5 w-5 rounded-md bg-ink-800" />
              <div className="h-3.5 w-28 rounded-full bg-ink-800" />
              <div className="h-3 w-40 rounded-full bg-ink-800" />
            </div>
          ))}
        </div>
      </div>

      <span className="sr-only">Loading Creator Studio…</span>
    </div>
  );
}
