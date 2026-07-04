/** HollowCheckSeal — a hollow (stroke-only) "verified org" seal icon: an
 *  8-scallop badge outline with a check inside, in the spirit of the
 *  X/Twitter verification badge silhouette but OUTLINED in currentColor
 *  (no fill) so it reads matrix-green wherever the parent tints it.
 *
 *  Built as a standalone inline SVG (NOT the app's filled VerifiedCheck —
 *  that component has a different API and a prior swap attempt against it
 *  had to be reverted). API mirrors lucide icons so it drops in for
 *  <Building2 size strokeWidth /> style call sites.
 *
 *  Seal geometry (24×24 viewBox, centre C=(12,12), verifiable by hand):
 *  the outline is 8 quadratic scallops. Notch points (scallop valleys)
 *  sit on a circle of radius r=7.8 at angles 22.5°+k·45° from 12 o'clock
 *  (clockwise); each scallop is a Q whose control point sits on the peak
 *  angle k·45° at radius c = 2·R − r·cos(22.5°) = 2·10 − 7.21 = 12.79,
 *  which makes the curve's midpoint land exactly on the peak circle
 *  R=10 (a quadratic at t=0.5 passes through (P0 + 2·Ctrl + P2)/4).
 *  Point formula: (12 + ρ·sin θ, 12 − ρ·cos θ), rounded to 2 dp:
 *    notches (ρ=7.8):  (14.98,4.79)(19.21,9.02)(19.21,14.98)(14.98,19.21)
 *                      (9.02,19.21)(4.79,14.98)(4.79,9.02)(9.02,4.79)
 *    controls (ρ=12.79): (12,-0.79)(21.05,2.95)(24.79,12)(21.05,21.05)
 *                        (12,24.79)(2.95,21.05)(-0.79,12)(2.95,2.95)
 *  Size-18 legibility: the nav renders this at size 18, where 1 viewBox
 *  unit = 0.75px and strokeWidth 2 ≈ 1.5px of stroke. The earlier r=8.8
 *  gave a peak-to-valley depth of only R−r = 1.2 units ≈ 0.9px — LESS
 *  than the stroke width, so the scallops blurred into a plain circle.
 *  r=7.8 deepens that to 2.2 units ≈ 1.65px (> the 1.5px stroke), which
 *  keeps the scallops readable at 18px; don't shrink the depth again.
 *  Fit: the control points sit outside the viewBox (ρ=12.79 > 12) but
 *  are never drawn — the curve's maximum radius is exactly R=10 at
 *  t=0.5, so the stroked outline extends 10 + strokeWidth/2 = 11 < 12
 *  from centre and the seal still clears the 24×24 box on every side.
 *  The check is lucide's BadgeCheck tick ("m9 12 2 2 4-4") so it stays
 *  crisp and familiar at the nav's 18px render size (valley inner edge
 *  r − strokeWidth/2 = 6.8 units still clears the tick's ~6-unit reach).
 */
export function HollowCheckSeal({
  size = 24,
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
      aria-hidden="true"
    >
      {/* 8-scallop seal outline — see the point table in the header comment. */}
      <path d="M9.02 4.79Q12 -0.79 14.98 4.79Q21.05 2.95 19.21 9.02Q24.79 12 19.21 14.98Q21.05 21.05 14.98 19.21Q12 24.79 9.02 19.21Q2.95 21.05 4.79 14.98Q-0.79 12 4.79 9.02Q2.95 2.95 9.02 4.79Z" />
      {/* Check mark, hollow like the seal. */}
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
