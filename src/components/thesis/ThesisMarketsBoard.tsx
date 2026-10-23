"use client";
// ThesisMarketsBoard — every open thesis market across tokens, as the
// shared card with its token named (founder correction 2026-10-23: the
// DEX's Thesis Markets tab and the live room's Thesis Markets deck).
import { RotateCw } from "lucide-react";
import { ThesisMarketCard } from "@/components/thesis/ThesisMarketCard";
import { useThesisMarkets } from "@/components/thesis/useThesisMarkets";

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
        <div className="space-y-2 pb-4">
          {markets.map((m) => (
            <ThesisMarketCard key={m.id} market={m} showToken onChanged={() => void reload()} testIdPrefix={testIdPrefix} />
          ))}
        </div>
      )}
    </div>
  );
}
