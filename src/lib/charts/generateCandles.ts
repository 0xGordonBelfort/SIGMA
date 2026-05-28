// Deterministic synthetic OHLC walk seeded by string. Pure — no
// `lightweight-charts` import — so callers like the live-room TA
// drawing layer can use it without pulling the charting library into
// their bundle. The chart engine (`TradingViewCandles`) imports it
// the same way every other consumer does.
//
// NOTE: the rand() call sequence here is load-bearing — the live
// room's TA drawing layer regenerates the same candles to align its
// overlay, so do not add/remove rand() calls without updating that
// layer.

export interface OhlcCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export function generateCandles(
  seed: string,
  n: number,
  up: boolean
): OhlcCandle[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0xffffffff;
  };

  const candles: OhlcCandle[] = [];
  let price = 100;
  let momentum = 0;
  const trendBias = up ? 0.012 : -0.012;
  const baseVol = 1.3;

  for (let i = 0; i < n; i++) {
    const open = price;
    momentum = clamp(momentum * 0.7 + (rand() - 0.5) * 0.55 + trendBias, -1, 1);
    const isSpike = rand() < 0.08;
    const volMult = isSpike ? 3.2 : 0.55 + rand() * 1.1;
    const volatility = baseVol * volMult;
    const directional = momentum * volatility * 1.6;
    const noise = (rand() - 0.5) * volatility * 1.1;
    const close = Math.max(0.5, open + directional + noise);
    const bodyRange = Math.abs(close - open);
    const wickReach = bodyRange * 0.35 + volatility * (0.4 + rand() * 0.6);
    const wickHi = Math.max(open, close) + rand() * wickReach;
    const wickLo = Math.max(0.5, Math.min(open, close) - rand() * wickReach);
    candles.push({ open, high: wickHi, low: wickLo, close });
    price = close;
  }
  return candles;
}

function clamp(n: number, min: number, max: number) {
  return n < min ? min : n > max ? max : n;
}
