"use client";

// ParimutuelOddsStrip — the live pool / odds readout shown on PARIMUTUEL
// prediction cards (and reusable in the right rail). Renders:
//   • open:     a YES|NO split bar + the current winning multiple per side
//               + the total pot.
//   • resolved: a "Resolved YES · 1.84×" pill (the realized winner multiple).
//   • voided:   a "Voided · refunded" pill.
//
// Presentational only — odds come from src/lib/parimutuel.ts. No funds move.

import { cn } from "@/lib/utils";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  computeOdds,
  formatAmountUsd,
  formatMultiple,
  type PredictionCurrency,
} from "@/lib/parimutuel";

export interface ParimutuelOddsStripProps {
  currency: PredictionCurrency;
  poolYesRaw?: string | number | null;
  poolNoRaw?: string | number | null;
  totalFeeBps?: number;
  winningSide?: "YES" | "NO" | null;
  voided?: boolean;
  compact?: boolean;
  className?: string;
}

export function ParimutuelOddsStrip({
  currency,
  poolYesRaw,
  poolNoRaw,
  totalFeeBps,
  winningSide,
  voided,
  compact = false,
  className,
}: ParimutuelOddsStripProps) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: oddsSolUsd } = useSolUsd();
  const odds = computeOdds(poolYesRaw, poolNoRaw, totalFeeBps ?? undefined);

  // ── Resolved / voided states ──
  if (voided) {
    return (
      <div
        className={cn(
          "rounded-xl border border-ink-600/60 bg-ink-800/60 px-3 py-2 flex items-center justify-between",
          className
        )}
      >
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-ink-300">
          Voided
        </span>
        <span className="text-[11px] font-semibold text-ink-400">
          Stakes refunded
        </span>
      </div>
    );
  }
  if (winningSide) {
    const win = winningSide === "YES";
    const mult = win ? odds.yesMultiple : odds.noMultiple;
    return (
      <div
        className={cn(
          "rounded-xl border px-3 py-2 flex items-center justify-between",
          win
            ? "border-emerald-400/40 bg-emerald-500/10"
            : "border-rose-400/40 bg-rose-500/10",
          className
        )}
      >
        <span
          className={cn(
            "text-[11px] font-extrabold uppercase tracking-wider",
            win ? "text-emerald-300" : "text-rose-300"
          )}
        >
          Resolved {winningSide}
        </span>
        <span className="text-[12px] font-extrabold tabular-nums text-white">
          {formatMultiple(mult)}
        </span>
      </div>
    );
  }

  // ── Open state ──
  const yesW = Math.round(odds.yesProb * 100);
  return (
    <div className={cn("space-y-1.5", className)}>
      {/* Multiples + pot */}
      <div className="flex items-center justify-between text-[11px] tabular-nums">
        <span className="font-extrabold text-emerald-300">
          YES <span className="text-white">{formatMultiple(odds.yesMultiple)}</span>
        </span>
        {!compact && (
          <span className="text-ink-400">
            {odds.empty ? "No bets yet" : `${formatAmountUsd(odds.potRaw, currency, oddsSolUsd)} pot`}
          </span>
        )}
        <span className="font-extrabold text-rose-300">
          <span className="text-white">{formatMultiple(odds.noMultiple)}</span> NO
        </span>
      </div>
      {/* Split bar */}
      <div className="h-1.5 w-full rounded-full overflow-hidden bg-ink-800 flex">
        <div
          className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400"
          style={{ width: `${odds.empty ? 50 : yesW}%` }}
        />
        <div className="h-full flex-1 bg-gradient-to-r from-rose-400 to-rose-500" />
      </div>
    </div>
  );
}
