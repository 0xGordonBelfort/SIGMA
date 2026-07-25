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
import { launchToPresaleCueVM } from "@/components/cuecards/adapters";
import { PreSaleCueCard } from "@/components/cuecards/PreSaleCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";

const MAX_CARDS = 12;

export function PresalesModule() {
  const router = useRouter();
  const vms = useMemo(
    () => activePresales().slice(0, MAX_CARDS).map(launchToPresaleCueVM),
    []
  );
  const baselines = useMemo(
    () => vms.map((v) => ({ id: v.mint, hearts: v.hearts, diamonds: v.diamonds })),
    [vms]
  );
  const eng = useCardEngagement(baselines);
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
