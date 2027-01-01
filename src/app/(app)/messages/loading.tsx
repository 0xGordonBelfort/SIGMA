// Instant fallback for /messages (and /messages/[id]). Next.js renders
// this synchronously as the Suspense fallback while the page runs its
// Prisma fetches.
//
// Why it exists: the message routes are force-dynamic, so without a
// loading.tsx a route transition freezes the previous screen until the
// fetch resolves. The 3-column shell itself lives in MessagesColumns
// (a client component with MessagesSidebar), so it paints instantly and
// stays put — this fallback only fills the layout's children slot, i.e.
// the right-hand column. A phone has the conversation it opens there, with
// its messages still to come (ThreadWaiting).
//
// This single loading.tsx covers BOTH message routes, and the /messages
// index — the more common landing — renders MessagesEmptyState (a clean
// centered "Start a conversation" empty state), NOT a conversation. So we
// mirror that empty silhouette: the centered icon tile + heading + subtext
// + action-button placeholders. A chat-bubble skeleton would misrepresent
// the index (the thread layout is only right for /messages/[id], which has
// no fallback of its own, so a neutral centered placeholder reads cleanly
// there too).
//
// Pure presentational JSX, no async work — ships in the initial chunk.
import { ThreadWaiting } from "@/components/messages/phone/ThreadWaiting";

export default function MessagesLoading() {
  return (
    <ThreadWaiting>
      <DesktopWaiting />
    </ThreadWaiting>
  );
}

function DesktopWaiting() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center animate-pulse">
      {/* Icon tile — same 96×96 rounded-[18px] square as MessagesEmptyState. */}
      <div className="mb-5 h-24 w-24 rounded-[18px] bg-green-500/10 ring-1 ring-inset ring-green-400/25" />
      {/* Heading placeholder — sized to the "Start a conversation" line. */}
      <div className="h-6 w-56 rounded-full bg-ink-800" />
      {/* Two-line subtext placeholder. */}
      <div className="mt-3 h-3 w-72 max-w-full rounded-full bg-ink-800" />
      <div className="mt-2 h-3 w-52 max-w-full rounded-full bg-ink-800" />
      {/* Action-button placeholder — same h-10 rounded-full pill. */}
      <div className="mt-5 h-10 w-36 rounded-full bg-ink-800" />

      <span className="sr-only">Loading messages…</span>
    </div>
  );
}
