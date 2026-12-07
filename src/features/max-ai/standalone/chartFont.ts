// The chart's type size, shared by every chart that follows a caller's page
// factor (MaxChart, Perps' FundingView). A chart is never CSS-zoomed — the
// library reads the pointer in the window's own pixels — so a page drawn
// smaller sets the chart's own type smaller instead.

/** The chart's type at the design size, and the smallest it is ever set
 *  (under it the scales' figures stop being readable). */
export const CHART_FONT = 11;
export const CHART_FONT_MIN = 8;

/** The type's size for a page drawn at `scale` (1 = as designed; never
 *  larger than designed). */
export const chartFontSize = (scale: number) =>
  Math.max(CHART_FONT_MIN, Math.round(CHART_FONT * (Number.isFinite(scale) && scale > 0 ? Math.min(1, scale) : 1)));
