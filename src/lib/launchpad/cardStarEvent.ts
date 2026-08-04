// CARD_STAR_EVENT — "a cue card's ★ just minted a diamond for this subject".
//
// WHY THIS EXISTS (measured defect, 2026-08-04)
// --------------------------------------------
// A cue card rendered in `layout="timeline"` (TimelineLaunchCard /
// TimelineMarketCard, i.e. every reposted Q-card and every Discover slot on
// For You + Profile) draws NO ◆ counter of its own — the host draws the
// engagement row instead. So CueCardStar's flight falls back to
// findItemDiamondRect, which climbs to the item's `engagement-diamonds` ◆
// (MarketEngagementRow's, or PostCard's on a non-Q-card). Meanwhile
// useCardEngagement.onStar bumped the CUE CARD's own counter — a number that
// surface never renders. Result: a "+1" landed on a ◆ that stayed frozen
// ($BONK 7,647 before AND after).
//
// The flight is right — the ◆ it lands on IS the item's diamond counter. What
// was missing was that counter hearing about the mint. This event is that
// link: onStar dispatches the SUBJECT ID after its own cooldown gate has
// actually paid, and any engagement row showing that subject bumps once.
//
// It carries the id only. Every listener owns its own baseline (seedDiamonds
// vs the card VM's), so nothing is shared but the fact that a diamond was
// minted. Same shape as SPACE_HEART_EVENT, which links the same kind of
// multi-mount subject.
//
// ⚠️ Dispatch it ONLY where the reward truly fired (past the star cooldown),
// never from the click handler — a gated tap must not move any counter.

/** `detail` is the cue card's subject id: the token MINT for launches, the
 *  MARKET ID for prediction markets — the same value MarketEngagementRow's
 *  subject carries as `market.id` (launchToPredictionShape sets `id: mint`). */
export const CARD_STAR_EVENT = "sigma:card-star";
