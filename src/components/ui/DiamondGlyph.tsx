// Stencil-style green diamond — the canonical Sigma "PTS" glyph. Used
// anywhere we display engagement points: LeftSidebar footer, mobile
// drawer footer, profile header points pill, HostInfoPanel modal, etc.
//
// Aesthetic: matrix / tech, not a realistic gemstone. A single
// translucent quadrilateral with two faceted internal cuts so it
// reads as a digital diamond at any size from 10px (chip) up to
// 24px (sidebar footer). Uses currentColor for the stroke + a
// translucent fill so the green halo from the parent's `text-green-X`
// + textShadow / drop-shadow comes through naturally.

interface DiamondGlyphProps {
  size?: number;
  /** Adds a soft glow drop-shadow. On for the prominent surfaces
   *  (sidebar footer, profile header), off for inline chip use where
   *  the glow would clash with the surrounding text. */
  glow?: boolean;
  className?: string;
}

export function DiamondGlyph({
  size = 14,
  glow = true,
  className,
}: DiamondGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      className={className}
      style={
        glow
          ? {
              filter:
                "drop-shadow(0 0 4px rgba(74, 222, 128, 0.85)) drop-shadow(0 0 8px rgba(74, 222, 128, 0.45))",
            }
          : undefined
      }
    >
      {/* Outer diamond outline — pointed top + bottom, faceted shoulders.
          Coordinates picked so each facet line lines up cleanly with
          a 1.6px stroke, no half-pixel blur. */}
      <path
        d="M12 2 L21 10 L12 22 L3 10 Z"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinejoin="round"
        fill="currentColor"
        fillOpacity={0.12}
      />
      {/* Crown girdle — horizontal cut between the table and pavilion */}
      <path
        d="M3 10 L21 10"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      {/* Two pavilion facet lines — V-shape converging at the bottom point */}
      <path
        d="M3 10 L12 22"
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinecap="round"
        opacity={0.9}
      />
      <path
        d="M21 10 L12 22"
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinecap="round"
        opacity={0.9}
      />
      {/* Two crown facet lines — converging at the top point */}
      <path
        d="M7 6 L12 10"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinecap="round"
        opacity={0.75}
      />
      <path
        d="M17 6 L12 10"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinecap="round"
        opacity={0.75}
      />
    </svg>
  );
}
