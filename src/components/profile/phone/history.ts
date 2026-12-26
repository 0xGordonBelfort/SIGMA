// The money history behind the profile's clock button: what came in, what went
// out, and what was bought and sold with it, by the day. Pure: no React, no
// fetch, and the clock is handed in. history.check.ts runs it.

import { unitOf } from "@/components/token/phone/phoneTokenMath";
import type { Trade } from "./book";

/** Cash in or out, as GET /api/me/history has it for the account's own holder. */
export interface CashMove {
  kind: "in" | "out";
  key: string;
  at: number;
  usd: number;
  /** Where from, or to whom: a network, an @handle, or an address cut short.
   *  Empty where it was not written down. */
  who: string;
}

export type Move = CashMove | { kind: "trade"; key: string; at: number; trade: Trade };

export type MoveKind = "all" | "cash" | "trades";

export interface MoveDay {
  /** "2026-12-26", on the reader's own calendar. */
  day: string;
  words: string;
  moves: readonly Move[];
}

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How many minutes a reader's clock is behind UTC at a moment. It is asked for
 *  each one: summer time is another hour than winter time. */
export type ClockAt = (at: number) => number;
export const localClock: ClockAt = (at) => new Date(at).getTimezoneOffset();

/** The calendar day at `at`. */
const dayAt = (at: number, behind: ClockAt): string => new Date(at - behind(at) * 60_000).toISOString().slice(0, 10);

/** The calendar day before one: by the calendar, for a day that loses or gains
 *  an hour is not 24 hours long. */
const dayBefore = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10);

function wordsFor(day: string, now: number, behind: ClockAt): string {
  const today = dayAt(now, behind);
  if (day === today) return "Today";
  if (day === dayBefore(today)) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number);
  const short = `${MONTHS[m - 1]} ${d}`;
  return String(y) === today.slice(0, 4) ? short : `${short}, ${y}`;
}

/** Newest first, in days. */
export function byDay(moves: readonly Move[], kind: MoveKind, now: number, behind: ClockAt): MoveDay[] {
  const days: { day: string; words: string; moves: Move[] }[] = [];
  const shown = moves.filter((m) => kind === "all" || (m.kind === "trade") === (kind === "trades"));
  for (const m of [...shown].sort((a, b) => b.at - a.at)) {
    const day = dayAt(m.at, behind);
    const last = days[days.length - 1];
    if (last?.day === day) last.moves.push(m);
    else days.push({ day, words: wordsFor(day, now, behind), moves: [m] });
  }
  return days;
}

/** What a move did to the cash: in is more of it, out and a buy are less. A
 *  trade that is only known by its size, or not in dollars, says nothing of it. */
export function cashOf(m: Move): number {
  if (m.kind === "trade") {
    const usd = m.trade.sized ? 0 : (m.trade.usd ?? 0);
    return m.trade.side === "sell" ? usd : -usd;
  }
  return m.kind === "in" ? m.usd : -m.usd;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The least cash there ever was, going through them oldest first. */
export function lowest(moves: readonly Move[]): number {
  let left = 0;
  let low = 0;
  for (const m of [...moves].sort((a, b) => a.at - b.at)) {
    left = cents(left + cashOf(m));
    low = Math.min(low, left);
  }
  return low;
}

export const tradeMoves = (trades: readonly Trade[]): Move[] => trades.map((trade) => ({ kind: "trade", key: trade.key, at: trade.at, trade }));

const FROM = ["Apple Pay", "Solana", "Robinhood", "Coinbase"];

/** The sample's cash moves: with its trades they come to exactly the cash the
 *  sample has, and at no moment had it spent what it did not have. */
export function sampleMoves(handle: string, trades: readonly Trade[], cashUsd: number, now: number): Move[] {
  const h = handle.toLowerCase();
  const u = (k: string) => unitOf(`${h}:cash:${k}`);
  const traded = tradeMoves(trades);
  const spent = -traded.reduce((sum, m) => sum + cashOf(m), 0);
  const first = Math.min(now - 9 * DAY, ...trades.map((t) => t.at)) - 7 * 3_600_000;
  const at = (part: number) => Math.round(first + (now - first) * part);
  const outs: Move[] = [
    { kind: "out", key: "demo-out-1", at: at(0.62 + 0.1 * u("o1")), usd: 25 * Math.round(3 + 6 * u("a1")), who: "@mara" },
    { kind: "out", key: "demo-out-2", at: at(0.9 + 0.06 * u("o2")), usd: 50 * Math.round(2 + 6 * u("a2")), who: "7hQz…k2Vd" },
  ];
  const left = outs.reduce((sum, m) => sum + (m.kind === "trade" ? 0 : m.usd), 0);
  const need = cents(cashUsd + spent + left);
  const part = (share: number) => Math.max(50, Math.round((need * share) / 50) * 50);
  const later: Move[] = [
    { kind: "in", key: "demo-in-2", at: at(0.38 + 0.12 * u("i2")), usd: part(0.12), who: FROM[Math.floor(u("w2") * 2)] },
    { kind: "in", key: "demo-in-3", at: at(0.76 + 0.1 * u("i3")), usd: part(0.17), who: FROM[2 + Math.floor(u("w3") * 2)] },
  ];
  const whole = (ins: readonly Move[]): Move[] => {
    const had = ins.reduce((sum, m) => sum + (m.kind === "trade" ? 0 : m.usd), 0);
    return [{ kind: "in", key: "demo-in-1", at: first, usd: cents(need - had), who: "Solana" }, ...ins, ...outs, ...traded];
  };
  const drawn = whole(later);
  if (lowest(drawn) >= 0) return drawn;
  const early = whole([]);
  const short = -lowest(early);
  if (short <= 0) return early;
  // More of it was out at once than is there now: that much more came in at the
  // start, and was sent out again after the last trade.
  const more = Math.ceil(short / 50) * 50;
  return [...early.map((m) => (m.key === "demo-in-1" && m.kind !== "trade" ? { ...m, usd: cents(m.usd + more) } : m)), { kind: "out", key: "demo-out-3", at: now - 0.03 * DAY, usd: more, who: "7hQz…k2Vd" }];
}
