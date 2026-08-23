"use client";

// Pre-Sales page — locked chrome + the responsive grid of blue
// PreSaleCueCards over the REAL PUMP_MAX raise rows.

import { useMemo } from "react";
import type { PresaleCueCardVM } from "@/lib/cuecards/types";
import { CueCardPageChrome, CUE_GRID_CLASS } from "./PageChrome";
import { PreSaleCueCard } from "./PreSaleCueCard";
import { useCardEngagement } from "./useCardEngagement";

export function PreSalesView({ items }: { items: PresaleCueCardVM[] }) {
  const baselines = useMemo(
    () =>
      items.map((p) => ({ id: p.mint, hearts: p.hearts, diamonds: p.diamonds })),
    [items]
  );
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(baselines);

  return (
    <div className="relative mx-auto max-w-[1440px]">
      <CueCardPageChrome
        title="Pre-Sales"
        subtitle="PUMP_MAX raises still filling their curve — blue grammar, real dollar totals."
      />

      <div className="mb-[18px] mt-1.5 flex items-center gap-2.5">
        <span
          className="text-xs font-bold tabular-nums text-ink-500"
          data-testid="grid-count"
        >
          {items.length} {items.length === 1 ? "pre-sale" : "pre-sales"}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center text-sm text-ink-400">
          No active pre-sales right now.
        </p>
      ) : (
        <div className={CUE_GRID_CLASS} data-testid="presales-grid">
          {items.map((p) => (
            <PreSaleCueCard
              key={p.mint}
              vm={p}
              hearts={heartsOf(p.mint, p.hearts)}
              diamonds={diamondsOf(p.mint, p.diamonds)}
              hearted={isHearted(p.mint)}
              onHeart={onHeart}
              onStar={onStar}
              onDemoProfile={onDemoProfile}
              onToast={showToast}
            />
          ))}
        </div>
      )}

      {toastPortal}
    </div>
  );
}
