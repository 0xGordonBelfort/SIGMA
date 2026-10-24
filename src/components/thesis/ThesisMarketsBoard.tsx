"use client";
// Thesis markets, listed (founder 2026-10-24: "the cards that were live
// before the rename are the ones to keep — same layout, same Bet Yes /
// Bet No flow, same chrome"). ThesisMarketsBoard IS the launchpad tab's
// surface — PredictionMarketsPageLayout in its thesis mode: the locked
// PredictionMarketCueCard grid, click → the semi ticket (dock or modal),
// Bet Yes / Bet No → the ticket's bet form, "Thesis · $TICKER" chrome —
// fed from the global thesis list (the DEX's Thesis Markets sub-tab).
// ThesisMarketList is the same cue card for a narrow host (the live
// room's deck), where a bet lands on the token's trading view.
import { lazy, Suspense } from "react";
import { RotateCw } from "lucide-react";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import { marketToCueVM } from "@/components/cuecards/adapters";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useThesisMarkets } from "@/components/thesis/useThesisMarkets";

const PredictionMarketsPageLayout = lazy(() =>
  import("@/components/prediction-markets/PredictionMarketsPageLayout").then(
    (m) => ({ default: m.PredictionMarketsPageLayout })
  )
);

export function ThesisMarketList({
  markets,
  testIdPrefix = "thesis",
}: {
  markets: LivePredictionCardData[];
  testIdPrefix?: string;
}) {
  const demo = useDemoMode();
  const vms = markets
    .map((m) => marketToCueVM(m, demo))
    .filter((vm): vm is NonNullable<typeof vm> => vm !== null);
  const engagement = useCardEngagement(
    vms.map((vm) => ({ id: vm.id, hearts: vm.hearts, diamonds: vm.diamonds }))
  );
  return (
    <div className="space-y-2" data-testid={`${testIdPrefix}-list`}>
      {vms.map((vm) => (
        <div key={vm.id} data-testid={`${testIdPrefix}-market`}>
          <PredictionMarketCueCard
            vm={vm}
            hearts={engagement.heartsOf(vm.id, vm.hearts)}
            diamonds={engagement.diamondsOf(vm.id, vm.diamonds)}
            hearted={engagement.isHearted(vm.id)}
            onHeart={engagement.onHeart}
            onStar={engagement.onStar}
            onDemoProfile={engagement.onDemoProfile}
            onToast={engagement.showToast}
            hoverLift={false}
          />
        </div>
      ))}
      {engagement.toastPortal}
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
      ) : (
        <Suspense fallback={null}>
          <PredictionMarketsPageLayout markets={markets} thesis wide />
        </Suspense>
      )}
    </div>
  );
}
