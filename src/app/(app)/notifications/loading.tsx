// Instant fallback for /notifications. Next.js renders this synchronously
// as the Suspense fallback while page.tsx fetches the latest 50 rows and
// marks unreads as read.
//
// Why it exists: the page is force-dynamic, so without a loading.tsx the
// bell click leaves the previous screen frozen until Prisma resolves.
// The real header chrome is copied 1:1 from the page (Bell + title) so it
// stays pinned when content swaps in; below it, pulsing list rows mirror
// NotificationRow's icon + 36px rounded-xl avatar + two-line text geometry
// inside the same rounded-2xl bordered card.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { Bell } from "lucide-react";

/** One notification-row placeholder — icon slot + avatar + text lines. */
function RowSkeleton() {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <div className="mt-0.5 h-5 w-5 rounded-full bg-ink-800" />
      <div className="h-9 w-9 shrink-0 rounded-xl bg-ink-800" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3.5 w-3/4 rounded-full bg-ink-800" />
        <div className="h-3 w-1/2 rounded-full bg-ink-800" />
        <div className="h-2.5 w-14 rounded-full bg-ink-800" />
      </div>
    </div>
  );
}

export default function NotificationsLoading() {
  return (
    <div className="space-y-1">
      {/* Header — copied 1:1 from the page so it doesn't shift on swap. */}
      <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2 mb-6">
        <Bell size={26} /> Notifications
      </h1>

      <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden animate-pulse">
        {Array.from({ length: 8 }).map((_, i) => (
          <RowSkeleton key={i} />
        ))}
      </div>

      <span className="sr-only">Loading notifications…</span>
    </div>
  );
}
