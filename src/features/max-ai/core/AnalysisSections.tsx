"use client";
// The market-analysis half of the pre-trade card: the weighted market read,
// the estimated liquidation levels and the scheduled catalysts, each in a
// section that opens and closes, with the prediction-market strip always
// visible above the catalysts. Everything here DESCRIBES the market. None
// of it changes PASS / NO TRADE and none of it is a trade call.
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
import { MICRO } from "../tokens";
import type {
  LiqExchange,
  LiqExtras,
  LiqRange,
  LiqSource,
  LiquidationHeat,
  LiquidationMap,
  MacroFeed,
  PositioningSkew,
  VolumeRead,
} from "./analysisTypes";
import { LiquidationPanel } from "./LiquidationPanel";
import { MarketReadPanel } from "./MarketReadPanel";
import type { MarketRead } from "./marketRead";
import { MacroPanel } from "../macro/MacroPanel";
import { PredictionStrip } from "../macro/PredictionStrip";
import type { MacroState } from "../macro/useMacro";

export interface AnalysisInput {
  read: MarketRead;
  liquidation: {
    map: LiquidationMap | null;
    positioning: PositioningSkew | null;
    state: "loading" | "ready" | "unavailable";
  };
  /** Omit on a surface with no macro feed. */
  macro?: { feed: MacroFeed | null; state: MacroState };
  /** The liquidation estimate over time, with its range toggle. Omit on a
   *  surface that has none; the heat-map card is then not drawn. */
  heat?: {
    heat: LiquidationHeat | null;
    range: LiqRange;
    onRange: (r: LiqRange) => void;
    state: "loading" | "ready" | "unavailable";
    /** The venue selector, what is actually shown, and the outside figures.
     *  All optional: a surface without them shows Sigma's estimate only. */
    exchange?: LiqExchange;
    onExchange?: (e: LiqExchange) => void;
    source?: LiqSource;
    extras?: LiqExtras | null;
    /** Always Sigma's own testnet estimate, whatever \`heat\` is showing.
     *  Readers that print a dollar figure (the cue card) use this, because
     *  an outside source's map is intensity on real-market prices. */
    estimate?: {
      heat: LiquidationHeat | null;
      state: "loading" | "ready" | "unavailable";
      /** The model's standing levels one by one, for a chart's side bands
       *  (perps/useLiquidationHeat.ts). Absent from a caller that has none. */
      levels?: readonly { price: number; usd: number; side?: "long" | "short" }[] | null;
    };
  };
  /** This market's volume against its own average. Omit when not available. */
  volume?: { read: VolumeRead | null; state: "loading" | "ready" | "unavailable" };
}

type SectionKey = "read" | "liquidation" | "macro";
// v2: the sections now start closed (compact sidebar), so earlier remembered
// "open" states must not override the new default.
const OPEN_KEY = "maxai:analysis-open:v2";
const DEFAULT_OPEN: Record<SectionKey, boolean> = { read: false, liquidation: false, macro: false };

function Section({
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-[#232723]">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2 py-2 text-left"
      >
        <span className={cn(MICRO, "shrink-0")}>{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[11px] font-semibold text-[#c9d1c9]">
          {open ? "" : summary}
        </span>
        <ChevronDown
          size={13}
          className={cn("shrink-0 text-[#8b938b] transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open && <div className="animate-sigma-overlay-in pb-3">{children}</div>}
    </section>
  );
}

export function AnalysisSections({
  analysis,
  hideLiquidation = false,
  className,
}: {
  analysis: AnalysisInput;
  /** True when the liquidation estimate has its own card on the page. */
  hideLiquidation?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(DEFAULT_OPEN);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(OPEN_KEY);
      if (raw) setOpen((o) => ({ ...o, ...(JSON.parse(raw) as Partial<Record<SectionKey, boolean>>) }));
    } catch {
      // Storage blocked or unreadable: the defaults stand.
    }
  }, []);
  const toggle = (k: SectionKey) =>
    setOpen((o) => {
      const next = { ...o, [k]: !o[k] };
      try {
        window.localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        // The choice still applies for this visit.
      }
      return next;
    });

  const { read, liquidation, macro } = analysis;
  const liq = liquidation.map;
  const nextMajor = macro?.feed?.events.find((e) => e.impact === "major" && e.at > Date.now());
  return (
    <div className={className}>
      <Section title="Market read" summary={read.headline} open={open.read} onToggle={() => toggle("read")}>
        {/* The panel carries its own label; the section header replaces it. */}
        <MarketReadPanel read={read} hideLabel />
      </Section>
      {!hideLiquidation && (
      <Section
        title="Liquidation levels"
        summary={
          liq == null
            ? liquidation.state === "loading"
              ? "Loading…"
              : "No data"
            : liq.heavier === "balanced"
              ? "Balanced"
              : `Heavier ${liq.heavier === "long" ? "below" : "above"} price`
        }
        open={open.liquidation}
        onToggle={() => toggle("liquidation")}
      >
        <LiquidationPanel map={liquidation.map} positioning={liquidation.positioning} state={liquidation.state} />
      </Section>
      )}
      {macro && (
        // Not a collapsing section: the strip is the part of the catalysts
        // area that is read at a glance. The scheduled events keep their own
        // dropdown directly under it.
        <div className="border-t border-[#232723] py-2.5">
          <PredictionStrip predictions={macro.feed?.predictions} state={macro.state} />
        </div>
      )}
      {macro && (
        <Section
          title="Scheduled catalysts"
          summary={
            macro.state === "loading"
              ? "Loading…"
              : macro.state === "error" && !macro.feed
                ? "Feed not connected"
                : nextMajor
                  ? `Next: ${nextMajor.title}`
                  : "No Fed decision listed"
          }
          open={open.macro}
          onToggle={() => toggle("macro")}
        >
          <MacroPanel feed={macro.feed} state={macro.state} />
        </Section>
      )}
    </div>
  );
}
