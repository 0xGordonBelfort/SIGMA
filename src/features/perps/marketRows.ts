// How many rows the Perps market list shows at a time (MarketList.tsx draws
// them). Pure, so it can be checked on its own.

/** A row's height as designed; the rows the bubble shows at the least (the
 *  design's four) when it is short of room for them at that height; and the
 *  least height a row is then given. */
const ROW_PX = 40;
const ROWS_WHEN_TIGHT = 4;
const ROW_MIN_PX = 34;

/** How many whole rows a scroller `height` px tall shows at a time: as many
 *  as it holds at ROW_PX, and where it cannot hold four of those, as many as
 *  it holds at ROW_MIN_PX, up to four and never less than one. */
export function marketRowsShown(height: number): number {
  if (!(height > 0)) return 1;
  if (height >= ROWS_WHEN_TIGHT * ROW_PX) return Math.floor(height / ROW_PX);
  return Math.max(1, Math.min(ROWS_WHEN_TIGHT, Math.floor(height / ROW_MIN_PX)));
}
