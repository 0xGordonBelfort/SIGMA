// The Perps market list's sizes: how many rows it shows at a time, and how
// tall its block may get (MarketList.tsx draws the rows, PerpsTab.tsx sizes
// the block). Pure, so it can be checked on its own.
//
// THE LIST SHOWS FOUR ROWS (the mockup's Round 13; founder, 2026-12-07:
// "eight token rows instead of four" was the list filling a tall column with
// rows, and before that "excessive vertical padding" was four rows stretched
// to fill it). So the rows are four, each a quarter of the list's height, and
// the list's height stops where a row would pass MARKET_ROW_MAX_PX on
// screen: what the column has spare after that is the order ticket's
// (PerpsTab's ticketCard).
//
// ON SCREEN, not in the column's own pixels: the column is drawn at the
// page's factor (pageScale.ts), and on a window that is narrow for its
// height that factor leaves the column taller in its own pixels. Measured in
// those, the rows of a 1177 x 937 window stopped at 49px on screen where
// the 1498 x 937 window the design was reviewed at shows them at 58.5. So
// the most is a height on screen, and the block's most in its own pixels
// divides it by the factor (marketBlockMaxPx).

/** The rows the list shows at a time. */
export const MARKET_ROWS = 4;
/** The least a row is given: under it the list shows fewer rows instead. */
export const MARKET_ROW_MIN_PX = 34;
/** The most a row is given, on screen: the 58.5px it has in the mockup at
 *  the window the design was reviewed at (1498 x 937), rounded up. */
export const MARKET_ROW_MAX_PX = 60;
/** What the block holds besides its rows: the search field (32), the gap
 *  under it (8), the bubble's border (2) and padding (9 + 8), the column
 *  labels (14) and the gap under them (3). */
export const MARKET_BLOCK_CHROME_PX = 76;
/** The CSS variable PerpsTab sets to the page's factor (pageScale.ts's
 *  PERPS_SCALE_VAR, named here so this file imports nothing). */
const SCALE_VAR = "--perps-k";

/** The block's most, in the column's own pixels, at the page's factor `k`:
 *  its chrome and four rows of MARKET_ROW_MAX_PX on screen. */
export function marketBlockMaxPx(k: number): number {
  const factor = Number.isFinite(k) && k > 0 ? k : 1;
  return MARKET_BLOCK_CHROME_PX + (MARKET_ROWS * MARKET_ROW_MAX_PX) / factor;
}

/** The same as a CSS length that follows the factor by itself. */
export const MARKET_BLOCK_MAX_CSS = "calc(" + MARKET_BLOCK_CHROME_PX + "px + " + MARKET_ROWS * MARKET_ROW_MAX_PX + "px / var(" + SCALE_VAR + ", 1))";

/** How many whole rows a scroller `height` px tall shows at a time: four,
 *  and where four at MARKET_ROW_MIN_PX do not fit, as many as do, never less
 *  than one. */
export function marketRowsShown(height: number): number {
  if (!(height > 0)) return 1;
  return Math.max(1, Math.min(MARKET_ROWS, Math.floor(height / MARKET_ROW_MIN_PX)));
}
