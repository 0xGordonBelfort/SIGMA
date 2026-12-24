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

// ── How long a thesis market stays open ─────────────────────────────────
// Founder, 2026-12-23, on the three presets (24h, 7d, 30d) the drawer first
// had: "you should have a sliding bar to pick between 24 hours and 30 days.
// As it sits we only have a few basic options." So every whole day from one
// to thirty, on a bar. The route takes the hours (1 to 720).

export const CLOSES_MIN_DAYS = 1;
export const CLOSES_MAX_DAYS = 30;
/** Where the bar starts: a week, the middle of his old three. */
export const CLOSES_DEFAULT_DAYS = 7;
/** The days that carry a small mark on the bar: one, two and three weeks
 *  (the desktop margin slider it is drawn after has three marks too). */
export const CLOSES_WEEKS = [7, 14, 21] as const;

/** The days a place on the bar stands for, kept inside the bar. */
export function closesDays(days: number): number {
  if (!Number.isFinite(days)) return CLOSES_DEFAULT_DAYS;
  return Math.max(CLOSES_MIN_DAYS, Math.min(CLOSES_MAX_DAYS, Math.round(days)));
}

/** The words a market's question uses: "24 hours" for the first day (his
 *  own words for that end of the bar), then "2 days" to "30 days". */
export function closesWords(days: number): string {
  const d = closesDays(days);
  return d === 1 ? "24 hours" : `${d} days`;
}

// ── What a plain sell took ──────────────────────────────────────────────
// Founder, 2026-12-23: "Obviously if you just sold you don't have a position.
// So on a plain spot sell, the position metric should read exit. The user
// will still see what they took for profits and the target bubble becomes a
// 're-entry' bubble."

/** The profit a sale of `usd` dollars took: what was sold, less what those
 *  same tokens cost at the position's average entry. Null where the entry is
 *  not known: a profit is never guessed. */
export function saleProfit(usd: number, entryUsd: number | null, priceUsd: number | null): number | null {
  if (!Number.isFinite(usd) || !(usd > 0)) return null;
  if (entryUsd == null || priceUsd == null || !(entryUsd > 0) || !(priceUsd > 0)) return null;
  const profit = usd * (1 - entryUsd / priceUsd);
  return Number.isFinite(profit) ? profit : null;
}

// ── A thesis target read as a market cap ────────────────────────────────
// Founder, 2026-12-23: "When I choose my target for my thesis I should be
// able to choose market cap or USD with a tiny little arrow toggle type
// thing." A thesis keeps ONE price as its target (the route's
// `targetPriceUsd`). A token's market cap moves with its price (the supply
// moves with neither), so a price target and the market cap it stands for
// are in today's own ratio.

/** The market cap a price target stands for, from today's price and today's
 *  market cap. Null when either of today's figures is missing. */
export function priceTargetToCap(priceTargetUsd: number, priceUsd: number | null, capUsd: number | null): number | null {
  if (!(priceTargetUsd > 0) || priceUsd == null || capUsd == null || !(priceUsd > 0) || !(capUsd > 0)) return null;
  const cap = priceTargetUsd * (capUsd / priceUsd);
  return Number.isFinite(cap) && cap > 0 ? cap : null;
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

// ── A TRADE THAT MAY HAVE GONE THROUGH ──────────────────────────────────────
// An engine that throws has not always failed. A trade can be sent, and the
// answer to it lost: the network never confirmed in time, the phone went
// through a tunnel. Told "that failed, try again", the reader trades twice; an
// order filled by a slide would be offered for a second one. So an error is
// asked which side of the send it is on, and anything that may have gone out
// is said to have, never that nothing happened.

/** What is said of one, in place of the engine's own words for the step that
 *  failed. */
export const MAY_HAVE_SENT = "Your trade may have gone through. Check your position before trying again.";

/** A node that ANSWERED a send with a no: the trade did not go out. */
const NODE_REFUSED = /simulation failed|blockhash not found|signature verification|too large|too many requests|\b(400|401|403|413|429)\b|insufficient/i;

/** Could the trade that ended in this error have gone out all the same?
 *  Told from the code the engines put on it:
 *    CONFIRM_FAILED  Solana: sent, and its confirmation could not be read
 *    TIMEOUT         Robinhood: sent, and its receipt could not be read
 *    UNCONFIRMED     a stock: signed, and the rail's answer was lost
 *    SEND_FAILED     Solana, the send itself: nothing went out where the node
 *                    refused it (it gave the program's logs, or its reason);
 *                    where no answer came back, nobody knows
 *  Every other code is a trade that never left, or one that landed and
 *  failed: either way nothing was traded. */
export function mayHaveSent(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown; logs?: unknown; programError?: unknown };
  if (e.code === "CONFIRM_FAILED" || e.code === "TIMEOUT" || e.code === "UNCONFIRMED") return true;
  if (e.code !== "SEND_FAILED") return false;
  if ((Array.isArray(e.logs) && e.logs.length > 0) || e.programError) return false;
  return !NODE_REFUSED.test(typeof e.message === "string" ? e.message : "");
}
