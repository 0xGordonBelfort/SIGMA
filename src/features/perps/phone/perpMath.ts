// The arithmetic of a perps trade as the phone's screens write it: what an
// amount puts up as margin, where a trade would be liquidated, what a price
// move comes to on that margin, and what a trade does to one that is open.
//
// Pure: it reads nothing, sends nothing and decides nothing about an order.
// An open trade's own figures (entry, liquidation, margin, profit) are the
// venue's wherever the venue gives them; what is worked out here is what it
// cannot say yet, the trade being typed, and the practice run's.
//
// CROSS MARGIN, as every account here trades (hl/exec.ts setLeverage): the
// whole account stands behind each trade, so the liquidation price depends on
// the account's value and not on the margin put up for one trade. The venue's
// published formula:
//   liq = price - side * margin available / size / (1 - l * side)
//   margin available = account value - maintenance margin required
//   l = the maintenance rate, half the initial margin at the market's
//       maximum leverage
// perpMath.check.ts runs it on the figures of the approved drawings.

export type PerpSide = "long" | "short";

/** +1 for a long, -1 for a short. */
export const signOf = (side: PerpSide): 1 | -1 => (side === "long" ? 1 : -1);

/** The side of a signed size, as the venue writes one. */
export const sideOfSize = (coins: number): PerpSide => (coins < 0 ? "short" : "long");

const usable = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** What an amount puts up as margin at a leverage. */
export const marginOf = (sizeUsd: number, leverage: number): number => (leverage > 0 ? sizeUsd / leverage : sizeUsd);

/** What the account keeps back for a limit order that waits: its margin, unless it
 *  goes against what is open. */
export const marginWaiting = (order: { side: PerpSide; usd: number; leverage: number }, open: { side: PerpSide } | null): number =>
  open !== null && open.side !== order.side ? 0 : marginOf(order.usd, order.leverage);

/** The share of a trade's value the venue keeps it open on. */
export const maintenanceRate = (maxLeverage: number): number => (maxLeverage > 0 ? 1 / (2 * maxLeverage) : 0);

/** The price at which the venue would close a trade of `coins`, held or about
 *  to be, on an account worth `accountValue`. Null where there is none to
 *  give: a figure is missing, or the account could carry the trade to a price
 *  of nothing (a long far smaller than its account). */
export function liqPrice(o: {
  side: PerpSide;
  /** The market's price now. */
  price: number;
  /** The whole trade's size in coins, unsigned: with an amount being added,
   *  what is open and that together. */
  coins: number;
  accountValue: number;
  /** The market's own maximum, not the leverage picked. */
  maxLeverage: number;
  /** What the account's other trades are kept open on, in dollars. */
  otherMaintenance?: number;
}): number | null {
  if (!usable(o.price) || !usable(o.coins) || !usable(o.accountValue) || !usable(o.maxLeverage)) return null;
  const sign = signOf(o.side);
  const rate = maintenanceRate(o.maxLeverage);
  const spare = o.accountValue - rate * o.coins * o.price - Math.max(0, o.otherMaintenance ?? 0);
  const at = o.price - (sign * spare) / o.coins / (1 - rate * sign);
  if (!Number.isFinite(at) || at <= 0) return null;
  // An account already short of its maintenance has no such price ahead.
  return sign * (o.price - at) > 0 ? at : null;
}

/** What a price comes to on the margin put up, in percent: a 2% move for a
 *  trade at 10x is 20%. */
export const gainOnMargin = (side: PerpSide, base: number, at: number, leverage: number): number =>
  usable(base) ? signOf(side) * (at / base - 1) * 100 * leverage : 0;

/** The price at which a trade has made `gainPct` on its margin: the other way
 *  round. */
export const priceAtGain = (side: PerpSide, base: number, gainPct: number, leverage: number): number =>
  base * (1 + (signOf(side) * gainPct) / 100 / (leverage > 0 ? leverage : 1));

/** A trade's profit in dollars at a price. `coins` is signed. */
export const profitAt = (coins: number, entry: number, price: number): number => coins * (price - entry);

/** One open trade, as the practice run keeps it. */
export interface PerpHeld {
  /** Signed: above zero a long, under it a short. */
  coins: number;
  entry: number;
  leverage: number;
}

/** Anything under this many coins is nothing left. */
const DUST = 1e-9;

/** Where a trade of `usd` that waits for its price would be liquidated: on the
 *  account as it will be worth there, and with what is open. Against what is open
 *  only what is left over of it opens anything: null where nothing is. */
export function liqAhead(o: {
  side: PerpSide;
  /** The price it waits for. */
  price: number;
  usd: number;
  /** What is open in the market, its size unsigned. */
  open: { side: PerpSide; coins: number } | null;
  /** The price the account's value was read at. */
  mark: number | null;
  accountValue: number | null;
  maxLeverage: number;
  otherMaintenance?: number;
}): number | null {
  if (o.accountValue === null || !usable(o.price) || !usable(o.usd)) return null;
  const { open } = o;
  const against = open !== null && open.side !== o.side;
  const fresh = o.usd / o.price - (against ? open.coins : 0);
  if (!(fresh > DUST)) return null;
  return liqPrice({
    side: o.side,
    price: o.price,
    coins: fresh + (open && !against ? open.coins : 0),
    accountValue: o.accountValue + (open && usable(o.mark) ? profitAt(signOf(open.side) * open.coins, o.mark, o.price) : 0),
    maxLeverage: o.maxLeverage,
    otherMaintenance: o.otherMaintenance,
  });
}

/** What a trade of `usd` at `price` makes of what is open: the same side adds
 *  (its entry the average of the two), the other side takes away, and what is
 *  left over of it opens the other way. `realized` is the profit taken. */
export function withTrade(
  was: PerpHeld | null,
  trade: { side: PerpSide; usd: number; price: number; leverage: number }
): { held: PerpHeld | null; realized: number } {
  if (!usable(trade.usd) || !usable(trade.price)) return { held: was, realized: 0 };
  const added = (signOf(trade.side) * trade.usd) / trade.price;
  if (!was || Math.abs(was.coins) <= DUST) {
    return { held: { coins: added, entry: trade.price, leverage: trade.leverage }, realized: 0 };
  }
  const total = was.coins + added;
  if (Math.sign(was.coins) === Math.sign(added)) {
    const entry = (was.coins * was.entry + added * trade.price) / total;
    return { held: { coins: total, entry, leverage: trade.leverage }, realized: 0 };
  }
  const closed = Math.min(Math.abs(added), Math.abs(was.coins)) * Math.sign(was.coins);
  const realized = profitAt(closed, was.entry, trade.price);
  if (Math.abs(total) <= DUST) return { held: null, realized };
  return Math.sign(total) === Math.sign(was.coins)
    ? { held: { ...was, coins: total }, realized }
    : { held: { coins: total, entry: trade.price, leverage: trade.leverage }, realized };
}

/** What a trade did, for the screen that says so. */
export interface PerpResult {
  /** What it left open. */
  held: PerpHeld | null;
  /** It only took from what was open: some of it, or all of it. */
  closed: PerpClosed | null;
  /** The dollars of it that opened or added, at its own price. */
  openedUsd: number;
  /** It closed what was open and went on the other way. */
  turned: boolean;
}
export interface PerpClosed {
  side: PerpSide;
  whole: boolean;
  profitUsd: number;
  /** What it put back in the balance. */
  backUsd: number;
}

/** Closing so many coins of what is open, at a price. */
export function closedPart(was: PerpHeld, coins: number, price: number): PerpClosed {
  const open = Math.abs(was.coins);
  const sold = Math.min(coins, open);
  const profitUsd = profitAt(Math.sign(was.coins) * sold, was.entry, price);
  return {
    side: sideOfSize(was.coins),
    whole: sold >= open * 0.9995,
    profitUsd,
    backUsd: backToBalance((marginOf(open * was.entry, was.leverage) * sold) / open, profitUsd, 1),
  };
}

/** What a trade of so many coins made of what was open before it. */
export function tradeResult(was: PerpHeld | null, trade: { side: PerpSide; coins: number; price: number; leverage: number }): PerpResult {
  const { side, coins, price, leverage } = trade;
  const { held } = withTrade(was, { side, usd: coins * price, price, leverage });
  const against = was !== null && Math.abs(was.coins) > DUST && sideOfSize(was.coins) !== side;
  if (!against) return { held, closed: null, openedUsd: coins * price, turned: false };
  const over = coins - Math.abs(was.coins);
  return over > DUST
    ? { held, closed: null, openedUsd: over * price, turned: true }
    : { held, closed: { ...closedPart(was, coins, price), whole: held === null }, openedUsd: 0, turned: false };
}

/** A label on a chart's price scale: as many places as the step between two of
 *  them needs, and no more ("$49,400", "$0.0125"). */
export function axisPrice(v: number, step: number): string {
  let places = step > 0 && Number.isFinite(step) ? Math.min(8, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))) : 0;
  const whole = step * 10 ** places;
  if (places < 8 && Math.abs(whole - Math.round(whole)) > 1e-6) places += 1;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })}`;
}

/** What closing `share` of a trade (0 to 1) puts back in the balance: that
 *  share of the margin it holds, and of its profit. Never under nothing. */
export const backToBalance = (margin: number, profit: number, share: number): number =>
  Math.max(0, (margin + profit) * Math.min(1, Math.max(0, share)));
