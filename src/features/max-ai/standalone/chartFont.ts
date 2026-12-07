// The chart's type size, shared by every chart that follows a caller's page
// factor (MaxChart, Perps' FundingView). A chart is never CSS-zoomed — the
// library reads the pointer in the window's own pixels — so a page drawn
// smaller sets the chart's own type smaller instead.

/** The chart's type at the design size, and the smallest it is ever set
 *  (under it the scales' figures stop being readable). */
export const CHART_FONT = 11;
export const CHART_FONT_MIN = 8;

/** The type's size for a page drawn at `scale` (1 = as designed; never
 *  larger than designed). To a tenth of a pixel, not a whole one: the price
 *  axis is as wide as its figures and the time axis as tall as its type, so
 *  a whole-pixel size (9px for a page at 0.8, where 8.8 is the design's)
 *  left both axes a few pixels over their share of a smaller chart. */
export const chartFontSize = (scale: number) =>
  Math.max(CHART_FONT_MIN, Math.round(CHART_FONT * (Number.isFinite(scale) && scale > 0 ? Math.min(1, scale) : 1) * 10) / 10);
