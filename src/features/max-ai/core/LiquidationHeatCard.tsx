"use client";
// The liquidation card: WHERE the estimated liquidation clusters sit, at
// which prices, and how the long side compares with the short side for the
// selected range (24H / 1W / 1M). Always visible, top to bottom: the ticker
// being analysed (when the caller names it), the header,
// the source line, the headline (the long and
// short liquidation figures large, their ratio as one plain sentence, small
// and grey, under them), a simplified map (one bar per cluster — price up the
// side, time left to right, a translucent fill and a solid edge whose
// strength follows notional) and a one-line reading
// of the highlighted group. Folded behind ONE disclosure, "Clusters and
// method" (closed by default, remembered in localStorage): the full reading,
// the lists of clusters a reader quotes from, coverage, the legend, the
// notes, the outside source's figures and how it is estimated. The card has
// two heights, one closed and one open, and each is the same for every
// range, exchange and state. Presentation only: it draws the heat it is
// handed and keeps no figure of its own.
//
// Given the optional `exchange` / `source` / `extras` props it also carries
// the exchange selector, an always-visible SOURCE LINE saying what is
// actually drawn (CoinGlass's heatmap at real-market prices, or Sigma's own
// testnet estimate), and the outside figures CoinGlass supplies. A fallback
// to the estimate is NOT announced (founder, 2026-11-21: the amber
// "not connected" notice is gone in every state): the source line already
// names what is drawn. Without them it is exactly the
// estimate-only card. With a source it must never: show CoinGlass data without the "Data Source: CoinGlass"
// attribution, print a currency sign on CoinGlass's sizes (they are model
// intensity, not dollars), show a missing outside figure as 0 or a dash, or
// let the account ratio pass for the estimated-liquidation ratio.
//
// Hyperliquid publishes no liquidation feed and no long/short positions
// ratio, and CoinGlass's heatmap is itself a model, so everything here is a
// MODEL. This file must never show a cluster or a cluster's size without
// "estimated" / "est." in the same unit, never drop the "Estimated" tag from
// the header or "How this is estimated" from the disclosure (by the founder's
// instruction the headline figures and ratio do not repeat the word — those
// two are then what says they are a model), never
// present the ratio as a ratio of positions, traders or accounts, never call
// anything observed liquidations, never draw empty axes as if they were data
// (loading / unavailable / nothing-in-frame are said in words), never tell
// anything apart by colour alone (sides are named, figures are printed),
// never colour the long side anything but green or the short side anything
// but red (founder, 2026-11-21: longs green, shorts red, in every view), never
// bring back a square or dot swatch for a side (the side is carried by the
// side's WORD, printed in the side's colour), never fill a bar so heavily
// that a label or the price line over it is hard to read,
// never change height between ranges or states, never read window, storage
// or the clock while rendering, and never word anything as an instruction:
// detection, not advice.
//
// WHERE EACH FIGURE CAME FROM, AND WHEN (founder, 2026-11-21: "every metric
// card must show a last-updated timestamp and a stale state if the fetch
// fails … mark the card estimated until a real source responds"). Given the
// optional `totals` / `heatmap` props, the two figures and the map each
// carry one status line: the source's name, the time it was read, and
// "Stale" when the latest read failed and the previous one is shown. Those
// lines are drawn in every mode, `levelsOnly` included — they are status,
// not explanation. Totals from an outside source that answered replace the
// model's two figures and are printed with that source's venue count when
// it gave one; they are never mixed with another range's. The lines must
// never print the hook's `error` text (it is connection wording), and the
// exchange selector is disabled, not hidden, when the sources in use cannot
// split by exchange (`perExchange` false) — one figure under six labels
// would read as four readings.
//
// `levelsOnly` (the perps tab's Signals card; founder, 2026-11-21: "keep
// signal levels only, cut everything below it" and "a single charcoal
// background throughout — no two-tone bubbles") is the one exception to the
// "never drop" rules above, and only on the surface that passes it: the
// header with its "Estimated" tag and controls, the two figures with their
// bar and the map stay; every sentence, the source line, the caption, the
// time-edge row under the map and the whole disclosure are not rendered, and the map sits on the card's own
// colour with no well around it. The CoinGlass attribution is NOT one of the
// things cut: their terms require it wherever their data is drawn. Every
// other consumer omits the prop and renders exactly as before.
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
import { COLUMN, COLUMN_WELL } from "../../perps/columnTheme";
import { MICRO, PILL_OFF } from "../tokens";
import {
  LIQ_EXCHANGES,
  LIQ_RANGES,
  type HeatCluster,
  type LiqExchange,
  type LiqExtras,
  type LiqFreshness,
  type LiqRange,
  type LiqSource,
  type LiqTotals,
  type LiquidationHeat,
} from "./analysisTypes";
import { Freshness } from "./Freshness";
import { formatLiquidationUsd as formatDollars } from "./liquidation";
import {
  HEAT_MAX_CLUSTERS_PER_SIDE,
  clusterCoverage,
  describeLiquidationHeat,
  liquidationBiasSentence,
} from "./liquidationHeat";

const NO_FEED =
  "The test network this estimate is built on publishes no liquidation feed and no long/short positions ratio. These clusters and this ratio are modelled from open interest, where volume traded and the market's leverage tiers — not real positions.";
const SAMPLE_MODEL =
  "This is a SAMPLE heatmap: a fixed fixture in CoinGlass's documented shape, placed around the current price to show what the upgraded map looks like. It is not market data, not CoinGlass's, and its sizes are model intensity, not dollar amounts.";
const COINGLASS_MODEL =
  "This map is CoinGlass's own model, at real-market prices. It is not observed liquidations and not real positions, and its sizes are model intensity, not dollar amounts.";

// ── Sizes ────────────────────────────────────────────────────────────────────
/** How a group's size is printed. Sigma's estimate is notional in dollars.
 *  CoinGlass's is a model intensity that CoinGlass says is not a dollar
 *  amount, so the same compact figure is printed WITHOUT the currency sign —
 *  a "$" there would claim something the source disowns. A context rather
 *  than a prop because the figure is printed five components deep. */
const SizeFormat = createContext<(n: number) => string>(formatDollars);
const formatIntensity = (n: number) => formatDollars(n).replace("$", "");
const ATTRIBUTION = "Data Source: CoinGlass";
/** Whose model intensity an outside map's sizes are, for the sentences read
 *  aloud: CoinGlass's, or — for the SAMPLE heatmap (LiqSource.sample) — the
 *  sample's. The sample is never named as CoinGlass's. */
const MapOwner = createContext("CoinGlass's");

// ── Surfaces ─────────────────────────────────────────────────────────────────
// This card sits in the perps tab's right column, whose surfaces are one warm
// charcoal family (perps/columnTheme.ts). The house PILL_TRACK / PILL_ON /
// INPUT are green-black, so their charcoal twins live here: same shape, the
// column's surface. Literal hex in the class strings because Tailwind only
// sees whole class names. Text colours and the accents are the house ones.
const WELL = COLUMN_WELL;
const PILL_TRACK = "inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#0e100e] p-1";
const PILL_ON = "bg-[#1e221e] text-white";
const INPUT =
  "h-9 w-full rounded-lg border border-[#232723] bg-[#1e221e] px-2.5 text-[13px] tabular-nums text-white placeholder:text-[#646c64] focus:border-green-400/50 focus:outline-none";
/** One side's text colour: longs green, shorts red. Always on the side's own
 *  word or on a figure that sits next to it — never the only thing that says
 *  which side it is. */
const SIDE_TEXT: Record<HeatCluster["side"], string> = { long: "text-[#4ade80]", short: "text-[#fb7185]" };
/** Where the one disclosure's open state is remembered. Read in an effect,
 *  never while rendering. */
const DETAILS_KEY = "maxai:liq-details-open";

// ── Fixed sizes ──────────────────────────────────────────────────────────────
// Every block below has a set height, so the skeleton, the "no estimate" box
// and the full card are the same size and nothing jumps when the range or
// the state changes.
/** Height of the map in CSS pixels. */
const MAP_H = 170;
/** The right-hand gutter that names each standing cluster. Wide enough for
 *  "$157.91 est. $10.7M" at 10px beside its tick; a longer label ends in an
 *  ellipsis (never a silent cut, which could take the K or M off a figure)
 *  and the list below prints it in full. */
const GUTTER_W = 118;
/** Width, inside the gutter, of the tick joining a bar to its label. */
const LEADER_W = 8;
/** One gutter label line. */
const LABEL_H = 12;
/** The ticker line at the very top of the card, when the caller names the
 *  market: one line of this height plus TICKER_GAP under it, in every state. */
const TICKER_H = 20;
const TICKER_GAP = 6;
/** One row of the cluster list. */
const ROW_H = 20;
/** A bar is this thick at least wherever there is room, so a half-percent
 *  band on a wide frame is still a visible bar rather than a hairline. */
const MIN_BAR = 5;
/** Where groups crowd (a month's frame is a pixel or two per band) their
 *  bars are thinned, a pixel at a time, down to this — and no further: a
 *  thinner bar would be two edges with no fill between them. */
const THIN_BAR = 3;
/** Clear space kept between bars that share any stretch of time, so two
 *  groups never read as one. Always kept; a bar that cannot have it is left
 *  off the map (and stays in the list) rather than drawn touching another. */
const BAR_GAP = 2;
/** A bar covers its group's quoted price, or misses it by at most this many
 *  pixels. Past that the bar would say one price and its label another, so
 *  the group is thinned or, failing that, left off the map. */
const MAX_OFF = 3;
/** Clear space between a standing bar and the dashed mark line: estimated
 *  long liquidations are below price and short ones above, and a bar pushed
 *  across the line would say the opposite. */
const MARK_WALL = 1;

// ── Colour and brightness ────────────────────────────────────────────────────
/** One hue per side — LONGS GREEN, SHORTS RED, the same two the headline, the
 *  ratio bar and the lists use — and BRIGHTNESS for estimated notional. A bar
 *  is a TRANSLUCENT fill (FILL_MIN to FILL_MAX) inside a thin solid edge of
 *  the same hue (EDGE_MIN to 1): the fill is kept light so the price line,
 *  the edge prices and anything else drawn over a bar read clearly, and the
 *  edge keeps the bar's shape and carries most of the brightness. Both run
 *  along sqrt(usd / largest STANDING group shown). The square root because
 *  notional is heavy-tailed: on a linear scale one group is bright and the
 *  rest are invisible. The top of the scale is the largest standing group,
 *  not the largest group of any kind: an already-reached group is only a
 *  dashed outline, and if it set the scale no standing bar would ever reach
 *  "bright". The scale starts at zero rather than at the smallest group so
 *  that two groups of nearly the same size are nearly the same brightness. It
 *  is shared by both sides, so a bright bar above price and one below hold
 *  similar notional. The side itself is never carried by the hue alone: long
 *  liquidations sit below price, shorts above, and the list names them.
 *  FILL_MAX must never be raised past ~0.28: above it the bars start to hide
 *  what is drawn over them, which is what the founder asked to be fixed. */
const SIDE_RGB: Record<HeatCluster["side"], readonly [number, number, number]> = {
  long: [74, 222, 128], // #4ade80
  short: [251, 113, 133], // #fb7185
};
const FILL_MIN = 0.18;
const FILL_MAX = 0.28;
const EDGE_MIN = 0.5;
/** 0 (a group of next to nothing) to 1 (the largest group on the scale). */
const brightness = (usd: number, largest: number) =>
  largest > 0 && usd > 0 ? Math.sqrt(Math.min(1, usd / largest)) : 0;
const fillAlpha = (b: number) => FILL_MIN + (FILL_MAX - FILL_MIN) * b;
const edgeAlpha = (b: number) => EDGE_MIN + (1 - EDGE_MIN) * b;
const rgba = (side: HeatCluster["side"], alpha: number) => {
  const [r, g, b] = SIDE_RGB[side];
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
};
/** The well the map is drawn on, as numbers: the legend's ramp is the bar's
 *  translucent fill worked out OVER this colour, so that an edge gradient can
 *  sit behind it without showing through. */
const WELL_RGB = [0x1c, 0x1b, 0x19] as const; // COLUMN.bg
const over = (side: HeatCluster["side"], alpha: number) => {
  const mix = SIDE_RGB[side].map((v, i) => Math.round(v * alpha + WELL_RGB[i] * (1 - alpha)));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
};
/** The legend's picture of the scale: the same fill and the same edge as the
 *  bars, dim on the left and bright on the right. */
const legendRamp = (side: HeatCluster["side"]) =>
  `linear-gradient(to right, ${over(side, FILL_MIN)}, ${over(side, FILL_MAX)}) padding-box, linear-gradient(to right, ${rgba(side, EDGE_MIN)}, ${rgba(side, 1)}) border-box`;

// ── Words and numbers ────────────────────────────────────────────────────────
/** Short price: no cents on four-digit prices. Fixed locale, so it reads the
 *  same wherever it is rendered. */
/** Two decimals: enough for a pixel position, identical on server and client. */
const r2 = (v: number) => Math.round(v * 100) / 100;

function axisPrice(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (a >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}
/** Distance from the mark with a real minus sign, so "−1.1%" lines up with
 *  "+2.4%" in a tabular column. */
const distance = (pct: number) => `${pct < 0 ? "−" : "+"}${Math.abs(pct).toFixed(1)}%`;
const share = (f: number) => `${Math.round(f * 100)}%`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** Local time, built by hand so the wording does not depend on a locale. Only
 *  ever called with a heat in hand, and a heat only exists after a client
 *  fetch, so server and browser never format the same instant differently. */
function timeLabel(unixS: number, withClock: boolean): string {
  const d = new Date(unixS * 1000);
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return withClock ? `${day} ${two(d.getHours())}:${two(d.getMinutes())}` : day;
}
const rangeLong = (range: LiqRange) => LIQ_RANGES.find((r) => r.id === range)?.long ?? "the selected range";
/** "the last 24 hours" → "last 24 hours", for captions. */
const rangeShort = (range: LiqRange) => rangeLong(range).replace(/^the /, "");

// ── Layout (pure: no canvas, no window) ──────────────────────────────────────
/** A bar's place on the map: columns across (c1 exclusive), CSS pixels down. */
interface BarBox {
  cluster: HeatCluster;
  c0: number;
  c1: number;
  top: number;
  bottom: number;
}

const frameOf = (heat: LiquidationHeat) => {
  const low = heat.prices[0] - heat.rowStep / 2;
  return { low, high: low + heat.rowStep * heat.prices.length };
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const EPS = 1e-6;

interface Slot {
  cluster: HeatCluster;
  /** This bar's own minimum thickness: MIN_BAR, less where it is crowded. */
  min: number;
  top: number;
  bottom: number;
}

/** How far a bar misses its group's quoted price (0 when it covers it). */
const offPrice = (yPrice: number, top: number, bottom: number) => Math.max(0, top - yPrice, yPrice - bottom);

/** One try at stacking `slots` inside [a, b] at their current minimum
 *  thicknesses. Returns the slots that have to give (empty = it fits):
 *  everything when the minimums alone do not fit, otherwise each run of
 *  touching bars in which some bar ended up more than MAX_OFF from its price.
 *
 *  The solve is the usual one for labels on a line: each bar starts on its
 *  own price band; bars that would touch are merged into a run that keeps
 *  BAR_GAP inside it and sits where its bars, on average, wanted to be,
 *  clamped to [a, b]; runs are merged until none touch. It has no passes to
 *  run out of and no later step that can undo the gap. */
function tryStack(slots: Slot[], yOf: (p: number) => number, a: number, b: number): Slot[] {
  const n = slots.length;
  const room = b - a;
  if (slots.reduce((sum, s) => sum + s.min, 0) + (n - 1) * BAR_GAP > room + EPS) return slots;
  for (const s of slots) {
    s.top = Math.max(a, yOf(s.cluster.high));
    s.bottom = Math.min(b, yOf(s.cluster.low));
    if (s.bottom - s.top < s.min) {
      const mid = clamp(yOf(s.cluster.price), a + s.min / 2, b - s.min / 2);
      s.top = mid - s.min / 2;
      s.bottom = mid + s.min / 2;
    }
  }
  slots.sort((x, y) => x.top + x.bottom - (y.top + y.bottom));
  // A bar thicker than its minimum gives up its facing edge before anything
  // is moved: it still lies inside its own band.
  for (let i = 0; i + 1 < n; i += 1) {
    const up = slots[i];
    const dn = slots[i + 1];
    const overlap = up.bottom + BAR_GAP - dn.top;
    if (overlap <= 0) continue;
    const spareUp = Math.max(0, up.bottom - up.top - up.min);
    const spareDn = Math.max(0, dn.bottom - dn.top - dn.min);
    const giveUp = Math.min(spareUp, Math.max(overlap / 2, overlap - spareDn));
    up.bottom -= giveUp;
    dn.top += Math.min(spareDn, overlap - giveUp);
  }
  // Still more bar than room: take the excess from whatever is above the
  // minimums, in proportion. The first line of this function guarantees
  // there is enough of it.
  const total = slots.reduce((sum, s) => sum + (s.bottom - s.top), 0) + (n - 1) * BAR_GAP;
  if (total > room) {
    const spare = slots.reduce((sum, s) => sum + (s.bottom - s.top - s.min), 0);
    const k = spare > 0 ? Math.min(1, (total - room) / spare) : 0;
    for (const s of slots) {
      const cut = (s.bottom - s.top - s.min) * k;
      s.top += cut / 2;
      s.bottom -= cut / 2;
    }
  }
  const runs: { from: number; to: number; top: number; height: number }[] = [];
  const settle = (from: number, to: number) => {
    let height = 0;
    let wanted = 0;
    for (let i = from; i <= to; i += 1) {
      wanted += slots[i].top - height; // where the run would start for this bar to stay put
      height += slots[i].bottom - slots[i].top + (i < to ? BAR_GAP : 0);
    }
    return { from, to, height, top: clamp(wanted / (to - from + 1), a, Math.max(a, b - height)) };
  };
  for (let i = 0; i < n; i += 1) {
    let run = settle(i, i);
    while (runs.length > 0) {
      const prev = runs[runs.length - 1];
      if (prev.top + prev.height + BAR_GAP <= run.top + EPS) break;
      runs.pop();
      run = settle(prev.from, run.to);
    }
    runs.push(run);
  }
  const giving: Slot[] = [];
  for (const run of runs) {
    let y = run.top;
    let far = false;
    for (let i = run.from; i <= run.to; i += 1) {
      const s = slots[i];
      const h = s.bottom - s.top;
      s.top = y;
      s.bottom = y + h;
      y += h + BAR_GAP;
      if (offPrice(clamp(yOf(s.cluster.price), a, b), s.top, s.bottom) > MAX_OFF + EPS) far = true;
    }
    if (far) for (let i = run.from; i <= run.to; i += 1) giving.push(slots[i]);
  }
  return giving;
}

/** Stacks one side's standing groups inside [a, b]. A crowded run is thinned
 *  a pixel at a time (MIN_BAR down to THIN_BAR); if it is still too far from
 *  its prices, its smallest group is left off the map. Ends: every round
 *  either thins a bar or removes one. */
function stackSide(clusters: HeatCluster[], yOf: (p: number) => number, a: number, b: number): { slots: Slot[]; off: HeatCluster[] } {
  let slots: Slot[] = clusters.map((cluster) => ({ cluster, min: MIN_BAR, top: 0, bottom: 0 }));
  const off: HeatCluster[] = [];
  while (slots.length > 0) {
    const giving = tryStack(slots, yOf, a, b);
    if (giving.length === 0) break;
    const thick = giving.filter((s) => s.min > THIN_BAR);
    if (thick.length > 0) {
      for (const s of thick) s.min -= 1;
      continue;
    }
    const smallest = giving.reduce((m, s) => (s.cluster.usd < m.cluster.usd ? s : m));
    off.push(smallest.cluster);
    slots = slots.filter((s) => s !== smallest);
  }
  return { slots, off };
}

/** Where each cluster's bar goes, and which groups have no room for one.
 *
 *  What is ENFORCED, for every bar returned (the scratch audit in the
 *  module's report checks each on live data):
 *  - inside the frame, at least THIN_BAR thick (MIN_BAR wherever it fits);
 *  - at least BAR_GAP clear of every other bar it shares any time with;
 *  - a standing bar is on its own side of the dashed mark line, MARK_WALL
 *    clear of it: long groups below, short groups above;
 *  - it covers its group's quoted price or misses it by at most MAX_OFF.
 *  A group that cannot have all four is not drawn; it is returned in `off`
 *  and stays in the list. Nothing is ever drawn overlapping.
 *
 *  Standing groups all run to the last column, so each side is one stack
 *  (stackSide). Groups price already reached are history: they are fitted
 *  afterwards into whatever space the bars they share time with leave. */
function layoutBars(heat: LiquidationHeat): { boxes: BarBox[]; off: HeatCluster[] } {
  const { low, high } = frameOf(heat);
  const span = high - low;
  const cols = heat.times.length;
  if (!(span > 0) || cols === 0) return { boxes: [], off: [...heat.clusters] };
  const yOf = (p: number) => ((high - p) / span) * MAP_H;
  const markY = clamp(yOf(heat.markPx), 0, MAP_H);
  const inFrame = (c: HeatCluster) => c.high > low && c.low < high;
  const colsOf = (c: HeatCluster) => {
    const c0 = clamp(c.startCol, 0, cols - 1);
    return { c0, c1: clamp(c.endCol + 1, c0 + 1, cols) };
  };
  const boxes: BarBox[] = [];
  const off: HeatCluster[] = heat.clusters.filter((c) => !inFrame(c));

  for (const side of ["short", "long"] as const) {
    const mine = heat.clusters.filter((c) => c.standing && c.side === side && inFrame(c));
    const a = side === "short" ? 0 : markY + MARK_WALL;
    const b = side === "short" ? markY - MARK_WALL : MAP_H;
    const placed = stackSide(mine, yOf, a, b);
    for (const c of placed.off) off.push(c);
    for (const s of placed.slots) boxes.push({ cluster: s.cluster, ...colsOf(s.cluster), top: s.top, bottom: s.bottom });
  }

  const sharesTime = (x: { c0: number; c1: number }, y: { c0: number; c1: number }) => x.c0 < y.c1 && y.c0 < x.c1;
  // Largest first, so when two reached groups want the same space the larger
  // one has it.
  const swept = heat.clusters.filter((c) => !c.standing && inFrame(c)).sort((x, y) => y.usd - x.usd);
  for (const c of swept) {
    const want = { ...colsOf(c), top: Math.max(0, yOf(c.high)), bottom: Math.min(MAP_H, yOf(c.low)) };
    if (want.bottom - want.top < MIN_BAR) {
      const mid = clamp(yOf(c.price), MIN_BAR / 2, MAP_H - MIN_BAR / 2);
      want.top = mid - MIN_BAR / 2;
      want.bottom = mid + MIN_BAR / 2;
    }
    // A reached group can share its band with a standing group of the other
    // side that formed later (longs swept on the way down, shorts opened
    // after). The swept one is history: it stops where the standing one
    // begins instead of being squeezed out of its band.
    for (const t of boxes) {
      if (!t.cluster.standing || !sharesTime(want, t)) continue;
      const touches = want.top < t.bottom + BAR_GAP && t.top < want.bottom + BAR_GAP;
      if (touches && t.c0 > want.c0) want.c1 = Math.min(want.c1, t.c0);
    }
    // The space left by the bars it still shares time with, top to bottom.
    const taken = boxes
      .filter((t) => sharesTime(want, t))
      .map((t) => [t.top - BAR_GAP, t.bottom + BAR_GAP] as const)
      .sort((x, y) => x[0] - y[0]);
    const free: [number, number][] = [];
    let from = 0;
    for (const [t0, t1] of taken) {
      if (t0 - from >= THIN_BAR) free.push([from, t0]);
      from = Math.max(from, t1);
    }
    if (MAP_H - from >= THIN_BAR) free.push([from, MAP_H]);
    const yPrice = clamp(yOf(c.price), 0, MAP_H);
    let best: { top: number; bottom: number; miss: number } | null = null;
    for (const [f0, f1] of free) {
      const h = Math.min(want.bottom - want.top, f1 - f0);
      const top = clamp(want.top, f0, f1 - h);
      const miss = offPrice(yPrice, top, top + h);
      if (!best || miss < best.miss - EPS || (Math.abs(miss - best.miss) <= EPS && h > best.bottom - best.top)) best = { top, bottom: top + h, miss };
    }
    if (!best || best.miss > MAX_OFF + EPS) off.push(c);
    else boxes.push({ cluster: c, c0: want.c0, c1: want.c1, top: best.top, bottom: best.bottom });
  }
  return { boxes, off };
}

/** Gutter labels for the standing clusters, one line each, pushed apart so
 *  none overlaps another. If there are more than fit, the smallest are left
 *  out (they are still in the list below) and counted in `dropped`. */
function layoutLabels(boxes: BarBox[]): { labels: { box: BarBox; y: number }[]; dropped: number } {
  let kept = boxes.filter((b) => b.cluster.standing);
  const room = Math.floor(MAP_H / LABEL_H);
  const dropped = Math.max(0, kept.length - room);
  if (dropped > 0) kept = [...kept].sort((a, b) => b.cluster.usd - a.cluster.usd).slice(0, room);
  const labels = kept
    .map((box) => ({ box, y: (box.top + box.bottom) / 2 }))
    .sort((a, b) => a.y - b.y);
  const lo = LABEL_H / 2;
  const hi = MAP_H - LABEL_H / 2;
  labels.forEach((l, i) => {
    l.y = Math.max(l.y, i === 0 ? lo : labels[i - 1].y + LABEL_H);
  });
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    labels[i].y = Math.min(labels[i].y, i === labels.length - 1 ? hi : labels[i + 1].y - LABEL_H);
  }
  return { labels, dropped };
}

/** A highlighted or held group, remembered by side and price (see
 *  ClusterView). */
interface Held {
  side: HeatCluster["side"];
  price: number;
}

// ── The canvas ───────────────────────────────────────────────────────────────
interface Hit {
  id: string;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const r = Math.max(0, Math.min(3, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function draw(
  canvas: HTMLCanvasElement,
  heat: LiquidationHeat,
  boxes: BarBox[],
  /** Largest STANDING group: the top of the brightness scale. */
  largest: number,
  /** Largest group of any kind: the scale for the swept outlines only. */
  largestAny: number,
  activeId: string | null,
  width: number,
  /** True when the map sits directly on the card (`levelsOnly`): the
   *  underlays that keep the white lines readable must be the colour behind
   *  them, or they would show as a darker halo. */
  onCard: boolean
): Hit[] {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.floor(width));
  const h = MAP_H;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cols = heat.times.length;
  if (cols === 0) return [];
  const cw = w / cols;
  const { low, high } = frameOf(heat);
  const yOf = (price: number) => ((high - price) / (high - low)) * h;

  // Swept groups first, so a standing bar is never painted under an outline.
  const hits: Hit[] = [];
  const ordered = [...boxes].sort((a, b) => Number(a.cluster.standing) - Number(b.cluster.standing));
  for (const b of ordered) {
    // A pixel in from each time edge: with BAR_GAP that keeps neighbours in
    // time apart as well as neighbours in price.
    let x0 = b.c0 * cw + 1;
    let x1 = b.c1 * cw - 1;
    if (x1 - x0 < 6) {
      // Too brief to see at this width: widened to 6px, kept inside the map.
      const mid = (x0 + x1) / 2;
      x0 = Math.max(0, Math.min(w - 6, mid - 3));
      x1 = x0 + 6;
    }
    const bh = b.bottom - b.top;
    const c = b.cluster;
    if (c.standing) {
      // A light fill inside a solid edge of the same hue: what is drawn over
      // the bar stays readable, and the edge keeps the bar's shape.
      const bright = brightness(c.usd, largest);
      ctx.fillStyle = rgba(c.side, fillAlpha(bright));
      roundedRect(ctx, x0, b.top, x1 - x0, bh);
      ctx.fill();
      ctx.setLineDash([]);
      ctx.strokeStyle = rgba(c.side, edgeAlpha(bright));
      ctx.lineWidth = 1;
      roundedRect(ctx, x0 + 0.5, b.top + 0.5, x1 - x0 - 1, bh - 1);
      ctx.stroke();
    } else {
      // Price already reached this group: all but hollow, dim and DASHED, so
      // it reads as swept rather than as notional resting there now — and is
      // told from a standing bar by its line, not by its dimness alone.
      ctx.fillStyle = rgba(c.side, 0.05);
      roundedRect(ctx, x0, b.top, x1 - x0, bh);
      ctx.fill();
      // Its outline has a scale of its own (dim to less dim), so a large
      // reached group neither sets nor reaches the standing bars' "bright".
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = rgba(c.side, 0.3 + 0.25 * brightness(c.usd, largestAny));
      ctx.lineWidth = 1;
      roundedRect(ctx, x0 + 0.5, b.top + 0.5, x1 - x0 - 1, bh - 1);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    hits.push({ id: c.id, x0, x1, top: b.top, bottom: b.bottom });
  }

  // The price path. An underlay in the well's own colour first so the white
  // line stays readable where it crosses a bar's edge.
  const trace = () => {
    ctx.beginPath();
    heat.closes.forEach((p, c) => {
      const x = (c + 0.5) * cw;
      if (c === 0) ctx.moveTo(x, yOf(p));
      else ctx.lineTo(x, yOf(p));
    });
    ctx.stroke();
  };
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  ctx.strokeStyle = onCard ? "rgba(21,24,21,0.85)" /* COLUMN.card */ : "rgba(28,27,25,0.85)"; // COLUMN.bg
  ctx.lineWidth = 3;
  trace();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.25;
  trace();

  // The mark the estimate was built on, dashed.
  const my = yOf(heat.markPx);
  if (my >= 0 && my <= h) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(my) + 0.5);
    ctx.lineTo(w, Math.round(my) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const on = hits.find((x) => x.id === activeId);
  if (on) {
    const bw = on.x1 - on.x0;
    const bh = on.bottom - on.top;
    ctx.strokeStyle = onCard ? COLUMN.card : COLUMN.bg;
    ctx.lineWidth = 3;
    roundedRect(ctx, on.x0 - 1, on.top - 1, bw + 2, bh + 2);
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.25;
    roundedRect(ctx, on.x0 - 1, on.top - 1, bw + 2, bh + 2);
    ctx.stroke();
  }
  return hits;
}

// ── One row of the list ──────────────────────────────────────────────────────
/** No swatch: the side is the heading over the list (a word, in the side's
 *  colour) and the row's own price, printed in that colour too. The size is
 *  the printed "est." figure; how bright a group is stays on the map. */
function ClusterRow({
  cluster,
  active,
  pinned,
  onPoint,
  onPin,
}: {
  cluster: HeatCluster;
  active: boolean;
  pinned: boolean;
  onPoint: (id: string | null) => void;
  onPin: (id: string) => void;
}) {
  const formatSize = useContext(SizeFormat);
  const sideWords = cluster.side === "long" ? "long liquidations" : "short liquidations";
  return (
    <li>
      <button
        type="button"
        aria-pressed={pinned}
        aria-label={`${axisPrice(cluster.price)}, ${distance(cluster.distancePct)} from price, estimated ${formatSize(cluster.usd)} of ${sideWords}. Highlights this group on the map.`}
        onPointerEnter={() => onPoint(cluster.id)}
        onPointerLeave={() => onPoint(null)}
        onFocus={() => onPoint(cluster.id)}
        onBlur={() => onPoint(null)}
        onClick={() => onPin(cluster.id)}
        className={cn(
          "flex w-full items-center gap-1.5 rounded px-1 text-left text-[11px] tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
          // The highlight is a white inner line as well as a fill, so it does
          // not depend on telling two dark greys apart.
          active ? "bg-[#1e221e] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.75)]" : "hover:bg-[#1e221e]"
        )}
        style={{ height: ROW_H }}
      >
        <span className={cn("shrink-0 font-bold", SIDE_TEXT[cluster.side])}>{axisPrice(cluster.price)}</span>
        <span className="shrink-0 text-[#8b938b]">{distance(cluster.distancePct)}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[#c9d1c9]">est. {formatSize(cluster.usd)}</span>
      </button>
    </li>
  );
}

function ClusterGroup({
  side,
  rows,
  ...rest
}: {
  /** Which side this list is: short groups stand above price, long below. */
  side: HeatCluster["side"];
  rows: HeatCluster[];
  activeId: string | null;
  pinnedId: string | null;
  onPoint: (id: string | null) => void;
  onPin: (id: string) => void;
}) {
  return (
    <div>
      {/* Where it stands in grey, the side's own words in the side's colour. */}
      <p className="h-4 truncate text-[10px] font-semibold leading-4 text-[#8b938b]">
        {side === "short" ? "Above price" : "Below price"} ·{" "}
        <span className={SIDE_TEXT[side]}>est. {side} liquidations</span>
      </p>
      {/* Room for the most groups a side can have, so the list is the same
          height whichever range is selected. */}
      <ul style={{ height: ROW_H * HEAT_MAX_CLUSTERS_PER_SIDE }}>
        {rows.length === 0 ? (
          <li className="flex items-center px-1 text-[11px] text-[#8b938b]" style={{ height: ROW_H }}>
            No estimated group standing inside the price range shown
          </li>
        ) : (
          rows.map((c) => (
            <ClusterRow
              key={c.id}
              cluster={c}
              active={rest.activeId === c.id}
              pinned={rest.pinnedId === c.id}
              onPoint={rest.onPoint}
              onPin={rest.onPin}
            />
          ))
        )}
      </ul>
    </div>
  );
}

const LIST_H = 2 * (16 + ROW_H * HEAT_MAX_CLUSTERS_PER_SIDE) + 8;

// ── Map + list + readout ─────────────────────────────────────────────────────
/** Only mounted with a heat that has clusters, so nothing here can paint an
 *  empty map. The map and the list share one highlighted cluster. */
function ClusterView({
  heat,
  open,
  toggle,
  levelsOnly,
}: {
  heat: LiquidationHeat;
  open: boolean;
  toggle: ReactNode;
  /** See the file's header: no well, no visible reading line. */
  levelsOnly: boolean;
}) {
  const formatSize = useContext(SizeFormat);
  const owner = useContext(MapOwner);
  // CoinGlass's map says where a level stood, not why it went: "price reached
  // it" is this card's own model talking, so those words are not used for it.
  const outside = formatSize === formatIntensity;
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hitsRef = useRef<Hit[]>([]);
  const [width, setWidth] = useState(0);
  // `pointed` follows the pointer and keyboard focus and clears when they
  // leave; `pinned` is set by a tap or click and stays, so a touch reader
  // (who has no hover) can still hold a group while reading its line.
  //
  // Both are held as a side and a PRICE, not as a cluster id. Ids are size
  // ranks, and the live heat is rebuilt whenever the mark drifts: a held id
  // would quietly move to whichever group took that rank. A price stays on
  // the group whose band contains it, and lets go if that group is gone.
  const [pointed, setPointed] = useState<Held | null>(null);
  const [pinned, setPinned] = useState<Held | null>(null);
  // Bumped when the device pixel ratio changes with no resize (the window
  // dragged to another monitor), so the backing store is rebuilt and the map
  // does not stay blurred.
  const [dprTick, setDprTick] = useState(0);

  const { boxes, off } = useMemo(() => layoutBars(heat), [heat]);
  const { labels, dropped } = useMemo(() => layoutLabels(boxes), [boxes]);
  const largest = useMemo(() => heat.clusters.reduce((m, c) => (c.standing ? Math.max(m, c.usd) : m), 0), [heat]);
  const largestAny = useMemo(() => heat.clusters.reduce((m, c) => Math.max(m, c.usd), 0), [heat]);
  // Price order, for the arrow keys: the groups that have a bar.
  const byPrice = useMemo(() => [...boxes].map((b) => b.cluster).sort((a, b) => a.price - b.price), [boxes]);
  const idOf = (h: Held | null) =>
    h === null ? null : (heat.clusters.find((c) => c.side === h.side && c.low <= h.price && h.price <= c.high)?.id ?? null);
  const hold = (id: string | null): Held | null => {
    const c = id === null ? undefined : heat.clusters.find((x) => x.id === id);
    return c ? { side: c.side, price: c.price } : null;
  };
  const pointedId = idOf(pointed);
  const pinnedId = idOf(pinned);
  const activeId = pointedId ?? pinnedId;
  const active = heat.clusters.find((c) => c.id === activeId) ?? null;
  const point = (id: string | null) => {
    if (id !== pointedId) setPointed(hold(id));
  };

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => setWidth(box.clientWidth));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const onChange = () => {
      setDprTick((t) => t + 1);
      bind(); // the query is for one exact ratio, so it is re-made each time
    };
    const bind = () => {
      mq?.removeEventListener("change", onChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener("change", onChange);
    };
    bind();
    return () => mq?.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    hitsRef.current = draw(canvas, heat, boxes, largest, largestAny, activeId, width, levelsOnly);
  }, [heat, boxes, largest, largestAny, activeId, width, dprTick, levelsOnly]);

  const standing = heat.clusters.filter((c) => c.standing);
  // Nearest to price first: the nearest group is the one read first.
  const above = standing.filter((c) => c.side === "short").sort((a, b) => a.price - b.price);
  const below = standing.filter((c) => c.side === "long").sort((a, b) => b.price - a.price);
  const sweptLong = heat.clusters.filter((c) => !c.standing && c.side === "long").length;
  const sweptShort = heat.clusters.filter((c) => !c.standing && c.side === "short").length;
  // Groups with no room for a bar (see layoutBars): said, never hidden.
  const offIds = new Set(off.map((c) => c.id));
  const standingOff = off.filter((c) => c.standing).length;
  const sweptOff = off.length - standingOff;
  const coverage = clusterCoverage(heat);

  const { low, high } = frameOf(heat);
  const markY = ((high - heat.markPx) / (high - low)) * MAP_H;
  const markShown = markY >= 0 && markY <= MAP_H;
  // The mark label wins where it would sit on top of an edge label.
  const topShown = !markShown || markY > 28;
  const bottomShown = !markShown || markY < MAP_H - 16;
  const clock = heat.range !== "1m"; // a month's columns are most of a day wide

  const hitAt = (e: PointerEvent<HTMLCanvasElement>): string | null => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const slop = 3;
    let best: Hit | null = null;
    for (const h of hitsRef.current) {
      if (x < h.x0 - slop || x > h.x1 + slop || y < h.top - slop || y > h.bottom + slop) continue;
      // The smallest bar under the pointer, so a standing group inside a
      // large swept outline can still be picked.
      if (!best || (h.x1 - h.x0) * (h.bottom - h.top) < (best.x1 - best.x0) * (best.bottom - best.top)) best = h;
    }
    return best ? best.id : null;
  };
  // Among the groups that have a bar: the arrows step through those, and a
  // start on a group without one would have nowhere to step from.
  const nearestToPrice = () =>
    byPrice.filter((c) => c.standing).sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))[0]?.id ?? byPrice[0]?.id ?? null;
  const onKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === "Escape") {
      setPointed(null);
      setPinned(null);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      // Holds the group the arrows are on, as a tap or a row's button does.
      if (activeId === null) return;
      e.preventDefault();
      togglePin(activeId);
      return;
    }
    // Up the screen is up in price; left / right do the same for readers who
    // reach for them first.
    const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0 || byPrice.length === 0) return;
    e.preventDefault(); // the arrows move the highlight, not the page
    const at = byPrice.findIndex((c) => c.id === activeId);
    point(at < 0 ? nearestToPrice() : byPrice[clamp(at + step, 0, byPrice.length - 1)].id);
  };
  const togglePin = (id: string) => setPinned(pinnedId === id ? null : hold(id));

  const nearAbove = above[0];
  const nearBelow = below[0];
  // The same words the headline prints, so the two cannot disagree.
  // The unit clause belongs to a ratio; with no sentence there is nothing for
  // it to qualify, and "not available, by estimated…" is not a sentence.
  const biasWords = liquidationBiasSentence(heat, formatSize);
  // CoinGlass's sizes are intensity, not notional, and its map does not say a
  // level was "reached" — the same care as the visible text, for a reader who
  // hears this instead of seeing it.
  const label = [
    `Estimated liquidation clusters for ${rangeLong(heat.range)}: price on the vertical axis with higher prices at the top, time left to right, one bar per estimated group, long-side groups in green and short-side groups in red, ${
      outside
        ? `brighter bars have more of ${owner} model intensity, dashed outlines are groups gone from the newest column`
        : "brighter bars hold more estimated notional, dashed outlines are groups price already reached"
    }, the solid line is the closing price and the dashed line is the mark at ${axisPrice(heat.markPx)}.`,
    biasWords ? `${biasWords}, by estimated liquidation ${outside ? "intensity" : "notional"}.` : "Liquidation bias not available.",
    `Estimated long liquidations ${formatSize(heat.longUsd)}, estimated short liquidations ${formatSize(heat.shortUsd)}.`,
    nearBelow
      ? `Nearest standing estimated group below price: ${axisPrice(nearBelow.price)}, estimated ${formatSize(nearBelow.usd)}.`
      : "No standing estimated group below price inside the range shown.",
    nearAbove
      ? `Nearest standing estimated group above price: ${axisPrice(nearAbove.price)}, estimated ${formatSize(nearAbove.usd)}.`
      : "No standing estimated group above price inside the range shown.",
    "A model, not positions. Arrow keys step through the groups in price order; Enter holds one.",
  ].join(" ");

  // Two wordings of the same reading. `brief` is the one line that is always
  // under the map (the quoted price, the size and whether it still stands);
  // `readout` is the whole of it — the band, the dates, whether its bar had
  // room — heard by assistive tech, carried by the line's title, and printed
  // in full inside the disclosure.
  let readout = "No group selected. Pointing at a bar or a row reads one group; so do the arrow keys on the map.";
  let brief = "Point at or tap a bar to read one group.";
  // The side's words at the head of the brief line, printed in its colour.
  let briefSide: { side: HeatCluster["side"]; words: string } | null = null;
  if (active) {
    const side = active.side === "long" ? "Est. long liquidations" : "Est. short liquidations";
    const from = timeLabel(heat.times[Math.min(heat.times.length - 1, Math.max(0, active.startCol))], clock);
    const until = timeLabel(heat.times[Math.min(heat.times.length - 1, Math.max(0, active.endCol))], clock);
    briefSide = { side: active.side, words: side };
    brief = `${axisPrice(active.price)} · est. ${formatSize(active.usd)} · ${
      active.standing ? "standing" : `${outside ? "gone" : "reached"} ${timeLabel(heat.times[Math.min(heat.times.length - 1, Math.max(0, active.endCol))], false)}`
    }`;
    readout = `${side} · ${axisPrice(active.low)} to ${axisPrice(active.high)} · est. ${formatSize(active.usd)} · ${outside ? "on the map" : "traded"} from ${from} · ${
      active.standing ? "still standing" : outside ? `last there on ${until}` : `price reached it on ${until}`
    }${offIds.has(active.id) ? " · no room for its bar on the map" : ""}`;
  }

  const sweptParts = [
    sweptLong > 0 ? `${sweptLong} est. long ${sweptLong === 1 ? "group" : "groups"}` : null,
    sweptShort > 0 ? `${sweptShort} est. short ${sweptShort === 1 ? "group" : "groups"}` : null,
  ].filter((x): x is string => x !== null);
  const sweptLine =
    sweptParts.length > 0
      ? `${sweptParts.join(" and ")} ${
          outside
            ? `${sweptLong + sweptShort === 1 ? "is" : "are"} gone from the newest column.`
            : `${sweptLong + sweptShort === 1 ? "was" : "were"} reached by price inside this range.`
        } ${
          sweptOff === 0
            ? "Dashed outlines on the map, not listed."
            : `Not listed; ${sweptLong + sweptShort - sweptOff} of ${sweptLong + sweptShort} have room on the map as outlines.`
        }`
      : outside
        ? "Every group shown still stands in the newest column."
        : "No group shown was reached by price inside this range.";
  // A side with nothing standing has no share to state: "0%" would read as
  // "the groups miss everything" when there is nothing there to miss.
  const coverageLine =
    heat.longUsd > 0 && heat.shortUsd > 0
      ? `The groups shown hold ${share(coverage.long)} of the estimated long side and ${share(coverage.short)} of the short side.`
      : heat.longUsd > 0
        ? `The groups shown hold ${share(coverage.long)} of the estimated long side. Nothing estimated on the short side.`
        : heat.shortUsd > 0
          ? `The groups shown hold ${share(coverage.short)} of the estimated short side. Nothing estimated on the long side.`
          : "Nothing is estimated standing on either side.";

  // The edge prices' backing is the colour of whatever the map sits on (on
  // the card it is the card's colour whole, so no third tone is mixed where
  // it crosses a bar).
  const EDGE = cn(
    "pointer-events-none absolute left-1 rounded-sm px-0.5 text-[10px] leading-none tabular-nums",
    levelsOnly ? "bg-[#151815]" : "bg-[#0e100e]/80"
  );
  const listProps = { activeId, pinnedId, onPoint: point, onPin: togglePin };
  return (
    <>
      <div className="flex">
        {/* `levelsOnly`: no well. The box keeps the 2px the border took, so
            the gutter's labels and leaders line up exactly as they do with it. */}
        <div
          ref={boxRef}
          className={cn("relative min-w-0 flex-1 overflow-hidden", levelsOnly ? "bg-[#151815] py-px" : cn(WELL, "bg-[#0e100e]"))}
          style={{ height: MAP_H + 2 }}
        >
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={label}
            tabIndex={0}
            onPointerMove={(e) => point(hitAt(e))}
            onPointerDown={(e) => {
              // A tap holds the group (or lets go of it on empty map).
              const id = hitAt(e);
              setPinned(id === null || pinnedId === id ? null : hold(id));
              // The highlight goes to what was tapped. A finger has no hover
              // to follow, so for touch the hold alone carries it — a
              // highlight left behind from an earlier tap or from focus would
              // otherwise win over the group just tapped.
              setPointed(e.pointerType === "mouse" ? hold(id) : null);
            }}
            onPointerLeave={(e) => {
              // Keep the keyboard's group while the map has keyboard focus.
              if (!e.currentTarget.matches(":focus-visible")) setPointed(null);
            }}
            onFocus={(e) => {
              // Only KEYBOARD focus starts on a group (the one nearest price,
              // or the held one). A tap or click also focuses the canvas, and
              // seeding there put the highlight on the nearest group instead
              // of the one tapped.
              if (activeId === null && e.currentTarget.matches(":focus-visible")) point(nearestToPrice());
            }}
            onBlur={() => setPointed(null)}
            onKeyDown={onKeyDown}
            // The focus frame is an OUTLINE drawn inside the edge: a ring is a
            // box-shadow, and an inset one is painted under the canvas's own
            // pixels while an outer one is clipped by the well around it.
            className="animate-sigma-overlay-in block w-full cursor-crosshair outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
            style={{ height: MAP_H }}
          />
          {/* The frame's prices, laid over the left edge so the map keeps its
              width in a narrow column. The canvas label carries the same. */}
          <div aria-hidden>
            {topShown && <span className={cn(EDGE, "top-1 text-[#8b938b]")}>{axisPrice(high)}</span>}
            {markShown && (
              <span
                className={cn(EDGE, "font-semibold text-white")}
                style={{ top: r2(Math.min(MAP_H - 12, Math.max(2, markY - 13))) }}
              >
                {axisPrice(heat.markPx)}
              </span>
            )}
            {bottomShown && <span className={cn(EDGE, "bottom-1 text-[#8b938b]")}>{axisPrice(low)}</span>}
          </div>
        </div>
        {/* Each standing group named at the right edge: its price and its
            estimated notional, joined to its bar by a tick. Pointer-only
            duplicates of the list rows, so hidden from assistive tech. */}
        <div aria-hidden className="relative shrink-0" style={{ width: GUTTER_W, height: MAP_H + 2 }}>
          <svg width={LEADER_W} height={MAP_H + 2} className="absolute left-0 top-0">
            {labels.map(({ box, y }) => (
              <line
                key={box.cluster.id}
                x1={0}
                // Rounded: server and browser floats differ in the last digits.
                y1={r2((box.top + box.bottom) / 2 + 1)}
                x2={LEADER_W}
                y2={r2(y + 1)}
                stroke={box.cluster.id === activeId ? "#ffffff" : rgba(box.cluster.side, 0.7)}
                strokeWidth={1}
              />
            ))}
          </svg>
          {labels.map(({ box, y }) => (
            <span
              key={box.cluster.id}
              onPointerEnter={() => point(box.cluster.id)}
              onPointerLeave={() => setPointed(null)}
              className={cn(
                "absolute right-0 truncate text-[10px] tabular-nums",
                box.cluster.id === activeId ? "text-white" : "text-[#8b938b]"
              )}
              style={{ left: LEADER_W + 2, top: r2(y + 1 - LABEL_H / 2), height: LABEL_H, lineHeight: `${LABEL_H}px` }}
            >
              {/* The price in its side's colour (green below the mark, red
                  above it); white while it is the highlighted group. */}
              <span className={box.cluster.id === activeId ? "font-semibold" : SIDE_TEXT[box.cluster.side]}>{axisPrice(box.cluster.price)}</span>{" "}
              est. {formatSize(box.cluster.usd)}
            </span>
          ))}
        </div>
      </div>
      {/* The time edge under the map; under the gutter, how many labels did
          not fit (they are in the list inside the disclosure). `levelsOnly`
          prints nothing under the map ("cut everything below it"): the mark
          price is already on the map's edge label and the range is the
          pressed pill in the header. */}
      {!levelsOnly && (
        <div className="mt-1 flex h-3.5 items-center text-[10px] leading-none tabular-nums text-[#8b938b]">
          <div className="flex min-w-0 flex-1 items-center justify-between gap-1.5 whitespace-nowrap">
            <span className="shrink-0">{timeLabel(heat.times[0], heat.range === "24h")}</span>
            <span className="flex min-w-0 items-center gap-1">
              <span aria-hidden className="w-3 shrink-0 border-t border-dashed border-white/70" />
              <span className="min-w-0 truncate">mark {axisPrice(heat.markPx)}</span>
            </span>
            <span className="shrink-0">now</span>
          </div>
          <span className="shrink-0 truncate pl-2.5" style={{ width: GUTTER_W }}>
            {dropped + standingOff > 0 ? `+${dropped + standingOff} more listed below` : "price · est. size"}
          </span>
        </div>
      )}
      {/* ONE line, always: the highlighted group's price, size and state. It
          never wraps (a longer reading ends in an ellipsis and the title
          carries it whole), so reading a group never moves the card. The
          whole reading is what is announced. */}
      {levelsOnly ? (
        // Nothing is printed under the map here; the reading is still
        // announced, because the arrow keys on the map have no other voice.
        // (The gutter beside the map already prints each group's price and size.)
        // Silent with no group in hand: the idle wording points at a list
        // this surface does not have.
        <p aria-live="polite" className="sr-only">
          {active ? readout : ""}
        </p>
      ) : (
        <p aria-live="polite" title={readout} className="mt-1 h-[15px] text-[10px] leading-[15px] tabular-nums text-[#c9d1c9]">
          <span className="sr-only">{readout}</span>
          <span aria-hidden className="block truncate">
            {briefSide && <span className={SIDE_TEXT[briefSide.side]}>{briefSide.words} </span>}
            {brief}
          </span>
        </p>
      )}

      {toggle}
      {open && (
        <>
          {/* The reading in full. Always three lines tall (the longest reading
              at a 280px column); longer ends in an ellipsis, and the title
              carries it whole. Not announced twice: the line above is. */}
          <p title={readout} className="mt-2 line-clamp-3 h-[45px] text-[10px] leading-[15px] tabular-nums text-[#c9d1c9]">
            {readout}
          </p>
          <div className="mt-2 space-y-2" style={{ height: LIST_H }}>
            <ClusterGroup side="short" rows={above} {...listProps} />
            <ClusterGroup side="long" rows={below} {...listProps} />
          </div>
          <p className="mt-2 min-h-[30px] text-[10px] leading-[15px] tabular-nums text-[#8b938b]">{coverageLine}</p>
          {/* Three lines: the longest wording of this sentence at a 280px column. */}
          <p className="min-h-[45px] text-[10px] leading-[15px] text-[#8b938b]">{sweptLine}</p>
        </>
      )}
    </>
  );
}

/** Same footprint as ClusterView in each disclosure state (map, time edge,
 *  one-line reading; then, open, the full reading, the list and two lines)
 *  for the states without a picture: words in a box, never empty axes. */
function ViewPlaceholder({
  loading,
  text,
  open,
  toggle,
  levelsOnly,
}: {
  loading: boolean;
  text: string;
  open: boolean;
  toggle: ReactNode;
  levelsOnly: boolean;
}) {
  return (
    <>
      <div
        className={cn(
          "flex items-center justify-center px-3 text-center text-[12px] leading-snug",
          // `levelsOnly`: the words alone, on the card (the pulse is on them).
          levelsOnly
            ? loading
              ? "animate-pulse text-[#8b938b]"
              : "text-[#c9d1c9]"
            : cn(WELL, loading ? "animate-pulse bg-[#1e221e] text-[#8b938b]" : "bg-[#0e100e] text-[#c9d1c9]")
        )}
        style={{ height: MAP_H + 2 }}
      >
        {text}
      </div>
      {/* The time edge's and the reading line's room: `levelsOnly` has
          neither line, so the states keep one height there too. */}
      {!levelsOnly && <div aria-hidden className="mt-1 h-3.5" />}
      {!levelsOnly && <div aria-hidden className="mt-1 h-[15px]" />}
      {toggle}
      {open && (
        <>
          <div aria-hidden className="mt-2 h-[45px]" />
          <div aria-hidden className="mt-2" style={{ height: LIST_H }}>
            {loading && <div className="h-full animate-pulse rounded-lg bg-[#1e221e]" />}
          </div>
          <div aria-hidden className="mt-2 min-h-[30px]" />
          <div aria-hidden className="min-h-[45px]" />
        </>
      )}
    </>
  );
}

// ── The headline ─────────────────────────────────────────────────────────────
/** The size of the two large figures, as one factor of the headline's own
 *  width (no breakpoint): 21px from a 311px line, 20.7px in the 308px the
 *  column gives, 15.7px at a 280px column (254px line). It falls faster than
 *  the line narrows on purpose: the small words and gaps beside the figures
 *  do not shrink, so a size merely proportional to the width either reads
 *  small in the real column or leaves the widest pair ("$999.9M longs vs
 *  $999.9M shorts") under 2px short of being cut at 280px. This keeps about
 *  6px spare there. The line is nowrap + overflow-hidden (its height is
 *  fixed), so this must never be raised without re-measuring that pair at
 *  280px: an overrun cuts the word "shorts" silently. */
const FIGURE_SIZE = "[font-size:clamp(15px,9.26cqw_-_7.8px,21px)]";

/** One side of the headline: the figure large, then the side's name small —
 *  BOTH in the side's colour (green for longs, red for shorts). No square or
 *  dot beside the word: the word names the side and the colour repeats it. */
function SideFigure({ figure, word, side }: { figure: string; word: string; side: HeatCluster["side"] }) {
  return (
    <>
      <span className={cn("font-bold leading-none tabular-nums", SIDE_TEXT[side], FIGURE_SIZE)}>{figure}</span>
      <span className={cn("text-[11px] font-semibold leading-none", SIDE_TEXT[side])}>{word}</span>
    </>
  );
}

/** The headline: the two liquidation figures for the heat in hand — longs
 *  first, shorts second, large — then their ratio as one plain sentence
 *  ("Long liquidations are 2 to 1, leaning short"), small and grey, on its own
 *  line under them, then a caption naming what they are and the
 *  range, then the same two numbers as a proportional bar: longs on the left
 *  in green, shorts on the right in red, each a translucent fill inside a
 *  solid edge like the bars on the map.
 *
 *  No state of its own and nothing memoised: every figure is read off `heat`
 *  on each render, a new range is a new heat, so 24H / 1W / 1M each print
 *  their own numbers and nothing can show a previous range's.
 *
 *  The sentence ALWAYS has its own line (never beside the figures): two
 *  large figures fill a 280px column, and a sentence that sat beside them at
 *  one width and under them at another would change the card's height. The
 *  line is there, at its set height, with no heat too. Every line here
 *  has a set height, so the block is the same size for every range, exchange
 *  and state; `heat` null keeps it.
 *
 *  By the founder's instruction this block does not print "estimated" or
 *  "est." — the "Estimated" tag in the card's header and "How this is
 *  estimated" inside the disclosure are what say the figures are a model, and
 *  neither may be removed. It must never print a currency sign on CoinGlass's
 *  sizes (the SizeFormat context decides), never a ratio worked out here (the
 *  sentence comes from liquidationBiasSentence), and never a figure when there is no heat. */
function RatioBlock({
  heat,
  range,
  levelsOnly,
  totals,
  loading,
}: {
  heat: LiquidationHeat | null;
  range: LiqRange;
  levelsOnly: boolean;
  /** The outside source's two totals for THIS range, or null: then the
   *  figures are the heat's own. */
  totals: { longUsd: number; shortUsd: number; unit: LiqTotals["unit"] } | null;
  /** The first answer has not arrived: a skeleton, never a figure or a dash
   *  that could be read as "nothing there". */
  loading: boolean;
}) {
  const heatFormat = useContext(SizeFormat);
  const owner = useContext(MapOwner);
  // An outside total says its own unit; the heat's figures follow the map's.
  const formatSize = totals ? (totals.unit === "usd" ? formatDollars : formatIntensity) : heatFormat;
  // The two numbers every part of this block prints. With an outside total
  // they are that source's; otherwise the heat's; with neither, none.
  const sides = totals ?? (heat ? { longUsd: heat.longUsd, shortUsd: heat.shortUsd } : null);
  // The sentence is worked out from the heat's own two figures, so it is
  // only printed under them — never under another source's totals.
  // The formatter goes in so the sentence never names a larger side under
  // two figures that print the same (see liquidationBiasSentence).
  const words = heat && !totals ? liquidationBiasSentence(heat, formatSize) : null;
  const total = sides ? sides.longUsd + sides.shortUsd : 0;
  // Each side that holds anything keeps a visible sliver of the bar. (No
  // width is worked out without two real figures: the bar is then the plain
  // grey track below.)
  const longPct = sides && total > 0 ? (sides.longUsd <= 0 ? 0 : sides.shortUsd <= 0 ? 100 : Math.min(97, Math.max(3, (sides.longUsd / total) * 100))) : null;
  // Intensity, not notional, when the sizes are CoinGlass's (see SizeFormat).
  const outside = formatSize === formatIntensity;
  const what = outside ? "Model intensity, not dollars" : "Liquidation levels";
  // The bar is a picture of the same two numbers, so its name states both.
  const barName = sides
    ? `${outside ? `Liquidation levels by ${owner} model intensity (not a dollar amount)` : "Liquidation levels"} over ${rangeLong(range)}: ${formatSize(sides.longUsd)} longs against ${formatSize(sides.shortUsd)} shorts${words ? `. ${words}` : ""}.${totals && totals.unit === "usd" ? "" : " A model, not positions."}`
    : "Liquidation levels not available yet.";
  return (
    <div>
      {/* The figures scale with this line's own width: see FIGURE_SIZE. */}
      <p className="flex h-7 items-baseline gap-x-1 overflow-hidden whitespace-nowrap pt-[3px] [container-type:inline-size]">
        {sides ? (
          <>
            <SideFigure figure={formatSize(sides.longUsd)} word="longs" side="long" />
            <span className="text-[11px] leading-none text-[#8b938b]">vs</span>
            <SideFigure figure={formatSize(sides.shortUsd)} word="shorts" side="short" />
          </>
        ) : loading ? (
          <>
            <span className="sr-only">Loading liquidation figures.</span>
            <span aria-hidden className="h-[18px] w-40 max-w-full animate-pulse self-center rounded bg-[#1e221e]" />
          </>
        ) : (
          <>
            <span className="sr-only">Liquidation figures not available yet.</span>
            <span aria-hidden className={cn("font-bold leading-none text-[#646c64]", FIGURE_SIZE)}>
              —
            </span>
          </>
        )}
      </p>
      {/* The longest sentence ("Short liquidations are 50+ to 1, leaning long") fits the
          254px line at 10px; it was 272px at 11px and the line is 254px in a 280px column, where
          truncating would cut the side's name — the one word that matters.
          So the text eases to 10px as the line narrows (11px from 282px up; about 4px spare at 254px)
          instead of the line growing: its height is set, with or without a
          sentence, so the card is the same height in every state. */}
      {/* `levelsOnly`: the figures and their bar, no sentence and no caption
          (the bar's name still states both for a reader who hears it). */}
      {!levelsOnly && (
        <>
          <p className="h-4 overflow-hidden whitespace-nowrap leading-4 tabular-nums text-[#8b938b] [container-type:inline-size]">
            <span className="block truncate [font-size:clamp(10px,3.9cqw,11px)]">{words}</span>
          </p>
          <p className="h-[14px] truncate text-[10px] leading-[14px] text-[#8b938b]">
            {what} · {rangeShort(range)}
          </p>
        </>
      )}
      <div
        role="img"
        aria-label={barName}
        // The track only shows in the 2px between the two sides: on the card
        // it is left clear rather than drawn in a second tone.
        className={cn("mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full", !levelsOnly && "bg-[#0e100e]")}
      >
        {longPct !== null ? (
          <>
            {longPct > 0 && <span className="h-full rounded-full border border-[#4ade80] bg-[#4ade80]/[0.24]" style={{ width: `${longPct}%` }} />}
            {longPct < 100 && <span className="h-full min-w-0 flex-1 rounded-full border border-[#fb7185] bg-[#fb7185]/[0.24]" />}
          </>
        ) : (
          <span className={cn("h-full w-full rounded-full bg-[#1e221e]", loading && "animate-pulse")} />
        )}
      </div>
      {/* Sized for the longest sentence at a 280px column. */}
      {!levelsOnly && (
        <p className="mt-1.5 min-h-[32px] text-[12px] font-semibold leading-4 text-white">
          {heat ? describeLiquidationHeat(heat) : ""}
        </p>
      )}
    </div>
  );
}

// ── Status lines ─────────────────────────────────────────────────────────────
/** One status line of a set height: whose figure this is (the source's own
 *  name, and its venue count when it reported one) at the left, when it was
 *  read at the right. Before the first answer it is a skeleton. The
 *  `error` on the freshness block is deliberately not read here. */
function StatusLine({
  fresh,
  venues,
  loading,
  name,
  tagged = false,
}: {
  fresh: LiqFreshness;
  venues?: number | null;
  loading: boolean;
  /** Which of the card's two lines this is, for the announcement only. */
  name: string;
  /** Carry the "Estimated" tag on this line: the map's, when the header's
   *  tag has been dropped because the totals above are a real source's. */
  tagged?: boolean;
}) {
  return (
    <p className="flex h-4 min-w-0 items-center justify-between gap-2 text-[10px] font-semibold leading-4">
      {loading ? (
        <span aria-hidden className="h-2.5 w-24 animate-pulse rounded bg-[#1e221e]" />
      ) : (
        <span className="min-w-0 truncate tabular-nums text-[#8b938b]">
          {fresh.source.label}
          {venues != null && venues > 0 && ` · ${venues} ${venues === 1 ? "venue" : "venues"}`}
        </span>
      )}
      {/* No second "Estimated" tag here while the card's header carries the
          one tag: Sigma's own figures are named as such at the left of this
          line, and an outside source's line names that source instead, which
          is what says its figure is not the model's. `tagged` is the one
          case the header's tag is gone. */}
      <Freshness asOf={fresh.asOf} stale={fresh.stale} loading={loading} estimated={tagged} name={name} />
    </p>
  );
}

// ── Source line and outside figures ──────────────────────────────────────────
/** What is actually drawn, always visible directly under the header: one
 *  quiet line naming it. It says nothing about why (founder, 2026-11-21: no
 *  fallback notice, no connection wording) — `source.fallbackReason` is still
 *  carried by the hook and simply not printed. One line of a set height, so
 *  switching exchange or range does not move the card. */
function SourceLine({ source, attributionOnly = false }: { source: LiqSource; attributionOnly?: boolean }) {
  // The SAMPLE heatmap is never given CoinGlass's attribution: its own label
  // ("Sample heatmap · … not market data") is printed instead, in yellow.
  const isSample = source.sample === true;
  const fromCoinglass = source.kind === "coinglass" && !isSample;
  if (isSample)
    return (
      <div className="mt-2 min-h-4">
        <p data-liquidation-sample-source className="text-[11px] font-semibold leading-4 text-[#eab308]">
          {source.label}
        </p>
      </div>
    );
  // `levelsOnly`: the line is kept for the required attribution alone. With
  // any other source it holds nothing and keeps its height, so a selection
  // CoinGlass does not serve leaves the card where it was.
  if (attributionOnly)
    return (
      <div className="mt-2 min-h-4">
        {fromCoinglass && (
          <p className="text-[11px] leading-4">
            {source.url ? (
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="rounded font-semibold text-white underline decoration-[#646c64] underline-offset-2 hover:decoration-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {ATTRIBUTION}
              </a>
            ) : (
              <span className="font-semibold text-white">{ATTRIBUTION}</span>
            )}
          </p>
        )}
      </div>
    );
  // The label already starts with the attribution; the rest names the venue.
  const rest = source.label.startsWith(ATTRIBUTION) ? source.label.slice(ATTRIBUTION.length) : ` · ${source.label}`;
  return (
    <div className="mt-2 min-h-4">
      <p className="text-[11px] leading-4 text-[#c9d1c9]">
        {fromCoinglass ? (
          <>
            {source.url ? (
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="rounded font-semibold text-white underline decoration-[#646c64] underline-offset-2 hover:decoration-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {ATTRIBUTION}
              </a>
            ) : (
              <span className="font-semibold text-white">{ATTRIBUTION}</span>
            )}
            {rest}
            <span className="text-[#8b938b]"> · real-market prices (mainnet), not the test network&apos;s</span>
          </>
        ) : (
          source.label
        )}
      </p>
    </div>
  );
}

/** The outside source's own figures. Kept apart from the headline, and titled
 *  differently, because they measure different things: the headline is the
 *  ratio of ESTIMATED LIQUIDATIONS, this one counts ACCOUNTS. A figure the
 *  source did not supply is said in words — never a 0, never a dash.
 *
 *  Both slots keep their height whether or not they hold a figure (sized for
 *  the longest sentence the server writes at a 280px column), so switching
 *  between an exchange with a ratio (Binance), one without (Kraken, All) and
 *  a fallback does not move the card. `live` = CoinGlass is the source right
 *  now; otherwise the slots only say when they are filled. */
function SourceExtras({
  extras,
  live,
  recorded,
  range,
}: {
  extras: LiqExtras | null;
  live: boolean;
  /** What the source recorded as LIQUIDATED in this range: past positions,
   *  printed under its own title, never with the levels above. */
  recorded: LiqTotals | null;
  range: LiqRange;
}) {
  const r = extras?.accountRatio ?? null;
  const done =
    recorded !== null &&
    !recorded.stale &&
    recorded.basis === "recorded" &&
    recorded.window === range &&
    recorded.longUsd !== null &&
    recorded.shortUsd !== null
      ? { long: recorded.longUsd, short: recorded.shortUsd, what: recorded.what ?? null }
      : null;
  const total = r ? r.long + r.short : 0;
  // As shares of the two, so it reads the same whatever scale the pair is on.
  const longShare = r && total > 0 && r.long >= 0 && r.short >= 0 ? (r.long / total) * 100 : null;
  const oi =
    extras && typeof extras.openInterestUsd === "number" && Number.isFinite(extras.openInterestUsd) && extras.openInterestUsd > 0
      ? extras.openInterestUsd
      : null;
  const missing = live ? "Not available from CoinGlass for this selection." : "Shown when CoinGlass is the source.";
  // Measured at a 280px column (254px of text): the longest sentence, a
  // Binance pair with a long name, takes 111px with its title and figure.
  const SLOT = "min-h-[111px]";
  const TITLE = "text-[11px] font-semibold leading-4 text-[#8b938b]";
  const FIGURE = "text-[13px] font-bold leading-5 tabular-nums text-white";
  const WHAT = "text-[11px] leading-[15px] text-[#8b938b]";
  return (
    <div className="mt-2 space-y-2 border-t border-[#232723] pt-2">
      <p className={MICRO}>Also from the source</p>
      <div className={SLOT}>
        <p className={TITLE}>Liquidated in {rangeLong(range)}</p>
        {done !== null ? (
          <>
            <p className={FIGURE}>
              <span className={SIDE_TEXT.long}>Longs</span> {formatDollars(done.long)} ·{" "}
              <span className={SIDE_TEXT.short}>Shorts</span> {formatDollars(done.short)}
            </p>
            {done.what && <p className={WHAT}>{done.what}</p>}
          </>
        ) : (
          <p className={WHAT}>{missing}</p>
        )}
      </div>
      <div className={SLOT}>
        <p className={TITLE}>Long / short by accounts</p>
        {r && longShare !== null ? (
          <>
            <p className={FIGURE}>
              {longShare.toFixed(1)}% long · {(100 - longShare).toFixed(1)}% short
            </p>
            <p className={WHAT}>{r.what}</p>
          </>
        ) : (
          <p className={WHAT}>{missing}</p>
        )}
      </div>
      <div className={SLOT}>
        <p className={TITLE}>Open interest</p>
        {oi !== null ? (
          <>
            <p className={FIGURE}>{formatDollars(oi)}</p>
            {extras?.openInterestWhat && <p className={WHAT}>{extras.openInterestWhat}</p>}
          </>
        ) : (
          <p className={WHAT}>{missing}</p>
        )}
      </div>
      <p className="text-[11px] leading-[15px] text-[#c9d1c9]">
        CoinGlass offers no open interest by price level; the map above is the by-price view.
      </p>
    </div>
  );
}

export function LiquidationHeatCard({
  heat,
  range,
  onRange,
  state,
  exchange,
  onExchange,
  source,
  extras,
  totals,
  recorded = null,
  heatmap,
  perExchange,
  symbol,
  levelsOnly = false,
  className,
}: {
  /** What the outside source RECORDED as liquidated in this range
   *  (useLiquidationHeat's `recorded`): printed only in the source's own
   *  figures, under "Liquidated in …", never as the levels. */
  recorded?: LiqTotals | null;
  /** Where the two figures came from and when (useLiquidationHeat). Absent:
   *  no status line, and the figures are the heat's own. */
  totals?: LiqTotals;
  /** The same for the map. */
  heatmap?: LiqFreshness;
  /** False = the sources in use cannot split by exchange: the selector is
   *  shown disabled. Absent = not known, the selector is as it was. */
  perExchange?: boolean;
  heat: LiquidationHeat | null;
  range: LiqRange;
  onRange: (r: LiqRange) => void;
  state: "loading" | "ready" | "unavailable";
  /** The venue asked for, and its setter. Both are needed for the selector. */
  exchange?: LiqExchange;
  onExchange?: (e: LiqExchange) => void;
  /** What `heat` actually is. Absent = Sigma's estimate, as before. */
  source?: LiqSource;
  /** The outside source's own figures; null or absent = none shown. */
  extras?: LiqExtras | null;
  /** The market being analysed, e.g. "BTC-PERP": printed as the card's first
   *  line. Absent = no line at all (and no space kept for one). */
  symbol?: string;
  /** The header, the two figures with their bar and the map, on the card's
   *  own colour — and nothing else: no sentence, no source line, no
   *  disclosure. See the file's header. With CoinGlass as the source its
   *  attribution, alone, is still printed. */
  levelsOnly?: boolean;
  className?: string;
}) {
  // The one disclosure. Closed on the server and on first paint; the
  // remembered choice is read after mount, never while rendering.
  const [stored, setOpen] = useState(false);
  // There is no disclosure to open in `levelsOnly`, whatever was remembered
  // on another surface.
  const open = stored && !levelsOnly;
  useEffect(() => {
    try {
      if (window.localStorage.getItem(DETAILS_KEY) === "1") setOpen(true);
    } catch {
      // Storage blocked or unreadable: it stays closed.
    }
  }, []);
  const toggleOpen = () => {
    const next = !stored;
    setOpen(next);
    try {
      window.localStorage.setItem(DETAILS_KEY, next ? "1" : "0");
    } catch {
      // The choice still applies for this visit.
    }
  };
  const selectId = useId();
  const detailsId = useId();
  const words = rangeLong(range);
  // An outside map (drawn as one, sizes in model intensity): CoinGlass's, or
  // the SAMPLE heatmap, which is never worded as CoinGlass's.
  const outsideMap = source?.kind === "coinglass";
  const isSample = outsideMap && source?.sample === true;
  const fromCoinglass = outsideMap && !isSample;
  // Once CoinGlass has been the source on this card, its figures' block stays
  // (saying what is missing) so that a later selection CoinGlass does not
  // serve leaves the card the same height. A card that has only ever shown
  // the estimate — every card while no key is set — never grows the block.
  // (React's "adjust state while rendering" pattern: it settles in one pass.)
  // The source's own figures can also arrive without its map (a plan that
  // does not include the map): then they are live too.
  const outsideFigures =
    recorded !== null ||
    (extras != null && (extras.accountRatio !== null || (typeof extras.openInterestUsd === "number" && extras.openInterestUsd > 0)));
  const [seenOutside, setSeenOutside] = useState(false);
  if ((fromCoinglass || outsideFigures) && !seenOutside) setSeenOutside(true);
  // A picture is only drawn when it is ready AND it is this range's heat — a
  // caller that is still holding the previous range's data gets "loading", so
  // one range's ratio is never shown under another range's label.
  const ready = state === "ready" && heat !== null && heat.range === range;
  const loading = !ready && (state === "loading" || (state === "ready" && heat !== null));
  const shown = ready ? heat : null;
  // An estimate whose every group lies outside the frame has figures but no
  // picture. The model widens the frame so this should not arise, but a map
  // with nothing in it is still never drawn as a reading: it is said in words.
  const drawn = shown !== null && shown.maxUsd > 0 && (shown.clusters?.length ?? 0) > 0;
  // An outside source's totals are printed only when that source answered
  // for THIS range with both figures; anything less and the figures are the
  // heat's own (or none). A total is never carried across ranges.
  const outsideTotals =
    totals && !totals.estimated && totals.window === range && totals.longUsd !== null && totals.shortUsd !== null
      ? { longUsd: totals.longUsd, shortUsd: totals.shortUsd, unit: totals.unit }
      : null;
  // Real dollar totals from an outside source are not an estimate, so the
  // header's "Estimated" tag — which reads as covering the whole card — is
  // not drawn over them; it moves to the map's own line, because every map
  // there is (Sigma's or CoinGlass's) is a model. Totals in a source's
  // intensity are that source's model too and keep the header tag.
  const realTotals = outsideTotals !== null && outsideTotals.unit === "usd" && heatmap !== undefined;
  const fixedExchange = perExchange === false;

  const boxText = shown
    ? "Every estimated level sits outside the price range shown."
    : loading
      ? "Building the estimate…"
      : "No liquidation estimate for this range.";
  const note = shown
    ? isSample
      ? `A SAMPLE heatmap: a fixed documented-shape fixture placed around the current price. Not market data and not CoinGlass's. Sizes are model intensity, not dollars. Switch the chart's Liquidations Data to Real for the live picture.`
      : fromCoinglass
      ? // Kept no longer than the estimate's note below, which is what the
        // reserved height was measured for.
        `From CoinGlass's heatmap for ${words}, at real-market prices. Sizes are model intensity, not dollars, so they carry no currency sign. The ratio counts every level in the newest column. Other figures on this ticket are test-network figures and will not match.`
      : `Estimated from volume traded in ${words}. The ratio and the two figures count every level still standing, at any distance from price. The market read keeps a fixed ten-day estimate so that it does not change with the toggle.`
    : loading
      ? isSample
        ? "Building the sample heatmap."
        : fromCoinglass
        ? `Reading CoinGlass's heatmap for ${words}.`
        : `Reading the volume traded in ${words}.`
      : `Candles, open interest or the leverage tiers could not be read for ${words}, so nothing is drawn.`;

  // The one disclosure's button. It is handed to the map block, which places
  // it directly under the one-line reading and above the lists it opens.
  const toggle = levelsOnly ? null : (
    <div className="mt-2 border-t border-[#232723] pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={toggleOpen}
        className="flex h-5 w-full items-center justify-between gap-2 rounded text-left text-[11px] font-semibold text-[#8b938b] transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        Clusters and method
        <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 shrink-0 transition-transform duration-150", open && "rotate-180")} />
      </button>
    </div>
  );

  return (
    <MapOwner.Provider value={isSample ? "the sample's" : "CoinGlass's"}>
    <SizeFormat.Provider value={outsideMap ? formatIntensity : formatDollars}>
    <div className={className}>
      {/* The ticker being analysed, first. One line of a set height whatever
          the state, so a card with a ticker is taller by exactly this line in
          every range, exchange and state; a card without one has no line. */}
      {symbol !== undefined && symbol !== "" && (
        <p
          className="truncate text-[13px] font-bold tabular-nums text-white"
          style={{ height: TICKER_H, lineHeight: `${TICKER_H}px`, marginBottom: TICKER_GAP }}
        >
          <span className="sr-only">Liquidation levels for </span>
          {symbol}
        </p>
      )}
      {/* The controls drop to their own line when the column is narrow — in
          every state alike, so the height still does not depend on the range. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={MICRO}>Liquidation levels</span>
          {!realTotals && (
            <span
              title={
                isSample
                  ? "A sample heatmap, not market data."
                  : fromCoinglass
                  ? "CoinGlass's own model of where liquidations would sit. Not observed liquidations."
                  : "Modelled from open interest, traded volume and leverage tiers. Not real positions."
              }
              className="rounded border border-[#232723] px-1.5 py-px text-[10px] font-bold uppercase leading-[14px] tracking-wide text-[#8b938b]"
            >
              Estimated
            </span>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          {exchange !== undefined && onExchange && (
            <>
              <label htmlFor={selectId} className="sr-only">
                Exchange for liquidation levels
              </label>
              {/* Native on purpose: it opens the platform's own picker, so it
                  is keyboard- and touch-safe in a 280px column and never
                  overflows it. The card does not resize when it changes. */}
              <select
                id={selectId}
                value={exchange}
                // Disabled, not hidden, when no source in use can split by
                // exchange: every label would show the same figure.
                disabled={fixedExchange}
                aria-disabled={fixedExchange}
                onChange={(e) => {
                  const next = LIQ_EXCHANGES.find((x) => x.id === e.target.value);
                  if (next) onExchange(next.id);
                }}
                className={cn(
                  INPUT,
                  "h-7 w-auto min-w-0 px-1.5 text-[11px] font-bold [color-scheme:dark] focus-visible:ring-2 focus-visible:ring-white",
                  fixedExchange ? "cursor-not-allowed text-[#646c64] opacity-100" : "cursor-pointer"
                )}
              >
                {LIQ_EXCHANGES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </>
          )}
          <div role="group" aria-label="Liquidation estimate range" className={PILL_TRACK}>
            {LIQ_RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={r.id === range}
                // Starts with the visible text, so "click 24H" by voice finds it.
                aria-label={`${r.label}, estimate over ${r.long}`}
                onClick={() => onRange(r.id)}
                className={cn(
                  "rounded-lg px-2 py-0.5 text-[11px] font-bold tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  r.id === range ? PILL_ON : PILL_OFF
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {levelsOnly
        ? // Only once CoinGlass has been the source on this card: with no key
          // set it never is, and the line is not there at all.
          source && (fromCoinglass || isSample || seenOutside) && <SourceLine source={source} attributionOnly />
        : source && <SourceLine source={source} />}

      <div className="mt-2">
        {/* The figures' own status: an outside source's totals, or the model
            they are read off. Under an outside total the figure is that
            source's even while the map is still loading. */}
        {totals && (
          <StatusLine name="Liquidation totals" fresh={totals} venues={outsideTotals ? totals.venues : null} loading={loading && !outsideTotals} />
        )}
        <RatioBlock heat={shown} range={range} levelsOnly={levelsOnly} totals={outsideTotals} loading={loading && !outsideTotals} />
      </div>

      <div className="mt-2">
        {heatmap && <StatusLine name="Liquidation map" fresh={heatmap} loading={loading} tagged={realTotals} />}
        {shown && drawn ? (
          // Keyed by range, source and exchange so the highlight and the fade
          // restart with the map.
          <ClusterView key={`${shown.range}:${source?.kind ?? ""}:${exchange ?? ""}`} heat={shown} open={open} toggle={toggle} levelsOnly={levelsOnly} />
        ) : (
          <ViewPlaceholder loading={loading} text={boxText} open={open} toggle={toggle} levelsOnly={levelsOnly} />
        )}
      </div>

      {open && (
        <div id={detailsId}>
          {/* Legend: brightness in words as well as colour, and the outline.
              Long side's ramp (green) first, short side's (red) second. */}
          <div className="mt-1.5 flex h-3.5 items-center gap-1.5 text-[10px] leading-none text-[#8b938b]">
            <span>dim</span>
            <span aria-hidden className="flex h-1.5 min-w-0 flex-1 gap-0.5">
              <span
                className="h-full min-w-0 flex-1 rounded-full border border-transparent bg-[#0e100e]"
                style={drawn ? { background: legendRamp("long") } : undefined}
              />
              <span
                className="h-full min-w-0 flex-1 rounded-full border border-transparent bg-[#0e100e]"
                style={drawn ? { background: legendRamp("short") } : undefined}
              />
            </span>
            <span>bright</span>
          </div>
          <p className="mt-0.5 min-h-[28px] text-[10px] leading-[14px] text-[#8b938b]">
            {isSample
              ? "Brightness = the sample's model intensity in the group. Not market data."
              : fromCoinglass
              ? "Brightness = CoinGlass's model intensity in the group. Dashed = gone from the newest column."
              : "Brightness = est. liquidation notional in the group. Dashed = price already reached it."}
          </p>

          {/* Min-height sized for the longest wording at a 280px column, so a
              short sentence and a long one take the same room. */}
          <p className="mt-1.5 min-h-[90px] text-[10px] leading-[15px] text-[#8b938b]">{note}</p>

          {(fromCoinglass || seenOutside) && (
            <SourceExtras
              extras={fromCoinglass || outsideFigures ? (extras ?? null) : null}
              live={fromCoinglass || outsideFigures}
              recorded={recorded}
              range={range}
            />
          )}

          {/* Not a second disclosure: a heading and the list. The list's
              length follows the heat (and there is none while loading), so it
              sits in a box of one set height that scrolls — the open card is
              then the same height for every range, exchange and state. */}
          <div className="mt-2 border-t border-[#232723] pt-2">
            <p id={`${detailsId}-how`} className={MICRO}>
              How this is estimated
            </p>
            <div
              role="region"
              aria-labelledby={`${detailsId}-how`}
              tabIndex={0}
              className="mt-1.5 h-[176px] space-y-1.5 overflow-y-auto overscroll-contain rounded pr-1 text-[11px] leading-snug text-[#8b938b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <p className="text-[#c9d1c9]">{isSample ? SAMPLE_MODEL : fromCoinglass ? COINGLASS_MODEL : NO_FEED}</p>
              {shown && (
                <ul className="list-disc space-y-1 pl-4">
                  {shown.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                  <li>
                    The ratio is the estimated liquidation {outsideMap ? "intensity" : "notional"} still standing on
                    the long side against the short side for the selected range, with the smaller side as 1. It is not
                    a count of positions, traders or accounts: open longs and shorts are always equal in size.
                  </li>
                  <li>
                    On the map the solid line is the closing price and the dashed line is the mark the{" "}
                    {outsideMap ? "map is read against" : "estimate was built on"}. Each bar is one group, from when
                    it {outsideMap ? "first appears" : "traded"} to now, or to when{" "}
                    {outsideMap ? "it was last there" : "price reached it"}.
                  </li>
                  <li>
                    Brightness follows the square root of a group&apos;s estimated {outsideMap ? "size" : "notional"}{" "}
                    against the largest standing group shown, so small groups stay visible. Long-side bars are green and
                    short-side bars red, lightly filled inside a solid edge. Bars are kept readable
                    rather than exact: each is at least {THIN_BAR} pixels thick ({MIN_BAR} where there is room) with{" "}
                    {BAR_GAP} clear pixels between neighbours, so on a wide price range a bar can cover more than its
                    band and sit up to {MAX_OFF} pixels from its price, never across the mark line. A group with no
                    room for that is left off the map and stays in the list. The printed price is the one to read.
                  </li>
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </SizeFormat.Provider>
    </MapOwner.Provider>
  );
}
