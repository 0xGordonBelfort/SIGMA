// Instant fallback for /c/[mint] (a token's community hub). Next.js renders
// this synchronously as the Suspense fallback while page.tsx runs its
// force-dynamic work — launch + community lookups PLUS the server-side
// token-gate check, which calls a live Solana RPC
// (getParsedTokenAccountsByOwner) for the viewer's wallet(s). On a slow or
// rate-limited public node that's seconds of dead time; without a
// loading.tsx a click on a community card freezes the previous screen for
// the whole round-trip — the same nav-freeze class fixed for /streams
// (see streams/loading.tsx).
//
// Mirrors CommunityPage's silhouette: the max-w-[1600px] container and the
// identity header (square-rounded token art + name/ticker line) so the
// chrome doesn't reflow when the real page lands, then pulsing content
// blocks.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
//
// Two screens, one of them drawn: under 1024px the phone's own, for the room
// and for the coin's page behind it.

import { PhoneWait } from "@/components/ui/PhoneWait";

export default function CommunityLoading() {
  return (
    <>
      <PhoneWait />
      <DesktopLoading />
    </>
  );
}

function DesktopLoading() {
  return (
    <div className="mx-auto max-w-[1600px] animate-pulse max-lg:hidden">
      {/* Identity header — same 48px square-rounded art + two-line title
          geometry as CommunityPage's header. */}
      <div className="mb-6 flex items-center gap-3">
        <div className="h-12 w-12 shrink-0 rounded-xl bg-ink-900 ring-1 ring-inset ring-white/10" />
        <div className="min-w-0 space-y-2">
          <div className="h-5 w-56 rounded-full bg-ink-800" />
          <div className="h-3 w-32 rounded-full bg-ink-800" />
        </div>
      </div>

      {/* Content placeholder — feed-column card blocks. */}
      <div className="space-y-4">
        <div className="h-28 w-full rounded-2xl border border-ink-700 bg-ink-900/40" />
        <div className="h-40 w-full rounded-2xl border border-ink-700 bg-ink-900/40" />
        <div className="h-40 w-full rounded-2xl border border-ink-700 bg-ink-900/40" />
      </div>

      <span className="sr-only">Loading community…</span>
    </div>
  );
}
