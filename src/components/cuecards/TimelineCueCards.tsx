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

import { useEffect, useState } from "react";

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
import { useDemoMode } from "@/components/beta/DemoModeContext";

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
  const demo = useDemoMode();
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const vm = isPresale
    ? launchToPresaleCueVM(launch, demo)
    : launchToTokenCueVM(launch, demo);

  // NARROW-VIEWPORT GUARD (≤640px). CreatorTokenCueCard defaults to
  // `chartMarginRight={74}` + a feature-glyph column, which the timeline
  // column cannot afford at 375px: the text column collapses to width 0 and
  // the glyph column lands ~38px past the viewport, so the whole page gains
  // horizontal overflow (documentElement.scrollWidth 413 vs clientWidth 375).
  // CreatorTokenTimelineList applies the identical guard for the grid; doing
  // it here means every timeline mount (PostCard repost embed, DiscoveryCard,
  // CreatePost Q-card) inherits it. >640px is unchanged.
  const narrow = useMedia("(max-width: 640px)");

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
    hideGlyphs: narrow,
    chartMarginRight: narrow ? 0 : 74,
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
  const demo = useDemoMode();
  const vm = marketToCueVM(market, demo);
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

/** Local matchMedia subscription — the house pattern (each component owns its
 *  own; there is no shared hook in this repo). SSR renders `false`. */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return matches;
}
