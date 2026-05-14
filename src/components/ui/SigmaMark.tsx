// Sigma app logo mark — rounded square frame with the Greek capital
// sigma glyph perfectly centered.
//
// Centering strategy
// ------------------
// We render the rect AND the Σ inside the same SVG, then use SVG's
// own text alignment primitives:
//
//   - `text-anchor="middle"` centers the glyph horizontally on the
//     anchor x-coordinate.
//   - `dominant-baseline="central"` aligns the glyph's geometric
//     mid-line (cap-height/2 above the baseline) to the anchor's
//     y-coordinate.
//
// The earlier HTML-`<span>`-on-top-of-SVG approach used CSS flex to
// center the inline em-box of the glyph, but font em-boxes are not
// symmetric — capital letters sit biased toward the cap-height, so
// the visible Σ rendered slightly above true center. The effect was
// subtle but visible at 112px on /signup and /welcome.
//
// SVG `dominant-baseline="central"` was historically inconsistent
// across browsers (Safari-on-iOS in particular), but every modern
// engine — Chromium, Firefox, WebKit on macOS+iOS, Edge — handles
// it correctly today. We render Σ at the exact center of a 100×100
// viewBox, which then scales precisely with the requested `size`.
import { cn } from "@/lib/utils";

interface SigmaMarkProps {
  size?: number;
  className?: string;
  title?: string;
  /** Rounded-square frame fill. Defaults to "#000" (black). Pass
   *  "transparent" to let the parent surface show through — useful
   *  when nesting the mark inside another colored shape. */
  fill?: string;
  /** Rounded-square frame stroke. Defaults to "#fff" (white). */
  stroke?: string;
  /** Σ glyph color. Defaults to "#fff" (white). */
  glyphFill?: string;
}

export function SigmaMark({
  size = 32,
  className,
  title = "Sigma",
  fill = "#000",
  stroke = "#fff",
  glyphFill = "#fff",
}: SigmaMarkProps) {
  // Glyph fill ratio: 0.8 lands the Σ in the sweet spot — bold and
  // confident, filling most of the inner space, with comfortable
  // breathing room between the cap of the glyph and the inner edge
  // of the white stroke. Tuning history:
  //   0.60 → too small, lots of negative space
  //   0.95 → too big, cramped against the border
  //   0.80 → balanced
  // Multiplied by 100 because the SVG viewBox is normalized 0–100.
  const fontSize = 100 * 0.8;

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center align-middle select-none",
        className
      )}
      style={{ width: size, height: size, lineHeight: 0 }}
      aria-label={title}
      title={title}
    >
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="geometricPrecision"
        aria-hidden
        // `display: block` kills the inline-baseline gap that would
        // otherwise nudge the SVG a couple of pixels inside its
        // parent's text rhythm.
        style={{ display: "block" }}
      >
        {/* Rounded square frame — 5px stroke at 5px inset means the
            visible interior runs from x=10/y=10 to x=90/y=90, which
            is exactly centered on (50, 50). */}
        <rect
          x="5"
          y="5"
          width="90"
          height="90"
          rx="22"
          ry="22"
          fill={fill}
          stroke={stroke}
          strokeWidth="5"
        />

        {/* Σ — anchored at (50, 48) with central baseline.
            Why y=48 instead of y=50?
            `dominant-baseline="central"` puts the glyph's
            *geometric* mid-line on the y-coordinate, but the Σ
            character has a heavy horizontal bottom bar and lighter
            top strokes, so geometrically-centered reads as
            optically-low. Lifting the anchor by 2 viewBox units
            (2% of the box) lands the glyph on its optical center.
            Tuning history:
              y=50 → felt too low on /welcome at 112px
              y=46 → over-correction, read a hair too high
              y=47 → still a hair too high
              y=48 → balanced (subtle 2% optical offset)
            `font-weight="900"` matches the Tailwind `font-black`
            we previously used in HTML; the explicit family list
            keeps the Inter look on platforms that have it and
            falls back to the system UI font otherwise. */}
        <text
          x="50"
          y="48"
          textAnchor="middle"
          dominantBaseline="central"
          fill={glyphFill}
          fontSize={fontSize}
          fontWeight="900"
          fontFamily="Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
        >
          Σ
        </text>
      </svg>
    </span>
  );
}
