"use client";

// TokensModule — round 29 (ws6): DEX / creator-token cue cards in the dock.
// Per the locked dock design: the module is a 2-up DENSE cue-card grid
// reusing the REAL cuecards family (CreatorTokenCueCard + the app-wide
// engagement bus) — no re-implementation. Data = the env-mock terminal
// dataset (liveFairLaunches), the same seam every :3050 surface renders;
// card clicks ride the cards' default tokenHref (the V2 trade view since
// round 28). In-dock trade tickets from the locked design = follow-up.

import { useMemo } from "react";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import { CreatorTokenCueCard } from "@/components/cuecards/CreatorTokenCueCard";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { DockCueBands } from "./DockCueBands";

// Round 30 (item 1): every module caps at 4 cards (2 snap bands).
const MAX_CARDS = 4;

export function TokensModule() {
  const vms = useMemo(
    () => liveFairLaunches().slice(0, MAX_CARDS).map(launchToTokenCueVM),
    []
  );
  const baselines = useMemo(
    () => vms.map((v) => ({ id: v.mint, hearts: v.hearts, diamonds: v.diamonds })),
    [vms]
  );
  const eng = useCardEngagement(baselines);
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
          />
        ))}
      </DockCueBands>
      {eng.toastPortal}
    </div>
  );
}
