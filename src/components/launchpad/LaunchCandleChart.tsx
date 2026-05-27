"use client";

// LaunchCandleChart — the launchpad modal's chart. Drop-in replacement
// for LaunchMiniChart's call API (mint · height · range/onRangeChange ·
// showTimeframeTabs), but renders the real TradingView candlestick chart
// (candles + volume bars + crosshair + zoom) instead of the SVG
// sparkline, matching the Pump.fun look. Surrounding layout (MC, 24h %,
// buttons, the timeframe dropdown/tabs) is untouched.
//
// Candles are synthetic + deterministic per mint (anchored to the
// token's market cap so the axis reads like Pump.fun's MCap view).

import { useState } from "react";
import { TradingViewCandles } from "@/components/charts/TradingViewCandles";
import { ChartTimeframeTabs } from "./LaunchMiniChart";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";

export function LaunchCandleChart({
  mint,
  height = 280,
  initialRange = "24h",
  showTimeframeTabs = false,
  range: controlledRange,
  onRangeChange,
  vivid = false,
  minimal = false,
}: {
  mint: string;
  height?: number;
  initialRange?: ChartRange;
  /** Render the sigma-green pill timeframe tabs under the chart. When
   *  false the caller drives the range via a controlled `range`. */
  showTimeframeTabs?: boolean;
  range?: ChartRange;
  onRangeChange?: (range: ChartRange) => void;
  /** Brighter candles + bolder volume — used by the on-video DEX
   *  Overlay chart so the lines pop against the footage. */
  vivid?: boolean;
  /** Strip the axes (bottom time labels + price labels) + grid — just
   *  candles + volume. Used by the on-video Overlay chart. */
  minimal?: boolean;
}) {
  // Range is controlled when the parent passes `range` + `onRangeChange`
  // (e.g. the DEX detail's dropdown); otherwise owned internally.
  const [internalRange, setInternalRange] = useState<ChartRange>(initialRange);
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;

  // Look up the token to anchor candles to its market cap + direction.
  const launch = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === mint);
  const up = (launch?.change24h ?? 0) >= 0;

  return (
    <div className="space-y-2">
      <div className="relative w-full" style={{ height }}>
        <TradingViewCandles
          seed={mint}
          up={up}
          priceUsd={launch?.marketCapUsd}
          timeframe={range}
          showVolume
          interactive
          compactPrice
          vivid={vivid}
          minimal={minimal}
        />
      </div>
      {showTimeframeTabs && (
        <ChartTimeframeTabs value={range} onChange={setRange} />
      )}
    </div>
  );
}
