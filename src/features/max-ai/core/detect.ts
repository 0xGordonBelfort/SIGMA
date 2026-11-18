// MOCK detector. Deterministic template matching over whatever bars it is
// given, so the same core can draw on any chart in this design pass. It always
// places its templates on the best-scoring window — it is a stand-in for the
// real Max AI model, not a trading signal. Replace `detect` and nothing else
// in the module changes.
import type { Bar, Detection, PricePoint } from "../types";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const conf = (score: number) => clamp(0.5 + score, 0.52, 0.93);

export function detect(bars: Bar[]): Detection[] {
  const n = bars.length;
  if (n < 40) return [];
  const last = n - 1;
  const t = (i: number) => bars[clamp(Math.round(i), 0, last)].time;
  const span = (a: number, b: number) => {
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = a; i <= b; i++) {
      hi = Math.max(hi, bars[i].high);
      lo = Math.min(lo, bars[i].low);
    }
    return { hi, lo };
  };
  const out: Detection[] = [];
  const pole = Math.max(5, Math.round(n / 16));
  const flag = pole;

  // ── Flags: the sharpest run, then the pause after it ───────────────────
  for (const dir of [1, -1] as const) {
    let best = -1;
    let bestMove = 0;
    for (let i = 0; i + pole + flag <= last; i++) {
      const move = ((bars[i + pole].close - bars[i].close) / bars[i].close) * dir;
      if (move > bestMove) {
        bestMove = move;
        best = i;
      }
    }
    if (best < 0 || bestMove < 0.012) continue;
    const a = best;
    const b = best + pole;
    const c = Math.min(last, b + flag);
    const run = span(a, b);
    const rest = span(b, c);
    const height = run.hi - run.lo;
    const tilt = height * 0.12 * dir;
    const top = rest.hi;
    const bottom = rest.lo;
    const outline: PricePoint[][] = [
      [
        { time: t(a), price: dir === 1 ? run.lo : run.hi },
        { time: t(b), price: dir === 1 ? run.hi : run.lo },
      ],
      [
        { time: t(b), price: top + tilt },
        { time: t(c), price: top - tilt },
      ],
      [
        { time: t(b), price: bottom + tilt },
        { time: t(c), price: bottom - tilt },
      ],
    ];
    const edge = dir === 1 ? top : bottom;
    const name = dir === 1 ? "Bull flag" : "Bear flag";
    const zoneEnd = t(Math.min(last, c + flag * 2));
    out.push({
      id: dir === 1 ? "bull-flag" : "bear-flag",
      kind: dir === 1 ? "bull-flag" : "bear-flag",
      bias: dir === 1 ? "bullish" : "bearish",
      confidence: conf(bestMove * 4 - (rest.hi - rest.lo) / height / 4),
      detectedAt: t(c),
      fromTime: t(a),
      toTime: t(c),
      outline,
      zones: [
        {
          role: "entry",
          low: Math.min(edge, edge + dir * height * 0.12),
          high: Math.max(edge, edge + dir * height * 0.12),
          fromTime: t(b),
          toTime: zoneEnd,
        },
        {
          role: "exit",
          low: Math.min(edge + dir * height * 0.75, edge + dir * height),
          high: Math.max(edge + dir * height * 0.75, edge + dir * height),
          fromTime: t(b),
          toTime: zoneEnd,
        },
      ],
      why: [
        dir === 1
          ? `${name}: ${(bestMove * 100).toFixed(1)}% run-up over ${pole} candles from the pole.`
          : `${name}: ${(bestMove * 100).toFixed(1)}% drop over ${pole} candles, consolidating below the breakdown.`,
        `${name}: ${c - b}-candle pause in a channel drifting ${dir === 1 ? "down" : "up"} against the move, ${Math.round(((rest.hi - rest.lo) / height) * 100)}% as tall as the pole.`,
        `${name}: zones project the pole's ${((height / bars[a].close) * 100).toFixed(1)}% height from the channel edge.`,
      ],
    });
  }

  // ── Cup and handle: two matched rims around a rounded low ──────────────
  {
    const w = Math.max(16, Math.round(n / 4));
    const handle = Math.max(4, Math.round(w / 5));
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i + w + handle <= last; i += 2) {
      const rimL = bars[i].high;
      const rimR = bars[i + w].high;
      const mid = span(i + Math.round(w * 0.3), i + Math.round(w * 0.7)).lo;
      const depth = (Math.min(rimL, rimR) - mid) / rimL;
      const score = depth - (Math.abs(rimL - rimR) / rimL) * 2;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0 && bestScore > 0.01) {
      const a = best;
      const b = best + w;
      const c = Math.min(last, b + handle);
      const rim = Math.min(bars[a].high, bars[b].high);
      const low = span(a, b).lo;
      const depth = rim - low;
      const cup: PricePoint[] = [];
      for (let k = 0; k <= 12; k++) {
        const u = k / 12;
        cup.push({ time: t(a + u * w), price: low + depth * (2 * u - 1) ** 2 });
      }
      const dip = span(b, c).lo;
      const zoneEnd = t(Math.min(last, c + handle * 3));
      out.push({
        id: "cup-and-handle",
        kind: "cup-and-handle",
        bias: "bullish",
        confidence: conf(bestScore * 3),
        detectedAt: t(c),
        fromTime: t(a),
        toTime: t(c),
        outline: [
          cup,
          [
            { time: t(b), price: rim },
            { time: t(b + handle / 2), price: dip },
            { time: t(c), price: (rim + dip) / 2 },
          ],
        ],
        zones: [
          { role: "entry", low: rim, high: rim + depth * 0.1, fromTime: t(b), toTime: zoneEnd },
          {
            role: "exit",
            low: rim + depth * 0.7,
            high: rim + depth,
            fromTime: t(b),
            toTime: zoneEnd,
          },
        ],
        why: [
          `Cup and handle: ${((depth / rim) * 100).toFixed(1)}% deep rounded base over ${w} candles, rims within ${((Math.abs(bars[a].high - bars[b].high) / rim) * 100).toFixed(1)}% of each other.`,
          `Cup and handle: ${(((rim - dip) / rim) * 100).toFixed(1)}% pullback over ${c - b} candles after the right rim forms the handle.`,
          `Cup and handle: zones project the cup's ${((depth / rim) * 100).toFixed(1)}% depth from the rim.`,
        ],
      });
    }
  }

  // ── Sentiment: the balance of the most recent candles ──────────────────
  {
    const w = Math.max(8, Math.round(n / 9));
    const a = last - w;
    let ups = 0;
    for (let i = a + 1; i <= last; i++) if (bars[i].close >= bars[i].open) ups++;
    const share = ups / w;
    const drift = (bars[last].close - bars[a].close) / bars[a].close;
    const bullish = drift >= 0;
    out.push({
      id: "sentiment",
      kind: bullish ? "bullish-sentiment" : "bearish-sentiment",
      bias: bullish ? "bullish" : "bearish",
      confidence: conf(Math.abs(share - 0.5) + Math.abs(drift) * 2),
      detectedAt: t(last),
      fromTime: t(a),
      toTime: t(last),
      outline: [],
      zones: [],
      why: [
        `${bullish ? "Bullish" : "Bearish"} sentiment: ${bullish ? ups : w - ups} of the last ${w} candles closed ${bullish ? "up" : "down"}, a ${(drift * 100).toFixed(1)}% move across the window.`,
        `${bullish ? "Bullish" : "Bearish"} sentiment: reads candle balance only. It does not forecast price.`,
      ],
    });
  }

  return out.sort((x, y) => y.confidence - x.confidence);
}
