// THESIS BUBBLES on the perps chart (founder, 2026-11-29): the theses posted
// about a perps market (GET /api/perps/theses — binary price markets on the
// coin's Pyth feed and the callouts on them), placed the way the meme chart
// places its callout bubbles (tradeViewV2/Tv2Chart.tsx): above the candle the
// thesis was posted in, same-candle bubbles stacked upward. Pure, so the
// self-check runs it; ThesisBubblesLayer.tsx draws the result.
import type { Bar } from "@/features/max-ai/types";

/** One thesis, as GET /api/perps/theses answers it. */
export interface PerpThesis {
  id: string;
  kind: "market" | "callout";
  /** When it was posted (ISO). */
  at: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  /** A callout's side and that side's price at the call (cents); null for a
   *  market, and for callouts from before sides were recorded. */
  side: "YES" | "NO" | null;
  priceCents: number | null;
  /** A callout's own words; null for a market (its question is the thesis). */
  quote: string | null;
  market: { slug: string; question: string; status: string };
}

/** The meme chart's bubble: its avatar size and the gap between stacked
 *  bubbles (Tv2Chart AVATAR / STACK_GAP). */
export const BUBBLE_AVATAR = 26;
export const BUBBLE_STACK_GAP = 36;
/** At most this many bubbles stack on one candle; the newest are kept. */
export const BUBBLE_MAX_STACK = 4;

export interface PlacedThesis {
  item: PerpThesis;
  /** The candle's centre and its high, in the pane's pixels. */
  x: number;
  y: number;
  /** 0 = sitting on the candle; each stacked one a gap higher. */
  stack: number;
}

/** The index of the candle `t` (unix seconds) falls in: the last bar opening
 *  at or before it. Before the first bar: -1 (older than the chart). After
 *  the last bar's open: the last bar (posted in the forming candle). */
export function barIndexAt(bars: readonly Bar[], t: number): number {
  if (bars.length === 0 || !Number.isFinite(t) || t < bars[0].time) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].time <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Where each thesis goes: newest first, each above its candle's high, the
 *  next on the same candle a gap higher, at most BUBBLE_MAX_STACK per candle.
 *  A thesis older than the chart's first candle, or one the chart cannot place,
 *  is not drawn. */
export function placeTheses(
  items: readonly PerpThesis[],
  bars: readonly Bar[],
  timeToX: (time: number) => number | null,
  priceToY: (price: number) => number | null
): PlacedThesis[] {
  const sorted = [...items].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const perBar = new Map<number, number>();
  const out: PlacedThesis[] = [];
  for (const item of sorted) {
    const i = barIndexAt(bars, Date.parse(item.at) / 1000);
    if (i < 0) continue;
    const stack = perBar.get(i) ?? 0;
    if (stack >= BUBBLE_MAX_STACK) continue;
    const x = timeToX(bars[i].time);
    const y = priceToY(bars[i].high);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    perBar.set(i, stack + 1);
    out.push({ item, x, y, stack });
  }
  return out;
}

/** "5m ago", "3h ago", "2d ago". */
export function postedAgo(iso: string, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
