"use client";
// The liquidation-levels panel of the pre-trade card: the estimated long and
// short pools either side of price, the largest clusters, and who is paying
// to hold. Presentation only — it draws what it is handed. It must never show
// the estimate without the word "Estimated", never draw a number when the map
// is missing, never tell the two sides apart by colour alone, and never word
// anything as an instruction.
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
import { fmtPrice } from "../format";
import { COLOR, MICRO, WELL } from "../tokens";
import type { LiquidationCluster, LiquidationMap, PositioningSkew } from "./analysisTypes";
// The model's own formatter, not the app-wide compact one: the headline
// sentence is written with it, and two formatters printed the same pool two
// ways on one panel ("$1.63M" under a sentence saying "$1.6M").
import { describeLiquidation, formatLiquidationUsd as formatUsd } from "./liquidation";

/** Long liquidations sit BELOW price (rose), short liquidations ABOVE (green).
 *  The same two colours everywhere in this panel, always next to the words. */
const LONG_COLOR = COLOR.rose;
const SHORT_COLOR = COLOR.up;

const NO_FEED =
  "The test network this estimate is built on publishes no liquidation feed and no long/short ratio. This is a model built from open interest, where recent volume traded and the market's leverage tiers — not real positions.";

const LEAN_LABEL: Record<PositioningSkew["lean"], string> = {
  long: "Long side paying up",
  short: "Short side paying up",
  neutral: "Neutral",
};

const fmtRatio = (r: number) => `${r >= 10 ? r.toFixed(0) : r.toFixed(1)}×`;

/** The three largest clusters of one side, shown nearest-to-price last above
 *  price and first below it, so the list reads like a price ladder. Limited
 *  to the same band the pool totals and the bar cover: the list sits under
 *  "within N% of price", and a cluster from outside that band would be read
 *  as part of the figure above it when it is not counted there. */
function topClusters(map: LiquidationMap, side: "long" | "short"): LiquidationCluster[] {
  const reach = (map.markPx * map.windowPct) / 100;
  return map.clusters
    .filter((c) => c.side === side && Math.abs(c.price - map.markPx) <= reach)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 3)
    .sort((a, b) => b.price - a.price);
}

function ClusterRow({ c, markPx, max }: { c: LiquidationCluster; markPx: number; max: number }) {
  const dist = ((c.price - markPx) / markPx) * 100;
  const color = c.side === "long" ? LONG_COLOR : SHORT_COLOR;
  return (
    <li className="relative flex items-center justify-between gap-2 px-2 py-1 text-[11px] tabular-nums">
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0 rounded-sm opacity-15"
        style={{ width: `${max > 0 ? Math.max(2, (c.usd / max) * 100) : 0}%`, backgroundColor: color }}
      />
      <span className="relative text-[#c9d1c9]">{fmtPrice(c.price)}</span>
      <span className="relative flex items-center gap-2">
        <span className="text-[#8b938b]">
          {dist > 0 ? "+" : "−"}
          {Math.abs(dist).toFixed(1)}%
        </span>
        <span className="w-12 text-right font-semibold text-white">{formatUsd(c.usd)}</span>
      </span>
    </li>
  );
}

export function LiquidationPanel({
  map,
  positioning,
  state,
  className,
}: {
  map: LiquidationMap | null;
  positioning: PositioningSkew | null;
  state: "loading" | "ready" | "unavailable";
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  const header = (
    <div className="flex items-center justify-between gap-2">
      <span className={MICRO}>Liquidation levels</span>
      <span
        title="Modelled from open interest and leverage tiers. Not real positions."
        className="rounded border border-[#2c322c] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-[#8b938b]"
      >
        Estimated
      </span>
    </div>
  );

  const positioningBlock = positioning && (
    <div className="mt-3 border-t border-[#232723] pt-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>Positioning (funding / premium)</span>
        <span className="rounded bg-[#1e221e] px-1.5 py-px text-[10px] font-bold text-[#c9d1c9]">
          {LEAN_LABEL[positioning.lean]}
        </span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-[#c9d1c9]">{positioning.detail}</p>
      <p className="mt-0.5 text-[10px] leading-snug text-[#646c64]">
        Who is paying to hold — not a head count. Open longs and shorts are always equal in size.
      </p>
    </div>
  );

  if (state === "loading" && !map) {
    return (
      <div className={className}>
        {header}
        <p className="mt-2 text-[12px] text-[#8b938b]">Building the liquidation estimate…</p>
        <div className="mt-2 h-2 animate-pulse rounded-full bg-[#1e221e]" />
      </div>
    );
  }

  if (state === "unavailable" || !map) {
    return (
      <div className={className}>
        {header}
        <p className="mt-2 text-[12px] leading-snug text-[#c9d1c9]">
          Liquidation estimate not available for this market.
        </p>
        <p className="mt-1 text-[11px] leading-snug text-[#8b938b]">
          Open interest, recent candles or the leverage tiers could not be read, so nothing is drawn. {NO_FEED}
        </p>
        {positioningBlock}
      </div>
    );
  }

  const { headline, detail } = describeLiquidation(map);
  const total = map.longUsd + map.shortUsd;
  const longShare = total > 0 ? (map.longUsd / total) * 100 : 50;
  const above = topClusters(map, "short");
  const below = topClusters(map, "long");
  const max = Math.max(0, ...above.map((c) => c.usd), ...below.map((c) => c.usd));
  const ratioLine =
    map.ratio === null
      ? "Ratio not available: one pool is empty"
      : map.heavier === "balanced"
        ? `Pools within ${fmtRatio(map.ratio)} of each other`
        : `${map.heavier === "long" ? "Long pool below" : "Short pool above"} is ${fmtRatio(map.ratio)} the other`;

  return (
    <div className={cn("animate-sigma-overlay-in", className)}>
      {header}

      <p className="mt-2 text-[13px] font-semibold leading-snug text-white">{headline}</p>
      <p className="mt-1 text-[12px] leading-snug text-[#c9d1c9]">{detail}</p>

      {/* Two-sided bar: long pool (below price) left, short pool (above) right. */}
      <div className="mt-3">
        <div className="flex items-end justify-between gap-2 text-[11px] tabular-nums">
          <span className="min-w-0">
            <span className="block text-[10px] text-[#8b938b]">Est. long liquidations below</span>
            <span className="font-semibold" style={{ color: LONG_COLOR }}>
              {formatUsd(map.longUsd)}
            </span>
          </span>
          <span className="min-w-0 text-right">
            <span className="block text-[10px] text-[#8b938b]">Est. short liquidations above</span>
            <span className="font-semibold" style={{ color: SHORT_COLOR }}>
              {formatUsd(map.shortUsd)}
            </span>
          </span>
        </div>
        <div
          role="img"
          aria-label={`Estimated long liquidations below price ${formatUsd(map.longUsd)}, estimated short liquidations above price ${formatUsd(map.shortUsd)}`}
          className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full bg-[#1e221e]"
        >
          {total > 0 && (
            <>
              <span style={{ width: `${longShare}%`, backgroundColor: LONG_COLOR }} />
              <span style={{ width: `${100 - longShare}%`, backgroundColor: SHORT_COLOR }} />
            </>
          )}
        </div>
        <p className="mt-1.5 text-[10px] tabular-nums text-[#8b938b]">
          {ratioLine} · estimated, within {map.windowPct}% of price
        </p>
      </div>

      {/* Largest clusters, laid out as a price ladder around the mark. */}
      <div className={cn(WELL, "mt-3 overflow-hidden bg-[#0e100e]")}>
        <p className="px-2 pt-1.5 text-[10px] text-[#8b938b]">
          <span style={{ color: SHORT_COLOR }}>Short liquidations</span> · largest estimated clusters within{" "}
          {map.windowPct}% above
        </p>
        {above.length > 0 ? (
          <ul>
            {above.map((c) => (
              <ClusterRow key={`s${c.price}`} c={c} markPx={map.markPx} max={max} />
            ))}
          </ul>
        ) : (
          <p className="px-2 py-1 text-[11px] text-[#646c64]">None within {map.windowPct}% in the estimate.</p>
        )}
        <div className="flex items-center justify-between border-y border-[#232723] bg-[#151815] px-2 py-1 text-[11px] tabular-nums">
          {/* The mark the estimate was built on. It is refreshed once price
              drifts ~0.05%, so it can trail a live header price by that much. */}
          <span className="text-[#8b938b]" title="The mark price this estimate was built on.">
            Mark price at estimate
          </span>
          <span className="font-semibold text-white">{fmtPrice(map.markPx)}</span>
        </div>
        <p className="px-2 pt-1.5 text-[10px] text-[#8b938b]">
          <span style={{ color: LONG_COLOR }}>Long liquidations</span> · largest estimated clusters within{" "}
          {map.windowPct}% below
        </p>
        {below.length > 0 ? (
          <ul className="pb-1">
            {below.map((c) => (
              <ClusterRow key={`l${c.price}`} c={c} markPx={map.markPx} max={max} />
            ))}
          </ul>
        ) : (
          <p className="px-2 py-1 text-[11px] text-[#646c64]">None within {map.windowPct}% in the estimate.</p>
        )}
      </div>

      {positioningBlock}

      <div className="mt-3 border-t border-[#232723] pt-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[#8b938b] transition-colors duration-150 hover:text-white"
        >
          How this is estimated
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-150", open && "rotate-180")} />
        </button>
        {open && (
          <div className="animate-sigma-overlay-in mt-2 space-y-1.5 text-[11px] leading-snug text-[#8b938b]">
            <p className="text-[#c9d1c9]">{NO_FEED}</p>
            <ul className="list-disc space-y-1 pl-4">
              {map.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
