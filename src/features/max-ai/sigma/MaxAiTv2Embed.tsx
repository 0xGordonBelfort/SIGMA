"use client";
// Sigma glue: the Max AI widget on the expanded trading view's chart
// (tradeViewV2/Tv2Chart). Mounted only when NEXT_PUBLIC_MAX_AI_EMBED is set.
// It renders Sigma's own chart component unchanged and lays the widget over
// it, reading coordinates through the optional `onChartHandle` prop.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { Series } from "@/components/launchpad/tradeViewV2/tv2ChartMath";
import type { ChartUi } from "@/components/launchpad/tradeViewV2/TradeViewV2";
import type { Tv2ChartHandle } from "@/components/launchpad/tradeViewV2/Tv2Chart";
import type { Bar, Detection } from "../types";
import { createLightweightAdapter } from "../adapters/lightweightCharts";
import { MaxAiWidget } from "../widget/MaxAiWidget";

const NO_DETECTIONS: Detection[] = [];

export function MaxAiTv2Embed({
  series,
  ui,
  Chart,
}: {
  series: Series;
  ui: ChartUi;
  Chart: ComponentType<{
    series: Series;
    ui: ChartUi;
    wheelScrollsPage?: boolean;
    onChartHandle?: (h: Tv2ChartHandle | null) => void;
  }>;
}) {
  const [handle, setHandle] = useState<Tv2ChartHandle | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);

  // Runs after Tv2Chart's own data effect (child effects first), so the
  // handle's times already describe this `series`.
  useEffect(() => {
    if (!handle) {
      setBars([]);
      return;
    }
    const times = handle.getTimes();
    setBars(
      series.candles.flatMap((c, i) =>
        times[i] == null
          ? []
          : [{ time: times[i], open: c.open, high: c.high, low: c.low, close: c.close, volume: c.vol }]
      )
    );
  }, [handle, series]);

  const adapter = useMemo(
    () => (handle ? createLightweightAdapter(handle.chart, handle.getPriceSeries) : null),
    [handle]
  );

  // Max AI on → Sigma's callout / thesis bubbles are hidden BY DEFAULT, so the
  // detections are not fighting them for the same candles (founder
  // 2026-11-18). Only the on/off transition acts: the chart's own "Bubbles"
  // control still turns them back on while Max AI is on, and turning Max AI
  // off puts the bubbles back the way the reader had them.
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const bubblesBefore = useRef<boolean | null>(null);
  const onEnabledChange = useCallback((enabled: boolean) => {
    const cur = uiRef.current;
    if (enabled) {
      if (bubblesBefore.current != null) return; // already quieted (effect re-run)
      bubblesBefore.current = cur.showBubbles;
      if (cur.showBubbles) cur.setShowBubbles(false);
    } else if (bubblesBefore.current != null) {
      cur.setShowBubbles(bubblesBefore.current);
      bubblesBefore.current = null;
    }
  }, []);

  return (
    <>
      <Chart series={series} ui={ui} wheelScrollsPage onChartHandle={setHandle} />
      <MaxAiWidget
        bars={bars}
        adapter={adapter}
        // Placeholder detections are for demo series only. A series built
        // from real trades (`isReal`) gets none until the real matcher lands.
        detections={series.isReal ? NO_DETECTIONS : undefined}
        onEnabledChange={onEnabledChange}
      />
    </>
  );
}
