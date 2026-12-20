import type { CSSProperties } from "react";

import { SigmaMark } from "@/components/ui/SigmaMark";

/* ── Sigma watermark ─────────────────────────────────────────────
 *
 * Broadcast-room style branding mark: the four-block mark, bare,
 * turning slowly on its Y axis with a fixed X tilt. Front and back
 * faces each hide when they face away, so the spin never shows the
 * mark mirrored. Until 2026-12-20 this was a six-faced cube of
 * framed Σ tiles; the founder ruled out frames, tiles and outlines
 * around the mark, and a cube needs solid faces.
 *
 * Originally lived inside LaunchDetailModal as the Live Trading
 * modal's corner watermark; extracted here so the Sigma Terminal
 * header can mount the EXACT same component (no re-implementation).
 *
 * Sizing
 * ------
 * The mark fills a 54px × `scale` box, the scene the cube used to
 * fill. The Live Trading modal mounts at scale 1 (and shrinks as the
 * video grid subdivides); the Terminal header mounts at scale 2.
 *
 * Stacking
 * --------
 * The wrapper accepts a `className` so the parent can pin z-index +
 * position. The whole mark is `aria-hidden` and decorative. */
export function SigmaCubeWatermark({
  className,
  scale = 1,
}: {
  className?: string;
  /** Multiplier applied to the cube's base size. The Live Trading
   *  modal uses 1.0 (shrinking to 0.9 / 0.81 / 0.729 as more stage
   *  members fill the video grid); the Terminal header uses 2.0. */
  scale?: number;
  }) {
  const SCENE = Math.round(54 * scale); // px — scene wrapper
  // The mark fills the scene the cube used to fill.
  const SIZE = SCENE;
  // Once a six-faced cube of framed Σ tiles. The founder ruled out
  // frames, tiles and outlines around the mark (2026-12-20), and a cube
  // needs solid faces, so it is now the bare mark turning on the same
  // spin, with the logo's own cyan glow.
  const FACE_STYLE: CSSProperties = {
    position: "absolute",
    top: 0,
    left: 0,
    width: SIZE,
    height: SIZE,
    backfaceVisibility: "hidden",
    WebkitBackfaceVisibility: "hidden",
  };
  return (
    <div
      aria-hidden
      className={className}
      style={{
        width: SCENE,
        height: SCENE,
        // Perspective scales with the scene so the 3D depth feels
        // consistent across cube sizes.
        perspective: `${Math.round(600 * scale)}px`,
        opacity: 0.85,
        // The glow sits here, outside the 3D scene: a filter on a 3D face
        // can flatten it in Safari and show the hidden back face.
        filter:
          "drop-shadow(0 0 6px rgba(0, 212, 243, 0.45)) drop-shadow(0 0 12px rgba(0, 212, 243, 0.22))",
      }}
    >
      <div
        className="animate-sigma-cube-spin"
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          transformStyle: "preserve-3d",
        }}
      >
        {/* Front and back: the same mark both ways round, each hidden
            when it faces away, so the spin never shows it mirrored. */}
        <div style={{ ...FACE_STYLE, transform: "rotateY(0deg)" }}>
          <SigmaMark size={SIZE} title="" />
        </div>
        <div style={{ ...FACE_STYLE, transform: "rotateY(180deg)" }}>
          <SigmaMark size={SIZE} title="" />
        </div>
      </div>
    </div>
  );
}
