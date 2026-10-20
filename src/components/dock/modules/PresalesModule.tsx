"use client";

// PresalesModule — round 29 (ws6): pre-sale cue cards in the dock. Same
// recipe as TokensModule (2-up dense grid, real cuecards family, env-mock
// dataset via activePresales); presale clicks land on the Terminal's
// in-page ?v2= TradeView via onOpen — same reasoning as TokensModule:
// the cards' default tokenHref 404s fixture mints on the mint-keyed
// route under the live data source (contribute-flow depth remains the
// standing r28 flag).
//
// Round 32 (item 9): the r30 4-card cap is gone — the module surfaces the
// full active-presale set and DockCueBands scrolls the overflow INSIDE
// the module band (2-band viewport when this is the lone module, 1-band
// when paired; y-snap preserved either way).

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { activePresales } from "@/components/launchpad/fakeLaunches";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { useLiveLaunches } from "./LiveTokensModule";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { launchToPresaleCueVM } from "@/components/cuecards/adapters";
import { PreSaleCueCard } from "@/components/cuecards/PreSaleCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";

const MAX_CARDS = 12;

export function PresalesModule() {
  const router = useRouter();
  const demo = useDemoMode();
  // REAL presale feed (shared dock cache, ?kind=presale) — fixtures only as
  // the demo-switch fallback when the API resolves empty, matching the Live
  // Tokens module. This tile used to render pure fixtures for every viewer.
  const { launches, failed, retry } = useLiveLaunches("presale");
  const vms = useMemo(() => {
    if (launches === null) return null;
    const rows: FakeSigmaLaunch[] =
      launches.length === 0
        ? activePresales(demo)
        : (launches as unknown as FakeSigmaLaunch[]);
    return rows
      .slice(0, MAX_CARDS)
      .map((l) => launchToPresaleCueVM(l, demo));
  }, [launches, demo]);
  const baselines = useMemo(
    () =>
      (vms ?? []).map((v) => ({
        id: v.mint,
        hearts: v.hearts,
        diamonds: v.diamonds,
      })),
    [vms]
  );
  const eng = useCardEngagement(baselines);
  if (vms === null) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          {failed ? "Couldn't load pre-sales." : "Loading pre-sales…"}
        </p>
        {failed && (
          <button
            type="button"
            onClick={retry}
            className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            Retry
          </button>
        )}
      </div>
    );
  }
  if (vms.length === 0) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">No active pre-sales.</p>
      </div>
    );
  }
  return (
    <div className="p-3" data-testid="dock-presales-module">
      <DockCueBands>
        {vms.map((vm) => (
          <PreSaleCueCard
            key={vm.mint}
            vm={vm}
            hearts={eng.heartsOf(vm.mint, vm.hearts)}
            diamonds={eng.diamondsOf(vm.mint, vm.diamonds)}
            hearted={eng.isHearted(vm.mint)}
            onHeart={eng.onHeart}
            onStar={eng.onStar}
            onDemoProfile={eng.onDemoProfile}
            onToast={eng.showToast}
            // Cards land on the Terminal's ?v2= TradeView — the same
            // destination LiveTokensModule rows use — so every rendered
            // card navigates (the default tokenHref would 404 the mock
            // mints on the mint-keyed route when the terminal data
            // source is live).
            onOpen={() =>
              router.push(`/launchpad?tab=dex&v2=${vm.mint}`, {
                scroll: false,
              })
            }
          />
        ))}
      </DockCueBands>
      {eng.toastPortal}
    </div>
  );
}
