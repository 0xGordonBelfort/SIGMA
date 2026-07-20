"use client";

// PredictionsModule — round 29 (ws6): prediction-market cue cards in the
// dock. 2-up dense grid reusing the REAL PredictionMarketCueCard +
// engagement bus; data from the new GET /api/prediction-markets/open
// (the same getOpenPredictionMarkets rows every markets surface renders;
// binary markets only — marketToCueVM returns null for the rest).
// Clicks route to the markets surface (the ws2 V2 market page has no URL
// deep-link yet — the standing ws2 flag).

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { marketToCueVM } from "@/components/cuecards/adapters";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";

const MAX_CARDS = 4;

export function PredictionsModule() {
  const router = useRouter();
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
        .map(marketToCueVM)
        .filter((v): v is NonNullable<typeof v> => v != null)
        .slice(0, MAX_CARDS),
    [markets]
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
  if (markets !== null && vms.length === 0) {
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
            onBet={() => router.push("/prediction-markets")}
          />
        ))}
      </DockCueBands>
      {eng.toastPortal}
    </div>
  );
}
