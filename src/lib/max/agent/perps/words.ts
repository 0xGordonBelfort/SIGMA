// What Max reads back about perps, and what he says when it is done. Pure: the server writes
// with it, out of its own figures, and no model has a word in it.
//
// "With $50" is always what is put in. At 10x that is $500 of the market, which the card has as
// its size.

import { dollars } from "../words";
import { LEVELS, type Level, type Levels, type Not, type PerpAct, type Side } from "./types";

type Line = { name: string; value: string };

/* ── figures and names ──────────────────────────────────────────────────── */

/** "$60,000", "$1,234.50", "$0.12345": as many figures as the exchange takes, because a price
 *  that is waited for has to be the very one. */
export function priceText(usd: number): string {
  const n = usd >= 10_000 ? Math.round(usd) : Number(usd.toPrecision(5));
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n >= 1 && !Number.isInteger(n) ? 2 : 0, maximumFractionDigits: 20 })}`;
}
/** One that nobody knows exactly. */
const roughly = (usd: number): string => priceText(Number(usd.toPrecision(3)));
/** The least there has to be: to the cent, and never a cent less than it is. */
export const atLeast = (usd: number): string => dollars(Math.ceil(usd * 100 - 1e-6) / 100);

export const LEVEL_NAME: Record<Level, string> = { takeProfit: "take profit", stopLoss: "stop loss" };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const both = (kinds: readonly Level[], the = ""): string => kinds.map((k) => `${the}${LEVEL_NAME[k]}`).join(" and ");

/** What is traded, as it is called and as it is written. */
interface On {
  name: string;
  symbol: string;
  side: Side;
}

/* ── opening one ────────────────────────────────────────────────────────── */

export interface Opening extends On, Levels {
  leverage: number;
  putIn: number;
  sizeUsd: number;
  /** The price it waits for. Null: now. */
  at: number | null;
  now: number;
  /** Where the exchange would close it, and what was put in is lost. */
  liquidation: number | null;
}

const ends = ({ takeProfit, stopLoss }: Levels): string => {
  const said = [takeProfit ? `take profit at ${priceText(takeProfit)}` : null, stopLoss ? `stop at ${priceText(stopLoss)}` : null].filter(Boolean);
  return said.length ? ` I ${said.join(" and ")}.` : "";
};

/** "If Bitcoin falls to $60,000, I go 10x long with $50." */
export function openSaid(o: Opening): string {
  const way = `${o.leverage}x ${o.side}`;
  const first =
    o.at === null
      ? `Going ${way} on ${o.name} with ${dollars(o.putIn)}, at about ${priceText(o.now)}.`
      : `If ${o.name} ${o.side === "long" ? "falls" : "rises"} to ${priceText(o.at)}, I go ${way} with ${dollars(o.putIn)}.`;
  return first + ends(o);
}
/** "10x long BTC at $60,000" */
export const openTitle = (o: Pick<Opening, "leverage" | "side" | "symbol" | "at" | "putIn">): string =>
  `${o.leverage}x ${o.side} ${o.symbol} ${o.at === null ? `with ${dollars(o.putIn)}` : `at ${priceText(o.at)}`}`;
/** What its title says already is not in them again. */
export const openLines = (o: Opening): Line[] => [
  ...(o.at === null ? [] : [{ name: "You put in", value: dollars(o.putIn) }]),
  { name: "Size", value: dollars(o.sizeUsd) },
  ...(o.at === null ? [{ name: "Price now", value: priceText(o.now) }] : []),
  ...(o.liquidation ? [{ name: "Liquidation", value: `About ${roughly(o.liquidation)}` }] : []),
  ...LEVELS.flatMap((k) => (o[k] ? [{ name: capital(LEVEL_NAME[k]), value: priceText(o[k]) }] : [])),
];

/* ── closing one ────────────────────────────────────────────────────────── */

export interface Closing extends On {
  /** "all", "half", "25%" */
  part: string;
  /** What is free again then, its gain or loss with it. */
  backUsd: number;
  /** Of the part that is closed. */
  profitUsd: number;
  now: number;
}

/** "All of it", "half of it", "25% of it": a share of what is open, in percent. */
export const partOf = (share: number): string => (share >= 99.95 ? "all" : Math.round(share) === 50 ? "half" : `${Math.max(1, Math.round(share))}%`);

const open = ({ name, side }: Pick<On, "name" | "side">): string => `your ${name} ${side}`;
export const closeSaid = (c: Closing): string => `Closing ${c.part === "all" ? "" : `${c.part} of `}${open(c)}. About ${dollars(c.backUsd)} comes back.`;
export const closeTitle = (c: Pick<Closing, "part" | "symbol" | "side">): string => `Close ${c.part === "all" ? "" : `${c.part} of `}your ${c.symbol} ${c.side}`;
export const closeLines = (c: Closing): Line[] => [
  { name: "You get back", value: `About ${dollars(c.backUsd)}` },
  { name: c.profitUsd >= 0 ? "Up" : "Down", value: dollars(c.profitUsd) },
  { name: "Price now", value: priceText(c.now) },
];

/* ── its take profit and stop loss ──────────────────────────────────────── */

export interface Ending extends On {
  was: Levels;
  is: Levels;
}
const moved = ({ was, is }: Ending): Level[] => LEVELS.filter((k) => was[k] !== is[k]);

/** "On your Bitcoin long, I stop at $57,000." */
export function levelsSaid(e: Ending): string {
  const set = moved(e).filter((k) => e.is[k] !== null);
  const off = moved(e).filter((k) => e.is[k] === null);
  const first = set.length ? `On ${open(e)},${ends({ takeProfit: set.includes("takeProfit") ? e.is.takeProfit : null, stopLoss: set.includes("stopLoss") ? e.is.stopLoss : null })}` : "";
  if (!off.length) return first;
  return first ? `${first} The ${both(off)} comes off.` : `Taking ${both(off, "the ")} off ${open(e)}.`;
}
export function levelsTitle(e: Ending): string {
  const set = moved(e).filter((k) => e.is[k] !== null);
  return set.length ? `${capital(both(set))} on ${e.symbol}` : `No ${both(moved(e))} on ${e.symbol}`;
}
export const levelsLines = (e: Ending): Line[] => LEVELS.map((k) => ({ name: capital(LEVEL_NAME[k]), value: e.is[k] ? priceText(e.is[k]) : "None" }));

/* ── calling one off ────────────────────────────────────────────────────── */

export interface Waiting extends On {
  leverage: number;
  at: number;
  /** What was set aside for it. */
  putIn: number;
}
export const cancelSaid = (w: Waiting): string => `Calling off the ${w.leverage}x ${w.side} on ${w.name} at ${priceText(w.at)}.`;
export const cancelTitle = (w: Waiting): string => `Cancel ${w.leverage}x ${w.side} ${w.symbol} at ${priceText(w.at)}`;
export const cancelLines = (w: Waiting): Line[] => [{ name: "Free again", value: dollars(w.putIn) }];

/** As it is listed while it waits. */
export const waitsWhat = (w: Waiting): { what: string; when: string } => ({ what: `${w.leverage}x ${w.side}, ${dollars(w.putIn)}`, when: `At ${priceText(w.at)}` });

/* ── what became of it ──────────────────────────────────────────────────── */

/** What was asked for and doesn't stand. */
const missingSaid = (missing: readonly Level[]): string =>
  missing.length ? ` The ${both(missing)} ${missing.length > 1 ? "aren't" : "isn't"} set. Say where, and I'll set ${missing.length > 1 ? "them" : "it"}.` : "";

/** What is there of an order that was to open something. */
export interface Opened extends Pick<On, "name" | "side"> {
  leverage: number;
  /** What was put in for the part that was traded. */
  putIn: number;
  /** What it was traded at. Null: not known yet. */
  price: number | null;
  /** All of it, some of it, or none yet. */
  filled: "all" | "some" | "none";
  /** The rest of it still waits for this price. Null: nothing of it does. */
  waitsFor: number | null;
  missing: readonly Level[];
}
export function openedSaid(o: Opened): string {
  const from = o.price === null ? "" : `, from ${priceText(o.price)}`;
  const there = `I'm ${o.leverage}x ${o.side} on ${o.name} with ${dollars(o.putIn)}${from}.`;
  const waits = o.waitsFor === null ? "" : priceText(o.waitsFor);
  const first = o.filled === "none" ? `It waits for ${waits}.` : o.filled === "all" ? there : waits ? `${there} The rest waits for ${waits}.` : `Only some of it went through. ${there}`;
  return first + missingSaid(o.missing);
}

export interface Closed {
  name: string;
  /** All that was to be closed is. */
  whole: boolean;
  /** "all", "half", "25%": what was to be closed. */
  part: string;
  price: number | null;
  /** What it made, less what closing it cost. Null: not known yet. */
  profitUsd: number | null;
}
export function closedSaid(c: Closed): string {
  const at = c.price === null ? "" : ` at ${priceText(c.price)}`;
  const made = c.profitUsd === null || Math.abs(c.profitUsd) < 0.01 ? "" : `, ${c.profitUsd > 0 ? "up" : "down"} ${dollars(c.profitUsd)}`;
  if (!c.whole) return `Only some of it closed${at}${made}. Say it again for the rest.`;
  return c.part === "all" ? `It's closed${at}${made}.` : `${capital(c.part)} of it is closed${at}${made}.`;
}

/** Its take profit and stop loss as they stand. `left`: what was to come off, and is still there. */
export function levelsSet(is: Levels, missing: readonly Level[] = [], left: readonly Level[] = []): string {
  const stand = LEVELS.filter((k) => is[k] !== null && !missing.includes(k));
  const said = stand.length ? `${capital(stand.map((k) => `${LEVEL_NAME[k]} at ${priceText(is[k] as number)}`).join(", "))}.` : missing.length || left.length ? "" : "There's no take profit or stop loss on it now.";
  return `${said}${missingSaid(missing)}${left.length ? ` The ${both(left)} ${left.length > 1 ? "are" : "is"} still on it. Say it again.` : ""}`.trim();
}

const after = (said: string, o: Opened | null): string => (o ? `${said} ${openedSaid(o)}` : said);
/** `o`: what some of it had opened by then. Null: none of it had. */
export const cancelledSaid = (o: Opened | null): string => after("It's called off.", o);
/** It was there first. `o`: what is open now. Null: nothing is any more. */
export const filledFirst = (o: Opened | null): string => after("That one had gone through by then.", o);

/* ── why not ────────────────────────────────────────────────────────────── */

const WHY: Record<Not, string> = {
  money: "There isn't enough in my perps account for that.",
  small: "That's too small for this market.",
  nobody: "Nobody took the other side.",
  price: "The price moved too far while I was at it.",
  level: "The price is past that take profit or stop loss by now.",
  gone: "There was nothing left of it.",
  full: "This market doesn't take that much right now.",
  key: "I can't get into my perps account from here right now.",
  refused: "That didn't go through.",
};
/** What it did not do is part of every one of them: nobody has to guess about their money. */
export const notSaid = (why: Not, act: PerpAct["act"]): string => `${WHY[why]} Nothing was ${act === "open" || act === "close" ? "traded" : "changed"}.`;

export const PERP_SAY = {
  noMoney: "There's no money in my perps account yet. Add some on my card at the top.",
  notHere: "Perps can't be traded where you are.",
  off: "I can't trade perps right now.",
  noPrices: "I can't see the perps prices right now. Nothing was done. Try again in a moment.",
  cantCheck: "I can't check my perps account right now. Nothing was done. Try again in a moment.",
  paused: "I'm paused, so nothing was traded.",
  notAllowed: "I'm not allowed to trade perps. Say let you trade perps, and I will.",
  noOrder: "That one isn't waiting any more.",
} as const;

/** On the card, where dollars are moved by a slide. */
export const MOVE_SAY = {
  tooMuch: "There isn't that much free. Nothing was moved.",
  opening: "The first $1 opens the account. Add more than that.",
  notNow: "Can't move it right now. Nothing was moved.",
  noAccount: "Couldn't set up its perps account. Nothing was moved. Try again in a moment.",
  /** It goes on from where it was: none is sent twice. */
  noAnswer: "No answer yet. Slide again to finish it.",
} as const;
/** "at 3:41 PM", and the day with it where that isn't today. By the clock that they look at. */
export function atTime(at: number): string {
  const then = new Date(at);
  // Some browsers put a narrow space before the PM, which not every typeface has.
  const time = then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  return `${then.toDateString() === new Date().toDateString() ? "" : `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })} `}at ${time}`;
}
/** One from before is there, and what was asked for now isn't done yet. */
export const movedBefore = (way: "in" | "out", usd: number, at: number): string => `You ${way === "in" ? "added" : "withdrew"} ${dollars(usd)} ${atTime(at)}. Slide again.`;
