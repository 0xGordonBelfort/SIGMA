// An order that waits for its price, in words: what Max reads back, and what its card shows.
// Pure: the server writes with it, and so does the practice run. (A perp has words of its own:
// perps/words.ts.)
//
// Founder, 2027-01-01: "I want to make sure that the user can tell maxx ai to set limit orders on
// tokens and perps and stocks and NFTs as well."

import type { ActionCard } from "./types";
import { dollars, shownPrice, shownUnits } from "./words";

export interface Order {
  name: string;
  ticker: string;
  /** What is done when the price is there. */
  then: "buy" | "sell";
  /** What one costs now. */
  now: number;
  /** The price a purchase waits for. */
  at?: number | null;
  /** What a purchase spends. */
  usd?: number | null;
  /** How many of it that buys, or how many are sold. */
  units: number;
  /** Which part of what is held is sold: "all of it", "half of it". */
  part?: string;
  /** It is sold at this one with a gain, and at this one to stop a loss. */
  profit?: number | null;
  loss?: number | null;
  /** Until when it waits (ISO). */
  until: string;
  /** One of a collection, and not so much of a coin. */
  piece?: boolean;
}

/** How far `to` is from `from`, as it is said: "10%", "5.4%". */
export const far = (from: number, to: number): string => `${Number((Math.abs(to / from - 1) * 100).toFixed(1))}%`;
/** A price somebody can listen to. */
const heard = (usd: number): boolean => usd >= 0.01;
/** "10%, to $45,000", and of a price nobody can listen to only how far it is. */
const byAndTo = (now: number, to: number): string => `${far(now, to)}${heard(to) ? `, to ${shownPrice(to)}` : ""}`;

/** "If NVIDIA falls 10%, to $120.87, I buy $50 of it." */
export function orderSaid(o: Order): string {
  const { now, at, profit, loss, name } = o;
  if (o.then === "sell") {
    const part = o.part ?? "all of it";
    if (profit && loss) return `If ${name} gains ${byAndTo(now, profit)}, or drops ${byAndTo(now, loss)}, I sell ${part}.`;
    const to = profit ?? loss ?? now;
    return `If ${name} ${to >= now ? "gains" : "drops"} ${byAndTo(now, to)}, I sell ${part}.`;
  }
  const to = at ?? now;
  if (o.piece) return `If one of the ${name} goes for ${dollars(to)} or less, I buy it.`;
  const first = `If ${name} ${to <= now ? "falls" : "rises"} ${byAndTo(now, to)}, I buy ${dollars(o.usd ?? 0)} of it.`;
  const ends = [profit ? `gained ${far(to, profit)}` : null, loss ? `lost ${far(to, loss)}` : null].filter(Boolean);
  return ends.length ? `${first} Then I sell it once it has ${ends.join(" or ")}.` : first;
}

/** "Buy $50 of BONK at $0.0000212" */
export function orderTitle(o: Order): string {
  const { ticker, now, at, profit, loss } = o;
  if (o.then === "sell") {
    if (profit && loss) return `Sell ${ticker} at +${far(now, profit)} or -${far(now, loss)}`;
    const to = profit ?? loss ?? now;
    return `Sell ${ticker} if it ${to >= now ? "gains" : "drops"} ${far(now, to)}`;
  }
  const price = shownPrice(at ?? now);
  return `Buy ${o.piece ? "one" : `${dollars(o.usd ?? 0)} of`} ${ticker} at ${price}`;
}

const day = (iso: string): string => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric" });

/** Two to four of them, as every card has. */
export function orderLines(o: Order): ActionCard["lines"] {
  const { now, at, profit, loss } = o;
  const until = { name: "Waits until", value: day(o.until) };
  const ends = [profit, loss].filter((p): p is number => !!p).map(shownPrice).join(" or ");
  if (o.then === "sell") {
    const sells = { name: "You sell", value: `${shownUnits(o.units)} ${o.ticker}` };
    if (profit && loss) return [{ name: "Take profit", value: shownPrice(profit) }, { name: "Stop loss", value: shownPrice(loss) }, sells, until];
    return [{ name: "Price now", value: shownPrice(now) }, { name: "Sells at", value: ends }, sells, until];
  }
  const nowLine = { name: o.piece ? "Floor now" : "Price now", value: shownPrice(now) };
  if (o.piece) return [nowLine, { name: "You pay", value: `${dollars(at ?? now)} or less` }, until];
  return [nowLine, { name: "You get", value: `About ${shownUnits(o.units)} ${o.ticker}` }, ...(ends ? [{ name: "Then sells at", value: ends }] : []), until];
}

/** As it is listed while it waits. */
export function orderListed(o: Order): { what: string; when: string } {
  const { profit, loss } = o;
  if (o.then === "sell") return { what: `Sell ${o.part ?? "all of it"}`, when: `At ${[profit, loss].filter((p): p is number => !!p).map(shownPrice).join(" or ")}` };
  return { what: o.piece ? "Buy one" : `Buy ${dollars(o.usd ?? 0)}`, when: `At ${shownPrice(o.at ?? o.now)}` };
}

/** Calling one off, as it still waits: what is read back, and its card. `free`: what is free again then,
 *  dollars and so many of it. */
export function callOff(o: Order, free: { usd: number; units: number }): { said: string; title: string; lines: ActionCard["lines"] } {
  const { name, then, profit, loss } = o;
  const ticker = o.ticker || name;
  const { what, when } = orderListed(o);
  const at = then === "buy" ? (o.at ?? o.now) : profit && loss ? null : (profit ?? loss ?? null);
  const where = at !== null && heard(at) ? ` at ${shownPrice(at)}` : "";
  const order = then === "sell" ? `sell ${(o.part ?? "all of it").replace(/\bit$/, `your ${name}`)}` : `buy ${o.piece ? "one" : dollars(o.usd ?? 0)} of ${o.piece ? "the " : ""}${name}`;
  const [usd, units] = [free.usd > 0, free.units > 0];
  return {
    said: `Calling off the order to ${order}${where}. ${usd && units ? "What waits there is" : usd ? `The ${dollars(free.usd)} is` : `Your ${name} is`} free again then.`,
    title: `Call off ${ticker}: ${what[0].toLowerCase()}${what.slice(1)}`,
    lines: [{ name: what, value: when }, ...(usd ? [{ name: "Free again", value: dollars(free.usd) }] : []), ...(units ? [{ name: usd ? "And" : "Free again", value: `${shownUnits(free.units)} ${ticker}` }] : [])],
  };
}
