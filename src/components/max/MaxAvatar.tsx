// Max AI's canonical avatar — the SQUARE-ROUNDED Σ mark.
//
// ── Why this file changed (item 14) ────────────────────────────────
// Until this revision Max's avatar was a thin wrapper around
// `<MaxOrb />` — the canvas-driven "matrix-green particle" visual
// (a glowing particle orbiting a sphere, painting a chaotic
// wireframe trail). Founder direction for the Max redesign was
// explicit: DISCARD the green particle face entirely, and do not
// keep it behind a flag. So the wrapper no longer renders the orb;
// it renders Max's identity mark directly.
//
// The mark is deliberately boring in the best sense — it is the
// platform's own square-rounded avatar grammar (same shape language
// as `<Avatar className="!rounded-2xl">`, the org BadgeRow tiles and
// the nav's NavIconTile): an ink ground, a green hairline, the Sigma
// Σ glyph in brand green. Max reads as a first-class Sigma account
// sitting in a grid of human avatars instead of a screensaver.
//
// Cost note, since it's the reason this is more than a taste call:
// every orb instance mounted its own <canvas> + requestAnimationFrame
// loop. A chat thread with N Max replies meant N live rAF loops, which
// is why MaxOrb grew a `frozen` prop to paint a static snapshot. The
// Σ mark is pure CSS/SVG — no canvas, no timers, no per-instance
// cost, so it can appear as many times as the UI needs.
//
// Props are UNCHANGED from the orb-wrapper era (`size / glow /
// breathing / live`, plus `talking`) so every existing call site —
// AuthorAvatar, /streams/new, the admin lore page, the test audio
// space, MobileNavDrawer — keeps working untouched. They just get
// the Σ tile instead of the orb.
//
// NOTE: `MaxOrb.tsx` itself still exists and is still imported by a
// number of surfaces owned by other files (MaxStageChatDrawer,
// ChatDrawer, MobileLiveLayout, MaxChatModal, MaxShellOrb,
// LaunchDetailModal, MaxCopilotVideoOverlay, MaxAILoreModal,
// MaxAwakeningPrewarm). Retiring those is a separate sweep — this
// change removes the orb from Max's avatar + every Max surface in
// this component's ownership.

import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";

interface MaxAvatarProps {
  /** Outer pixel size — matches the sizing convention of the shared
   *  `<Avatar>` component so Max sits at the same visual weight as
   *  a human avatar in mixed grids. Default 40 (drawer / tile size);
   *  56-72 for hero placements, 20-28 for nav rows. */
  size?: number;
  /** Stronger outer halo around the mark. Used on hero placements;
   *  off on inline nav rows where the halo would clash with text. */
  glow?: boolean;
  /** Subtle ambient scale + halo pulse on a 4s loop. */
  breathing?: boolean;
  /** Max is mid-utterance — a slightly faster, stronger version of
   *  the breathing pulse. (globals.css has referenced
   *  `<MaxAvatar talking />` since before the prop existed.) */
  talking?: boolean;
  /** Green status dot in the bottom-right corner with a ring-pulse
   *  animation. Indicates "online". */
  live?: boolean;
  className?: string;
}

export function MaxAvatar({
  size = 40,
  glow = false,
  breathing = false,
  talking = false,
  live = false,
  className,
}: MaxAvatarProps) {
  // Corner radius tracks the size so a 20px nav mark and a 72px
  // stage tile read as the same shape rather than the small one
  // looking like a circle and the big one like a square. 26% is
  // the platform's square-rounded ratio (Avatar's !rounded-2xl at
  // 48px ≈ 16/48 = 33%; the mark carries an inner glyph so it wants
  // a touch less).
  const radius = Math.max(3, Math.round(size * 0.17));
  // The glyph fills ~64% of the tile — enough presence to read at
  // 20px in a nav row, with breathing room inside the hairline.
  const glyph = Math.max(9, Math.round(size * 0.64));

  return (
    <span
      role="img"
      aria-label="Maxx AI"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        className
      )}
      style={{ width: size, height: size }}
    >
      <span
        className={cn(
          "absolute inset-0 inline-flex items-center justify-center border bg-ink-950",
          // Breathing/talking live on the TILE, not the outer span,
          // so the status dot below doesn't scale with the pulse.
          talking
            ? "animate-max-breathe border-green-400"
            : breathing
              ? "animate-max-breathe border-green-400/70"
              : "border-green-400/60"
        )}
        style={{
          borderRadius: radius,
          boxShadow: glow
            ? "0 0 10px rgba(74, 222, 128, 0.42), 0 0 26px rgba(74, 222, 128, 0.16), inset 0 0 10px rgba(74, 222, 128, 0.10)"
            : "inset 0 0 8px rgba(74, 222, 128, 0.08)",
          // Talking runs the same keyframe at a quicker cadence so
          // the mark visibly "speaks" without a second keyframe
          // (globals.css is not this file's to extend).
          animationDuration: talking ? "1.4s" : undefined,
        }}
      >
        {/* The Σ itself. The mark's own rounded-square frame is
            rendered transparent (fill AND stroke) so we don't get a
            double border inside the tile above — the same recipe the
            left nav uses for the Sigma Terminal row. */}
        <SigmaMark
          size={glyph}
          fill="transparent"
          stroke="transparent"
          glyphFill="#4ade80"
          title="Maxx AI"
        />
      </span>

      {live && (
        <span
          className="absolute -bottom-0.5 -right-0.5 block rounded-full bg-green-400 ring-2 ring-ink-950 animate-max-status-pulse"
          style={{
            width: Math.max(7, Math.round(size * 0.2)),
            height: Math.max(7, Math.round(size * 0.2)),
          }}
          aria-label="Online"
        />
      )}
    </span>
  );
}
