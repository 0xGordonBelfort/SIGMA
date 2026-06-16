"use client";

// Pump.Max — Max Feed.
//
// TikTok-style vertical scroll. Each PumpMaxCard fills the visible
// viewport area (between the fixed top bar and the bottom of the
// screen) and uses CSS scroll-snap so a swipe-up jumps cleanly to
// the next launch.
//
// Layout strategy (this is the meaningful part):
//   • MOBILE: the feed breaks out of AppShell's center-column box
//     entirely. We `fixed top-[64px] inset-x-0 bottom-0` so the
//     graphic fills the full screen height under the fixed top bar.
//     BottomMobileNav self-suppresses on /pump-max (see
//     BottomMobileNav.tsx) so there's no bottom strip eating into
//     the viewport.
//   • DESKTOP (lg+): the feed reverts to its phone-shaped column
//     inside AppShell's centered layout — same posture as before so
//     the desktop view still reads as "preview a phone". The card
//     fills the column height between the page header and the
//     bottom of the visible viewport.
//
// Per-card chrome (LIVE pill, 🔥 FAB, Contribute/Trade CTA) lives
// inside `PumpMaxCard` itself — this component is just the scroller.
// Scrollbar is hidden via the `pump-max-feed` class in globals.css
// (covers WebKit + Firefox + IE) so the feed reads as a media
// surface, not a document.

import type { PumpMaxFeedEntry } from "@/lib/pump-max";
import { PumpMaxCard } from "./PumpMaxCard";

export function MaxFeed({ launches }: { launches: PumpMaxFeedEntry[] }) {
  if (!launches.length) {
    return (
      <div className="rounded-2xl border border-ink-600 bg-ink-900/40 p-10 text-center text-ink-400">
        No launches yet — be the first to ship one.
      </div>
    );
  }

  return (
    // Container.
    //
    // MOBILE:  fixed full-bleed under the top bar — the snap surface
    //          fills the entire viewport so cards feel like media,
    //          not a document.
    //
    // DESKTOP: lives inside AppShell's main column. The column itself
    //          stretches to the full screen height (the left and right
    //          sidebars are sticky h-screen, and the parent layout has
    //          `min-h-screen flex` so the column gets stretched too),
    //          but previously this wrapper only filled `100dvh - 100px`,
    //          which left a noticeable black gap at the bottom on tall
    //          monitors.
    //          The fix: make this wrapper own the entire visible
    //          column height (100dvh − the AppShell main's pt-4/pb-6 =
    //          40px), and use flex centering so the snap-scroll
    //          surface (still capped at 100dvh − 100px so the card
    //          itself doesn't grow taller and pull the meme art with
    //          it) sits vertically centered inside it. The remaining
    //          ~60px gets split evenly above/below the card, so the
    //          spacing reads balanced — no more empty bar at the
    //          bottom.
    <div
      className="
        fixed top-[64px] inset-x-0 bottom-0 z-30
        lg:static lg:top-auto lg:bottom-auto lg:inset-x-auto lg:z-auto
        lg:-mx-4
        lg:flex lg:flex-col lg:justify-center
        lg:min-h-[calc(100dvh-2.5rem)]
      "
    >
      {/* The actual snap-scroll surface. On mobile fills the parent
          (full-bleed). On desktop pinned to its existing height —
          we DO NOT stretch it, because that would scale the meme
          graphic via object-cover. The wrapper above grows instead,
          and flex centers this child within it. */}
      <div
        className="
          pump-max-feed
          h-full w-full
          lg:h-[calc(100dvh-100px)] lg:min-h-[500px]
          overflow-y-auto overscroll-contain
          snap-y snap-mandatory
          bg-ink-900
          lg:rounded-2xl
        "
        style={{
          // Firefox + IE/Edge legacy. WebKit handled in globals.css
          // via the .pump-max-feed::-webkit-scrollbar rule.
          scrollbarWidth: "none",
          msOverflowStyle: "none",
        }}
      >
        {launches.map((launch) => (
          <PumpMaxCard key={launch.id} launch={launch} />
        ))}
      </div>
    </div>
  );
}
