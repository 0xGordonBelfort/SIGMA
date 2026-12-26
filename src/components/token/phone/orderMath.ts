// The chart's orders: a limit order and a take profit / stop loss pair, set
// from the token page's two order buttons (OrderDrawers.tsx). Pure: no React,
// no fetch, no clock of its own. orderMath.check.ts runs every rule.
//
// Founder, 2026-12-23: "to the right of ALL, is a seri[e]s of three buttons.
// What I want to do is add in two more small little icon buttons. A clock icon
// for limit orders, the user should be able to deploy a limit order straight
// from looking at the chart. Even if he doesn't already have a position or
// even if he does have an open position, maybe he's looking to gain more
// exposure or sell small haircuts of profits. The second small icon button
// added to this row is a target symbol. For TP/ SL which means take profits
// and stop loss. They should be able to activate and utilize these mechanics
// on a stock, on a meme, on an alt coin, NFT token. Anything on our platform
// that has a chart."
// WHERE THE TWO ARE OPENED FROM: the clock in the page's top row, over a choice
// of the two, and a button for each on the expanded chart (OrderMenu.tsx has the
// founder's words). Of the drawers: they "look perfect tho!"
//
// ── ONE LIMIT ORDER PER CHART ──
// Founder, 2026-12-24, after trying several side by side: "Going back to just
// one limit order per chart. The reason for this is display room. Maybe we
// will allow more on the desktop version. But on Mo[b]ile for now it's just
// one." A buy or a sell; it holds its place until it is cancelled or, once a
// buy has filled, until what it bought is sold. It is set once and then left
// ("set it and forget it"): "our system executes the trade if the range hits".
// A limit BUY can carry its own take profit and stop: "They should be able to
// set a take profit and stop loss in their limit order just in case it fills,
// thier trade would play out exactly how they planned it".
//
// ── ⚠️ WHAT IS BEHIND AN ORDER TODAY: NOTHING THAT CAN FILL IT ──
// Read before wiring anything to these. On 2026-12-23 the app has, for every
// spot asset (a Solana launch, a Robinhood launch, a registry stock, an
// outside token):
//   • no table to keep an order in, no route to place one, nothing that
//     watches a price and acts (features/automation is a list in the browser
//     and a dry run; the price alerts' five-minute sweep only notifies);
//   • no way for Sigma to trade for a user who is not there: every spot trade
//     is signed in the browser, by the user's wallet, at the moment it is
//     made, and the app holds no key that can sign for them (the multi-wallet
//     design chose that on purpose and left a signer "only after counsel has
//     opined").
// A stock cannot be sold from Sigma at all yet, and an outside token cannot be
// traded here either way. Only perps has resting limit orders and TP / SL, on
// its venue's test network: its phone page sets real ones, in drawers made of
// the same parts (features/perps/phone).
// So an order made on a token's page is KEPT IN THE BROWSER (useTokenOrders)
// and DRAWN ON THE CHART, and nothing fills it. For that reason the two
// buttons are offered on sample tokens only (PhoneTokenPage), by the
// founder's own rule for a control that cannot act yet (2026-10-19, pinned by
// verify-honest-actions: "wired to the real server path ... or hidden until
// it can be"). A stop loss that looks armed and is not is the worst case of
// what that rule is for. The founder has been told, with what a real one needs:
// an orders table, a watcher, and above all the founder's decision on who signs
// when the user is away.

import { targetCapText, targetUsdText } from "./targetPick";

export type OrderKind = "limit-buy" | "limit-sell" | "take-profit" | "stop-loss";

export interface TokenOrder {
  id: string;
  kind: OrderKind;
  /** The level, as a price in dollars. */
  priceUsd: number;
  /** A limit order's size in dollars: what to spend (a buy), or how much of
   *  the position to sell at today's price (a sell typed as dollars). Null:
   *  the size is a share of the position (`pct`), or all of it. */
  usd: number | null;
  /** A sell's share of the position, 1 to 100, where its percent chip set it.
   *  A take profit and a stop loss sell all of it. */
  pct: number | null;
  /** When it was placed, in milliseconds. */
  at: number;
  /** The take profit and the stop a limit buy carries, as gains in percent on
   *  the price it buys at. They wait with it and start once it has filled.
   *  Left out where it carries none. */
  tpPct?: number | null;
  slPct?: number | null;
  /** When a limit buy filled, in milliseconds: from then on it is a trade
   *  that is held. Left out while it waits. */
  filledAt?: number | null;
}

/** A limit order, a buy or a sell: the clock's drawer has these. */
export const isLimit = (order: Pick<TokenOrder, "kind">): boolean => order.kind === "limit-buy" || order.kind === "limit-sell";

export const ORDER_NAME: Record<OrderKind, string> = {
  "limit-buy": "Limit buy",
  "limit-sell": "Limit sell",
  "take-profit": "Take profit",
  "stop-loss": "Stop loss",
};

/** Buys are green and sells rose, as the page's Buy and Sell are. A take
 *  profit is green and a stop loss rose, as the perps ticket draws them. */
export const ORDER_TONE: Record<OrderKind, "up" | "down"> = {
  "limit-buy": "up",
  "limit-sell": "down",
  "take-profit": "up",
  "stop-loss": "down",
};

/** A level that waits OVER today's price (a limit sell, a take profit) or
 *  under it (a limit buy, a stop loss). */
export const ORDER_ABOVE: Record<OrderKind, boolean> = {
  "limit-buy": false,
  "limit-sell": true,
  "take-profit": true,
  "stop-loss": false,
};

/** Why a level cannot stand where it is, in the words its button says; null
 *  when it can. An order on the wrong side of today's price would not wait:
 *  a limit buy over the price is simply a buy now, and a stop over it would
 *  go off at once. */
export function levelProblem(kind: OrderKind, priceUsd: number | null, nowUsd: number | null): string | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || !(priceUsd > 0)) return null;
  if (nowUsd == null || !Number.isFinite(nowUsd) || !(nowUsd > 0)) return null;
  if (ORDER_ABOVE[kind]) return priceUsd > nowUsd ? null : "Set it over today's price";
  return priceUsd < nowUsd ? null : "Set it under today's price";
}

/** "Buy $100.00 at $1,400", "Sell 25% at $1,650", "Sell all at $2,000". With
 *  `level`, the level is written as the caller reads it ("$791M MC"). A buy
 *  that has filled is "Bought $100.00 at $1,400". */
export function orderWords(order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct" | "filledAt">, level?: string): string {
  const at = `at ${level ?? targetUsdText(order.priceUsd)}`;
  if (order.kind === "limit-buy") return `${order.filledAt != null ? "Bought" : "Buy"} ${money(order.usd)} ${at}`;
  if (order.pct != null && order.pct < 100) return `Sell ${Math.round(order.pct)}% ${at}`;
  if (order.usd != null && order.kind === "limit-sell") return `Sell ${money(order.usd)} ${at}`;
  return `Sell all ${at}`;
}

/** What a limit order says once it has filled: "Bought $100.00 of GOAT at
 *  $0.666", "Sold 25% of your GOAT at $0.814". On a sample token it is called
 *  what the after-trade screen calls it: "Sample buy: $100.00 of GOAT ...". */
export function fillWords(order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct">, ticker: string, level?: string, sample = false): string {
  const at = `at ${level ?? targetUsdText(order.priceUsd)}`;
  if (order.kind === "limit-buy") return `${sample ? "Sample buy:" : "Bought"} ${money(order.usd)} of ${ticker} ${at}`;
  const sold = sample ? "Sample sell:" : "Sold";
  if (order.pct != null && order.pct < 100) return `${sold} ${Math.round(order.pct)}% of your ${ticker} ${at}`;
  if (order.usd != null && order.kind === "limit-sell") return `${sold} ${money(order.usd)} of ${ticker} ${at}`;
  return `${sold} all your ${ticker} ${at}`;
}

function money(usd: number | null): string {
  if (usd == null || !Number.isFinite(usd)) return "—";
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ── A LEVEL IS READ AS A PRICE OR AS A MARKET CAP ───────────────────────────
// Founder, 2026-12-23, of the order drawers: "The user should be able to use
// price or market cap." An order keeps its level as a price (TokenOrder);
// the unit is only how it is read, and it is the reader's choice for the
// page (useTokenOrders.useOrderUnit): the drawers, the saved orders and the
// chart's own words for a level all follow it.

/** The unit a level is read in: its price in dollars, or the market cap that
 *  price is. */
export type LevelUnit = "usd" | "mc";

/** A level's figure in a unit: "$0.703" as a price, "$703M" as the market cap
 *  that price is. With no market cap to scale by, it is the price. */
export function levelText(priceUsd: number, unit: LevelUnit, nowUsd: number | null, capUsd: number | null): string {
  if (unit === "mc" && nowUsd != null && nowUsd > 0 && capUsd != null && capUsd > 0) return targetCapText(capUsd * (priceUsd / nowUsd));
  return targetUsdText(priceUsd);
}

/** A level's price and market cap together, for small print: "$1.11 · $1.11B
 *  MC". With no market cap, the price alone. */
export function levelMetrics(priceUsd: number, nowUsd: number | null, capUsd: number | null): string {
  const price = targetUsdText(priceUsd);
  if (nowUsd == null || !(nowUsd > 0) || capUsd == null || !(capUsd > 0)) return price;
  return `${price} \u00b7 ${targetCapText(capUsd * (priceUsd / nowUsd))} MC`;
}

/** The orders as the chart's own levels, in its unit (market cap): a dashed
 *  line with the order's name where the level is in view, its name and
 *  figure at the plot's edge where it is not (TokenChart `levels`). The
 *  figure is written in the reader's unit. */
export function orderLevels(
  orders: readonly TokenOrder[],
  priceUsd: number | null,
  capUsd: number | null,
  unit: LevelUnit = "usd"
): { value: number; label: string; text: string }[] {
  if (priceUsd == null || !(priceUsd > 0) || capUsd == null || !(capUsd > 0)) return [];
  return orders.map((o) => ({ value: capUsd * (o.priceUsd / priceUsd), label: ORDER_NAME[o.kind], text: levelText(o.priceUsd, unit, priceUsd, capUsd) }));
}

// ── A LIMIT ORDER'S LEVEL IS SET BY A BAR ───────────────────────────────────
// Founder, 2026-12-23, of what the two buttons open: "when you tap on them it
// just opens a drawer that lets you set and save your chosen options. Two
// drawers. One for each icon". In a drawer a level is set by sliding a bar
// (SlideBar, the look he chose for the market drawer's closing date), never
// typed: his own reason for the target chart holds here too ("if someone
// misspells the market cap and puts 3$ instead of 3 billion that is a
// problem"). A limit order's bar has distances from today's price, in
// percent, on the side that order waits on.

export type LimitKind = "limit-buy" | "limit-sell";
export type ExitKind = "take-profit" | "stop-loss";

/** How far from today's price a limit order's bar can set its level, in
 *  percent. Close steps near the price, wider ones further out. A limit buy
 *  stops at three quarters under. */
export const LEVEL_STEPS: Record<LimitKind, readonly number[]> = {
  "limit-buy": [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 75],
  "limit-sell": [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500],
};

/** Where each bar stands as its drawer opens: 5% under for a limit buy, 10%
 *  over for a limit sell. */
export const LEVEL_START: Record<LimitKind, number> = { "limit-buy": 5, "limit-sell": 10 };

/** The price a step stands for: that many percent under today's price for a
 *  buy, over it for a sell. */
export function levelAt(kind: LimitKind, nowUsd: number, pct: number): number {
  return ORDER_ABOVE[kind] ? nowUsd * (1 + pct / 100) : nowUsd * (1 - pct / 100);
}

/** "5% under", "50% over", "7.5% under". */
export function stepWords(kind: LimitKind, pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}% ${ORDER_ABOVE[kind] ? "over" : "under"}`;
}

/** The size of a limit order given in dollars, typed on the buy screen or
 *  taken from the bolt's own preset (lib/quickbuy.ts: one amount for both
 *  ways, spent by a buy and brought in by a sell). A sell of as much as is
 *  held, or more, is a sell of all of it. */
export function limitSize(kind: LimitKind, usd: number, heldUsd: number | null): { usd: number | null; pct: number | null } {
  if (kind === "limit-sell" && heldUsd != null && usd >= heldUsd) return { usd: null, pct: 100 };
  return { usd, pct: null };
}

// ── A TAKE PROFIT AND A STOP ARE SET BY THE GAIN ────────────────────────────
// Founder, 2026-12-23, of the first TP / SL drawer, whose bars set a price:
// "we should make the tp and SL metrics go based on % that the trader wants
// to gain. And the metrics can be small and in greyed out but change as the
// metrics change in real time. Traders really only care about their % of
// gains." So each bar's places are GAINS ON THE POSITION, in percent, and the
// price and market cap a gain comes to are the small print (levelMetrics).
//
// WHAT A GAIN IS COUNTED FROM (gainBase). The position's average entry, where
// the reader holds the token and the entry is on record (a Sigma launch, a
// registry stock, a practice run). Otherwise today's price: a position opened
// now would be entered there.
//
// WHICH GAINS A BAR OFFERS (gainPlaces). Only those whose price waits on the
// right side of today's (levelProblem). A take profit stands over today's
// price and never under the entry: a "profit" under the entry is not one, so
// a position under water is offered break-even and up. A stop stands under
// today's price, which for a position in profit includes gains: a stop that
// locks profit in.
//
// A LEVERAGED TRADE'S GAIN IS ON ITS MARGIN (GainTerms). At x10 a price 5% up
// is a gain of 50%, and a short gains as the price falls. Its bars offer the
// same gains, each at the price that gain comes to there; a stop never stands
// past the price the trade would be liquidated at, where it would be too late.
//
// AN ORDER STILL KEEPS A PRICE. The gain is how the level is chosen and read.
// What is kept (TokenOrder.priceUsd) is the price that gain came to when it
// was set, so an order means the same thing after the entry moves; its gain
// is worked out again from the entry each time it is shown.

/** How a price turns into a gain: a token held is 1 up at 1 times. */
export interface GainTerms {
  /** 1 gains as the price climbs, -1 as it falls. */
  side: 1 | -1;
  leverage: number;
  /** Where the trade would be liquidated; null while it is not known. */
  liqUsd?: number | null;
}
const HELD: GainTerms = { side: 1, leverage: 1 };
/** The furthest a perps level may stand from today's price: nine tenths of it
 *  (the venue's order builder, hl/exec.ts, refuses past that). */
const FARTHEST = 0.9;

/** What a gain is counted from: the reader's average entry where there is
 *  one, else today's price. */
export function gainBase(entryUsd: number | null, nowUsd: number): number {
  return entryUsd != null && Number.isFinite(entryUsd) && entryUsd > 0 ? entryUsd : nowUsd;
}

/** Every gain a bar could be set to, in percent, from -90 up: close steps
 *  near nothing, wider ones further out, and past +100 the same five steps
 *  in every decade (+150, +200, +300, +500, +1,000, +1,500, ...), so a
 *  position up a hundredfold still has a take profit to set. */
const GAIN_LADDER: readonly number[] = (() => {
  const out = [-90, -75, -60, -50, -40, -30, -25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100];
  for (let scale = 1; scale <= 1e6; scale *= 10) for (const g of [150, 200, 300, 500, 1000]) out.push(g * scale);
  return out;
})();
/** A take profit's bar has this many places at the most (the gains go on
 *  for ever; a stop's end at -90). */
const TAKE_PROFIT_PLACES = 15;

/** The price a gain comes to: the base, that many percent up (or down). */
export function gainLevel(baseUsd: number, gainPct: number, terms: GainTerms = HELD): number {
  return baseUsd * (1 + (terms.side * gainPct) / (100 * terms.leverage));
}

/** A price as a gain on the base, in percent. */
export function gainOf(baseUsd: number, priceUsd: number, terms: GainTerms = HELD): number {
  return (priceUsd / baseUsd - 1) * 100 * terms.side * terms.leverage;
}

/** The gains a bar offers, in the bar's own order: from the place nearest
 *  today's price outward. A take profit's climb from the first gain over
 *  today's price (and never from under the entry); a stop's fall from the
 *  first under it, down to -90. */
export function gainPlaces(kind: ExitKind, baseUsd: number, nowUsd: number, terms?: GainTerms): number[] {
  if (!(baseUsd > 0) || !(nowUsd > 0)) return [];
  const { side } = terms ?? HELD;
  /** How far past today's price a gain's level is, the way the trade gains. */
  const past = (g: number) => (gainLevel(baseUsd, g, terms) - nowUsd) * side;
  /** A perps level: a price, near enough to be taken, and a stop's on this side
   *  of the liquidation. */
  const stands = (g: number) => {
    if (!terms) return true;
    const level = gainLevel(baseUsd, g, terms);
    if (!(level > 0) || Math.abs(level / nowUsd - 1) > FARTHEST) return false;
    return kind === "take-profit" || terms.liqUsd == null || (level - terms.liqUsd) * side > 0;
  };
  if (kind === "take-profit") return GAIN_LADDER.filter((g) => g >= 0 && past(g) > 0 && stands(g)).slice(0, TAKE_PROFIT_PLACES);
  return GAIN_LADDER.filter((g) => past(g) < 0 && stands(g)).reverse();
}

/** A gain as the page writes a signed figure: "+50%", "\u221220%", "0%",
 *  "+7.5%", "+1,500%". One decimal under ten percent, whole from there. */
export function gainText(gainPct: number): string {
  const a = Math.abs(gainPct);
  const n = a >= 10 ? Math.round(a) : Math.round(a * 10) / 10;
  if (!(n > 0)) return "0%";
  return `${gainPct > 0 ? "+" : "\u2212"}${n.toLocaleString("en-US")}%`;
}

/** A take profit and a stop under the amount on a buy screen: "TP +50% · SL −20%".
 *  Null with neither. */
export function exitWords(takeProfit: number | null, stopLoss: number | null): string | null {
  const set = [...(takeProfit !== null ? [`TP ${gainText(takeProfit)}`] : []), ...(stopLoss !== null ? [`SL ${gainText(stopLoss)}`] : [])];
  return set.length > 0 ? set.join(" · ") : null;
}

/** The place nearest a gain, so a drawer opens with its bar where a kept
 *  level is. Null with no places. */
export function nearestPlace(places: readonly number[], gainPct: number): number | null {
  if (places.length === 0 || !Number.isFinite(gainPct)) return null;
  let best = 0;
  for (let i = 1; i < places.length; i += 1) if (Math.abs(places[i] - gainPct) < Math.abs(places[best] - gainPct)) best = i;
  return best;
}

/** A gain held to the farthest its bar offers now. What ends a perps bar, the price
 *  the trade would be liquidated at, moves with its size and its leverage. */
export function gainWithin(kind: ExitKind, gain: number | null, places: readonly number[]): number | null {
  if (gain === null || places.length === 0) return gain;
  const end = places[places.length - 1];
  return kind === "take-profit" ? Math.min(gain, end) : Math.max(gain, end);
}

// ── WHICH ORDERS THE CHART DRAWS ────────────────────────────────────────────
// Founder, 2026-12-23, once the orders' levels were on the chart: "Inside both
// of these new mechanics modals we need a small toggle that you can switch
// back and forth and that determines if you see the text and metrics on the
// chart. Because I like what you just did but maybe ppl don't want to see
// that always. It can be on by default and then able to be turned off."
// So each drawer carries a switch for its own orders' place on the chart: the
// limit orders, and the take profit and stop. Both are on until turned off.
// It is a choice about the chart only: an order hidden from it is still kept,
// still listed in its drawer, and its button is still lit.

/** Whether each drawer's orders are drawn on the chart. */
export interface OrderLines {
  /** The limit orders (the clock's drawer). */
  limit: boolean;
  /** The take profit and the stop (the TP/SL drawer). */
  exit: boolean;
}

/** On until turned off. */
export const ORDER_LINES_ON: OrderLines = { limit: true, exit: true };

/** The orders the chart draws: all of them, less the kinds whose drawer has
 *  its switch off. */
export function ordersOnChart(orders: readonly TokenOrder[], lines: OrderLines): readonly TokenOrder[] {
  if (lines.limit && lines.exit) return orders;
  return orders.filter((o) => (isLimit(o) ? lines.limit : lines.exit));
}

/** An order as the chart draws it. `of`: the limit buy that carries this take
 *  profit or stop. Left out on an order of its own. */
export interface DrawnOrder extends TokenOrder {
  of?: string;
}

/** The orders as the chart draws them. A limit buy stands with the take
 *  profit and the stop it carries, so the whole plan is on the chart; once it
 *  has filled its own level is behind it and only those two still wait. */
export function drawnOrders(orders: readonly TokenOrder[]): DrawnOrder[] {
  return orders.flatMap((o) => {
    const exit = (kind: ExitKind, pct: number | null | undefined): DrawnOrder[] =>
      o.kind === "limit-buy" && pct != null ? [{ id: `${o.id}:${kind}`, of: o.id, kind, priceUsd: gainLevel(o.priceUsd, pct), usd: null, pct: null, at: o.at }] : [];
    const exits = [...exit("take-profit", o.tpPct), ...exit("stop-loss", o.slPct)];
    return o.filledAt != null ? exits : [o, ...exits];
  });
}

// ── THE ORDERS, WRITTEN ALONG THE TOP OF THE CHART ─────────────────────────
// First written at the chart's left edge, over and under the line. Founder,
// 2026-12-24: "same size and font color ... I also want it to where if the user
// clicks on those metrics with his thumb the metrics change from price to
// market cap back and forth"; and, once they had stood under the market cap:
// "let's try all three spread out on one eyeline. At the top of the chart.
// Don't scrunch the chart"; and of that line: "look good, let's keep market
// cap as default and if you tap that eyeline they change to price". So every
// order the chart draws is named on one line, whether its level is in the
// chart's view or not, highest first, with an arrow for the side of today's
// price it stands on. Its unit is its own (useTokenOrders.useLineUnit): it
// never changes how a drawer reads.
//
// WITH MORE THAN ONE LINE HOLDS, the count at its end turns it. The same day,
// shown an open trade's take profit and stop beside a limit order's own, "+2"
// counting the two there was no room for: "I like the plus two with one line
// better. Maybe if I hit the plus two with my thumb it'll cycle to the next
// open order metrics". So the orders are laid into lines, one of them is on
// the chart, and a tap on the count brings the next.

/** As many as fit on the line, spread out. */
export const NOTES_MOST = 3;
/** The letters the line has room for with a gap between each (358px of the
 *  chart's 10px text). Past it the names are written short. */
export const NOTES_LETTERS = 66;
const SHORT_NAME: Record<OrderKind, string> = {
  "limit-buy": "Buy",
  "limit-sell": "Sell",
  "take-profit": "TP",
  "stop-loss": "SL",
};

/** The orders laid into lines of at most NOTES_MOST. A limit buy that carries a
 *  take profit or a stop has a line of its own, with them: next to the open
 *  trade's nobody could say whose was whose. After those come the open trade's
 *  take profit and stop, with any limit order that carries none. */
export function noteLines(orders: readonly DrawnOrder[]): DrawnOrder[][] {
  const carriers = [...new Set(orders.flatMap((o) => (o.of != null ? [o.of] : [])))];
  const lines = carriers.map((id) => orders.filter((o) => o.of === id || o.id === id));
  const rest = orders.filter((o) => o.of == null && !carriers.includes(o.id)).sort((a, b) => Number(isLimit(a)) - Number(isLimit(b)));
  for (let i = 0; i < rest.length; i += NOTES_MOST) lines.push(rest.slice(i, i + NOTES_MOST));
  return lines;
}

/** One of those lines: "Take profit $1.11 \u25b2", "Limit buy $0.666 \u25bc", highest
 *  first. `turn` is how many times its count has been tapped, and `more` is
 *  that count: the figures that stand on the other lines. */
export function orderNotes(
  orders: readonly DrawnOrder[],
  priceUsd: number | null,
  capUsd: number | null,
  unit: LevelUnit,
  turn = 0
): { notes: { id: string; text: string }[]; more: number } {
  if (priceUsd == null || !(priceUsd > 0)) return { notes: [], more: 0 };
  const lines = noteLines(orders);
  const shown = [...(lines[turn % lines.length] ?? [])].sort((a, b) => b.priceUsd - a.priceUsd);
  const line = (names: Record<OrderKind, string>) =>
    shown.map((o) => ({
      id: o.id,
      text: `${names[o.kind]} ${levelText(o.priceUsd, unit, priceUsd, capUsd)} ${o.priceUsd > priceUsd ? "\u25b2" : "\u25bc"}`,
    }));
  const full = line(ORDER_NAME);
  const letters = full.reduce((sum, n) => sum + n.text.length, 0);
  return { notes: letters > NOTES_LETTERS ? line(SHORT_NAME) : full, more: orders.length - shown.length };
}

/** The place an order takes on a token: there is one take profit, one stop
 *  loss, and one limit order, a buy or a sell. */
function placeOf(kind: OrderKind): "take-profit" | "stop-loss" | "limit" {
  return kind === "take-profit" || kind === "stop-loss" ? kind : "limit";
}

/** A new order laid into the list. It takes the place of the one of its kind
 *  before it: "just one limit order per chart". */
export function withOrder(orders: readonly TokenOrder[], order: TokenOrder): TokenOrder[] {
  return [order, ...orders.filter((o) => placeOf(o.kind) !== placeOf(order.kind))];
}

/** A stored order, checked: anything else in the browser's storage is left out. */
export function soundOrder(v: unknown): TokenOrder | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<TokenOrder>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (o.kind !== "limit-buy" && o.kind !== "limit-sell" && o.kind !== "take-profit" && o.kind !== "stop-loss") return null;
  if (typeof o.priceUsd !== "number" || !Number.isFinite(o.priceUsd) || !(o.priceUsd > 0)) return null;
  const usd = typeof o.usd === "number" && Number.isFinite(o.usd) && o.usd > 0 ? o.usd : null;
  const pct = typeof o.pct === "number" && Number.isFinite(o.pct) && o.pct > 0 && o.pct <= 100 ? o.pct : null;
  if (o.kind === "limit-buy" && usd === null) return null;
  const order: TokenOrder = { id: o.id, kind: o.kind, priceUsd: o.priceUsd, usd, pct, at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0 };
  if (o.kind !== "limit-buy") return order;
  // Only a limit buy carries exits, and only one is held once it has filled.
  if (typeof o.tpPct === "number" && Number.isFinite(o.tpPct) && o.tpPct > 0) order.tpPct = o.tpPct;
  if (typeof o.slPct === "number" && o.slPct > -100 && o.slPct < 0) order.slPct = o.slPct;
  if (typeof o.filledAt === "number" && Number.isFinite(o.filledAt)) order.filledAt = o.filledAt;
  return order;
}
