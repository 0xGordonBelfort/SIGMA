// Pure helpers for the thesis row and Create Thesis: number formats, the
// fill's average price, the fill's direction, and the search order.
//
// No server import and no React: the client, the server and the gate's pure
// checks (src/lib/thesis/thesis.check.ts) all load this file.

import type { ThesisAssetClass, ThesisStance } from "./types";

/** The minus sign every loss is written with (never a hyphen). */
export const MINUS = "−";

function decimalsFor(abs: number): number {
  if (abs >= 1) return 2;
  if (abs === 0) return 2;
  // Below a dollar, keep four significant digits: $0.4120, $0.00001234.
  const lead = -Math.floor(Math.log10(abs));
  return Math.min(12, Math.max(2, lead + 3));
}

/** "$93,190.00", "$0.4120", "$0.00001234". Null or not finite → "—". */
export function fmtUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const d = decimalsFor(abs);
  let s = abs.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  if (abs < 1 && d > 2) {
    // Drop trailing zeros past the significant digits, keeping two decimals.
    const [whole, frac = ""] = s.split(".");
    const trimmed = frac.replace(/0+$/, "");
    s = `${whole}.${trimmed.length < 2 ? trimmed.padEnd(2, "0") : trimmed}`;
  }
  return `${n < 0 ? MINUS : ""}$${s}`;
}

/** A profit: "+$127.00", "−$12.40", "$0.00". Null → "—". */
export function fmtSignedUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n === 0 || Math.abs(n) < 0.005) return "$0.00";
  return n > 0 ? `+${fmtUsd(n)}` : fmtUsd(n);
}

/** A perp's leverage as a thesis writes it, in front of its side: "x10". */
export function leverageLabel(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return `x${Math.round(n)}`;
}

/** The side a thesis is on, as its card writes it. Founder, 2026-12-24: "the
 *  long or short needs the multiplier next to it like x10 LONG. And can switch
 *  to short or bullish or bearish". And his rule of 2026-12-11: "Plain thesis
 *  with no leverage uses bullish or bearish. Leveraged positions use long or
 *  short." Only a perp is leveraged. */
export function stanceLabel(t: { assetClass: ThesisAssetClass; stance: ThesisStance; leverage: number | null }): string {
  if (t.assetClass !== "PERP") return t.stance === "SHORT" ? "BEARISH" : "BULLISH";
  const lev = leverageLabel(t.leverage);
  return lev ? `${lev} ${t.stance}` : t.stance;
}

/** A target or price typed into Create Thesis: digits with one optional
 *  decimal point, commas and a leading $ allowed. Null when it is not a
 *  positive number. */
export function parseUsdInput(raw: string): number | null {
  const t = raw.replace(/[$,\s]/g, "");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The largest target the column holds (DECIMAL(20,12) keeps 8 whole digits). */
export const MAX_TARGET_USD = 99_999_999;

/** One fill line as the venue reports it (userFills). */
export interface VenueFill {
  px: string;
  sz: string;
  dir: string;
  oid: number;
  coin: string;
  /** When, in milliseconds, and what it closed made. */
  time?: number;
  closedPnl?: string;
  /** The position before this line, signed. */
  startPosition?: string;
}

/** How a perp thesis ended, from its author's own fills since it was posted:
 *  the average price it was closed at, the dollars closed and what they made.
 *  The run stops where the position reached zero; a later trade in the coin
 *  is another trade. Null while nothing has closed it. */
export function perpExit(
  fills: readonly VenueFill[],
  ask: { coin: string; stance: ThesisStance; since: number }
): { exitUsd: number; sizeUsd: number; profitUsd: number } | null {
  const side = ask.stance === "LONG" ? "Long" : "Short";
  const other = ask.stance === "LONG" ? "Short" : "Long";
  const closing: VenueFill[] = [];
  let profitUsd = 0;
  const run = fills
    .filter((f) => f.coin === ask.coin && (f.time ?? 0) > ask.since)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  for (const f of run) {
    // "Close Long", a turn round ("Long > Short"), or a liquidation of it.
    const shuts = f.dir === `Close ${side}` || f.dir === `${side} > ${other}` || (/liquidat|deleverag/i.test(f.dir) && !f.dir.includes(other));
    if (!shuts) continue;
    closing.push(f);
    profitUsd += Number.isFinite(Number(f.closedPnl)) ? Number(f.closedPnl) : 0;
    const before = Math.abs(Number(f.startPosition));
    if (Number.isFinite(before) && before - Math.abs(Number(f.sz)) <= before * 1e-9) break;
  }
  const avg = vwap(closing);
  return avg ? { exitUsd: avg.entryUsd, sizeUsd: avg.sizeUsd, profitUsd } : null;
}

/** The volume-weighted average price and the notional of one order's fills.
 *  Null when the lines carry no positive size. */
export function vwap(fills: readonly Pick<VenueFill, "px" | "sz">[]): { entryUsd: number; sizeUsd: number; size: number } | null {
  let notional = 0;
  let size = 0;
  for (const f of fills) {
    const px = Number(f.px);
    const sz = Math.abs(Number(f.sz));
    if (!Number.isFinite(px) || !Number.isFinite(sz) || px <= 0 || sz <= 0) continue;
    notional += px * sz;
    size += sz;
  }
  if (!(size > 0)) return null;
  return { entryUsd: notional / size, sizeUsd: notional, size };
}

/** The stance a fill opens, from the venue's `dir`. A close, or anything the
 *  venue words otherwise, opens nothing: null. */
export function stanceFromDir(dir: string): ThesisStance | null {
  switch (dir) {
    case "Open Long":
    case "Short > Long":
      return "LONG";
    case "Open Short":
    case "Long > Short":
      return "SHORT";
    default:
      return null;
  }
}

/** The category tag Create Thesis prints on a search row. */
export const CLASS_TAG: Record<ThesisAssetClass, string> = {
  PERP: "Perp",
  STOCK: "Stock",
  MEME: "Meme",
  NFT: "NFT",
};

/** Ties between equally good matches are ordered Perp, Stock, Meme, NFT. */
const CLASS_ORDER: Record<ThesisAssetClass, number> = { PERP: 0, STOCK: 1, MEME: 2, NFT: 3 };

function bare(s: string): string {
  return s.toLowerCase().replace(/^\$/, "").replace(/-perp$/, "").trim();
}

/** The ticker as typed, without its "$": "SOL-PERP" → "sol-perp". */
function full(s: string): string {
  return s.toLowerCase().replace(/^\$/, "").trim();
}

/** True when a word of the name (after the first) starts with the query:
 *  "Sol Sprites" for "spr", never "Microsoft" for "so". */
function laterWordStarts(name: string, q: string): boolean {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .slice(1)
    .some((w) => w.length > 0 && w.startsWith(q));
}

/** How well a row matches the query: 0 exact ticker (or the row's own
 *  contract address or id, pasted whole), 1 ticker prefix,
 *  2 name prefix, 3 a later word of the name starts with it or the ticker
 *  contains it; -1 no match. A name never matches mid-word. The ticker is
 *  compared both bare ("sol") and as written ("sol-perp"), so a query typed
 *  part of the way through the suffix ("sol-pe") still finds it. */
export function matchRank(query: string, row: { ticker: string; name: string; key?: string }): number {
  const q = bare(query);
  const qf = full(query);
  if (!q && !qf) return -1;
  // A pasted contract address or id: the row's key ("<mint>"), or the part
  // after a stock key's chain ("base:0x…").
  if (row.key) {
    const raw = query.trim().toLowerCase();
    const k = row.key.toLowerCase();
    if (raw.length >= 8 && (raw === k || (k.includes(":") && raw === k.slice(k.indexOf(":") + 1)))) return 0;
  }
  const t = bare(row.ticker);
  const tf = full(row.ticker);
  const n = row.name.toLowerCase();
  if ((q && t === q) || tf === qf) return 0;
  if ((q && t.startsWith(q)) || tf.startsWith(qf)) return 1;
  if (q && n.startsWith(q)) return 2;
  if ((q && (t.includes(q) || laterWordStarts(n, q))) || tf.includes(qf)) return 3;
  return -1;
}

/** At most this many rows of one class while another class still has a
 *  match, so one class can never fill the whole list. */
export const PER_CLASS_CAP = 3;

/** One list across every class: best match first, then Perp, Stock, Meme,
 *  NFT, then each source's own order. At most `limit` rows, and no more than
 *  PER_CLASS_CAP of one class until the other classes run out of matches. */
export function rankResults<T extends { ticker: string; name: string; assetClass: ThesisAssetClass; key?: string }>(
  query: string,
  rows: readonly T[],
  limit = 8
): T[] {
  const ranked = rows
    .map((r, i) => ({ r, i, rank: matchRank(query, r) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || CLASS_ORDER[a.r.assetClass] - CLASS_ORDER[b.r.assetClass] || a.i - b.i);
  const picked: typeof ranked = [];
  const perClass = new Map<ThesisAssetClass, number>();
  const rest: typeof ranked = [];
  for (const x of ranked) {
    const n = perClass.get(x.r.assetClass) ?? 0;
    if (picked.length < limit && n < PER_CLASS_CAP) {
      picked.push(x);
      perClass.set(x.r.assetClass, n + 1);
    } else rest.push(x);
  }
  // Room left (the other classes ran out): fill it in rank order.
  for (const x of rest) {
    if (picked.length >= limit) break;
    picked.push(x);
  }
  return picked
    .sort((a, b) => a.rank - b.rank || CLASS_ORDER[a.r.assetClass] - CLASS_ORDER[b.r.assetClass] || a.i - b.i)
    .map((x) => x.r);
}
