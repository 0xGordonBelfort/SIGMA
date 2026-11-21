"use client";
// A deliberately foreign chart: a plain SVG line with no chart library and no
// coordinate API. The widget attaches through the linear adapter — proof that
// the embed is chart-agnostic.
import { useMemo } from "react";
import type { Bar } from "../types";
import { createLinearAdapter } from "../adapters/linear";
import { MaxAiWidget, type MaxAiWidgetProps } from "../widget/MaxAiWidget";

const W = 560;
const H = 260;
const BOX = { width: W, height: H, padTop: 44, padBottom: 16, padRight: 0 };

export function LineChartDemo({
  bars,
  ...widget
}: { bars: Bar[] } & Partial<MaxAiWidgetProps>) {
  const adapter = useMemo(() => createLinearAdapter(bars, BOX), [bars]);
  const points = bars
    .map((b) => `${adapter.timeToX(b.time)!.toFixed(1)},${adapter.priceToY(b.close)!.toFixed(1)}`)
    .join(" ");
  return (
    <div className="relative" style={{ width: W, height: H }}>
      <svg width={W} height={H} className="absolute inset-0">
        <polyline points={points} fill="none" stroke="#c9d1c9" strokeWidth={1.5} />
      </svg>
      <MaxAiWidget bars={bars} adapter={adapter} inset={{ x: 8, y: 8 }} {...widget} />
    </div>
  );
}
