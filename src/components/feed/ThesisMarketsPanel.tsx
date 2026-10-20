"use client";

// ThesisMarketsPanel — the feed's third tab (founder 2026-10-06).
//
// Same rows the markets surface and the dock's own view render: GET
// /api/prediction-markets/open, through `marketToCueVM` into the REAL
// PredictionMarketCueCard with its engagement bus. Nothing is re-implemented
// here — this is the markets content in the feed column, two-up, so a reader
// can move between the trenches, the feed and the markets without leaving the
// page.
//
// NAME, not the route: "Thesis markets" is what the product calls these now
// (the branding pivot of the same day). The endpoints, the Prisma models and
// the /prediction-markets path keep their names — renaming a route breaks
// every live link, and renaming a column is a migration. Copy moved; wiring
// did not.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { marketToCueVM } from "@/components/cuecards/adapters";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export function ThesisMarketsPanel() {
  const router = useRouter();
  // The viewer's demo switch — the adapter's seeded identity / hearts follow it.
  const demo = useDemoMode();
  const [markets, setMarkets] = useState<LivePredictionCardData[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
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
  }, [reloadKey]);

  const vms = useMemo(
    () =>
      (markets ?? [])
        .map((m) => marketToCueVM(m, demo))
        .filter((v): v is NonNullable<typeof v> => v != null),
    [markets, demo]
  );
  const baselines = useMemo(
    () => vms.map((v) => ({ id: v.id, hearts: v.hearts, diamonds: v.diamonds })),
    [vms]
  );
  const eng = useCardEngagement(baselines);

  if (failed) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-sm text-ink-400">Couldn&apos;t load thesis markets.</p>
        <button
          type="button"
          onClick={() => {
            setMarkets(null);
            setReloadKey((k) => k + 1);
          }}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  // In flight — the sibling surfaces' pulse skeleton, not an empty column.
  if (markets === null) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-4 py-3 animate-pulse" aria-hidden>
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-white/[0.07] bg-ink-800 p-3 space-y-2"
          >
            <div className="h-28 w-full rounded-xl bg-ink-700" />
            <div className="h-3 w-3/4 rounded-full bg-ink-700" />
            <div className="h-2.5 w-1/2 rounded-full bg-ink-700/70" />
          </div>
        ))}
      </div>
    );
  }

  if (vms.length === 0) {
    return (
      <div className="px-6 py-16 text-center text-ink-400">
        No open thesis markets right now.
      </div>
    );
  }

  return (
    <div
      data-testid="feed-thesis-markets"
      className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-4 py-3"
    >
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
          // Carries the MARKET through to its own page, the same hand-off
          // the dock's view and the markets page use.
          onBet={() =>
            router.push(`/prediction-markets?market=${encodeURIComponent(vm.id)}`)
          }
        />
      ))}
      {eng.toastPortal}
    </div>
  );
}
