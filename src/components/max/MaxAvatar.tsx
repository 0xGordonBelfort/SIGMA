// Max AI's canonical avatar.
//
// As of this revision, Max's visual identity in EVERY surface (nav
// rows, drawer, live-room participant tile, future live-chat handle
// row, admin pages, anywhere else) is the same glowing particle
// orb that powers the MaxAIModal — see <MaxOrb /> for the canvas-
// driven chaotic-particle visual. Previously this component was a
// rounded-square Σ glyph; that's been retired in favor of one
// consistent orb-as-avatar across the app.
//
// `<MaxAvatar />` is now a thin convenience wrapper around
// `<MaxOrb />`. The props line up 1:1 with MaxOrb's so any caller
// that was passing `size / glow / breathing / live` keeps working —
// it just renders the orb instead of the old Σ tile.
//
// Why keep MaxAvatar at all instead of switching every call site to
// MaxOrb directly? Two reasons:
//   1. Backward compat — there are several caller surfaces (nav,
//      admin, /streams/new, MobileNavDrawer) that pass identical
//      props; rewriting them all just to drop a wrapper isn't a
//      meaningful gain.
//   2. Semantic clarity — `MaxAvatar` reads as "Max's avatar in
//      chrome" whereas `MaxOrb` reads as "the cinematic orb visual."
//      The wrapper preserves that vocabulary at call sites.

import { MaxOrb } from "@/components/max/MaxOrb";

interface MaxAvatarProps {
  /** Outer pixel size — matches the sizing convention of the shared
   *  `<Avatar>` component so Max sits at the same visual weight as
   *  a human avatar in mixed grids. Default 40 (drawer / tile size);
   *  56-72 for hero placements, 20-28 for nav rows. */
  size?: number;
  /** Stronger outer halo around the orb. Used on hero placements;
   *  off on inline nav rows where the halo would clash with text. */
  glow?: boolean;
  /** Subtle ambient scale + halo pulse on a 4s loop. */
  breathing?: boolean;
  /** Green status dot in the bottom-right corner with a ring-pulse
   *  animation. Indicates "online". */
  live?: boolean;
  className?: string;
}

export function MaxAvatar({
  size = 40,
  glow = false,
  breathing = false,
  live = false,
  className,
}: MaxAvatarProps) {
  return (
    <MaxOrb
      size={size}
      glow={glow}
      breathing={breathing}
      live={live}
      className={className}
    />
  );
}
