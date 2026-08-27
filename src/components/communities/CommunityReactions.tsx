// HeartTapRects — the trigger-rect payload a heart tap reports up so the
// parent's onHeart handler can aim the app-wide DiamondRewards FX. The
// CommunityReactions component that used to live here (the v9 metrics row
// on the trending marquee tiles) died with the marquee — the grid cards
// render the shared CueCardReactions instead, which carries its own
// structurally identical HeartTapRects. This copy stays because
// CommunitiesView's grid-card onHeart signature imports it.

export interface HeartTapRects {
  heartRect: DOMRect | null;
  diamondRect: DOMRect | null;
}
