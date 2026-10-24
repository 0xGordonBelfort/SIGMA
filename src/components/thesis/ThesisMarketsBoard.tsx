"use client";
// Thesis markets, listed (founder correction 2026-10-23: "thesis markets
// should reuse that same card and flow — rebrand, don't rebuild"). Every
// row is the prediction market's OWN card, LivePredictionCard, with its
// own Bet Yes / Bet No → PredictionBetModal flow; the card's chrome reads
// "Thesis · $TICKER" because `thesis` is set on the data. ThesisMarketList
// draws a given list (the trading modal, the live room's deck);
// ThesisMarketsBoard reads the global list (the DEX's Thesis Markets tab).
import { RotateCw } from "lucide-react";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import { useThesisMarkets } from "@/components/thesis/useThesisMarkets";

export function ThesisMarketList({
  markets,
  testIdPrefix = "thesis",
}: {
  markets: LivePredictionCardData[];
  testIdPrefix?: string;
}) {
  return (
    <div className="space-y-2" data-testid={`${testIdPrefix}-list`}>
      {markets.map((m) => (
        <div key={m.id} data-testid={`${testIdPrefix}-market`}>
          <LivePredictionCard market={m} compact />
        </div>
      ))}
    </div>
  );
}

export function ThesisMarketsBoard({
  testIdPrefix = "thesis",
  className,
}: {
  testIdPrefix?: string;
  className?: string;
}) {
  const { markets, error, reload } = useThesisMarkets(null);
  return (
    <div className={className} data-testid={`${testIdPrefix}-board`}>
      {markets === null ? (
        <div className="mt-6 flex items-center justify-center rounded-xl border border-dashed border-white/10 py-12 text-[13px] text-ink-500">
          Loading thesis markets…
        </div>
      ) : error && markets.length === 0 ? (
        <div className="mt-6 flex flex-col items-center gap-3 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-500">
          <span>Thesis markets unavailable.</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-3 py-1.5 text-[12px] font-bold text-white transition hover:border-green-400/55"
          >
            <RotateCw size={12} /> Retry
          </button>
        </div>
      ) : markets.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-500">
          No thesis markets yet — open one from any token&apos;s trading view.
        </div>
      ) : (
        <div className="pb-4">
          <ThesisMarketList markets={markets} testIdPrefix={testIdPrefix} />
        </div>
      )}
    </div>
  );
}
