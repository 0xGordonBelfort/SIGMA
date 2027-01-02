"use client";

// The chart of a sample floor, in the token page's four windows and in the candle size
// picked for each. It ends on the floor as it stands.

import { useMemo, useState } from "react";
import { sampleCandles, unitOf, withEnd, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import { CANDLE_MS, candleCount, candleStart, chartSpan, drawnSize, moveName, type CandleSize, type ChartWindow } from "@/lib/marketTokens/candleSizes";
import { FLOOR_AGE_MS, type Floor } from "./floorSamples";

/** How far the floor came in each window. */
const CAME: Record<RangeKey, number> = { live: 0.008, "1h": 0.022, "4h": 0.05, all: 0.38 };
const LEGS = 60;

function shapeOf(floor: Floor, range: RangeKey): ChartPoint[] {
  const u = (k: string) => unitOf(`${floor.key}:${range}:${k}`);
  const came = CAME[range] * (0.45 + 1.1 * u("came"));
  const from = floor.usd * (1 - came * (floor.move < 0 ? -0.6 : 1));
  const out: ChartPoint[] = [];
  let o = from;
  for (let i = 1; i <= LEGS; i += 1) {
    const at = i / LEGS;
    const sway = (u(`${i}`) - 0.5) * came * 0.24 * Math.min(1, (1 - at) * 5);
    const c = i === LEGS ? floor.usd : (from + (floor.usd - from) * at) * (1 + sway);
    out.push({ t: 0, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 + 9 * u(`v${i}`) });
    o = c;
  }
  return out;
}

export interface FloorChart {
  range: RangeKey;
  setRange: (range: RangeKey) => void;
  candle: CandleSize;
  points: ChartPoint[];
  /** What the move is counted over: "past hour". */
  named: string;
  spanMs: number;
}

export function useFloorChart(floor: Floor, priceNow: number, sizes: Partial<Record<ChartWindow, CandleSize>>, first: RangeKey = "1h"): FloorChart {
  const [range, setRange] = useState<RangeKey>(first);
  const [opened] = useState(() => Date.now());
  const candle = drawnSize(range, sizes[range], FLOOR_AGE_MS, false);
  const made = useMemo(() => {
    const holds = candleCount(range, candle, FLOOR_AGE_MS) ?? 60;
    const count = range === "all" ? Math.min(holds, Math.ceil(FLOOR_AGE_MS / CANDLE_MS[candle])) : holds;
    return sampleCandles(shapeOf(floor, range), count, CANDLE_MS[candle], candleStart(opened, candle), `${floor.key}:${range}`);
  }, [floor, range, candle, opened]);
  const points = useMemo(() => withEnd(made, priceNow), [made, priceNow]);
  return {
    range,
    setRange,
    candle,
    points,
    named: moveName(range, candle, points.length, FLOOR_AGE_MS),
    spanMs: chartSpan(range, candle, points.length, FLOOR_AGE_MS),
  };
}
