// The money history behind the profile's clock button: what came in, what went
// out, and what was bought and sold with it, by the day. Pure: no React, no
// fetch, and the clock is handed in. history.check.ts runs it.

import { unitOf } from "@/components/token/phone/phoneTokenMath";
import type { Trade } from "./book";

export type Move =
  | { kind: "in" | "out"; key: string; at: number; usd: number; /** Where from, or to whom. */ who: string }
  | { kind: "trade"; key: string; at: number; trade: Trade };

export type MoveKind = "all" | "cash" | "trades";

export interface MoveDay {
  /** "2026-12-26", on the reader's own calendar. */
  day: string;
  words: string;
  moves: readonly Move[];
}

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The calendar day at `at`, for a clock `offset` minutes behind UTC
 *  (Date.getTimezoneOffset). */
const dayAt = (at: number, offset: number): string => new Date(at - offset * 60_000).toISOString().slice(0, 10);

function wordsFor(day: string, now: number, offset: number): string {
  if (day === dayAt(now, offset)) return "Today";
  if (day === dayAt(now - DAY, offset)) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number);
  const short = `${MONTHS[m - 1]} ${d}`;
  return String(y) === dayAt(now, offset).slice(0, 4) ? short : `${short}, ${y}`;
}

/** Newest first, in days. */
export function byDay(moves: readonly Move[], kind: MoveKind, now: number, offset: number): MoveDay[] {
  const days: { day: string; words: string; moves: Move[] }[] = [];
  const shown = moves.filter((m) => kind === "all" || (m.kind === "trade") === (kind === "trades"));
  for (const m of [...shown].sort((a, b) => b.at - a.at)) {
    const day = dayAt(m.at, offset);
    const last = days[days.length - 1];
    if (last?.day === day) last.moves.push(m);
    else days.push({ day, words: wordsFor(day, now, offset), moves: [m] });
  }
  return days;
}

/** What a move did to the cash: in is more of it, out and a buy are less. */
export function cashOf(m: Move): number {
  if (m.kind === "trade") return m.trade.side === "sell" ? m.trade.usd : -m.trade.usd;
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

const FROM = ["Apple Pay", "Solana", "Robinhood Chain", "Coinbase"];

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
  return lowest(drawn) >= 0 ? drawn : whole([]);
}
