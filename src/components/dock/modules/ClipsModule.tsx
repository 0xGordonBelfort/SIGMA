"use client";

// Clips dock module — the TikTok-style vertical reel docked into the
// right column. Selecting "Clips" in the dock renders the reel HERE,
// inside the dock panel plate (520px inner width — the same width as
// the standalone frame), instead of opening the centered modal.
//
// Reuses the exact live pieces every other Clips surface uses:
// `ClipReel` (snap scroll, autoplay-on-snap, engagement rail, comment
// sheet, Σ CTA, arrow keys with pointer-focus arbitration so a docked
// reel and the /clips page frame never fight over the keyboard) and
// `useFetchedClips` (GET /api/clips, real-first with the demo-mode
// MOCK_CLIPS backfill). The dock panel supplies the chrome (plate,
// border, title bar) — this component renders content only, sized
// like the 520×910 frame minus the panel header.

import { ClipReel } from "@/components/post/ClipViewerModal";
import { useFetchedClips } from "@/components/clips/ClipsReelModal";

export function ClipsModule({ fill = false }: { fill?: boolean }) {
  const { clips } = useFetchedClips(true);

  return (
    <div
      className="relative bg-black"
      style={
        // `fill` = the dock-takeover host sizes the container (the reel
        // owns the whole column); otherwise clamp like a normal panel
        // body so the dock column never overscrolls absurdly.
        fill
          ? { height: "100%" }
          : { height: "min(870px, calc(100dvh - 10rem))" }
      }
    >
      {clips === null ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className="text-4xl font-black text-green-400/80 animate-pulse select-none"
            aria-label="Loading clips"
          >
            Σ
          </span>
        </div>
      ) : clips.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center px-8 text-center">
          <div>
            <p className="text-sm font-semibold text-ink-200 mb-1">
              No clips yet
            </p>
            <p className="text-xs text-ink-400 max-w-[16rem] mx-auto">
              Clips land here once creators record Spaces and cut
              highlights — or React to any post to create the first one.
            </p>
          </div>
        </div>
      ) : (
        <ClipReel clips={clips} className="absolute inset-0 h-full" />
      )}
    </div>
  );
}
