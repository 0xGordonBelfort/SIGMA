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
 *  sit on a circle of radius r=8.8 at angles 22.5°+k·45° from 12 o'clock
 *  (clockwise); each scallop is a Q whose control point sits on the peak
 *  angle k·45° at radius c = 2·R − r·cos(22.5°) = 2·10 − 8.13 = 11.87,
 *  which makes the curve's midpoint land exactly on the peak circle
 *  R=10 (a quadratic at t=0.5 passes through (P0 + 2·Ctrl + P2)/4).
 *  Point formula: (12 + ρ·sin θ, 12 − ρ·cos θ), rounded to 2 dp:
 *    notches (ρ=8.8):  (15.37,3.87)(20.13,8.63)(20.13,15.37)(15.37,20.13)
 *                      (8.63,20.13)(3.87,15.37)(3.87,8.63)(8.63,3.87)
 *    controls (ρ=11.87): (12,.13)(20.39,3.61)(23.87,12)(20.39,20.39)
 *                        (12,23.87)(3.61,20.39)(.13,12)(3.61,3.61)
 *  The check is lucide's BadgeCheck tick ("m9 12 2 2 4-4") so it stays
 *  crisp and familiar at the nav's 18px render size.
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
      <path d="M8.63 3.87Q12 .13 15.37 3.87Q20.39 3.61 20.13 8.63Q23.87 12 20.13 15.37Q20.39 20.39 15.37 20.13Q12 23.87 8.63 20.13Q3.61 20.39 3.87 15.37Q.13 12 3.87 8.63Q3.61 3.61 8.63 3.87Z" />
      {/* Check mark, hollow like the seal. */}
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
