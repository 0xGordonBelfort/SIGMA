import "server-only";

// A Sigma launch's candles by window and by candle size, cut from its own
// indexed trades, for the phone's chart (GET /api/launchpad/[mint]/chart with
// `window=`). The board's outside coins have the same from their market feed:
// marketTokens/priceHistory.ts. Which size fits which window is candleSizes.ts.
//
// The same two tapes that route has always read, in the same unit: the curve's
// trades (TokenTrade) and, once the launch has graduated, its pool's swaps
// (DexSwap). A price is SOL for one whole token × 1e15; the page hangs the
// candles from the launch row's dollars.

import { prisma } from "@/lib/prisma";
import {
  CANDLE_MS,
  candleCount,
  candleStart,
  cutCandles,
  drawnSize,
  type CandleSize,
  type ChartWindow,
  type Tick,
} from "@/lib/marketTokens/candleSizes";
import { HISTORY_RUNUP, type HistoryPoint } from "@/lib/marketTokens/priceHistory";

/** The most rows read of each tape: the newest, for the chart's right edge. */
const MOST_ROWS = 20_000;
/** ALL reads this far back. No launch here is older. */
const YEAR_MS = 365 * 24 * 60 * 60_000;
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

const CURVE = { createdAt: true, pricePerToken: true, solLamports: true } as const;
const POOL = { createdAt: true, solLamports: true, tokensRaw: true } as const;

const ofCurve = (row: { createdAt: Date; pricePerToken: unknown; solLamports: bigint }): Tick => ({
  t: row.createdAt.getTime(),
  p: Number(row.pricePerToken),
  v: Number(row.solLamports) / 1e9,
});
/** A swap has no price column: what was paid for what was got. */
const ofPool = (row: { createdAt: Date; solLamports: bigint; tokensRaw: bigint }): Tick => {
  const sol = Number(row.solLamports) / 1e9;
  const tokens = Number(row.tokensRaw) / 10 ** TOKEN_DECIMALS;
  return { t: row.createdAt.getTime(), p: tokens > 0 ? (sol / tokens) * 1e15 : 0, v: sol };
};

/** Every trade from `since` on, oldest first. */
async function tradesFrom(mint: string, since: number): Promise<Tick[]> {
  const page = { where: { mint, createdAt: { gte: new Date(since) } }, orderBy: { createdAt: "desc" }, take: MOST_ROWS } as const;
  const [curve, pool] = await Promise.all([
    prisma.tokenTrade.findMany({ ...page, select: CURVE }),
    prisma.dexSwap.findMany({ ...page, select: POOL }),
  ]);
  return [...curve.map(ofCurve), ...pool.map(ofPool)]
    .filter((one) => one.p > 0)
    .sort((a, b) => b.t - a.t)
    .slice(0, MOST_ROWS)
    .reverse();
}

/** The last price paid before a moment. */
async function priceBefore(mint: string, at: number): Promise<number | null> {
  const last = { where: { mint, createdAt: { lt: new Date(at) } }, orderBy: { createdAt: "desc" } } as const;
  const [curve, pool] = await Promise.all([
    prisma.tokenTrade.findFirst({ ...last, select: CURVE }),
    prisma.dexSwap.findFirst({ ...last, select: POOL }),
  ]);
  const both = [curve && ofCurve(curve), pool && ofPool(pool)].filter((one) => one !== null && one.p > 0) as Tick[];
  return both.sort((a, b) => b.t - a.t)[0]?.p ?? null;
}

/** `points` carries a run-up before the window, for the indicators that need
 *  one; the window is the last `shown` of them. `candle` is the size they are
 *  drawn in: the reader's pick where the window can hold it. */
export async function launchCandles(
  mint: string,
  window: ChartWindow,
  picked: CandleSize | null
): Promise<{ candle: CandleSize; shown: number; points: HistoryPoint[] }> {
  const now = Date.now();
  const reach = (size: CandleSize, age: number | null) => {
    const count = candleCount(window, size, age) ?? 1;
    return { count, from: candleStart(now - (count + HISTORY_RUNUP) * CANDLE_MS[size], size) };
  };
  // ALL goes by how old the launch is, and that is its first trade: a year of
  // them is read, as this chart's ALL always has.
  const every = window === "all" ? await tradesFrom(mint, now - YEAR_MS) : null;
  const age = every && every.length > 0 ? now - every[0].t : null;
  const candle = drawnSize(window, picked, age, true);
  const { count, from } = reach(candle, age);
  const trades = every ?? (await tradesFrom(mint, from));
  const older = trades.filter((one) => one.t < from);
  let before: number | null = older[older.length - 1]?.p ?? null;
  // The price as the window opened, where no trade that was read says it.
  if (before === null && every === null && !trades.some((one) => one.t < now - count * CANDLE_MS[candle])) {
    before = await priceBefore(mint, from);
  }
  const points = cutCandles(trades, candle, from, now, before).map(({ t, ...c }) => ({ t: new Date(t).toISOString(), ...c }));
  return { candle, shown: Math.min(points.length, count), points };
}
