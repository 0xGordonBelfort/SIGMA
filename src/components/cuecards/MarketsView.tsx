"use client";

// Prediction Markets page — locked chrome + the responsive grid of
// PredictionMarketCueCards over the REAL open-market feed.

import { useMemo } from "react";
import type { MarketCueCardVM } from "@/lib/cuecards/types";
import { CueCardPageChrome, CUE_GRID_CLASS } from "./PageChrome";
import { PredictionMarketCueCard } from "./PredictionMarketCueCard";
import { useCardEngagement } from "./useCardEngagement";

export function MarketsView({ items }: { items: MarketCueCardVM[] }) {
  const baselines = useMemo(
    () =>
      items.map((m) => ({ id: m.id, hearts: m.hearts, diamonds: m.diamonds })),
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
        title="Prediction Markets"
        subtitle="Open YES/NO markets on the locked cue-card grid — the odds LCD wears the winning side's color."
      />

      <div className="mb-[18px] mt-1.5 flex items-center gap-2.5">
        <span
          className="text-xs font-bold tabular-nums text-ink-500"
          data-testid="grid-count"
        >
          {items.length} {items.length === 1 ? "market" : "markets"}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center text-sm text-ink-400">
          No open markets right now.
        </p>
      ) : (
        <div className={CUE_GRID_CLASS} data-testid="markets-grid">
          {items.map((m) => (
            <PredictionMarketCueCard
              key={m.id}
              vm={m}
              hearts={heartsOf(m.id, m.hearts)}
              diamonds={diamondsOf(m.id, m.diamonds)}
              hearted={isHearted(m.id)}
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
