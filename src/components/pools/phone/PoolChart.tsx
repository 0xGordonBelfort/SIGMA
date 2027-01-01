"use client";

// The price of what a pool holds, over the window picked: the token page's own chart
// with nothing on it but the line.

import { useState } from "react";
import type { Drawing } from "@/components/token/phone/chartDrawings";
import s from "@/components/token/phone/phoneToken.module.css";
import { RANGES, usdPrice, usdTiny, type ChartPoint, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import { stepText } from "@/components/token/phone/targetPick";
import { TokenChart } from "@/components/token/phone/TokenChart";
import { usePhoneTokenChart } from "@/components/token/phone/usePhoneTokenChart";
import { chartSpan } from "@/lib/marketTokens/candleSizes";
import { cn } from "@/lib/utils";

const SHOW = { buys: false, sells: false, volume: false, indicators: false, drawings: false, avgEntry: false };
const NONE: readonly Drawing[] = [];
const nothing = () => {};
/** A launch's price has more zeros than the chart's edge has room for. */
const TINY = 0.001;
const scaleText = (v: number, step: number) => (v < TINY ? usdTiny(v, 5) : stepText(v, step));
const tagText = (v: number) => (v < TINY ? usdTiny(v) : usdPrice(v));

export interface PoolChartProps {
  /** The token's address, and its network where it is no launch of ours. */
  mint: string;
  chain: string | null;
  priceUsd: number | null;
  /** When the token was made. */
  bornAt: number | null;
  /** A sample's own hour, for where the Demo switch is off (the preview page). */
  made?: ChartPoint[] | null;
}

export function PoolChart({ mint, chain, priceUsd, bornAt, made = null }: PoolChartProps) {
  const [range, setRange] = useState<RangeKey>("1h");
  // The figure its candles are hung from is the one the page opened with.
  const [first, setFirst] = useState(priceUsd);
  if (first === null && priceUsd !== null) setFirst(priceUsd);
  const chart = usePhoneTokenChart(mint, range, first, chain, first, { picked: null, bornAt });
  const spec = RANGES.find((one) => one.key === range) ?? RANGES[1];
  const drawn = chart.points ?? [];
  const standIn = !chart.loading && drawn.length === 0 ? made : null;
  const ageMs = bornAt === null ? null : Math.max(0, Date.now() - bornAt);
  return (
    <>
      <div className={s.chart}>
        <TokenChart
          points={standIn ? standIn : chart.loading && !chart.points ? null : chart.points}
          candles={false}
          spanMs={standIn ? 60 * 60_000 : chart.range && chart.candle ? chartSpan(chart.range, chart.candle, drawn.length, ageMs) : spec.ms}
          live={range === "live" && chart.range === "live"}
          emptyText="No price history yet"
          height={212}
          show={SHOW}
          indicators={[]}
          trades={[]}
          avgEntry={null}
          drawings={NONE}
          tool={null}
          onDrawn={nothing}
          editable={false}
          selected={null}
          onSelect={nothing}
          axisText={scaleText}
          tagText={tagText}
        />
      </div>
      <div className={s.ranges} style={{ justifyContent: "center", paddingRight: 0, marginTop: 12 }}>
        {RANGES.map((r) => (
          <button key={r.key} type="button" className={cn(s.range, r.key === range && s.rangeOn)} aria-pressed={r.key === range} onClick={() => setRange(r.key)}>
            {r.label}
            {r.key === "live" ? <span className={s.liveDot} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </>
  );
}
