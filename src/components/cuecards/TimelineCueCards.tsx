"use client";

// Self-contained HORIZONTAL cue cards for the For You timeline (reposted /
// Discover-injected tokens, pre-sales, and prediction markets). Each wraps the
// app-standard cuecard (layout="timeline") with a single-item useCardEngagement
// so callers get a drop-in card — no heart/diamond/reward wiring needed at the
// call site (PostCard quote embed, FeedTabs DiscoveryCard, CreatePost Q-card).
//
// The horizontal layout itself lives in the cuecards (CreatorTokenCueCard /
// PreSaleCueCard / PredictionMarketCueCard, `layout="timeline"`) so the grammar
// stays 1:1 with the grid — same primitives, same reward FX bus.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import type { PresaleCueCardVM, TokenCueCardVM } from "@/lib/cuecards/types";

import {
  launchToPresaleCueVM,
  launchToTokenCueVM,
  marketToCueVM,
} from "./adapters";
import { CreatorTokenCueCard } from "./CreatorTokenCueCard";
import { PredictionMarketCueCard } from "./PredictionMarketCueCard";
import { PreSaleCueCard } from "./PreSaleCueCard";
import { useCardEngagement } from "./useCardEngagement";

/** A token OR pre-sale reposted in the timeline → the horizontal cue card
 *  (CreatorTokenCueCard / PreSaleCueCard, layout="timeline"). Drop-in for the
 *  old `<LaunchCueCard launch={…} compact />`. */
export function TimelineLaunchCard({
  launch,
  onOpen,
}: {
  launch: FakeSigmaLaunch;
  /** When supplied, card taps call this instead of the cards' own
   *  /trade-view-v2 <Link> — hosts wire it to useOpenTokenSemi so every
   *  timeline surface gets the semi-expanded-first flow. */
  onOpen?: () => void;
}) {
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const vm = isPresale
    ? launchToPresaleCueVM(launch)
    : launchToTokenCueVM(launch);

  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement([
    { id: vm.mint, hearts: vm.hearts, diamonds: vm.diamonds },
  ]);

  const shared = {
    onOpen,
    hearts: heartsOf(vm.mint, vm.hearts),
    diamonds: diamondsOf(vm.mint, vm.diamonds),
    hearted: isHearted(vm.mint),
    onHeart,
    onStar,
    onDemoProfile,
    onToast: showToast,
    layout: "timeline" as const,
  };

  return (
    <>
      {isPresale ? (
        <PreSaleCueCard vm={vm as PresaleCueCardVM} {...shared} />
      ) : (
        <CreatorTokenCueCard vm={vm as TokenCueCardVM} {...shared} />
      )}
      {toastPortal}
    </>
  );
}

/** A prediction market reposted in the timeline → the horizontal cue card
 *  (PredictionMarketCueCard, layout="timeline"). Drop-in for the old
 *  `<LivePredictionCard market={…} compact />`. */
export function TimelineMarketCard({
  market,
  onBet,
}: {
  market: LivePredictionCardData;
  onBet?: (side: "YES" | "NO") => void;
}) {
  const vm = marketToCueVM(market);
  // Hook must run every render — pass an empty baseline when the market can't
  // be shaped (missing YES/NO), then bail after the hook.
  const {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  } = useCardEngagement(
    vm ? [{ id: vm.id, hearts: vm.hearts, diamonds: vm.diamonds }] : []
  );

  if (!vm) return null;

  return (
    <>
      <PredictionMarketCueCard
        vm={vm}
        hearts={heartsOf(vm.id, vm.hearts)}
        diamonds={diamondsOf(vm.id, vm.diamonds)}
        hearted={isHearted(vm.id)}
        onHeart={onHeart}
        onStar={onStar}
        onDemoProfile={onDemoProfile}
        onToast={showToast}
        onBet={onBet}
        layout="timeline"
      />
      {toastPortal}
    </>
  );
}
