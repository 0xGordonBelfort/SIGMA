// The REAL chart-pattern detector: head and shoulders (top), double top,
// double bottom, cup and handle. Pure function over candles — no chart, no
// React, no data source.
//
// It must NEVER force a fit. Every pattern is a conjunction of hard rules; any
// failure skips the candidate. There is no "best window", no near-miss scoring
// and no minimum count, so `[]` is the normal result on most charts. Confidence
// is computed only after every rule has passed and never gates emission.
// It must never word anything as advice: the `why` text states what the bars
// did and where the measured move points, nothing else.
//
// Callers should pass CLOSED candles only. Confirmation is "a candle closed
// beyond the level", so a still-open live candle makes detections flicker.
//
// `[]` means "no pattern" OR "unusable input" (a missing bar, a non-finite
// price, times not strictly increasing). `barsAreUsable` tells the two apart,
// so a caller can say "not connected" rather than "nothing found".
//
// DECISION — `detectedAt`: for a confirmed pattern it is the breakout bar; for
// a forming one it is the bar at which the last pivot became KNOWN, not the
// newest bar. The flag time therefore never moves once shown (no repainting);
// `toTime` is the field that advances with each new candle.
//
// Expect an empty result most of the time. Measured by the reviewer on testnet
// closed candles (rolling 300-bar windows, 14 days, before the thin-tape
// guards below were added, which can only lower these): BTC 1h 0/4, BTC 15m
// 0/105, ETH/SOL/DOGE 15m 0/105 each, BTC 5m 10/374, BTC 1m 2/403.
import type { Bar, Detection, PricePoint, Zone } from "../types";

/** Every threshold in one place. ATR multiples (not percentages) keep the rules
 *  timeframe-independent; the calibration is ours, not from a published source. */
export const PATTERN_RULES = {
  atrLen: 14,
  /** Zigzag reversal threshold in ATR multiples… */
  zzAtr: 3.0,
  /** …and never less than 0.3% of price, so dead-flat tape yields no pivots. */
  zzMinPct: 0.003,
  minBars: 60,
  /** Matched peaks/troughs: within 20% of the pattern height… */
  peakTolH: 0.2,
  /** …and within 1.5% of their average (Lo–Mamaysky–Wang). */
  peakTolPct: 0.015,
  /** Pattern height ≥ 8 ATR (double top/bottom, head and shoulders). The
   *  research spec had 4; at 4, 116 of 2,000 seeded random walks carried a
   *  live detection (3 of the self-check's 20), at 8 it is 20 of 2,000 (0 of
   *  the 20). This is the only number moved from the spec, and it was moved on
   *  random walks alone — never loosen it to make a real chart show something. */
  minHeightAtr: 8,
  /** …and ≥ 3 × the zigzag percentage floor (0.9% of price). On thin tape most
   *  candles are flat, ATR collapses and the ATR floor above stops meaning
   *  anything; this one is in price terms, so it does not collapse with it. */
  minHeightZz: 3,
  /** A pattern whose span is more than half zero-range candles (high === low)
   *  is skipped: that is a quote stepping between a few levels, where "equal"
   *  peaks are an artefact of quantisation, not of trading. */
  maxFlatShare: 0.5,
  /** Prior trend must start ≥ 0.5 × height beyond the neckline. */
  priorFrac: 0.5,
  minPriorLookback: 20,
  dMinSep: 10,
  dMaxSep: 120,
  hsMinW: 12,
  hsMaxW: 160,
  /** Head clears the higher shoulder by ≥ 1 ATR… */
  hsHeadAtr: 1.0,
  /** …and by ≥ 15% of the pattern height. */
  hsHeadFrac: 0.15,
  /** (head − LS) / (RS − head) within [1/2.5, 2.5]. */
  hsTimeSym: 2.5,
  /** |L1 − L2| ≤ 35% of height. */
  hsNeckTilt: 0.35,
  cMinLen: 25,
  cMaxLen: 200,
  cMinDepthAtr: 6,
  /** Rims within 20% of the cup depth. */
  cRimTol: 0.2,
  cBottomPosMin: 0.25,
  cBottomPosMax: 0.75,
  /** ≥ 40% of cup closes in the bottom third: a straight V gives ~33%, a
   *  parabola ~58%, so this is what separates a U from a V. */
  cLowerThird: 0.4,
  /** Handle stays in the upper half of the cup. */
  cHandleMaxRetr: 0.5,
  cHandleMinBars: 3,
  /** Handle no longer than half the cup. */
  cHandleMaxFrac: 0.5,
} as const;

const P = PATTERN_RULES;

export type PatternState = "forming" | "confirmed";

/** A Detection plus its state. `Detection` has no state field, so the state is
 *  also spelled out in the second `why` sentence for plain-Detection consumers. */
export interface PatternDetection extends Detection {
  state: PatternState;
}

export interface Pivot {
  /** Bar index of the extreme. */
  i: number;
  /** Wick high (H) or wick low (L). */
  price: number;
  type: "H" | "L";
  /** Bar index at which the pivot became known. Never back-dated. */
  ci: number;
}

/** Wilder ATR, seeded with a running mean of true range for the first `len` bars. */
export function atr(bars: Bar[], len: number = P.atrLen): number[] {
  const out: number[] = new Array(bars.length).fill(0);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    const pc = i ? bars[i - 1].close : bars[i].close;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - pc),
      Math.abs(bars[i].low - pc)
    );
    if (i < len) {
      sum += tr;
      out[i] = sum / (i + 1);
    } else out[i] = (out[i - 1] * (len - 1) + tr) / len;
  }
  return out;
}

/** ATR-scaled zigzag. Returns CONFIRMED pivots only, strictly alternating H/L.
 *  A pivot is confirmed at bar `ci`, once price has reversed from it by
 *  max(3 × ATR[ci], 0.3% of close). Pivots use wicks; confirmations use closes. */
export function zigzagPivots(bars: Bar[], a: number[] = atr(bars)): Pivot[] {
  const out: Pivot[] = [];
  if (bars.length < 2) return out;
  let dir = 0; // 1 = tracking a high, −1 = tracking a low, 0 = both
  let hi = 0;
  let lo = 0;
  for (let i = 1; i < bars.length; i++) {
    const thr = Math.max(P.zzAtr * a[i], P.zzMinPct * bars[i].close);
    if (dir >= 0 && bars[i].high > bars[hi].high) hi = i;
    if (dir <= 0 && bars[i].low < bars[lo].low) lo = i;
    if (dir >= 0 && i > hi && bars[hi].high - bars[i].low >= thr) {
      out.push({ i: hi, price: bars[hi].high, type: "H", ci: i });
      dir = -1;
      lo = i;
      for (let k = hi + 1; k <= i; k++) if (bars[k].low < bars[lo].low) lo = k;
    } else if (dir <= 0 && i > lo && bars[i].high - bars[lo].low >= thr) {
      out.push({ i: lo, price: bars[lo].low, type: "L", ci: i });
      dir = 1;
      hi = i;
      for (let k = lo + 1; k <= i; k++) if (bars[k].high > bars[hi].high) hi = k;
    }
  }
  return out.filter((p, k) => k === 0 || p.type !== out[k - 1].type);
}

/** The matched-peak tolerance: the tighter of the two terms binds. */
const peakTol = (x: number, y: number, height: number) =>
  Math.min(P.peakTolH * height, P.peakTolPct * ((x + y) / 2));

const near = (x: number, y: number, height: number) =>
  Math.abs(x - y) <= peakTol(x, y, height);

/** False when the series cannot be analysed at all: a missing bar, a
 *  non-finite time or price, high below low, or times not strictly increasing
 *  (duplicates would collapse ids and overlay anchors onto one bar). */
export function barsAreUsable(bars: Bar[]): boolean {
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!b) return false;
    // Number.isFinite, not isFinite: a null price must not be coerced to 0.
    if (![b.time, b.open, b.high, b.low, b.close].every(Number.isFinite)) return false;
    if (b.high < b.low) return false;
    if (i && b.time <= bars[i - 1].time) return false;
  }
  return true;
}

function extreme(bars: Bar[], from: number, to: number, key: "high" | "low"): number {
  const pick = key === "high" ? Math.max : Math.min;
  const a = Math.max(0, from);
  let v = bars[a][key];
  for (let i = a; i <= Math.min(bars.length - 1, to); i++) v = pick(v, bars[i][key]);
  return v;
}

type Resolution = { state: "dead" } | { state: "forming" } | { state: "confirmed"; at: number };

/** Walk forward from `start`. The first close through `level(i)` in direction
 *  `dir` confirms. Dead when: a close crosses `invalid` (before or after
 *  confirmation), no confirmation within `maxWait` bars, or — after
 *  confirmation — a wick reaches `target` (the move is done) or the pattern is
 *  more than `maxAge` bars old. Only forming and confirmed are ever emitted. */
function resolve(
  bars: Bar[],
  start: number,
  dir: 1 | -1,
  level: (i: number) => number,
  invalid: number,
  target: number,
  maxWait: number,
  maxAge: number
): Resolution {
  let at = -1;
  for (let i = start; i < bars.length; i++) {
    const c = bars[i].close;
    if (dir * (c - invalid) < 0) return { state: "dead" };
    if (at < 0) {
      if (i - start > maxWait) return { state: "dead" };
      if (dir * (c - level(i)) > 0) at = i;
    } else {
      if (dir > 0 ? bars[i].high >= target : bars[i].low <= target) return { state: "dead" };
      if (i - at > maxAge) return { state: "dead" };
    }
  }
  return at < 0 ? { state: "forming" } : { state: "confirmed", at };
}

/** CONFIDENCE — a rule-fit score, not a probability:
 *    min(0.9, base + 0.20 × (1 − err))
 *  base = 0.70 when confirmed (a candle closed beyond the neckline/rim), 0.55
 *  while forming. err = the peak (or rim) mismatch divided by the SAME
 *  tolerance the rule applied — min(20% of height, 1.5% of the average) for
 *  peaks, 20% of depth for cup rims — clamped to 0..1: 0 for perfectly level
 *  peaks, 1 at the edge of the rule.
 *  So forming spans 0.55–0.75 and confirmed 0.70–0.90. */
const score = (confirmed: boolean, err: number) =>
  Math.min(0.9, (confirmed ? 0.7 : 0.55) + 0.2 * (1 - Math.min(1, Math.max(0, err))));

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const fmt = (p: number) => (p >= 1000 ? p.toFixed(0) : p >= 1 ? p.toFixed(2) : p.toPrecision(4));
const candles = (n: number) => `${n} candle${n === 1 ? "" : "s"}`;

/** One entry band at the breakout level and one exit band ending at the
 *  measured-move target. OverlayLayer keys zones by role, so never more. */
function zones(
  dir: 1 | -1,
  level: number,
  height: number,
  atrNow: number,
  fromTime: number,
  toTime: number
): Zone[] {
  const band = Math.min(0.1 * height, atrNow);
  const e0 = level;
  const e1 = level + dir * band;
  const x0 = level + dir * 0.75 * height;
  const x1 = level + dir * height;
  return [
    { role: "entry", low: Math.min(e0, e1), high: Math.max(e0, e1), fromTime, toTime },
    { role: "exit", low: Math.min(x0, x1), high: Math.max(x0, x1), fromTime, toTime },
  ];
}

/** Rule-based detection. Returns `[]` unless a full rule set is met; at most
 *  one live detection per kind (the most recent), sorted by confidence. */
export function detectPatterns(bars: Bar[]): PatternDetection[] {
  const n = bars.length;
  if (n < P.minBars || !barsAreUsable(bars)) return [];
  const a = atr(bars);
  // Prefix count of zero-range candles, for the thin-tape guard.
  const flat: number[] = [0];
  for (const b of bars) flat.push(flat[flat.length - 1] + (b.high === b.low ? 1 : 0));
  const thin = (from: number, to: number) =>
    flat[to + 1] - flat[from] > P.maxFlatShare * (to - from + 1);
  const minHeight = (i: number, price: number) =>
    Math.max(P.minHeightAtr * a[i], P.minHeightZz * P.zzMinPct * price);
  const pv = zigzagPivots(bars, a);
  const last = n - 1;
  // Every anchor is snapped to a real bar: overlay coordinates are bar times.
  const t = (i: number) => bars[Math.min(last, Math.max(0, Math.round(i)))].time;
  const pt = (p: Pivot): PricePoint => ({ time: t(p.i), price: p.price });
  const found: PatternDetection[] = [];

  // ── Double top (dir −1) / double bottom (dir +1, exact mirror) ─────────
  for (let k = 0; k + 2 < pv.length; k++) {
    const p1 = pv[k];
    const mid = pv[k + 1];
    const p2 = pv[k + 2];
    const top = p1.type === "H";
    const dir = top ? -1 : 1;
    const sep = p2.i - p1.i;
    if (sep < P.dMinSep || sep > P.dMaxSep) continue;
    const outer = top ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price);
    const height = Math.abs(outer - mid.price);
    if (height < minHeight(p2.i, outer)) continue;
    if (thin(p1.i, p2.i)) continue;
    if (!near(p1.price, p2.price, height)) continue;
    // Prior trend: without a move INTO the first peak, two level highs are
    // just a range, not a reversal.
    const lb = Math.max(sep, P.minPriorLookback);
    if (p1.i - lb < 0) continue;
    const prior = extreme(bars, p1.i - lb, p1.i - 1, top ? "low" : "high");
    if (dir * (prior - mid.price) < P.priorFrac * height) continue;
    const priorSame = extreme(bars, p1.i - lb, p1.i - 1, top ? "high" : "low");
    if (dir * (priorSame - p1.price) < 0) continue;
    const target = mid.price + dir * height;
    const r = resolve(bars, p2.ci, dir, () => mid.price, outer, target, sep, sep);
    if (r.state === "dead") continue;
    const confirmed = r.state === "confirmed";
    const end = confirmed ? r.at : last;
    const name = top ? "Double top" : "Double bottom";
    const kind = top ? "double-top" : "double-bottom";
    const gap = Math.abs(p1.price - p2.price);
    found.push({
      id: `${kind}-${bars[p1.i].time}`,
      kind,
      bias: top ? "bearish" : "bullish",
      state: r.state,
      confidence: score(confirmed, gap / peakTol(p1.price, p2.price, height)),
      detectedAt: t(confirmed ? r.at : p2.ci),
      fromTime: t(p1.i),
      toTime: t(end),
      outline: [
        [pt(p1), pt(mid), pt(p2)],
        [
          { time: t(mid.i), price: mid.price },
          { time: t(end), price: mid.price },
        ],
      ],
      zones: zones(dir, mid.price, height, a[p2.i], t(p2.i), t(Math.min(last, end + sep))),
      why: [
        `${name}: two ${top ? "highs" : "lows"} ${pct(gap / outer)} apart, ${candles(sep)} between them, after a ${top ? "rise" : "decline"} into the first.`,
        confirmed
          ? `${name}: confirmed. A candle closed ${top ? "below" : "above"} the ${top ? "valley" : "peak"} between them at ${fmt(mid.price)}, which completes the pattern.`
          : `${name}: still forming. It completes only on a candle close ${top ? "below" : "above"} ${fmt(mid.price)}; a close ${top ? "above" : "below"} ${fmt(outer)} cancels it.`,
        `${name}: the pattern is ${pct(height / outer)} tall over ${candles(sep)}, so the measured move, an estimated projection of that height, sits ${pct(height / mid.price)} ${top ? "below" : "above"} the neckline, at ${fmt(target)}.`,
      ],
    });
  }

  // ── Head and shoulders top ─────────────────────────────────────────────
  for (let k = 0; k + 4 < pv.length; k++) {
    const ls = pv[k];
    const l1 = pv[k + 1];
    const hd = pv[k + 2];
    const l2 = pv[k + 3];
    const rs = pv[k + 4];
    if (ls.type !== "H") continue;
    const w = rs.i - ls.i;
    if (w < P.hsMinW || w > P.hsMaxW) continue;
    const slope = (l2.price - l1.price) / (l2.i - l1.i);
    const neck = (i: number) => l1.price + slope * (i - l1.i);
    const height = hd.price - neck(hd.i);
    if (height < minHeight(rs.i, hd.price)) continue;
    if (thin(ls.i, rs.i)) continue;
    const sh = Math.max(ls.price, rs.price);
    if (hd.price - sh < Math.max(P.hsHeadAtr * a[hd.i], P.hsHeadFrac * height)) continue;
    if (!near(ls.price, rs.price, height)) continue;
    if (Math.abs(l1.price - l2.price) > P.hsNeckTilt * height) continue;
    if (Math.min(ls.price, rs.price) <= Math.max(l1.price, l2.price)) continue;
    const sym = (hd.i - ls.i) / (rs.i - hd.i);
    if (sym > P.hsTimeSym || sym < 1 / P.hsTimeSym) continue;
    const lb = Math.max(w, P.minPriorLookback);
    if (ls.i - lb < 0) continue;
    const prior = extreme(bars, ls.i - lb, ls.i - 1, "low");
    if (Math.min(l1.price, l2.price) - prior < P.priorFrac * height) continue;
    if (extreme(bars, ls.i - lb, ls.i - 1, "high") > hd.price) continue;
    // Bulkowski: a close below an up-sloping neckline, or below the right
    // armpit when the neckline slopes down (a falling line is too easy to cross).
    const level = slope > 0 ? neck : () => l2.price;
    // The target hangs off the breakout bar, which is unknown until the first
    // pass finds it — so resolve once without a target, then again with it.
    let r = resolve(bars, rs.ci, -1, level, rs.price, -Infinity, w, w);
    let target = 0;
    if (r.state === "confirmed") {
      target = level(r.at) - height;
      r = resolve(bars, rs.ci, -1, level, rs.price, target, w, w);
    }
    if (r.state === "dead") continue;
    // `r` is reassigned above, so narrow it here rather than through an alias.
    const end = r.state === "confirmed" ? r.at : last;
    const confirmed = r.state === "confirmed";
    if (!confirmed) target = level(last) - height;
    const breakLevel = level(end);
    const gap = Math.abs(ls.price - rs.price);
    found.push({
      id: `head-and-shoulders-${bars[ls.i].time}`,
      kind: "head-and-shoulders",
      bias: "bearish",
      state: r.state,
      confidence: score(confirmed, gap / peakTol(ls.price, rs.price, height)),
      detectedAt: t(confirmed ? end : rs.ci),
      fromTime: t(ls.i),
      toTime: t(end),
      outline: [
        [pt(ls), pt(l1), pt(hd), pt(l2), pt(rs)],
        [
          { time: t(l1.i), price: l1.price },
          { time: t(end), price: neck(end) },
        ],
      ],
      zones: zones(-1, breakLevel, height, a[rs.i], t(rs.i), t(Math.min(last, end + w))),
      why: [
        `Head and shoulders: three peaks over ${candles(w)}, the middle one ${pct((hd.price - sh) / sh)} above the shoulders, which sit within ${pct(gap / sh)} of each other.`,
        confirmed
          ? `Head and shoulders: confirmed. A candle closed below the neckline joining the two lows between the peaks, near ${fmt(breakLevel)}, which completes the pattern.`
          : `Head and shoulders: still forming. It completes only on a candle close below the neckline near ${fmt(breakLevel)}; a close above the right shoulder at ${fmt(rs.price)} cancels it.`,
        `Head and shoulders: the head stands ${pct(height / hd.price)} above the neckline, so the measured move, an estimated projection of that height, sits ${pct(height / breakLevel)} below the neckline, at ${fmt(target)}.`,
      ],
    });
  }

  // ── Cup and handle ─────────────────────────────────────────────────────
  // The rims need not be consecutive pivots: a rounded base often holds small
  // inner swings, so step back through earlier highs for the left rim.
  for (let k = pv.length - 1; k >= 0; k--) {
    const R = pv[k];
    if (R.type !== "H") continue;
    for (let j = k - 2; j >= 0; j -= 2) {
      const A = pv[j];
      const len = R.i - A.i;
      if (len > P.cMaxLen) break;
      if (len < P.cMinLen) continue;
      let bi = A.i + 1;
      let inner = -Infinity;
      for (let i = A.i + 1; i < R.i; i++) {
        if (bars[i].low < bars[bi].low) bi = i;
        inner = Math.max(inner, bars[i].high);
      }
      // Something pokes above both rims: no older left rim can work either.
      if (inner > Math.max(A.price, R.price)) break;
      const rim = Math.min(A.price, R.price);
      const bottom = bars[bi].low;
      const depth = rim - bottom;
      if (depth < Math.max(P.cMinDepthAtr * a[R.i], P.minHeightZz * P.zzMinPct * rim)) continue;
      if (thin(A.i, R.i)) continue;
      const rimGap = Math.abs(A.price - R.price);
      if (rimGap > P.cRimTol * depth) continue;
      const pos = (bi - A.i) / len;
      if (pos < P.cBottomPosMin || pos > P.cBottomPosMax) continue;
      let low3 = 0;
      for (let i = A.i + 1; i < R.i; i++) if (bars[i].close < bottom + depth / 3) low3++;
      if (low3 / (len - 1) < P.cLowerThird) continue;
      // Prior advance: the `len` bars before the left rim start below the
      // cup's bottom, and the rim is their high.
      if (A.i - len < 0) continue;
      if (extreme(bars, A.i - len, A.i - 1, "low") >= bottom) continue;
      if (extreme(bars, A.i - len, A.i - 1, "high") > A.price) continue;
      // Handle: everything after the right rim.
      if (R.i + 1 > last) continue;
      const floor = R.price - P.cHandleMaxRetr * depth;
      const maxH = Math.max(P.cHandleMinBars, Math.round(P.cHandleMaxFrac * len));
      const target = R.price + depth;
      const r = resolve(
        bars,
        R.i + 1,
        1,
        // A close above the rim in the first bars is the rim still forming,
        // not a handle breakout.
        (i) => (i - R.i >= P.cHandleMinBars ? R.price : Infinity),
        floor,
        target,
        maxH,
        len
      );
      if (r.state === "dead") continue;
      const confirmed = r.state === "confirmed";
      const end = confirmed ? r.at : last;
      let hl = R.i + 1;
      for (let i = R.i + 1; i <= end; i++) if (bars[i].low < bars[hl].low) hl = i;
      // Two half-parabolas meeting at the ACTUAL bottom bar, so an off-centre
      // cup is drawn where it really is.
      const cup: PricePoint[] = [];
      for (let s = 0; s <= 12; s++) {
        const u = s / 12;
        const edge = u < pos ? A.price : R.price;
        const v = u < pos ? (pos - u) / pos : (u - pos) / (1 - pos);
        cup.push({ time: t(A.i + u * len), price: bottom + (edge - bottom) * v * v });
      }
      const gaveBack = pct((R.price - bars[hl].low) / depth);
      found.push({
        id: `cup-and-handle-${bars[A.i].time}`,
        kind: "cup-and-handle",
        bias: "bullish",
        state: r.state,
        confidence: score(confirmed, rimGap / (P.cRimTol * depth)),
        detectedAt: t(confirmed ? r.at : R.ci),
        fromTime: t(A.i),
        toTime: t(end),
        outline: [
          cup,
          [
            { time: t(R.i), price: R.price },
            { time: t(hl), price: bars[hl].low },
            { time: t(end), price: bars[end].close },
          ],
          [
            { time: t(A.i), price: R.price },
            { time: t(end), price: R.price },
          ],
        ],
        zones: zones(
          1,
          R.price,
          depth,
          a[R.i],
          t(R.i),
          t(Math.min(last, end + Math.round(len / 2)))
        ),
        why: [
          `Cup and handle: a ${pct(depth / rim)} deep rounded base over ${candles(len)}, rims within ${pct(rimGap / rim)} of each other, after a rise into the left rim.`,
          confirmed
            ? `Cup and handle: confirmed. After a ${end - R.i}-candle handle that gave back ${gaveBack} of the cup's depth, a candle closed above the right rim at ${fmt(R.price)}.`
            : `Cup and handle: still forming. The handle is ${candles(last - R.i)} old and has given back ${gaveBack} of the cup's depth. It completes only on a candle close above the right rim at ${fmt(R.price)}; a close below ${fmt(floor)} cancels it.`,
          `Cup and handle: the cup is ${pct(depth / rim)} deep over ${candles(len)}, so the measured move, an estimated projection of that depth, sits ${pct(depth / R.price)} above the rim, at ${fmt(target)}.`,
        ],
      });
      break; // nearest valid left rim only
    }
  }

  // A cup's two rims also satisfy the forming double-top geometry; the
  // stricter pattern wins, or one shape would be drawn with opposite biases.
  const cups = new Set(found.filter((d) => d.kind === "cup-and-handle").map((d) => d.fromTime));
  const live = found.filter(
    (d) => !(d.kind === "double-top" && d.state === "forming" && cups.has(d.fromTime))
  );
  const best = new Map<string, PatternDetection>();
  for (const d of live) {
    const cur = best.get(d.kind);
    if (!cur || d.fromTime > cur.fromTime) best.set(d.kind, d);
  }
  return [...best.values()].sort((x, y) => y.confidence - x.confidence);
}
