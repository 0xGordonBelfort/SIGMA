// The figures at the top of the phone's profile, as arithmetic. Pure: no
// React, no fetch, no clock. worthMath.check.ts runs the rules below.

import { countCompact, unitOf } from "@/components/token/phone/phoneTokenMath";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The four windows of the balance, as the reference has them. */
export const WORTH_RANGES = [
  { key: "24h", label: "24h", said: "24h" },
  { key: "7d", label: "7d", said: "7d" },
  { key: "30d", label: "30d", said: "30d" },
  { key: "all", label: "All", said: "all time" },
] as const;
export type WorthRange = (typeof WORTH_RANGES)[number]["key"];

/** What an account was worth across one window: evenly spaced, oldest first,
 *  the last of them what it is worth now. */
export interface WorthLine {
  points: readonly number[];
  spanMs: number;
}
export type WorthLines = Readonly<Record<WorthRange, WorthLine>>;

const MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "$1,204" and ".43": the cents sit a step back from the dollars. */
export function splitUsd(usd: number): { whole: string; cents: string } {
  const [whole, cents] = MONEY.format(Math.abs(usd)).split(".");
  return { whole: `${usd <= -0.005 ? "-" : ""}$${whole}`, cents: `.${cents}` };
}

/** "+$1,204.11", "-$0.01". Nothing at all has no sign. */
export function signedUsd(usd: number): string {
  const text = `$${MONEY.format(Math.abs(usd))}`;
  return Math.abs(usd) < 0.005 ? text : `${usd < 0 ? "-" : "+"}${text}`;
}

/** The desktop's sample book (lib/profile-demo) has three windows. The fourth
 *  opens on the day the account was made, at a small part of what it is worth
 *  today, and never at less than nothing. */
export function sampleLines(
  handle: string,
  book: { valueUsd: number; ranges: Record<"24h" | "7d" | "30d", { points: readonly number[] }> },
  joinedMs: number
): WorthLines {
  const n = 48;
  const opened = book.valueUsd * (0.12 + 0.2 * unitOf(`all:${handle}`));
  const all = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    if (i === n - 1) return book.valueUsd;
    const stir = (unitOf(`all:${handle}:${i}`) - 0.5) * 0.26 * Math.sin(Math.PI * Math.min(1, t * 1.05));
    return Math.max(0, opened + (book.valueUsd - opened) * Math.pow(t, 1.35) + book.valueUsd * stir);
  });
  return {
    "24h": { points: book.ranges["24h"].points, spanMs: DAY },
    "7d": { points: book.ranges["7d"].points, spanMs: 7 * DAY },
    "30d": { points: book.ranges["30d"].points, spanMs: 30 * DAY },
    all: { points: all, spanMs: Math.max(31 * DAY, joinedMs) },
  };
}

/** Where a line stands in a box: its highest point at `top`, its lowest at
 *  `foot`. One that never moved runs through the middle. */
export function placeLine(points: readonly number[], end: number, top: number, foot: number): { x: number; y: number }[] {
  const last = points.length - 1;
  if (last < 1) return [];
  const hi = Math.max(...points);
  const lo = Math.min(...points);
  const y = (v: number) => (hi > lo ? top + ((hi - v) / (hi - lo)) * (foot - top) : (top + foot) / 2);
  return points.map((v, i) => ({ x: (i / last) * end, y: y(v) }));
}

/** Which point a finger is on. */
export function pointAt(x: number, end: number, count: number): number {
  if (count < 2 || !(end > 0)) return 0;
  return Math.max(0, Math.min(count - 1, Math.round((x / end) * (count - 1))));
}

/** When a point was, in the words its window needs. */
export function pointWhen(line: WorthLine, i: number, now: number): string {
  const at = new Date(now - line.spanMs * (1 - i / (line.points.length - 1)));
  if (line.spanMs <= DAY) return at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (line.spanMs <= 7 * DAY) return at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" });
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(line.spanMs > 300 * DAY ? { year: "numeric" } : {}) });
}

/** "4d", "7h", "14m": to the nearest of its biggest unit. */
export function holdWords(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(seconds / 3_600);
  return hours < 24 ? `${hours}h` : `${Math.round(seconds / 86_400)}d`;
}

/** Of the people the reader follows, how many follow this one. */
export const mutualWords = (n: number): string => `${countCompact(n)} ${n === 1 ? "mutual" : "mutuals"}`;

/** How far a row of figures shrinks so that it is whole on one line of the page
 *  (354 of a phone's 390): its letters, what one takes, and what the rest of the
 *  row does. */
export const oneLine = (letters: number, each: number, rest: number): number => Math.min(1, 354 / (rest + each * letters));

/** One of the hundred with the most diamonds, once more than a hundred people
 *  have any. The board is best first (lib/points-leaderboard). */
export function inTopHundred(board: readonly { id: string; points: number }[], id: string): boolean {
  return (board[100]?.points ?? 0) > 0 && board.slice(0, 100).some((u) => u.id === id);
}
