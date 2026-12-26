// What the chart of a market shows of the reader's own trade and limit order: a line
// at each level, and one line of words along its top.
//
// The rules are the token page's (token/phone/orderMath.ts, "THE ORDERS, WRITTEN ALONG
// THE TOP OF THE CHART", with the founder's words for each): a limit order that carries
// a take profit or a stop has the line to itself, with them; the open trade's levels are
// on another, and the count at the end turns from one to the next. What is a perps
// market's own is the price a trade would be liquidated at, and that a level is a price.
//
// Pure. perpNotes.check.ts runs it.

import { NOTES_LETTERS, NOTES_MOST, type OrderLines } from "../../../components/token/phone/orderMath";
import { perpUsdText } from "../../../components/token/phone/targetPick";
import type { PerpLimit } from "./perpSent";

export interface PerpLevel {
  id: string;
  name: string;
  /** Where the line has no room for the name. */
  short: string;
  at: number;
  /** The limit order it is of. */
  of?: number;
}

/** The levels the chart draws, by each drawer's own switch. */
export function chartLevels(
  trade: { takeProfitUsd: number | null; stopLossUsd: number | null; liqUsd: number | null } | null,
  waiting: readonly Pick<PerpLimit, "oid" | "side" | "priceUsd" | "takeProfitUsd" | "stopLossUsd">[],
  lines: OrderLines
): PerpLevel[] {
  const level = (id: string, name: string, short: string, at: number | null | undefined, of?: number): PerpLevel[] =>
    at == null ? [] : [{ id, name, short, at, ...(of === undefined ? {} : { of }) }];
  const pair = (id: string, tp: number | null | undefined, sl: number | null | undefined, of?: number) => [
    ...level(`${id}tp`, "Take profit", "TP", tp, of),
    ...level(`${id}sl`, "Stop loss", "SL", sl, of),
  ];
  return [
    ...(lines.exit ? pair("", trade?.takeProfitUsd, trade?.stopLossUsd) : []),
    ...level("liq", "Liq.", "Liq.", trade?.liqUsd),
    ...(lines.limit ? waiting : []).flatMap((o) => [
      ...level(`${o.oid}`, `Limit ${o.side}`, o.side === "long" ? "Long" : "Short", o.priceUsd, o.oid),
      ...pair(`${o.oid}:`, o.takeProfitUsd, o.stopLossUsd, o.oid),
    ]),
  ];
}

/** One of those lines of words, highest first: "Limit long $47,361 \u25bc". `turn` is how
 *  many times its count has been tapped, `more` what stands on the other lines. */
export function perpNotes(levels: readonly PerpLevel[], priceUsd: number, turn = 0): { notes: { id: string; text: string }[]; more: number } {
  const carriers = [...new Set(levels.flatMap((l) => (l.of !== undefined && l.id !== `${l.of}` ? [l.of] : [])))];
  const lines = carriers.map((oid) => levels.filter((l) => l.of === oid));
  const rest = levels.filter((l) => l.of === undefined || !carriers.includes(l.of));
  for (let i = 0; i < rest.length; i += NOTES_MOST) lines.push(rest.slice(i, i + NOTES_MOST));
  const shown = [...(lines[turn % lines.length] ?? [])].sort((a, b) => b.at - a.at);
  const line = (by: "name" | "short") => shown.map((l) => ({ id: l.id, text: `${l[by]} ${perpUsdText(l.at)} ${l.at >= priceUsd ? "\u25b2" : "\u25bc"}` }));
  const full = line("name");
  const letters = full.reduce((sum, n) => sum + n.text.length, 0);
  return { notes: letters > NOTES_LETTERS ? line("short") : full, more: levels.length - shown.length };
}
