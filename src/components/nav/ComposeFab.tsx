"use client";

// Global compose button. Floats fixed at the bottom-right corner of the
// viewport on every screen so creators can start a post from anywhere.
//
// Self-suppresses inside live rooms (`/streams/<id>`) — the room's own
// action bar owns the bottom edge there, and the Σ Super Chat FAB is the
// only floating affordance we want competing for the corner.
//
// Mobile: sits above the BottomMobileNav (which is h-14 / 56px tall) with a
// generous gap so a thumb tap can't accidentally collide with the nav. The
// nav doesn't render on lg+ so we can hug the bottom edge there.
//
// Glyph: a capital Greek Σ — visually paired with the Super Chat FAB
// (which uses the same Σ glyph in green-on-black) so the bottom-right
// pair reads as the same brand mark in inverse colorways. We keep the
// strict B&W aesthetic by rendering the Σ in solid black on the
// existing white pill, with no glow.

import { usePathname } from "next/navigation";

export function ComposeFab({ onCompose }: { onCompose: () => void }) {
  const pathname = usePathname();
  // Live-room paths look like `/streams/<id>` — but NOT `/streams` itself
  // (that's the index, where the FAB should still render).
  const inLiveRoom =
    pathname.startsWith("/streams/") && pathname !== "/streams";
  if (inLiveRoom) return null;

  return (
    <button
      type="button"
      onClick={onCompose}
      aria-label="Create a post"
      title="Post"
      // Square with rounded corners (rounded-2xl) — matches the
      // SigmaMark frame, the Pump.Max Rocket FAB, and every other
      // square-with-rounded-corners chrome element across the app.
      // Used to be `rounded-full`; the circle felt like a one-off.
      className="fixed z-40 bottom-20 right-4 lg:bottom-6 lg:right-6 h-14 w-14 rounded-2xl bg-black border-2 border-white text-white inline-flex items-center justify-center shadow-2xl hover:bg-white/10 hover:scale-105 active:scale-95 transition"
      style={{
        // Drop shadow only — no inner highlight ring, since the white
        // border already does the visual lifting on the hollow pill.
        boxShadow:
          "0 8px 24px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.4)",
      }}
    >
      <span
        className="font-black leading-none select-none"
        style={{
          fontSize: 26,
          // Killing line-height + leading lets the glyph center on its
          // own bounding box rather than the font's em-box padding —
          // mirrors the recipe used by SuperChatFab for visual parity.
          lineHeight: 1,
          fontFamily:
            "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        Σ
      </span>
    </button>
  );
}
