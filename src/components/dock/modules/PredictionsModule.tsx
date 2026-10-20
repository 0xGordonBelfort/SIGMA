"use client";

// PredictionsModule — round 29 (ws6): prediction-market cue cards in the
// dock. 2-up dense grid reusing the REAL PredictionMarketCueCard +
// engagement bus; data from the new GET /api/prediction-markets/open
// (the same getOpenPredictionMarkets rows every markets surface renders;
// binary markets only — marketToCueVM returns null for the rest).
// Clicks route to the markets surface carrying the market id
// (/prediction-markets?market=<id> → that market's V2 page); the chosen
// YES/NO side still isn't preselected there (standing ws2 flag).

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { marketToCueVM } from "@/components/cuecards/adapters";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";
import { useDemoMode } from "@/components/beta/DemoModeContext";

const MAX_CARDS = 4;

export function PredictionsModule() {
  const router = useRouter();
  const demo = useDemoMode();
  const [markets, setMarkets] = useState<LivePredictionCardData[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/prediction-markets/open")
      .then(async (r) => {
        if (!r.ok) throw new Error(`open ${r.status}`);
        return (await r.json()) as { markets?: LivePredictionCardData[] };
      })
      .then((json) => {
        if (alive) setMarkets(json.markets ?? []);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const vms = useMemo(
    () =>
      (markets ?? [])
        .map((m) => marketToCueVM(m, demo))
        .filter((v): v is NonNullable<typeof v> => v != null)
        .slice(0, MAX_CARDS),
    [markets, demo]
  );
  const baselines = useMemo(
    () => vms.map((v) => ({ id: v.id, hearts: v.hearts, diamonds: v.diamonds })),
    [vms]
  );
  const eng = useCardEngagement(baselines);

  if (failed) {
    return (
      <div className="px-3 py-6 text-center text-[11px] text-ink-400">
        Couldn&apos;t load markets.
      </div>
    );
  }
  // In flight — pulse skeleton in the sibling modules' grammar
  // (LiveTokensModule / TrendingModule) instead of an empty panel body.
  if (markets === null) {
    return (
      <div className="grid grid-cols-2 gap-2 p-3 animate-pulse" aria-hidden>
        {Array.from({ length: 2 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-white/[0.07] bg-ink-800 p-2 space-y-2"
          >
            <div className="h-24 w-full rounded-xl bg-ink-700" />
            <div className="h-3 w-3/4 rounded-full bg-ink-700" />
            <div className="h-2.5 w-1/2 rounded-full bg-ink-700/70" />
          </div>
        ))}
      </div>
    );
  }
  if (vms.length === 0) {
    return (
      <div className="px-3 py-6 text-center text-[11px] text-ink-400">
        No open markets right now.
      </div>
    );
  }
  return (
    <div className="p-3" data-testid="dock-predictions-module">
      <DockCueBands>
        {vms.map((vm) => (
          <PredictionMarketCueCard
            key={vm.id}
            vm={vm}
            hearts={eng.heartsOf(vm.id, vm.hearts)}
            diamonds={eng.diamondsOf(vm.id, vm.diamonds)}
            hearted={eng.isHearted(vm.id)}
            onHeart={eng.onHeart}
            onStar={eng.onStar}
            onDemoProfile={eng.onDemoProfile}
            onToast={eng.showToast}
            // YES/NO carries the MARKET through: /prediction-markets reads
            // ?market= and lands on that market's V2 page (the same place a
            // cue-card YES/NO tap lands on the page itself). The chosen
            // SIDE still isn't preselected — InlineTrade has no initial-side
            // prop — so it isn't faked into the URL.
            onBet={() =>
              router.push(
                `/prediction-markets?market=${encodeURIComponent(vm.id)}`
              )
            }
          />
        ))}
      </DockCueBands>
      {eng.toastPortal}
    </div>
  );
}
