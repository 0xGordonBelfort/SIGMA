// Hand-authored base visual specs for every reviewable cue-card variant.
//
// This module is the SINGLE source of the pre-filled spec fields. It is
// imported by BOTH:
//   - src/lib/cuecards/reviewedCardSpecs.ts  (the canonical file the app
//     consumes — merges these bases with review outcomes)
//   - the /cue-card-review dev tool (for the spec panel + labels)
//
// It is kept SEPARATE from reviewedCardSpecs.ts on purpose: the review API
// rewrites reviewedCardSpecs.ts on every approval, and this file staying out
// of that write path means the dev tool's module graph never HMR-reloads
// mid-review (approvals persist to localStorage + the canonical file, not to
// this file).
//
// Every string below was authored by INSPECTING the real component source
// (props, JSX, tailwind classes) — not scraped from the DOM. Update a spec
// here if the component's design changes.

export type ReviewCategory = "Timeline" | "Marketplace";
export type ReviewStatus = "pending" | "approved" | "rejected";

/** Snapshot of the live card node captured at the moment of approval —
 *  what was actually on screen (bounding rect + a few key computed styles). */
export interface CapturedComputed {
  width: number;
  height: number;
  borderRadius: string;
  padding: string;
  backgroundColor: string;
  boxShadow: string;
  capturedAt: string;
}

/** The mutable part of a review, produced by the /cue-card-review tool and
 *  merged into the canonical registry (reviewedCardSpecs.ts). Defined here —
 *  in the file the API does NOT rewrite — so the tool can import it without
 *  putting the API-written file in its HMR graph. */
export interface ReviewOutcome {
  status: ReviewStatus;
  rejectionNote?: string;
  approvedAt?: string;
  capturedComputed?: CapturedComputed;
}

export interface BaseCardSpec {
  /** Stable variant id — the join key across the catalog, the registry,
   *  the API, and localStorage. */
  id: string;
  label: string;
  category: ReviewCategory;
  /** Intended aspect ratio of the card (art block or whole card). */
  aspectRatio: string;
  /** Art position + whether content sits below the art or is overlaid. */
  layout: string;
  /** Key paddings / gaps. */
  spacing: string;
  /** Notable font sizes / weights. */
  typography: string;
  /** Key color tokens. */
  colors: string;
  /** Hover-state behavior. */
  hoverStates: string;
  /** Order of the metric affordances (heart / diamond / menu / star …). */
  metricPlacement: string;
  /** Render / mounting caveat surfaced in the tool (needs-context, orphan…). */
  note?: string;
}

export const reviewCardBaseSpecs: BaseCardSpec[] = [
  // ── Timeline / cuecards family ──────────────────────────────────────
  {
    id: "creator-token-cue-card",
    label: "CreatorTokenCueCard",
    category: "Timeline",
    aspectRatio: "art 1:1 (aspect-square w-full); card ~200–240px wide, art + content-below",
    layout:
      "Borderless square procedural/canvas art on top (motif+hue when imageUrl null); content band BELOW the art. LIVE pill overlays art top-left when creatorLive; ★ star chip overlays art top-right; age stamp overlays.",
    spacing:
      "Grid cell minmax(200px,1fr) (CUE_GRID_CLASS); tight internal gaps (~4–6px) between ticker row, spark, LCD; card has hover-lift translate (hoverLift default true).",
    typography:
      "$TICKER in bold ticker face; 7-segment LCD (SevenSegLCD) for bond % / MC; @handle small; MC via BuyTicker $ ticker treatment.",
    colors:
      "Green-forward matrix palette; hue-driven art tint; bond LCD green when bondIsReal/climbing; spark tinted by change24hPct (green up / rose down); LIVE pill green.",
    hoverStates:
      "Whole-card hover-lift; ⋮ menu lazy-arms on click; ★ toggles local favorite; heart tap fires reward FX (needs DiamondRewardsProvider for the flying-diamond animation, otherwise count-only).",
    metricPlacement:
      "Pump.fun-minimal grammar: ◆ diamonds LEFT, ♥ hearts RIGHT (CueCardReactions row); ⋮ menu + ★ star as art overlays.",
  },
  {
    id: "presale-cue-card",
    label: "PreSaleCueCard",
    category: "Timeline",
    aspectRatio: "art 1:1 (aspect-square w-full); card ~200–240px wide, art + content-below",
    layout:
      "Same borderless-art grammar as the creator card but NO spark and NO feature glyphs (pre-sale has no price action). Raise progress replaces market-cap. ★ star chip sits BOTTOM-right (vs top-right on the token card).",
    spacing:
      "Grid cell minmax(200px,1fr); tight internal gaps; hover-lift translate.",
    typography:
      "$TICKER bold; 'raised / target SOL RAISED' label; fill-% shown on the LCD (round(raisedSol/targetSol*100)) — blue LCD tint, not a bonding curve.",
    colors: "Hue-driven art; blue fill-% LCD; green matrix chrome.",
    hoverStates: "Hover-lift; ⋮ lazy-arm menu; ★ favorite toggle; heart reward FX.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; ⋮ menu overlay; ★ star bottom-right.",
  },
  {
    id: "prediction-market-cue-card",
    label: "PredictionMarketCueCard",
    category: "Timeline",
    aspectRatio: "art 1:1 (aspect-square w-full); card ~200–240px wide, art + content-below",
    layout:
      "Borderless art + question text; odds LCD colored by winning side; two inline YES / NO pill buttons. Non-navigating (no market detail route). Creator row hidden when vm.creator is null.",
    spacing: "Grid cell minmax(200px,1fr); tight gaps; hover-lift.",
    typography:
      "Question in condensed weight; odds % on the 7-seg LCD; volume + endsLabel in small caps; category chip small.",
    colors:
      "Cool market cast (hue ~215); LCD blue when YES leads, orange when NO leads; winning-side tint on odds.",
    hoverStates:
      "Hover-lift; YES/NO tap → onBet if provided else TODO toast; ⋮ menu lazy-arm (Quote-Post skipped for markets); NO pill hover reveals its price.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; ⋮ menu overlay; ★ star overlay; YES/NO buttons below.",
  },
  {
    id: "trending-rail-card",
    label: "TrendingRailCard",
    category: "Timeline",
    aspectRatio: "212 × 132 art (fixed w-[212px], art h-[132px]); ~212 × 156 total",
    layout:
      "Fixed-width horizontal-rail tile: art block on top (212×132), rank numeral overlay, optional resting chip top-right (LIVE / Σ boost), CueCardReactions row below the art. Hover reveals per-rail metric chips (24h / Volume / Holders).",
    spacing: "shrink-0 fixed 212px; reactions row mt-1.5 (~22px); rounded-2xl art.",
    typography: "Rank numeral tinted (rankClass); stat chips small; ticker on art.",
    colors:
      "Per-rail rank accent (rankClass, e.g. amber for Dex Boost); hover border (hoverBorderClass); focus ring green-400/70; stat tone green/rose/amber.",
    hoverStates:
      "Hover reveals stat chips + border highlight; ★ favorite (useLocalFavorites, key sigma:dex-favorites); heart tap reward FX via caller's bus.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT in the reactions row; rank top-left; chip top-right.",
  },
  {
    id: "terminal-token-row-board",
    label: "TerminalTokenRow — board (default)",
    category: "Timeline",
    aspectRatio: "w-full row; 90×90 token image; ~110–120px tall; target container ~380px",
    layout:
      "Horizontal quick-trade row: fixed 90×90 token art on the LEFT, 4-row right stack (name/ticker, tier cluster incl. liquidity + community badges, metrics, Fast Buy). Age stamp on the right edge. rounded-2xl border, p-2.",
    spacing: "p-2 root; 90px art; right stack rows with small gaps; full-width in a 3-col board (lg:grid-cols-3).",
    typography: "Ticker bold; metric numerals; Fast Buy pill label carries quickBuySol amount.",
    colors: "Ink-surface row; green Fast Buy accent; tier cluster badge colors.",
    hoverStates:
      "group/card hover; @handle hover → Tv2ProfileHoverCard popover; ⋮ ItemActionsMenu; heart reward FX optional (DiamondRewardsProvider).",
    metricPlacement: "Fast Buy pill right; ⋮ menu; age stamp right edge (board variant only); reactions inline.",
    note: "Default board variant — pass no `dense` prop (byte-identical to TerminalBoard).",
  },
  {
    id: "terminal-token-row-dense",
    label: "TerminalTokenRow — dense (dock)",
    category: "Timeline",
    aspectRatio: "w-full row; 90×90 token image; compacted; target container ~456px (dock column)",
    layout:
      "Same row as board but DENSE: drops the right-edge age stamp, suppresses liquidity + community badges in the tier cluster, and compacts the Fast Buy pill (compact). Sized for the 520px Docking Station column (~456px rows).",
    spacing: "p-2 root; tighter tier cluster; compact Fast Buy.",
    typography: "Same as board, compacted Fast Buy label.",
    colors: "Same as board.",
    hoverStates: "Same as board (hover handle card, ⋮ menu, heart FX).",
    metricPlacement: "Fast Buy pill right (compact); ⋮ menu; NO age stamp; contract chip under art.",
    note: "Dense dock variant — the ONLY variant toggle is the `dense` boolean (LiveTokensModule passes it).",
  },
  {
    id: "live-space-card",
    label: "LiveSpaceCard",
    category: "Timeline",
    aspectRatio: "art 16:9 (aspect-[16/9]); w-full; target container ~250–360px",
    layout:
      "Live Spaces tile: 16:9 background art on top with LIVE badge + host avatars overlaid; info block (title, host row, listener estimate) BELOW in p-3. rounded-2xl border.",
    spacing: "p-3 info block; aspect-[16/9] art; sm:grid-cols-2 in feed, 2-up (~250px) in dock.",
    typography: "Title truncated (truncateLiveTitle); host displayNames small; listener count with people glyph.",
    colors: "Ink surface; red/live LIVE badge; diamond glyph accent.",
    hoverStates:
      "Whole-card click opens the v2 room (context: 'feed' → modal, 'dock' → dock column); heart tap reward FX optional.",
    metricPlacement: "LIVE badge + hosts overlay art; ◆ diamond + ♥ heart + listeners in the info row; ⋮ ItemActionsMenu.",
    note: "Card-body click calls useLiveRoom().openRoom; with no LiveRoomProvider it falls back to navigating /streams/<id>. Counts read 0 unless NEXT_PUBLIC_DEMO_MODE=1 (tool passes explicit mock).",
  },
  {
    id: "post-embed-token",
    label: "PostCard token embed (LaunchCueCard + MarketEngagementRow)",
    category: "Timeline",
    aspectRatio: "fixed h-[280px] cue frame + engagement row (max-w-md); target container ~600px",
    layout:
      "Timeline discovery embed: a compact LaunchCueCard inside a fixed h-[280px] rounded-2xl bordered frame, with a MarketEngagementRow (hideReply) capped at max-w-md (448px) beneath it. This is what a quoted/reposted token renders inside a PostCard.",
    spacing: "h-[280px] frame; mt-1 gap to engagement row; engagement row max-w-md.",
    typography: "Cue-card ticker/price; engagement counts small.",
    colors: "border-ink-700 frame; cue-card chrome; ink engagement icons.",
    hoverStates: "Cue-card internal hovers; engagement row buttons (heart/repost/bookmark/share).",
    metricPlacement: "MarketEngagementRow below: reply(hidden)/repost/heart/bookmark/share spread; cue card carries its own ◆♥.",
    note: "MarketEngagementRow constructs a supabase browser client on mount (try/catch-guarded; requires NEXT_PUBLIC_SUPABASE_* — present via symlinked .env).",
  },
  {
    id: "post-embed-market",
    label: "PostCard market embed (LivePredictionCard + MarketEngagementRow)",
    category: "Timeline",
    aspectRatio: "auto-height compact cue frame + engagement row (max-w-md); target container ~600px",
    layout:
      "Timeline discovery embed for a quoted market: a compact LivePredictionCard inside a rounded-2xl bordered frame, MarketEngagementRow (hideReply, max-w-md) beneath. Auto-height (sizes to content).",
    spacing: "auto frame height; mt-1 gap; engagement row max-w-md.",
    typography: "Market question + odds; engagement counts small.",
    colors: "border-ink-700 frame; YES/NO odds tints; ink engagement icons.",
    hoverStates: "Card compact odds; engagement row buttons; bet modal only on outcome select.",
    metricPlacement: "MarketEngagementRow below (repost/heart/bookmark/share); prediction card carries odds + volume.",
    note: "LivePredictionCard calls useEscrow/useSigmaWallet (non-null stubs — mounts without Privy). Supabase client as above.",
  },

  // ── Diamond Marketplace ─────────────────────────────────────────────
  {
    id: "diamond-bundle-card",
    label: "DiamondBundleCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (aspect-square w-full); grid cell ~200–240px",
    layout:
      "Tier media (TierMediaVideo, aspect-square) on top with tier glow; serial + price + seller row below. Whole card wrapped in <Link href=/diamonds/{id}>. Owned state dims the buy affordance.",
    spacing: "grid gap-4 (grid-cols-2 … xl:grid-cols-6); aspect-square media; compact detail rows.",
    typography: "Serial #0142 tag; priceSol bold; seller @handle small with BadgeRow.",
    colors: "Tier tone — gold rgb(251,191,36) / blue rgb(96,165,250) / green rgb(74,222,128); tier glow on media.",
    hoverStates: "Card hover lift; ReactStudioLauncher (lazy); TierMediaVideo plays on view (IntersectionObserver).",
    metricPlacement: "Price + Buy CTA in the detail row; seller identity with badges; no heart (bundle = market listing).",
    note: "Renders next/link + next/image — needs Next router context (satisfied inside this dev route).",
  },
  {
    id: "trending-diamond-card",
    label: "TrendingDiamondCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (168×168); fixed w-[168px]; ~168 × 200 total",
    layout:
      "Compact 168px trending tile: tier media (aspect-square), name + floor below. Chrome (share menu, tier tag) is HOVER-revealed — at rest it is a near-pure graphic.",
    spacing: "fixed w-[168px]; aspect-square media; below-row ~24px.",
    typography: "Name 'Gold Diamond #0042' small-bold; floorSol tiny.",
    colors: "Tier tone gold/blue/green; hover chrome ink.",
    hoverStates: "Hover reveals CollectionShareMenu + tier tag; heart via useCollectionHeart (demo rows skip network).",
    metricPlacement: "◆ diamonds + ♥ hearts on hover chrome; share menu; floor price below.",
    note: "Mounts fully standalone with a demo:true row (no provider needed).",
  },
  {
    id: "diamond-profile-card",
    label: "DiamondProfileCard",
    category: "Marketplace",
    aspectRatio: "trigger = caller-sized; popover fixed 244px wide (~240px tall)",
    layout:
      "A HOVER/CLICK wrapper, not a standalone card: renders a trigger (children) and, on hover (default) or click, portals a fixed 244px profile popover to document.body positioned from the trigger rect. Popover shows avatar, @handle, diamond total, follower stats.",
    spacing: "Popover PW=244px; internal p-3-ish; trigger sized by caller className.",
    typography: "@handle bold; diamond total with ◆; stat numerals.",
    colors: "Ink-800 popover; gold diamond accent; verified check tint.",
    hoverStates: "openOn 'hover' (default) or 'click' reveals the portal popover; onOpenChange callback.",
    metricPlacement: "Diamonds total headline; follower/following stats; verified check by handle.",
    note: "NEEDS-CONTEXT-ish: calls useRouter (needs Next router — satisfied here) and only shows content on hover/click of the trigger. Rendered in the tool as a labeled trigger pill; hover/click it to reveal the popover.",
  },
  {
    id: "auction-card",
    label: "AuctionCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (aspect-square w-full); grid cell ~220–260px",
    layout:
      "Auction tile: square media (next/image or glyph fallback when imageUrl null) with tier glow + status; title, current bid, live countdown (DigitalClock off endsAt), bid count, seller row, Bid CTA. Link only when !demo.",
    spacing: "grid cell ~220–260px; aspect-square media; stacked detail rows.",
    typography: "Title bold; currentBid + currency (SOL/DIAMONDS); DigitalClock mono ticker; minIncrement small.",
    colors: "Tier tone; reserveMet accent; LIVE/ENDED status tint; currency glyph.",
    hoverStates: "Card hover; DiamondActionsMenu; Bid CTA → onBid; DigitalClock live-updates.",
    metricPlacement: "Current bid + Bid CTA primary; countdown clock; bid count; ⋮ actions; seller badges.",
    note: "Mounts standalone with demo:true (no Link/router). Pass imageUrl:null to use the glyph fallback (avoids next/image loader).",
  },
  {
    id: "loot-box-card",
    label: "LootBoxCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (aspect-square w-full); grid cell ~220–260px",
    layout:
      "Auction tile variant for loot boxes: same frame as AuctionCard but renders a pure-CSS spinning LootBox3D cube (size 84) instead of media, plus odds chips (GOLD/BLUE/GREEN %) from auction.odds.",
    spacing: "grid cell ~220–260px; aspect-square media area; odds chip row.",
    typography: "Title; currentBid + DIAMONDS; odds chip labels tiny.",
    colors: "Mystery violet gradient (tier null); per-odds rgb chips (gold/blue/green); DIAMONDS accent.",
    hoverStates: "LootBox3D spins; card hover; Bid CTA → onBid; DigitalClock live.",
    metricPlacement: "Odds chips row; current bid + Bid CTA; countdown; ⋮ actions.",
    note: "Mounts standalone with a demo:true LOOT_BOX row (kind:'LOOT_BOX').",
  },
  {
    id: "collection-card",
    label: "CollectionCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (aspect-square w-full) + text block below; grid cell ~260–320px",
    layout:
      "Launchpad-style collection tile (Magic Eden grammar): square banner/glyph media on top, name + creator row + mint progress + price + CTA below. DigitalClock shown when clockIso set. Status LIVE/UPCOMING/SOLD_OUT changes the CTA.",
    spacing: "grid cell ~260–320px; aspect-square media; text block padded below.",
    typography: "Name bold; creator @handle + BadgeRow; mintPrice + currency; minted/supply progress numerals.",
    colors: "Tier tone or null (mystery); status accent; DiamondGlyph accent; green LIVE.",
    hoverStates: "CollectionShareMenu; heart via useCollectionHeart; CTA → onMint.",
    metricPlacement: "◆ diamonds + ♥ hearts (DiamondRewards hearts); Mint/Notify/View CTA by status; share menu; creator badges.",
    note: "Mounts standalone with demo:true (no Link/router).",
  },
  {
    id: "minting-cue-card",
    label: "MintingCueCard",
    category: "Marketplace",
    aspectRatio: "square 1:1 (316×316); fixed w-[316px]; chrome OVERLAID on the square",
    layout:
      "Cue-card treatment of a minting collection: fixed 316px square with all chrome (badge, DigitalClock, name, mint progress, CTA) OVERLAID on the art (not below). Hover reveals the deeper detail.",
    spacing: "fixed w-[316px]; aspect-square; overlaid gradient scrims.",
    typography: "Name bold over art; countdown mono; mint progress + price.",
    colors: "Tier tone glow; overlay scrim; status accent.",
    hoverStates: "Hover reveals full detail overlay; heart via useCollectionHeart; CTA by status; share menu.",
    metricPlacement: "◆♥ overlaid; badge + clock top; CTA bottom; share menu.",
    note: "Mounts standalone with demo:true.",
  },
  {
    id: "trending-cue-card",
    label: "TrendingCueCard",
    category: "Marketplace",
    aspectRatio: "media 1:1 (168×168); fixed w-[168px]; ~168 × 220 total",
    layout:
      "Compact 168px trending collection cue: big centered glyph (text-[42px], never bannerUrl) as art, rank badge, name + creator below. Metrics sheet is hover-revealed.",
    spacing: "fixed w-[168px]; aspect-square glyph art; name/creator rows below.",
    typography: "Glyph 42px; name small-bold; creator tiny; rank numeral.",
    colors: "Tier tone; rank accent; hover metrics ink.",
    hoverStates: "Hover reveals metrics sheet; heart via useCollectionHeart; share menu.",
    metricPlacement: "Rank badge; ◆♥ on hover sheet; creator below.",
    note: "ORPHAN: defined but mounted nowhere in the app — included here so the design is still reviewed. Requires a `rank` prop.",
  },
];

/** Fast id → base spec lookup. */
export const reviewCardBaseSpecById: Record<string, BaseCardSpec> =
  Object.fromEntries(reviewCardBaseSpecs.map((s) => [s.id, s]));
