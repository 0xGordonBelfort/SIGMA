/* ── The hollow money glyph (founder 2026-08-24) ─────────────────────── */

/** The house money icon, drawn after X's Holo money mark: a HEAVY dollar
 *  glyph rendered as OUTLINE ONLY — hollow through the middle. SVG text
 *  stroked with no fill gives the true letterform contour at any size;
 *  currentColor so each seat's own idle/hover tones drive it.
 *
 *  Lives in icons/ rather than in the dock's semiShared (where it was born)
 *  because the profile's portfolio widget uses it too, and semiShared pulls
 *  the liveroom action bar and the seven-segment LCD along with it. That
 *  file re-exports this one, so every existing call site is unchanged.
 *
 *  The baseline sits at the box's exact centre (y=12 of 24). It was 12.5,
 *  which pushed the mark half a unit low — invisible at the dock footer's
 *  22px, plainly off-centre once the profile's cash tile drew it larger.
 */
export function HollowDollarIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      <text
        x="12"
        y="12"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
        fontSize="23"
        fontWeight="900"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
      >
        $
      </text>
    </svg>
  );
}
