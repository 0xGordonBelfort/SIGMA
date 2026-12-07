// THE PRICE SCALE'S STATE (ChartScale.tsx draws its controls; ChartStage owns
// it; MaxChart applies it): what is set, how the chart loads, and what the
// four shortcuts do. Pure: no drawing, no chart.

/** How the prices are written and spaced: as they are, as the change from
 *  the first candle in view in percent, the same with that candle as 100, or
 *  on a logarithmic scale. */
export type ChartScaleMode = "regular" | "percent" | "indexed" | "log";
export interface ChartScaleState {
  /** The scale fits what is in view. */
  auto: boolean;
  mode: ChartScaleMode;
  /** Prices run downward. */
  invert: boolean;
  /** Auto fits the candles alone, not the indicator lines drawn over them. */
  only: boolean;
}
export const DEFAULT_CHART_SCALE: ChartScaleState = Object.freeze({ auto: true, mode: "regular", invert: false, only: false });

/** The scale after one of its shortcuts (a KeyboardEvent's `code`, pressed
 *  with Option / Alt), or null for any other key. R: as the chart loads.
 *  I: inverted, or not. P and L: Percent or Logarithmic, or back to Regular
 *  from either. By `code`, not `key`: with Option held a Mac types "®" for
 *  R. */
export function chartScaleShortcut(code: string, scale: ChartScaleState): ChartScaleState | null {
  switch (code) {
    case "KeyR":
      return DEFAULT_CHART_SCALE;
    case "KeyI":
      return { ...scale, invert: !scale.invert };
    case "KeyP":
      return { ...scale, mode: scale.mode === "percent" ? "regular" : "percent" };
    case "KeyL":
      return { ...scale, mode: scale.mode === "log" ? "regular" : "log" };
    default:
      return null;
  }
}
