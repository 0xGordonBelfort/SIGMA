import type { CSSProperties } from "react";

import { SigmaMark } from "@/components/ui/SigmaMark";

/* ── Sigma 3D cube watermark ───────────────────────────────────
 *
 * Broadcast-room style branding mark. Six absolutely-positioned
 * faces form the cube, each carrying the rounded-square `SigmaMark`.
 * The cube rotates slowly on its Y axis with a fixed X tilt so the
 * top + bottom faces peek through as it spins — gives the rotation
 * real 3D depth instead of a flat coin-flip.
 *
 * Originally lived inside LaunchDetailModal as the Live Trading
 * modal's corner watermark; extracted here so the Sigma Terminal
 * header can mount the EXACT same component (no re-implementation).
 *
 * Sizing
 * ------
 * Face dimension = 38px × `scale`; each face is translated half the
 * size along its axis to land on the cube wall. Scene wrapper is
 * 54px × `scale` so the diagonal of the spinning cube stays inside
 * the bounding box and never gets clipped by an `overflow-hidden`
 * frame. The Live Trading modal mounts at scale 1 (and shrinks as
 * the video grid subdivides); the Terminal header mounts at scale 2
 * (~twice as large as it appears in the modal).
 *
 * Stacking
 * --------
 * The wrapper accepts a `className` so the parent can pin z-index +
 * position. The whole mark is `aria-hidden` and decorative. */
export function SigmaCubeWatermark({
  className,
  scale = 1,
  color = "#4ade80",
  glowRgb = "74, 222, 128",
}: {
  className?: string;
  /** Multiplier applied to the cube's base size. The Live Trading
   *  modal uses 1.0 (shrinking to 0.9 / 0.81 / 0.729 as more stage
   *  members fill the video grid); the Terminal header uses 2.0. */
  scale?: number;
  /** Frame + Σ glyph color (defaults to Sigma green). Pass a blue, e.g.
   *  "#38bdf8", for the Liquidity-mode header. */
  color?: string;
  /** Matching glow color as an "r, g, b" string for the drop-shadows. */
  glowRgb?: string;
}) {
  const SIZE = Math.round(38 * scale); // px — cube face dimension
  const HALF = SIZE / 2;
  const SCENE = Math.round(54 * scale); // px — scene wrapper
  // Sigma-green frame + Σ glyph, both pulled from the same `#4ade80`
  // (Tailwind green-400) palette the Super-Chat Σ button uses, with
  // the matching multi-layer glow so the cube reads as part of the
  // same brand mark family.
  const FACE_STYLE: CSSProperties = {
    position: "absolute",
    top: (SCENE - SIZE) / 2,
    left: (SCENE - SIZE) / 2,
    width: SIZE,
    height: SIZE,
    backfaceVisibility: "visible",
    filter: `drop-shadow(0 0 6px rgba(${glowRgb}, 0.55)) drop-shadow(0 0 12px rgba(${glowRgb}, 0.3))`,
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
        {/* Front */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(0deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
        {/* Back */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(180deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
        {/* Right */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
        {/* Left */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(-90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
        {/* Top */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateX(90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
        {/* Bottom */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateX(-90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke={color} glyphFill={color} />
        </div>
      </div>
    </div>
  );
}
