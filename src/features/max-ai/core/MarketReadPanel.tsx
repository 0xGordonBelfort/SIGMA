"use client";
// The market read, drawn: one headline, a two-way bar, and the seven signals
// with their weights. Purely descriptive — it sits beside the seven checks
// and never changes PASS / NO TRADE.
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { cn } from "../host";
import { COLOR, MICRO } from "../tokens";
import { READ_DEFINITION, type Lean, type MarketRead } from "./marketRead";

const leanColor = (l: Lean | null) =>
  l === "up" ? COLOR.up : l === "down" ? COLOR.rose : l === "neutral" ? COLOR.muted : COLOR.faint;

function LeanIcon({ lean }: { lean: Lean | null }) {
  const Icon = lean === "up" ? ArrowUp : lean === "down" ? ArrowDown : Minus;
  return (
    <span
      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#1e221e]"
      style={{ color: leanColor(lean) }}
    >
      <Icon size={10} strokeWidth={3} />
    </span>
  );
}

const leanWord = (l: Lean | null) =>
  l === "up" ? "Leans up" : l === "down" ? "Leans down" : l === "neutral" ? "Neutral" : "No data";

export function MarketReadPanel({
  read,
  hideLabel = false,
  lead,
  className,
}: {
  read: MarketRead;
  /** One line drawn directly above the headline (the perps tab's trend
   *  line, which used to sit under the chart). Omitted: nothing is drawn and
   *  the panel is as it was. */
  lead?: ReactNode;
  /** True when a parent already shows the "Market read" label. */
  hideLabel?: boolean;
  className?: string;
}) {
  // The marker sits at 50% for a mixed read and moves toward an end with the score.
  const pos = 50 + read.score / 2;
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>{hideLabel ? `${read.coverage}% of signals have data` : "Market read"}</span>
        <span className="shrink-0 rounded border border-[#232723] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
          Not a forecast
        </span>
      </div>
      {lead != null && <div className="mt-1.5">{lead}</div>}
      <p className={cn(lead != null ? "mt-0.5" : "mt-1.5", "text-[13px] font-extrabold")} style={{ color: leanColor(read.lean) }}>
        {read.headline}
      </p>
      <div className="relative mt-2 h-1.5 rounded-full bg-[#232723]" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-[#646c64]" />
        <span
          className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[left] duration-300 ease-out"
          style={{ left: `${pos}%`, background: leanColor(read.lean) }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] font-bold uppercase tracking-wide text-[#646c64]">
        <span>Down</span>
        <span>Mixed</span>
        <span>Up</span>
      </div>
      <ul className="mt-2 space-y-1.5">
        {read.factors.map((f) => (
          <li key={f.key} className="flex items-start gap-2">
            <span className="mt-px">
              <LeanIcon lean={f.lean} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[11.5px] font-bold text-white">
                  {f.label}
                  {f.estimated && <span className="ml-1 text-[10px] font-bold uppercase text-[#8b938b]">est.</span>}
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-[#8b938b]">
                  {leanWord(f.lean)} · {f.weight}%
                </span>
              </span>
              <span className={cn("block break-words text-[11px]", f.lean == null ? "text-[#646c64]" : "text-[#8b938b]")}>
                {f.detail}
              </span>
              {/* On its own line: beside the label it would be the first
                  thing a 280px column truncates. */}
              {f.source && <span className="block text-[10px] font-semibold text-[#8b938b]">{f.source}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] text-[#646c64]">{READ_DEFINITION}</p>
    </div>
  );
}
