// Adapter for lightweight-charts v4 — the engine behind Sigma's expanded
// trading view (Tv2Chart) and the launch modal (TradingViewCandles).
import type { IChartApi, ISeriesApi, SeriesType, UTCTimestamp } from "lightweight-charts";
import type { ChartAdapter } from "../types";
import { timeSpanFromBars } from "./timeSpan";

export function createLightweightAdapter(
  chart: IChartApi,
  getSeries: () => ISeriesApi<SeriesType> | null
): ChartAdapter {
  return {
    timeToX: (time) => chart.timeScale().timeToCoordinate(time as UTCTimestamp),
    priceToY: (price) => getSeries()?.priceToCoordinate(price) ?? null,
    yToPrice: (y) => getSeries()?.coordinateToPrice(y) ?? null,
    // Not timeScale().width(): that reads 0 when the time axis is hidden, as it
    // is on Sigma's expanded trading view.
    plotWidth: () => {
      const total = chart.chartElement().clientWidth;
      return total > 0 ? total - chart.priceScale("right").width() : null;
    },
    // The pane without its time axis (whose height reads 0 while it is
    // hidden, so the plot is then the whole pane).
    plotHeight: () => {
      const total = chart.chartElement().clientHeight;
      return total > 0 ? Math.max(0, total - chart.timeScale().height()) : null;
    },
    // Instants that are not bar times, placed between the bars' own
    // coordinates (timeSpanFromBars). The series' points are read once per
    // call; the caller builds one span per drawing pass.
    timeSpan: () => {
      const series = getSeries();
      if (!series) return null;
      const times: number[] = [];
      for (const p of series.data()) {
        const t = p.time;
        if (typeof t !== "number") return null;
        times.push(t);
      }
      const ts = chart.timeScale();
      // Up to now: a quiet market's last bar can be well in the past, and the
      // newest columns of a map that runs to now belong on the whitespace
      // after it, where the chart would put those times.
      return timeSpanFromBars(
        times,
        (t) => ts.timeToCoordinate(t as UTCTimestamp),
        Math.floor(Date.now() / 1000)
      );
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
