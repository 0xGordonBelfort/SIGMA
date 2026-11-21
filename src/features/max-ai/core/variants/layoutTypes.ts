// The contract for a FULL-CARD layout (variants 6–10). Variants 1–5 only
// restyle the seven checks inside a fixed stack; a full-card layout arranges
// everything — the chart, the verdict, the checks, the market read, the
// liquidation estimate and the scheduled catalysts.
//
// A layout is presentation only. It receives finished results and never
// computes, fetches or re-derives anything.
import type { ReactNode } from "react";
import type { AnalysisInput } from "../AnalysisSections";
import type { CheckResult } from "../riskCheck";

export interface CardLayoutProps {
  /** The graded ticket: verdict, reason, the seven items, warnings, ratio. */
  result: CheckResult;
  /** True in narrow hosts (the extension side panel): tighter type and gaps. */
  compact: boolean;
  /** The live analysis chart, already built by the host, or null when the
   *  surface has none. Render it as-is, exactly once; do not wrap it in
   *  anything that clips or scales it. */
  chart: ReactNode | null;
  /** The market side: weighted read, liquidation estimate, macro feed.
   *  Undefined on a surface with no market data — every layout must still
   *  render the ticket half sensibly without it. */
  analysis?: AnalysisInput;
}
