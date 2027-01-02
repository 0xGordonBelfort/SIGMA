// Max AI copy deck. Sigma's voice: sentence case, "…" while loading,
// "Couldn't …" for failures, periods on sentences and none on short labels.
// Signals are DETECTIONS. Nothing here is imperative ("Buy now") and nothing
// reads as advice.
import type { DetectionKind, MarketKind } from "./types";

export const COPY = {
  brand: "MAXX",
  brandAccent: "AI",
  disclaimer: "Detection, not advice.",
  disclaimerLong:
    "Maxx AI flags chart patterns. Detections are not financial advice and can be wrong.",
  toggleOn: "On",
  toggleOff: "Off",
  toggleAria: "Maxx AI detections",
  signals: "Signals",
  signalsLoading: "Reading the chart…",
  signalsEmpty: "No signals on this chart yet.",
  signalsEmptyHint: "Maxx AI keeps watching. Try another timeframe or market.",
  signalsError: "Couldn't load signals. Try again.",
  chartLoading: "Loading chart…",
  chartEmpty: "No price history for this market yet.",
  chartError: "Couldn't load the chart. Try again.",
  off: "Maxx AI is off.",
  offHint: "Turn it on to see detections on this chart.",
  retry: "Try again",
  why: "Why this was detected",
  entryZone: "Possible entry zone",
  exitZone: "Possible exit zone",
  prefill: "Prefill ticket",
  pulse: "Market pulse",
  botTitle: "Your bot",
  botNone: "No bot connected.",
  botNoneHint: "Connect your own trading bot to place orders from this chart.",
  botConnect: "Connect bot",
  botDisconnect: "Disconnect",
  review: "Review order",
  confirm: "Confirm order",
  back: "Back",
  confirmNote: "Orders are sent only after you confirm. Nothing runs on its own.",
  orders: "Order status",
  ordersEmpty: "No orders yet.",
  mock: "Mock data",
  openFull: "Open full chart",
} as const;

export const KIND_LABEL: Record<DetectionKind, string> = {
  "cup-and-handle": "Cup and handle",
  "head-and-shoulders": "Head and shoulders",
  "double-top": "Double top",
  "double-bottom": "Double bottom",
  "bull-flag": "Bull flag",
  "bear-flag": "Bear flag",
  "bullish-sentiment": "Bullish sentiment",
  "bearish-sentiment": "Bearish sentiment",
};

export const MARKET_LABEL: Record<MarketKind, string> = {
  perps: "Perps",
  memes: "Memes",
  stocks: "Stocks",
  nfts: "NFTs",
};
