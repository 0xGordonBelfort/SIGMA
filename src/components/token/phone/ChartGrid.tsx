// The dotted ground behind a phone chart.
//
// Founder, 2026-12-23, with a reference screenshot of FOMO's token chart: "we
// need to add in the subtle grid look behind the line chart." (And earlier
// the same day, of the grid this file replaces: "Our subtle grid dots behind
// the green and red chart lines are no longer there." It was there, at about
// half the reference's strength and a little smaller, with no fade: on a
// phone it did not read at all.)
//
// MEASURED OFF THE REFERENCE (a 1179 x 2556 file, 3 file pixels to the point;
// every dot found by reading the file's pixels, not by eye):
//   • a square grid, 25 file pixels between dots each way: 8.33pt;
//   • round dots 4 to 5 file pixels across: 1.5pt;
//   • the first column 15 file pixels (5pt) in from the left edge, and the
//     grid runs the whole width, under the price scale too, from the top of
//     the chart block down to the row the time labels stand on;
//   • the dots are a neutral lightening of the ground (the same lift in red,
//     green and blue), strongest at the middle of the chart: +21 of 255
//     there, which is white at about 8.5%;
//   • they fade evenly with the distance from the middle, as an ellipse the
//     shape of the chart block: 31% of full strength at the middle of each
//     edge (left, right, top and foot alike) and nothing by the corners.
//     That is a straight fade that reaches zero at 1.45 times the way to an
//     edge, which is how it is drawn here.
// The colours are Sigma's: white dots on the page's black ground, where the
// reference's stand on its navy.

/** The distance between dots, each way. */
const STEP = 25 / 3;
/** A dot's radius. */
const DOT = 0.75;
/** Where the first column stands, from the left edge. */
const LEFT = 5;
/** A dot's strength at the middle of the chart. The reference's measures
 *  8.5%. It stands at half as much again by the founder's word once he had
 *  the measured grid on his phone (2026-12-23: "Make the grid a little more
 *  pronounced behind the charts"). The spacing, the dot's size and the fade
 *  are still the reference's. */
const ALPHA = 0.13;
/** How far the fade reaches, in the box's own half-widths (0.5 is an edge):
 *  0.725 leaves 31% at the middle of an edge and nothing at the corners. */
const REACH = 0.725;

/** The grid, to be placed first inside a chart's `<svg>`, under everything
 *  else. `id` must be the chart's own (two charts can be on a page at once;
 *  TokenChart has why each needs its own names). */
export function ChartGrid({ id, width, height }: { id: string; width: number; height: number }) {
  if (!(width > 0) || !(height > 0)) return null;
  const dots = `chart-grid-dots-${id}`;
  const fade = `chart-grid-fade-${id}`;
  const mask = `chart-grid-mask-${id}`;
  return (
    <g aria-hidden="true" pointerEvents="none">
      <defs>
        <pattern id={dots} x={LEFT - STEP / 2} y="0" width={STEP} height={STEP} patternUnits="userSpaceOnUse">
          <circle cx={STEP / 2} cy={STEP / 2} r={DOT} fill="#ffffff" opacity={ALPHA} />
        </pattern>
        <radialGradient id={fade} cx="0.5" cy="0.5" r={REACH}>
          <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <mask id={mask} maskContentUnits="objectBoundingBox">
          <rect x="0" y="0" width="1" height="1" fill={`url(#${fade})`} />
        </mask>
      </defs>
      <rect x="0" y="0" width={width} height={height} fill={`url(#${dots})`} mask={`url(#${mask})`} />
    </g>
  );
}
