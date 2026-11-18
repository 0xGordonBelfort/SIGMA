// MOCK DATA — a seeded, deterministic candle generator. The path is built from
// a rounded base, a rally, a pause, a selloff and a recovery so the mock
// detector has recognisable shapes to outline. Not real prices.
import type { Bar } from "../types";

export const TIMEFRAMES = ["1M", "5M", "15M", "1H", "4H", "1D", "1W"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const SECONDS: Record<Timeframe, number> = {
  "1M": 60,
  "5M": 300,
  "15M": 900,
  "1H": 3600,
  "4H": 14400,
  "1D": 86400,
  "1W": 604800,
};

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

// Control points: [position 0..1, level]. Levels are relative; the series is
// scaled so the last close lands on the market's price.
function path(r: () => number): [number, number][] {
  const j = () => (r() - 0.5) * 0.02;
  return [
    [0, 1.0 + j()],
    [0.08, 1.05 + j()],
    [0.2, 0.96 + j()], // cup floor
    [0.32, 1.05 + j()], // right rim
    [0.37, 1.025 + j()], // handle
    [0.5, 1.15 + j()], // pole
    [0.57, 1.13 + j()], // flag
    [0.66, 1.2 + j()],
    [0.76, 1.09 + j()], // selloff
    [0.83, 1.105 + j()], // bear flag
    [0.9, 1.06 + j()],
    [1, 1.11 + j()],
  ];
}

export function mockBars(symbol: string, timeframe: Timeframe, price: number, count = 180): Bar[] {
  const r = rng(`${symbol}:${timeframe}`);
  const pts = path(r);
  const level = (u: number) => {
    for (let k = 1; k < pts.length; k++) {
      if (u <= pts[k][0]) {
        const [u0, v0] = pts[k - 1];
        const [u1, v1] = pts[k];
        const f = (u - u0) / (u1 - u0);
        const s = f * f * (3 - 2 * f); // smoothstep keeps the base rounded
        return v0 + (v1 - v0) * s;
      }
    }
    return pts[pts.length - 1][1];
  };
  const step = SECONDS[timeframe];
  const end = Math.floor(Date.UTC(2026, 10, 18, 12) / 1000 / step) * step;
  const scale = price / level(1);
  const out: Bar[] = [];
  let prev = level(0) * scale;
  for (let i = 0; i < count; i++) {
    const target = level(i / (count - 1)) * scale;
    const close = i === count - 1 ? price : target * (1 + (r() - 0.5) * 0.008);
    const open = prev;
    const wick = Math.abs(close - open) * 0.6 + price * 0.0025 * r();
    out.push({
      time: end - (count - 1 - i) * step,
      open,
      close,
      high: Math.max(open, close) + wick * r(),
      low: Math.min(open, close) - wick * r(),
      volume: 0.25 + r() * 0.75 + Math.abs(close - open) / (price * 0.01),
    });
    prev = close;
  }
  return out;
}
