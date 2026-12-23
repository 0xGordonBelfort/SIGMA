// The phone buy and sell flow's arithmetic and wording of numbers. Pure: no
// React, no fetch, no clock. phoneTradeMath.check.ts runs every rule.
//
// The diamond rates are the points engine's own (src/lib/points.ts), never a
// copy: that engine recomputes a trader's diamonds from their indexed trades,
// and this file only says what one trade of a given size comes to under the
// same two constants.
import { SELL_DIAMONDS_PER_USD, TRADE_DIAMONDS_PER_USD } from "@/lib/points";

export type TradeSide = "buy" | "sell";

/** The most one order may be, in dollars: the ticket's own ceiling
 *  (TradePanel's slider and typed field stop at the same figure). */
export const MAX_ORDER_USD = 15_000;

/** The three amounts of the reference's Quick trades drawer. */
export const QUICK_AMOUNTS = [25, 100, 250] as const;

/** The reference keypad's shares: of the cash when buying, of the position
 *  when selling. */
export const SHARES = [10, 25, 50, 100] as const;

export type Key = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "back";

/** The amount's text after one more key. Dollars and cents only: one point,
 *  two places after it, no leading zeros, and nothing past MAX_ORDER_USD (a
 *  key that would go over is ignored, as a full field ignores a key). */
export function pressKey(text: string, key: Key): string {
  if (key === "back") return text.slice(0, -1);
  if (key === ".") {
    if (text.includes(".")) return text;
    return text === "" ? "0." : `${text}.`;
  }
  const point = text.indexOf(".");
  if (point !== -1 && text.length - point > 2) return text;
  const next = text === "0" ? key : text + key;
  return amountOf(next) > MAX_ORDER_USD ? text : next;
}

/** The dollars a typed amount stands for. "", "0." and "." are zero. */
export function amountOf(text: string): number {
  const n = Number.parseFloat(text);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The big figure: what was typed, with separators in the dollars and the
 *  cents left exactly as typed ("$1,250.5", "$0.", "$0"). */
export function amountLabel(text: string): string {
  if (text === "") return "$0";
  const point = text.indexOf(".");
  const whole = point === -1 ? text : text.slice(0, point);
  const cents = point === -1 ? "" : text.slice(point);
  const grouped = (whole === "" ? "0" : whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${grouped}${cents}`;
}

/** A dollar figure as amount text: at most two places, no trailing zeros
 *  ("25", "12.5", "7.03"). Rounded DOWN to the cent, so a share of a balance
 *  never asks for a cent the balance does not have. */
export function textOf(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "";
  const cents = Math.floor(Math.min(MAX_ORDER_USD, usd) * 100 + 1e-6);
  if (cents <= 0) return "";
  const s = (cents / 100).toFixed(2);
  return s.replace(/\.?0+$/, "");
}

/** A share of a balance in dollars, to the cent, rounded down. Null while
 *  the balance is not known. */
export function shareOf(balanceUsd: number | null, pct: number): number | null {
  if (balanceUsd == null || !Number.isFinite(balanceUsd) || balanceUsd <= 0) return balanceUsd == null ? null : 0;
  return Math.floor(balanceUsd * pct + 1e-6) / 100;
}

/** "$25" or "$25.50": a dollar amount on a button. Whole dollars drop the
 *  cents; anything else keeps both. */
export function dollars(usd: number): string {
  if (!Number.isFinite(usd)) return "—";
  const cents = Math.round(usd * 100);
  return cents % 100 === 0
    ? `$${(cents / 100).toLocaleString("en-US")}`
    : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Typed dollars to wei at the live ETH/USD rate, gwei-granular. Null while
 *  the rate is unknown: a Robinhood order is never sized at a guessed price.
 *  The same arithmetic as the desktop ticket's (TradeViewV2 usdToWei). */
export function usdToWei(usd: number, ethUsd: number | null): bigint | null {
  if (!ethUsd || ethUsd <= 0 || !Number.isFinite(ethUsd)) return null;
  if (!Number.isFinite(usd) || usd <= 0) return 0n;
  return BigInt(Math.floor((usd / ethUsd) * 1e9)) * 1_000_000_000n;
}

/** What is being traded, for the diamond rate. */
export type DiamondClass = "meme" | "stock";

/** The diamonds one trade of `usd` dollars comes to, by the founder's locked
 *  rule D9 (2026-12-11): "The meme-token buy rate equals the perps and stock
 *  rate, the same per dollar on buys and sells. Only meme-token sells earn the
 *  lighter rate." So 1 for every $5 on a buy and on either side of a stock
 *  trade, and 1 for every $20 on a meme-token sell. Floored, as the engine
 *  floors: a buy under $5 and a meme sell under $20 are zero by the rate. */
export function tradeDiamonds(side: TradeSide, usd: number, asset: DiamondClass = "meme"): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  const rate = side === "sell" && asset === "meme" ? SELL_DIAMONDS_PER_USD : TRADE_DIAMONDS_PER_USD;
  return Math.floor(usd * rate + 1e-9);
}

/** The least a thesis market is seeded with. Founder, 2026-12-23: "it is 100
 *  dollars minimum to seed a market" (and the decisions register,
 *  2026-12-11: "$100 author seed: approved"). */
export const SEED_MIN_USD = 100;
/** The most one seed may be: the market route's own ceiling for a position. */
export const SEED_MAX_USD = 10_000;
/** The seed screen's quick amounts, from the floor up. */
export const SEED_AMOUNTS = [100, 250, 500, 1000] as const;

/** The diamonds a seed comes to. Founder, 2026-12-23: "The users should get
 *  diamonds based on money they spend seeding a market just as if they were
 *  buying a token or stock. If there is a transaction it gains diamonds." So
 *  the buy rate, 1 for every $5, on the dollars seeded. */
export function seedDiamonds(usd: number): number {
  return tradeDiamonds("buy", usd, "stock");
}

// ── A thesis target typed as a market cap ───────────────────────────────
// Founder, 2026-12-23: "When I choose my target for my thesis I should be
// able to choose market cap or USD with a tiny little arrow toggle type
// thing." A thesis keeps ONE price as its target (the route's
// `targetPriceUsd`), so a target typed as a market cap is turned into the
// price it stands for: a token's market cap moves with its price (the supply
// moves with neither), so the two targets stand in today's own ratio.

/** The price a market-cap target stands for, from today's price and today's
 *  market cap. Null when either of today's figures is missing. */
export function capTargetToPrice(capTargetUsd: number, priceUsd: number | null, capUsd: number | null): number | null {
  if (!(capTargetUsd > 0) || priceUsd == null || capUsd == null || !(priceUsd > 0) || !(capUsd > 0)) return null;
  const price = capTargetUsd * (priceUsd / capUsd);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** The market cap a price target stands for: the same ratio, the other way. */
export function priceTargetToCap(priceTargetUsd: number, priceUsd: number | null, capUsd: number | null): number | null {
  if (!(priceTargetUsd > 0) || priceUsd == null || capUsd == null || !(priceUsd > 0) || !(capUsd > 0)) return null;
  const cap = priceTargetUsd * (capUsd / priceUsd);
  return Number.isFinite(cap) && cap > 0 ? cap : null;
}

/** A market cap as it is typed into the target field, three figures and the
 *  Filters sheet's own letters: "1.5b", "807m", "25k" (lib/filters/parse's
 *  parseAbbrev reads it back). */
export function capText(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "";
  for (const [size, letter] of [
    [1e9, "b"],
    [1e6, "m"],
    [1e3, "k"],
  ] as const) {
    const n = Number((usd / size).toPrecision(3));
    if (n >= 1) return `${n}${letter}`;
  }
  return String(Number(usd.toPrecision(3)));
}

// ── The position's average entry, after the trade just made ──────────────
// GET /api/positions/entry answers from the app's trade records, which are a
// few seconds behind a fill. So right after a buy the page may hold the
// position as it stood BEFORE that buy, and adds the buy itself; once the
// records show the buy, the answer is taken as it is.

/** The records' answer about a position (lib/portfolio/positionEntry). */
export interface RecordedEntry {
  /** Whole tokens the records leave held. */
  tokens: number;
  /** A launch: average entry ÷ the price of the asset's latest trade. */
  avgRatio: number | null;
  /** A stock: the average entry in dollars, as paid. */
  avgEntryUsd: number | null;
  /** The trade just made is already among the fills read. */
  included: boolean;
}

/** The recorded position's average entry as a dollar price at today's price:
 *  a stock's own figure, or a launch's ratio times today's price. Null with
 *  nothing held on record. */
export function recordedEntryPrice(recorded: RecordedEntry | null, priceNow: number | null): number | null {
  if (!recorded || !(recorded.tokens > 0)) return null;
  if (recorded.avgEntryUsd != null && recorded.avgEntryUsd > 0) return recorded.avgEntryUsd;
  if (recorded.avgRatio != null && recorded.avgRatio > 0 && priceNow != null && priceNow > 0) return recorded.avgRatio * priceNow;
  return null;
}

/** The average entry to show after a trade of `usd` dollars at `priceNow`:
 *  the whole position's, with the trade just made counted exactly once.
 *  Null where there is nothing to say (a sell with no position on record). */
export function entryAfterTrade(o: { side: TradeSide; usd: number; priceNow: number | null; recorded: RecordedEntry | null }): number | null {
  const prior = recordedEntryPrice(o.recorded, o.priceNow);
  // A sell does not move the average: what is left was entered where it was.
  if (o.side === "sell") return prior;
  const price = o.priceNow != null && o.priceNow > 0 ? o.priceNow : null;
  // The records already hold this buy: their answer is the position's.
  if (o.recorded?.included) return prior ?? price;
  if (price === null) return prior;
  if (!(o.usd > 0)) return prior ?? price;
  // Nothing held before it on record: this buy is the position.
  if (prior === null || !o.recorded || !(o.recorded.tokens > 0)) return price;
  const bought = o.usd / price;
  return (o.recorded.tokens * prior + o.usd) / (o.recorded.tokens + bought);
}

/** How far along its track the slide's thumb is, 0 to 1. */
export function slideProgress(dx: number, track: number): number {
  if (!(track > 0)) return 0;
  return Math.max(0, Math.min(1, dx / track));
}

/** A slide confirms once the thumb is let go this far along. */
export const SLIDE_COMMIT = 0.86;
