// Max AI — public surface of the module.
export { MAX_AI_CHART_VIEW, MAX_AI_EMBED } from "./flags";
export type { Bar, ChartAdapter, Detection, Market, MarketKind, MaxAiStatus, Zone } from "./types";
export { MaxAiProvider, useMaxAi } from "./core/MaxAiProvider";
export { MaxAiToggle, MaxAiMark, Disclaimer } from "./core/MaxAiToggle";
export { OverlayLayer } from "./core/OverlayLayer";
export { SignalsRail } from "./core/SignalsRail";
export { PreTradeCheck } from "./core/PreTradeCheck";
export { runPreTradeCheck } from "./core/riskCheck";
export { detect } from "./core/detect";
export { createLightweightAdapter } from "./adapters/lightweightCharts";
export { createLinearAdapter } from "./adapters/linear";
export { MaxAiChartView } from "./standalone/MaxAiChartView";
export { MaxAiWidget } from "./widget/MaxAiWidget";
