"use client";

// DiamondCube — the small 3D spinning cube logo for the "Sigma Diamonds" header. A
// diamonds-side clone of SigmaCubeWatermark (same 54px scene, perspective, six-face
// transforms, and the shared .animate-sigma-cube-spin keyframe) but with the green
// Gem diamond on every face instead of the Sigma mark. Decorative (aria-hidden).
import type { CSSProperties } from "react";
import { Gem } from "lucide-react";

// rotateY/rotateX + translateZ to push each face onto its cube wall (HALF inserted).
const FACE_TRANSFORMS = [
  "rotateY(0deg)",
  "rotateY(180deg)",
  "rotateY(90deg)",
  "rotateY(-90deg)",
  "rotateX(90deg)",
  "rotateX(-90deg)",
];

export function DiamondCube({
  className,
  scale = 1,
  color = "#4ade80",
  glowRgb = "74, 222, 128",
}: {
  className?: string;
  scale?: number;
  color?: string;
  glowRgb?: string;
}) {
  const SIZE = Math.round(38 * scale); // px — cube face dimension
  const HALF = SIZE / 2;
  const SCENE = Math.round(54 * scale); // px — scene wrapper (keeps the spin unclipped)

  const FACE_STYLE: CSSProperties = {
    position: "absolute",
    top: (SCENE - SIZE) / 2,
    left: (SCENE - SIZE) / 2,
    width: SIZE,
    height: SIZE,
    color,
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
        perspective: `${Math.round(600 * scale)}px`,
        opacity: 0.9,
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
        {FACE_TRANSFORMS.map((t, i) => (
          <div key={i} style={{ ...FACE_STYLE, transform: `${t} translateZ(${HALF}px)` }}>
            {/* rounded-square frame (like the Sigma mark) with the diamond inside */}
            <div
              style={{
                display: "grid",
                placeItems: "center",
                width: "100%",
                height: "100%",
                borderRadius: Math.round(SIZE * 0.17),
                border: `2px solid ${color}`,
                background: "rgba(4,6,8,0.55)",
              }}
            >
              {/* hollow / outlined diamond so it reads clearly while spinning */}
              <Gem size={Math.round(SIZE * 0.58)} fill="none" strokeWidth={2} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
