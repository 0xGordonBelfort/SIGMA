// The liquidation heatmap's REAL / SAMPLE choice, as plain data: the two
// modes, how the page asks the route for the sample, the cache keys that keep
// the two apart, and the names the sample goes by. Pure — no request, no
// storage, no React — so the route, the browser hook and the self-checks all
// read the same rules.
//
// "Sample" is the documented-shape fixture (coinglassFixture.ts) rebuilt
// around a coin's current price: a picture of what the upgraded heatmap looks
// like, NOT market data. It must never be named as CoinGlass's, never be
// served to a request that did not ask for it, and never stand in for the
// recorded figures or the extras, which stay the real sources'.

export const LIQ_DATA_MODES = ["real", "sample"] as const;
export type LiqDataMode = (typeof LIQ_DATA_MODES)[number];
export const isLiqDataMode = (v: unknown): v is LiqDataMode => v === "real" || v === "sample";
/** Everyone starts on the real data. */
export const DEFAULT_LIQ_DATA_MODE: LiqDataMode = "real";

/** The route's query parameter, and its one value that asks for the sample. */
export const SAMPLE_QUERY_PARAM = "sample";
export const SAMPLE_QUERY_VALUE = "1";
/** The page shortcut kept from the dev preview: /launchpad?tab=perps&liqPreview=heatmap
 *  turns Sample on (and leaves it on, like a press of the switch would). */
export const SAMPLE_PAGE_PARAM = "liqPreview";
export const SAMPLE_PAGE_VALUE = "heatmap";

interface Params {
  get(name: string): string | null;
}

/** Whether a ROUTE request asks for the sample heatmap. Only the exact value
 *  counts: anything else (absent, "true", "0", repeated junk) is a real request. */
export function routeAsksForSample(params: Params): boolean {
  return params.get(SAMPLE_QUERY_PARAM) === SAMPLE_QUERY_VALUE;
}

/** Whether the PAGE's query string carries the Sample shortcut. */
export function pageAsksForSample(search: string): boolean {
  try {
    return new URLSearchParams(search).get(SAMPLE_PAGE_PARAM) === SAMPLE_PAGE_VALUE;
  } catch {
    return false;
  }
}

/** The stored choice, read back: anything that is not a known mode is the default. */
export function parseLiqDataMode(stored: unknown): LiqDataMode {
  return isLiqDataMode(stored) ? stored : DEFAULT_LIQ_DATA_MODE;
}

/** The browser's cache key for one route answer. The mode is part of it, so a
 *  sample answer can never be handed to a Real selection, or the reverse. */
export const liqRemoteKey = (coin: string, exchange: string, range: string, mode: LiqDataMode) =>
  `${coin}|${exchange}|${range}|${mode}`;

/** The sample source's id (the server chain's cache keys start with it, so it
 *  never shares an entry with a real source) and its names. */
export const SAMPLE_SOURCE_ID = "sigma-sample";
export const SAMPLE_SOURCE_NAME = "Sample heatmap";
/** The line the Signals card prints for it. Never "CoinGlass". */
export const SAMPLE_SOURCE_LABEL = "Sample heatmap · documented-shape fixture, not market data";
/** The chart popover's Source line while the sample is drawn. */
export const SAMPLE_POPOVER_SOURCE = "Sample data";
