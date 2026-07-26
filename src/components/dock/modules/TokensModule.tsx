"use client";

// TokensModule — round 29 (ws6): DEX / creator-token cue cards in the dock.
// Per the locked dock design: the module is a 2-up DENSE cue-card grid
// reusing the REAL cuecards family (CreatorTokenCueCard + the app-wide
// engagement bus) — no re-implementation. Data = the env-mock terminal
// dataset (liveFairLaunches), the same seam every :3050 surface renders;
// card clicks land on the Terminal's in-page ?v2= TradeView via onOpen
// (the same destination LiveTokensModule rows push) — the cards' DEFAULT
// tokenHref points fixture mints at the mint-keyed /trade-view-v2 route
// under the live data source, which 404s on the DB miss.
// In-dock trade tickets from the locked design = follow-up.

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { useLiveLaunches } from "./LiveTokensModule";
import { DEMO_MODE } from "@/lib/demoMode";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import { CreatorTokenCueCard } from "@/components/cuecards/CreatorTokenCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";

// Round 30 (item 1): every module caps at 4 cards (2 snap bands).
const MAX_CARDS = 4;

export function TokensModule() {
  const router = useRouter();
  // REAL feed (the shared dock cache LiveTokensModule owns) — fixtures only
  // as the DEMO_MODE fallback when the API resolves empty, matching that
  // module's contract. This dock tile used to render pure fixtures in every
  // viewer's default dock.
  const { launches, failed, retry } = useLiveLaunches();
  const vms = useMemo(() => {
    if (launches === null) return null;
    const rows: FakeSigmaLaunch[] =
      launches.length === 0
        ? DEMO_MODE
          ? liveFairLaunches()
          : []
        : (launches as unknown as FakeSigmaLaunch[]);
    return rows.slice(0, MAX_CARDS).map(launchToTokenCueVM);
  }, [launches]);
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
          {failed ? "Couldn't load tokens." : "Loading tokens…"}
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
        <p className="text-[11px] text-ink-400">No live tokens right now.</p>
      </div>
    );
  }
  return (
    <div className="p-3" data-testid="dock-tokens-module">
      <DockCueBands>
        {vms.map((vm) => (
          <CreatorTokenCueCard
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
            // destination LiveTokensModule rows use. The ?v2= resolver
            // covers the fixture pool, so every rendered card navigates
            // (the default tokenHref would 404 the mock mints on the
            // mint-keyed route when the terminal data source is live).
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
