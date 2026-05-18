// DecksGlyph — DEX (Diamond Exchange) navigation mark.
//
// Clean and simple: the canonical Sigma green diamond placed
// inside a rounded-corner square tile with a border, matching
// the visual treatment of the Sigma wallet tile at the bottom
// of the navigation. The tile chrome reads as a unified
// "container" for the brand diamond — same translucent green
// fill + green border, just sized to fit a nav-row icon slot.
//
// Stroke + fill use `currentColor` and the same translucent
// green DiamondGlyph uses, so the parent's `text-green-X` +
// drop-shadow halo paints everything uniformly.

interface DecksGlyphProps {
  size?: number;
  /** Adds the soft green drop-shadow halo. Matches the
   *  DiamondGlyph `glow` API so the two icons are
   *  interchangeable. */
  glow?: boolean;
  className?: string;
}

export function DecksGlyph({
  size = 24,
  glow = true,
  className,
}: DecksGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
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
      {/* Outer rounded-corner tile — same chrome family as the
          Sigma wallet tile in the footer: translucent green
          fill + green border at the tile's full extent. */}
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="6"
        ry="6"
        fill="rgba(74, 222, 128, 0.15)"
        stroke="currentColor"
        strokeWidth={1.75}
      />

      {/* Brand diamond inside the tile — same kite proportions
          as DiamondGlyph, scaled to sit comfortably in the
          tile's interior with even padding all around. */}
      <path
        d="M16 9 L23 16 L16 25 L9 16 Z"
        fill="rgba(74, 222, 128, 0.35)"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}
