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

export type ReviewCategory =
  | "Timeline"
  | "Marketplace"
  | "Launchpad"
  | "Streams"
  | "LiveRoom"
  | "Portfolio"
  | "Other";
export type ReviewStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "removed"
  | "needs-redesign";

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
  /** Shared reviewer comment — required for "removed" and "needs-redesign",
   *  optional for "rejected". Approvals carry none. */
  comment?: string;
  /** @deprecated superseded by `comment`; kept so pre-existing localStorage /
   *  registry entries written before the shared-comment refactor still read. */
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
  /** Where this variant actually appears in the app — the REAL mount
   *  site(s) (grep-verified), plus any dev preview route that shows it
   *  live. Surfaced in the tool's "WHERE IT APPEARS" panel. */
  context: string;
  /** Render / mounting caveat surfaced in the tool (needs-context, orphan…). */
  note?: string;
}

export const reviewCardBaseSpecs: BaseCardSpec[] = [
  // ── Timeline / cuecards family ──────────────────────────────────────
  {
    id: "creator-token-cue-card",
    context: "Sigma Terminal -> Creators tab, responsive cue-card grid (CreatorTokensView, tokens-only); also the Docking Station -> Tokens module (2-up dense) and the Launchpad Creator Tokens page. Live: /trenches-preview (Terminal Creators tab).",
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
    context: "Launchpad -> Pre-Sales page grid (PreSalesView), Sigma Terminal -> Pre-Sales tab (TerminalQCardGrid), and the Docking Station -> Presales module (presales-only page separation). Live: /trenches-preview (Pre-Sales tab).",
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
    id: "presale-timeline-embed",
    context: "For You timeline -> a Sigma Pre-Sale shared/embedded in a post (the user's @earlybird screenshot). This seven-seg PreSaleCueCard grammar is what the Launchpad Pre-Sales grid / Terminal Pre-Sales tab / Docking Station Presales module render today; the timeline itself currently renders a shared launch via PostCard->LaunchCueCard compact (progress-bar chrome, not the 7-seg LCD). Live today: /trenches-preview (Pre-Sales grid). Design target: /foryou-preview.",
    label: "PreSaleCueCard — timeline embed (shared in a post)",
    category: "Timeline",
    aspectRatio: "art 1:1 (aspect-square w-full); card ~224px wide, art + content-below",
    layout:
      "The pre-sale cue card as it reads in the user's For You screenshot — the SAME cuecards-family PreSaleCueCard grammar (borderless square art, blue PRESALE pill top-right, NO spark, ★ bottom-right), with the hero line 'raised / target SOL RAISED' and a right-aligned blue 7-seg fill-% LCD, a creator row, and the ◆/♥ reactions row + ⋮ menu. Mounted with the screenshot's exact reference: Anchor Harbor / $ANCR, 312 / 500 SOL, 62%, @harbormaster, ♥1.9K ◆3.2K.",
    spacing: "card ~224px; art aspect-square; hero raise line mt-[7px]; creator row mt-[9px]; reactions mt-2.5.",
    typography:
      "$ANCR bold; 'Anchor Harbor' title 15px; '312 / 500 SOL RAISED' 17px extrabold tabular-nums; 62% on the blue 7-seg LCD (CueBondLCD, LCD_BLUE); @harbormaster small.",
    colors: "hue 160 'rings' motif art; blue fill-% LCD (LCD_BLUE) + blue GLOW; PRESALE pill blue dot; green matrix chrome.",
    hoverStates: "Hover-lift; ⋮ lazy-arm menu (share/quote-post the presale); ★ favorite toggle; heart reward FX (DiamondRewardsProvider).",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT (CueCardReactions); PRESALE pill top-right; ★ star bottom-right; ⋮ menu on the title row.",
    note: "The presale from the user's screenshot (For You post by @earlybird sharing the Anchor Harbor presale). IMPORTANT render-path finding: the timeline does NOT currently mount this seven-seg PreSaleCueCard — a *shared launch* in a post renders through PostCard→LaunchCueCard `compact` (full-bleed art + blue Presale pill + a linear raise progress bar, NO 7-seg LCD; see post-embed-token / discovery-token-bubble), and DiscoveryCard has token/market/space kinds only (no presale branch). This exact PreSaleCueCard grammar is what the Launchpad Pre-Sales grid / Sigma Terminal Pre-Sales tab / Docking Station Presales module render (see presale-cue-card). Catalogued here — distinct from presale-cue-card (which uses FAKE_SIGMA_LAUNCHES[3]) — because the user's screenshot pins the ANCR seed to a TIMELINE post surface. Mounted with a hand-built PresaleCueCardVM (ANCR seed values from lib/cuecards/seeds.ts).",
  },
  {
    id: "prediction-market-cue-card",
    context: "Predictions page grid (MarketsView / PredictionMarketsPageLayout), Sigma Terminal -> Predictions tab, and the Docking Station -> Predictions module. Live: /trenches-preview (Predictions tab).",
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
    context: "Sigma Terminal trending rail above the board -> the Dex-Boost carousel (DexBoostRail) + TrendingCueRail. Live: /trenches-preview, /rail-preview.",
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
    context: "Sigma Terminal -> DEX board (TerminalBoard) -> the 3-column quick-trade token list. Live: /trenches-preview.",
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
    context: "Docking Station -> Live Tokens module (LiveTokensModule) -> the dense rows sized for the 520px dock column. Live: dock (Live Tokens module).",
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
    context: "For You timeline -> Live Spaces grid (LiveSpacesGrid in FeedTabs) and the Docking Station -> Live Spaces module; also the Launchpad live rail. Live: /foryou-preview.",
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
    context: "For You / profile timeline -> a token shared as a quote-post or repost, embedded in a PostCard (quotedLaunch -> LaunchCueCard compact). Live: /foryou-preview.",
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
    context: "For You / profile timeline -> a prediction market shared as a quote-post/repost, embedded in a PostCard (quotedMarket -> LivePredictionCard compact). Live: /foryou-preview.",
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
  {
    id: "discovery-token-bubble",
    context: "For You timeline -> an algorithmic Discover token injection (DiscoveryCard, kind:token) the ranked feed splices between organic posts. Live: /foryou-preview.",
    label: "DiscoveryCard token (For You compact bubble)",
    category: "Timeline",
    aspectRatio: "full-bleed feed row; h-[280px] compact LaunchCueCard frame + engagement row; target container ~600px",
    layout:
      "The For You TIMELINE discovery injection for a token (NOT a user quote-post): a full-width feed row (border-b, px-4 py-3) tagged with a muted ▲ Compass 'DISCOVER' eyebrow, then a compact LaunchCueCard inside an h-[280px] rounded-2xl bordered frame, with a MarketEngagementRow (hideReply, max-w-md) beneath. Rendered by the local DiscoveryCard (FeedTabs) for server-served FeedItem kind:'token'.",
    spacing:
      "border-b border-ink-600 row; px-4 py-3; DISCOVER eyebrow mb-2; h-[280px] cue frame; mt-1 gap to engagement row (max-w-md).",
    typography:
      "'DISCOVER' eyebrow 11px bold uppercase tracking-wider ink-400; compact cue ticker text-[16px] (vs 19px full); engagement counts small.",
    colors: "border-ink-600 row divider; border-ink-700 cue frame; ink-400 eyebrow; cue-card matrix chrome; ink engagement icons.",
    hoverStates: "Compact cue-card internal hovers (hover-lift, ⋮ menu, ★); engagement row buttons (repost/heart/bookmark/share).",
    metricPlacement:
      "DISCOVER eyebrow top; cue card carries its own ◆ diamonds LEFT / ♥ hearts RIGHT; MarketEngagementRow below (reply hidden / repost / heart / bookmark / share).",
    note: "Mounts the REAL exported DiscoveryCard with a kind:'token' FeedItem (FAKE_SIGMA_LAUNCHES[0]). SAME inner compact LaunchCueCard as post-embed-token, but a DISTINCT surface: the algorithmic For You Discover injection (Compass eyebrow + full feed-row chrome), not a PostCard quote embed. MarketEngagementRow builds a supabase browser client (guarded; needs NEXT_PUBLIC_SUPABASE_* via symlinked .env).",
  },
  {
    id: "discovery-market-bubble",
    context: "For You timeline -> an algorithmic Discover prediction-market injection (DiscoveryCard, kind:market). Live: /foryou-preview.",
    label: "DiscoveryCard market (For You compact bubble)",
    category: "Timeline",
    aspectRatio: "full-bleed feed row; auto-height compact LivePredictionCard frame + engagement row; target container ~600px",
    layout:
      "The For You TIMELINE discovery injection for a prediction market: a full-width feed row (border-b, px-4 py-3) with the ▲ Compass 'DISCOVER' eyebrow, a compact LivePredictionCard inside a rounded-2xl bordered frame (auto-height, h-[210px] hero), and a MarketEngagementRow (hideReply, max-w-md) beneath. Rendered by DiscoveryCard (FeedTabs) for FeedItem kind:'market'.",
    spacing:
      "border-b border-ink-600 row; px-4 py-3; DISCOVER eyebrow mb-2; compact card gap-2.5 p-2.5; h-[210px] hero; mt-1 gap to engagement row (max-w-md).",
    typography:
      "'DISCOVER' eyebrow 11px bold uppercase; compact question text-[14px] line-clamp-2; odds %; volume + ends small caps.",
    colors: "border-ink-600 divider; border-ink-700 frame; ink-400 eyebrow; YES/NO odds tints; ink engagement icons.",
    hoverStates: "Compact odds tiles; YES/NO tap → bet intent; ⋮ menu; engagement row buttons.",
    metricPlacement:
      "DISCOVER eyebrow top; prediction card carries odds + volume + ♥/◆ footer; MarketEngagementRow below (repost/heart/bookmark/share).",
    note: "Mounts the REAL exported DiscoveryCard with a kind:'market' FeedItem (PHASE2 DEMO_MARKET). SAME inner compact LivePredictionCard as post-embed-market, DISTINCT surface (Discover injection vs quote embed). LivePredictionCard uses useEscrow/useSigmaWallet stubs (no Privy). Supabase as above.",
  },
  {
    id: "clip-thumb-card",
    context: "For You -> Clips tab -> the poster-thumbnail grid tile (ClipThumbCard in FeedTabs) that opens the ClipViewerModal reel. Live: /foryou-preview (Clips tab).",
    label: "ClipThumbCard (For You Clips bubble)",
    category: "Timeline",
    aspectRatio: "portrait 3:4 (aspect-[3/4]); w-full grid tile in a 2-up / 3-up clips grid",
    layout:
      "The Clips-tab timeline thumbnail bubble: a full-tile <button> with a static poster <video> (preload='metadata', muted, NO autoplay, pointer-events-none) filling the tile, a bottom scrim, a centered circular play glyph, and an author row + 2-line caption overlaid bottom-left. Click opens the ClipViewerModal reel (never plays inline).",
    spacing: "aspect-[3/4] tile; rounded-2xl border-ink-600; play glyph 48px centered; author/caption inset left-3 right-3 bottom-3; grid gap-3.",
    typography: "@author 11px ink-200 truncate; caption 13px font-semibold white line-clamp-2 drop-shadow.",
    colors: "bg-ink-900 tile; border-ink-600 → hover:border-white; bottom black/85→transparent scrim; play glyph black/55 backdrop-blur, white ring on hover black/80.",
    hoverStates: "Whole-tile hover brightens border to white + darkens play glyph bg; click → onOpen (ClipViewerModal reel).",
    metricPlacement: "Play glyph center; @author + caption overlay bottom-left (a poster bubble — no heart/diamond metrics on the tile itself).",
    note: "Mounts the REAL exported ClipThumbCard with a VIDEO PostCardData (MOCK_TRENDING_POSTS[2], id p_tr_3) + no-op onOpen. Returns null if the post has no video media (seed does).",
  },
  {
    id: "pool-engagement-row",
    context: "Launchpad -> Liquidity Pools view (LiquiditySection) -> the heart/diamond metric strip on every pool table row + pool cue card. Live: Launchpad Pools tab.",
    label: "PoolEngagementRow (pool repost metric strip)",
    category: "Timeline",
    aspectRatio: "inline flex row; auto width; ~1 line tall; target container ~220px",
    layout:
      "The r36/r37 engagement strip shared by every liquidity-pool surface (Pools-tab table rows + Pools grid cue cards): a horizontal flex (gap-2) of a ♥ heart button + a ◆ diamond counter. The r36 ⇄ Post/Undo repost toggle was REMOVED (r37 item 4) — reposting now lives ONLY in the standardized ⋮ PoolItemMenu mounted to the RIGHT of the ＋ Add button (a sibling dropdown, not part of this strip).",
    spacing:
      "flex items-center gap-2; heart+count and diamond+count each gap-1; text-[11px]; no chip/plate padding (borderless idiom).",
    typography:
      "font-extrabold tabular-nums text-[11px]; sigma-count-pop keyed on count change; Heart glyph 12px, DiamondGlyph 11px.",
    colors:
      "♥ rose-300 (rose-200 when hearted); ◆ green-300 with a glowing DiamondGlyph; fully borderless (the old r-bubble/chip plate is gone).",
    hoverStates:
      "♥ hover:text-rose-200 + active:scale-90 + scale-110 fill when hearted; tap = once-per-hour heart that fires the app-standard reward sequence (heart floats up, diamond burst, one diamond FLIES to THIS row's ◆ counter via the DiamondRewards bus). Needs DiamondRewardsProvider (the tool wraps everything in it).",
    metricPlacement:
      "♥ hearts LEFT, ◆ diamonds RIGHT — a heart mints a diamond (the cue-card economy). The repost affordance is intentionally NOT on this strip; it's the sibling ⋮ PoolItemMenu.",
    note: "The r36 REPOST + ♥ + ◆ pool strip the user wanted reviewable. Mounted with poolId 'review-pool-BONK' + a buildRepost stub returning a mock RepostPayload from FAKE_SIGMA_LAUNCHES[0]. Counts come from usePoolEngagement/seedHearts/seedDiamonds (deterministic seed-by-poolId, localStorage-backed). Category = Timeline (chose not to add a new 'Repost' category — the tool cycles linearly, category is only a chip label). The actual repost/quote actions live in the ⋮ PoolItemMenu (a pure dropdown, excluded like the other menus).",
  },
  {
    id: "gated-content-wall",
    context: "For You / profile timeline -> the locked stand-in a PostCard renders for a redacted subscriber-only post (GatedContentWall). Live: /foryou-preview (when a gated post is present).",
    label: "GatedContentWall (subscriber-locked post)",
    category: "Timeline",
    aspectRatio: "w-full; h-[120px] (no media) or h-[220px] (has media); target container ~560px",
    layout:
      "The locked-content stand-in for redacted subscriber-only timeline posts: a blurred green-on-ink shimmer layer (bg-gradient blur-2xl scale-110 + black/45 backdrop-blur) sized like content, with a centered lock disc, a 'Subscribers only · $X/mo' line, and a 'Subscribe to @handle' pill. Body/media were stripped SERVER-side — this is presentation, not security.",
    spacing:
      "mt-2 rounded-2xl border border-green-500/25 overflow-hidden; h-[120px] (text) / h-[220px] (media); relative content is a centered flex-col gap-2 px-4.",
    typography:
      "'Subscribers only' text-[13px] font-extrabold white; price green-300; Subscribe pill text-[12px] font-extrabold.",
    colors:
      "green-500/25 border; green-500/20→green-400/10 shimmer gradient; green-400/10 lock disc w/ green-300 Lock; green-500 (hover green-400) Subscribe pill, black text.",
    hoverStates:
      "Subscribe pill hover:bg-green-400 + active:scale-[0.97] → opens CreatorSubscribeModal (item-2 USDC checkout). The wall stops the row's open-post click-through — its only action is Subscribe.",
    metricPlacement:
      "Lock disc + copy + Subscribe CTA centered (a locked bubble — no heart/diamond metrics on the wall itself; the PostCard engagement bar stays live below it).",
    note: "Local fn in PostCard.tsx (exported for review). Mounted with a mock gated PostCardData (gate.priceUsd 9, one image → the taller h-[220px] variant). CreatorSubscribeModal mounts closed.",
  },
  {
    id: "live-space-overlay-ended",
    context: "For You / profile timeline -> a linked live space in its ENDED state, embedded in a PostCard (post.stream) via LiveSpaceCardOverlay; also the profile page. Live: /foryou-preview / profile.",
    label: "LiveSpaceCardOverlay — ENDED (past-space recording card)",
    category: "Timeline",
    aspectRatio: "w-full aspect-[16/9] min-h-[240px]; target container ~560px",
    layout:
      "The timeline live-space embed (post.stream) in its ENDED state: the big 16:9 recording card, rendered THROUGH LiveCardWrapper. 'ENDED' pill top-left, large text-4xl title, a Headphones 'Tuned In' total pill top-right (demo-mode only), host avatar + @handle + 'Host' badge bottom-left, and a 'Clip' button bottom-right when a recording exists. Whole card links to the recording.",
    spacing:
      "px-7 py-6; gradient veil over the background graphic; rounded-2xl border-ink-600; hover:border-white; between-rows justify-between.",
    typography:
      "title text-xl lg:text-4xl font-extrabold tracking-tight; ENDED pill 10px extrabold; Tuned In count tabular-nums; @handle text-sm font-semibold.",
    colors:
      "ink surface + black/30→black/85 gradient veil; muted ENDED pill (ink-700/90 border-ink-500 ink-200); white title drop-shadow; Host badge white/10.",
    hoverStates:
      "hover:border-white; 'Clip' button (stops propagation + preventDefault, opens its own ClipViewerModal); whole-card Link → recording (click-guarded by the tool).",
    metricPlacement:
      "ENDED pill top-left + 'Tuned In' count top-right; host row bottom-left; Clip button bottom-right.",
    note: "Local fn in PostCard.tsx (exported). Mounted with a mock ENDED LinkedStream (recordingUrl set, one host). This is the surface LiveCardWrapper actually produces in production — the overlay's LIVE state instead delegates to the already-catalogued LiveSpaceCard (see live-space-card). The 'Tuned In' chip is omitted unless NEXT_PUBLIC_DEMO_MODE=1 (tunedInTotal falls to null).",
  },
  {
    id: "live-space-overlay-scheduled",
    context: "For You / profile timeline -> a linked live space in its SCHEDULED (upcoming) state, embedded in a PostCard via LiveSpaceCardOverlay. Live: /foryou-preview / profile.",
    label: "LiveSpaceCardOverlay — SCHEDULED (upcoming space card)",
    category: "Timeline",
    aspectRatio: "w-full; min-h-[200px] compact; target container ~560px",
    layout:
      "The timeline live-space embed in its SCHEDULED state: a compact 'Upcoming' card (NOT the big 16:9 card — this branch is a plain Link, not LiveCardWrapper). 'Upcoming' pill, title, host avatar + name, a Calendar 'Today · 7 PM EDT' schedule label, and the primary Set-Reminder toggle.",
    spacing:
      "px-6 py-7 min-h-[200px] flex-col gap-5; rounded-2xl border-ink-600; hover:border-white; gradient veil.",
    typography:
      "title text-lg font-bold; Upcoming pill 10px extrabold; schedule label text-sm font-semibold; host name text-sm.",
    colors:
      "ink surface + gradient veil; ink-600 Upcoming pill (ink-200); Calendar + label white/90; green primary Set-Reminder button.",
    hoverStates:
      "hover:border-white; ReminderToggleButton (POSTs to set a reminder on click — resting state shown); whole-card Link (click-guarded).",
    metricPlacement:
      "Upcoming pill top; host row middle (no listeners yet); schedule label + Set-Reminder button on the bottom row.",
    note: "Local fn in PostCard.tsx (exported). Mounted with a mock SCHEDULED LinkedStream (scheduledFor ~2h out, one host). The overlay's LIVE state delegates to the catalogued LiveSpaceCard; ENDED is the sibling live-space-overlay-ended entry.",
  },
  {
    id: "live-card-wrapper",
    context: "Internal shell behind the timeline live/ended space card (PostCard -> LiveCardWrapper) -> not mounted on its own; isolated here to review its per-viewMode overlay strategy.",
    label: "LiveCardWrapper (live/ended card shell)",
    category: "Timeline",
    aspectRatio: "w-full aspect-[16/9] min-h-[240px]; target container ~560px",
    layout:
      "The wrapper primitive behind the LIVE/ENDED big card: a whole-card Link that paints the background graphic and picks a per-viewMode overlay strategy — AUDIO = graphic only, STAGE/PODCAST = lazy HostCameraPreview (IntersectionObserver-gated), TRADE = a low-opacity ChartPlaceholder sparkline. The gradient veil + card content are supplied as children by LiveSpaceCardOverlay.",
    spacing:
      "className-driven (aspect-[16/9] min-h-[240px] rounded-2xl border-ink-600 hover:border-white); background cover; overlays absolute inset.",
    typography: "n/a — chrome-only shell; content typography comes from the children slot.",
    colors:
      "background image cover; ink-700→ink-900 fallback gradient; TRADE chart = dim green sparkline (ChartPlaceholder dim).",
    hoverStates:
      "hover:border-white (className); Link nav (click-guarded); camera preview mounts only when in-view for STAGE/PODCAST.",
    metricPlacement:
      "n/a — a background/overlay-strategy shell, not a metric card. Content (pills/host/counts) is slotted by the caller.",
    note: "Local fn in PostCard.tsx (exported). Isolated here with viewMode='TRADE' (its unique chart-overlay branch — no LiveKit connection) + a representative LIVE content child. The wrapper's REAL full production output (host row + Tuned In pill + Clip button) is shown by live-space-overlay-ended (viewMode AUDIO). STAGE/PODCAST would open a LiveKit connection, so this isolation entry uses TRADE.",
  },

  // ── Diamond Marketplace ─────────────────────────────────────────────
  {
    id: "diamond-bundle-card",
    context: "Diamond Marketplace -> market grid (DiamondsView) -> the tier-media bundle listing tiles. Live: /marketplace-preview.",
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
    context: "Diamond Marketplace landing -> trending diamonds rail (DiamondsMarketplaceLanding). Live: /diamonds-preview, /marketplace-preview.",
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
    context: "Diamond Marketplace -> Vault + Leaderboard -> the hover/click profile popover over a @handle (DiamondVault, DiamondLeaderboard). Live: /marketplace-preview.",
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
    context: "Diamond Marketplace -> Auctions tab grid (AuctionsView). Live: /marketplace-preview (Auctions tab).",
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
    context: "Diamond Marketplace -> Auctions tab -> the loot-box auction tiles (AuctionsView, kind LOOT_BOX). Live: /marketplace-preview (Auctions tab).",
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
    context: "Diamond Marketplace -> Collections launchpad grid (CollectionsPreview / collections view). Live: /collections-preview.",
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
    context: "Diamond Marketplace landing -> featured minting collection (DiamondsMarketplaceLanding). Live: /diamonds-preview.",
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
    context: "ORPHAN -> defined but mounted nowhere in the app today (no live surface). Reviewed here so the design stays on record.",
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

  // ── Launchpad ───────────────────────────────────────────────────────
  {
    id: "creator-token-card",
    context: "Launchpad -> DEX token list (DexTokenList) + the launch-modal presale drawer, always mounted in compact mode. Per review: flagged old concept, superseded by the cuecards CreatorTokenCueCard.",
    label: "CreatorTokenCard (launchpad, compact)",
    category: "Launchpad",
    aspectRatio: "art 1:1; compact card ~200–240px wide; art + content-below",
    layout:
      "The FULL launchpad token/presale card (DexTokenList + presale drawer). Procedural art on top, bonding-curve progress, ticker/MC below. Mounted `compact` here — the exact prop the two live call sites (DexTokenList, LaunchModalPresaleDrawer) pass.",
    spacing: "compact grid cell; internal gaps ~4–6px; hover-lift.",
    typography: "$TICKER bold; bonding % + MC numerals; @creator small.",
    colors: "Matrix-green forward; hue-tinted art; bonding LCD green when climbing.",
    hoverStates: "Whole-card hover-lift; ⋮ menu; ♥ heart; opens the launch detail modal.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; bonding progress; footerCta slot.",
    note: "Distinct from the cuecards/CreatorTokenCueCard — this is the launchpad-family card (bonding curve UI). Live usage is always `compact`.",
  },
  {
    id: "creator-token-card-dense",
    context: "Sigma Terminal -> Creators / Pre-Sales Q-card grid (TerminalQCardGrid) -> the transparent-surface dense variant. Live: /trenches-preview.",
    label: "CreatorTokenCard — dense (Terminal Q-card grid)",
    category: "Launchpad",
    aspectRatio: "art 1:1 (aspect-square, glyph fontSize 56 vs 96); shrunk card ~180–210px; art + content-below",
    layout:
      "The `dense` variant of the launchpad CreatorTokenCard — the shrunk Creator / Pre-Sale Q-card the Sigma Terminal grid renders. NO card surface (bg-transparent, blends into the page like pump.fun; the grid fades a surface in on hover) vs the solid bg-ink-800 of the default/compact. Square art with a smaller emoji glyph (56 vs 96), watchlist ★ top-LEFT and LIVE pill top-RIGHT (swapped from the non-dense corners).",
    spacing: "gap-2.5 p-2.5 (NOT the compact gap-2); aspect-square art; dense grid cell ~180–210px.",
    typography: "$TICKER bold; glyph 56px (vs 96 default); bonding % + MC numerals; @creator small.",
    colors: "bg-transparent (surface fades in on hover); matrix-green forward; hue-tinted art; bonding LCD green when climbing.",
    hoverStates: "Grid wrapper fades a surface + media wash in on hover; whole-card hover-lift; ⋮ menu; ♥ heart; opens the launch detail modal.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; ★ star top-LEFT, LIVE pill top-RIGHT (dense corner swap); bonding progress.",
    note: "Prop-variant of the already-catalogued creator-token-card (which mounts `compact`). Mounted here with `dense` (no `compact`) — the exact prop the Terminal Creators/Pre-Sales Q-card grid passes. Distinct visual: transparent surface, smaller glyph, swapped ★/LIVE corners.",
  },
  {
    id: "live-prediction-card-dense",
    context: "Launch-modal Presale drawer -> the 2-up market grid (LaunchModalPresaleDrawer) -> the tightest compact+dense market tile.",
    label: "LivePredictionCard — compact+dense (small-surface tile)",
    category: "Launchpad",
    aspectRatio: "art 5:3 (aspect-[5/3] vs h-[210px] in plain compact); 2-up grid tile ~half-drawer width",
    layout:
      "The tightest LivePredictionCard state — `compact` AND `dense` — used in the live Presale drawer's 2-column market grid (matching CreatorTokenCard compact's 5:3 hero so tokens + markets share hero proportions side by side). Same compact question/odds/footer body as post-embed-market but with a 5:3 aspect banner and tighter gap-1.5 p-2 padding. YES/NO taps route through onBetIntent (drawer transforms in place instead of opening the internal bet modal).",
    spacing: "gap-1.5 p-2 (vs gap-2.5 p-2.5 in plain compact); aspect-[5/3] hero (vs h-[210px]); 2-up grid gap-3.",
    typography: "Question text-[14px] line-clamp-2; odds %; volume + ends small caps (compact footer).",
    colors: "bg-ink-800 surface; YES/NO odds tints; blue pin ring when pinned.",
    hoverStates: "Grid tile hover-lift (parent); YES/NO tap → onBetIntent; ⋮ menu.",
    metricPlacement: "Compact odds tiles; volume · time-left · ♥ hearts · ◆ diamonds footer; NO internal bet modal (onBetIntent intercepts).",
    note: "Prop-variant of the already-catalogued live-prediction-card / post-embed-market. Mounted with `compact dense` — the exact props LaunchModalPresaleDrawer's 2-up grid passes. Distinct visual: 5:3 banner + tighter padding.",
  },
  {
    id: "launch-cue-card",
    context: "The full (non-compact) LaunchCueCard. Every live mount passes compact (the timeline PostCard / Discovery embeds); the standalone full card is reviewed here for completeness.",
    label: "LaunchCueCard (standalone)",
    category: "Launchpad",
    aspectRatio: "art 1:1; ~240–280px wide standalone; art + content-below",
    layout:
      "The launch cue card as it renders on its own (not the compact PostCard embed). Borderless art, ticker, price/bond band below. The `compact` variant is the timeline embed already catalogued as post-embed-token; THIS entry reviews the full standalone form.",
    spacing: "standalone width; hover-lift; internal cue gaps.",
    typography: "$TICKER bold; price/MC; @creator.",
    colors: "Cue-card matrix chrome; hue-tinted art.",
    hoverStates: "Hover-lift; ⋮ menu; ♥ heart; ★ star.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; ⋮ + ★ overlays.",
    note: "Every live usage passes `compact`; the full (non-compact) card is reviewed here for completeness.",
  },
  {
    id: "live-prediction-card",
    context: "Predictions page -> the full market card (PredictionMarketsPageLayout / MarketViewV2). Live: predictions page.",
    label: "LivePredictionCard (standalone)",
    category: "Launchpad",
    aspectRatio: "auto-height market card; ~340–380px wide standalone",
    layout:
      "The full prediction-market card used on the predictions page (PredictionMarketsPageLayout) — question, YES/NO odds bars, volume, ends label, paper-trade controls. The `compact` embed is catalogued as post-embed-market; this reviews the standalone full card.",
    spacing: "standalone width; stacked rows; odds bar full-width.",
    typography: "Question weight; odds %; volume + ends small caps.",
    colors: "YES green / NO rose odds tints; ink surface.",
    hoverStates: "YES/NO tap → bet intent; ⋮ menu; pin toggle.",
    metricPlacement: "Odds bars primary; volume + ends; ♥ + engagement; pin.",
    note: "Mounts without Privy (useEscrow/useSigmaWallet are non-null stubs). Reuses the demo market from PHASE2_DEMO_QCARDS.",
  },
  {
    id: "liquidity-repost-card",
    context: "For You / profile timeline -> the feed card an add-liquidity repost/quote produces (posted from LiquiditySection; localStorage-backed in prod).",
    label: "LiquidityRepostCard",
    category: "Launchpad",
    aspectRatio: "w-full feed row; auto height; target container ~460px",
    layout:
      "Timeline feed card for a liquidity-add repost/quote: emoji/image + $TICKER header, pool stats (TVL, APR, 24h volume, fee bps), optional quote note. Rendered when a user reposts adding liquidity to a pool.",
    spacing: "rounded-2xl border; padded stat grid; note block.",
    typography: "$TICKER bold; stat numerals tabular; note body.",
    colors: "Ink surface; green APR/positive stats; fee-tier chip.",
    hoverStates: "Card hover; ⋮ remove (removeLiquidityRepost); pool link.",
    metricPlacement: "Pool stats grid (TVL/APR/Vol/fee); quote note below header.",
    note: "No dedicated seed exists (reads localStorage in prod) — mounted with a mock LiquidityRepost built from an existing launch ticker.",
  },
  {
    id: "pump-max-card",
    context: "Pump.Max feed (/pump-max, MaxFeed). Per review: flagged old concept / removed.",
    label: "PumpMaxCard",
    category: "Launchpad",
    aspectRatio: "w-full feed card; ~360–400px wide",
    layout:
      "Pump.Max feed card: hero art with LIVE pill + market-stats overlay (cap/ATH/24h) on graduated launches, raise progress bar, Rocket FAB, host-only Pin/Overlay buttons. Full pump.fun-style launch card.",
    spacing: "hero art; overlaid chrome; progress bar; FAB bottom-right.",
    typography: "$TICKER bold; raise x/60 SOL; market-stats numerals.",
    colors: "Green LIVE + Buy CTA; violet Rocket FAB; hue art.",
    hoverStates: "Rocket FAB → create/presale; Pin/Overlay host toggles; buy CTA.",
    metricPlacement: "Market-stats pill overlay; raise progress; Rocket FAB; Pin/Overlay top-right.",
    note: "Mounted with FAKE_PUMP_MAX[0] (the graduated 'Vibing Pepe' marquee). Host-only toggles omitted (no onTogglePin passed) → no host UI.",
  },
  {
    id: "tv2-profile-hover-card",
    context: "Trade View V2 + Sigma Terminal token rows -> the profile popover on @handle hover (TradeViewV2, TerminalTokenRow). Live: /trenches-preview.",
    label: "Tv2ProfileHoverCard (trade-view v2)",
    category: "Launchpad",
    aspectRatio: "fixed 300px wide popover card (~200–240px tall)",
    layout:
      "X-style creator/holder profile card surfaced on @handle hover in TradeViewV2 (and the holder modal): banner, square-rounded framed avatar, name + BLUE @handle + badges, follower/following counts, wallet address, Follow toggle.",
    spacing: "w-[300px]; 74px banner; p-3 body; full-width Follow button.",
    typography: "Name bold; @handle blue; follower/following numerals; wallet mono.",
    colors: "Dark #151815 surface; green Follow pill; blue @handle.",
    hoverStates: "Follow toggle (local demo state unless `follow` passed).",
    metricPlacement: "Follower/following counts; wallet; badges by handle; Follow CTA.",
    note: "Renders standalone given a `p: Tv2Profile` (no Tv2 context needed) — mounted directly as the resting popover with a mock profile.",
  },

  // ── Streams ─────────────────────────────────────────────────────────
  {
    id: "live-card",
    context: "/streams page -> live grid (StreamsView) -> the 16:9 live-stream card. Live: /streams.",
    label: "LiveCard (streams grid)",
    category: "Streams",
    aspectRatio: "art 16:9; w-full; target container ~320px",
    layout:
      "The /streams grid live-stream card: 16:9 cover (VIDEO plays inline / AUDIO shows graphic) with LIVE badge + host + viewer count overlaid, title + host row + token chip (token lives) below, reactions row.",
    spacing: "aspect-[16/9] media; info block padded; reactions row.",
    typography: "Title truncated; host displayName; viewer count; ticker chip.",
    colors: "Ink surface; red LIVE badge; green token/market chip.",
    hoverStates: "Card click → onOpen (room); ⋮ LiveCardMenu share; ♥ reactions.",
    metricPlacement: "LIVE + viewers overlay; ◆ + ♥ in reactions row; ⋮ menu.",
    note: "Mounted with a LiveStreamCardVM mapped from FAKE_LIVE_SPACES[0] (same mapping livePageData uses).",
  },
  {
    id: "clip-card",
    context: "/streams page -> trending clips grid (StreamsView). Live: /streams.",
    label: "ClipCard (streams grid)",
    category: "Streams",
    aspectRatio: "portrait clip poster (~9:16 thumb); fixed grid tile",
    layout:
      "Trending-clips tile: poster thumbnail (plays the clip muted on hover with a sound toggle), duration/view badge, author row below.",
    spacing: "portrait poster; author row below; view count chip.",
    typography: "Title clamp; view count; @author small.",
    colors: "Ink surface; poster gradient fallback; play glyph.",
    hoverStates: "Hover plays muted preview + sound toggle; author link.",
    metricPlacement: "Views + duration overlay; @author below.",
    note: "Mounted with a ClipCardVM mapped from MOCK_CLIPS[0].",
  },
  {
    id: "replay-card",
    context: "/streams page -> replays grid (StreamsView) + ReplayModal; also the Diamond Vault. Live: /streams.",
    label: "ReplayCard (streams grid)",
    category: "Streams",
    aspectRatio: "art 16:9; w-full; target container ~320px",
    layout:
      "Past-stream replay card: 16:9 cover with REPLAY badge + duration, title + host row below, 'tuned in' total, reactions row. Card click opens the recording / clip editor.",
    spacing: "aspect-[16/9] media; info block; reactions row.",
    typography: "Title; host displayName; tuned-in total; duration badge.",
    colors: "Ink surface; muted REPLAY badge (vs red LIVE); gold host check.",
    hoverStates: "Card click → recording; ⋮ share; ♥ reactions.",
    metricPlacement: "REPLAY + duration overlay; ◆ + ♥ reactions; tuned-in count.",
    note: "Mounted with a ReplayCardVM mapped from FAKE_ENDED_SPACES[0].",
  },

  // ── LiveRoom ────────────────────────────────────────────────────────
  {
    id: "decks-token-card",
    context: "Live Room -> Decks (DEX) drawer token cue card (DecksDrawer). Live: /liveroom-v2-preview.",
    label: "DecksDrawer TokenCard (live-room DEX)",
    category: "LiveRoom",
    aspectRatio: "art 1:1; dense ~180–210px cue tile; art + content-below",
    layout:
      "The token cue card inside the live-room Decks (DEX) drawer. Cue-card grammar (procedural art + ticker + bonding LCD), tone green (token) or blue (presale). Card click → onOpen(Subject) opens the in-drawer trade ticket; ⋮ → onMenu(rect).",
    spacing: "dense cue tile; tight internal gaps; y-snap band context.",
    typography: "$TICKER bold; bonding % LCD; MC ticker.",
    colors: "tone green (142 hue) / blue (168 hue) matrix art; bonding LCD.",
    hoverStates: "Card focus/click opens the trade ticket; ⋮ menu; ♥ / YES-NO nested buttons stop propagation.",
    metricPlacement: "◆ diamonds LEFT, ♥ hearts RIGHT; ⋮ menu; bonding progress.",
    note: "Exported TokenCard from the 3k-line DecksDrawer — mounted standalone with FAKE_SIGMA_LAUNCHES[0], tone green, no-op onOpen/onMenu.",
  },
  {
    id: "pinned-token-card",
    context: "Live Room / Launch Detail modal -> pinned items bar (PinnedItemsBar, LaunchDetailModal) -> the host-pinned token slide. Live: /liveroom-v2-preview.",
    label: "PinnedTokenCard (pinned bar)",
    category: "LiveRoom",
    aspectRatio: "w-full pinned slide; fixed PINNED_SLIDE_H; target ~300px",
    layout:
      "The token card in the modal/live-room pinned area: image/emoji + $TICKER + name on the left, market cap + 24h change + sparkline, footnote, ⋯ ItemActionsMenu. Card body click → onActivate (DEX swap).",
    spacing: "PINNED_SLIDE_H row; px-3 gap-2.5; border-2 (green up / rose down).",
    typography: "$TICKER bold; MC + 24h numerals; footnote tiny.",
    colors: "black/80 blur surface; green up / rose down border + spark.",
    hoverStates: "Body click → onActivate; ⋯ menu (actions) stops propagation.",
    metricPlacement: "MC + 24h + sparkline; ⋯ actions menu; footnote.",
    note: "Mounted with an inline mock (emoji/ticker/MC/change/series) + a single ItemAction. Renders w-full → mounted at ~300px.",
  },
  {
    id: "agent-pinned-bubble",
    context: "Live Room / Launch Detail modal -> pinned items bar (PinnedItemsBar) -> the $TICKER Agent status pill. Live: /liveroom-v2-preview.",
    label: "AgentPinnedBubble (pinned bar)",
    category: "LiveRoom",
    aspectRatio: "pill bubble; auto width; single row",
    layout:
      "A compact '$TICKER Agent' pill bubble in the pinned bar with a status dot (active/paused). Tapping routes to the agent surface.",
    spacing: "pill padding; status dot + label row.",
    typography: "'$TICKER Agent' bold; status label tiny.",
    colors: "green dot/glow when active; muted when paused.",
    hoverStates: "onClick routes; hover pill highlight.",
    metricPlacement: "Status dot + label only (a bubble, not a metric card).",
    note: "Simple bubble — mounted with ticker + status='active'.",
  },
  {
    id: "pinned-overlay-bubble",
    context: "Live Room -> the draggable pin chip overlaid on the video (PinnedItemsBar / LaunchDetailModal). Live: /liveroom-v2-preview.",
    label: "PinnedOverlayBubble (over-video pin)",
    category: "LiveRoom",
    aspectRatio: "floating chip; auto width; single row",
    layout:
      "The draggable floating pin chip overlaid on the live-room video: item label + close (✕). Host can drag to reposition; clicking the body (not the ✕) routes the item (token → DEX swap, Max answer → thread).",
    spacing: "chip padding; ✕ affordance right.",
    typography: "Item label; sublabel tiny.",
    colors: "translucent chip over video; ink text.",
    hoverStates: "Body click → onActivate; ✕ → onClose; host drag when draggable.",
    metricPlacement: "Label + ✕ (a positioning chip, not a metric card).",
    note: "Mounted with a mock PinnedItem (kind 'token') and no-op onClose; draggable off, resting position.",
  },

  // ── Portfolio ───────────────────────────────────────────────────────
  {
    id: "collectible-card",
    context: "/portfolio -> collectibles grid (PortfolioPanels) -> an owned diamond collectible tile. Live: /portfolio.",
    label: "CollectibleCard (portfolio grid)",
    category: "Portfolio",
    aspectRatio: "media 1:1 (aspect-square) + text row; grid tile ~200–240px",
    layout:
      "Diamond collectible tile in the portfolio grid: square tier-diamond video on top (TierDiamondVideo, gemSize 52), tier short-name + serial tag below.",
    spacing: "aspect-square media; px-3 py-2.5 detail row; rounded-2xl border.",
    typography: "Tier short-name bold (tier-colored); serial tag tabular tiny.",
    colors: "Tier tone gold/blue/green (rgb + cardBg); border tinted.",
    hoverStates: "hover -translate-y-0.5 lift; TierDiamondVideo plays.",
    metricPlacement: "Tier name + serial only (owned collectible, no market metrics).",
    note: "Mounted with tier 'gold', serial 142 (DiamondTier = gold|blue|green).",
  },

  // ── Other ───────────────────────────────────────────────────────────
  {
    id: "bounty-card",
    context: "Bag Work bounty board (/bagwork, BagWorkPageLayout). Live: /bagwork.",
    label: "BountyCard (Bag Work board)",
    category: "Other",
    aspectRatio: "w-full board card; auto height; target container ~380px",
    layout:
      "Bag Work bounty board card: graphic/featured-token header, title + description, reward chip, status pill (open/claimed/review/approved/done/expired/canceled), winner-slots, deadline, and status-driven action buttons (claim/submit/review/redeem…).",
    spacing: "rounded card; header art; body + deliverables; action row.",
    typography: "Title bold; reward amount; status pill; slot/deadline meta.",
    colors: "Status-tinted pills (green open, amber claimed, blue review, rose expired); ◆♥ counts.",
    hoverStates: "Card hover; action buttons → onAction(kind, bounty); busy state.",
    metricPlacement: "Reward chip; status pill; ♥ + ◆ counts; action buttons.",
    note: "Mounted with demoBounties(null).available[0]; onAction is a no-op.",
  },
  {
    id: "kpi-cue-card",
    context: "Founder / admin dashboard -> KPI row + Revenue inner tiles (admin page, KpiCueCard). No dedicated dev preview route.",
    label: "KpiCueCard (Founder dashboard KPI)",
    category: "Other",
    aspectRatio: "w-full KPI tile; auto height; target container ~260px",
    layout:
      "Premium textured KPI cue card (Founder Dashboard KPI row + Revenue inner tiles): gradient body with inset top rim-light, dimensional icon disc, label + big value + delta. Optional href makes it a clickable Link with focus ring.",
    spacing: "padded tile; icon disc left; value + delta stack.",
    typography: "Label small caps; value large bold; delta tinted.",
    colors: "Tone default/brand(green)/live(rose)/muted; rim-light highlight; halo shadow on hover.",
    hoverStates: "Hover composites brighter border + -3px lift + 1.015 scale + tone halo; clickable adds active scale-down + focus ring.",
    metricPlacement: "Icon + label + value + delta (a stat cue card, not a content card).",
    note: "Explicitly a 'cue card' by name/design (premium glass KPI). Mounted with an icon + demo KPI values, tone 'brand'.",
  },
  {
    id: "mobile-feed-card",
    context: "Mobile For You feed post card (MobileFeedCard). Per review: removed -> the For You feed uses the X/Twitter-style layout, not this Instagram-style card.",
    label: "MobileFeedCard (mobile For You)",
    category: "Timeline",
    aspectRatio: "w-full mobile post card; auto height; target container ~380px",
    layout:
      "The mobile-layout feed post card: author row, post text, media (image/video) block, engagement bar. The mobile counterpart of PostCard for the For You feed.",
    spacing: "full-width mobile card; media block; engagement row.",
    typography: "@author bold; body text; engagement counts small.",
    colors: "Ink surface; media frame; engagement icons.",
    hoverStates: "Media play; engagement buttons (reply/repost/heart/bookmark/share).",
    metricPlacement: "Engagement bar below media; author + timestamp header.",
    note: "Mounted with MOCK_FOR_YOU_POSTS[0] (existing PostCardData seed).",
  },
];

/** Fast id → base spec lookup. */
export const reviewCardBaseSpecById: Record<string, BaseCardSpec> =
  Object.fromEntries(reviewCardBaseSpecs.map((s) => [s.id, s]));
