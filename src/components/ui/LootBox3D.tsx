// LootBox3D — pure-CSS 3D spinning cube used as the Points Store
// "Coming Soon" placeholder. Six faces, each carrying a different
// reward-class glyph (diamond, coins, merch, events, perks, cards),
// so as the cube rotates the user catches a new "loot" symbol every
// rotation. Game-y but minimal — no Three.js, no animation library;
// just CSS keyframes + preserve-3d.
//
// Sized via the `size` prop (defaults to 140px). The component
// passes the size down as inline custom properties (--lootbox-size,
// --lootbox-half) so the CSS rules in globals.css can compute
// translateZ for each face without hardcoded breakpoints.
//
// Set `paused` to true to freeze the rotation (used in the modal
// version where a static, tilted cube reads cleaner at smaller
// sizes).

import { Coins, Shirt, Calendar, Layers, Sparkles } from "lucide-react";
import { DiamondGlyph } from "./DiamondGlyph";

interface LootBox3DProps {
  /** Edge length of the cube, in px. Default 140. */
  size?: number;
  /** When true, the spin animation is paused (cube renders at its
   *  fixed tilt). Useful in cramped surfaces (modal) where motion
   *  reads as noise. */
  paused?: boolean;
  className?: string;
}

export function LootBox3D({
  size = 140,
  paused = false,
  className,
}: LootBox3DProps) {
  // The glyph on each face scales with the cube — 42% of the face
  // edge keeps the icon centered without crowding the bevel.
  const glyphSize = Math.max(14, Math.round(size * 0.42));
  return (
    <div
      className={`lootbox-scene ${className ?? ""}`}
      style={
        {
          width: size,
          height: size,
          "--lootbox-size": `${size}px`,
          "--lootbox-half": `${size / 2}px`,
        } as React.CSSProperties
      }
      aria-hidden
    >
      <div
        className="lootbox-cube"
        style={paused ? { animationPlayState: "paused" } : undefined}
      >
        <div className="lootbox-face lootbox-front">
          <DiamondGlyph size={glyphSize} glow={false} />
        </div>
        <div className="lootbox-face lootbox-back">
          <Coins size={glyphSize} className="text-green-300" strokeWidth={1.6} />
        </div>
        <div className="lootbox-face lootbox-right">
          <Shirt size={glyphSize} className="text-pink-300" strokeWidth={1.6} />
        </div>
        <div className="lootbox-face lootbox-left">
          <Calendar
            size={glyphSize}
            className="text-purple-300"
            strokeWidth={1.6}
          />
        </div>
        <div className="lootbox-face lootbox-top">
          <Sparkles
            size={glyphSize}
            className="text-yellow-300"
            strokeWidth={1.6}
          />
        </div>
        <div className="lootbox-face lootbox-bottom">
          <Layers size={glyphSize} className="text-blue-300" strokeWidth={1.6} />
        </div>
      </div>
    </div>
  );
}
