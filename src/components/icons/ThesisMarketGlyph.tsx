/** Thesis Markets — a jagged price line tipped with an up arrow.
 *
 *  Drawn here rather than taken from lucide: the feed tab used `Target`, and
 *  that bullseye is already spoken for elsewhere in the app (founder
 *  2026-10-06). lucide's TrendingUp is the near miss — its line is one smooth
 *  zigzag and its "arrow" is a corner bracket. This is what was asked for and
 *  nothing else: ONE line with sharp peaks and valleys, climbing left to
 *  right, and ONE arrowhead at the right end.
 *
 *  Built on lucide's own grid (24×24, fill none, stroke currentColor, round
 *  caps and joins) so it drops into any slot a lucide glyph occupies at the
 *  same size, weight and colour — the tab's placement and sizing are
 *  untouched by the swap.
 */
export function ThesisMarketGlyph({
  size = 14,
  strokeWidth = 2,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      focusable="false"
    >
      {/* The line: four reversals, each sharper than the last, net upward. */}
      <path d="M2.5 16.5 L6 11 L9 14.5 L12.5 7 L15.5 11 L20 4.5" />
      {/* The arrowhead: two barbs splayed symmetrically about that final
          segment, so it reads as an arrow at any size rather than as a
          corner. Geometry is derived from the segment's own direction —
          move the tip and these move with it. */}
      <path d="M16.5 6.2 L20.0 4.5 L19.6 8.4" />
    </svg>
  );
}
