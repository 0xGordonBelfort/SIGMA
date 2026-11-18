// Adapter for any chart that exposes no coordinate API (an SVG sparkline, a
// canvas the host draws itself, a third-party embed): give it the bars and the
// plot box and it maps linearly. This is the lowest common denominator —
// "price series in, overlay coordinates out".
import type { Bar, ChartAdapter } from "../types";

export interface LinearBox {
  width: number;
  height: number;
  padTop?: number;
  padBottom?: number;
  padLeft?: number;
  padRight?: number;
}

export function createLinearAdapter(bars: Bar[], box: LinearBox): ChartAdapter {
  const { width, height, padTop = 0, padBottom = 0, padLeft = 0, padRight = 0 } = box;
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.low);
    hi = Math.max(hi, b.high);
  }
  const index = new Map(bars.map((b, i) => [b.time, i]));
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  return {
    timeToX(time) {
      const i = index.get(time);
      if (i == null || bars.length < 2) return null;
      return padLeft + (i / (bars.length - 1)) * innerW;
    },
    priceToY(price) {
      if (!(hi > lo)) return null;
      return padTop + (1 - (price - lo) / (hi - lo)) * innerH;
    },
    plotWidth: () => width - padRight,
    subscribe: () => () => {},
  };
}
