"use client";

// overlayItems — shared "float this over the video" state for the live
// Trading View, parallel to pinnedItems. Both the pinned carousel's
// "Overlay" action AND the DEX detail view's "Overlay" button add items
// here; PinnedTokenDrawer reads `items` and renders a floating chip per
// item over the video. The modal owns the state via OverlayItemsProvider
// and exposes it through useOverlayItems().

import { createContext, useContext, type ReactNode } from "react";
import type { PinnedItem } from "./pinnedItems";
import type {
  ChartType,
  ChartIndicators,
} from "@/components/charts/TradingViewCandles";

export interface OverlayItemsApi {
  /** Small floating chips overlaid on the video. */
  items: PinnedItem[];
  overlay: (item: PinnedItem) => void;
  removeOverlay: (id: string) => void;
  /** A single full-size chart overlaid on the video (the DEX detail's
   *  "Overlay Chart" action). null when none. */
  chartOverlay: PinnedItem | null;
  setChartOverlay: (item: PinnedItem | null) => void;
  /** Active chart type for the live Trading View. The overlay chart
   *  mirrors it so flipping Candles ↔ Line in the in-modal selector
   *  switches both views in sync. */
  chartOverlayType: ChartType;
  /** Active indicator toggles for the live Trading View. Mirrors
   *  the in-modal Chart Tools dropdown so toggled RSI / MACD /
   *  Bollinger / MA lines also draw on the video-overlay chart. */
  chartOverlayIndicators: ChartIndicators;
}

// No-op default so consumers outside a provider safely no-op.
const NOOP: OverlayItemsApi = {
  items: [],
  overlay: () => {},
  removeOverlay: () => {},
  chartOverlay: null,
  setChartOverlay: () => {},
  chartOverlayType: "candles",
  chartOverlayIndicators: {
    volume: true,
    rsi: false,
    ema9: false,
    ema21: false,
    ema50: false,
    ema200: false,
  },
};

const Ctx = createContext<OverlayItemsApi>(NOOP);

export function OverlayItemsProvider({
  value,
  children,
}: {
  value: OverlayItemsApi;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOverlayItems(): OverlayItemsApi {
  return useContext(Ctx);
}
