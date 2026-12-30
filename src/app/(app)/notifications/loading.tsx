// Instant fallback for /notifications. Next.js renders this synchronously as
// the Suspense fallback while page.tsx fetches rows + marks unreads read.
//
// The header chrome (green glyph tile + wordmark) is copied 1:1 from the page
// so it stays pinned when content swaps in; below it, a group label + a
// rounded-2xl bordered card of pulsing rows mirror the real
// NotificationRow geometry (tinted tile + 38px avatar + two text lines).
import { Bell } from "lucide-react";
import { AlertsWaiting } from "@/components/alerts/phone/AlertsWaiting";

function RowSkeleton() {
  return (
    <div className="flex items-start gap-3 px-4 py-3.5">
      <div className="mt-0.5 h-9 w-9 shrink-0 rounded-2xl bg-ink-700/70" />
      <div className="h-[38px] w-[38px] shrink-0 rounded-xl bg-ink-700/70" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3.5 w-3/4 rounded-full bg-ink-700/70" />
        <div className="h-3 w-1/2 rounded-full bg-ink-700/70" />
        <div className="h-2.5 w-14 rounded-full bg-ink-700/70" />
      </div>
    </div>
  );
}

export default function NotificationsLoading() {
  return (
    <AlertsWaiting>
      <DesktopWaiting />
    </AlertsWaiting>
  );
}

function DesktopWaiting() {
  return (
    <div className="mx-auto max-w-[680px]">
      {/* Header — copied 1:1 from the page so it doesn't shift on swap. */}
      <div className="mb-6 flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-2xl bg-green-400/15 text-green-300">
          <Bell size={19} />
        </span>
        <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
          Notifications
        </h1>
      </div>

      <div className="mb-2 h-2.5 w-16 rounded-full bg-ink-800" />
      <div className="overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-800 animate-pulse">
        <div className="divide-y divide-ink-700/60">
          {Array.from({ length: 8 }).map((_, i) => (
            <RowSkeleton key={i} />
          ))}
        </div>
      </div>

      <span className="sr-only">Loading notifications…</span>
    </div>
  );
}
