// Adapter for lightweight-charts v4 — the engine behind Sigma's expanded
// trading view (Tv2Chart) and the launch modal (TradingViewCandles).
import type { IChartApi, ISeriesApi, SeriesType, UTCTimestamp } from "lightweight-charts";
import type { ChartAdapter } from "../types";

export function createLightweightAdapter(
  chart: IChartApi,
  getSeries: () => ISeriesApi<SeriesType> | null
): ChartAdapter {
  return {
    timeToX: (time) => chart.timeScale().timeToCoordinate(time as UTCTimestamp),
    priceToY: (price) => getSeries()?.priceToCoordinate(price) ?? null,
    // Not timeScale().width(): that reads 0 when the time axis is hidden, as it
    // is on Sigma's expanded trading view.
    plotWidth: () => {
      const total = chart.chartElement().clientWidth;
      return total > 0 ? total - chart.priceScale("right").width() : null;
    },
    subscribe(onChange) {
      const ts = chart.timeScale();
      ts.subscribeVisibleLogicalRangeChange(onChange);
      ts.subscribeSizeChange(onChange);
      // Dragging the price axis rescales y without a time-range event; the
      // crosshair move fires throughout that drag.
      chart.subscribeCrosshairMove(onChange);
      return () => {
        try {
          ts.unsubscribeVisibleLogicalRangeChange(onChange);
          ts.unsubscribeSizeChange(onChange);
          chart.unsubscribeCrosshairMove(onChange);
        } catch {
          /* chart already removed */
        }
      };
    },
  };
}
