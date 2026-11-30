"use client";
// Pre-trade check card. A green PASS or red NO TRADE badge, the single biggest
// reason, and the seven checks. It grades the ticket the user wrote — it does
// not suggest a trade and it never blocks the confirm step.
import dynamic from "next/dynamic";
import { cn } from "../host";
import { MICRO } from "../tokens";
import { PassedWeightWheel } from "./PassedWeightWheel";
import { Disclaimer } from "./MaxAiToggle";
import type { Bar, Detection } from "../types";
import type { LiquidationMap } from "./analysisTypes";
import { AnalysisSections, type AnalysisInput } from "./AnalysisSections";
import type { CheckResult } from "./riskCheck";
import { verdictBasis, verdictLabel } from "./riskCheck";
import { BannerVariant, DialVariant, LedgerVariant, QuietVariant } from "./variants/PreTradeVariants";
import { CheckIcon, SoftWarnings } from "./variants/parts";
import { LiquidationHeatCard } from "./LiquidationHeatCard";
import { FULL_LAYOUTS } from "./variants/layouts";
import { useVariant } from "./variants/useVariant";

// The chart engine touches the DOM, so it loads on the client only.
const AnalysisChart = dynamic(() => import("./AnalysisChart"), { ssr: false });

/** What the card needs to draw its chart. The candles, the live tick and the
 *  estimates all come from the host's own feeds; the card holds no source. */
export interface PreTradeChartInput {
  bars: Bar[];
  /** Chart patterns to draw on the candles. */
  detections?: Detection[];
  /** The ESTIMATED liquidation map, drawn as clusters at the right edge. */
  liquidation?: LiquidationMap | null;
  /** Whether the estimate is loading, drawn, or not available. */
  liquidationState?: "loading" | "ready" | "unavailable";
  /** Latest mid-price tick. Omit on mock surfaces. */
  livePrice?: number | null;
  /** True while the live tick connection is down: the price may be old. */
  stale?: boolean;
  live?: boolean;
  symbol?: string;
}

/** The one layout whose liquidation estimate lives in a separate card. */
const HEAT_CARD_VARIANT = 8;

export function VerdictBadge({ verdict }: { verdict: CheckResult["verdict"] }) {
  const pass = verdict === "PASS";
  return (
    <span
      className={cn(
        "rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {verdictLabel(verdict)}
    </span>
  );
}

export function PreTradeCheck({
  result,
  compact = false,
  className,
  chart,
  analysis,
}: {
  result: CheckResult;
  compact?: boolean;
  className?: string;
  /** Omit to show the card without a chart. */
  chart?: PreTradeChartInput;
  /** The market-analysis sections under the checks. Omit to show none. */
  analysis?: AnalysisInput;
}) {
  // Design review: `?maxv=1..5` or the corner switcher picks the layout. The
  // result is the same in every variant; 1 is the original card below.
  const variant = useVariant();
  const chartNode = chart ? (
    <AnalysisChart
      bars={chart.bars}
      detections={chart.detections}
      liquidation={chart.liquidation}
      liquidationState={chart.liquidationState}
      stale={chart.stale}
      livePrice={chart.livePrice}
      live={chart.live}
      symbol={chart.symbol}
      result={result}
      compact={compact}
    />
  ) : null;

  // Variants 6–10 arrange the whole card themselves.
  const Layout = FULL_LAYOUTS[variant];
  if (Layout) {
    // Twin dials moves the liquidation estimate out of the main card into its
    // own heat-map card directly below. Other layouts keep it inside.
    const heat = variant === HEAT_CARD_VARIANT ? analysis?.heat : undefined;
    return (
      <div data-maxai-card>
        <div className={className}>
          <Layout result={result} compact={compact} chart={chartNode} analysis={analysis} />
          <p className="mt-2 text-[10px] font-semibold text-[#8b938b]">{verdictBasis(result)}</p>
        </div>
        {heat && (
          // The id is what the layout's liquidation cue card scrolls to.
          <div id="maxai-liq-heat" data-maxai-liq-heat className={className}>
            <LiquidationHeatCard
              heat={heat.heat}
              range={heat.range}
              onRange={heat.onRange}
              state={heat.state}
              exchange={heat.exchange}
              onExchange={heat.onExchange}
              source={heat.source}
              extras={heat.extras}
            />
          </div>
        )}
      </div>
    );
  }

  // Variants 1–5 restyle the checks inside one fixed stack.
  const Body =
    variant === 3
      ? LedgerVariant
      : variant === 4
        ? BannerVariant
        : variant === 5
          ? QuietVariant
          : variant === 1
            ? ClassicVariant
            : DialVariant;
  // The locked Dial (and the other stacked variants) also give the
  // liquidation estimate its own card below, where the page supplies one;
  // the in-card liquidation section is then dropped so it is not shown twice.
  const stackHeat = analysis?.heat;
  return (
    <div data-maxai-card>
      <div className={className}>
        {chartNode && <div className="mb-3 border-b border-[#232723] pb-3">{chartNode}</div>}
        <SoftWarnings result={result} className="mb-3" />
        <Body result={result} compact={compact} />
        {/* The Dial prints the basis under its own badge; the others get it here. */}
        {variant !== 2 && (
          <p className="mt-2 text-[10px] font-semibold text-[#8b938b]">{verdictBasis(result)}</p>
        )}
        {analysis && (
          <AnalysisSections analysis={analysis} hideLiquidation={stackHeat != null} className="mt-3" />
        )}
      </div>
      {stackHeat && (
        <div id="maxai-liq-heat" data-maxai-liq-heat className={className}>
          <LiquidationHeatCard
            heat={stackHeat.heat}
            range={stackHeat.range}
            onRange={stackHeat.onRange}
            state={stackHeat.state}
            exchange={stackHeat.exchange}
            onExchange={stackHeat.onExchange}
            source={stackHeat.source}
            extras={stackHeat.extras}
          />
        </div>
      )}
    </div>
  );
}

function ClassicVariant({ result, compact }: { result: CheckResult; compact: boolean }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>Pre-trade check</span>
        <VerdictBadge verdict={result.verdict} />
      </div>
      <p className={cn("mt-1.5 font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
        {result.reason}
      </p>
      <PassedWeightWheel result={result} size={compact ? 44 : 52} className="mt-2.5" />
      <ul className={cn("mt-3", compact ? "space-y-1" : "space-y-1.5")}>
        {result.items.map((i) => (
          <li key={i.key} className="flex items-start gap-2">
            <span className="mt-px">
              <CheckIcon pass={i.pass} soft={i.soft} size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-bold text-white">{i.label}</span>
              {!compact && <span className="block text-[11px] text-[#8b938b]">{i.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] font-semibold text-[#646c64]">
        A risk check on your own ticket, not a trade call.
      </p>
      <Disclaimer />
    </div>
  );
}
