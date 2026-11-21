// Sigma's visual language, as literal values. /max-ai sits outside the (app)
// route group, so TwoToneTheme is not mounted and `bg-ink-*` would render a
// step lighter — same reason TradeViewV2 and src/lib/ui/surface.ts write hex.
// Every value below is lifted from those two files; none is new.

/** TradeViewV2.tsx `CARD`. */
export const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
/** surface.ts `WELL`. */
export const WELL = "rounded-lg border border-[#232723]";
/** surface.ts `ROW` hover. */
export const ROW_HOVER = "transition-colors duration-150 hover:bg-[#1e221e]";
/** surface.ts `PILL_TRACK`. */
export const PILL_TRACK =
  "inline-flex items-center gap-1 rounded-xl border border-[#232723] bg-[#0e100e] p-1";
/** DashboardTabs active / idle. */
export const PILL_ON = "bg-[#1e221e] text-white";
export const PILL_OFF = "text-[#8b938b] hover:text-white";
/** The app's uppercase micro-label. */
export const MICRO =
  "text-[10px] font-extrabold uppercase tracking-wider text-[#8b938b]";
/** filters/primitives/styles.ts `INPUT`. */
export const INPUT =
  "h-9 w-full rounded-lg border border-[#232723] bg-[#161916] px-2.5 text-[13px] tabular-nums text-white placeholder:text-[#646c64] focus:border-green-400/50 focus:outline-none";

export const COLOR = {
  page: "#0e100e",
  card: "#151815",
  tile: "#1e221e",
  border: "#232723",
  muted: "#8b938b",
  faint: "#646c64",
  soft: "#c9d1c9",
  /** Tv2Chart UP / DOWN candles. */
  up: "#4ade80",
  down: "#dd6b76",
  /** TradeViewV2 sell / loss text. */
  rose: "#fb7185",
  /** A soft warning. The same amber as the chart's EMA 9 line. */
  warn: "#eab308",
} as const;

export const biasColor = (bias: "bullish" | "bearish") =>
  bias === "bullish" ? COLOR.up : COLOR.rose;
