"use client";

// DockSemiExpanded — the Docking Station's SEMI-EXPANDED partial trade
// view. Clicking a cue card on the Terminal's Creators / Pre-Sales /
// Predictions tabs doesn't navigate straight to the full V2 view — it
// extends the dock (if retracted) and populates it with one of these
// views via useDockUx().setDockOverride (AppShell CSS-hides the module
// stack while an override is set). The ⤢ Expand control is the second
// click — it lands on the full TradeView V2 / MarketViewV2 exactly
// where the card click used to go.
//
// Composition is pure REUSE of live components — nothing here forks a
// swap surface:
//   • token / presale — Tv2TokenProvider wrapping the V2 right column's
//     OWN TradePanel (the r29 rail recipe, relocated into the dock)
//     under a fused price/chart card built on the REAL Tv2Chart engine.
//   • market — PredictionPriceChart + InlineTrade (the market's REAL bet
//     ticket: AMM buy form, or the wallet-signed parimutuel sheet).
//
// ── Round 40 (item 15) — partial-view redesign ────────────────────────
// The dock shell is a fixed 520px (p-3 → ~496px of content) and only
// mounts at ≥1200px (DOCK_MIN_WIDTH_PX), so this view is a NARROW COLUMN, not a page. The
// v2 stack (identity bubble + 3 bordered stat boxes + control-less
// chart + panel) spent ~140px on chrome before the chart even started
// and gave the user no way to change the window. This pass:
//   1. Splits identity (a slim strip) from the PRICE HEADER, and fuses
//      the price header onto the chart card — the standard trading-UI
//      shape, and ~60px shorter than the old bubble.
//   2. Gives the chart a REAL range control (1D/5D/1M/3M/1Y — the same
//      windows the full V2 offers) driving the same useTv2Series chain.
//   3. Replaces the 3 bordered stat boxes with one hairline stat strip
//      under the candles (price · 24h vol · holders).
//   4. Labels the trade ticket and surfaces the ACTIVE SLIPPAGE next to
//      that label — read-only, from the same tradePresets store the
//      submit path reads via getActivePreset(). Previously the only
//      settings affordance inside the ticket was the gear, which opens
//      the *priority fee* modal, so "what slippage will this send with"
//      was invisible in the dock.
//   5. Pre-sales get their REAL raise progress in place of the chart —
//      a pre-sale has no indexed trades, so the old mount fell through
//      to the procedural demo series and drew invented candles for it.
//
// The trade-submission path is mounted, not forked: InlineTrade with the
// same props as before, and TradePanel with one registry-gated, dock-only
// prop (`stock`, 2026-11-25) for tokenized-stock buys through the intent
// rail; its Solana and Robinhood submit paths are unchanged.
//
// ── Round 41 — PRE-SALE + PREDICTION quality pass ─────────────────────
// Founder note: "Pre-Sales should use the blue theme with the spinning
// progress wheel showing fill status. Both Pre-Sales and Predictions
// should match the quality and layout of the old mapped designs,
// including the larger header graphic, icon row with hover states, and
// full information density at the bottom with no empty gap. Pull the
// header and icon treatment from the new expanded trading page."
//
// What that meant, measured (dock inner content box = 882px tall,
// 494px wide, at a 1680×1000 viewport):
//   • Creators — 819px tall, 63px of slack. That's the bar.
//   • Pre-Sales — 616px, 267px of dead space, AND a GREEN raise bar on a
//     surface whose colour story is blue everywhere else in the app.
//   • Predictions — 440px. HALF the dock was empty.
// So this pass rebuilds only those two:
//   1. DockHeroHeader — a real header GRAPHIC (banner band + overlapping
//      art tile + kicker chip) in place of the 44px-art identity strip,
//      with the icon row fused onto its base. (Round 41 left the
//      Creators/token path on the old strip; round 42 below moved it.)
//   2. The pre-sale raise readout is now the SHARED PresaleProgressRing
//      (extracted from LaunchDetailModal + SharedLaunchRightRail, which
//      each carried a private copy) in the pre-sale blue, sized up for
//      the dock. The sweeping stroke-dashoffset transition is the
//      "spinning" fill.
//   3. Both surfaces get a HeaderGridIcon row — the exact primitive the
//      new expanded trading page uses (HeaderActionRow), now exported
//      rather than copied — so the hover Popovers behave identically.
//   4. Dense bottoms built ONLY from data the surface already carries:
//      pre-sale facts off the launch row; top traders / recent bets /
//      engagement counters off the market payload the cue grid was
//      already handed. Nothing is derived to fill space — fields with no
//      honest source (a pre-sale's price / mcap / 24h volume are all
//      literally 0 pre-launch) are omitted, not invented.
//
// ── Round 42 — avatar paint order · link tiles · token parity ─────────
// Founder note: "fix the z-index on the avatar in the Predictions
// semi-expanded modal so it renders above other elements. Add the full
// creator icon row with website, smart contract, and related links, each
// with proper hover states. Apply the same header graphic, icon set, and
// hover treatment to the Token trading modal in the docking station."
//
// Three changes, all in this file:
//   1. The hero's art tile is `relative z-10`. It rides -mt-6 into the
//      band, the band is POSITIONED (relative) and the tile was STATIC,
//      and CSS paints positioned siblings over static ones regardless of
//      DOM order — so the band's scrim was covering the avatar's top 24px
//      on all three surfaces. See the long note at the call site.
//   2. DockMarketActionRow grew the LINK tiles it never had (market page
//      / creator / on-chain escrow contract). It carried stats only.
//      A prediction market has NO socials bag, so there is deliberately
//      no X / Telegram / external-website tile — see that component.
//   3. The Creators/token branch now renders DockHeroHeader with
//      DockTokenActionRow (HeaderActionRow's FULL tile set — the token
//      can honestly offer Creator Rewards + Liquidity, which the pre-sale
//      cannot). DockIdentityStrip lost its last consumer and was deleted.
//
// ── Round 43 — NO SCROLLING, at the dock's REAL height ────────────────
// Founder note: "fix the Predictions semi-expanded modal so it doesn't
// require parallax scrolling. The 'Opened X days ago by' bubble with the
// round avatar and creator handle takes a full eye line — collapse that
// info into a compact line above the title in smaller print with a square
// rounded-corner avatar and yellow handle. Keep the engagement metrics at
// the bottom exactly where they are. Apply the same non-scrolling, fully-
// visible layout treatment to the Pre-Sales and Creators semi-expanded
// modals. For Creators, relocate the token badge so everything fits
// without scrolling."
//
// THE NUMBER THAT MATTERS, and the one rounds 41/42 were sized against
// wrongly: the shell is `min(910px, 100vh - 92px)`, so the usable inner
// box is 876px on a 1680×1000 screen but only 776px on a 1440×900 one —
// — 1440×900 was the smallest dock screen when these were measured (the gate is 1200 now). Measured
// at HEAD (172663c), against 776px:
//     Predictions  939  (+163)   Creators  931  (+155)   Pre-Sales  874 (+98)
// All three scrolled on the smaller of the two real dock sizes; two of
// them scrolled on the larger one too. TradePanel alone is 391px of the
// launch views and its layout was not this pass's to shrink (see the
// round-40 note above — TradePanel gets one registry-gated, dock-only prop,
// `stock`, for tokenized-stock buys through the intent rail; its Solana and
// Robinhood submit paths are unchanged), so every pixel came out of chrome
// and duplication:
//   1. DockProvenance — the founder's compact line, filling a new optional
//      `meta` slot on DockHeroHeader ABOVE the title, and carrying the
//      kicker chip that used to be pinned on the band ("relocate the token
//      badge"). That freed the band to drop 64 → 36px on all three.
//   2. Deletions of things stated TWICE on the same screen: the market's
//      "Opened … by" card (now the meta line), its `sub` volume line (the
//      Volume icon tile), the payout plate (now on the odds chips), the
//      pre-sale facts' Creator/Contract/Chain row (meta line / Contract
//      tile / a constant), DockCurveStrip (now a stat cell) and the chart's
//      "Sample shape" row (now a chip on the price header).
//   3. Compaction that changed no facts: one-line stat cells, the tagline
//      moved inside the identity column, 2.5 → 2 stack gaps, a 200 → 104px
//      candle canvas, and PredictionPriceChart's new `dense` flag.
// Result, measured the same way: 725 / 745 / 741 against 776 — every view
// fits at BOTH sizes with 31–51px to spare, and shell.scrollHeight ===
// shell.clientHeight on all 84 cards in the three tabs.
// The MarketEngagementRow strip did not move: it is still the LAST child
// of the market view, same compact variant, same props.
//
// ── Round 44 — ONE EYE LINE · A FLEXIBLE CHART · A BAR ON ALL THREE ────
// Founder note, verbatim: "fix the Token semi-expanded modal in the
// docking station. Align the top-left graphic with the title, ticker,
// @handle, and created date on the same eye line. Remove the Creator Token
// badge and place the ticker, @handle, and date to the right of the title.
// Add a compact bonding curve metric in the icon row. Expand the chart
// height to use available space while preserving the bottom engagement
// metrics bar with heart, repost, and comment. Apply the same top
// alignment fix to Pre-Sales and Predictions modals. Restore the bottom
// engagement metrics bar to both. For Predictions, remove the volume
// symbol or add cushion inside the metric border. Use all available real
// estate in these modals."
//
// 1. THE EYE LINE. Round 43's hero stacked a META LINE (kicker chip +
//    provenance) ABOVE a 15px title while the art tile rode -mt-6 up into
//    the band — so the graphic's centre sat 25.5px above the title's
//    (measured at 1440×900: art cy 130, title cy 155.5). The identity row
//    is now items-start with the ART carrying an explicit lift of
//    HERO_ART_LIFT, which is derived — not eyeballed — as
//    (ART − TITLE_LINE) / 2, i.e. the offset that makes a 56px tile's
//    centre land exactly on the first text line's centre. Everything the
//    old meta line carried now rides ON that line, to the RIGHT of the
//    title. See the constants and the identity block for the arithmetic.
// 2. NO MORE FIXED CHART. Both launch views and the market view are now
//    fixed-height flex COLUMNS (DOCK_FRAME_H — the same
//    min(884px, 100vh−118px) box DockTakeoverFrame states) with exactly
//    one flex-1 child: the token's chart card, the pre-sale's raise block,
//    the market's price chart. Measured slack before this pass was 131–151px
//    at 1680×1000 and only 31–51px at 1440×900, so a BIGGER FIXED height
//    could not have worked — it would have fitted one size and scrolled the
//    other. DOCK_CHART_H is now the chart's MINIMUM, not its height.
// 3. THE BAR ON ALL THREE. Predictions kept MarketEngagementRow untouched.
//    The two launch views get DockLaunchEngagementRow — and NOT
//    MarketEngagementRow via launchToPredictionShape, which is a documented
//    SILENT NO-OP for tokens (that shape mints a `t-<ticker>-<mint8>` slug
//    and MarketEngagementRow early-returns on slug.startsWith("t-") BEFORE
//    its POST). Every control on the new bar writes something real; see the
//    component for the per-control evidence.
// 4. The bonding-curve % moved from the chart's stat strip INTO the icon
//    row as a HeaderGridIcon tile, in the same grammar as the pre-sale's
//    fill tile, and the ♥ moved out of the icon row into the new bar so no
//    view carries two hearts.
//
// ── ⚠️ ROUNDS 42-44 ABOVE DESCRIBE A SURFACE THAT NO LONGER SHIPS ──────
// Read them as history, not as a map of the file. The LOCKED semi redesign
// (2026-08-22, semiShared.tsx) replaced that hero wholesale, and the
// components those notes are about were never re-pointed at it:
// DockHeroHeader, DockTokenActionRow, DockPresaleActionRow,
// DockMarketActionRow and DockLaunchEngagementRow are all UNREACHABLE —
// nothing in the repo renders any of them. They are left in place rather
// than deleted because each one documents a founder decision that still
// stands (which tiles a pre-sale may honestly offer, why a market has no
// socials, why the engagement bar writes rather than no-ops), and the
// 2026-10-09 pass needed exactly two of those controls — see the
// alert/watchlist note at SemiTokenAlertControl for what it did instead of
// reviving a whole row.
//
// ── 2026-10-09 — the semi modal's own alert + watchlist, and the ad slot
// Founder: "share icon fix, alert and watchlist buttons on aggregated
// tokens, ad banner labeling." All three land here and in semiShared:
//   • the share glyph is lucide `Share`, not the external-link box (one
//     edit in semiShared → all four semi modals);
//   • 🔔 + ★ ride the tab strip's right cluster on every token this modal
//     opens, on the real alerts API and the real favorites store, with the
//     aggregated case refusing out loud where the sweep cannot evaluate;
//   • an AGGREGATED pair's banner is an ad slot with the prediction
//     modal's AD chip — fixture creatives, DEMO_MODE only.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bell,
  // 2026-10-09 — the token semi's PRICE-ALERT control. Deliberately NOT
  // the plain Bell: the banner's right cluster already carries one (the
  // CREATOR reminder bell, SemiReminderBell), and two identical bells on
  // one modal are indistinguishable at 14px. BellRing is already this
  // repo's "Add alert" glyph — TerminalBottomBar's alerts panel draws it —
  // so this is the existing vocabulary, not a new one.
  BellRing,
  // Round 18 — the chat gate wall's requirement ticks + lock chip.
  Check,
  // Round 22 — the settings sub-drawer's Back affordance.
  ChevronLeft,
  Clock,
  Droplet,
  Flame,
  Globe,
  // Round 42: the creator-token row carries HeaderActionRow's full tile
  // set, which includes Creator Rewards — the one icon the pre-sale row
  // legitimately had to drop (no fee stream before launch).
  Heart,
  Info,
  Link2,
  // 2026-08-06 — the launch bar mirrors the Predictions row slot for slot,
  // which means it carries a 📣 Call.
  Megaphone,
  // Round 44 — the launch engagement bar's two non-heart controls.
  MessageCircle,
  Repeat2,
  Send,
  Star,
  TrendingUp,
  // 2026-10-17 — the chat seat's face when a chat-off pre-launch docks its
  // airdrop board there (see `chatOffPanel`).
  Trophy,
  Lock,
  UserRound,
  // 2026-08-07 — the token hero's control row (✕ at the far right, the
  // expand control to its left) that replaced the media band.
  X,
  Users,
} from "lucide-react";
// 2026-08-06 — the launch engagement row is built from the PREDICTIONS row's
// own primitives so the two cannot drift. Exported for this call site; nothing
// about the Predictions render changed.
import {
  EngagementButton,
  formatEngagementCount,
} from "@/components/prediction-markets/MarketEngagementRow";
import { MarketQuoteComposer } from "@/components/prediction-markets/MarketQuoteComposer";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import {
  CreatorChatBody,
  useCreatorFrat,
  type CreatorChatSubject,
} from "@/components/prediction-markets/MarketChatAccess";
import { formatCalloutCooldown } from "@/lib/launchpad/callouts";
import { useCalloutCooldownRemaining } from "@/lib/launchpad/useCalloutCooldown";
import { postCallout } from "@/lib/launchpad/postCallout";
import { thesisShares } from "@/lib/thesis/fee";
import { cn } from "@/lib/utils";
import {
  useTradePresets,
  updatePreset,
} from "@/lib/launchpad/tradePresets";
import {
  Tv2TokenProvider,
  tv2Ago,
  tv2ShortAddr,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  tv2DemoSeries,
  tv2FmtPrice,
  SplitRow,
  TradePanel,
  // The FIXTURE ad creatives — see the ad-slot note in
  // DockTokenSemiRedesign. There is no real ad product behind them.
  TV2_DEMO_ADS,
  type ChartUi,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import type { AdMedia } from "@/components/launchpad/tradeViewV2/Tv2AdPanel";
import { useTv2Series } from "@/components/launchpad/tradeViewV2/useTv2Series";
// The canonical serialized launch shape — the type DockLaunchLinkTiles
// takes so the pre-sale and token rows provably read the SAME row.
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import type { Tv2CalloutRow } from "@/components/launchpad/tradeViewV2/useTv2Tables";
// The expanded trading page's icon primitive + its hover card. Exported
// (additively) from their own modules so the dock shares the SAME tiles
// and the SAME Popover rather than a look-alike. TerminalTokenRow is
// already in this file's module graph via TradeViewV2, so pulling
// Popover/XLogo from it costs the bundle nothing new.
import { HeaderGridIcon } from "@/components/launchpad/tradeViewV2/HeaderActionRow";
import { AlertAnchor } from "@/components/alerts/AlertBellButton";
// The same two primitives HeaderActionRow's Alerts/Watchlist tiles ride: the
// house bottom-center toast and the REAL localStorage favorites store.
import { flashItemToast, standardItemActions } from "@/components/launchpad/standardItemActions";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { XLogo } from "@/components/launchpad/TerminalTokenRow";
import { PresaleProgressRing } from "@/components/launchpad/PresaleProgressRing";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
// ── Round 44: the launch engagement bar is ASSEMBLED, not written. ─────
// Every piece below is a live, shipped component doing the same job on
// another surface. 2026-08-06: the launch bar's heart + diamond are no longer
// one CueCardReactions — they are separate slots built from the Predictions
// row's own EngagementButton, so the two bars share one metric layout.
import { CueCardMenu } from "@/components/cuecards/CueCardMenu";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
// The launch heart/diamond BASELINES the cue cards themselves render, so
// the dock's bar and the card that opened it never disagree. Both are
// DEMO_MODE-gated at the source (`if (!DEMO_MODE) return 0`), so on a real
// beta the bar shows the REAL /api/cue-hearts ledger and nothing else.
import { seedDiamonds, seedHearts } from "@/components/launchpad/EngagementCounters";
// The shipped launch repost + quote-composer wiring (the launchpad list
// rows' RepostEntryMenu uses exactly this): repost() POSTs
// /api/posts { quotedLaunchMint } and toasts real failures, openQuote()
// opens the real CreatePostModal pre-set to the token's Q-card.
import { useTokenQuote } from "@/components/launchpad/useTokenQuote";
import type {
  LivePredictionCardData,
  LivePredictionCardOutcome,
} from "@/components/prediction-markets/LivePredictionCard";
import { PredictionPriceChart } from "@/components/prediction-markets/PredictionPriceChart";
import {
  formatCategory,
  formatUsdc,
  InlineTrade,
  Section,
  TraderRowComponent,
} from "@/components/prediction-markets/PredictionPageRightRail";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
import { CalloutsList, type CalloutRow } from "@/components/launchpad/CalloutsList";
import {
  RoomLeaderboardPanel,
  type RoomLeaderRow,
} from "@/components/chat/RoomLeaderboardPanel";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { RecentTradesBody, TRADER_NAMES } from "@/components/launchpad/TradingDataPanel";
import { HoldersList, HOLDER_NAMES } from "@/components/launchpad/HoldersList";
import { RepostEntryMenu } from "@/components/launchpad/RepostEntryMenu";
// The shared token-link builder (the cue cards' own) — the share button
// hands out the SAME URL every other surface opens.
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
// The LOCKED semi-expanded layout blocks, shared by the Token / Pre-sale /
// Predictions variants (see semiShared.tsx — extracted verbatim, DOM-diffed).
import {
  ExpandButton,
  SEMI_CTRL,
  SEMI_TOGGLE_OFF,
  SEMI_TOGGLE_ON,
  SEMI_TOGGLE_ON_YELLOW,
  SEMI_TOGGLE_SM,
  SemiActionBar,
  BandCountdown,
  SemiBand,
  SemiBannerHeader,
  SemiBoltNotice,
  SemiChartBox,
  SemiCalloutDrawer,
  SemiDrawer,
  SemiOutsideCatcher,
  SemiReminderBell,
  SemiTabStrip,
} from "./semiShared";
import { LiveActionBar } from "@/components/liveroom/chrome/LiveActionBar";
import { Avatar } from "@/components/ui/Avatar";
import { DEMO_MODE } from "@/lib/demoMode";
import { CreatorSubscribeModal } from "@/components/profile/CreatorSubscribeModal";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
// Round 16 — the LIVE pill's two halves: the canonical liveness signal
// (useLiveRooms 30s poller + the fixture flag for the demo cohort) and the
// controller call that flips the docking station to the ONE persistent live
// room. LiveRoomController only type-imports/dynamic-imports the room, so
// this static import closes no module cycle.
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import { FAKE_SIGMA_LAUNCHES, type FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { demoRoomListeners } from "@/components/launchpad/liveSpaces";
// The viewer's demo switch (beta header toggle) for the LIVE pill's demo
// halves only; every other fixture read in this file stays on the build flag.
import { useDemoMode } from "@/components/beta/DemoModeContext";
// Round 17 — the live room's bonding-curve / ATH mechanic. The BAR ONLY
// (founder: no label above, no SOL footer below): the BondingCurveBar
// engine BondingBar wraps, mounted with BondingBar's exact skins — green
// curve fill / gold ATH fill, live %, sparkler — and the house formula.
import { BondingCurveBar } from "@/components/launchpad/BondingCurveBar";
import { bondingPctOf } from "@/lib/clip-studio";
// Round 18 — the chat drawer mounts the REAL Frats/Communities chat engine
// (ChatRoom + lib/chat/store) on the token's community key c-<mint>: same
// history, same pinned messages, same hearts as /c/[mint]. The live room's
// liveChatStore is a different (mock live-chat) engine — deliberately NOT
// used; only the room drawer's slide MECHANIC is borrowed.
import { ChatRoom } from "@/components/chat/ChatRoom";
import {
  usePriorityFee,
  setPriorityFee,
  type PriorityFeeConfig,
} from "@/lib/priorityFee";
import type { ChatAuthorVM } from "@/lib/chat/store";
import { PERSONAS, getPersonaByHandle } from "@/lib/mock-content";
// Round 25 — the creator-audit drawer's live pieces.
import { TokenAreaSparkline } from "@/components/launchpad/TokenAreaSparkline";
import { ItemActionsMenu } from "@/components/launchpad/ItemActionsMenu";
import { usePinnedItems } from "@/components/launchpad/pinnedItems";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { demoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import {
  DiamondAccountProvider,
  useDiamondAccount,
} from "@/components/diamonds/DiamondAccountProvider";
import { demoDiamondMarket } from "@/lib/diamonds/demo";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
// Round 24 — the σ drawer: the token creator's holdings/audit. Real reads
// are the portfolio's PUBLIC by-owner routes + the same client balance and
// on-chain listing primitives the portfolio/marketplace use; the holdings
// row is the portfolio's own exported TokenRow.
import type { TokenHoldingVM } from "@/lib/portfolio/types";
import { formatUsd2, formatCompactUsd } from "@/lib/portfolio/format";
import { fetchSigmaWalletBalances } from "@/lib/privy/balances";
import { useTv2Holders, useTv2Trades } from "@/components/launchpad/tradeViewV2/useTv2Tables";
import { DIAMONDS_ONCHAIN } from "@/lib/diamonds/onchain/config";
import { Connection } from "@solana/web3.js";
import { fetchListingsBySeller } from "@/lib/diamonds/onchain/listings";
import {
  getAssetBatch,
  dasAssetToDiamond,
} from "@/lib/diamonds/onchain/dasClient";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import type { ChartToken } from "@/components/liveroom/content/ContentSlot";
// ── Round 12: the live room's Quick Buy bolt, re-instantiated here. The
// trade stack is imported VERBATIM — "the bolt is a second entry point into
// that one path, never a second implementation of it" (NewLiveRoomPreview).
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  NoWalletError,
  TxError,
  useSigma,
  readWindowSigner,
} from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/marketDecode";
import {
  readTokenBalanceRaw,
  quoteSellTokensForTargetSol,
} from "@/lib/solana/quickSell";
import { getConnection as getSolanaConnection } from "@/lib/solanaConfig";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";
import { TRADE_DIAMONDS_PER_USD } from "@/lib/points";
import { useSolUsd, useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { tv2CurveFacts } from "@/components/launchpad/tradeViewV2/tokenContext";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import type { FeeChain } from "@/lib/launchpad/fees";
import {
  FastBuyCelebration,
  type FastBuyFill,
  type BurstOrigin,
} from "@/components/liveroom/money/SuperChatCelebration";
// 2026-11-25 — a REGISTRY STOCK is bought inside this modal (founder: "Buy
// lives inside the dock"): the $ drawer's ticket (TradePanel's dock-only
// `stock` prop) and the bolt, both on the intent rail through ONE engine
// (useStockBuy — one order per stock across both triggers) and ONE copy
// module, so the two halves of the surface say the same thing about the same
// order. Detection is the registry's exact-address lookup, never a guess.
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { useStockBuy, type StockPreview } from "@/lib/stocks/useStockBuy";
import {
  STOCK_ARM_MS,
  armSentence,
  money,
  stockDemoRefusal,
  stockInFlightRefusal,
  stockLateFillSentence,
  stockPendingSentence,
  stockSellRefusal,
  stockUnconfirmedSentence,
  ticketRefusal,
} from "@/lib/stocks/stockBuyCopy";

/** The V2 column's card plate (TradeViewV2's CARD constant, restated —
 *  it isn't exported and importing a string wouldn't survive review
 *  better than matching it). */
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

// The REAL expanded-trading-view chart engine (lightweight-charts), in a
// dock-sized mount — dynamic ssr:false, the same guard every other Tv2Chart
// consumer uses (the r27 Swap adaptation precedent).
const DockTv2Chart = dynamic(
  () => import("@/components/launchpad/tradeViewV2/Tv2Chart"),
  { ssr: false, loading: () => null }
);

// REDESIGN (round 9): the live room's WHOLE chart surface — the collapsed
// top-left arrow that expands the chart tools + timeframe control (founder:
// "the exact chart tool/time expanding arrow that we use for the charts
// inside the live room"). Dynamic ssr:false like DockTv2Chart — and, load-
// bearing here, dynamic also breaks a module cycle: ContentSlot statically
// imports THIS file (DockTokenChartCard, DOCK_RANGES), so a static import
// back would be circular. The ChartToken import below is type-only (erased).
const DockChartSurface = dynamic(
  () =>
    import("@/components/liveroom/content/ContentSlot").then((m) => ({
      default: m.ChartSurface,
    })),
  { ssr: false, loading: () => null }
);

// Round 25 — more live-room/DEX-drawer pieces for the creator-audit drawer,
// dynamic for the same cycle reason (DecksDrawer → ContentSlot → this file):
// the drawer's square VIDEO diamond card + its tier-floor chart view, and the
// callout list's green magnifier thesis bubble.
const DockNftCard = dynamic(
  () =>
    import("@/components/liveroom/decks/DecksDrawer").then((m) => ({
      default: m.NftCard,
    })),
  { ssr: false, loading: () => null }
);
const DockDiamondChartView = dynamic(
  () =>
    import("@/components/liveroom/decks/DecksDrawer").then((m) => ({
      default: m.DiamondChartView,
    })),
  { ssr: false, loading: () => null }
);
// The live-room DEX drawer's prediction bubble, verbatim (exported for this;
// dynamic for the cycle) — exact height/width/design of the room's bubbles.
const DockMarketBubble = dynamic(
  () =>
    import("@/components/liveroom/decks/DecksDrawer").then((m) => ({
      default: m.MarketBubble,
    })),
  { ssr: false, loading: () => null }
);
const DockThesisPeek = dynamic(
  () =>
    import("@/components/liveroom/content/ContentSlot").then((m) => ({
      default: m.ThesisPeek,
    })),
  { ssr: false, loading: () => null }
);

/** Chart height inside the dock.
 *
 *  ── Round 43 (the no-scroll pass) ───────────────────────────────────
 *  This was 200px, which was sized against the 910px shell — i.e. against
 *  a 1002px-tall viewport. The dock's real height is
 *  `min(910px, 100vh - 92px)`, so on a 1440×900 Mac (the smallest DOCK screen at measurement time —
 *  the gate has since dropped to ≥1200px, where 100vh−92 clamps harder) the shell is
 *  800px and the usable inner box is 776px, not 884px. Measured at HEAD,
 *  the Creators view was 931px tall there — 155px of overflow, i.e. the
 *  parallax scroll the founder is complaining about.
 *
 *  TradePanel is 391px of that 931 and its layout is not this file's to
 *  shrink (it is mounted, not forked: TradePanel gets one registry-gated,
 *  dock-only prop — `stock` — for tokenized-stock buys through the intent
 *  rail; its Solana and Robinhood submit paths are unchanged), so the
 *  height has to come out of the chart card and the header chrome.
 *  104px is the number that makes the view fit at 1440×900 with real
 *  headroom while still drawing a legible candle body + wick; it is also
 *  in the same family as PredictionPriceChart's own COMPACT canvas (90px),
 *  which is the app's existing answer to "a chart in a narrow column".
 *  The full-size chart is one ⤢ Expand click away.
 *  MEASURED, not guessed: at 120px the Creators view came to 787px against
 *  a 776px box — still scrolling by 11px.
 *
 *  ── Round 44: this is now a MINIMUM, not a height ────────────────────
 *  The chart card is the flex-1 child of a fixed-height column, so its
 *  canvas takes whatever the dock's real size leaves after the header, the
 *  trade ticket and the engagement bar have been paid for. 104 is the floor
 *  that keeps a legible candle body + wick if a viewport ever gets short
 *  enough to squeeze it; on the two sizes the dock actually mounts at it
 *  never binds (measured: 108px at 1440×900, 214px at 1680×1000). */
const DOCK_CHART_H = 104;

/** The dock's inner content box, stated as a height so the semi views can
 *  be flex COLUMNS instead of auto-height stacks.
 *
 *  NOTE this deliberately DIFFERS from DockTakeoverFrame's stated
 *  min(908px, 100vh − 94px): the semi views mount as dock OVERRIDES too,
 *  but this class is only the pre-measure CSS fallback — useDockFrameHeight
 *  replaces it with the runtime-measured box one paint later, so a
 *  conservative (24px short) first paint is harmless. Derivation, kept in
 *  step with AppShell's dock-shell class:
 *
 *      min(910px, 100vh − 92px)   AppShell's dock-shell (border-box)
 *    −  2px                       its 1px border, top + bottom
 *    − 24px                       the p-3 the MODULE-stack branch keeps
 *    ─────────────────────────────
 *    = min(884px, 100vh − 118px)  this fallback
 *
 *  WHY A FIXED HEIGHT AND NOT h-full: AppShell renders the override into a
 *  plain auto-height `<div data-testid="dock-semi-view">`, and a percentage
 *  height against an indefinite parent collapses to content — the exact
 *  trap documented on DockTakeoverFrame, which is why that component states
 *  the box rather than inheriting it. (AppShell is owned by another session
 *  this round and was deliberately not touched.)
 *
 *  Overflow is still honest: if the fixed children ever exceed this box the
 *  flex-1 child shrinks to its floor and then the dock scrolls, exactly as
 *  it does today. */
export const DOCK_FRAME_H = "h-[min(884px,calc(100vh-118px))]";

/** …and the RUNTIME correction to it.
 *
 *  The class above is arithmetic done against AppShell's dock-shell class,
 *  which means it is right until someone edits that class — and it is also
 *  blind to chrome the shell grows at runtime. Both bit this round:
 *
 *    1. AppShell is owned by another session right now. A formula that
 *       silently depends on a file this pass is not allowed to open is a
 *       formula that will be wrong without anyone noticing.
 *    2. A HORIZONTAL scrollbar on the shell takes ~6px off its
 *       clientHeight without changing its CSS height at all. Measured: a
 *       resting hover card poked 9.8px past the shell's content edge, the
 *       shell grew an h-scrollbar, and a view sized by the CSS formula
 *       alone then overflowed vertically by exactly the scrollbar's
 *       height. (That overflow is fixed at its source — see Popover's
 *       `clampOnMount` — but the view should not have been that fragile.)
 *
 *  So: measure the real content box of the nearest dock-shell and use it,
 *  with the CSS clamp as the pre-measure first paint and as the fallback
 *  for any host that is not the dock shell. No oscillation is possible —
 *  a VERTICAL scrollbar changes clientWidth, not clientHeight, so this
 *  height can never be the cause of its own input. */
/** Hover title for a launch age: the timestamp, or nothing when it is
 *  unknown ("Invalid Date" would be a broken readout). */
function launchedTitle(iso: string): string | undefined {
  const at = new Date(iso).getTime();
  return Number.isFinite(at) ? new Date(at).toLocaleString() : undefined;
}

export function useDockFrameHeight(ref: React.RefObject<HTMLElement | null>): number | null {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    // NEAREST box wins, not always the shell. On the Terminal the ticket is
    // a direct child of the dock shell, so the shell IS the nearest. On For
    // You it sits one level deeper, inside a bare DockTakeoverFrame whose
    // own border makes its content box SHORTER than the shell's — measuring
    // the shell there over-sizes the ticket by exactly that border, and with
    // the frame now overflow-hidden the surplus is clipped off the bottom
    // rather than scrolled, taking the engagement bar with it.
    const shell = el?.closest<HTMLElement>(
      '[data-dock-frame], [data-testid="dock-shell"]'
    );
    if (!shell) return; // not in the dock — keep the CSS clamp
    const measure = () => {
      const cs = getComputedStyle(shell);
      const next = Math.max(
        0,
        shell.clientHeight -
          (parseFloat(cs.paddingTop) || 0) -
          (parseFloat(cs.paddingBottom) || 0)
      );
      setH((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(shell);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref]);
  return h;
}

/** The hero art tile, and the lift that puts it on the title's eye line.
 *
 *  Founder: "align the top-left graphic with the title, ticker, @handle,
 *  and created date on the same eye line."
 *
 *  HERO_ART_LIFT is DERIVED, not chosen. The identity row is `items-start`,
 *  so both the tile and the text column begin at the row's top edge; a 56px
 *  tile and an 18.75px text line (15px × leading-tight 1.25) therefore have
 *  centres 18.625px apart. Pulling the tile up by exactly that puts the two
 *  centres on one line — and, as a free consequence, makes the tile overlap
 *  the band above by the same 18.6px, which is the "art rides into the
 *  graphic" look rounds 41–43 built with a hand-picked -mt-6.
 *
 *  ⚠️ If the title's size or leading changes, THIS changes with it. That is
 *  why the two operands are named constants and the lift is computed from
 *  them rather than written down as a magic -19px. */
const HERO_ART_PX = 56;
const HERO_TITLE_LINE_PX = 15 * 1.25; // text-[15px] leading-tight
const HERO_ART_LIFT = (HERO_ART_PX - HERO_TITLE_LINE_PX) / 2;

/** Hero band height.
 *
 *  Round 41 set this to 64px ("the larger header graphic"). Round 43 cuts
 *  it to 36px: the band is DECORATION — a gradient (plus a banner image on
 *  the pre-sales that carry one) — and 28px × three surfaces was the
 *  cheapest 28px in the whole column. 36px is the floor, not a round
 *  number: the ⤢ Expand control is h-7 (28px) at top-1 (4px), so a
 *  shorter band would clip it against the band's own overflow-hidden. */
const HERO_BAND_H = 36;

/** The windows the full V2 offers (TV2_TF / TV2_RANGE_PARAM keys). The
 *  dock exposes the same set so expanding never changes the window under
 *  the user.
 *
 *  ⚠️ EXPORTED (2026-08-11, founder: the live room / DEX drawer chart's time
 *  control must live ONLY in the top-left arrow tool). This array IS the
 *  vocabulary the card's series actually supports — every key here is a key
 *  of TV2_RANGE_PARAM (useTv2Series), of TV2_TF (the procedural fallback) and
 *  of the demo RANGE_BUCKETS. An outside owner of the range must therefore
 *  pick from THIS list; anything else silently falls back to 24h/1D and the
 *  control would be labelling a window the series is not drawing. */
export const DOCK_RANGES = ["1D", "5D", "1M", "3M", "1Y"] as const;
export type DockRange = (typeof DOCK_RANGES)[number];

/** Stable empty callouts array — the dock chart doesn't render callout
 *  bubbles, and a fresh [] each render would re-run useTv2Series' layer
 *  memo every time. */
const NO_CALLOUTS: Tv2CalloutRow[] = [];

/* ⚠️ The private `heartKey` helper and the hand-rolled cooldown that used
   it are GONE (round 44). The dock's ♥ is no longer a bespoke tile in the
   icon row: it is CueCardReactions on a real useCardEngagement store, which
   owns the SAME `sigma:heart:<id>` convention, the same 1-hour window, the
   same localStorage stamp AND the server-side cooldown + ledger the tile
   never wrote. Restating the key here would now be a second copy of a
   constant the store already owns. See DockLaunchEngagementRow. */

/* ── Formatting ─────────────────────────────────────────────────── */

/** Shared with the live room's chart pane (ContentSlot) so the two
 *  surfaces cannot print the same figure two ways. */
export function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000_000) return `$${(n / 1_000_000_000_000).toFixed(2)}T`;
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

export function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/* ── Shared dock chrome ─────────────────────────────────────────── */

/** Section label row — the dock's band header. Sits ABOVE a plate (the
 *  V2 tickets bring their own card), so it reads as a divider rather
 *  than a nested box. `right` carries the band's one metadata chip. */
function DockSectionLabel({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
        {children}
      </span>
      {right}
    </div>
  );
}

/** Read-only slippage readout for the Trade band.
 *
 *  The dock's ticket is TradePanel, whose submit path applies
 *  `getActivePreset().slippagePct` as the on-chain min-out guard — but
 *  the only settings control inside it opens the PRIORITY FEE modal, so
 *  the slippage the trade will send with was invisible here. This chip
 *  subscribes to the SAME store (useTradePresets) and states it, using
 *  the exact grammar SimpleSwapPanel already uses ("20% slip"). It is
 *  display-only: editing stays in ONE place (⚡ Trade Settings) so the
 *  two can't diverge, and the chip itself submits nothing. (TradePanel
 *  gets one registry-gated, dock-only prop, `stock`, for tokenized-stock
 *  buys through the intent rail — which read the same preset; its Solana
 *  and Robinhood submit paths are unchanged.) */
function DockSlipReadout() {
  const presets = useTradePresets();
  const pct = presets.presets[presets.active].slippagePct;
  return (
    <span
      className="rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-400"
      title={`Slippage ${pct}% — from the active ⚡ Trade Settings preset (${presets.active}). Change it there.`}
    >
      {pct}% slip
    </span>
  );
}

/* ExpandButton lives in semiShared.tsx (shared by all three variants). */

/* ── Round 41: the HEADER GRAPHIC ───────────────────────────────────
   This replaced DockIdentityStrip — a 69px row with a 44px art square
   that, on a pre-sale or a market, was the ONLY graphic in the whole
   view, which is why both surfaces read as thin. DockHeroHeader is the
   "larger header graphic": a media band, an art tile that overlaps it,
   the kicker as a tinted chip ON the band, and the HeaderGridIcon row
   fused to the card's base so the header is one object rather than a
   strip plus a floating row.

   ROUND 42: the strip is GONE. Round 41 kept it alive purely for the
   Creators/token branch, which that round's scope excluded; now that the
   token branch renders this hero too, the strip had zero call sites, so
   it was deleted rather than left as dead code. Every dock semi view —
   token, pre-sale, market — is this one component. */

/** Tone palettes for the hero band. Pre-sale = the app-wide pre-sale
 *  blue (rgb 59,130,246 — the same hue the progress ring burns).
 *  Market = the prediction pair, YES-blue bleeding into NO-orange, so
 *  the header reads as "a market" before a single number is parsed. */
const HERO_TONES = {
  presale: {
    band: "linear-gradient(135deg, rgba(59,130,246,0.34) 0%, rgba(37,99,235,0.14) 55%, rgba(21,24,21,0) 100%)",
    chip: "border-blue-400/40 bg-blue-500/15 text-blue-200",
    ring: "ring-blue-400/35",
  },
  market: {
    band: "linear-gradient(135deg, rgba(96,165,250,0.32) 0%, rgba(129,140,248,0.16) 45%, rgba(251,146,60,0.14) 100%)",
    chip: "border-sky-400/40 bg-sky-500/15 text-sky-200",
    ring: "ring-sky-400/35",
  },
  // Round 42: the LIVE creator token, in the app's terminal green — the
  // same hue the Σ eyebrow, the bonding-curve fill and every "up" price
  // already burn. A live token is deliberately NOT pre-sale blue: the two
  // surfaces sit one tab apart in the Terminal and the band colour is the
  // fastest way to tell which one is docked.
  token: {
    band: "linear-gradient(135deg, rgba(34,197,94,0.30) 0%, rgba(74,222,128,0.14) 55%, rgba(21,24,21,0) 100%)",
    chip: "border-green-400/40 bg-green-500/15 text-green-200",
    ring: "ring-green-400/35",
  },
} as const;

function DockHeroHeader({
  tone,
  /** Wide graphic for the band. Pre-sales carry launch.bannerUrl; a
   *  prediction market has no banner column, so it renders the tinted
   *  gradient alone rather than a stretched square. */
  banner,
  art,
  /** ⚠️ NOW OPTIONAL — round 44. The founder deleted the token's kicker by
   *  name ("Remove the Creator Token badge"), so this component has to
   *  render a hero with no chip at all. Undefined → nothing renders and the
   *  eye line closes up; it does NOT reserve the chip's width. Which
   *  surfaces keep a kicker, and why, is argued at each call site. */
  kicker,
  kickerIcon,
  /** OPTIONAL provenance/meta slot. Round 44 moved it ONTO the title's line
   *  — the founder's "place the ticker, @handle, and date to the right of
   *  the title" — for every surface that passes `metaBelow: false` (the
   *  default: the token and the pre-sale). The market passes `metaBelow`
   *  and keeps it on its own row under the title; see that call site for
   *  the measurement that forced the split. Same fragment, same
   *  DockProvenance treatment, either way. */
  meta,
  metaBelow = false,
  title,
  /** ⚠️ There is no `sub` prop any more. It was the row under the title,
   *  and round 43 emptied it on every surface: the market's read
   *  "$338.1K volume" (the Volume icon tile says the same thing) and the
   *  launches' read "$WIF · @wifgang" (now the head of the meta line). With
   *  zero call sites it is deleted rather than left as a slot nobody fills
   *  — the same call round 42 made on DockIdentityStrip. `blurb` is the
   *  surviving under-title slot. */
  /** Optional chip that rides the right edge of the meta line (market #). */
  bandMeta,
  /** Free text under the identity line — a pre-sale's tagline. */
  blurb,
  /** The HeaderGridIcon row, fused onto the card's base. */
  actions,
  twoLineTitle = false,
  onExpand,
  /** Chip that rides the EYE LINE immediately after the title + meta — the
   *  token's bonding-curve %. */
  eyelineChip,
  /** Controls pinned to the eye line's RIGHT edge (◆ diamonds, then the
   *  expand control, then ✕). Supplying it suppresses the media band
   *  entirely: this header then opens on the artwork and the title, with
   *  no strip above them at all. */
  headerRight,
  onClose,
}: {
  tone: keyof typeof HERO_TONES;
  banner?: string | null;
  art: React.ReactNode;
  kicker?: string;
  kickerIcon?: React.ReactNode;
  meta?: React.ReactNode;
  metaBelow?: boolean;
  title: string;
  bandMeta?: React.ReactNode;
  blurb?: string | null;
  actions?: React.ReactNode;
  twoLineTitle?: boolean;
  onExpand: () => void;
  eyelineChip?: React.ReactNode;
  headerRight?: React.ReactNode;
  /** Band surfaces only (market/pre-sale): a ✕ beside the band's ⤢ so the
   *  docked ticket can hand the column back. headerRight surfaces render
   *  their own ✕ in the cluster instead. */
  onClose?: () => void;
}) {
  const t = HERO_TONES[tone];
  return (
    // ⚠️ NO `overflow-hidden` ON THIS ROOT, and that is a fix rather than an
    // omission. It had one, and it silently ate every hover card in the icon
    // row below: HeaderGridIcon's Popover is an in-flow absolute element
    // positioned `top-[calc(100%+8px)]`, so against an h-8 tile it begins 8px
    // BELOW the tile — measured live, 1px past this card's bottom edge — and a
    // clipping ancestor simply never painted it. The founder asked for "icon
    // row with hover states" by name, so this was the feature failing silently.
    //
    // It is also the exact failure a computed-style check CANNOT see: a clipped
    // element still reports opacity 1 and its normal transform. The test that
    // catches it is document.elementFromPoint at the popover's own centre —
    // that returned the card underneath, not the popover.
    //
    // Nothing needed the clip: the only child that must be clipped is the 64px
    // media band, which carries its own `overflow-hidden`.
    //
    // `relative z-20` is the SECOND half of the same fix, and removing the clip
    // without it fixes nothing. The popover's own `z-50` only orders it INSIDE
    // this card's stacking context, and a static card with `z-index: auto`
    // creates none — so the raise card that follows in DOM order painted
    // straight over the hover card anyway. Measured: elementFromPoint at the
    // popover's centre returned `[data-testid="dock-semi-presale-raise"]`.
    // Giving the hero a real stacking context lifts it, and everything
    // overflowing it, above its later siblings.
    <div className={cn(CARD, "relative z-20")} data-testid="dock-semi-hero">
      {/* MEDIA BAND. The scrim fades to the card plate colour so the art
          tile below can overlap it without a visible seam. 64px is the
          measured sweet spot: tall enough to read as a graphic behind the
          52–56px art tile, short enough that the pre-sale stack still
          lands inside the dock's 882px content box. */}
      {/* rounded-t-2xl is now this band's OWN job. It used to inherit the
          corner from the root's overflow-hidden; with that clip gone (see
          above) a square band would poke out past the card's rounded top. */}
      {/* ── NO MEDIA BAND when the surface supplies inline controls ──────
          The token renders NOTHING here. It first lost the 36px graphic
          band ("the black bar"), and the 28px control row that replaced it
          was the same mistake one size smaller: a strip above the title
          holding one chip and two buttons, which still read as a black bar
          above the ✕. Everything it carried now rides the EYE LINE below,
          so the header opens directly on the artwork and the title.
          The pre-sale and the market pass no inline controls and keep the
          band — the pre-sale's is real creator artwork for a launch that
          has not happened yet, the one surface where it carries meaning. */}
      {headerRight ? null : (
      <div
        className="relative w-full overflow-hidden rounded-t-2xl"
        style={{ height: HERO_BAND_H }}
      >
        {banner && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={banner}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0" style={{ background: t.band }} />
        <div className="absolute inset-0 bg-gradient-to-t from-[#151815] via-[#151815]/30 to-transparent" />
        {/* ⚠️ THE KICKER CHIP IS NO LONGER HERE — round 43. It used to be
            pinned at left-2.5/top-2.5 ON the band, which is precisely what
            forced the band to stay tall: a 9px chip at a 10px inset plus the
            h-8 ⤢ control needs ~44px of band before anything overlaps, and
            the art tile then had to ride further to reach it. The founder's
            note for Creators — "relocate the token badge so everything fits
            without scrolling" — is exactly this move: the badge is now the
            head of the META LINE below (see the identity block), so the band
            is pure graphic and shrank 64 -> HERO_BAND_H (36px) on all three
            surfaces.
            Nothing was deleted; the chip renders the same text and icon. */}
        <div className="absolute right-2 top-1 flex items-center gap-1">
          <ExpandButton onExpand={onExpand} />
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/70 transition hover:text-white"
            >
              <X size={14} />
            </button>
          )}
        </div>
        {/* ⚠️ `bandMeta` NO LONGER RENDERS ON THE BAND — round 43, and this
            is forced rather than stylistic. It used to sit bottom-right of a
            64px band; at 36px the band no longer has two vertical slots, and
            leaving it there put the market-number chip underneath the ⤢
            control (measured: chip y 14–32, button y 4–32 — a real overlap,
            and the chip would have swallowed the button's clicks). It now
            rides the right edge of the META LINE below, which is the only
            other full-width row in this header. Same chip, same content. */}
      </div>
      )}

      {/* ── IDENTITY — THE EYE LINE (round 44) ──────────────────────────
          The row is items-START, so the art tile and the text column both
          begin on the row's top edge, and the tile is then pulled up by
          HERO_ART_LIFT — the exact offset that puts a HERO_ART_PX tile's
          centre on the FIRST TEXT LINE's centre (the derivation is at the
          constant). That first line is the eye line: title, then whatever
          the surface knows about itself to the right of it.

          Round 43's arrangement — meta row above, title below, art lifted
          by a hand-picked -mt-6 — put the art's centre 25.5px ABOVE the
          title's (measured, 1440×900: art cy 130, title cy 155.5). That is
          the misalignment the founder is describing. */}
      <div
        className={cn(
          "flex gap-2.5 px-3 pb-2",
          // WITH a band the row is items-start and the tile is PULLED UP into
          // the band (HERO_ART_LIFT) to reach the title's eye line. With no
          // band there is nothing above to lift into: the same negative
          // margin put the tile 18px above the card — and, once the shell
          // stopped scrolling, above the shell's own top edge, where
          // overflow-hidden simply cut the top off the graphic (measured: art
          // top 71 vs shell top 76). Bandless centres the row instead, which
          // reaches the same eye line without leaving the card.
          headerRight ? "items-center pt-2" : "items-start"
        )}
      >
        {/* `relative z-10` is REQUIRED, not decorative. The tile is pulled
            up into the band above it, so its top physically overlaps the
            band — and the band is a POSITIONED element (`relative`, because
            its scrim + ⤢ are absolutely placed inside it) while this
            wrapper was `position: static`. CSS paints positioned siblings
            above non-positioned ones REGARDLESS of DOM order, so the band's
            `from-[#151815]` scrim painted straight over the overlapping top
            of the avatar. Measured before the fix on the Predictions hero
            (1680×1000): avatar box y 130..186, band bottom y 154, and
            document.elementFromPoint 6px inside the avatar's top returned
            the scrim div — the avatar was NOT the topmost paint there.
            Giving the wrapper its own position + z-index puts it back on
            top. Fixed here on the SHARED hero, so the pre-sale, market and
            creator-token headers are all corrected at once.

            The lift is an inline style, not a -mt-* class, because it is a
            COMPUTED fraction (18.625px) rather than one of Tailwind's 4px
            steps — and rounding it to a step is exactly how the old -mt-6
            ended up 25.5px off. */}
        <div
          className={cn("relative z-10 shrink-0 rounded-2xl ring-2", t.ring)}
          style={headerRight ? undefined : { marginTop: -HERO_ART_LIFT }}
        >
          {art}
        </div>
        <div className="min-w-0 flex-1">
          {/* THE EYE LINE. Title first, then the ticker/@handle/date
              fragment to its RIGHT (the founder's words), then the row's
              right-hand cluster — the surviving kicker chip and the
              market-number chip — pinned to the far edge with ml-auto.
              items-baseline, not items-center: the title is 15px and the
              meta is 10px, and sitting them on a shared BASELINE is what
              makes them read as one line rather than two sizes stacked in a
              box. (It also means a two-line title keeps the meta on line
              one instead of dragging it to the middle.)
              min-w-0 + the title's own truncate/line-clamp is what stops a
              long name from pushing the meta off the card. */}
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 text-[15px] font-extrabold leading-tight text-white",
                twoLineTitle ? "line-clamp-2" : "truncate"
              )}
              title={title}
            >
              {title}
            </span>
            {!metaBelow && meta}
            {/* The bonding-curve chip sits HERE — right of the title and the
                graphic, on the eye line (founder). It is the launch's own
                curve position, so it belongs with the identity, not in a
                control cluster. */}
            {eyelineChip}
            {(kicker || bandMeta || headerRight) && (
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {kicker && (
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded border px-1 py-px text-[9px] font-extrabold uppercase leading-[1.35] tracking-[0.12em]",
                      t.chip
                    )}
                  >
                    {kickerIcon}
                    {kicker}
                  </span>
                )}
                {bandMeta}
                {/* ◆ diamonds, then ⤢, then ✕ — together at the top right,
                    on the same eye line as the title (founder). The expand
                    control lives here rather than on a band because there is
                    no band on this surface any more. */}
                {headerRight}
              </span>
            )}
          </div>
          {/* The market's provenance lands HERE instead — see `metaBelow`.
              Its title is a whole QUESTION on up to two lines, and the
              measurement is unambiguous: after the art (56), the padding
              (24), the category chip, the market-number chip and the
              provenance itself, a 494px card leaves ~143px for the question
              — roughly 16 characters a line. Below the title it gets the
              full column width. Same fragment, same 10px treatment, same
              square avatar and amber handle; only the row differs, and only
              because the surface's title is a different KIND of object. */}
          {metaBelow && meta}
          {/* THE TAGLINE, INSIDE the identity column — round 43. It used to
              be a full-width <p> BELOW this whole row, which meant it began
              under the art tile and paid for its own px-3/pb-2 on top of the
              row's. Sitting in the text column instead, it fills the
              vertical space the art tile was already reserving: measured,
              that alone is 11px off the hero for the same sentence.
              line-clamp-1, not -2 — the second line only ever appeared on
              the longest taglines and the full copy is in the title
              attribute and one ⤢ Expand away. */}
          {blurb && (
            <div
              className="mt-0.5 line-clamp-1 text-[11px] leading-tight text-ink-400"
              title={blurb}
            >
              {blurb}
            </div>
          )}
        </div>
      </div>

      {actions && (
        <div className="border-t border-white/[0.05] px-2 py-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}

/** The PROVENANCE fragment for the hero's meta line — round 43.
 *
 *  Founder note, verbatim: "The 'Opened X days ago by' bubble with the
 *  round avatar and creator handle takes a full eye line — collapse that
 *  info into a compact line above the title in smaller print with a square
 *  rounded-corner avatar and yellow handle."
 *
 *  So, literally: 10px type (the title is 15px), a 13px SQUARE tile with a
 *  3px corner radius (`rounded-[2px]` — square-with-rounded-corners, NOT
 *  the `rounded-full` circle the deleted row used), and the handle in
 *  `text-amber-300`. Amber-300 is the choice over `text-yellow-300`
 *  because it is the exact token HeaderGridIcon's `yellow` tone already
 *  burns for its icon + count, and that row sits 30px below this line on
 *  every one of these headers — two different yellows stacked that close
 *  would read as a mistake.
 *
 *  Everything is optional and everything hides when null: `avatarUrl` is
 *  nullable on both payloads (Tv2Creator.avatarUrl, createdBy.avatarUrl),
 *  and a launch whose creatorAddress matches no Sigma user has `handle:
 *  null` — in which case the caller passes the short wallet instead, which
 *  is what DockPresaleFacts already did. Nothing here is derived. */
function DockProvenance({
  avatarUrl,
  handle,
  handleTitle,
  when,
  whenTitle,
  lead,
}: {
  avatarUrl?: string | null;
  /** Rendered as @handle. */
  handle?: string | null;
  handleTitle?: string;
  /** Already-formatted age, e.g. "41d ago" / "86d". */
  when?: string | null;
  whenTitle?: string;
  /** A leading fact that belongs on this line rather than in `sub` — the
   *  launches put their $TICKER here so the sub row is free for the
   *  tagline (that swap is what pays for this line on those two views). */
  lead?: React.ReactNode;
}) {
  const initial = (handle?.[0] ?? "?").toUpperCase();
  return (
    <span className="flex min-w-0 items-center gap-1 text-[10px] font-bold leading-[1.35]">
      {lead != null && (
        <>
          <span className="shrink-0 text-ink-300">{lead}</span>
          <span className="shrink-0 text-ink-700">·</span>
        </>
      )}
      {handle && (
        <>
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
              className="h-[13px] w-[13px] shrink-0 rounded-[2px] bg-ink-900 object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="inline-flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[2px] bg-ink-800 text-[8px] font-black text-ink-300"
            >
              {initial}
            </span>
          )}
          <span className="truncate text-amber-300" title={handleTitle}>
            @{handle}
          </span>
          {/* Affiliate/Δ marks right of the handle (founder 2026-08-23) —
              covers BOTH legacy heroes (shipped pre-sale + prediction
              views) in one place; cached probe, renders nothing bare. */}
          <HandleBadges handle={handle} size={10} />
        </>
      )}
      {when && (
        <>
          {handle && <span className="shrink-0 text-ink-700">·</span>}
          <span className="shrink-0 text-ink-500" title={whenTitle}>
            {when}
          </span>
        </>
      )}
    </span>
  );
}

/** ◆ session-diamond tile for the pre-sale AND creator-token icon rows.
 *
 *  ⚠️ THE ♥ THAT USED TO SIT BESIDE THIS TILE IS GONE — round 44, and it
 *  is a MOVE, not a deletion. The founder asked for "the bottom engagement
 *  metrics bar with heart, repost, and comment" on these two views; adding
 *  that bar while leaving a second heart 400px above it would have put TWO
 *  like controls, with two different behaviours and two different counts,
 *  on one screen. The bar's heart is strictly better than the tile's was:
 *  the tile stamped `sigma:heart:<mint>` locally and fired the reward bus
 *  but deliberately never wrote the ledger ("adding a write with no read
 *  would be a half-wired path"), while the bar reads AND writes it. So the
 *  heart went where the founder asked for it and the honest behaviour
 *  upgraded on the way. See DockLaunchEngagementRow.
 *
 *  What did NOT move is this ◆, because it is a different quantity from
 *  the bar's ◆-shaped chip and it belongs to the header's metric row:
 *  useDiamondRewards().bonus, documented on DiamondRewardsValue as
 *  "Client-side diamonds earned this session — the footer adds this to its
 *  server `points` so the PTS counter reflects live taps". That is the same
 *  number AccountSwitcherFooter renders (`points + rewards.bonus`), so this
 *  tile and the PTS counter in the left rail are provably the same
 *  quantity — heart something and BOTH move, because there is only one
 *  source. No local tally, no second event, nothing to drift.
 *
 *  ⚠️ ITS HOVER COPY SAYS WHAT IT IS, deliberately. `bonus` is a SESSION
 *  total across every surface, not a per-mint aggregate, and there is no
 *  per-mint diamond aggregate to show — serializeForCard pins
 *  diamondReward to null for launches. Copy that claimed "earned from
 *  engagement on this pre-sale" would be a lie about a real number. */
/** ◆ session diamonds — the head of the token hero's right-hand control
 *  cluster, immediately left of ⤢ and ✕ (founder).
 *
 *  A MOVE, not a new number: the same `useDiamondRewards().bonus` the icon
 *  row's tile rendered (see DockSessionDiamondTile), so the quantity is
 *  still the one the left rail's PTS counter shows. Compact chip rather
 *  than a HeaderGridIcon tile because it now shares a 28px line with two
 *  icon buttons. */
function DockTokenDiamondChip() {
  const rewards = useDiamondRewards();
  const sessionDiamonds = rewards?.bonus ?? 0;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-green-300"
      title="Diamonds you have earned this session — the same running total the PTS counter in the left rail is showing."
      data-testid="dock-semi-header-diamonds"
    >
      <DiamondGlyph size={11} glow />
      {sessionDiamonds > 0 ? sessionDiamonds : "0"}
    </span>
  );
}

/** Bonding-curve % for the token hero's EYE LINE, right of the title and
 *  the graphic (founder).
 *
 *  DockTokenActionRow's Bonding-curve tile, relocated with its guard
 *  verbatim: a GRADUATED token, or one whose raise is not indexed, renders
 *  NO chip — 100% and 0% would both be claims about a mechanism that is
 *  finished or unknown. Every canonical fair launch carries
 *  `raisedSol: null`, so this is absent on them by design, exactly as the
 *  tile was. */
function DockTokenCurveChip({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  // Chain-correct: tv2CurveFacts measures against the LAUNCH'S OWN graduation
  // point (85 SOL / 4.2 ETH) in its own raw units. This divided by
  // `l.graduationSol`, which serializeForCard sets to 0 off Solana — so the
  // chip vanished on every Robinhood launch rather than showing its real fill.
  const curvePct = l.phase === "live" ? tv2CurveFacts(token).bondingPct : null;
  if (curvePct == null) return null;
  const pctLabel = `${curvePct.toFixed(0)}%`;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-300"
      title={`This token's bonding curve is ${pctLabel} of the way to graduation — it graduates to a pool at 100%.`}
      data-testid="dock-semi-header-curve"
    >
      <Flame size={11} className="text-green-400" />
      {curvePct.toFixed(0)}%
    </span>
  );
}

function DockSessionDiamondTile() {
  const rewards = useDiamondRewards();
  const sessionDiamonds = rewards?.bonus ?? 0;
  return (
    <HeaderGridIcon
      plain
      wide
      tone="green"
      label="Diamond rewards"
      desc="Diamonds you have earned this session — the same running total the PTS counter in the left rail is showing."
      count={sessionDiamonds > 0 ? String(sessionDiamonds) : undefined}
      icon={<DiamondGlyph size={15} />}
    />
  );
}

/** THE LAUNCH ENGAGEMENT BAR — the pre-sale + creator-token equivalent of
 *  the market's MarketEngagementRow.
 *
 *  Founder: "preserving the bottom engagement metrics bar with heart,
 *  repost, and comment … Restore the bottom engagement metrics bar to
 *  both."
 *
 *  ⚠️⚠️ WHAT THIS IS NOT, AND WHY. It is NOT MarketEngagementRow fed
 *  through launchToPredictionShape. That path is a DOCUMENTED SILENT
 *  NO-OP for a token and it has already burned this repo once: the shape
 *  mints a `t-<ticker>-<mint8>` slug, and MarketEngagementRow early-returns
 *  on `slug.startsWith("t-")` BEFORE its POST — so every ♥ / repost /
 *  bookmark moved a number, wrote nothing, and died on unmount (its
 *  mount-time GET has no such guard and 404'd). The whole story is in the
 *  header of CreatorTokenTimelineList, which ripped that wiring out on
 *  2026-07-31 and replaced it with what is assembled here.
 *
 *  EVERY CONTROL WRITES SOMETHING REAL. That was the acceptance test:
 *    ♥  CueCardReactions on a lifted useCardEngagement store → POST
 *       /api/cue-hearts (the CueHeart ledger), optimistic bump REVERTED on
 *       any non-2xx/401, server-side 1h cooldown reconciled into the local
 *       `sigma:heart:<mint>` stamp on a 429, real totals rehydrated by the
 *       batch GET on mount. Plus the app-wide DiamondRewards sequence.
 *    ⇄  useTokenQuote().repost → POST /api/posts { quotedLaunchMint }.
 *       This is the SHIPPED launch-repost path (the launchpad list rows'
 *       RepostEntryMenu and the wallet panel's "share to timeline" both
 *       call it); it creates a real token Q-card post on the user's
 *       timeline and toasts 401 / failure honestly instead of pretending.
 *    💬 useTokenQuote().openQuote → the real CreatePostModal pre-set to
 *       this launch, which posts with `quotedLaunchMint` + the user's text.
 *       A launch has NO reply thread anywhere in this app — there is no
 *       launch-side comment table and no endpoint that would back one — so
 *       "comment" is wired to the thing the app actually does with an
 *       opinion about a token: a post carrying its Q-card. The button opens
 *       a composer; nothing is written until the user submits it.
 *    ⋮  CueCardMenu — the locked six (Post / Quote Post / Send via DM /
 *       Pin to Live Room / Video Overlay / React with Video), unchanged,
 *       with its own real DM picker and Clip Studio.
 *
 *  COUNTS. The ♥ shows a REAL number: the CueHeart ledger total, on top of
 *  the same `seedHearts`/`seedDiamonds` baseline the cue card that OPENED
 *  this dock is rendering — so the two never contradict each other. Both
 *  seeds return literal 0 with the viewer's demo switch off, so then the
 *  bar shows the ledger and nothing else. The repost
 *  and comment buttons carry NO count, deliberately: nothing in this app
 *  aggregates posts-quoting-a-mint, and a number with no source is the one
 *  thing this file has refused round after round.
 *
 *  LAYOUT is the SHIPPED row, not a new one — CreatorTokenTimelineList's
 *  strip: CueCardReactions filling the line, then the row's own triggers,
 *  then ⋮. Order there is the DEFAULT ◆ left · ♥ right (the 2026-08-03
 *  ♥-first flip is scoped to square cue cards and carousel cards, which
 *  this is not), so this row inherits it and the two agree. */
function DockLaunchEngagementRow({
  launch,
  subject,
}: {
  launch: LaunchCardData;
  subject: "pre-sale" | "token";
}) {
  const demo = useDemoMode();
  // One-item store. The array identity would change every render, but the
  // hook keys its effects on `items.map(i => i.id).join("|")`, so this
  // memo is about render cost, not correctness.
  const items = useMemo(
    () => [
      {
        id: launch.mint,
        hearts: seedHearts(launch.mint, demo),
        diamonds: seedDiamonds(launch.mint, demo),
      },
    ],
    [launch.mint, demo]
  );
  const { heartsOf, diamondsOf, isHearted, onHeart, showToast, toastPortal } =
    useCardEngagement(items);
  const { openQuote, repost, composer } = useTokenQuote();
  // "posting" is flipped SYNCHRONOUSLY on click — it is the double-submit
  // guard as much as the affordance (the same shape PanelDashboardTab's
  // share button uses). `done` is only set on a resolved call.
  const [reposting, setReposting] = useState(false);
  const [reposted, setReposted] = useState(false);
  // ♥ and ◆ are separate slots in this row (they used to be one
  // CueCardReactions), so the heart reports BOTH rects itself — the reward
  // flight still starts at the ♥ and lands on the ◆, unchanged.
  const heartRef = useRef<HTMLSpanElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  // The 📣 slot, mirroring the Predictions row: a global 6h cooldown read
  // BEFORE the composer opens, so the control is a countdown rather than a
  // button that fails at POST time.
  const callCooldown = useCalloutCooldownRemaining();
  const [callOpen, setCallOpen] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const onRepost = useCallback(async () => {
    if (reposting) return;
    setReposting(true);
    // `repost` owns the fetch AND the user-facing toast for 401 / failure
    // (it was fixed for exactly that reason — see its comment).
    //
    // ⚠️ BUT ITS RETURN VALUE IS LOAD-BEARING HERE, and an adversarial pass
    // caught this: the first cut called `setReposted(true)` unconditionally,
    // so a signed-out user got the honest "Sign in to repost." toast AND a
    // permanently green ⇄ whose tooltip claimed "Reposted $X to your
    // timeline." That is the same "moves a state, writes nothing" failure
    // this whole bar was built to avoid — just wearing a colour instead of a
    // number. `repost` now returns whether the post was actually created, and
    // the persistent state is gated on it.
    // LaunchCardData is declared as "the same shape FakeSigmaLaunch uses"
    // (serialize.ts) and is structurally assignable to it — the same reason
    // CueCardMenu can hand a LaunchCardData straight to CreatePostModal's
    // `quotedLaunch`. No cast, so a future divergence in either type is a
    // compile error here rather than a runtime surprise.
    const ok = await repost(launch);
    if (!alive.current) return;
    setReposting(false);
    if (ok) setReposted(true);
  }, [launch, repost, reposting]);

  // The callout submit, lifted verbatim from the feed's creator-token rows so
  // the two surfaces record a call identically. It THROWS on a real failure so
  // the composer stays open with the thesis intact; a 429 resolves instead, so
  // hitting the cooldown closes cleanly with an honest toast.
  const submitCall = useCallback(
    async (quote: string) => {
      const result = await postCallout({
        subjectKind: "TOKEN",
        subjectId: launch.mint,
        subjectName: launch.name,
        quote,
      });
      if (!result.ok) {
        showToast(
          <span>
            On cooldown — you can call again in{" "}
            <b>{formatCalloutCooldown(result.remainingMs)}</b>.
          </span>
        );
      }
      setCallOpen(false);
    },
    [launch.mint, launch.name, showToast]
  );

  const hearts = heartsOf(launch.mint, items[0].hearts);
  const diamonds = diamondsOf(launch.mint, items[0].diamonds);
  const hearted = isHearted(launch.mint);

  return (
    <div
      className={cn(CARD, "px-2 py-1.5")}
      data-testid="dock-semi-launch-engagement"
    >
      {/* ⚠️ THIS ROW IS A DELIBERATE MIRROR OF THE PREDICTIONS ROW, slot for
          slot (founder 2026-08-06: "match the exact metric layout used in the
          Predictions semi-expanded modal").
          MarketEngagementRow's compact variant is
          `justify-between` with six slots in ITS documented founder order —
          heart · repost · comment · callout · ◆ · ⋮ — so that is the order,
          the spacing and the typography here too, and the two side buttons are
          literally its own exported EngagementButton rather than a lookalike
          that would drift the first time either was touched.

          WHAT IT DOES NOT COPY IS THE DATA, because a launch is not a market.
          EngagementButton prints its count ONLY when count > 0, which is what
          lets this row be structurally identical without inventing anything:
          ♥ and ◆ carry the launch's real figures (the /api/cue-hearts ledger
          via useCardEngagement), and repost / comment / call pass 0 and render
          icon-only because nothing in this app aggregates posts-quoting-a-mint
          or calls-on-a-mint. The Predictions row does exactly the same with
          its own Call, which is hardcoded to `count={0}`.

          The ♥+◆ pair used to be ONE <CueCardReactions/>, whose own
          justify-between put ◆ in the middle of this row instead of
          second-to-last. Splitting them is the whole layout change; the heart's
          DiamondRewards flight is preserved by reporting the same
          {heartRect, diamondRect} pair that component reported. */}
      <div className="flex items-center justify-between">
        {/* The wrapper carries the ref, not the button — EngagementButton is a
            plain function component, and this is also exactly how the
            Predictions row anchors its own heart. */}
        <span ref={heartRef} className="relative inline-flex">
          <EngagementButton
            icon={
              <Heart
                size={13}
                className={hearted ? "fill-rose-400 text-rose-400" : ""}
                strokeWidth={2}
              />
            }
            count={hearts}
            active={hearted}
            activeClass="text-rose-300"
            label={hearted ? "Unheart" : "Heart"}
            onClick={() =>
              onHeart(launch.mint, {
                heartRect: heartRef.current?.getBoundingClientRect() ?? null,
                diamondRect:
                  diamondRef.current?.getBoundingClientRect() ?? null,
              })
            }
            compact
          />
        </span>
        <EngagementButton
          icon={
            <Repeat2
              size={14}
              className={reposted ? "text-emerald-300" : ""}
              strokeWidth={2}
            />
          }
          count={0}
          active={reposted}
          activeClass="text-emerald-300"
          label="Repost"
          onClick={() => void onRepost()}
          compact
        />
        <EngagementButton
          icon={<MessageCircle size={13} strokeWidth={2} />}
          count={0}
          active={false}
          activeClass="text-blue-300"
          label="Reply"
          onClick={() => openQuote(launch)}
          compact
        />
        {/* Call — the same two states the Predictions row has: a disabled
            countdown chip while the GLOBAL 6h callout cooldown runs, else the
            trigger. Same copy, same formatter, same sizes. It opens the
            quote-first composer; the callout is only recorded when the user
            submits a thesis from it, which is the shipped behaviour on the
            feed's creator-token rows. */}
        {callCooldown > 0 ? (
          <button
            type="button"
            disabled
            aria-label={`On cooldown — call again in ${formatCalloutCooldown(
              callCooldown
            )}`}
            title={`On cooldown — call again in ${formatCalloutCooldown(
              callCooldown
            )}`}
            className="inline-flex items-center gap-1 text-ink-600 cursor-not-allowed"
          >
            <Megaphone size={14} strokeWidth={2} />
            <span className="font-bold tabular-nums text-[10px]">
              {formatCalloutCooldown(callCooldown)}
            </span>
          </button>
        ) : (
          <EngagementButton
            icon={<Megaphone size={14} strokeWidth={2} />}
            count={0}
            active={false}
            activeClass="text-green-300"
            label="Call"
            onClick={() => setCallOpen(true)}
            compact
          />
        )}
        {/* ◆ — borderless green metric, second-to-last. Byte-identical
            classes to the Predictions row's diamond chip. */}
        <span
          ref={diamondRef}
          data-testid="engagement-diamonds"
          className="inline-flex items-center gap-1 text-[10px] font-bold tabular-nums text-green-300"
          title={`${diamonds.toLocaleString()} diamond reward points`}
        >
          <DiamondGlyph size={11} glow />
          <span key={diamonds} className="sigma-count-pop">
            {formatEngagementCount(diamonds)}
          </span>
        </span>
        <CueCardMenu
          label={launch.name}
          displayName={`$${launch.ticker}`}
          quotedLaunch={launch}
          share={{
            title: launch.name,
            subtitle: `$${launch.ticker} ${subject}`,
            avatarUrl: launch.imageUrl ?? undefined,
            message: `Check out ${launch.name} — $${launch.ticker}`,
          }}
          onToast={showToast}
        />
      </div>
      {/* The callout composer — one instance, keyed to this launch. Quote-first,
          exactly as the feed's creator-token rows mount it. */}
      {callOpen && (
        <MarketQuoteComposer
          open
          onClose={() => setCallOpen(false)}
          market={launchToPredictionShape(launch)}
          onSubmit={submitCall}
          calloutMode
          title="Make your call"
          ctaLabel="📣 Call it"
          ctaBusyLabel="Calling…"
          placeholder="Add your thesis (optional)…"
          dialogLabel="Make your call"
          icon={<Megaphone size={14} className="text-green-300" />}
        />
      )}
      {/* Both portal to <body>; they are rendered here so their lifetime is
          the bar's. */}
      {composer}
      {toastPortal}
    </div>
  );
}

/** The LAUNCH LINK TILES — Telegram · Website · X · Contract.
 *
 *  Round 42: extracted out of DockPresaleActionRow so the creator-token
 *  row renders the IDENTICAL tiles (same order, same icons, same URL
 *  normalisation, same Popover) instead of a second hand-written copy.
 *  Both rows read the same `launch.socials` bag, so a divergence here
 *  would be a bug in one of them by definition.
 *
 *  Every social tile is conditional: `socials` is a free-form JSON bag on
 *  TokenLaunch and creators routinely fill none of it, so a tile with no
 *  href must not render (a dead Globe that goes to "https://undefined" is
 *  worse than no Globe). The CONTRACT tile is unconditional because a
 *  launch row always has a mint — it is the one external link every
 *  launch, pre-sale or live, genuinely has. */
/** Alerts tile — shared by all three dock rows.
 *
 *  2026-08-27: THE ALERT ENGINE IS REAL, and this tile is wired to it.
 *  It used to flash "coming soon" because nothing evaluated an alert; the
 *  Alert model + /api/alerts + the evaluation sweep now exist, so the tile
 *  opens the shared alert menu instead. Every bell in the app is this same
 *  AlertAnchor, so an alert armed here shows up in the center dock's
 *  Alerts panel and in the notification bell without any per-surface
 *  wiring. The tile fills green while the subject has an armed alert. */
function DockAlertsTile({
  desc,
  mint,
  label,
}: {
  desc: string;
  mint: string;
  /** Ticker, for the Alert row's denormalized subjectLabel. */
  label: string;
}) {
  return (
    <AlertAnchor subjectId={mint} subjectLabel={label}>
      {({ toggle, armed }) => (
        <HeaderGridIcon
          tone={armed > 0 ? "green" : "neutral"}
          label={armed > 0 ? `Alerts (${armed})` : "Alerts"}
          desc={desc}
          icon={<Bell size={15} fill={armed > 0 ? "currentColor" : "none"} />}
          onClick={toggle}
        />
      )}
    </AlertAnchor>
  );
}

/** Watchlist tile — the REAL favorites store, keyed by mint, exactly as
 *  HeaderActionRow's star does it: same localStorage set the DEX star column,
 *  the cue-card stars and the bottom bar's Watchlist drawer all read, same
 *  filled/yellow + label swap when the mint is on it. */
function DockWatchlistTile({
  mint,
  subject,
}: {
  mint: string;
  subject: "pre-sale" | "token";
}) {
  const favorites = useLocalFavorites();
  const watched = favorites.has(mint);
  return (
    <HeaderGridIcon
      tone={watched ? "yellow" : "neutral"}
      label={watched ? "On your watchlist" : "Watchlist"}
      desc={
        watched
          ? `Remove this ${subject} from your watchlist.`
          : `Add this ${subject} to your watchlist.`
      }
      icon={<Star size={15} fill={watched ? "currentColor" : "none"} />}
      onClick={() => {
        const nowOn = favorites.toggle(mint);
        flashItemToast(
          nowOn ? "Added to your watchlist" : "Removed from your watchlist"
        );
      }}
    />
  );
}

/* ── The semi modal's OWN alert + watchlist controls (2026-10-09) ─────
 *
 *  Founder: "alert and watchlist buttons on aggregated tokens."
 *
 *  ⚠️ READ THIS BEFORE YOU GO LOOKING FOR THE GATE THAT HID THEM. There
 *  wasn't one. The two tiles directly above (DockAlertsTile /
 *  DockWatchlistTile) are the only alert/watchlist controls ever written
 *  for this file, and the rows that mount them — DockPresaleActionRow,
 *  DockTokenActionRow, DockMarketActionRow — are DEAD CODE: nothing in
 *  the repo renders any of the three. So the semi modal had NO alert and
 *  NO watchlist control for ANY token; the only live pair in the token
 *  flow is HeaderActionRow's, in the FULL trade view, which a pre-sale
 *  cannot reach at all (no ⤢ by founder rule) and an aggregated pair can
 *  only reach as a resolved stub.
 *
 *  Reviving a whole action row was deliberately NOT the fix: it drags in
 *  four link tiles plus Creator Rewards / Liquidity, two controls that do
 *  nothing but flash "coming soon" — new dead controls, which is the
 *  exact thing this pass exists to remove. These two are the two the
 *  founder asked for and nothing else, and they ride the SAME stores the
 *  rest of the app rides: the `sigma:dex-favorites` localStorage set
 *  (useLocalFavorites — the DEX star column, the cue-card stars and the
 *  bottom bar's Watchlist drawer all read it) and AlertAnchor (POST
 *  /api/alerts — every bell in the app, one Alerts panel).
 *
 *  They render for EVERY token the semi opens, launched or aggregated.
 *  That is additive by construction: nothing was there to take away. */

/** Is this semi's subject an AGGREGATED pair rather than a Sigma launch?
 *
 *  /api/market-tokens rows are keyed `"<chain>:<tokenAddress>"` —
 *  dexScreenerData.ts calls it, in those words, "a chain-scoped identity,
 *  unique per row", and it is the ONE place in the repo that mints a `:`
 *  identity. Every by-mint route guards with isValidMintParam (base58 or
 *  0x…), which `:` fails by construction, so a `:` identity can never
 *  resolve a TokenLaunch row. Cheap, exact, and no round trip.
 *
 *  ⚠️ ONE-WAY TEST. A real base58 mint Sigma has simply never indexed
 *  looks like a launch here, and only the server can settle it (GET
 *  /api/launchpad/[mint] 404s on it). The synthesized DEMO screener rows
 *  are in that bucket too — dexScreenerData keys them `<ticker>sigmadex`
 *  whether or not their own `isSigma` is false. Hosts that already KNOW
 *  should say so: DexScreener carries `row.isSigma` per row, and
 *  DockTokenSemiView/Redesign take an explicit `aggregated` prop that
 *  wins over this derivation. Wiring that prop at the DEX call site is a
 *  one-line follow-up in a file this pass does not own.
 *
 *  ⚠️ AND IT IS ONLY EVER USED FOR THESE TWO THINGS: whether the alert
 *  engine can evaluate the subject, and whether the banner is an ad slot.
 *  It is NOT a licence to paint a chain marker — TokenRow.tsx:43 carries
 *  a standing founder decision, "NO CHAIN BADGE, BY FOUNDER DECISION
 *  (2026-08-28)", because the whole point of this surface is that you do
 *  not care which chain a token is on. Nothing here contradicts it. */
function isAggregatedSubject(mint: string): boolean {
  return mint.includes(":");
}

/** Price/market-cap alerts for the semi's subject — the tab strip's 24px
 *  hollow toggle, filled green with the armed count while any alert on
 *  this mint is live.
 *
 *  THE AGGREGATED CASE REFUSES OUT LOUD INSTEAD OF ARMING, and that is
 *  not caution — it is the sweep's own arithmetic. runAlertSweep
 *  (src/lib/alerts.ts) resolves every ARMED row's subjectId against
 *  `prisma.tokenLaunch.findUnique({ mint })` and, on a miss, does
 *  `out.skipped++; continue;` — forever, with no notification and no
 *  trace in the UI. POST /api/alerts would happily STORE an alert on an
 *  external pair (it validates the metric and the threshold, not the
 *  subject), so arming here would hand the user a row in their Alerts
 *  panel that can never fire. That is a dead control wearing a
 *  confirmation toast. The button therefore stays, stays enabled, and
 *  says why.
 *
 *  What has to exist for it to arm: the pair needs a TokenLaunch row with
 *  indexer-maintained lastPriceUsd / marketCapUsd / change24hPct — i.e.
 *  the aggregator pairs have to be indexed, not just displayed. */
function SemiTokenAlertControl({
  mint,
  ticker,
  aggregated,
}: {
  mint: string;
  /** Denormalized onto the Alert row so it still reads later. */
  ticker: string;
  aggregated: boolean;
}) {
  if (aggregated) {
    const why = `Alerts read Sigma's own indexed figures. $${ticker} trades on an outside pair Sigma doesn't index, so an alert on it could never be evaluated.`;
    return (
      <button
        type="button"
        onClick={() => flashItemToast(why)}
        aria-label={`Alerts unavailable for $${ticker}`}
        title={why}
        data-testid="dock-semi-alerts-unavailable"
        className={cn(SEMI_TOGGLE_SM, SEMI_TOGGLE_OFF, "opacity-60")}
      >
        <BellRing size={13} />
      </button>
    );
  }
  return (
    <AlertAnchor subjectId={mint} subjectLabel={ticker}>
      {({ toggle, armed }) => (
        <button
          type="button"
          onClick={toggle}
          aria-label={
            armed > 0
              ? `${armed} alert${armed === 1 ? "" : "s"} armed on $${ticker} — open alerts`
              : `Set a price alert on $${ticker}`
          }
          title={armed > 0 ? `Alerts (${armed})` : "Set a price alert"}
          data-testid="dock-semi-alerts"
          className={cn(
            SEMI_TOGGLE_SM,
            armed > 0 ? SEMI_TOGGLE_ON : SEMI_TOGGLE_OFF
          )}
        >
          <BellRing size={13} fill={armed > 0 ? "currentColor" : "none"} />
        </button>
      )}
    </AlertAnchor>
  );
}

/** Watchlist star for the semi's subject — the REAL favorites store.
 *
 *  No aggregated branch, deliberately: `sigma:dex-favorites` is a
 *  mint-keyed localStorage set with no server behind it, so it holds a
 *  chain-scoped `base:0x…` identity exactly as well as a Solana mint —
 *  and DexScreener's own star column already stars external rows by this
 *  same `launch.mint`. Starring an aggregated pair here therefore shows
 *  up in the bottom bar's Watchlist drawer and on its DEX row, which is
 *  the whole reason it is honest to offer it. */
function SemiTokenWatchlistControl({
  mint,
  ticker,
  subject,
  favoriteKey,
}: {
  mint: string;
  ticker: string;
  subject: "pre-sale" | "token";
  /** THE IDENTITY THIS STAR WRITES, when it differs from `mint`.
   *
   *  ⚠️ ONE TOKEN MUST HAVE ONE WATCHLIST KEY, AND FOR AN AGGREGATED PAIR
   *  THAT KEY IS NOT ITS MINT. `sigma:dex-favorites` is shared with the DEX
   *  screener and the For You board, and both of those key an external row by
   *  `chain:address` — dexScreenerData's row mapper literally sets
   *  `mint: `${chain}:${tokenAddress}`` and the board filters on the matching
   *  `key`. The semi, however, is opened for those rows by useCenterDockOpen,
   *  which passes the BARE address as `mint` on purpose (a `chain:address`
   *  string is a malformed pubkey and broke sigma.buy() — see that file's
   *  2026-08-28 note).
   *
   *  So without this prop the star wrote the bare address, no other surface
   *  could read it, and the token silently never appeared on the watchlist it
   *  had just confirmed adding. Trading keeps the bare mint; favourites take
   *  the chain-scoped key. Omitted → `mint`, which is correct for every
   *  Sigma-launched subject, where the two are the same string. */
  favoriteKey?: string;
}) {
  const favorites = useLocalFavorites();
  /** The favourites identity. See the prop's note — NOT interchangeable with
   *  `mint` on an aggregated pair. */
  const favKey = favoriteKey ?? mint;
  const watched = favorites.has(favKey);
  return (
    <button
      type="button"
      aria-pressed={watched}
      onClick={() => {
        // ⚠️ BRANCH ON THE PRE-CLICK STATE, NOT ON toggle()'s RETURN.
        // `toggle` returns false for BOTH "removed" and "refused at the 500
        // cap", so trusting it told a user at the cap "Removed from your
        // watchlist" about a token that was never on it — a confirmation of
        // something that did not happen. (The Stocks row's own star, removed
        // 2026-11-25 when Stocks moved onto the Memes card, branched the same
        // way; this ★ is now the only Trenches writer for tokens and stocks.)
        if (watched) {
          favorites.toggle(favKey);
          flashItemToast("Removed from your watchlist");
          return;
        }
        flashItemToast(
          favorites.toggle(favKey)
            ? "Added to your watchlist"
            : "Your watchlist is full (500). Remove one to star another."
        );
      }}
      aria-label={
        watched
          ? `Remove $${ticker} from your watchlist`
          : `Add this ${subject} to your watchlist`
      }
      title={watched ? "On your watchlist" : "Watchlist"}
      data-testid="dock-semi-watchlist"
      className={cn(
        SEMI_TOGGLE_SM,
        watched ? SEMI_TOGGLE_ON_YELLOW : SEMI_TOGGLE_OFF
      )}
    >
      <Star size={13} fill={watched ? "currentColor" : "none"} />
    </button>
  );
}

function DockLaunchLinkTiles({
  launch,
  /** Only reaches the Telegram hover copy. */
  subject,
}: {
  launch: LaunchCardData;
  subject: "pre-sale" | "token";
}) {
  const socials = launch.socials ?? {};
  return (
    <>
      {socials.telegram && (
        <HeaderGridIcon
          tone="neutral"
          label="Telegram"
          desc={`Join the Telegram community for this ${subject}.`}
          href={
            /^https?:\/\//i.test(socials.telegram)
              ? socials.telegram
              : `https://t.me/${socials.telegram.replace(/^@/, "")}`
          }
          icon={<Send size={15} />}
        />
      )}
      {socials.website && (
        <HeaderGridIcon
          tone="neutral"
          label="Website"
          desc={socials.website}
          href={
            /^https?:\/\//i.test(socials.website)
              ? socials.website
              : `https://${socials.website}`
          }
          icon={<Globe size={15} />}
        />
      )}
      {socials.twitter && (
        <HeaderGridIcon
          tone="neutral"
          label="X / Twitter"
          desc={socials.twitter}
          href={
            /^https?:\/\//i.test(socials.twitter)
              ? socials.twitter
              : `https://x.com/${socials.twitter.replace(/^@/, "")}`
          }
          icon={<XLogo size={14} />}
        />
      )}
      <HeaderGridIcon
        tone="neutral"
        label="Contract"
        desc={launch.mint}
        href={`https://solscan.io/token/${launch.mint}`}
        icon={<Link2 size={15} />}
      />
    </>
  );
}

/** Pre-sale icon row — HeaderActionRow's tile set, minus the two entries
 *  a pre-sale cannot honestly offer, plus the two it can.
 *
 *  DROPPED: "Liquidity" (there is no pool until the curve graduates —
 *  offering "add liquidity and earn a share of trading fees" on a token
 *  that has never traded is a lie) and "Creator Rewards" (the fee stream
 *  those rewards come from doesn't start until launch).
 *  ADDED: the curve-fill tile (the pre-sale's headline number, in the
 *  blue tone) and Contract → Solscan, which is the one external link a
 *  pre-sale always has. */
function DockPresaleActionRow({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  // USD-first: the fill tooltip states dollars at the live rate FOR THIS
  // LAUNCH'S CHAIN — SOL on Solana, ETH on Robinhood. It used useSolUsd()
  // unconditionally against a wei figure.
  const { feeChain, raisedNative, graduationNative, bondingPct: pct } =
    tv2CurveFacts(token);
  const { price: fillNativeUsd } = useNativeUsd(feeChain);
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-presale-icons"
    >
      <DockAlertsTile
        desc="Get raise & launch alerts for this pre-sale."
        mint={l.mint}
        label={l.ticker}
      />
      <DockWatchlistTile mint={l.mint} subject="pre-sale" />
      <DockLaunchLinkTiles launch={l} subject="pre-sale" />
      {pct != null && (
        <HeaderGridIcon
          wide
          tone="blue"
          label="Pre-sale fill"
          desc={
            fillNativeUsd != null && raisedNative != null && graduationNative != null
              ? `$${Math.round(raisedNative * fillNativeUsd).toLocaleString()} of $${Math.round(
                  graduationNative * fillNativeUsd
                ).toLocaleString()} committed to this pre-sale.`
              : "Committed funds toward this pre-sale's fixed target."
          }
          count={`${pct.toFixed(0)}%`}
          icon={<Flame size={14} />}
        />
      )}
      {/* ♥ moved to the bottom engagement bar (round 44) — see
          DockSessionDiamondTile for why it is a move, not a deletion. */}
      <DockSessionDiamondTile />
    </div>
  );
}

/** Creator-token icon row — round 42.
 *
 *  The founder's ask was that the token modal get "the same header
 *  graphic, icon set and hover treatment". The token's honest link set is
 *  RICHER than a pre-sale's, so this is HeaderActionRow's full tile list
 *  (the expanded trading page's own row) rather than the pre-sale subset:
 *  the two entries a pre-sale had to drop are both legitimate here —
 *  Liquidity (there is a pool); Creator Rewards went with the retired
 *  contract (beta item 24, 2026-10-23). Order matches HeaderActionRow exactly:
 *    Alerts · Watchlist · Telegram · Website · X · Contract ·
 *    Liquidity · ♥ · ◆
 *  with Contract slotted after the socials, matching where the pre-sale
 *  row already puts it, so the two dock rows read as one system.
 *
 *  Liquidity still has no real flow behind it — but
 *  as of 2026-08-12 they no longer PRETEND to. Handed neither href nor
 *  onClick, HeaderGridIcon mounts a plain <button onClick={undefined}>: a
 *  toned ring with a hover state and a tooltip describing behaviour, which
 *  swallowed the click. They now flash the house toast, the same answer
 *  HeaderActionRow's identical pair takes. Inventing a DESTINATION would
 *  still be worse than the honest tooltip; a dead button was not the
 *  alternative anyone signed off on. */
function DockTokenActionRow({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  // ── THE BONDING-CURVE TILE (round 44, founder: "Add a compact bonding
  // curve metric in the icon row") ─────────────────────────────────────
  // Same grammar as the pre-sale row's fill tile directly above — a `wide`
  // HeaderGridIcon carrying a % with the two operands in its hover card —
  // rather than a second style for the same kind of fact.
  //
  // The guard is DockCurveStrip's original one, unchanged: only a LIVE
  // (pre-graduation) launch that actually carries a raise figure against a
  // real target has an honest percentage.
  //   • A GRADUATED token has no curve left to fill. It renders NO TILE
  //     rather than a triumphant "100%", which would be a number about a
  //     mechanism that no longer exists — its liquidity is in a pool now,
  //     and the Liquidity tile two places to the left is the honest read.
  //   • A row with a null raise or a zero target renders no tile either;
  //     0% would assert "nothing raised" when the truth is "not indexed".
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-token-icons"
    >
      <DockAlertsTile
        desc="Get price & activity alerts for this token."
        mint={l.mint}
        label={l.ticker}
      />
      <DockWatchlistTile mint={l.mint} subject="token" />
      <DockLaunchLinkTiles launch={l} subject="token" />
      {/* "Creator Rewards" tile removed (beta item 24): the contract is
          retired — Gold Standard, Big Red and Bagwork are current. */}
      {/* Liquidity opens the Terminal's real Add Liquidity flow for this
          token's pool (?liquidityPool=<mint>, the deep link the token view
          and the feed's liquidity repost already use; LiquiditySection
          matches by mint). Only a GRADUATED Solana launch has a Sigma DEX
          pool to add to, so the tile shows only there, never a "coming
          soon" toast. New tab, like every link tile in the dock. */}
      {l.phase === "graduated" && l.chain === "solana" ? (
        <HeaderGridIcon
          tone="blue"
          label="Liquidity"
          desc="Add liquidity to the pool and earn a share of trading fees."
          href={`/launchpad?liquidityPool=${encodeURIComponent(l.mint)}`}
          icon={<Droplet size={16} fill="currentColor" strokeWidth={1.5} />}
        />
      ) : null}
      {/* ♥ moved to the bottom engagement bar (round 44). The ◆ tile and
          the Bonding-curve tile BOTH moved up to the hero's control row
          (2026-08-07, founder) — see DockTokenHeaderStats. Stating either
          number twice on one surface is what this row is avoiding. */}
    </div>
  );
}

/** Prediction icon row — the same HeaderGridIcon tiles the pre-sale and
 *  token rows use, carrying the market's REAL bundled figures (volume /
 *  liquidity / deadline / diamond reward). Each one hides when its field
 *  is null, which is the /open serializer's honesty contract:
 *  liquidityUsdc and diamondReward are nullable columns, not zeros.
 *
 *  ── Round 42: the LINK tiles ────────────────────────────────────────
 *  The founder asked for "the full creator icon row with website, smart
 *  contract, and related links". Until now this row carried STATS only,
 *  so a docked market had no way out to anything.
 *
 *  What it can honestly carry is decided entirely by
 *  LivePredictionCardData, which is a different payload from a launch's:
 *    • Market page  — `slug`. Every market has one; the page is where the
 *      long-form `description` (resolution criteria, context, sources)
 *      lives. This is the market's "website" — the Globe is pointed at
 *      the real destination rather than at nothing.
 *    • Contract     — `escrowAddress`, the per-market on-chain escrow
 *      PDA. Schema comment: "On-chain escrow (Solscan-verifiable)". This
 *      IS the smart contract, and it is `String?` — legacy AMM markets
 *      never got one — so the tile hides when it is null.
 *    • Creator      — `createdBy`, the REAL market author bundled into
 *      /open. Links to their Sigma profile. Optional on the payload
 *      (sources that don't carry it hand us null), so it hides too.
 *
 *  What it deliberately does NOT carry, and why, so nobody re-adds it:
 *  there is NO external website / X / Telegram for a prediction market.
 *  PredictionMarket has no socials JSON and no website column — those
 *  three tiles on the pre-sale/token rows read `launch.socials`, which
 *  has no analogue here. Inventing hrefs for them would put three dead
 *  links on every market, so the row carries the three real ones instead.
 *
 *  `slug` and `createdBy` are INTERNAL routes; HeaderGridIcon renders
 *  every `href` as a target=_blank anchor. That is intentional here: the
 *  dock is a persistent side column and the founder's whole point is that
 *  it does NOT navigate the page under you — opening these in a new tab
 *  keeps the docked market docked.
 *
 *  The market link is the ANCHOR form `/prediction-markets#<slug>`, which
 *  is the only permalink this app actually has — see the note at the tile
 *  itself. An earlier draft used `/prediction-markets/<slug>`, which 404s. */
function DockMarketActionRow({
  market,
  closesIn,
}: {
  market: LivePredictionCardData;
  closesIn: string | null;
}) {
  const volume = Number.parseFloat(market.volumeUsdc);
  const liq =
    market.liquidityUsdc != null
      ? Number.parseFloat(market.liquidityUsdc)
      : NaN;
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-market-icons"
    >
      {/* NO Alerts / Watchlist tiles on a market (audit F231). Both used to
          flash "coming soon": nothing evaluates a market alert, and the
          watchlist store (useLocalFavorites) is keyed by MINT and resolved
          through GET /api/launchpad/[mint]. A market has no mint, so filing
          its id there would plant a permanently-broken row in the user's real
          watchlist. Add the tiles back when a market-keyed store exists. */}
      {/* ── Links. Same slot in the row the launch rows put theirs in
          (straight after Alerts/Watchlist, before the metric tiles), so
          the three dock headers share one grammar. ── */}
      {/* ⚠️ THE HASH, NOT A PATH SEGMENT. `/prediction-markets/<slug>` does
          not exist — the (app) route group has a single
          prediction-markets/page.tsx and no [slug] directory, so that URL is
          a 404 on every market. The app's canonical market permalink is the
          anchor form, and four other consumers already build it that way:
          ExpandedMarketModal, MarketQuoteComposer, MarketEngagementRow and
          PredictionMarketCueCard. `slug` is non-optional on the payload, so
          there is deliberately no guard here — unlike its two neighbours
          below, this tile always renders. */}
      <HeaderGridIcon
        tone="neutral"
        label="Market page"
        desc="Open the full market page — resolution criteria, sources and the complete order history."
        href={`/prediction-markets#${market.slug}`}
        icon={<Globe size={15} />}
      />
      {market.createdBy && (
        <HeaderGridIcon
          tone="neutral"
          label="Creator"
          desc={`@${market.createdBy.username} created this market.`}
          href={`/profile/${market.createdBy.username}`}
          icon={<UserRound size={15} />}
        />
      )}
      {market.escrowAddress && (
        <HeaderGridIcon
          tone="neutral"
          label="Contract"
          desc={market.escrowAddress}
          href={`https://solscan.io/account/${market.escrowAddress}`}
          icon={<Link2 size={15} />}
        />
      )}
      {Number.isFinite(volume) && volume > 0 && (
        <HeaderGridIcon
          wide
          tone="green"
          label="Volume"
          desc="Total matched volume across both sides of this market."
          count={formatUsdc(market.volumeUsdc)}
          icon={<TrendingUp size={14} />}
        />
      )}
      {Number.isFinite(liq) && liq > 0 && (
        <HeaderGridIcon
          wide
          tone="blue"
          label="Liquidity"
          desc="Capital sitting in the market maker — how much size the book can absorb."
          count={formatUsdc(market.liquidityUsdc as string)}
          icon={<Droplet size={14} fill="currentColor" strokeWidth={1.5} />}
        />
      )}
      {closesIn && (
        <HeaderGridIcon
          wide
          tone="yellow"
          label="Closes"
          desc="Time left before this market stops accepting bets."
          count={closesIn}
          icon={<Clock size={14} />}
        />
      )}
      {market.diamondReward != null && market.diamondReward > 0 && (
        <HeaderGridIcon
          plain
          wide
          tone="green"
          label="Diamond rewards"
          desc="Diamond reward points granted for betting on this market."
          count={String(market.diamondReward)}
          icon={<DiamondGlyph size={15} />}
        />
      )}
    </div>
  );
}

/** One cell of a dock facts grid — a small caps label over a bold value.
 *  Shared by the pre-sale facts block and the market meta block so the
 *  two dense bottoms read as the same system. */
function DockFact({
  label,
  value,
  title,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  tone?: "blue";
}) {
  return (
    <div className="min-w-0 px-2 py-1.5" title={title}>
      <div className="truncate text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 truncate text-[12px] font-extrabold tabular-nums",
          tone === "blue" ? "text-blue-200" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

/** One cell of the hairline stat strip under the chart.
 *
 *  Round 43: the strip is now ONE line, not two. It was a stacked
 *  label-over-value cell (9px caps + 12px number + padding = 47px of a
 *  776px column on a 1440×900 Mac); it is now label and value side by side
 *  on a single 20px baseline. Same three facts, same sources, same
 *  tabular-nums — 27px cheaper, which on the Creators view is the
 *  difference between the trade ticket sitting above the fold and below
 *  it. `title` carries the long form for the cells that have one. */
/** The chart card's hairline stat cell. Exported for the live room, which
 *  renders the identical strip under its chart. */
export function StripStat({
  label,
  value,
  tone,
  title,
  size = "sm",
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
  title?: string;
  /** ── CELL SCALE — "sm" is what this component has always drawn ──────────
   *
   *  "sm" (THE DEFAULT, and the default is the whole point): the 21.5px
   *  hairline row described above — 9px/700 caps + 11px/800 value on 2px
   *  padding. Every caller that existed before this prop keeps it by saying
   *  nothing, so THIS COMPONENT GAINING A SIZE CHANGES NOTHING for the dock's
   *  own semi-expanded card (the strip right under DockTv2Chart) or for the
   *  live ROOM's overlay strip. Both were measured unchanged after the prop
   *  landed; neither passes it.
   *
   *  "lg": the DEX (Decks) drawer's IN-FLOW strip under the GREEN LINE
   *  chart, and the pre-sale raise chart's strip (founder 2026-08-24:
   *  "same size as any bottom chart metrics")
   *  (founder 2026-08-15: "Make the price, 24h volume, and
   *  holders strip at the bottom of the green chart twice as tall and with
   *  bolder text"). 43.0px against 21.5 — exactly double, measured — with the
   *  label at 10px/800 and the value at 14px/900.
   *
   *  It is a SIZE, NOT A SKIN. Same three cells, same sources, same
   *  tabular-nums, same `text-ink-500` label and same up/down hexes; and
   *  still NO BACKGROUND OF ANY KIND — the plate/scrim/backdrop-blur that two
   *  earlier passes reached for are not coming back through this door. The
   *  height is spent on padding and glyphs only. */
  size?: "sm" | "lg";
}) {
  const lg = size === "lg";
  return (
    <div
      className={cn(
        "flex min-w-0 items-baseline justify-center px-1.5 first:justify-start last:justify-end",
        // 10.5px of padding on a 21px value line box = a 42px cell, which under
        // the row's own 1px `border-t` is the 43px that doubles 21.5 exactly.
        // Padding, not a `min-h-`: these cells are `items-baseline`, so a min
        // height would pool the slack UNDER the baseline and hang the numbers
        // off the top of the taller row instead of centring them in it.
        lg ? "gap-1.5 py-[10.5px]" : "gap-1 py-0.5"
      )}
      title={title}
    >
      <span
        className={cn(
          "shrink-0 uppercase tracking-wide text-ink-500",
          lg ? "text-[10px] font-extrabold" : "text-[9px] font-bold"
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          "truncate tabular-nums",
          lg ? "text-[14px] font-black" : "text-[11px] font-extrabold",
          tone === "up"
            ? "text-[#4ade80]"
            : tone === "down"
              ? "text-[#fb7185]"
              : "text-white"
        )}
      >
        {value}
      </span>
    </div>
  );
}

/** Range pills — the chart card's window control. Small enough to sit on
 *  the price-header row at the dock's ~496px content width. */
function DockRangePills({
  value,
  onChange,
}: {
  value: DockRange;
  onChange: (r: DockRange) => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-ink-950/60 p-0.5"
      role="group"
      aria-label="Chart range"
    >
      {DOCK_RANGES.map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => onChange(r)}
          aria-pressed={value === r}
          className={cn(
            "h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition",
            value === r
              ? "bg-[#242824] text-white"
              : "text-ink-500 hover:text-white"
          )}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

/* ── Token / presale ────────────────────────────────────────────── */

/** Fused price header + REAL chart + stat strip.
 *
 *  Data: the indexer's REAL series first (the exact useTv2Series chain
 *  the full V2 renders) for the SELECTED range, falling back to the V2's
 *  own procedural per-mint demo series so mock/preview entries — which
 *  have no indexed trades — still chart instead of sitting empty. That
 *  fallback is unchanged from v2, but it is now LABELLED ("sample") so a
 *  procedural curve is never mistaken for this token's real history.
 *
 *  ⚠️ EXPORTED (2026-08-11, founder: the live room's candlestick chart must BE
 *  this card, "do not build a new version"). The dock's own call site below is
 *  unchanged — it renders inside this file's <Tv2TokenProvider>, so it never
 *  had to think about the context. AN OUTSIDE CALLER DOES: the chart leg is
 *  DockTokenChartCard → DockTv2Chart → Tv2Chart → useTv2Display →
 *  useTv2TokenData, which reads CONTEXT rather than this `token` prop and
 *  THROWS outside a provider. So any external mount must be
 *      <Tv2TokenProvider value={t}><DockTokenChartCard token={t} /></…>
 *  with the SAME object on both, or it dies at runtime (it already did once).
 *  The card is a flex COLUMN with `flex-1 min-h-0`: give it a parent with a
 *  real height (a flex/grid box or an inset-0 layer), not an auto-height div,
 *  or the canvas has nothing to grow into.
 *
 *  ⚠️ THE RANGE IS OPTIONALLY CONTROLLED (2026-08-11, founder: "remove the
 *  redundant time selector in the top-right corner of the chart panels … the
 *  time control must be handled exclusively by the extendable arrow tool in
 *  the top-left"). The two new props are a PAIR and must be passed together:
 *
 *    hideRangePills  — drop DockRangePills from the price header.
 *    range/onRangeChange — hand the window to an OUTSIDE owner.
 *
 *  Passing `hideRangePills` WITHOUT `range` strands this card on a permanent
 *  "1D" with no reachable setter: the pills were the only thing calling
 *  setRange, and `range` feeds useTv2Series directly. That is the whole trap —
 *  hiding the control without moving it makes the chart's window
 *  UNCONTROLLABLE, which is strictly worse than the redundancy it removes.
 *  The dev-time invariant below shouts if anyone does it anyway.
 *
 *  BOTH DEFAULT TO TODAY'S BEHAVIOUR — pills shown, range owned here — so the
 *  DOCK'S OWN semi-expanded modal (which passes neither, one call site below)
 *  is untouched: there the pills are the only time control and must stay. */
export function DockTokenChartCard({
  token,
  hideRangePills = false,
  range: controlledRange,
  onRangeChange,
  hideHeader = false,
  stripSize = "sm",
  stripMetrics = "priceVolHolders",
  tradeMarks,
}: {
  token: Tv2TokenData;
  /** This session's fills, pinned to the candles inside the engine.
   *  Omit ⇒ no overlay — the Docking Station's own modal mount passes nothing
   *  and is unchanged. */
  tradeMarks?: { id: string; at: number; side: "buy" | "sell"; label?: string }[];
  /** Suppress the top-right range pills. Live-room / DEX-drawer mounts only —
   *  they move the window onto ChartSurface's top-left arrow tool. */
  hideRangePills?: boolean;
  /** Externally-owned window. Same controlled/uncontrolled idiom
   *  LaunchMiniChart already uses (`controlledRange ?? internalRange`). */
  range?: DockRange;
  onRangeChange?: (r: DockRange) => void;
  /** Drop the card's own MCap + 24h price header entirely.
   *
   *  ⚠️ CHARTSURFACE MOUNTS ONLY (founder 2026-08-16: "remove the Market Cap
   *  and percentage from the top of the chart completely"). Market cap now
   *  lives in the BOTTOM strip on every chart, so a header printing it again
   *  would be the same figure twice on one surface. The Docking Station's own
   *  semi-expanded modal omits this and keeps its header exactly as shipped.
   *
   *  This also retired `headerLeadPx`: that prop existed solely to slide THIS
   *  header clear of ChartSurface's collapse arrow, and a header that no
   *  longer renders has nothing to slide. */
  hideHeader?: boolean;
  /** Scale of the Price / 24h Vol / Holders strip at the bottom of this card.
   *
   *  ⚠️ SAME OMIT-IS-THE-GATE IDIOM AS `headerLeadPx` ABOVE. Defaulting to
   *  "sm" is the whole point: the Docking Station's own semi-expanded modal
   *  mounts this card directly and says nothing, so its 21.5px hairline strip
   *  is byte-for-byte what it has always been.
   *
   *  "lg" has exactly ONE caller — ChartSurface's candle mount — and that one
   *  caller is why this prop exists (founder 2026-08-15: "make the live room
   *  chart match the DEX drawer chart exactly"). The drawer's GREEN LINE chart
   *  already drew the doubled 43px strip from ChartSurface's own StripStat
   *  copy, but the moment EITHER surface switched to candles this card took
   *  over and brought its own 21.5px strip back — so the room, which opens on
   *  candles, never showed the doubled strip at all, and the drawer silently
   *  changed strip height on a Line⇄Candles toggle. One prop, one mount, both
   *  fixed: measured 22px → 43px in the room and drawer, dock modal unmoved. */
  stripSize?: "sm" | "lg";
  /** WHICH three cells the strip prints.
   *
   *  "priceVolHolders" — Price / 24h Vol / Holders, the card's shipped set and
   *  the default, so the dock's own modal is untouched.
   *
   *  "mcapPriceChange" — MCap / Price / 24h % (founder 2026-08-16), the one
   *  set every CHART surface now shows: drawer and live room, line and
   *  candles alike. Passed only by ChartSurface, which is also what moved
   *  market cap down here from the header. */
  stripMetrics?: "priceVolHolders" | "mcapPriceChange";
}) {
  const l = token.launch;
  const [internalRange, setInternalRange] = useState<DockRange>("1D");
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;
  if (
    process.env.NODE_ENV !== "production" &&
    hideRangePills &&
    controlledRange == null
  ) {
    console.error(
      "[DockTokenChartCard] hideRangePills without `range`: the chart window " +
        "is now stuck on 1D with no control anywhere. Pass range + onRangeChange."
    );
  }
  const mcapScale =
    l.priceUsd > 0 && l.marketCapUsd > 0 ? l.marketCapUsd : null;
  const real = useTv2Series(l.mint, range, mcapScale, NO_CALLOUTS);
  // No indexed series: the procedural sample stands in only with the viewer's
  // demo switch on (and wears the Sample chip); off, the plot says so.
  const viewerDemo = useDemoMode();
  const unindexed = real.series == null && !real.loading;
  const demo = unindexed && viewerDemo;
  const series =
    real.series ??
    (real.loading
      ? null
      : tv2DemoSeries(l.mint, viewerDemo)[range] ??
        tv2DemoSeries(l.mint, viewerDemo)["1D"] ??
        null);

  // Static, control-less ChartUi for the compact mount: V2's default look
  // (candles + grid + volume + crosshair, MCap axis), no indicator/callout
  // chrome — the ⤢ Expand is where the full controls live. Only the active
  // range label tracks the selected window — wherever that window is owned
  // (these pills in the dock's own modal, ChartSurface's arrow tool elsewhere).
  const ui = useMemo<ChartUi>(
    () => ({
      chartType: "candles",
      setChartType: () => {},
      showGrid: true,
      setShowGrid: () => {},
      showVolume: true,
      setShowVolume: () => {},
      crosshair: true,
      setCrosshair: () => {},
      indicators: [],
      toggleIndicator: () => {},
      showBubbles: false,
      setShowBubbles: () => {},
      priceMode: false,
      setPriceMode: () => {},
      scaleMode: "auto",
      setScaleMode: () => {},
      rangeLabel: range,
    }),
    [range]
  );

  const up = l.change24h >= 0;
  // FAIL CLOSED (2026-11-25): an unpriced row (an external pair whose USD
  // columns the sweep withheld arrives with priceUsd 0) has no price and no
  // 24h move to state. The strip prints "—" for both, untinted — never "0"
  // or a green "+0.0%". A priced row renders exactly as before.
  const priceKnown = Number.isFinite(l.priceUsd) && l.priceUsd > 0;
  const changeKnown = priceKnown && Number.isFinite(l.change24h);
  /* ⚠️ THE "CURVE" STAT CELL IS GONE (round 44) and the fact did not move
     far: it is now the Bonding curve TILE in DockTokenActionRow, by founder
     instruction ("Add a compact bonding curve metric in the icon row").
     Keeping both would have printed the same percentage twice, 60px apart,
     on the same screen — which is the duplication rounds 41–43 spent their
     whole budget removing. The tile carries strictly more: the % on its
     face, and BOTH operands plus the graduation rule in its hover card. */
  return (
    // THE FLEX-1 CHILD of the token column. min-h-0 is load-bearing: a flex
    // item's default min-height is its content, so without it this card
    // would refuse to shrink below the chart's natural size and the column
    // would overflow (i.e. the dock would scroll) on a short viewport
    // instead of the canvas giving way.
    <div
      className={cn(CARD, "flex min-h-0 flex-1 flex-col overflow-hidden")}
      data-testid="dock-semi-chart"
    >
      {/* PRICE HEADER — market cap + 24h change on the left, the range
          control on the right. One row, ~40px, replacing the v2 bubble's
          three bordered boxes.
          Round 43: the "MARKET CAP" caption moved onto the value's own
          baseline (it was a 9px line of its own above it) and the ⚠️ SAMPLE
          badge moved up here from its own full-width row at the card's base
          — see the note at that badge. */}
      {!hideHeader && (
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-0.5 pt-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
            MCap
          </span>
          <span className="truncate text-[19px] font-extrabold leading-none tabular-nums text-white">
            {fmtUsdCompact(l.marketCapUsd)}
          </span>
          <span
            className={cn(
              "shrink-0 text-[12px] font-extrabold tabular-nums",
              up ? "text-[#4ade80]" : "text-[#fb7185]"
            )}
          >
            {up ? "+" : ""}
            {l.change24h.toFixed(1)}%
          </span>
          {/* Honesty tag — the procedural fallback is DRAWN, not indexed.
              Round 41 gave this its own 22px full-width row at the bottom of
              the card, which is a whole eye line for a caveat. It is now a
              chip riding the price header: same claim, same condition, same
              wording in the tooltip, ~22px cheaper, and arguably better
              placed — it now sits next to the number it is qualifying
              rather than under the card it qualifies. */}
          {demo && (
            <span
              className="shrink-0 rounded border border-amber-400/30 bg-amber-500/10 px-1 py-px text-[8px] font-extrabold uppercase tracking-wider text-amber-300/90"
              title="Sample shape — a procedural curve, not this token's indexed trade history."
            >
              Sample
            </span>
          )}
        </div>
        {/* THE window control — top-right — for the DOCK'S OWN modal, where it
            is the only one there is. Suppressed at the live-room and DEX-drawer
            mounts (hideRangePills), which hand the same window to
            ChartSurface's top-left arrow tool instead so one chart never
            carries two time selectors. */}
        {!hideRangePills && (
          <DockRangePills value={range} onChange={setRange} />
        )}
      </div>
      )}

      {/* CHART — the real lightweight-charts engine, and the ONE element in
          the whole token view that absorbs the dock's spare height.
          Round 44: `flex-1 min-h-0` with DOCK_CHART_H demoted to a
          MINIMUM, replacing the fixed 104px box. Tv2Chart already carries a
          ResizeObserver that re-applies { width, height } to the chart on
          every container change, so this needs no plumbing on its side —
          the canvas simply gets bigger. Measured: 108px at 1440×900,
          214px at 1680×1000, against a flat 104 before. */}
      {/* overflow-hidden: below ~860px-tall viewports the flex slack goes
          negative and the inner box's DOCK_CHART_H minimum would otherwise
          ride OVER the stat strip below — clipping the canvas bottom is the
          honest degradation. */}
      <div className="min-h-0 flex-1 overflow-hidden px-1.5">
        <div
          className="relative h-full w-full select-none"
          style={{ minHeight: DOCK_CHART_H }}
          data-testid="dock-semi-tv2-chart"
        >
          {series ? (
            <DockTv2Chart series={series} ui={ui} tradeMarks={tradeMarks} />
          ) : unindexed ? (
            // A failed read is not an empty history — TradeViewV2's
            // ChartEmpty split: "Chart unavailable" vs "No trades yet".
            <div className="grid h-full w-full place-items-center px-4 text-center text-[11px] font-semibold text-ink-500">
              {real.error ? "Chart unavailable." : "No trades indexed yet."}
            </div>
          ) : (
            <div className="h-full w-full animate-pulse rounded-xl bg-ink-900/60" />
          )}
        </div>
      </div>

      {/* STAT STRIP — hairline row, no nested boxes. Three cells, always:
          the phase-dependent fourth ("Curve") moved to the icon row in
          round 44, which also makes this strip's WIDTH phase-invariant. */}
      <div className="mt-1 grid shrink-0 grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1">
        {stripMetrics === "mcapPriceChange" ? (
          <>
            {/* MCap · Price · 24h % — the CHART set (founder 2026-08-16).
                Market cap sits here because it was removed from the header
                above; printing it in both places would be one figure twice on
                one surface. The change cell is the only tinted one, and it
                carries the SAME up/down hexes StripStat already uses, through
                `tone` rather than a second colour vocabulary. */}
            <StripStat
              label="MCap"
              value={fmtUsdCompact(l.marketCapUsd)}
              size={stripSize}
            />
            <StripStat
              label="Price"
              value={priceKnown ? tv2FmtPrice(l.priceUsd) : "—"}
              size={stripSize}
            />
            <StripStat
              label="24h"
              value={
                changeKnown
                  ? `${l.change24h >= 0 ? "+" : ""}${l.change24h.toFixed(1)}%`
                  : "—"
              }
              tone={changeKnown ? (l.change24h >= 0 ? "up" : "down") : undefined}
              size={stripSize}
            />
          </>
        ) : (
          <>
            <StripStat
              label="Price"
              value={priceKnown ? tv2FmtPrice(l.priceUsd) : "—"}
              size={stripSize}
            />
            <StripStat
              label="24h Vol"
              value={fmtUsdCompact(l.volumeUsd24h)}
              size={stripSize}
            />
            <StripStat
              label="Holders"
              value={fmtCount(l.holders)}
              size={stripSize}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** Pre-sale raise card — REAL raisedSol / graduationSol. Stands in for
 *  the chart on a pre-sale, which by definition has no trade history:
 *  the v2 mount fell through to the procedural demo series and drew
 *  invented candles for a token that has never traded.
 *
 *  Round 41: the readout is now the SHARED PresaleProgressRing in the
 *  pre-sale BLUE, sized 104 for the dock's 494px column. The flat bar it
 *  replaces was a GREEN gradient with a green glow — the one place in the
 *  app where a pre-sale wore the live-token colour, and the thing the
 *  founder called out first. The ring's stroke-dashoffset transition is
 *  the sweep: the arc animates to its fill position on mount and re-sweeps
 *  whenever the raise moves, instead of a bar snapping to a width.
 *
 *  The left column states the same three SOL figures the full pre-sale
 *  detail surface leads with (raised / goal / still needed) so expanding
 *  never contradicts the dock. All three are the launch row's own
 *  numbers; `remaining` is goal − raised, not an estimate.
 *
 *  ── Round 44: this is the PRE-SALE's flex-1 child ─────────────────────
 *  A pre-sale has no chart to grow (it has never traded — that is the
 *  whole reason this card exists), so the surface's answer to "use all
 *  available real estate" is the thing the founder already singled out on
 *  it: "the spinning progress wheel showing fill status". The card takes
 *  the column's spare height and the RING SCALES INTO IT — measured with a
 *  ResizeObserver on the card's own content box, clamped to
 *  [RING_MIN, RING_MAX] so it can neither collapse to a dot on a short
 *  viewport nor swallow the 494px column on a tall one.
 *
 *  The FACTS strip moved inside this card (see below) so the pre-sale's
 *  fixed chrome pays for one card border and one stack gap instead of two. */
const PRESALE_RING_MIN = 80;
const PRESALE_RING_MAX = 168;
/** Vertical chrome inside the raise card that the ring does NOT get:
 *  py-1.5 top+bottom (12) plus the facts strip's own measured height, which
 *  is subtracted from the observed box rather than assumed. */
const PRESALE_RING_PAD = 12;

function DockPresaleRaiseCard({ token, bare = false }: { token: Tv2TokenData; bare?: boolean }) {
  const l = token.launch;
  // USD-first: raise figures stated in dollars at the live rate FOR THIS
  // LAUNCH'S CHAIN ("—" while that oracle is down); the native amounts stay
  // untouched underneath. This read the SOL rate for every chain.
  const {
    feeChain,
    raisedNative,
    graduationNative,
    bondingPct: pct,
  } = tv2CurveFacts(token);
  const { price: raiseNativeUsd } = useNativeUsd(feeChain);
  const raised = raisedNative ?? 0;
  const goal = graduationNative;
  const remaining = goal != null ? Math.max(0, goal - raised) : null;

  // The ring tracks the height the flex column actually hands the top
  // block. Observing the BLOCK (not the card) keeps the facts strip out of
  // the arithmetic — no constant to keep in step with its padding.
  const ringHostRef = useRef<HTMLDivElement | null>(null);
  const [ringSize, setRingSize] = useState(PRESALE_RING_MIN);
  useEffect(() => {
    const el = ringHostRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(
        Math.max(
          PRESALE_RING_MIN,
          Math.min(PRESALE_RING_MAX, el.clientHeight - PRESALE_RING_PAD)
        )
      );
      // Identity-stable: a resize that doesn't change the bucket must not
      // re-render (the ring animates its stroke-dashoffset on every size
      // change, and a jitter loop would look like a stutter).
      setRingSize((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    // THE FLEX-1 CHILD of the pre-sale column — min-h-0 for the same reason
    // the token's chart card carries it (a flex item won't shrink below its
    // content without it, which would push the column into dock scroll).
    <div
      className={cn(
        bare ? "" : CARD,
        "flex min-h-0 flex-1 flex-col overflow-hidden"
      )}
      data-testid="dock-semi-presale-raise"
    >
    <div
      ref={ringHostRef}
      className="flex min-h-0 flex-1 items-center gap-3 px-3 py-1.5"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Raised
        </div>
        <div className="flex items-baseline gap-1.5">
          <span
            className="text-[26px] font-extrabold leading-none tabular-nums text-white"
            style={{ textShadow: "0 0 16px rgba(59,130,246,0.45)" }}
          >
            {raiseNativeUsd != null
              ? `$${Math.round(raised * raiseNativeUsd).toLocaleString()}`
              : "—"}
          </span>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-300">
            raised
          </span>
        </div>
        {/* Goal / still-needed: was a 2-column stacked label-over-value
            grid (two 9px captions on their own lines). Same two figures,
            same derivation (`remaining` is goal − raised, not an estimate),
            now inline on their own baselines. */}
        <div className="mt-1.5 flex flex-col gap-0.5">
          <div className="flex items-baseline gap-1.5">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              Goal
            </span>
            <span className="text-[12px] font-extrabold tabular-nums text-ink-200">
              {goal && raiseNativeUsd != null
                ? `$${Math.round(goal * raiseNativeUsd).toLocaleString()}`
                : "—"}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              Still needed
            </span>
            <span className="text-[12px] font-extrabold tabular-nums text-blue-200">
              {remaining != null && raiseNativeUsd != null
                ? `$${Math.round(remaining * raiseNativeUsd).toLocaleString()}`
                : "—"}
            </span>
          </div>
        </div>
      </div>
      {pct != null && goal != null && (
        // Stroke + value scale WITH the ring so a 168px wheel doesn't wear
        // an 80px wheel's hairline. The ratios are the ones round 41 set at
        // size 80 (stroke 1/10, value 11/40), applied as fractions instead
        // of literals so they hold at every size.
        <PresaleProgressRing
          pct={pct}
          target={goal}
          size={ringSize}
          strokeWidth={Math.round(ringSize / 10)}
          glowBlur={10}
          valueSize={Math.round((ringSize * 11) / 40)}
          valueGlowBlur={12}
          valueGlowAlpha={0.7}
          caption="filled"
        />
      )}
    </div>
      {/* THE FACTS STRIP, fused onto this card's base — round 44. It was its
          own bordered CARD directly below, which cost a second border and a
          stack gap (~10px) to say three short things. Inside the raise card
          it is a hairline-separated base strip, the exact same relationship
          the hero has with its icon row, and the same three facts off the
          same launch row. `shrink-0` pins it to the base while the ring
          block above takes the flex. */}
      <DockPresaleFacts token={token} />
    </div>
  );
}

/** Pre-sale facts — the dense lower block, built ONLY from fields the
 *  launch row actually carries.
 *
 *  What is deliberately NOT here: price, market cap and 24h volume. A
 *  pre-sale hasn't traded, and the serializer says so literally —
 *  demoPresaleRowToLaunch comments "A pre-sale has no market yet — zeros,
 *  never a fabricated price", and real PUMP_MAX rows are the same shape.
 *  Rendering "$0.00" three times would have filled the gap while telling
 *  the user nothing, so the block carries what IS known instead:
 *  participation, age, who is behind it, and where the contract lives.
 *
 *  ── Round 43: the SECOND ROW is gone, and nothing was lost with it ────
 *  It read Creator · Contract · Chain, and all three had moved elsewhere
 *  on this same screen by round 42:
 *    • Creator  — now the ◻@handle on the hero's meta line, in the exact
 *      treatment the founder specified for Predictions, avatar included.
 *      (That line ALSO carries the age, so this block's AGE cell is the
 *      only genuine duplication left; it is kept because the meta line
 *      truncates first and the cell carries the full timestamp tooltip.)
 *    • Contract — the Link2 tile in the icon row 40px above, whose hover
 *      card states the full mint and whose href is the Solscan page. This
 *      cell only ever showed a 4…4 truncation of it.
 *    • Chain    — a constant. Every launch on this platform is Solana;
 *      the Solscan link it sat next to says so by definition.
 *  That is 41px recovered for zero facts. */
function DockPresaleFacts({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  return (
    // Round 44: no CARD of its own any more — this renders INSIDE the raise
    // card as its base strip (one border, one gap saved). The testid is
    // unchanged so anything hooking it still resolves.
    <div
      className="shrink-0 border-t border-white/[0.05]"
      data-testid="dock-semi-presale-facts"
    >
      <div className="grid grid-cols-3 divide-x divide-white/[0.05]">
        <DockFact label="Holders" value={fmtCount(l.holders)} />
        {/* tv2Ago returns "79d ago"; the cell already says AGE, so the
            suffix is dropped rather than reading "AGE 79d ago". */}
        <DockFact
          label="Age"
          value={tv2Ago(l.launchedAt).replace(" ago", "")}
          title={launchedTitle(l.launchedAt)}
        />
        <DockFact
          label="Launch"
          value={l.kind === "max" ? "Sigma Pre-sale" : "Fair"}
          title={
            l.kind === "max"
              ? "Sigma Pre-sale: the raise fills a fixed funding target before the token trades."
              : "Fair launch: the curve is live from mint."
          }
        />
      </div>
    </div>
  );
}

/* ⚠️ DockCurveStrip WAS HERE and is deliberately gone (round 43). It was a
   whole card — title row + 6px progress bar + border + the 10px stack gap,
   ~65px — that rendered ONLY for pre-graduation tokens, which is why the
   Creators view's height depended on the docked token's phase. Its number
   now lives in DockTokenChartCard's stat strip as the "Curve" cell (with
   raised/target in the tooltip), so the view is phase-invariant and the
   fact survived. See the note at that strip. */

/* ─────────────────────────────────────────────────────────────────────
 * REDESIGN (feat/dock-semi-redesign, founder spec 2026-08-19): the TOKEN
 * semi-expanded layout rebuilt as
 *   1. the Profile page's banner + avatar header (ProfileHeader's exact
 *      grammar: rounded-2xl aspect-[3/1] plate, 96px squared avatar half
 *      over the banner edge via -mt-12, ring-4 ring-ink-900),
 *   2. a SHORT Callouts | Buys & Sells tab card (the live CalloutsList +
 *      RecentTradesBody components, not lookalikes),
 *   3. the chart as THE flex-1 child, mounted the way the Live Spaces room
 *      mounts this same card (hideHeader + mcapPriceChange strip at lg —
 *      MCap lives in the bottom strip, printed once), pills kept because
 *      this surface has no ChartSurface arrow tool to hand the window to,
 *   4. the Live Room's five-button LiveActionBar pinned at the very
 *      bottom — navigational placeholders this round; the founder defines
 *      each button's job next round.
 * Pre-Sales and Predictions keep their shipped layouts untouched:
 * DockTokenSemiView delegates here only when the row is NOT a pre-sale.
 * ──────────────────────────────────────────────────────────────────── */
/* Quick Buy bolt arm key — the live room's exact mechanism (armKeyFor,
 * NewLiveRoomPreview): the arm is a KEY describing THE TRADE THE NEXT TAP
 * WOULD MAKE, never a boolean. armed is DERIVED by comparing the stored key
 * to the live key on every render, so any divergence — amount moved, buy⇄sell
 * flipped, Quick Buy toggled off, venue flipped by graduation — disarms in
 * the same render, with no window in which the button lies. */
const semiArmKeyFor = (
  mint: string | null,
  isAmm: boolean,
  on: boolean,
  amountUsd: number,
  mode: "buy" | "sell"
): string | null =>
  mint
    ? `${mint}|${isAmm ? "amm" : "curve"}|${on ? "on" : "off"}|${amountUsd}|${mode}`
    : null;

/* Compact trade-settings view, authored FOR the drawer (founder round 23:
 * the scaled-down modal form was unreadable — total redo, rendered at 100%
 * scale). Same two sources of truth, applied LIVE — no draft, no Save:
 * slippage writes the active ⚡ trade preset (exactly what the ticket's
 * submit path + the "% slip" readout consume) and priority writes the
 * app-wide priority-fee config (the ComputeBudget ix on every Sigma tx).
 * Done simply returns to the ticket. */
function DockTradeSettings({ onDone }: { onDone: () => void }) {
  const presets = useTradePresets();
  const active = presets.presets[presets.active];
  const fee = usePriorityFee();
  const { price: solUsd } = useSolUsd();
  const isMaxCap = fee.mode === "maxCap";
  const amount = isMaxCap ? fee.maxCapSol : fee.exactFeeSol;
  const patch = (p: Partial<PriorityFeeConfig>) =>
    setPriorityFee({ ...fee, ...p });

  const LABEL =
    "text-[11px] font-extrabold uppercase tracking-wider text-[#86efac]";
  const WELL = "grid gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1";
  const pill = (on: boolean) =>
    cn(
      "h-9 rounded-lg text-[13.5px] font-extrabold transition-colors",
      on
        ? "bg-[#22c55e]/20 text-[#86efac] shadow-[inset_0_0_0_1px_rgba(74,222,128,0.45)]"
        : "text-ink-400 hover:text-white"
    );

  return (
    <div className="flex flex-col gap-2 px-3.5 pb-2.5 pt-2">
      {/* Slippage — the ticket's active preset, edited live. */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className={LABEL}>Slippage</span>
          <span className="text-[11.5px] font-bold tabular-nums text-ink-400">
            preset {presets.active} ·{" "}
            <span className="text-white">{active.slippagePct}%</span>
          </span>
        </div>
        <div className={cn(WELL, "grid-cols-5")}>
          {[5, 10, 15, 20, 25].map((pct) => (
            <button
              key={pct}
              type="button"
              aria-pressed={active.slippagePct === pct}
              data-testid={`dock-semi-slip-${pct}`}
              onClick={() => updatePreset(presets.active, { slippagePct: pct })}
              className={pill(active.slippagePct === pct)}
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>

      {/* Priority level. */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className={LABEL}>Priority</span>
          <span className="text-[11.5px] font-bold text-ink-400">
            applies to every Sigma tx
          </span>
        </div>
        <div className={cn(WELL, "grid-cols-3")}>
          {(
            [
              ["fast", "Fast"],
              ["turbo", "Turbo"],
              ["ultra", "Ultra"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={fee.level === id}
              onClick={() => patch({ level: id })}
              className={pill(fee.level === id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Mode + amount on one eye line. */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className={LABEL}>{isMaxCap ? "Max cap" : "Exact fee"}</span>
          <span className="text-[11.5px] font-bold tabular-nums text-ink-400">
            {solUsd == null ? "live price pending" : ""}
          </span>
        </div>
        <div className="flex items-stretch gap-1.5">
          <div className={cn(WELL, "min-w-0 flex-1 grid-cols-2")}>
            {(
              [
                ["maxCap", "Max Cap"],
                ["exactFee", "Exact"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                aria-pressed={fee.mode === m}
                onClick={() => patch({ mode: m })}
                className={pill(fee.mode === m)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex w-[132px] shrink-0 items-center gap-1.5 rounded-xl border border-ink-700 bg-ink-900 px-3 focus-within:border-[#4ade80]/55">
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={
                solUsd != null && Number.isFinite(amount)
                  ? Number((amount * solUsd).toFixed(2))
                  : ""
              }
              onChange={(e) => {
                if (solUsd == null || solUsd <= 0) return;
                const v = (parseFloat(e.target.value) || 0) / solUsd;
                patch(isMaxCap ? { maxCapSol: v } : { exactFeeSol: v });
              }}
              disabled={solUsd == null}
              className="min-w-0 flex-1 bg-transparent text-[14px] font-bold text-white focus:outline-none disabled:opacity-50"
              placeholder={solUsd == null ? "—" : "0.00"}
            />
            <span className="shrink-0 text-[11px] font-bold uppercase text-ink-500">
              USD
            </span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onDone}
        data-testid="dock-semi-trade-settings-done"
        className="h-10 w-full shrink-0 rounded-xl bg-green-500 text-[14px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.99]"
      >
        Done
      </button>
    </div>
  );
}

/* ─── Creator holdings / audit drawer body (founder rounds 24 + 25) ───────
 * "Transparency — a spot for the dev to shill holdings and net worth."
 * For the token's CREATOR: a large total-holdings USD figure + a small green
 * performance line, then what they hold (this token first, then largest
 * down, each with the standard ⋮ menu), what they launched, open prediction
 * markets they authored (callout-style bubbles with the green magnifier
 * thesis peek), and diamond NFTs they have listed (the DEX drawer's square
 * video cards, two wide, metrics on hover). Tapping a holding opens the
 * DEX-drawer green line chart with the dev's own buys/sells pinned on it;
 * tapping a market opens the dock's real market chart + YES/NO + bet ticket;
 * tapping a diamond opens the drawer's tier-floor chart + Buy — every detail
 * inside the same drawer with ← Back.
 *
 * REAL reads: /api/launchpad/[mint]/creator-holdings (public: the launch's
 * own creator, taken from the launch row), asked once for the holdings AND
 * the creator's LP positions (lpPositions: null there = the LP leg is
 * UNKNOWN, which makes the total "—"), and, for any wallet with no auth,
 * fetchSigmaWalletBalances × SOL/USD, /api/launchpad/[mint]/chart for each
 * holding's 24h series (the hero line = holdings-weighted sum — no portfolio
 * value history exists), /api/launchpad/live filtered by creatorAddress (⚠️
 * windowed), /api/prediction-markets/open filtered by createdBy.username
 * (full rows; description = the thesis), /api/launchpad/[mint]/trades
 * filtered to the creator's wallet for the fills overlay, on-chain diamond
 * Listing PDAs by seller (MyListings' recipe, DIAMONDS_ONCHAIN-gated). A
 * failed leg is an empty section, never an invented figure — except the two
 * money legs: a holdings or LP read that failed is UNKNOWN ("—"), never an
 * empty wallet or a $0.
 *
 * DEMO cohort (fixture mint under DEMO_MODE): the creator's wallet isn't a
 * real address, so the real reads are skipped and every section is SEEDED
 * deterministically per creator under a visible "Demo data" chip — the
 * app-wide fixture convention. Demo buys settle in DiamondAccountProvider's
 * local ledger exactly as the DEX drawer's do (onchainLive=false). */
type DockAuditHolding = {
  vm: TokenHoldingVM;
  /** The held token's launch row when resolvable — repost/quote/react need
   *  the real object, never a synthesized one. */
  launch: FakeSigmaLaunch | null;
  /** 24h price series (oldest → newest) for the hero line; null = unknown. */
  series: number[] | null;
};
type DockAuditLaunched = {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  marketCapUsd: number;
  phase: "presale" | "live" | "graduated";
};
type DockAuditFill = {
  mint: string;
  ticker: string;
  side: "buy" | "sell";
  at: number;
  solIn: number;
  signature?: string;
  simulated?: boolean;
};
type DockAuditData = {
  /** null = the holdings read failed, or the route could not say whose wallet
   *  to read (M1). The section, its count and the tokens figure then read "—"
   *  and the total is unknown. Never the empty-wallet sentence. */
  holdings: DockAuditHolding[] | null;
  /** Liquid legs kept as balances — USD is derived at render off the live
   *  SOL/USD price, so a price tick never re-runs the load (round 29: that
   *  re-run was resetting the drawer's detail view every ~60s). */
  liquidSol: number;
  liquidUsdc: number;
  /** null = the LP leg is unknown: the read failed, or positions exist but
   *  could not be priced (oracle down, a quote pool). Makes the dock total "—"
   *  and hides the LP chip, rather than under-reporting. */
  lpUsd: number | null;
  launched: DockAuditLaunched[];
  markets: LivePredictionCardData[];
  listings: DiamondBundleVM[];
};
type DockAuditDetail =
  | { kind: "token"; h: DockAuditHolding }
  | { kind: "market"; m: LivePredictionCardData }
  | { kind: "diamond"; b: DiamondBundleVM }
  | null;

export function auditRng(seed: string) {
  let h = 2166136261 >>> 0;
  for (const ch of seed) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const auditCompact = (n: number) =>
  new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(n);
/** M1: what the drawer may state about one holding. A row flagged `unpriced`
 *  carries placeholder zeros for its price, its value and its 24h move, and a
 *  priced row flagged `change24hUnknown` carries one for the move alone
 *  (TokenHoldingVM). Those read "—": never $0.00, never +0.0%. */
const auditHoldingKnown = (vm: Pick<TokenHoldingVM, "unpriced" | "change24hUnknown">) => {
  const value = !vm.unpriced;
  return { value, move: value && !vm.change24hUnknown };
};
/** M1: the drawer's "tokens" figure. Unpriced rows stay out of the sum. null =
 *  no figure can be stated: the holdings read is unknown, or tokens are held
 *  and not one of them is priced. That reads "—", never $0. An empty wallet is
 *  a real 0. */
const auditTokensUsd = (
  holdings: { vm: Pick<TokenHoldingVM, "unpriced" | "valueUsd"> }[] | null
): number | null => {
  if (!holdings) return null;
  const priced = holdings.filter((h) => !h.vm.unpriced);
  if (holdings.length > 0 && priced.length === 0) return null;
  return priced.reduce((s, h) => s + h.vm.valueUsd, 0);
};
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** The DEX drawer's bubble grammar (DECK_BUBBLE == the callout card). */
const DECK_BUBBLE =
  "w-full rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-2.5 py-2 text-left cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70";

/** Round 33 — the creator reminder bell's ONE truth for the whole modal
 *  (banner bell left of Follow + the σ drawer's bell). The profile header's
 *  follow-gated PATCH (notifyOn) on the follow row; the demo cohort toggles
 *  locally (no follow row exists for a fixture creator). */
export function useCreatorReminder({
  handle,
  following,
  fixture,
}: {
  handle: string | null;
  following: boolean;
  fixture: boolean;
}) {
  const [remind, setRemind] = useState(false);
  const [remindBusy, setRemindBusy] = useState(false);
  const toggleRemind = useCallback(async () => {
    if (!handle || remindBusy) return;
    if (!following) {
      flashItemToast("Follow this account first to set up reminders.");
      return;
    }
    const next = !remind;
    setRemind(next);
    if (fixture) return;
    setRemindBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(handle)}/follow`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notifyOn: next ? "POSTS" : "NONE" }),
      });
      if (!res.ok) {
        setRemind(!next);
        flashItemToast(
          res.status === 401 ? "Sign in to set reminders." : "Couldn't save that reminder."
        );
      }
    } catch {
      setRemind(!next);
      flashItemToast("Couldn't reach Sigma. Try again.");
    } finally {
      setRemindBusy(false);
    }
  }, [handle, remindBusy, following, remind, fixture]);
  return { remind, toggleRemind };
}

export function DockDevAudit({
  token,
  probe,
  following,
  remind,
  toggleRemind,
  marketSubject,
  onCloseDrawer,
}: {
  token: Tv2TokenData;
  probe: { badges: UserBadge[]; fixture: boolean } | null;
  /** The modal's lifted follow truth — the reminder bell is follow-gated. */
  following: boolean;
  /** The modal's lifted reminder truth (shared with the banner bell). */
  remind: boolean;
  toggleRemind: () => void | Promise<void>;
  /** Predictions variant: the audited creator is a MARKET author. The
   *  token-specific facts (holds X% of $T, this-token-first) switch off,
   *  the market itself heads the Markets section. */
  marketSubject?: LivePredictionCardData;
  /** Founder 2026-08-24: the diamond chart header's ✕ closes the WHOLE
   *  σ drawer (the Back button is gone). Optional — hosts that don't
   *  pass it just get no ✕. */
  onCloseDrawer?: () => void;
}) {
  // The DEX drawer's exact provider recipe: demo ledger, local settles. The
  // ledger's opening SOL is the demo story's only with the viewer's demo
  // switch on (0 off — never a balance nobody holds).
  const demo = useDemoMode();
  return (
    <DiamondAccountProvider
      initialSolBalance={demoDiamondMarket(demo).solBalance}
      onchainLive={false}
    >
      <DockDevAuditBody
        token={token}
        probe={probe}
        following={following}
        remind={remind}
        toggleRemind={toggleRemind}
        marketSubject={marketSubject}
        onCloseDrawer={onCloseDrawer}
      />
    </DiamondAccountProvider>
  );
}

function DockDevAuditBody({
  token,
  probe,
  following,
  remind,
  toggleRemind,
  marketSubject,
  onCloseDrawer,
}: {
  token: Tv2TokenData;
  probe: { badges: UserBadge[]; fixture: boolean } | null;
  following: boolean;
  remind: boolean;
  toggleRemind: () => void | Promise<void>;
  marketSubject?: LivePredictionCardData;
  onCloseDrawer?: () => void;
}) {
  const l = token.launch;
  const c = token.creator;
  const handle = c.handle;
  const { price: solUsd } = useSolUsd();
  // The seeded drawer is the viewer's demo switch's to show; off, every
  // subject takes the real reads (a fixture mint's empty answers included).
  const demo = useDemoMode();
  const fixture =
    demo &&
    ((marketSubject != null && marketSubject.id.startsWith("demo-market-")) ||
      FAKE_SIGMA_LAUNCHES.some((f) => f.mint === l.mint));
  const walletOk = !!c.wallet && B58.test(c.wallet);
  // FAIL CLOSED (2026-11-25): no creator wallet on record (an external pair
  // has none Sigma can read) means there is nothing to total — the hero and
  // its liquid / tokens figures say "—", never a confident $0.00 built from
  // the empty legs the real read falls back to.
  const noWallet = !walletOk && !fixture;
  const [data, setData] = useState<DockAuditData | null>(null);
  const [failed, setFailed] = useState(false);
  const [detail, setDetail] = useState<DockAuditDetail>(null);
  // A market author has no token to hold — no holders read, no dev chip.
  const holders = useTv2Holders(marketSubject ? "" : l.mint);
  const devPct = holders.rows.find((r) => r.isDev)?.supplyPct ?? null;
  const account = useDiamondAccount();
  // Watchlist stars (founder round 28) — the dock tile's own favorites
  // store, plus the app's ONE diamond bus for the star float + burst
  // (glyph "star" is the bus's native star float).
  const favorites = useLocalFavorites();
  const rewards = useDiamondRewards();
  const starRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const toggleWatch = (mint: string) => {
    const nowOn = favorites.toggle(mint);
    if (nowOn) {
      const rect = starRefs.current.get(mint)?.getBoundingClientRect() ?? null;
      if (rect)
        rewards?.rewardFromHeart({
          heartRect: rect,
          diamondRect: null,
          creatorRect: null,
          amount: 1,
          glyph: "star",
        });
    }
    flashItemToast(nowOn ? "Added to your watchlist" : "Removed from your watchlist");
  };
  // Reminder bell (founder round 28 → lifted in round 33): ONE reminder
  // truth for the modal — the banner bell and this drawer's bell are the
  // same state (`useCreatorReminder` in DockTokenSemiRedesign), passed in.
  // Row menus — the live list wiring (RecentTradesBody's), hooks at this
  // level, {composer}{dmModal} rendered once at the root.
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const pinned = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();
  // A mock persona's face overrides the creator's only with the demo switch on.
  const persona = handle && demo ? getPersonaByHandle(handle) : null;
  const avatar = persona?.avatarUrl ?? c.avatarUrl;
  const creatorName = c.displayName ?? (handle ? `@${handle}` : "Creator");

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setData(null);
    (async () => {
      if (fixture) {
        const rng = auditRng(`audit:${handle ?? c.wallet ?? l.mint}`);
        const own = FAKE_SIGMA_LAUNCHES.find((f) => f.mint === l.mint) ?? null;
        const others = FAKE_SIGMA_LAUNCHES.filter(
          (f) => f.phase !== "presale" && f.mint !== l.mint
        );
        const pick = [...others].sort(() => rng() - 0.5).slice(0, 4);
        const toHolding = (f: FakeSigmaLaunch, valueUsd: number) => {
          const units = f.priceUsd > 0 ? valueUsd / f.priceUsd : 0;
          return {
            vm: {
              mint: f.mint,
              ticker: f.ticker,
              name: f.name,
              logoUrl: f.logoUrl ?? f.imageUrl ?? null,
              colorRgb: "74,222,128",
              balanceLabel: auditCompact(units),
              phase: f.phase,
              priceUsd: f.priceUsd,
              valueUsd,
              change24hPct: f.change24h,
            } as TokenHoldingVM,
            launch: f,
            series:
              f.chartSeries && f.chartSeries.length > 1 ? f.chartSeries : null,
          } as DockAuditHolding;
        };
        const holdings: DockAuditHolding[] = [
          // The dev's own token rides at the top of the list (founder).
          ...(own ? [toHolding(own, Math.round(18_000 + rng() * 60_000))] : []),
          ...pick
            .map((f) => toHolding(f, Math.round(1_500 + rng() * 46_500)))
            .sort((a, b) => b.vm.valueUsd - a.vm.valueUsd),
        ];
        const launched: DockAuditLaunched[] = FAKE_SIGMA_LAUNCHES.filter(
          (f) =>
            (handle != null && f.creator === handle) ||
            (!!f.creatorWallet && f.creatorWallet === c.wallet)
        ).map((f) => ({
          mint: f.mint,
          ticker: f.ticker,
          name: f.name,
          imageUrl: f.logoUrl ?? f.imageUrl ?? null,
          marketCapUsd: f.marketCapUsd,
          phase: f.phase,
        }));
        const liquidSol = Math.round(12 + rng() * 168);
        const liquidUsdc = Math.round(500 + rng() * 19_500);
        // Markets: the demo feed's own rows by this author, else ONE seeded
        // LivePredictionCardData-shaped market so the bubble is reviewable.
        const fromFeed = demoPredictionMarkets(demo).filter(
          (m) => m.createdBy?.username === handle
        );
        const yesP = 0.45 + rng() * 0.3;
        const markets: LivePredictionCardData[] =
          marketSubject != null
            ? [marketSubject, ...fromFeed.filter((m) => m.id !== marketSubject.id)]
            : fromFeed.length > 0
            ? fromFeed
            : [
                {
                  id: `demo-audit-${l.mint}`,
                  slug: `demo-audit-${l.mint}`,
                  question: `Will $${l.ticker} hit ${formatCompactUsd(l.marketCapUsd * 2)} market cap this month?`,
                  description: `Demo thesis — ${creatorName}: the curve's ${
                    l.phase === "graduated" ? "done and the AMM is deepening" : "nearly through"
                  }, holder count keeps climbing and my own bags aren't moving. I'm calling a 2× cap inside the month.`,
                  imageUrl: own?.logoUrl ?? own?.imageUrl ?? null,
                  category: "Crypto",
                  createdBy: {
                    username: handle ?? "creator",
                    displayName: c.displayName,
                    avatarUrl: avatar,
                  },
                  createdAt: new Date(
                    Date.now() - Math.round(1 + rng() * 6) * 86_400_000
                  ).toISOString(),
                  marketType: "BINARY",
                  closesAt: new Date(
                    Date.now() + Math.round(7 + rng() * 21) * 86_400_000
                  ).toISOString(),
                  volumeUsdc: String(Math.round(800 + rng() * 14_000)),
                  liquidityUsdc: null,
                  outcomes: [
                    { id: `demo-audit-${l.mint}-yes`, label: "Yes", currentPrice: yesP.toFixed(4) },
                    { id: `demo-audit-${l.mint}-no`, label: "No", currentPrice: (1 - yesP).toFixed(4) },
                  ],
                  engine: "AMM",
                  currency: "USDC",
                  escrowAddress: null,
                },
              ];
        // Listings: the demo market's rows by this seller, else two seeded
        // bundles under the creator's identity (ids stay non-pubkey so the
        // provider's demo ledger settles them, never chain).
        const demoSellerBundles = demoDiamondMarket(demo).bundles.filter(
          (b) => b.seller.username === handle
        );
        const tiers: DiamondTier[] = ["gold", "blue", "green"];
        const listings: DiamondBundleVM[] =
          demoSellerBundles.length > 0
            ? demoSellerBundles
            : [0, 1].map((i) => ({
                id: `demo-listing-${l.mint}-${i}`,
                tier: tiers[Math.floor(rng() * 3)],
                serial: 1 + Math.floor(rng() * 999),
                priceSol: Number((0.4 + rng() * 6).toFixed(2)),
                seller: {
                  username: handle ?? "creator",
                  displayName: c.displayName,
                  avatarUrl: avatar,
                  badges: probe?.badges,
                },
              }));
        if (!cancelled)
          setData({ holdings, liquidSol, liquidUsdc, lpUsd: 0, launched, markets, listings });
        return;
      }
      // REAL — every leg guarded; a failed leg is an empty section (holdings
      // and LP: unknown, see DockAuditData).
      const safe = async <T,>(fn: () => Promise<T>, fallback: T) => {
        try {
          return await fn();
        } catch {
          return fallback;
        }
      };
      const launchesByMint = new Map<string, FakeSigmaLaunch>();
      const liveRows = await safe(async () => {
        const r = await fetch(`/api/launchpad/live`);
        if (!r.ok) return [] as LaunchCardData[];
        const j = (await r.json()) as { launches?: LaunchCardData[] };
        return j.launches ?? [];
      }, [] as LaunchCardData[]);
      for (const row of liveRows) launchesByMint.set(row.mint, row);
      // M1: the viewer's own portfolio routes answer for nobody else's wallet,
      // so every other creator read as zeros (holdings) or unknown (LP). This
      // public route answers both money legs for the launch's own creator
      // (taken from the TokenLaunch row server-side). It is asked ONCE and
      // both legs below wait for the same answer. null = the request was
      // refused or failed: both legs are then "unknown".
      type CreatorRead = {
        tokens?: TokenHoldingVM[];
        lpPositions?: { valueUsd?: number | null }[] | null;
        creatorUnknown?: boolean;
        evmHoldingsUnsupported?: boolean;
      };
      const creatorRead = safe<CreatorRead | null>(async () => {
        if (!walletOk) return null;
        const r = await fetch(
          `/api/launchpad/${encodeURIComponent(l.mint)}/creator-holdings`
        );
        if (!r.ok) throw new Error(`creator-holdings HTTP_${r.status}`);
        return (await r.json()) as CreatorRead;
      }, null);
      const [rawHoldings, lpUsd, liquid, markets, listings] =
        await Promise.all([
          safe<TokenHoldingVM[] | null>(async () => {
            if (!walletOk) return [];
            const j = await creatorRead;
            // No answer is null, which is "unknown": an empty list would read
            // as an empty wallet. The route's own "cannot say" answers are
            // unknown too.
            if (!j || j.creatorUnknown || j.evmHoldingsUnsupported) return null;
            return j.tokens ?? null;
          }, null),
          safe<number | null>(async () => {
            if (!walletOk) return 0;
            const j = await creatorRead;
            // The LP leg is a figure only when the route sent a LIST. No
            // answer, `lpPositions: null` (the route could not read the
            // creator's LP) and an answer without the field are all unknown,
            // not a confident $0. An empty list is a real "no LP".
            const rows = j?.lpPositions;
            if (!Array.isArray(rows)) return null;
            // A position's valueUsd is null when the SOL/USD oracle is down or
            // the pool is quote-denominated. `?? 0` swallowed that into a zero
            // that BOTH hid the LP chip and silently shortened the net-worth
            // total. null keeps it unknown.
            return rows.some((p) => p.valueUsd == null)
              ? null
              : rows.reduce((s, p) => s + (p.valueUsd ?? 0), 0);
          }, null),
          safe(async () => {
            if (!walletOk) return { sol: 0, usdc: 0 };
            const b = await fetchSigmaWalletBalances(c.wallet);
            return { sol: b.solBalance ?? 0, usdc: b.usdcBalance ?? 0 };
          }, { sol: 0, usdc: 0 }),
          safe(async () => {
            if (!handle) return [] as LivePredictionCardData[];
            const r = await fetch(`/api/prediction-markets/open`);
            if (!r.ok) return [];
            const j = (await r.json()) as { markets?: LivePredictionCardData[] };
            return (j.markets ?? []).filter(
              (m) => m.createdBy?.username === handle
            );
          }, [] as LivePredictionCardData[]),
          safe(async () => {
            if (!DIAMONDS_ONCHAIN || !walletOk) return [] as DiamondBundleVM[];
            const conn = new Connection(
              process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
                "https://api.devnet.solana.com",
              "confirmed"
            );
            const ls = await fetchListingsBySeller(conn, new PublicKey(c.wallet));
            if (ls.length === 0) return [];
            const assets = await getAssetBatch(
              ls.map((x) => x.assetId.toBase58())
            );
            const byId = new Map(
              assets.filter((a) => a !== null).map((a) => [a!.id, a!])
            );
            const out: DiamondBundleVM[] = [];
            for (const x of ls) {
              const asset = byId.get(x.assetId.toBase58());
              const nft = asset ? dasAssetToDiamond(asset) : null;
              if (nft)
                out.push({
                  id: x.assetId.toBase58(),
                  tier: nft.tier,
                  serial: nft.serial,
                  priceSol: Number(x.priceLamports) / 1e9,
                  seller: {
                    username: handle ?? tv2ShortAddr(c.wallet),
                    displayName: c.displayName,
                    avatarUrl: avatar,
                    badges: probe?.badges,
                    wallet: c.wallet,
                  },
                });
            }
            return out;
          }, [] as DiamondBundleVM[]),
        ]);
      // This token first, then largest → smallest (founder).
      const ordered = [...(rawHoldings ?? [])].sort((a, b) => {
        if (a.mint === l.mint) return -1;
        if (b.mint === l.mint) return 1;
        return b.valueUsd - a.valueUsd;
      });
      // Hero line = holdings-weighted sum of each position's 24h series.
      const series = await Promise.all(
        ordered.slice(0, 6).map((vm) =>
          safe(async () => {
            const r = await fetch(
              `/api/launchpad/${encodeURIComponent(vm.mint)}/chart?range=24h&points=48`
            );
            if (!r.ok) return null as number[] | null;
            const j = (await r.json()) as { points?: { c: number }[] };
            const pts = (j.points ?? []).map((pt) => pt.c);
            return pts.length > 1 ? pts : null;
          }, null as number[] | null)
        )
      );
      const holdings: DockAuditHolding[] = ordered.map((vm, i) => ({
        vm,
        launch: launchesByMint.get(vm.mint) ?? null,
        series: series[i] ?? null,
      }));
      const launched: DockAuditLaunched[] = liveRows
        .filter((row) => walletOk && row.creator === c.wallet)
        .map((row) => ({
          mint: row.mint,
          ticker: row.ticker,
          name: row.name,
          imageUrl: row.imageUrl,
          marketCapUsd: row.marketCapUsd,
          phase: row.phase,
        }));
      if (!cancelled)
        setData({
          // null stays null: a holdings read that failed is unknown, not empty.
          holdings: rawHoldings && holdings,
          liquidSol: liquid.sol,
          liquidUsdc: liquid.usdc,
          lpUsd,
          launched,
          markets,
          listings,
        });
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
    // ⚠️ No solUsd here — liquid USD derives at render. The SOL/USD poller
    // ticking every ~60s used to re-run this whole load and blank the view.
  }, [fixture, demo, handle, c.wallet, c.displayName, avatar, l.mint, l.ticker, l.marketCapUsd, l.phase, walletOk, creatorName, probe, marketSubject]);

  // M1: null while the load runs, when the holdings read failed, and when
  // tokens are held but none of them is priced (auditTokensUsd). Unknown, which
  // the "tokens" figure and the total carry as "—": never the $0 of an empty
  // wallet.
  const tokensUsd = data ? auditTokensUsd(data.holdings) : null;
  // ── NULL-PROPAGATE, NEVER VALUE SOL AT ZERO ──
  // `solUsd ?? 0` priced the entire SOL leg at nothing whenever the oracle was
  // unavailable, and `total` stayed a number — so a creator holding 40 SOL who
  // opened this while CoinGecko was rate-limiting saw a confident $0.00 hero.
  // `failed` is false in that state (the portfolio load succeeded; only the
  // price is missing), so the "—" branch below was never reached and tens of
  // thousands of dollars silently vanished from the headline.
  //
  // Every sibling conversion in this file already guards — see :3720's
  // `solUsd != null ? … : "—"`, whose own comment says "never a SOL figure,
  // never a guess". This was the one that did not, and it was the total.
  const liquidUsd =
    data ? (solUsd != null ? data.liquidSol * solUsd + data.liquidUsdc : null) : null;
  const total =
    data && liquidUsd != null && tokensUsd != null && data.lpUsd != null
      ? liquidUsd + tokensUsd + data.lpUsd
      : null;
  // M1: a null LP leg (the read was refused, failed, or could not be priced)
  // or a null tokens figure (the holdings read failed, or nothing held is
  // priced) will not arrive later on this load. The total is then UNKNOWN —
  // "—" — and not the "…" of a load or a SOL price that is still on its way;
  // "…" there never resolved.
  const totalUnknown =
    failed || (data != null && (data.lpUsd == null || tokensUsd == null));
  // Hero performance line: Σ units × series, aligned by index.
  const perfSeries = useMemo(() => {
    if (!data) return null;
    const withSeries = (data.holdings ?? []).filter(
      (h) => h.series && h.series.length > 1 && h.vm.priceUsd > 0
    );
    if (withSeries.length === 0) return null;
    const len = Math.min(...withSeries.map((h) => h.series!.length));
    const out: number[] = [];
    for (let k = 0; k < len; k++) {
      let v = 0;
      for (const h of withSeries) {
        const units = h.vm.valueUsd / h.vm.priceUsd;
        const s = h.series!;
        v += units * s[s.length - len + k];
      }
      out.push(v);
    }
    return out.length > 1 ? out : null;
  }, [data]);
  const perfPct =
    perfSeries && perfSeries[0] > 0
      ? ((perfSeries[perfSeries.length - 1] - perfSeries[0]) / perfSeries[0]) * 100
      : null;

  // ── Token detail: the DEX drawer's green line chart + the dev's fills ──
  const [devFills, setDevFills] = useState<DockAuditFill[]>([]);
  useEffect(() => {
    if (!detail || detail.kind !== "token") return;
    const h = detail.h;
    let cancelled = false;
    setDevFills([]);
    (async () => {
      if (fixture) {
        const rng = auditRng(`fills:${h.vm.mint}:${handle ?? c.wallet}`);
        const n = 3 + Math.floor(rng() * 3);
        const fills: DockAuditFill[] = Array.from({ length: n }, () => ({
          mint: h.vm.mint,
          ticker: h.vm.ticker,
          side: rng() > 0.35 ? ("buy" as const) : ("sell" as const),
          at: Date.now() - Math.round(1 + rng() * 20) * 3_600_000,
          solIn: Number((0.2 + rng() * 4).toFixed(2)),
          simulated: true,
        }));
        if (!cancelled) setDevFills(fills);
        return;
      }
      if (!walletOk) return;
      try {
        const r = await fetch(
          `/api/launchpad/${encodeURIComponent(h.vm.mint)}/trades?limit=200`
        );
        if (!r.ok) return;
        const j = (await r.json()) as {
          trades?: {
            id?: string;
            side?: string;
            isBuy?: boolean;
            wallet?: string;
            sol?: number;
            solLamports?: number | string;
            at?: string;
            createdAt?: string;
            txHash?: string;
            tx?: string;
          }[];
        };
        const mine = (j.trades ?? []).filter((t) => t.wallet === c.wallet);
        const fills: DockAuditFill[] = mine.map((t) => ({
          mint: h.vm.mint,
          ticker: h.vm.ticker,
          side:
            (typeof t.side === "string" ? t.side.toUpperCase() === "BUY" : !!t.isBuy)
              ? "buy"
              : "sell",
          at: Date.parse(t.at ?? t.createdAt ?? "") || Date.now(),
          solIn:
            t.sol ?? (t.solLamports != null ? Number(t.solLamports) / 1e9 : 0),
          ...(t.txHash || t.tx ? { signature: t.txHash ?? t.tx } : {}),
        }));
        if (!cancelled) setDevFills(fills);
      } catch {
        /* no fills → empty overlay, honest */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [detail, fixture, handle, c.wallet, walletOk]);

  // ── Market detail: the dock's own outcome pair + chart + bet ticket ──
  const detailMarket = detail?.kind === "market" ? detail.m : null;
  const [localOutcomes, setLocalOutcomes] = useState<
    LivePredictionCardData["outcomes"]
  >([]);
  useEffect(() => {
    setLocalOutcomes(detailMarket?.outcomes ?? []);
  }, [detailMarket]);

  const ROW = "flex items-center gap-2.5 rounded-xl bg-ink-800/70 px-3 py-2";
  const daysUntil = (iso: string) => {
    const d = Math.max(
      0,
      Math.round((new Date(iso).getTime() - Date.now()) / 86_400_000)
    );
    return d === 0 ? "closes today" : `closes in ${d}d`;
  };
  const BackHeader = ({ title, sub }: { title: string; sub?: string }) => (
    <div className="flex shrink-0 items-center gap-2 border-b border-ink-800/60 px-3 py-2">
      <button
        type="button"
        onClick={() => setDetail(null)}
        aria-label="Back to holdings"
        title="Back"
        data-testid="dock-semi-audit-back"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900/60 pl-1.5 pr-2.5 text-[11px] font-extrabold text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
      >
        <ChevronLeft size={14} />
        Back
      </button>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[12.5px] font-extrabold text-white">
          {title}
        </div>
        {sub && (
          <div className="truncate text-[10px] font-bold text-ink-400">{sub}</div>
        )}
      </div>
    </div>
  );

  /* ── DETAIL VIEWS ─────────────────────────────────────────────────── */
  if (detail?.kind === "token") {
    const h = detail.h;
    // M1: the row's rule, here too. A holding with no price states no price
    // and no 24h move; absent is what the chart surface prints as "—"
    // (ChartToken), where a placeholder 0 printed "0" and "+0.0%".
    const known = auditHoldingKnown(h.vm);
    const chartToken: ChartToken = {
      seed: h.vm.mint,
      up: h.vm.change24hPct >= 0,
      priceUsd: known.value ? h.vm.priceUsd : undefined,
      ticker: h.vm.ticker,
      change24h: known.move ? h.vm.change24hPct : undefined,
      mint: h.vm.mint,
      hostWallet: c.wallet ?? null,
    };
    const mcap = h.launch?.marketCapUsd ?? null;
    const vol = h.launch?.volumeUsd24h ?? null;
    const up = h.vm.change24hPct >= 0;
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-semi-audit-token-detail">
        {/* Header (founder round 27): no Back button — the token's square
            art leads, ticker + name beside it, MCAP · 24H · VOL larger and
            legible. The whole strip is tappable to return to the list. */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setDetail(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " " || e.key === "Escape") {
              e.preventDefault();
              setDetail(null);
            }
          }}
          title="Back to holdings"
          className="flex shrink-0 cursor-pointer items-center gap-3 border-b border-ink-800/60 px-3 py-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70"
          data-testid="dock-semi-audit-token-header"
        >
          <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
            {h.vm.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={h.vm.logoUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[14px] font-black text-ink-300">
                {h.vm.ticker.slice(0, 1)}
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-[15px] font-extrabold text-white">
                ${h.vm.ticker}
              </span>
              <span className="min-w-0 truncate text-[12px] font-bold text-ink-400">
                {h.vm.name}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] font-extrabold tabular-nums">
              <span className="flex items-baseline gap-1">
                <span className="text-[9.5px] font-bold uppercase tracking-wide text-ink-500">
                  MCAP
                </span>
                <span className="text-white">
                  {mcap != null ? fmtUsdCompact(mcap) : "—"}
                </span>
              </span>
              <span className="flex items-baseline gap-1">
                <span className="text-[9.5px] font-bold uppercase tracking-wide text-ink-500">
                  24H
                </span>
                {known.move ? (
                  <span className={up ? "text-green-300" : "text-rose-300"}>
                    {up ? "+" : ""}
                    {h.vm.change24hPct.toFixed(1)}%
                  </span>
                ) : (
                  <span className="text-white">—</span>
                )}
              </span>
            </div>
          </div>
          {/* VOL rides the right edge (founder round 29) — the fills recap is
              gone; the marks on the chart say it, and each one hover-bubbles
              its own size/price/PnL. */}
          <span className="flex shrink-0 flex-col items-end leading-tight">
            <span className="text-[9.5px] font-bold uppercase tracking-wide text-ink-500">
              VOL
            </span>
            <span className="font-mono text-[14px] font-extrabold tabular-nums text-white">
              {vol != null ? fmtUsdCompact(vol) : "—"}
            </span>
          </span>
        </div>
        {/* The DEX drawer's token-detail mount, verbatim: green LINE chart,
            search hidden, menus portaled; the dev's fills ride as marks. */}
        <div className="relative min-h-0 flex-1 px-2 py-2">
          <div className="h-full w-full overflow-hidden rounded-xl">
            <DockChartSurface
              key={h.vm.mint}
              chart={chartToken}
              active
              initialChartType="line"
              hideSearch
              portalMenus
              candleLaunch={h.launch ?? undefined}
              tradeMarks={devFills.length ? devFills : undefined}
            />
          </div>
        </div>
      </div>
    );
  }
  if (detailMarket) {
    const m = detailMarket;
    const yes =
      localOutcomes.find((o) => o.label.toUpperCase() === "YES") ??
      localOutcomes[0];
    const no =
      localOutcomes.find((o) => o.label.toUpperCase() === "NO") ??
      localOutcomes[1];
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-semi-audit-market-detail">
        <BackHeader title={m.question} sub={`${m.category} · ${daysUntil(m.closesAt)}`} />
        <div className="flex min-h-0 flex-1 flex-col gap-2 px-2.5 py-2">
          <DockOutcomePair yes={yes} no={no} thesis={!!m.thesis} />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/10">
            <PredictionPriceChart
              slug={m.slug}
              fallbackOutcomes={localOutcomes}
              activity={[]}
              dense
              fill
            />
          </div>
          <div className="shrink-0">
            <InlineTrade
              marketId={m.id}
              market={m}
              hidePaper
              outcomes={localOutcomes}
              onSuccess={(result) =>
                setLocalOutcomes((prev) =>
                  prev.map((o) => {
                    const updated = result.market.outcomes.find(
                      (u) => u.id === o.id
                    );
                    return updated
                      ? { ...o, currentPrice: updated.currentPrice }
                      : o;
                  })
                )
              }
            />
          </div>
        </div>
      </div>
    );
  }
  if (detail?.kind === "diamond") {
    const b = detail.b;
    const tm = TIERS[b.tier];
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-semi-audit-diamond-detail">
        {/* Founder 2026-08-24 — the clean diamond header. NO Back button:
            creator identity (square rounded avatar + @handle) top-LEFT,
            the diamond's metrics (tier + serial, live-dollar price)
            top-RIGHT beside a small ✕ that closes the whole drawer.
            Outside clicks already close via the SemiOutsideCatcher. */}
        <div className="flex shrink-0 items-center gap-2.5 px-3.5 pb-2 pt-3">
          <span className="relative block h-[30px] w-[30px] shrink-0 overflow-hidden rounded-md bg-black ring-1 ring-ink-700">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatar} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[13px] font-black text-ink-300">
                {(handle?.[0] ?? "?").toUpperCase()}
              </span>
            )}
          </span>
          <span className="min-w-0 truncate text-[13.5px] font-extrabold text-white">
            {handle ? `@${handle}` : creatorName}
          </span>
          <div className="ml-auto min-w-0 shrink-0 text-right leading-tight">
            <div
              className="text-[12.5px] font-extrabold"
              style={{ color: `rgb(${tm.rgb})` }}
            >
              {tm.label} {serialTag(b.serial)}
            </div>
            {/* USD-first: the live-dollar ask, withheld when the oracle
                is down — never a SOL figure, never a guess. */}
            <div className="text-[11px] font-bold tabular-nums text-ink-400">
              {solUsd != null ? `$${(b.priceSol * solUsd).toFixed(2)}` : "—"}
            </div>
          </div>
          {onCloseDrawer && (
            <button
              type="button"
              onClick={() => {
                // Reset to the overview so the NEXT σ open starts clean.
                setDetail(null);
                onCloseDrawer();
              }}
              aria-label="Close"
              title="Close"
              data-testid="dock-semi-diamond-close"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition hover:bg-white/10 hover:text-white"
            >
              <X size={13} />
            </button>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <DockDiamondChartView
            bundle={b}
            spend={account.spendFor(b)}
            onConfirm={() => account.buy(b)}
            onBack={() => setDetail(null)}
            // The new header above owns the seller identity here.
            hideSeller
          />
        </div>
      </div>
    );
  }

  /* ── OVERVIEW ─────────────────────────────────────────────────────── */
  // The Frats leaderboard's grammar + two-tone palette (founder round 26):
  // ink-800 cards with ink-700 hairlines on the ink-900 drawer; square
  // rounded-[6px] art with an ink-700 ring; 13.5px bold names; mono money.
  const CARD = "overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700";
  const LB_ROW = "flex items-center gap-3 py-2.5 pl-3 pr-2 transition-colors hover:bg-green-500/[0.04]";
  const LB_RANK = "w-6 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500";
  const LB_ART = "relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700";
  // The leaderboard's exact glows (SyndicatesBoard GREEN_GLOW / ROSE_GLOW).
  const GREEN_GLOW = "0 0 10px rgba(74,222,128,0.45)";
  const ROSE_GLOW = "0 0 10px rgba(251,113,133,0.3)";
  const EMPTY = "rounded-2xl border border-ink-700 bg-ink-800 px-3.5 py-3 text-[12px] font-semibold text-ink-400";
  const SquareArt = ({ src, fallback }: { src: string | null; fallback: string }) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" aria-hidden className="h-full w-full object-cover" />
    ) : (
      <span className="flex h-full w-full items-center justify-center text-[14px] font-black text-ink-300">
        {fallback}
      </span>
    );
  const toDeckMarket = (m: LivePredictionCardData) => {
    const yes =
      m.outcomes.find((o) => o.label.toUpperCase() === "YES") ?? m.outcomes[0];
    const yesPct = yes ? Math.round(Number(yes.currentPrice) * 100) : 50;
    const yesSeries = (m.chartSeries ?? []).find(
      (s) => s.outcomeId === yes?.id
    );
    const series = yesSeries?.points?.length
      ? yesSeries.points.map((pt) => Math.round(Number(pt.price) * 100))
      : [yesPct, yesPct];
    const days = Math.max(
      0,
      Math.round((new Date(m.closesAt).getTime() - Date.now()) / 86_400_000)
    );
    return {
      id: m.id,
      question: m.question,
      category: m.category,
      yesPct,
      volumeUsd: Number(m.volumeUsdc) || 0,
      closesIn: days === 0 ? "today" : `${days}d`,
      series,
      creator: m.createdBy?.username ?? handle ?? "creator",
    };
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Hero — the creator, the figure, the performance line. */}
      <div className="shrink-0 px-3.5 pb-2.5 pt-3">
        <div className="flex items-center gap-2.5">
          <span className="relative block h-10 w-10 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
            <SquareArt src={avatar} fallback={(handle?.[0] ?? "?").toUpperCase()} />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-extrabold text-white">
                {creatorName}
              </span>
              {probe != null && probe.badges.length > 0 && (
                <BadgeRow badges={probe.badges} size={14} />
              )}
            </div>
            <div className="truncate text-[11.5px] font-bold text-ink-400">
              {handle ? (
                <span className="text-amber-300">@{handle}</span>
              ) : (
                tv2ShortAddr(c.wallet ?? l.creator)
              )}
              {" · "}
              {marketSubject ? "created this market" : `creator of $${l.ticker}`}
            </div>
          </div>
          {/* The audit's headline honesty stat rides the top-right, with the
              reminder bell (rounded-square border) beside it. */}
          {devPct != null && (
            <span
              className="shrink-0 rounded-md border border-ink-700 bg-ink-900/70 px-2 py-1 text-[11px] font-extrabold tabular-nums text-green-300"
              data-testid="dock-semi-audit-devpct"
            >
              holds {devPct.toFixed(2)}% of ${l.ticker}
            </span>
          )}
          {handle && (
            <button
              type="button"
              onClick={() => void toggleRemind()}
              aria-pressed={remind}
              aria-label={remind ? "Reminders on — tap to turn off" : "Remind me about this creator"}
              title={remind ? "Reminders on" : "Remind me"}
              data-testid="dock-semi-audit-bell"
              className={cn(
                "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors",
                remind
                  ? "border-green-300 bg-green-400/20 text-green-300"
                  : "border-ink-700 bg-ink-900/60 text-ink-300 hover:bg-white/10 hover:text-white"
              )}
            >
              <Bell size={14} fill={remind ? "currentColor" : "none"} />
            </button>
          )}
        </div>
        <div className="mt-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
              Total holdings
            </div>
            <div
              className="mt-1 text-[30px] font-extrabold leading-none tabular-nums text-white"
              data-testid="dock-semi-audit-total"
            >
              {noWallet
                ? "—"
                : total == null
                  ? totalUnknown
                    ? "—"
                    : "…"
                  : formatUsd2(total)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums text-ink-400">
              {data && (
                <>
                  {/* Same rule as the hero: an unpriced SOL leg — or no
                      wallet to read at all — reads as an em dash, never as a
                      dollar figure we cannot support. */}
                  <span>liquid {noWallet || liquidUsd == null ? "—" : formatCompactUsd(liquidUsd)}</span>
                  <span className="text-ink-700">·</span>
                  <span>tokens {noWallet || tokensUsd == null ? "—" : formatCompactUsd(tokensUsd)}</span>
                  {data.lpUsd != null && data.lpUsd > 0 && (
                    <>
                      <span className="text-ink-700">·</span>
                      <span>LP {formatCompactUsd(data.lpUsd)}</span>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          {perfSeries && (
            <div className="flex w-[150px] shrink-0 flex-col items-end" data-testid="dock-semi-audit-spark">
              <TokenAreaSparkline points={perfSeries} height={60} className="h-[44px] w-full" />
              {perfPct != null && (
                <span
                  className={cn(
                    "mt-0.5 text-[11px] font-extrabold tabular-nums",
                    perfPct >= 0 ? "text-green-300" : "text-rose-300"
                  )}
                  style={{ textShadow: perfPct >= 0 ? GREEN_GLOW : ROSE_GLOW }}
                >
                  {perfPct >= 0 ? "+" : ""}
                  {perfPct.toFixed(1)}% 24h
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sections — scroll as a list. */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 pb-3">
        <section>
          <DockSectionLabel
            right={
              <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
                {data ? (data.holdings ? data.holdings.length : "—") : "…"}
              </span>
            }
          >
            Holdings
          </DockSectionLabel>
          {data?.holdings && data.holdings.length > 0 ? (
            <div className={cn("mt-1.5", CARD)}>
              {data.holdings.map((h) => {
                const held = h.launch;
                const isThis = h.vm.mint === l.mint;
                const up = h.vm.change24hPct >= 0;
                // M1: an unpriced value and an unknown 24h move read "—",
                // untinted (auditHoldingKnown).
                const known = auditHoldingKnown(h.vm);
                return (
                  <div
                    key={h.vm.mint}
                    className={cn(LB_ROW, isThis && "bg-green-500/[0.05]")}
                    data-testid="dock-semi-audit-holding"
                  >
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) starRefs.current.set(h.vm.mint, el);
                        else starRefs.current.delete(h.vm.mint);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleWatch(h.vm.mint);
                      }}
                      aria-pressed={favorites.has(h.vm.mint)}
                      aria-label={
                        favorites.has(h.vm.mint)
                          ? `Remove $${h.vm.ticker} from your watchlist`
                          : `Add $${h.vm.ticker} to your watchlist`
                      }
                      title={favorites.has(h.vm.mint) ? "On your watchlist" : "Watchlist"}
                      data-testid="dock-semi-audit-star"
                      className={cn(
                        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors",
                        favorites.has(h.vm.mint)
                          ? "text-yellow-300"
                          : "text-ink-500 hover:text-yellow-200"
                      )}
                    >
                      <Star size={15} fill={favorites.has(h.vm.mint) ? "currentColor" : "none"} />
                    </button>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setDetail({ kind: "token", h })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDetail({ kind: "token", h });
                        }
                      }}
                      title={`Open the $${h.vm.ticker} chart with ${creatorName}'s fills`}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70 rounded-lg"
                    >
                      <span className={LB_ART}>
                        <SquareArt src={h.vm.logoUrl} fallback={h.vm.ticker.slice(0, 1)} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">
                          {h.vm.name}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                          {h.vm.balanceLabel} ${h.vm.ticker}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                          {known.value ? formatUsd2(h.vm.valueUsd) : "—"}
                        </span>
                        {known.move ? (
                          <span
                            className={cn(
                              "mt-0.5 block font-mono text-[12.5px] font-extrabold tabular-nums",
                              up ? "text-green-300" : "text-rose-300"
                            )}
                            style={{ textShadow: up ? GREEN_GLOW : ROSE_GLOW }}
                          >
                            {up ? "+" : ""}
                            {h.vm.change24hPct.toFixed(1)}% 24h
                          </span>
                        ) : (
                          <span className="mt-0.5 block font-mono text-[12.5px] font-extrabold tabular-nums text-ink-400">
                            — 24h
                          </span>
                        )}
                      </span>
                    </div>
                    <ItemActionsMenu
                      label={`$${h.vm.ticker}`}
                      actions={standardItemActions({
                        onPost: () => {
                          if (held) void repost(held);
                          else flashItemToast(`Post — $${h.vm.ticker} isn't in the live window yet`);
                        },
                        onQuotePost: () => {
                          if (held) openQuote(held);
                          else flashItemToast(`Quote Post — $${h.vm.ticker} isn't in the live window yet`);
                        },
                        onSendDM: () =>
                          shareViaDM({
                            title: `$${h.vm.ticker}`,
                            subtitle: `${h.vm.name}${known.value ? ` · ${formatUsd2(h.vm.valueUsd)} held` : ""}`,
                            avatarUrl: h.vm.logoUrl ?? undefined,
                            message: `${creatorName} (${marketSubject ? "market creator" : `creator of $${l.ticker}`}) holds ${h.vm.balanceLabel} $${h.vm.ticker}${known.value ? ` (${formatUsd2(h.vm.valueUsd)})` : ""}`,
                          }),
                        // Pin only where a live room can take it; otherwise the
                        // item is OMITTED (standardItemActions drops a missing
                        // handler) instead of a "coming soon" toast. Video
                        // Overlay has no engine anywhere yet, so it is omitted.
                        onPinLiveRoom: pinned.available
                          ? () =>
                              pinned.pin({
                                id: `token:${h.vm.mint}`,
                                kind: "token",
                                label: `$${h.vm.ticker}`,
                                sublabel: h.vm.name,
                                data: held ?? h.vm,
                              })
                          : undefined,
                        onReactVideo: () => {
                          if (held) openReact(held);
                          else flashItemToast(`React — $${h.vm.ticker} isn't in the live window yet`);
                        },
                      })}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={cn("mt-1.5", EMPTY)}>
              {data
                ? data.holdings == null
                  ? "—"
                  : walletOk || fixture
                    ? "No Sigma token holdings on this wallet."
                    : "No wallet on record for this creator."
                : "Reading wallet…"}
            </div>
          )}
        </section>

        <section>
          <DockSectionLabel
            right={
              <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
                {data ? data.launched.length : "…"}
              </span>
            }
          >
            Launched
          </DockSectionLabel>
          {data && data.launched.length > 0 ? (
            <div className={cn("mt-1.5", CARD)}>
              {data.launched.map((t, i) => (
                <div key={t.mint} className={LB_ROW} data-testid="dock-semi-audit-launch">
                  <span className={LB_RANK}>{i + 1}.</span>
                  <span className={LB_ART}>
                    <SquareArt src={t.imageUrl} fallback={t.ticker.slice(0, 1)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold text-white">
                      {t.name}
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-400">
                      ${t.ticker}
                      <span className="text-ink-700"> · </span>
                      <span
                        className={
                          t.phase === "graduated"
                            ? "text-amber-300"
                            : t.phase === "presale"
                              ? "text-blue-300"
                              : "text-green-300"
                        }
                      >
                        {t.phase}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 pr-1 text-right">
                    <span className="block font-mono text-[13px] font-extrabold tabular-nums text-white">
                      {fmtUsdCompact(t.marketCapUsd)}
                    </span>
                    <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-wide text-ink-500">
                      mcap
                    </span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className={cn("mt-1.5", EMPTY)}>
              {data
                ? "No launches by this creator in the live window."
                : "Looking up launches…"}
            </div>
          )}
        </section>

        <section>
          <DockSectionLabel
            right={
              <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
                {data ? data.markets.length : "…"}
              </span>
            }
          >
            Open predictions
          </DockSectionLabel>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {data && data.markets.length > 0 ? (
              data.markets.map((m) => (
                <div key={m.id} className="relative" data-testid="dock-semi-audit-market">
                  {/* The room's prediction bubble, verbatim — exact height,
                      width and design. The thesis magnifier rides its
                      top-right corner (the bubble has no thesis slot). */}
                  <DockMarketBubble
                    market={toDeckMarket(m)}
                    onOpen={() => setDetail({ kind: "market", m })}
                    // No onMenu: this drawer has no card menu to open, so the
                    // bubble draws no menu button rather than one that does nothing.
                  />
                  {/* Thesis magnifier rides the bubble's bottom row, left of
                      its heart — clear of the category label top-right. */}
                  {/* Thesis magnifier sits LEFT of the bubble's YES/NO chip on
                      its middle row (founder round 29). */}
                  {m.description?.trim() && (
                    <span className="absolute right-[98px] top-[57px] z-10">
                      <DockThesisPeek text={m.description.trim()} align="left" />
                    </span>
                  )}
                </div>
              ))
            ) : (
              <div className={EMPTY}>
                {data ? "No open markets by this creator." : "Checking markets…"}
              </div>
            )}
          </div>
        </section>

        <section>
          <DockSectionLabel
            right={
              <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
                {data ? data.listings.length : "…"}
              </span>
            }
          >
            Diamonds listed
          </DockSectionLabel>
          {data && data.listings.length > 0 ? (
            <div className="mt-1.5 grid grid-cols-2 gap-1.5" data-testid="dock-semi-audit-diamonds">
              {data.listings.map((b) => (
                <div
                  key={b.id}
                  role="button"
                  tabIndex={0}
                  className="cursor-pointer rounded-xl focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70"
                  onClick={() => setDetail({ kind: "diamond", b })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setDetail({ kind: "diamond", b });
                    }
                  }}
                >
                  <DockNftCard
                    gemOnly
                    bundle={b}
                    owned={account.isOwned(b.id, b.seller.wallet)}
                    onBuy={() => setDetail({ kind: "diamond", b })}
                    // No onMenu, so no dead menu button (see the market bubble above).
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className={cn("mt-1.5", EMPTY)}>
              {data
                ? DIAMONDS_ONCHAIN || fixture
                  ? "No diamonds listed by this creator."
                  : "Diamond listings come online with on-chain mode."
                : "Scanning listings…"}
            </div>
          )}
        </section>
      </div>
      {composer}
      {dmModal}
    </div>
  );
}

/* Scale-to-fit for the trade drawer (founder round 20b: "everything must
 * fit in that drawer, nothing can be cut off, shrink things dynamically").
 * The house pattern — an authored composition uniformly SCALED, never
 * reflowed: measure the child's natural height against the available box
 * and apply one transform, width-compensated (layout width 100/f%, scaled
 * back by f) so the shrunken content still spans the drawer edge-to-edge.
 * scrollHeight is layout-space (transforms don't move it), so there is no
 * observer feedback loop; the 0.01 epsilon kills residual jitter. */
/* Legibility floor (e2e sweep 2026-11-17): unclamped, the ticket fell to
 * scale 0.47 at 1440x900 and 0.26 at 1280x800 — 3–6 px text you cannot read
 * before you trade. Below this floor the scale holds and the box SCROLLS
 * instead (the spacer gives the scaled composition its real height).
 * Applies to EVERY mount: the token trade ticket and DockTradeSettings
 * here, and the prediction market's MarketBetTicket drawer
 * (DockMarketSemiRedesign), which wears the same TradePanel layout and
 * shrank the same way. */
const DOCK_FIT_MIN_SCALE = 0.85;

export function DockFitScale({ children }: { children: React.ReactNode }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  // Clamped (scrolling) case only: the scaled composition's on-screen
  // height, given to an in-flow spacer so the box has something to scroll.
  // 0 = it fits, no scrolling.
  const [spacer, setSpacer] = useState(0);
  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const avail = outer.clientHeight;
      const need = inner.scrollHeight;
      if (!avail || !need) return;
      const next = Math.max(DOCK_FIT_MIN_SCALE, Math.min(1, avail / need));
      setScale((prev) => (Math.abs(prev - next) > 0.01 ? next : prev));
      const scaled = Math.ceil(need * next);
      const nextSpacer =
        next === DOCK_FIT_MIN_SCALE && scaled > avail + 1 ? scaled : 0;
      setSpacer((prev) => (Math.abs(prev - nextSpacer) > 1 ? nextSpacer : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);
  // Clamped at the floor and still taller than the box → scroll, never cut.
  const scrolls = spacer > 0;
  return (
    <div
      ref={outerRef}
      className={cn(
        "relative min-h-0 flex-1",
        scrolls ? "overflow-y-auto overflow-x-hidden no-scrollbar" : "overflow-hidden",
      )}
    >
      {scrolls && (
        <div aria-hidden style={{ height: spacer }} />
      )}
      <div
        ref={innerRef}
        className="absolute inset-x-0 top-0"
        style={
          scale < 1
            ? {
                width: `${100 / scale}%`,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}

/* Same cap the room keeps per mint — a long session cannot grow the chart's
 * fill markers without bound. */
const SEMI_MAX_TRADE_MARKS = 20;

/* ─── Follow ⇄ Subscribe (founder round 7) ────────────────────────────
 * The green rectangle in the banner band's bottom-right. Follow first;
 * once the follow is secured it FLIPS to Subscribe — but only when the
 * creator wears the verified GREEN_MATRIX badge AND has activated
 * creator subscriptions (ProfileHeader's subsSellable grammar, read from
 * the same two endpoints, opening the same CreatorSubscribeModal — the
 * button and the sheet can never disagree). A live subscription outranks
 * everything and renders Subscribed ✓ (the manage/cancel door).
 *
 * Honesty seams:
 *  • creator.handle null (no Sigma user owns the launch wallet) → no
 *    button at all; there is nothing real to follow.
 *  • The badges probe answering 404 USER_NOT_FOUND under DEMO_MODE marks
 *    the DEMO COHORT (fixture creators): follow flips locally, matrix +
 *    an activated $7/$19 product are seeded per handle, and subscribe
 *    simulates — the standard fixture-behaves-locally convention. A real
 *    user's missing subs product (creator-subs 404) stays an honest
 *    "sells nothing" and never seeds.
 */
export function DockFollowSubscribeButton({
  creator,
  probe,
  following,
  onFollowingChange,
  showToast,
}: {
  creator: Tv2TokenData["creator"];
  /** The parent's shared creator-badges probe — the meta line's BadgeRow
   *  and this button's matrix gate read the SAME answer (round 13; the
   *  button previously fetched /badges itself). null = unresolved. */
  probe: { badges: UserBadge[]; fixture: boolean } | null;
  /** Lifted (round 18): the banner button, the chat-drawer header button
   *  and the chat gate all read ONE follow truth owned by the parent. */
  following: boolean;
  onFollowingChange: (next: boolean) => void;
  showToast: (node: React.ReactNode) => void;
}) {
  const handle = creator.handle;
  const [followLoading, setFollowLoading] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [subsOpen, setSubsOpen] = useState(false);
  const fixture = !!probe?.fixture;
  const matrix = !!probe?.badges.some((b) => b.kind === "GREEN_MATRIX");
  const [status, setStatus] = useState<{
    sellable: boolean;
    priceUsd: number | null;
    subscribed: boolean;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    if (!handle || probe == null) return;
    if (!matrix) {
      setStatus({ sellable: false, priceUsd: null, subscribed: false });
      return;
    }
    if (fixture) {
      // Demo cohort: an activated $7/$19 product per handle (round 7's
      // formula, unchanged) so the flip stays reviewable.
      const seed = [...handle].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      setStatus({
        sellable: true,
        priceUsd: seed % 3 === 0 ? 19 : 7,
        subscribed: false,
      });
      return;
    }
    try {
      const sRes = await fetch(
        `/api/creator-subs/${encodeURIComponent(handle)}`
      );
      if (sRes.ok) {
        const s = (await sRes.json()) as {
          enabled?: boolean;
          priceUsd?: number | null;
          subscribed?: boolean;
          subStatus?: string | null;
        };
        setStatus({
          sellable:
            !!s.enabled && s.subStatus !== "SELF" && s.priceUsd != null,
          priceUsd: s.priceUsd ?? null,
          subscribed: !!s.subscribed && s.subStatus !== "SELF",
        });
        return;
      }
      // 404 = this account honestly sells nothing (the profile's reading).
      setStatus({ sellable: false, priceUsd: null, subscribed: false });
    } catch {
      setStatus(null);
    }
  }, [handle, probe, matrix, fixture]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const toggleFollow = useCallback(async () => {
    if (!handle || followLoading) return;
    const next = !following;
    onFollowingChange(next);
    if (fixture) return;
    setFollowLoading(true);
    try {
      const res = await fetch(
        `/api/users/${encodeURIComponent(handle)}/follow`,
        { method: next ? "POST" : "DELETE" }
      );
      if (!res.ok) {
        onFollowingChange(!next);
        showToast(
          <span>
            {res.status === 401
              ? "Sign in to follow."
              : `Couldn't ${next ? "follow" : "unfollow"} @${handle}.`}
          </span>
        );
      }
    } catch {
      onFollowingChange(!next);
      showToast(<span>Couldn&apos;t reach Sigma. Try again.</span>);
    } finally {
      setFollowLoading(false);
    }
  }, [handle, following, followLoading, fixture, onFollowingChange, showToast]);

  if (!handle) return null;

  const subscribed = !!status?.subscribed;
  const flip = following && matrix && !!status?.sellable;
  const RECT =
    "h-8 rounded-lg text-[12px] font-extrabold inline-flex items-center gap-1.5 transition active:scale-[0.97] disabled:opacity-60";

  const [demoSubOpen, setDemoSubOpen] = useState(false);
  const onSubscribeClick = () => {
    if (fixture) {
      if (subscribed) {
        // Clicking Subscribed un-simulates — the demo cohort's manage door.
        setStatus((prev) => (prev ? { ...prev, subscribed: false } : prev));
      } else {
        // Founder round 14: subscribing goes through a small details sheet,
        // never straight to a state flip.
        setDemoSubOpen(true);
      }
      return;
    }
    setSubsOpen(true);
  };
  const confirmDemoSub = () => {
    setStatus((prev) => (prev ? { ...prev, subscribed: true } : prev));
    setDemoSubOpen(false);
    showToast(
      <span>
        Subscribed to @{handle} — demo cohort, nothing was charged.
      </span>
    );
  };

  return (
    <>
      {subscribed || flip ? (
        <button
          type="button"
          onClick={onSubscribeClick}
          aria-haspopup={fixture ? undefined : "dialog"}
          aria-expanded={fixture ? undefined : subsOpen}
          title={
            subscribed
              ? "Manage or cancel your subscription"
              : `Subscribe to @${handle}`
          }
          data-testid="dock-semi-subscribe"
          // Same fixed width as the Follow face (founder round 14: the flip
          // must not resize the slot) — and a PLAIN label: no icon, no
          // price. The price lives in the sheet this opens.
          style={{ minWidth: 102 }}
          className={cn(
            RECT,
            "justify-center px-3",
            subscribed
              ? "border border-green-400/60 bg-green-400/10 text-green-300 hover:bg-green-400/20"
              : "bg-green-500 text-black hover:bg-green-400"
          )}
        >
          {/* Plain labels both ways — icons pushed the face past the
              Follow slot's 102px (founder: never wider than Follow). */}
          {subscribed ? "Subscribed" : "Subscribe"}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void toggleFollow()}
          onMouseEnter={() => setHovering(true)}
          onMouseLeave={() => setHovering(false)}
          disabled={followLoading}
          aria-pressed={following}
          title={
            !following
              ? `Follow @${handle}`
              : hovering
                ? "Unfollow"
                : "Following"
          }
          data-testid="dock-semi-follow"
          // 102px = the measured Following/Unfollow width (88.5px) + the
          // founder's 15% (round 8). Fixed across all three labels so the
          // hover flip to Unfollow never resizes the button.
          style={{ minWidth: 102 }}
          className={cn(
            RECT,
            "justify-center px-4",
            !following
              ? "bg-green-500 text-black hover:bg-green-400"
              : hovering
                ? "border border-red-500/40 bg-red-500/10 text-red-400"
                : "border border-green-300 bg-green-400/20 text-green-300"
          )}
        >
          {!following ? "Follow" : hovering ? "Unfollow" : "Following"}
        </button>
      )}
      {/* Demo-cohort subscribe sheet — a SMALL frame-scoped dialog with
          the details + one-tap subscribe (the real cohort opens the real
          CreatorSubscribeModal below, which owns the actual USDC flow). */}
      {demoSubOpen && fixture && (
        <div
          className="absolute inset-0 z-[70] grid place-items-center bg-black/60 p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Subscribe to @${handle}`}
          data-testid="dock-semi-demo-sub"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDemoSubOpen(false);
          }}
        >
          <div className="w-full max-w-[300px] rounded-2xl border border-ink-700/70 bg-ink-900/95 p-4 shadow-[0_24px_60px_rgba(0,0,0,0.7)] backdrop-blur-sm">
            <div className="flex items-center gap-2.5">
              {creator.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={creator.avatarUrl}
                  alt=""
                  aria-hidden
                  className="h-10 w-10 shrink-0 rounded-xl bg-ink-800 object-cover"
                />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink-800 text-[16px] font-black text-ink-300">
                  {(handle[0] ?? "?").toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1 leading-tight">
                <div className="flex min-w-0 items-center gap-1">
                  <span className="truncate text-[13.5px] font-extrabold text-white">
                    {creator.displayName ?? `@${handle}`}
                  </span>
                  {/* Affiliate/Δ marks right of the name (founder
                      2026-08-23) — the probe this button already holds. */}
                  {probe != null && probe.badges.length > 0 && (
                    <BadgeRow badges={probe.badges} size={12} />
                  )}
                </div>
                <div className="truncate text-[11px] font-bold text-amber-300">
                  @{handle}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDemoSubOpen(false)}
                aria-label="Close"
                title="Close"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-400 transition hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="mt-3 text-[20px] font-extrabold tabular-nums text-white">
              ${status?.priceUsd ?? "—"}
              <span className="ml-1 text-[12px] font-bold text-ink-400">
                / month
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] font-semibold leading-snug text-ink-300">
              Subscriber-only posts and gated rooms from @{handle}. Billed
              monthly in USDC — cancel anytime.
            </p>
            <button
              type="button"
              onClick={confirmDemoSub}
              className="mt-3.5 h-9 w-full rounded-lg bg-green-500 text-[12px] font-extrabold uppercase tracking-wide text-black transition hover:bg-green-400 active:scale-[0.98]"
              data-testid="dock-semi-demo-sub-confirm"
            >
              Subscribe
            </button>
            <p className="mt-2 text-center text-[10px] font-bold text-amber-300/80">
              Demo cohort — simulated; nothing is charged.
            </p>
          </div>
        </div>
      )}
      {(flip || subscribed) && !fixture && (
        <CreatorSubscribeModal
          username={handle}
          displayName={creator.displayName}
          avatarUrl={creator.avatarUrl}
          open={subsOpen}
          onClose={() => setSubsOpen(false)}
          onChanged={() => void loadStatus()}
        />
      )}
    </>
  );
}


/** Round 31 — the bubble's AUDIT tab (last, after Holders; Trades stays the
 *  default — founder r31b): the fully
 *  expanded modal's Stats + Audit cards (TradeViewV2 `StatsCard` /
 *  `AuditCard`) folded into the fixed 151px box, same reads and the same
 *  provenance rules:
 *
 *    tiles  — three small black-gradient rectangles: Holders · Top 10 · Dev,
 *             the AuditCard's provenance-honest trio (TokenLaunch.holderCount,
 *             on-chain top-10 concentration, the creator wallet's observed
 *             share — "—" when NOT positively observed, never "0.0%").
 *             Snipers / bundlers / fees stay hidden (nothing indexes them).
 *    rows   — the StatsCard's three split rows (buys/sells · buy vol/sell
 *             vol · buyers/sellers, 24h window) on the SAME SplitRow meter,
 *             compact density. Fixture mints take the DEMO_MODE tape the
 *             Stats card itself takes (useTv2Trades), "—" otherwise.
 *
 *  Everything sizes to the box — the bubble's height never changes. */
function DockAuditTab({
  launch: l,
  presale = false,
  raisedNative = null,
  graduationNative = null,
  feeChain,
}: {
  launch: FakeSigmaLaunch;
  /** Pre-sale flavour: Holders → Backers, and the raise replaces the
   *  trade split rows (a pre-sale has contributions, not buys and sells). */
  presale?: boolean;
  /** Raise + target in WHOLE NATIVE COINS of `feeChain`, from tv2CurveFacts.
   *  Was `raisedSol`, which is a lie on Robinhood in both the unit and the
   *  target it was measured against. */
  raisedNative?: number | null;
  graduationNative?: number | null;
  /** The launch's own chain — picks the rate every figure below is stated at. */
  feeChain: FeeChain;
}) {
  // Pre-sale renders no tiles/split rows — skip both table reads (the
  // hooks no-op on an empty mint) instead of fetching and discarding.
  const { rows, top10Pct, loading: holdersLoading } = useTv2Holders(
    presale ? "" : l.mint
  );
  const dev = rows.find((r) => r.isDev);
  // This launch's OWN chain's rate — SOL on Solana, ETH on Robinhood.
  const { price: auditSolUsd } = useNativeUsd(feeChain);
  const { stats, loading } = useTv2Trades(presale ? "" : l.mint, "24h", 1);
  const totalTrades = stats ? stats.buys + stats.sells : 0;
  const buysPct =
    stats && totalTrades > 0 ? (stats.buys / totalTrades) * 100 : null;
  const totalActors = stats ? stats.buyers + stats.sellers : 0;
  const buyersPct =
    stats && totalActors > 0 ? (stats.buyers / totalActors) * 100 : null;
  const empty = !loading && totalTrades === 0;

  // PRE-SALE tokenomics — founder 2026-08-23 (the product allocation):
  //   69% Liquidity · 21% Team (the team raising the pre-sale) · 10% Sigma.
  // ⚠️ The deployed program's constants still encode the older 79.3/20.7
  // curve/LP split — flagged for contract alignment; the founder's figures
  // are the spec this audit displays.
  const PRESALE_ALLOCATIONS = [
    {
      key: "liquidity",
      label: "Liquidity",
      value: 69,
      tone: "text-green-300",
      hint: "69% of the raise is locked into Sigma DEX liquidity at graduation — LP burned. The founder's stated split; matches the fine print above.",
    },
    {
      key: "team",
      label: "Team",
      value: 21,
      tone: "text-blue-200",
      hint: "21% to the team raising this pre-sale.",
    },
    {
      key: "sigma",
      label: "Sigma",
      value: 10,
      tone: "text-ink-200",
      hint: "10% to Sigma.",
    },
  ] as const;
  const tiles: { key: string; label: string; value: string; hint: string }[] = presale
    ? []
    : [
    {
      key: "holders",
      label: "Holders",
      value: l.holders > 0 ? fmtCount(l.holders) : holdersLoading ? "…" : "—",
      hint: "Distinct wallets holding a non-zero balance, counted on-chain.",
    },
    {
      key: "top10",
      label: "Top 10",
      value:
        top10Pct != null
          ? `${top10Pct.toFixed(1)}%`
          : holdersLoading
            ? "…"
            : "—",
      hint: "Share of circulating supply held by the 10 largest wallets (the bonding-curve vault is excluded).",
    },
    {
      key: "dev",
      label: "Dev",
      value: dev ? `${dev.supplyPct.toFixed(1)}%` : holdersLoading ? "…" : "—",
      hint: dev
        ? "Share of circulating supply held by the creator wallet."
        : "The creator wallet wasn't in the top 20 holders, so its share is unknown — not necessarily zero.",
    },
  ];

  return (
    <div
      className="flex h-full min-h-0 flex-col justify-between px-2.5 py-2"
      data-testid="dock-semi-audit-tab"
    >
      {/* Three small black-gradient audit bubbles — the LIVE pill's
          black→black/55 recipe stood upright, glossy top hairline. */}
      <div className="grid shrink-0 grid-cols-3 gap-1.5">
        {tiles.map((a) => (
          <div
            key={a.key}
            title={a.hint}
            className="flex h-[38px] flex-col items-center justify-center rounded-lg bg-gradient-to-b from-black/90 to-black/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
            data-testid={`dock-semi-audit-tile-${a.key}`}
          >
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide leading-none text-ink-400">
              {a.label} <Info size={9} />
            </div>
            <div className="mt-1 text-[13px] font-extrabold leading-none tabular-nums text-white">
              {a.value}
            </div>
          </div>
        ))}
      </div>

      {presale ? (
        (() => {
          const raised = raisedNative ?? 0;
          const goal = graduationNative;
          const pct = goal ? Math.max(0, Math.min(100, (raised / goal) * 100)) : null;
          return (
            <div className="relative flex h-full min-h-0 items-center gap-3">
              {/* Top-left fine print (founder 2026-08-24): where the raise
                  GOES — the liquidity commitment, said plainly. */}
              <span
                className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-[9.5px] font-semibold leading-tight text-ink-400"
                data-testid="dock-semi-audit-liquidity-note"
              >
                69% of the raise is locked into Sigma DEX liquidity — LP
                burned
              </span>
              {/* Bottom-left fine print (founder 2026-08-24): the ON-CHAIN
                  max raise — the one place the SOL figure is deliberately
                  disclosed, because the program's target IS fixed in SOL
                  and the USD goal floats with the market. Current value
                  rides beside it at the live rate; omitted (not guessed)
                  while the oracle is down. */}
              <span
                className="pointer-events-none absolute bottom-0 left-0 text-[9.5px] font-semibold tabular-nums text-ink-400"
                data-testid="dock-semi-audit-maxraise"
              >
                Max raise {goal != null ? goal.toLocaleString("en-US") : "—"} Solana
                {goal != null && auditSolUsd != null
                  ? ` · ≈ $${auditCompact(goal * auditSolUsd)} at current value`
                  : ""}
              </span>
              {/* Left: the allocation, stacked (founder 2026-08-23). */}
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
                {PRESALE_ALLOCATIONS.map((a) => (
                  <div
                    key={a.key}
                    className="flex items-baseline gap-2"
                    title={a.hint}
                    data-testid={`dock-semi-audit-alloc-${a.key}`}
                  >
                    <span className={cn("w-[52px] shrink-0 text-right text-[20px] font-extrabold leading-none tabular-nums", a.tone)}>
                      {a.value}%
                    </span>
                    <span className="text-[11px] font-bold uppercase tracking-wide text-ink-400">
                      {a.label}
                    </span>
                  </div>
                ))}
              </div>
              {/* Centre: the raise so far — BIG BOLD dollars (founder
                  2026-08-24), between the allocation stack and the wheel.
                  Real figure at the live rate; withheld ("—") when the
                  oracle is down — never fabricated. */}
              <div
                // Founder 2026-08-24: 20px left of its natural flex slot.
                className="flex shrink-0 -translate-x-5 flex-col items-center justify-center px-1"
                data-testid="dock-semi-audit-raised"
              >
                <span
                  className="text-[26px] font-black leading-none tabular-nums text-white"
                  style={{ textShadow: "0 0 14px rgba(96,165,250,0.45)" }}
                  title={
                    auditSolUsd != null
                      ? "Raised so far, at the live rate"
                      : "USD pricing unavailable right now — the figure returns with the price feed."
                  }
                >
                  {auditSolUsd != null
                    ? `$${auditCompact(raised * auditSolUsd)}`
                    : "—"}
                </span>
                <span className="mt-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-500">
                  Raised
                </span>
              </div>
              {/* Right: the raise wheel — the pre-sale's own ring. Caption
                  is GOAL-only now: the big figure beside it already says
                  what's raised (one figure, once, per surface). */}
              {pct != null && goal != null && (
                <div className="shrink-0 pr-1" data-testid="dock-semi-audit-ring">
                  <PresaleProgressRing
                    pct={pct}
                    target={goal}
                    size={118}
                    strokeWidth={12}
                    // Founder 2026-08-24: no glow on the audit wheel.
                    glowBlur={0}
                    valueSize={30}
                    valueGlowBlur={0}
                    valueGlowAlpha={0}
                    // USD-only flow: never SOL. No oracle → no figures.
                    caption={
                      auditSolUsd != null
                        ? `of $${auditCompact(goal * auditSolUsd)} goal`
                        : "of the goal"
                    }
                  />
                </div>
              )}
            </div>
          );
        })()
            ) : empty ? (
        <div className="flex flex-1 items-center justify-center text-[11.5px] text-ink-400">
          No trades in the last 24h.
        </div>
      ) : (
        <div className="space-y-1.5" title="Last 24 hours">
          <SplitRow
            compact
            leftVal={stats ? String(stats.buys) : "—"}
            leftLabel="buys"
            rightVal={stats ? String(stats.sells) : "—"}
            rightLabel="sells"
            leftPct={buysPct ?? 0}
            unknown={buysPct == null}
          />
          <SplitRow
            compact
            leftVal={stats?.buyVol ?? "—"}
            leftLabel="buy vol"
            rightVal={stats?.sellVol ?? "—"}
            rightLabel="sell vol"
            leftPct={stats?.buyVolPct ?? 0}
            unknown={stats?.buyVolPct == null}
          />
          <SplitRow
            compact
            leftVal={stats ? String(stats.buyers) : "—"}
            leftLabel="buyers"
            rightVal={stats ? String(stats.sellers) : "—"}
            rightLabel="sellers"
            leftPct={buyersPct ?? 0}
            unknown={buyersPct == null}
          />
        </div>
      )}
    </div>
  );
}

/** Round 32 — the HOLDERS drawer body: the Frats room's linked-token
 *  leaderboard (`RoomLeaderboardPanel` — crowned 1ST/2ND/3RD, numbered
 *  ranks, bold name over grey @handle, ONE right value in green mono glow
 *  with the amount held under it, ⋮ share menu, dev-wallet footer with
 *  copy-CA + Solscan) fed by the SAME `useTv2Holders` read the Audit tiles
 *  and the full modal's holders table use, so rank / % / balance agree
 *  everywhere.
 *
 *  Founder round 32b: rows are SOCIAL — every holder is an @handle (the
 *  wallet behind it is the platform's concern, not the leaderboard's), and
 *  the row grammar is the Frats one exactly: value = % held (one decimal,
 *  the Frats format), sub = amount held — with the PnL tinted green/rose
 *  at the end of that sub-line. Rank 1 on a fresh mint is the dev wallet →
 *  the token's CREATOR identity. DEMO rows draw their @handles from the
 *  same cast the Trades tape uses (TRADER_NAMES ∪ HOLDER_NAMES, a seeded
 *  permutation per mint, no repeats) so the people trading are the people
 *  holding; real rows carry the API's handle when the wallet maps to a
 *  Sigma user and fall back to the address otherwise.
 *
 *  Honesty: no Position model exists (Tv2HolderRow.pnlUsd is typed null),
 *  so the real path prints no PnL; DEMO rows get a deterministic sample
 *  PnL and the header subtitle says so. */
export function DockHoldersBoard({
  launch: l,
  creator,
  onClose,
  noun = "holders",
  contributionUsdTotal,
}: {
  launch: FakeSigmaLaunch;
  creator: {
    handle?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
  onClose: () => void;
  /** Pre-sale: the same board reads "backers" (escrowed contributors). */
  noun?: "holders" | "backers";
  /** PRE-SALE BACKERS MODE (founder 2026-08-24): the raise total in USD —
   *  each row's sub-line becomes the ACTUAL dollars contributed (share of
   *  the real raise) instead of balance + PnL (pre-market both are
   *  fictions: price is 0 and nothing trades). null = oracle down →
   *  withheld ("—"); undefined (token mounts) = byte-identical rows. */
  contributionUsdTotal?: number | null;
}) {
  const { rows, loading, error } = useTv2Holders(l.mint);
  // The invented cast, stock faces and sample PnL follow the viewer's demo
  // switch; off, a wallet with no Sigma identity prints as its address.
  const demo = useDemoMode();
  const leaderRows = useMemo<RoomLeaderRow[]>(() => {
    // Demo cast: the tape's traders + the holder directory's names, de-duped
    // and shuffled per mint, minus the creator (who IS the dev row).
    const creatorHandle = creator.handle ?? null;
    const pool = Array.from(new Set([...TRADER_NAMES, ...HOLDER_NAMES])).filter(
      (h) => h !== creatorHandle,
    );
    const rng = auditRng(`${l.mint}:holder-cast`);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const titleCase = (h: string) =>
      h.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
    let demoIdx = 0;
    return rows.map((h) => {
      const id = h.fullWallet ?? h.key;
      // ── identity ──
      let handle: string | null = h.handle;
      let displayName: string | null = h.displayName;
      let avatarUrl: string | null = h.avatarUrl;
      if (!handle && h.isDev && creatorHandle) {
        handle = creatorHandle;
        displayName = creator.displayName ?? `@${creatorHandle}`;
        avatarUrl = creator.avatarUrl ?? (demo ? pravatarFor(creatorHandle, 80) : null);
      } else if (!handle && demo) {
        handle = pool[demoIdx++ % pool.length];
        displayName = titleCase(handle);
        avatarUrl = pravatarFor(handle, 80);
      }
      // ── PnL (sample in demo; none on the real path — no Position model) ──
      let pnl: { text: string; up: boolean } | null = null;
      if (h.pnlUsd != null) {
        const v = h.pnlUsd as number;
        pnl = { text: `${v < 0 ? "−" : "+"}$${auditCompact(Math.abs(v))}`, up: v >= 0 };
      } else if (demo) {
        const r = auditRng(`${l.mint}:pnl:${id}`);
        const posUsd = (h.supplyPct / 100) * l.marketCapUsd;
        const v = posUsd * (-0.45 + r() * 1.35);
        pnl = { text: `${v < 0 ? "−" : "+"}$${auditCompact(Math.abs(v))}`, up: v >= 0 };
      }
      return {
        handle: handle ?? id,
        displayName: displayName ?? (handle ? `@${handle}` : h.wallet),
        // Affiliate/Δ marks right of the name (founder 2026-08-23) — the
        // market Traders drawer's exact recipe; wallet-only rows have no
        // handle to probe and render nothing.
        nameSuffix: handle ? <HandleBadges handle={handle} size={11} /> : undefined,
        avatarUrl,
        // The rare wallet with no Sigma identity prints the address here
        // instead of an "@" nobody owns.
        sub: handle ? undefined : h.isDev ? "Dev wallet" : h.wallet,
        // The Frats linked-token grammar: % held (one decimal) over the
        // amount held — PnL rides the end of the sub-line, tinted.
        value: `${h.supplyPct.toFixed(1)}%`,
        valueSub:
          contributionUsdTotal !== undefined ? (
            // PRE-SALE: the actual dollars this backer contributed —
            // their share of the real raise; no balance, no PnL (nothing
            // is held or traded before graduation).
            <>
              {contributionUsdTotal != null
                ? `$${auditCompact((h.supplyPct / 100) * contributionUsdTotal)}`
                : "—"}{" "}
              contributed
            </>
          ) : pnl ? (
            <>
              {h.balance}
              {" · "}
              <span
                className={pnl.up ? "text-green-300" : "text-rose-300"}
                title={demo && h.pnlUsd == null ? "Sample PnL (demo)" : "PnL"}
              >
                {pnl.text}
              </span>
            </>
          ) : (
            h.balance
          ),
      };
    });
  }, [rows, l.mint, l.marketCapUsd, creator.handle, creator.displayName, creator.avatarUrl, contributionUsdTotal, demo]);
  const dev = rows.find((r) => r.isDev);
  const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  // No PnL renders in contribution (backers) mode — the sample note
  // would describe a figure that isn't on screen.
  const samplePnl =
    contributionUsdTotal === undefined &&
    demo &&
    rows.some((r) => r.pnlUsd == null);

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="dock-semi-holders-board"
    >
      {/* Header — the Frats panel's header typography in the drawer's
          own frame: "$TICKER LEADERBOARD" (founder), subtitle right, ✕. */}
      <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2.5 pt-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-ink-700 bg-ink-900/60 text-ink-300">
          <Users size={15} />
        </span>
        <span
          className="ml-1 truncate text-[13px] font-extrabold tracking-tight text-white"
          data-testid="dock-semi-holders-title"
        >
          ${l.ticker} LEADERBOARD
        </span>
        <span className="ml-auto shrink-0 text-[10.5px] font-semibold text-ink-500">
          top ${l.ticker} {noun}{samplePnl ? " · sample PnL" : ""}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close holders"
          title="Close holders"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-ink-400">
            {loading
              ? "Loading holders…"
              : error
                ? "Holders couldn't be read right now."
                : "Holder data comes online once on-chain indexing is live for this token."}
          </div>
        ) : (
          <RoomLeaderboardPanel
            title={`$${l.ticker} LEADERBOARD`}
            subtitle={`top $${l.ticker} ${noun}`}
            rows={leaderRows}
            hideHeader
            devWallet={{
              contractAddress: l.mint,
              address: short(l.mint),
              href: dev?.fullWallet
                ? `https://solscan.io/account/${dev.fullWallet}`
                : `https://solscan.io/token/${l.mint}`,
              holds: dev ? `holds ${dev.supplyPct.toFixed(1)}%` : "holds —",
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Pre-sale raise over time (founder 2026-08-23) — the chart slot's line
 *  graph: days on x, amount raised in USD on y, trending up to the current
 *  figure. No contribution ledger exists on the backend yet, so the walk is
 *  SEEDED (deterministic per mint, monotonic, non-decreasing) and closes
 *  EXACTLY on the launch's real raisedSol — the same posture as the demo
 *  token charts (the path is presentation; the endpoint is the real
 *  figure). Y is WITHHELD when the oracle hasn't answered rather than
 *  guessing a rate.
 *
 *  ⚠️ THE RATE IS A PROP AND IT IS THE CALLER'S CHAIN'S RATE. It was named
 *  `solUsd` and the caller read `useSolUsd()`, so a Robinhood raise (wei, in
 *  the same column) was priced at the SOL rate. Nothing in here can tell — so
 *  nothing in here decides. */
function DockPresaleRaiseChart({
  launch: l,
  raisedNative,
  nativeUsd,
}: {
  launch: LaunchCardData;
  /** The raise in WHOLE NATIVE COINS of the launch's own chain. */
  raisedNative: number;
  /** That chain's coin/USD rate, or null while its oracle is down. */
  nativeUsd: number | null;
}) {
  const raisedSol = raisedNative;
  // The walk below is SEEDED (only its endpoint is the real raise), so it is
  // drawn only with the viewer's demo switch on. Off, the plot says the
  // history is not indexed and the 24h cells read "—"; Raised stays real.
  const demo = useDemoMode();
  const usdMode = nativeUsd != null;
  const toY = (native: number) => (usdMode ? native * (nativeUsd as number) : native);
  // USD-only flow: with no oracle the figures are WITHHELD, never SOL.
  const fmtY = (v: number) => (usdMode ? `$${auditCompact(v)}` : "—");
  const launchedMs = new Date(l.launchedAt).getTime();
  const ageDays = Number.isFinite(launchedMs)
    ? Math.max(1, Math.round((Date.now() - launchedMs) / 86_400_000))
    : 1;
  const days = Math.min(30, ageDays);
  const series = useMemo(() => {
    const rng = auditRng(`${l.mint}:raise-walk`);
    const n = Math.max(8, days + 1);
    const incs: number[] = [];
    for (let i = 0; i < n; i++) incs.push(Math.pow(rng(), 1.4) + 0.06);
    const sum = incs.reduce((a, b) => a + b, 0);
    const out: number[] = [];
    let acc = 0;
    for (const inc of incs) {
      acc += (inc / sum) * raisedSol;
      out.push(acc);
    }
    out[out.length - 1] = raisedSol; // close EXACTLY on the real figure
    return out;
  }, [l.mint, raisedSol, days]);
  const maxY = toY(series[series.length - 1]) || 1;
  // Plot geometry: the % coordinates the SVG (preserveAspectRatio none,
  // non-scaling strokes) and the HTML labels share.
  const pts = series.map((v, i) => ({
    x: (i / (series.length - 1)) * 100,
    y: 100 - (toY(v) / maxY) * 92 - 4,
  }));
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
  const area = `${path} L100,100 L0,100 Z`;
  const yTicks = [0.25, 0.5, 0.75, 1].map((f) => ({
    frac: f,
    label: fmtY(maxY * f),
    top: 100 - f * 92 - 4,
  }));
  const dayLabel = (i: number) => {
    const d = Math.round(((series.length - 1 - i) / (series.length - 1)) * days);
    return d === 0 ? "today" : `${d}d ago`;
  };
  // Bottom stat strip (founder 2026-08-23 — "like the token semi modal"):
  // Raised is the REAL figure; the 24h inflow + % are read off the DRAWN
  // line (one day back along the walk), so the strip describes exactly
  // the chart above it — the same honesty level as the line itself.
  const last = series[series.length - 1];
  const idx24 = Math.max(
    0,
    Math.round(series.length - 1 - (series.length - 1) / days)
  );
  const dayAgo = series[idx24];
  const inflow24Sol = Math.max(0, last - dayAgo);
  const change24Pct = dayAgo > 0 ? (inflow24Sol / dayAgo) * 100 : null;
  const xTicks = [0, Math.floor((series.length - 1) / 2), series.length - 1];
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      data-testid="dock-semi-presale-raise-chart"
    >
      {/* Caption row — what this line IS. */}
      <div className="flex shrink-0 items-center justify-between px-3 pt-2">
        <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-500">
          Raise over time
        </span>
        <span
          className="text-[13px] font-extrabold tabular-nums text-blue-300"
          style={{ textShadow: "0 0 8px rgba(96,165,250,0.5)" }}
          title={
            usdMode
              ? `${fmtY(toY(raisedSol))} raised so far`
              : "USD pricing unavailable right now — figures return with the price feed."
          }
        >
          {usdMode ? `${fmtY(toY(raisedSol))} raised` : "— raised"}
        </span>
      </div>
      {/* Plot — SVG stretches to the box; labels are HTML so nothing skews. */}
      <div className="relative mx-3 mb-6 mt-1 min-h-0 flex-1">
        {!demo ? (
          <div className="absolute inset-0 grid place-items-center px-4 text-center text-[11px] font-semibold text-ink-500">
            Raise history isn&apos;t indexed yet.
          </div>
        ) : (
          <>
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full overflow-visible"
              aria-hidden
            >
              <defs>
                <linearGradient id="presaleRaiseFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                </linearGradient>
              </defs>
              {yTicks.map((t) => (
                <line
                  key={t.frac}
                  x1="0"
                  x2="100"
                  y1={t.top}
                  y2={t.top}
                  stroke="rgba(255,255,255,0.05)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <path d={area} fill="url(#presaleRaiseFill)" />
              <path
                d={path}
                fill="none"
                stroke="#60a5fa"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                style={{ filter: "drop-shadow(0 0 6px rgba(96,165,250,0.5))" }}
              />
            </svg>
            {/* Y labels — right edge, on the gridlines (withheld with no oracle). */}
            {usdMode && yTicks.map((t) => (
              <span
                key={t.frac}
                className="absolute right-0 -translate-y-1/2 rounded-sm bg-[#151815]/80 px-1 text-[8.5px] font-semibold tabular-nums text-ink-500"
                style={{ top: `${t.top}%` }}
              >
                {t.label}
              </span>
            ))}
            {/* The live end of the line. */}
            <span
              className="absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-300 shadow-[0_0_8px_rgba(96,165,250,0.9)]"
              style={{ left: "100%", top: `${pts[pts.length - 1].y}%` }}
              aria-hidden
            />
            {/* X labels — days. */}
            {xTicks.map((i) => (
              <span
                key={i}
                className={cn(
                  "absolute top-full mt-1 text-[8.5px] font-semibold tabular-nums text-ink-500",
                  i === 0 ? "" : i === xTicks[xTicks.length - 1] ? "-translate-x-full" : "-translate-x-1/2"
                )}
                style={{ left: `${(i / (series.length - 1)) * 100}%` }}
              >
                {dayLabel(i)}
              </span>
            ))}
          </>
        )}
      </div>
      {/* STAT STRIP — the token chart card's exact hairline grammar
          (three StripStat cells, the tinted % last). mt-4 clears the
          absolutely-hung day labels above. */}
      <div
        className="mt-4 grid shrink-0 grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1"
        data-testid="dock-semi-presale-strip"
      >
        {/* size="lg" — the SAME twice-as-tall cells every other modal's
            chart strip draws (ChartSurface passes lg; founder 2026-08-24:
            "same size as any bottom chart metrics on the other modals"). */}
        <StripStat
          label="Raised"
          value={fmtY(toY(raisedSol))}
          title={usdMode ? `${fmtY(toY(raisedSol))} raised so far` : undefined}
          size="lg"
        />
        <StripStat
          label="24h Vol"
          value={demo ? fmtY(toY(inflow24Sol)) : "—"}
          title={
            demo
              ? "Contributions over the last day, read off the raise line"
              : "No contribution history is indexed yet"
          }
          size="lg"
        />
        <StripStat
          label="24h"
          value={
            demo && change24Pct != null
              ? `+${change24Pct.toFixed(1)}%`
              : "—"
          }
          tone={demo && change24Pct != null && change24Pct > 0 ? "up" : undefined}
          title={
            demo
              ? "Raise growth over the last day, read off the raise line"
              : "No contribution history is indexed yet"
          }
          size="lg"
        />
      </div>
    </div>
  );
}

/** The creator's badge probe — ONE truth for every semi variant: GET
 *  /api/users/[handle]/badges; a 404 under DEMO_MODE is the demo cohort
 *  (badges seed per handle: even charCode sum → matrix, %3 → a Δ seat,
 *  %5 → a gold-check org) so the marks are reviewable on fixtures; a real
 *  user's answer is always exactly what /badges returns. */
/* Badge probe + HandleBadges moved to the NEUTRAL org module (founder
   2026-08-23 badge round): the subscribe modal (mounted FROM this file)
   and other shared surfaces need it without importing this dock file
   back — that would be a cycle. Re-exported here so existing importers
   keep working unchanged. */
export { useCreatorBadgesProbe, HandleBadges } from "@/components/org/HandleBadges";
// eslint-disable-next-line no-duplicate-imports — the re-export above is
// for existing consumers; this import is for THIS file's own render sites.
import { useCreatorBadgesProbe, HandleBadges } from "@/components/org/HandleBadges";

function DockTokenSemiRedesign({
  token,
  onExpand,
  onClose,
  presale = false,
  aggregated,
  ads,
  favoriteKey,
  chatOffPanel,
}: {
  token: Tv2TokenData;
  /** Forwarded to the watchlist star — see SemiTokenWatchlistControl's note
   *  on why an aggregated pair's favourites key is not its mint. */
  favoriteKey?: string;
  /** See DockTokenSemiView. */
  chatOffPanel?: SemiChatOffPanel;
  onExpand: () => void;
  onClose?: () => void;
  /** AGGREGATED PAIR — a token Sigma lists but did not launch (a
   *  /api/market-tokens row from the DEX screener). Hosts that know the
   *  answer should pass it: DexScreener carries `row.isSigma` per row.
   *  Omitted → derived from the mint shape (isAggregatedSubject, and read
   *  its ⚠️ before relying on the derivation). */
  aggregated?: boolean;
  /** BANNER AD CREATIVES for the aggregated case — the same AdMedia shape
   *  Tv2AdPanel and the prediction semi rotate. See the ad-slot note in
   *  the body: pass `[]` to turn the slot off outright. */
  ads?: AdMedia[];
  /** PRE-SALE variant (founder 2026-08-22, evolved through r48): the SAME
   *  locked layout with the pre-sale's own metrics and actions — Audit ·
   *  Backers · Callouts tabs (Audit default), the blue RAISE-ENDS clock in
   *  the band (the raise bar died in r48), CONTRIBUTE armed off the bolt,
   *  the raise chart in the chart slot, "backers" on the board. Everything
   *  else — banner, avatar, LIVE, bell, Follow, share, chat (frat/comments
   *  branching), ticket (TradePanel's Contribute), σ audit, footer — is
   *  identical. */
  presale?: boolean;
}) {
  const l = token.launch;
  const c = token.creator;
  const frameRef = useRef<HTMLDivElement>(null);
  const frameH = useDockFrameHeight(frameRef);
  // The viewer's demo switch — every fixture in this modal follows it.
  const demo = useDemoMode();
  // Founder 2026-08-24: pre-sale opens on AUDIT — the raise metrics are
  // the default read; the tab order follows (Audit · Backers · Callouts).
  const [tab, setTab] = useState<"audit" | "callouts" | "trades" | "backers">(
    presale ? "audit" : "trades"
  );
  // The live room's ChartSurface identity row — the launch's OWN figures,
  // nothing fabricated (ChartToken's documented contract).
  // FAIL CLOSED (2026-11-25): an unpriced row — an external pair whose USD
  // columns the sweep withheld arrives as 0 — states NO price, NO 24h move
  // and NO market cap. Absent is what ChartSurface renders as "—" (or hides);
  // a 0 here printed "0" and "+0.0%". A priced row passes exactly as before.
  const chartToken = useMemo<ChartToken>(() => {
    const priced = l.priceUsd > 0;
    return {
      seed: l.mint,
      up: l.change24h >= 0,
      priceUsd: priced ? l.priceUsd : undefined,
      ticker: l.ticker,
      // Hidden only when there is neither a price nor a cap: a PRICED token
      // with no cap on record keeps its Line-mode strip ("MCap —" as before).
      marketCapUsd: priced || l.marketCapUsd > 0 ? l.marketCapUsd : undefined,
      change24h: priced ? l.change24h : undefined,
      volumeUsd24h: l.volumeUsd24h,
      holders: l.holders,
      mint: l.mint,
      hostWallet: c.wallet ?? null,
    };
  }, [l, c.wallet]);

  // ♥/◆ metrics (founder round 3) — the SAME machinery the engagement bar
  // uses: useCardEngagement owns the hearted state + the /api/cue-hearts
  // write, and onHeart's {heartRect, diamondRect} pair is what launches the
  // DiamondRewards flight (the "diamond explosion") from the ♥ onto the ◆.
  const engagementItems = useMemo(
    () => [
      {
        id: l.mint,
        hearts: seedHearts(l.mint, demo),
        diamonds: seedDiamonds(l.mint, demo),
      },
    ],
    [l.mint, demo]
  );
  const { heartsOf, isHearted, onHeart, showToast, toastPortal } =
    useCardEngagement(engagementItems);
  const hearts = heartsOf(l.mint, engagementItems[0].hearts);
  const hearted = isHearted(l.mint);
  const heartRef = useRef<HTMLSpanElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  // Session ◆ — the same useDiamondRewards().bonus quantity the bordered
  // DockTokenDiamondChip showed (and the left rail's PTS counter shows);
  // round 3 renders it borderless. Hearting bumps it via the reward bus,
  // so the flight lands on a number that actually moves.
  const rewards = useDiamondRewards();
  const sessionDiamonds = rewards?.bonus ?? 0;

  /* ── LIVE pill (founder round 16) ──────────────────────────────────
     "Is the creator live?" is re-derived from mint + handle because
     entryToTv2Token drops the fixture's isLive: the REAL signal is
     useLiveRooms (LIVE Stream rows featuring this mint, hosted by this
     creator); the DEMO signal is FakeSigmaLaunch.isLive recovered by mint
     lookup (exactly 3 live fixtures). Clicking flips the docking station
     to the persistent live room instantly — openRoom(id, {surface:
     "dock"}), the LiveSpacesModule/TopBar join convention. The semi view
     stays MOUNTED (AppShell CSS-hides the dock shell behind the room and
     restores it on minimize) — never clear the override here. */
  const liveRoomCtl = useOptionalLiveRoom();
  const liveInfo = useLiveRooms(l.mint, c.handle);
  const fixtureLaunch = useMemo(
    () => FAKE_SIGMA_LAUNCHES.find((f) => f.mint === l.mint),
    [l.mint]
  );
  // ATH for the bonding bar's graduated face: real rows carry athUsd: null
  // (no aggregate indexed — the bar then hides the value, never invents
  // one); fixtures show their own figure, exactly what the room displays.
  const bondingAthUsd = l.athUsd ?? fixtureLaunch?.athUsd ?? null;
  // Founder 2026-08-20: the readout prints the ATH MARKET CAP, not the ATH
  // price — converted with the token's own supply (mcap ÷ price, the same
  // scaling useTv2Series applies to draw mcap candles). Unknown supply →
  // no figure, never a guess.
  const bondingAthMcUsd =
    bondingAthUsd != null &&
    bondingAthUsd > 0 &&
    l.priceUsd > 0 &&
    l.marketCapUsd > 0
      ? bondingAthUsd * (l.marketCapUsd / l.priceUsd)
      : null;
  // Pre-sale raise — the Audit tab's rows/wheel + the Backers figures.
  // (presalePct died with the band's raise bar, r48: the clock lives
  // there now and the wheel computes its own pct.)
  // Chain-correct raise + target. `token.raisedSol` was the raw column divided
  // by 1e9 regardless of chain; tv2CurveFacts divides by the launch's own.
  const presaleFacts = tv2CurveFacts(token);
  const presaleRaised = presaleFacts.raisedNative ?? 0;
  // The raise chart is stated at THIS launch's chain's rate, not the app's
  // ambient SOL rate.
  const { price: presaleNativeUsd } = useNativeUsd(presaleFacts.feeChain);
  // Founder 2026-08-24: the band's pre-sale clock. REAL pre-sales carry
  // `presaleEndsAt` now — liveAt + 10 days, stamped by the indexer on
  // the LIVE transition (PUMP_MAX.PRESALE_DURATION_DAYS) — and the clock
  // counts to exactly that instant. A real row WITHOUT the field (a
  // pre-policy raise) still gets NO clock: nothing is invented. Fixtures
  // seed a review window inside the 10-day policy, the market modal's
  // own pattern. On-chain deadline + refund-all enforcement remains the
  // pre-mainnet program follow-up.
  const presaleCloses = useMemo(() => {
    if (!presale) return null;
    if (l.presaleEndsAt) return l.presaleEndsAt;
    if (!fixtureLaunch) return null;
    let h = 0;
    for (const ch of l.mint) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const hoursLeft = 6 + (h % 234); // 6h … 240h (≤ the 10-day policy)
    return new Date(Date.now() + hoursLeft * 3_600_000).toISOString();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presale, l.presaleEndsAt, fixtureLaunch, l.mint]);
  const creatorIsLive =
    c.handle != null &&
    liveRoomCtl != null &&
    (liveInfo.creatorLive || (demo && !!fixtureLaunch?.isLive));
  const joinCreatorSpace = useCallback(() => {
    if (!c.handle || !liveRoomCtl) return;
    // Real cuid when a LIVE Stream row exists; the space-<handle> demo id
    // otherwise. NEVER the fixture's "sigma-live-*" id — those are not
    // Stream rows and would fire doomed /api/streams/* fetches.
    liveRoomCtl.openRoom(
      liveInfo.creatorStreamId ?? `space-${c.handle}`,
      {
        surface: "dock",
        meta: {
          title: `@${c.handle}'s space`,
          hostName:
            fixtureLaunch?.mockHost?.displayName ?? c.displayName ?? c.handle,
          hostUsername: c.handle,
          hostAvatarUrl:
            fixtureLaunch?.mockHost?.avatarUrl ?? c.avatarUrl ?? null,
          // The invented count only for the demo target: a REAL stream
          // reporting 0 (LiveKit listing failed or is empty) stays unset.
          ...(liveInfo.totalListeners
            ? { listenerCount: liveInfo.totalListeners }
            : demo && !liveInfo.creatorStreamId
              ? { listenerCount: demoRoomListeners(l.mint, l.marketCapUsd, true) }
              : {}),
        },
      }
    );
  }, [c.handle, c.displayName, c.avatarUrl, liveRoomCtl, liveInfo, fixtureLaunch, l.mint, l.marketCapUsd, demo]);

  /* ── Quick Buy bolt (founder round 12) ─────────────────────────────
     Σ in the footer arms (tap 1) and swaps to the ⚡; the bolt's second
     tap fires the buy or sell per the ⚡ panel / the Buy-Sell pair in the
     button band. The state machine mirrors the live room's line for line;
     the modal's own chart IS the charted subject, so the key's mint is
     always this launch. */
  const quickBuy = useQuickBuy();
  // A pre-sale has ONE direction (contribute): if the shared ⚡ store is
  // parked on sell, point it back at buy so the bolt never tries to sell
  // an allocation that doesn't trade yet.
  useEffect(() => {
    if (presale && quickBuy.mode === "sell") writeQuickBuy({ ...quickBuy, mode: "buy" });
  }, [presale, quickBuy]);
  const sigma = useSigma();
  const dex = useSigmaDex();
  const { price: solUsd } = useSolUsd();
  /* ── A REGISTRY STOCK (founder 2026-11-25) ────────────────────────────
     Same modal, same template as any external token; what changes is WHERE
     a buy goes. A tokenized stock has no Sigma curve or AMM, so the bolt and
     the $ drawer's ticket buy it on the intent rail (USD balance in, the
     stock out, into the user's own wallet) instead of the ladder below.
     Detected by the registry's exact-address lookup — NEVER from
     isAggregated / `aggregated`: an external pair is not evidence of an
     equity, and a company-looking ticker is not either. The bare address
     covers every opener: a Trenches stock's bare Solana mint, the DEX
     board's chain-scoped 'solana:<mint>' / 'base:0x…' rows, and the Memes
     board's Base "c" tokens. No Sigma launch is a registry equity, so the
     split / Big Red paths never see `stock` set. */
  const bareMint = l.mint.includes(":")
    ? l.mint.slice(l.mint.lastIndexOf(":") + 1)
    : l.mint;
  const stock = useMemo(() => stockTokenFor(l.chain, bareMint), [l.chain, bareMint]);
  // The rail engine both triggers share. Inert until preview() / buy() runs.
  const stockBuy = useStockBuy();
  // Pre-sale callout rows (founder 2026-08-23): demo-seeded — the raise
  // level at call time, the SOL raised since, and the caller's escrowed
  // position's worth (contribution × live SOL/USD; "—" with no oracle).
  // Real presales record neither figure yet — rows then fall back plain.
  // USD-ONLY flow (founder 2026-08-23): the pre-sale never shows SOL — every
  // figure is converted through the live oracle; with no oracle answer the
  // figure is withheld ("—"/omitted), never shown in SOL.
  const presaleUsd = useCallback(
    (sol: number) => (solUsd != null ? `$${auditCompact(sol * solUsd)}` : null),
    [solUsd]
  );
  const presaleCalloutRows = useMemo<CalloutRow[] | undefined>(() => {
    if (!presale || !demo) return undefined;
    const rng = auditRng(`${l.mint}:presale-calls`);
    const pool = Array.from(new Set([...TRADER_NAMES, ...HOLDER_NAMES]));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, 7).map((h, i) => {
      const frac = 0.08 + rng() * 0.84;
      const at = presaleRaised * frac;
      const contributionSol = 2 + rng() * 38;
      const atUsd = presaleUsd(at);
      const sinceUsd = presaleUsd(Math.max(0, presaleRaised - at));
      return {
        id: `presale-call-${h}`,
        username: h,
        avatarUrl: null,
        calledAtMc: null,
        multiple: null,
        ageLabel: `${Math.max(1, Math.round((1 - frac) * 72 + i))}h`,
        calledAtLabel: atUsd != null ? `Called at ${atUsd} raised` : null,
        sinceLabel: sinceUsd != null ? `+${sinceUsd}` : null,
        positionUsd: solUsd != null ? contributionSol * solUsd : null,
      };
    });
  }, [presale, demo, l.mint, presaleRaised, presaleUsd, solUsd]);
  const [boltArmKey, setBoltArmKey] = useState<string | null>(null);
  const [boltBusy, setBoltBusy] = useState(false);
  const boltInFlight = useRef<Set<string>>(new Set());
  const boltRef = useRef<HTMLButtonElement | null>(null);
  const [boltNotice, setBoltNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [fastBuyFill, setFastBuyFill] = useState<FastBuyFill | null>(null);
  const fastBuyKey = useRef(0);
  const [tradeMarks, setTradeMarks] = useState<
    {
      mint: string;
      ticker: string;
      side: "buy" | "sell";
      at: number;
      solIn: number;
      signature?: string;
      simulated?: boolean;
    }[]
  >([]);

  // The bolt's only report surface — the room's notice pill, 4200ms.
  const sayBolt = useCallback((msg: string) => {
    setBoltNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setBoltNotice(null), 4200);
  }, []);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );

  // Venue by MINT, the room's rule: graduated → AMM, else bonding curve.
  // Baked into the arm key so a curve arm can never fire on the AMM.
  const boltIsAmm = l.phase === "graduated";
  const boltLiveArmKey = semiArmKeyFor(
    l.mint,
    boltIsAmm,
    quickBuy.on,
    quickBuy.amountUsd,
    quickBuy.mode
  );
  /* DERIVED, never stored — the room's load-bearing line. */
  const boltArmed = boltArmKey !== null && boltArmKey === boltLiveArmKey;
  // Retire a stale key so a dead arm can never resurrect when state
  // cycles back (the room's effect, verbatim).
  useEffect(() => {
    setBoltArmKey((k) => (k === null || k === boltLiveArmKey ? k : null));
  }, [boltLiveArmKey]);

  /* Burst origin as a PERCENTAGE of this modal's frame (button rect over
     frame rect, both read at fire time) so ancestor scaling cancels —
     never viewport pixels, never hardcoded. */
  const boltBurstOrigin = useCallback((): BurstOrigin | null => {
    const btn = boltRef.current;
    const frame = frameRef.current;
    if (!btn || !frame) return null;
    const b = btn.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    if (!f.width || !f.height) return null;
    return {
      xPct: ((b.left + b.width / 2 - f.left) / f.width) * 100,
      yPct: ((b.top + b.height / 2 - f.top) / f.height) * 100,
    };
  }, []);

  // The app's ONE diamond bus, exactly as the room fires it on a purchase:
  // burst at the bolt, glyph "none" (a buy, not a like).
  const fireBoltDiamonds = useCallback(() => {
    const heartRect = boltRef.current?.getBoundingClientRect() ?? null;
    if (!heartRect) return;
    const creatorEl = document.querySelector("[data-fx-creator]");
    rewards?.rewardFromHeart({
      heartRect,
      diamondRect: null,
      creatorRect: creatorEl?.getBoundingClientRect() ?? null,
      amount: 1,
      glyph: "none",
    });
  }, [rewards]);

  const rememberMark = useCallback(
    (m: {
      side: "buy" | "sell";
      solIn: number;
      signature?: string;
      simulated?: boolean;
    }) =>
      setTradeMarks((prev) =>
        [
          ...prev,
          { mint: l.mint, ticker: l.ticker, at: Date.now(), ...m },
        ].slice(-SEMI_MAX_TRADE_MARKS)
      ),
    [l.mint, l.ticker]
  );

  // The shipped trading-reward rule; null while the oracle is silent — no
  // figure prints, never a guessed one (FastBuyFill's contract).
  const buyDiamondsFor = (solIn: number): number | null =>
    solUsd == null
      ? null
      : Math.floor(solIn * solUsd * TRADE_DIAMONDS_PER_USD);

  /* ── THE STOCK ARM (2026-11-25) — Σ tap 1 on a registry stock ─────────
     The rail's DRY RUN, never a lock: it prices the order — Sigma's fee
     included, charged ON TOP of the amount — and either says the all-in
     figure before the tap that spends, or refuses by name. The key it arms
     is the one the line below would set, SNAPSHOTTED before the await, and
     it is stored only if the live key still matches when the price answers
     (an amount, side or switch moved while pricing ⇒ no arm). It then lapses
     after STOCK_ARM_MS. Amount and side are inside the key, so a stale arm
     can never fire, and can never fire a different amount. */
  const liveArmKeyRef = useRef(boltLiveArmKey);
  useEffect(() => {
    liveArmKeyRef.current = boltLiveArmKey;
  }, [boltLiveArmKey]);
  const stockArmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (stockArmTimer.current) clearTimeout(stockArmTimer.current);
    },
    []
  );
  const stockPricing = useRef(false);
  // The all-in total (amount + Sigma's on-top fee) the armed stock will
  // spend, in dollars — what the bolt's accessible name and title must say,
  // not the bare amount. Only read while the arm is live (see the bolt prop).
  const [stockArmTotalUsd, setStockArmTotalUsd] = useState<number | null>(null);
  // The exact all-in total (micro-USD) the arm confirmed — handed to buy(),
  // which never signs a real quote above it.
  const stockArmTotalMicro = useRef<bigint | null>(null);
  const armStockBolt = useCallback(async () => {
    if (!stock) return;
    const symbol = stock.symbol;
    // The rail has no stock sell, and never a real buy beside sample data.
    if (quickBuy.mode === "sell") {
      sayBolt(stockSellRefusal(symbol));
      return;
    }
    if (demo) {
      sayBolt(stockDemoRefusal(symbol));
      return;
    }
    const amountUsd = quickBuy.amountUsd;
    if (!(amountUsd > 0)) {
      sayBolt("Set a Quick Buy amount in the ⚡ panel first.");
      return;
    }
    if (boltInFlight.current.has(l.mint)) {
      sayBolt(stockInFlightRefusal(symbol));
      return;
    }
    if (stockPricing.current) return;
    const key = boltLiveArmKey;
    stockPricing.current = true;
    // Pricing is a dry run, not a buy: the bolt never wears its "Buying … in
    // progress" face for it (boltBusy means a real order in flight). The
    // pill says what is happening; the ref ignores taps meanwhile.
    sayBolt(`Checking ${money(amountUsd)} of ${symbol}…`);
    let priced: StockPreview;
    try {
      priced = await stockBuy.preview(stock, amountUsd, quickBuy.maxSlippagePct);
    } finally {
      stockPricing.current = false;
    }
    if (!priced.ok) {
      sayBolt(ticketRefusal(symbol, priced.detail));
      return;
    }
    if (key === null || liveArmKeyRef.current !== key) return;
    sayBolt(armSentence(symbol, amountUsd, priced));
    const armedTotalMicro = priced.notionalMicroUsd + priced.sigmaFeeMicroUsd;
    stockArmTotalMicro.current = armedTotalMicro;
    // Rounded UP to the cent, like microMoney: the bolt's spoken "the next
    // tap spends $X" must match the pill to the cent and never understate.
    setStockArmTotalUsd(Number((armedTotalMicro + 9_999n) / 10_000n) / 100);
    setBoltArmKey(key);
    if (stockArmTimer.current) clearTimeout(stockArmTimer.current);
    stockArmTimer.current = setTimeout(() => {
      setBoltArmKey((k) => (k === key ? null : k));
    }, STOCK_ARM_MS);
  }, [
    stock,
    quickBuy.mode,
    quickBuy.amountUsd,
    quickBuy.maxSlippagePct,
    demo,
    l.mint,
    boltLiveArmKey,
    sayBolt,
    stockBuy,
  ]);

  // Σ tap — ARM. Refuses when the master switch is off: an armed face
  // would be a promise tap 2 refuses to keep.
  const armBolt = useCallback(() => {
    if (!quickBuy.on) {
      sayBolt(
        "Quick Buy is off — turn it on in the ⚡ panel in the top bar to buy from here."
      );
      return;
    }
    // A registry stock arms on the rail's dry run (armStockBolt above).
    if (stock) {
      void armStockBolt();
      return;
    }
    setBoltArmKey(boltLiveArmKey);
  }, [quickBuy.on, boltLiveArmKey, sayBolt, stock, armStockBolt]);

  /* ── THE STOCK FIRE (2026-11-25) — tap 2 on an armed registry stock ──
     The REAL order: buy() quotes and LOCKS the dollars, the user signs, and
     it waits for the chain (45 s), then keeps watching in the background and
     reports a late outcome through onLate. Deliberately absent, each for a
     reason: no diamonds (they come only from indexed TokenTrade rows — no
     fireBoltDiamonds, never a "+N ◆"), no trade mark (rememberMark pins THIS
     chart's curve/AMM fills), and no FastBuyCelebration — its fill requires
     `solIn`, the SOL that went in, and a USD-balance buy has no such figure;
     any number there would be invented. The notice pill says it instead. */
  const fireStockBolt = async (usdAmount: number) => {
    if (!stock) return;
    const symbol = stock.symbol;
    if (quickBuy.mode === "sell") {
      sayBolt(stockSellRefusal(symbol));
      return;
    }
    if (demo) {
      sayBolt(stockDemoRefusal(symbol));
      return;
    }
    if (boltInFlight.current.has(l.mint)) {
      sayBolt(stockInFlightRefusal(symbol));
      return;
    }
    boltInFlight.current.add(l.mint);
    setBoltBusy(true);
    const spokenAmt = money(usdAmount);
    sayBolt(`Buying ${spokenAmt} of $${symbol}…`);
    try {
      const r = await stockBuy.buy(stock, usdAmount, quickBuy.maxSlippagePct, {
        onLate: (late) =>
          flashItemToast(
            late.ok ? stockLateFillSentence(symbol, usdAmount) : late.detail
          ),
        expectTotalMicroUsd: stockArmTotalMicro.current ?? undefined,
      });
      if (!r.ok) {
        // "Nothing was charged" only where it is true: before the lock. The
        // engine's own one-order-per-stock refusal already says so in full.
        sayBolt(r.prelock ? ticketRefusal(symbol, r.detail) : r.detail);
      } else if (r.state === "filled") {
        sayBolt(
          r.txId
            ? `Buy confirmed — ${spokenAmt} of $${symbol} (${r.txId.slice(0, 8)}…).`
            : `Buy confirmed — ${spokenAmt} of $${symbol}.`
        );
      } else {
        sayBolt(stockPendingSentence(symbol, usdAmount));
      }
    } catch (err) {
      // buy() answers every path itself; reaching here means its answer was
      // lost, so this cannot say whether the order went out.
      console.error("[Dock semi] Bolt stock buy failed:", err);
      sayBolt(stockUnconfirmedSentence(symbol));
    } finally {
      boltInFlight.current.delete(l.mint);
      setBoltBusy(false);
    }
  };

  const handleBolt = () => {
    const isConfirmTap =
      boltArmKey !== null &&
      boltLiveArmKey !== null &&
      boltArmKey === boltLiveArmKey;
    if (!isConfirmTap) {
      armBolt();
      return;
    }
    // ── TAP 2 — disarm first (failures then need no revert), then the
    // room's guard ladder, then the on-chain submit. ──
    setBoltArmKey(null);
    if (!quickBuy.on) {
      sayBolt(
        "Quick Buy is off — turn it on in the ⚡ panel in the top bar to buy from here."
      );
      return;
    }
    const usdAmount = quickBuy.amountUsd;
    if (!(usdAmount > 0)) {
      sayBolt("Set a Quick Buy amount in the ⚡ panel first.");
      return;
    }
    // A registry stock is bought on the intent rail in DOLLARS — no SOL/USD
    // rate sizes it — and never reaches the ladder below, which stands as it
    // was for every other subject (fixture, chain guard, parse, venue).
    if (stock) {
      void fireStockBolt(usdAmount);
      return;
    }
    // USD-first (founder 2026-08-23): the amount is DOLLARS; sizing any
    // fill — sample or real — needs the live rate. No rate ⇒ no trade.
    if (solUsd == null) {
      sayBolt("Live price unavailable — try again in a moment. Nothing was charged.");
      return;
    }
    const solAmount = usdAmount / solUsd;
    const venue = boltIsAmm ? dex : sigma;
    // Demo-token double check ABOVE venue.configured (doctrine 2026-08-13)
    // so fixture tokens get the honest SAMPLE message in every environment.
    // ⚠️ FIXTURE FIRST, THEN CHAIN, THEN THE PARSE. A real Robinhood mint also
    // fails the PublicKey parse, so it fell into the sample-fill branch below
    // and told the user "$TICKER is a demo token — SAMPLE fill only" about a
    // live market. Nothing was charged either way, but calling a real asset
    // fake is its own defect — and the parse was never a chain check.
    const isMockEntry = getTerminalEntryByMint(l.mint) !== null;
    const chainBlock = isMockEntry ? null : solanaTradeBlock(l.mint, l.ticker);
    if (chainBlock) {
      sayBolt(chainBlock.message);
      return;
    }
    let mintPk: PublicKey | null = null;
    try {
      mintPk = new PublicKey(l.mint);
    } catch {
      mintPk = null;
    }
    if (!mintPk || isMockEntry) {
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: l.ticker,
        solIn: solAmount,
        simulated: true,
        origin: boltBurstOrigin(),
        // USD-first: the celebration plate speaks dollars everywhere now.
        amountText: `$${String(Number(usdAmount.toFixed(2)))}`,
      });
      rememberMark({ side: quickBuy.mode, solIn: solAmount, simulated: true });
      fireBoltDiamonds();
      sayBolt(
        `$${l.ticker} is a demo token — SAMPLE fill only. No transaction was created and nothing was charged.`
      );
      return;
    }
    if (!venue.configured) {
      sayBolt(
        boltIsAmm
          ? "The DEX program isn't configured in this environment."
          : "The launchpad program isn't configured in this environment."
      );
      return;
    }
    if (boltInFlight.current.has(l.mint)) {
      sayBolt(`$${l.ticker} — a trade is already in progress.`);
      return;
    }
    boltInFlight.current.add(l.mint);
    setBoltBusy(true);
    (async () => {
      const mint = mintPk!;
      if (!venue.ready) {
        await venue.connect();
        // RE-READ readiness — connect() resolves even when dismissed, and
        // the rule is NEVER auto-buy after a connect.
        sayBolt(
          venue.ready
            ? `Wallet connected — tap the bolt again to trade $${l.ticker}.`
            : `Connect a wallet to trade $${l.ticker}. Nothing was charged.`
        );
        return;
      }
      const selling = quickBuy.mode === "sell";
      const spokenAmt = `$${String(Number(usdAmount.toFixed(2)))}`;
      sayBolt(
        selling
          ? `Selling ~${spokenAmt} of $${l.ticker}…`
          : presale
            ? `Contributing ${spokenAmt} to the $${l.ticker} pre-sale…`
            : `Buying ${spokenAmt} of $${l.ticker}…`
      );
      // Params from the user's ⚡ panel — never the Terminal presets: a
      // one-tap button must never spend a figure the user did not choose.
      const slippagePct = quickBuy.maxSlippagePct;
      const execution = {
        priorityFeeSol: quickBuy.priorityFeeSol,
        mevProtection: quickBuy.mevProtection,
      };
      if (selling) {
        if (l.phase === "presale") {
          sayBolt(
            `$${l.ticker} is a presale — contributions can't be sold before graduation.`
          );
          return;
        }
        const held = await readTokenBalanceRaw(
          getSolanaConnection(),
          mint,
          readWindowSigner()?.address ?? null
        );
        if (held <= 0n) {
          sayBolt(`You hold 0 of $${l.ticker}.`);
          return;
        }
        const target = BigInt(Math.round(solAmount * LAMPORTS_PER_SOL));
        let tokensIn = await quoteSellTokensForTargetSol(
          { fetchMarket: sigma.fetchMarket, fetchPoolState: dex.fetchPoolState },
          mint,
          target,
          boltIsAmm
        );
        if (tokensIn <= 0n) {
          sayBolt(
            `Can't size that sell of $${l.ticker} right now.`
          );
          return;
        }
        if (tokensIn > held) tokensIn = held;
        const sellRes = boltIsAmm
          ? await dex.swap(mint, tokensIn, false, { slippagePct, execution })
          : await (async () => {
              const quote = await sigma.quoteSell(mint, tokensIn);
              const minSolOut = applySlippage(quote, slippagePct);
              // Fail-closed: a min-out of 0 is an UNPROTECTED sell.
              if (minSolOut <= 0n) {
                throw new TxError({
                  message:
                    "amount too small — the quote rounds below the protectable minimum at this slippage.",
                  code: "AMOUNT_TOO_SMALL",
                });
              }
              return sigma.sell(mint, tokensIn, { minSolOut, execution });
            })();
        rememberMark({
          side: "sell",
          solIn: solAmount,
          ...(sellRes?.signature ? { signature: sellRes.signature } : {}),
        });
        sayBolt(`Sold $${l.ticker}.`);
        return;
      }
      const res = boltIsAmm
        ? await dex.swap(
            mint,
            BigInt(Math.round(solAmount * LAMPORTS_PER_SOL)),
            true,
            { slippagePct, execution }
          )
        : l.phase === "presale"
          ? // Presale CONTRIBUTION — the launchpad's own path, deliberately
            // WITHOUT minTokensOut (escrowed until graduation; quoting a
            // presale throws).
            await sigma.buy(mint, solAmount, { execution })
          : await (async () => {
              const quote = await sigma.quoteBuy(mint, solAmount);
              const minTokensOut = applySlippage(quote, slippagePct);
              if (minTokensOut <= 0n) {
                throw new TxError({
                  message:
                    "amount too small — the quote rounds below the protectable minimum at this slippage.",
                  code: "AMOUNT_TOO_SMALL",
                });
              }
              return sigma.buy(mint, solAmount, { minTokensOut, execution });
            })();
      // Past this line the transaction is CONFIRMED — the only point at
      // which this modal may celebrate.
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: l.ticker,
        solIn: solAmount,
        signature: res.signature,
        diamonds: buyDiamondsFor(solAmount),
        origin: boltBurstOrigin(),
        // USD-first: the celebration plate speaks dollars everywhere now.
        amountText: `$${String(Number(usdAmount.toFixed(2)))}`,
      });
      rememberMark({ side: "buy", solIn: solAmount, signature: res.signature });
      fireBoltDiamonds();
      sayBolt(
        presale
          ? `Contribution confirmed — ${spokenAmt} to the $${l.ticker} pre-sale (${res.signature.slice(0, 8)}…).`
          : `Buy confirmed — ${spokenAmt} of $${l.ticker} (${res.signature.slice(0, 8)}…).`
      );
    })()
      .catch((err) => {
        console.error("[Dock semi] Bolt fast trade failed:", err);
        sayBolt(
          err instanceof NoWalletError
            ? "Trade failed — wallet not ready. Reconnect and try again."
            : err instanceof TxError
              ? `Trade failed — ${err.code}: ${err.message}`
              : err instanceof Error && err.message
                ? `Trade failed — ${err.message}`
                : "Trade failed — the trade did not go through."
        );
      })
      .finally(() => {
        boltInFlight.current.delete(l.mint);
        setBoltBusy(false);
      });
  };

  /* ── THE BANNER, and on an AGGREGATED pair the AD SLOT ──────────────
     (founder 2026-10-09: "ad banner labeling" on aggregated tokens.)

     For a SIGMA LAUNCH nothing changes: the token's own banner leads, a
     creator banner is the only honest stand-in, and neither falls through
     to the profile page's gradient. That path is byte-identical to what
     shipped.

     For an AGGREGATED pair the banner becomes advertisement space — the
     same decision the founder already took for prediction markets
     (2026-08-22), and the same mechanism: DockMarketSemiRedesign's ads
     prop + rotation + bannerUrl/bannerIsVideo/bannerPoster + the AD chip,
     copied rather than reinvented so the two slots can never drift. It is
     the right slot to take: an external pair has no creator banner to
     lose (dexScreenerData hands real market rows `bannerUrl: null`) and
     no Sigma creator whose art it would be displacing.

     ⚠️ THERE IS NO AD PRODUCT BEHIND THIS. TV2_DEMO_ADS is a FIXTURE, and
     its own comment says why: "Founder ad media has NO backing store yet
     (no column, no upload pipeline)". So the slot is gated the way every
     other ad mount in this repo is gated — TradeViewV2 passes the fixture
     only for its demo mint, the prediction page only for demo markets —
     and here that means the viewer's demo switch only. With it off and no
     `ads` prop the slot resolves to [], no ad renders, no AD chip renders,
     and the aggregated pair gets the plain plate.

     FOR THIS TO BE REAL: an ad creative needs somewhere to live (a table
     or object store + an upload path), a sponsor/campaign record to
     attribute the impression to, and a server-side decision about WHICH
     creative this viewer sees. Until all three exist, do not widen this
     gate — a fixture shown on real traffic is a fabricated ad. */
  // Memoized because the fallback branch builds a NEW empty array every
  // render, and this list is a dependency of the index-reset effect below.
  const resolvedAds = useMemo<AdMedia[]>(
    () => ads ?? (demo ? TV2_DEMO_ADS : []),
    [ads, demo]
  );
  const isAggregated = aggregated ?? isAggregatedSubject(l.mint);
  const adsOn = isAggregated && resolvedAds.length > 0;
  // The rotation — AdCarousel's own cadence (images dwell 5.5s, videos
  // advance at 22s as the fallback to "ended"), identical to the
  // prediction semi's. Index resets when the creative list changes.
  const [adIdx, setAdIdx] = useState(0);
  useEffect(() => setAdIdx(0), [resolvedAds]);
  const ad = adsOn
    ? resolvedAds[adIdx % Math.max(1, resolvedAds.length)] ?? null
    : null;
  useEffect(() => {
    if (!ad || resolvedAds.length <= 1) return;
    const ms = ad.type === "image" ? 5500 : 22000;
    const t = window.setTimeout(
      () => setAdIdx((i) => (i + 1) % resolvedAds.length),
      ms
    );
    return () => window.clearTimeout(t);
  }, [ad, resolvedAds.length]);
  const bannerUrl = ad ? ad.src : (l.bannerUrl ?? c.bannerUrl);
  const bannerIsVideo = ad
    ? ad.type === "video"
    : l.bannerUrl != null && l.bannerMediaType === "video";
  const bannerPoster =
    ad && ad.type === "video" ? ad.poster ?? null : null;

  /* ── Creator badges (founder round 13): affiliate gold checks, Δ seats,
     the matrix seal — the app-wide BadgeRow set, fetched ONCE and shared:
     rendered on the meta line and handed to the Follow ⇄ Subscribe button
     for its matrix gate. 404 USER_NOT_FOUND under DEMO_MODE = the demo
     cohort: badges seed per handle (even charCode sum → matrix, %3 → a Δ
     seat, %5 → a gold-check org) so the marks are reviewable on fixtures;
     a real user's answer is always exactly what /badges returns. ── */
  const creatorBadges = useCreatorBadgesProbe(c.handle);

  // ONE follow truth (round 18) — banner button, drawer-header button and
  // the chat gate all share it.
  const [following, setFollowing] = useState(false);
  // Round 33: the banner reminder bell (left of Follow) + the σ drawer's
  // bell share this one truth; follow-gated, PATCH notifyOn on the real row.
  const { remind, toggleRemind } = useCreatorReminder({
    handle: c.handle ?? null,
    following,
    fixture: creatorBadges?.fixture ?? false,
  });
  // Round 33: the header ⇄ — the SHIPPED launch-repost path (useTokenQuote:
  // POST /api/posts { quotedLaunchMint } / the real CreatePostModal pre-set
  // to this launch / the Clip Studio reaction), with the engagement bar's
  // honesty rule: the persistent "reposted" state flips ONLY when the post
  // was actually created (repost() returns that outcome).
  const {
    openQuote: openRepostQuote,
    repost: repostLaunch,
    openReact: openRepostReact,
    composer: repostComposer,
  } = useTokenQuote();
  const [reposting, setReposting] = useState(false);
  const [reposted, setReposted] = useState(false);
  const repostAlive = useRef(true);
  useEffect(() => {
    repostAlive.current = true;
    return () => {
      repostAlive.current = false;
    };
  }, []);
  const onRepostLaunch = useCallback(async () => {
    if (reposting) return;
    setReposting(true);
    const ok = await repostLaunch(l);
    if (!repostAlive.current) return;
    setReposting(false);
    if (ok) setReposted(true);
  }, [l, repostLaunch, reposting]);
  // Round 38: the band's 📣 — the engagement bar's call flow verbatim: the
  // GLOBAL 6h cooldown gates the trigger, the quote-first composer records
  // the call only on submit (postCallout, TOKEN subject).
  const callCooldown = useCalloutCooldownRemaining();
  const [callOpen, setCallOpen] = useState(false);
  const [callBusy, setCallBusy] = useState(false);
  const submitBandCall = useCallback(
    async (quote: string) => {
      setCallBusy(true);
      try {
        const result = await postCallout({
          subjectKind: "TOKEN",
          subjectId: l.mint,
          subjectName: l.name,
          quote,
        });
        if (!result.ok) {
          showToast(
            <span>
              On cooldown — you can call again in{" "}
              <b>{formatCalloutCooldown(result.remainingMs)}</b>.
            </span>
          );
        }
        setCallOpen(false);
      } catch (e) {
        // The old composer kept the thesis on a failed submit — same rule
        // here: toast the reason, leave the drawer (and draft) open.
        showToast(
          <span>{e instanceof Error ? e.message : "Couldn't record that call — try again."}</span>
        );
      } finally {
        setCallBusy(false);
      }
    },
    [l.mint, l.name, showToast]
  );
  // Round 37: the banner's top-left share/send button (where the LIVE pill
  // used to sit). Real share path: the platform share sheet when the
  // browser has one (navigator.share — the same route TerminalBottomBar's
  // PnL share takes), else the link goes to the clipboard with the house
  // toast. URL = the cue cards' tokenHref, never a second recipe.
  const shareToken = useCallback(async () => {
    const url = `${window.location.origin}${tokenHref(l.mint)}`;
    const title = `$${l.ticker} — ${l.name}`;
    const text = `$${l.ticker} on Sigma`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title, text, url });
        return;
      }
    } catch (e) {
      // The user dismissed the sheet — not an error, not a fallback.
      if ((e as { name?: string } | null)?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied");
    } catch {
      showToast("Couldn't copy the link.");
    }
  }, [l.mint, l.ticker, l.name, showToast]);

  /* ── Chat drawer (founder round 18) ────────────────────────────────
     The footer's Chat button slides a drawer UP FROM THE BOTTOM over the
     chart (the live room ChatDrawer's 320ms mechanic, verbatim) holding the token's REAL community chat: ChatRoom on
     roomKey c-<mint> — the exact history, pinned messages and hearts
     /c/[mint] shows, because everything in lib/chat/store keys on that
     roomKey. Gate model: the community's token gate (server truth =
     checkCommunityAccessForUser via the join POST; the client read is
     presentational and fail-closed) PLUS the founder's follow
     requirement — both must pass before a gated chat unlocks. */
  // A chat-off token's seat may open on mount when the host asks (the
  // Pre-launch tab's board — see SemiChatOffPanel.openInitially).
  const seatOpensOnMount =
    !presale && l.chatEnabled === false && chatOffPanel?.openInitially === true;
  const [chatOpen, setChatOpen] = useState(seatOpensOnMount);
  const [chatEverOpen, setChatEverOpen] = useState(seatOpensOnMount);
  /* ── Swap drawer (founder round 19) — the far-right $ button. Same
     shell, same height, same slide as the chat drawer; the two are
     mutually exclusive (opening one closes the other, the room's own
     drawer discipline). */
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapEverOpen, setSwapEverOpen] = useState(false);
  const toggleChat = useCallback(() => {
    setSwapOpen(false);
    setTradeSettingsOpen(false);
    setAuditOpen(false);
    setHoldersOpen(false);
    setCallOpen(false);
    setChatOpen((v) => !v);
    setChatEverOpen(true);
  }, []);
  // Settings sub-drawer (founder round 22): the ticket's gear slides the
  // Transaction Priority / Slippage form in as a SECOND drawer over the
  // trade drawer, same shell + motion; ← Back returns to the ticket.
  const [tradeSettingsOpen, setTradeSettingsOpen] = useState(false);
  const toggleSwap = useCallback(() => {
    setChatOpen(false);
    setAuditOpen(false);
    setHoldersOpen(false);
    setCallOpen(false);
    setSwapOpen((v) => !v);
    setTradeSettingsOpen(false);
    setSwapEverOpen(true);
  }, []);
  /* ── Creator audit drawer (founder round 24) — the σ footer slot. Same
     shell + motion as the other drawers; mutually exclusive with them. */
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEverOpen, setAuditEverOpen] = useState(false);
  const toggleAudit = useCallback(() => {
    setChatOpen(false);
    setSwapOpen(false);
    setTradeSettingsOpen(false);
    setHoldersOpen(false);
    setCallOpen(false);
    setAuditOpen((v) => !v);
    setAuditEverOpen(true);
  }, []);
  /* ── Holders drawer (founder round 32) — the footer's second slot (the
     room's Mic seat; this modal has no stage) wears a Users face and
     opens the token's holders LEADERBOARD: the Frats room's linked-token
     RoomLeaderboardPanel (crowned 1–3, numbered ranks, green/rose mono
     glow) on the SAME holders read the Audit tiles use. Same shell, same
     slide, mutually exclusive with the other drawers. */
  const [holdersOpen, setHoldersOpen] = useState(false);
  const [holdersEverOpen, setHoldersEverOpen] = useState(false);
  const toggleHolders = useCallback(() => {
    setChatOpen(false);
    setSwapOpen(false);
    setTradeSettingsOpen(false);
    setAuditOpen(false);
    setCallOpen(false);
    setHoldersOpen((v) => !v);
    setHoldersEverOpen(true);
  }, []);
  // Quick-populate row (founder round 20): 50/100/250/500 — ADDITIVE
  // stacking via TradePanel's populate seam (500, 500 again → \$1000…).
  // It is the drawer's ONLY preset row: TradePanel's own (beta item 23,
  // same four figures, same face) is suppressed here with hidePresets —
  // both rendered at once was e2e sweep 2026-11-17 finding 50.
  const tradeFillKey = useRef(0);
  const [tradeFill, setTradeFill] = useState<{
    add: number;
    key: number;
  } | null>(null);
  const fillTrade = useCallback((add: number) => {
    tradeFillKey.current += 1;
    setTradeFill({ add, key: tradeFillKey.current });
  }, []);
  // ⚠️ TWO ROOMS, TWO KEYS, AND THEY WERE BRIEFLY ONE BINDING.
  //
  // `chatRoomKey` is the LIVE token's community chat — the gated one. It feeds
  // the <ChatRoom> mount in the non-pre-sale branch below, whose entire
  // server-side gate is the fact that the key starts with `c-`: the rooms API
  // routes that prefix through checkCommunityAccessForUser, while `p-` is
  // unconditionally open. A previous fix pointed this single binding at `p-`
  // to unbreak PRE-SALE comments and, because both mounts read it, silently
  // removed token gating from every live token's chat as well. The client-side
  // wall is not a substitute: `realGateBlocked` starts false and only flips
  // after a join POST returns 403, so the room mounts and polls unguarded.
  //
  // Keep them separate. If you change one, you are not changing the other.
  const chatRoomKey = `c-${l.mint}`;
  // PRE-SALE chat follows the PREDICTION branching (founder 2026-08-23):
  // creator founds a Frat → the frat wall/live chat; no frat → the plain
  // comments room.
  //
  // COMMENTS KEY IS p-<mint>, NOT c-<mint>. It used to be the community room,
  // so "the modal, /c/[mint] and any timeline sheet read one room" — but that
  // room is token-gated and a pre-sale buyer's purchase is escrowed until
  // graduation, so they hold nothing and the rooms API returned 403
  // GATE_NOT_MET to everyone except the launch creator. ChatRoom cannot
  // distinguish 403 from "no backend" and silently switches to device-local
  // storage, so every participant was typing into their own localStorage and
  // no two people ever saw the same thread.
  const presaleCommentsRoomKey = `p-${l.mint}`;
  const presaleFrat = useCreatorFrat(presale ? c.handle : null);
  const presaleChatSubject = useMemo<CreatorChatSubject>(
    () => ({
      creatorHandle: c.handle ?? null,
      creatorAvatarUrl: c.avatarUrl ?? null,
      commentsRoomKey: presaleCommentsRoomKey,
      commentsRoomName: "Comments",
      sheetTitle: l.name,
    }),
    [c.handle, c.avatarUrl, presaleCommentsRoomKey, l.name]
  );
  // Cast parity with /c/[mint] (CommunityPage's exact recipe): creator
  // voice first — persona avatar, NOT the token art Tv2 carries — then
  // five personas.
  const chatCast = useMemo<ChatAuthorVM[]>(() => {
    // The persona face stands in for the creator's only with the demo switch
    // on (the rest of the cast only voices ChatRoom's demo-gated history).
    const persona = c.handle && demo ? getPersonaByHandle(c.handle) : null;
    return [
      {
        handle: c.handle || "creator",
        displayName: c.handle ? `@${c.handle}` : "Creator",
        avatarUrl: persona?.avatarUrl ?? c.avatarUrl,
      },
      ...PERSONAS.filter((p) => p.username !== c.handle)
        .slice(0, 5)
        .map((p) => ({
          handle: p.username,
          displayName: p.displayName,
          avatarUrl: p.avatarUrl,
        })),
    ];
  }, [c.handle, c.avatarUrl, demo]);

  // Membership (composer join gate) — CommunityPage's recipe verbatim:
  // real POST first; demo-cohort mints have no Community row (the POST
  // 404s), so a demo build joins locally under the same localStorage key
  // /c/[mint] uses — only for a viewer whose demo switch is on, and only
  // for a `…sigma`-branded mint (FAKE_SIGMA_LAUNCHES, DEMO_MARKET_ROWS, the
  // presale rows), so a switch-off viewer's real-mint 404/5xx never fakes a
  // join. (A membership grant: the build flag, narrowed by the switch.)
  const chatIsFixture = !!fixtureLaunch;
  const [chatJoined, setChatJoined] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [realGateBlocked, setRealGateBlocked] = useState(false);
  useEffect(() => {
    try {
      setChatJoined(
        window.localStorage.getItem(`sigma:community-joined:${l.mint}`) != null
      );
    } catch {
      /* localStorage unavailable */
    }
  }, [l.mint]);
  const joinCommunity = useCallback(async () => {
    if (joinBusy) return false;
    setJoinBusy(true);
    try {
      const res = await fetch(
        `/api/communities/${encodeURIComponent(l.mint)}/join`,
        { method: "POST" }
      );
      if (res.ok) {
        setChatJoined(true);
        try {
          window.localStorage.setItem(`sigma:community-joined:${l.mint}`, "1");
        } catch {
          /* localStorage unavailable. The join itself is saved on the server;
             only this device's memory of it is lost. */
        }
        return true;
      }
      if (res.status === 403) {
        // GATE_NOT_MET — the server gate is the authority; surface the wall.
        setRealGateBlocked(true);
        return false;
      }
      if (DEMO_MODE && demo && (chatIsFixture || isFixtureMint(l.mint))) {
        setChatJoined(true);
        try {
          window.localStorage.setItem(`sigma:community-joined:${l.mint}`, "1");
        } catch {
          /* localStorage unavailable. A demo join is local only: it then
             lasts for this view and is not remembered. */
        }
        return true;
      }
      // A join the server did not take, for a reason other than the gate. The
      // button would otherwise do nothing at all, so the press says so.
      flashItemToast("Couldn't join. Try again.");
      return false;
    } catch {
      if (DEMO_MODE && demo && (chatIsFixture || isFixtureMint(l.mint))) {
        setChatJoined(true);
        return true;
      }
      // No answer at all: the same word as a join that was not taken.
      flashItemToast("Couldn't join. Try again.");
      return false;
    } finally {
      setJoinBusy(false);
    }
  }, [l.mint, joinBusy, chatIsFixture, demo]);

  /* Token gate. DEMO cohort: /c/[mint] force-allows demo mints (no
     Community row exists), so the reviewable gate is SEEDED per mint —
     odd charCode sum → an any-holder gate, and a session SAMPLE buy
     through the bolt satisfies the hold (demo holdings ARE the demo
     fills). Real rows: gated-ness surfaces from the join POST's 403
     (no GET endpoint exposes minHoldRaw yet) and the hold check is the
     presentational fail-closed ATA read the bolt already uses. */
  const chatGateSeed = useMemo(
    () => [...l.mint].reduce((a, ch) => a + ch.charCodeAt(0), 0),
    [l.mint]
  );
  const chatGated = chatIsFixture
    ? chatGateSeed % 2 === 1
    : realGateBlocked;
  const [chatHeldRaw, setChatHeldRaw] = useState<bigint | null>(null);
  useEffect(() => {
    // Pre-sale chat is the frat/comments branching — no hold gate, so
    // never spend the RPC read on it.
    if (!chatEverOpen || chatIsFixture || presale) return;
    let cancelled = false;
    (async () => {
      try {
        const pk = new PublicKey(l.mint);
        const bal = await readTokenBalanceRaw(
          getSolanaConnection(),
          pk,
          readWindowSigner()?.address ?? null
        );
        if (!cancelled) setChatHeldRaw(bal);
      } catch {
        if (!cancelled) setChatHeldRaw(0n);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chatEverOpen, chatIsFixture, presale, l.mint]);
  const chatHoldsOk = chatIsFixture
    ? tradeMarks.some((m) => m.side === "buy")
    : (chatHeldRaw ?? 0n) > 0n;
  const chatWall = !presale && chatGated && !(chatHoldsOk && following);
  /* ── NO COMMUNITY CHAT (founder 2026-10-17, audit §9) ──
     The creator launched without one (LaunchCardData.chatEnabled === false):
     there is no c-<mint> room, the rooms API answers 409 CHAT_DISABLED, and
     the Chat seat must not open a drawer onto a chat that does not exist. The
     seat holds what the host gives it instead — /communities gives a
     pre-launch its airdrop board (§3.5a: "a pre-launch card whose chat is off
     opens the dock's trading view with the board") — and without one it
     stands disabled. A PRE-SALE keeps its seat either way: its thread is the
     open comments room p-<mint> (or the creator's frat), which the chat
     toggle does not close (§5 q9). */
  const chatOff = !presale && l.chatEnabled === false;
  const chatSeatPanel = chatOff ? (chatOffPanel ?? null) : null;

  return (
    <Tv2TokenProvider value={token}>
      <div
        ref={frameRef}
        className={cn("relative flex min-h-0 flex-col gap-1.5 py-1.5", DOCK_FRAME_H)}
        style={frameH != null ? { height: frameH } : undefined}
        data-testid="dock-semi-token"
      >
        {/* ── 1. Banner + avatar header — the shared SemiBannerHeader
               (semiShared.tsx): banner + share top-left + ⤢/✕ top-right,
               avatar half-over with the live ring, LIVE pill above the
               title, title/meta, bell + Follow⇄Subscribe right.
               The wrapper is the AD chip's positioning context (the
               prediction semi's own recipe) and carries shrink-0 so the
               locked header stays exactly as unshrinkable as it was when
               it was the flex child itself. */}
        <div className="relative shrink-0">
        <SemiBannerHeader
          bannerUrl={bannerUrl}
          bannerIsVideo={bannerIsVideo}
          // Null unless the banner is an ad VIDEO — the launch/creator
          // banner path passes nothing, so <video> renders as before.
          bannerPoster={bannerPoster}
          onShare={() => void shareToken()}
          shareLabel={`Share $${l.ticker}`}
          // MODAL RULES (founder 2026-08-23): a PRE-SALE is semi-expanded
          // ONLY — no ⤢ until it's a live token. Live/graduated keep it.
          onExpand={presale ? undefined : onExpand}
          onClose={onClose}
          isLive={creatorIsLive}
          liveLabel={`@${c.handle} is live — open their space`}
          onLive={joinCreatorSpace}
          avatar={
            l.imageUrl ? (
              <Avatar
                src={l.imageUrl}
                alt={l.name}
                size={96}
                className="!rounded-2xl"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-24 w-24 items-center justify-center rounded-2xl bg-ink-900 text-[40px]"
              >
                {l.emoji}
              </span>
            )
          }
          title={
            <>
              <span className="truncate">{l.name}</span>
              {/* Creation metric — directly right of the title (round 14). */}
              <span
                className="shrink-0 text-[12px] font-extrabold text-ink-400"
                title={launchedTitle(l.launchedAt)}
              >
                {tv2Ago(l.launchedAt).replace(" ago", "")}
              </span>
              {/* Founder 2026-08-23: the pre-sale flame badge is GONE — the
                  title area matches the token variant exactly. The curve
                  chip self-nulls for a presale phase, so this one line IS
                  the clean shared header. Raise facts live in the wheel,
                  the raise chart and the bonding band, where they belong. */}
              <DockTokenCurveChip token={token} />
            </>
          }
          meta={
            <>
              {/* Bolder, brighter take on the DockProvenance line. Same facts,
                  same honesty chain: handle is c.handle or the SHORT wallet,
                  never l.creator (see DockTokenSemiView's burn note). */}
              <span className="shrink-0 text-ink-200">${l.ticker}</span>
              <span className="shrink-0 text-ink-600">·</span>
              {c.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={c.avatarUrl}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  className="h-[15px] w-[15px] shrink-0 rounded-[3px] bg-ink-900 object-cover"
                />
              ) : null}
              <span className="truncate text-amber-300" title={c.wallet}>
                @{c.handle ?? tv2ShortAddr(c.wallet ?? l.creator)}
              </span>
              {creatorBadges != null && creatorBadges.badges.length > 0 && (
                <BadgeRow badges={creatorBadges.badges} size={14} />
              )}
            </>
          }
          right={
            <>
              {/* Round 33: reminder bell LEFT of Follow — the σ drawer's bell,
                  same state, same follow gate. */}
              {c.handle && (
                <SemiReminderBell
                  remind={remind}
                  onToggle={() => void toggleRemind()}
                />
              )}
              <DockFollowSubscribeButton
                creator={c}
                probe={creatorBadges}
                following={following}
                onFollowingChange={setFollowing}
                showToast={showToast}
              />
            </>
          }
        />
        {/* AD chip — the prediction semi's chip, verbatim: AdCarousel's
            label in the share button's exact 28px rounded-square chrome,
            on its eye-line immediately right of it in the banner's TOP-LEFT
            corner, sponsor + title in the tooltip. Renders ONLY when an ad
            is actually painted, so a Sigma launch's own banner is never
            labelled as advertising. */}
        {ad && (
          <span
            className={cn(
              SEMI_CTRL,
              "pointer-events-auto absolute z-20 text-[9px] font-extrabold tracking-[0.12em]"
            )}
            // left = px-2 (8) + share 28 + gap 8; top = the share's exact y
            // (the banner box's 1px border sits between the two origins).
            style={{ left: 8 + 28 + 8, top: 9 }}
            title={`Sponsored · ${ad.sponsor} — ${ad.title}`}
            data-testid="dock-semi-token-ad"
          >
            AD
          </span>
        )}
        </div>

        {/* ── 2. Trades | Callouts | Audit — the shared SemiTabStrip over the
               fixed 151px bubble (round 11: the bubble NEVER changes
               height; density comes from the lists' compact variants). ── */}
        <SemiTabStrip
          tabs={
            presale
              ? // Founder 2026-08-24: Audit leads (and is the default tab).
                ([
                  ["audit", "Audit"],
                  ["backers", "Backers"],
                  ["callouts", "Callouts"],
                ] as const)
              : ([
                  ["trades", "Trades"],
                  ["callouts", "Callouts"],
                  ["audit", "Audit"],
                ] as const)
          }
          active={tab}
          onChange={setTab}
          right={
            <>
              {/* 🔔 + ★ (founder 2026-10-09) — the semi modal's alert and
                  watchlist controls, on EVERY token this modal opens:
                  launched, pre-sale and aggregated alike. Actions lead,
                  metrics follow, which is also HeaderActionRow's order in
                  the full trade view (Alerts · Watchlist first).

                  WHY THIS ROW AND NOT THE BANNER. The banner's left corner
                  is the share button and — on an aggregated pair — the AD
                  chip beside it; its right corner is ⤢ + ✕. The tab strip
                  is the modal's other control eyeline and had the room.
                  It also keeps the alert bell a clear 50px away from the
                  banner's CREATOR reminder bell, which is a different
                  control about a different subject. */}
              <SemiTokenAlertControl
                mint={l.mint}
                ticker={l.ticker}
                aggregated={isAggregated}
              />
              <SemiTokenWatchlistControl
                mint={l.mint}
                ticker={l.ticker}
                subject={presale ? "pre-sale" : "token"}
                favoriteKey={favoriteKey}
              />
              {/* ◆ + ♥ — same eyeline as the tabs (round 6). The ♥ is the
                  engagement bar's own EngagementButton on the same
                  useCardEngagement write path; its reward flight lands on
                  the borderless session-◆ beside it. */}
              <span
                ref={diamondRef}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums text-green-300"
                title="Diamonds you have earned this session — the same running total the PTS counter in the left rail is showing."
                data-testid="dock-semi-header-diamonds"
              >
                <DiamondGlyph size={12} glow />
                {sessionDiamonds > 0 ? sessionDiamonds : "0"}
              </span>
              <span ref={heartRef} className="relative inline-flex">
                <EngagementButton
                  icon={
                    <Heart
                      size={13}
                      className={hearted ? "fill-rose-400 text-rose-400" : ""}
                      strokeWidth={2}
                    />
                  }
                  count={hearts}
                  active={hearted}
                  activeClass="text-rose-300"
                  label={hearted ? "Unheart" : "Heart"}
                  onClick={() =>
                    onHeart(l.mint, {
                      heartRect:
                        heartRef.current?.getBoundingClientRect() ?? null,
                      diamondRect:
                        diamondRef.current?.getBoundingClientRect() ?? null,
                    })
                  }
                  compact
                />
              </span>
            </>
          }
        >
          {tab === "audit" ? (
            <DockAuditTab
              launch={l}
              presale={presale}
              raisedNative={presaleFacts.raisedNative}
              graduationNative={presaleFacts.graduationNative}
              feeChain={presaleFacts.feeChain}
            />
          ) : tab === "callouts" ? (
            <CalloutsList
              launch={l}
              compact
              repostInMenu
              // Pre-sale rows (founder 2026-08-23): no multiples/PnL before a
              // market exists — raised-since-the-call + the position's worth.
              rows={presale ? presaleCalloutRows : undefined}
              // Affiliate/Δ marks right of every @handle (founder
              // 2026-08-23) — the market tab's exact recipe.
              renderHandleSuffix={(u) => <HandleBadges handle={u} />}
            />
          ) : tab === "backers" ? (
            // Pre-sale: the escrowed contributors (the holders directory,
            // compact — the same three-eyeline density as Trades). The ⇄
            // folds into the ⋮ (founder 2026-08-23).
            <HoldersList
              launch={l}
              compact
              repostInMenu
              hideWallets
              // Affiliate/Δ marks right of every backer @handle (founder
              // 2026-08-23).
              renderHandleSuffix={(u) => <HandleBadges handle={u} />}
              // Founder 2026-08-24: every backer row shows the ACTUAL
              // dollars contributed — their share of the REAL raise at
              // the live rate; "—" while the oracle is down.
              contributionUsdTotal={
                solUsd != null ? presaleRaised * solUsd : null
              }
            />
          ) : (
            <RecentTradesBody
              launch={l}
              repostInMenu
              // Affiliate/Δ marks right of every trader @handle (founder
              // 2026-08-23).
              renderHandleSuffix={(u) => <HandleBadges handle={u} />}
            />
          )}
        </SemiTabStrip>

        {/* ── The button band (rounds 4 + 12) — the shared SemiBand: the
               bonding/ATH bar left, ⇄ repost + the bolt's DIRECTION pair
               right. Clicking a side only writes the shared ⚡ store; mode is
               part of the arm key, so a flip DISARMS an armed bolt. ────── */}
        <SemiBand
          left={
            <>
              {/* Bonding curve / ATH — the live room's mechanic, BAR ONLY
                  (round 17). Skins are BondingBar's verbatim: green curve
                  fill with the live %, gold full bar + real ATH value once
                  graduated (never a fabricated high). */}
          {presale ? (
            /* Founder 2026-08-24: the raise bar is GONE from the band —
               the prediction modal's 7-seg clock ticks here instead, in
               the pre-sale BLUE. Fixture windows are seeded (review
               realism); a real pre-sale has NO backend deadline yet, so
               the slot stays empty rather than counting to an invented
               close. Raise progress still lives in the Audit wheel + the
               raise chart. */
            <div
              className="ml-[25px] flex min-w-0 flex-1 items-center"
              data-testid="dock-semi-presale-clock-slot"
            >
              {presaleCloses && (
                <BandCountdown
                  closesAt={presaleCloses}
                  color="rgba(96,165,250,.95)"
                  glow="rgba(59,130,246,.45)"
                  ariaSubject="pre-sale"
                  closedClassName="text-[14px] font-black uppercase tracking-wider text-blue-300"
                  // The escrow's refund deadline (founder 2026-08-24): if
                  // the goal isn't met by this time, ALL contributions are
                  // returned to the contributors.
                  title={`Raise ends ${new Date(presaleCloses).toLocaleString()} — if the goal isn't met, all contributions are refunded`}
                  suffix={
                    <span
                      className="ml-1.5 self-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-blue-300"
                      data-testid="dock-semi-presale-raise-ends"
                    >
                      Raise ends
                    </span>
                  }
                  testid="dock-semi-presale-countdown"
                />
              )}
            </div>
          ) : (
          <div
            // 25px off the band's left edge (round 17's 20px + the founder's
            // +5, 2026-08-23).
            className="ml-[25px] flex min-w-0 max-w-[250px] flex-1 items-center gap-2.5"
            data-testid="dock-semi-bonding"
          >
            <div className="min-w-0 flex-1">
              <BondingCurveBar
                seed={l.mint}
                metrics={null}
                progress={
                  l.phase === "graduated"
                      ? 100
                      : bondingPctOf(l)
                }
                showPercent
                sparkler
                loop={false}
                portalBursts={false}
                percentClassName={
                  l.phase === "graduated"
                    ? "hidden"
                    : "w-12 shrink-0 text-right text-[14px] font-bold tabular-nums text-white"
                }
                barClassName="rounded-full h-[11px] border-transparent bg-[#242824]"
                fillStyle={
                  // Token branch only — the presale arm of the band mounts
                  // the clock (r48), never this bar.
                  l.phase === "graduated"
                    ? {
                        background:
                          "linear-gradient(90deg, #a16207 0%, #eab308 55%, #fde047 100%)",
                      }
                    : {
                        background:
                          "linear-gradient(90deg, #255a3b 0%, #46c179 60%, #86efac 100%)",
                      }
                }
              />
            </div>
            {l.phase === "graduated" && bondingAthMcUsd != null && (
              <span className="ml-[5px] flex shrink-0 items-baseline gap-1">
                <span className="text-[12px] font-extrabold uppercase tracking-wide text-ink-200">
                  ATH
                </span>
                <span className="text-[14px] font-bold tabular-nums text-white">
                  {fmtUsdCompact(bondingAthMcUsd)}
                </span>
              </span>
            )}
          </div>
          )}
            </>
          }
          right={
            <>
              {/* Round 38: 📣 Call — left of ⇄, the same 38px hollow square.
                  On the global cooldown it disables with the countdown. */}
              <button
                type="button"
                onClick={() => {
                  if (callCooldown > 0) return;
                  // Drawer exclusivity — the callout composer is a peer.
                  setChatOpen(false);
                  setSwapOpen(false);
                  setAuditOpen(false);
                  setHoldersOpen(false);
                  setTradeSettingsOpen(false);
                  setCallOpen(true);
                }}
                disabled={callCooldown > 0}
                aria-label={
                  callCooldown > 0
                    ? `On cooldown — call again in ${formatCalloutCooldown(callCooldown)}`
                    : `Call $${l.ticker}`
                }
                title={
                  callCooldown > 0
                    ? `On cooldown — call again in ${formatCalloutCooldown(callCooldown)}`
                    : "Call it"
                }
                data-testid="dock-semi-band-call"
                className={cn(
                  "inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border transition-colors",
                  callCooldown > 0
                    ? "cursor-not-allowed border-ink-800 bg-ink-900/40 text-ink-600"
                    : "border-ink-700 bg-ink-900/60 text-ink-300 hover:bg-white/10 hover:text-white"
                )}
              >
                <Megaphone size={19} />
              </button>
              {/* Round 33b: the ⇄ repost sits BETWEEN the bonding bar and the
                  quick Buy/Sell toggles — RepostEntryMenu (Repost / Quote
                  Post / React) on the modal's token; green only once a repost
                  really posted. It stays put when the toggles hide.
                  NOT ON AN AGGREGATED SUBJECT: POST /api/posts refuses any
                  quotedLaunchMint without a TokenLaunch row (LAUNCH_NOT_FOUND),
                  and an external DEX pair never has one — Repost and Quote
                  could only ever fail there, so the ⇄ is hidden, not dead. */}
            {!isAggregated && (
            <span data-testid="dock-semi-band-repost">
              <RepostEntryMenu
                label={`$${l.ticker}`}
                onRepost={() => void onRepostLaunch()}
                onQuote={() => openRepostQuote(l)}
                onReact={() => openRepostReact(l)}
                active={reposted}
                // Founder r33c: bigger glyph inside the SAME 38px border.
                iconSize={21}
                triggerTitle={
                  reposted ? `Reposted $${l.ticker} to your timeline` : "Repost"
                }
                triggerClassName={cn(
                  "inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border transition-colors",
                  reposted
                    ? "border-green-300 bg-green-400/20 text-green-300"
                    : "border-ink-700 bg-ink-900/60 text-ink-300 hover:bg-white/10 hover:text-white",
                  reposting && "opacity-60"
                )}
              />
            </span>
            )}
              {/* The quick Buy/Sell toggles hide while the trade drawer is up
                  (round 20: the ticket owns direction there). */}
          {!swapOpen && (
          <div className="flex shrink-0 items-center gap-1.5">
          {(presale ? (["buy"] as const) : (["buy", "sell"] as const)).map((m) => {
            // PRE-SALE (founder 2026-08-23): one direction means the old
            // mode-derived style was ALWAYS lit. Contribute now reads off
            // the bolt's ARM state instead — grey until tapped; tapping
            // arms the Σ bolt (the same tap-1 the Σ button performs), so
            // the lit button always means "the next ⚡ tap contributes".
            const active = presale ? boltArmed : quickBuy.mode === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (!presale) {
                    writeQuickBuy({ ...quickBuy, mode: m });
                    return;
                  }
                  if (boltArmed) setBoltArmKey(null);
                  else armBolt();
                }}
                aria-pressed={active}
                data-testid={`dock-semi-trade-mode-${m}`}
                title={
                  presale
                    ? boltArmed
                      ? "Armed — tap the ⚡ bolt to contribute"
                      : "Tap to arm the contribute bolt"
                    : m === "buy"
                      ? "Lightning bolt buys"
                      : "Lightning bolt sells"
                }
                className={cn(
                  "h-[38px] rounded-lg px-6 text-[12px] font-extrabold uppercase tracking-wide transition",
                  active
                    ? m === "buy"
                      ? "bg-green-500/[0.16] text-green-300"
                      : "bg-rose-500/[0.16] text-rose-300"
                    : "bg-ink-800/60 text-ink-400 hover:text-white"
                )}
              >
                {presale ? "Contribute" : m}
              </button>
            );
          })}
          </div>
          )}

            </>
          }
        />

        {/* ── 3. The chart — now the live room's OWN ChartSurface, mounted
               whole (founder round 9: "the exact chart tool/time expanding
               arrow that we use for the charts inside the live room …
               replace what we currently have with that mechanic"). The
               floating DockRangePills are GONE: the surface's collapsed
               top-left arrow expands the chart tools + timeframe control
               and is the sole time selector, exactly as in the room and
               the DEX drawer (which mounts this same component — the
               sanctioned reuse precedent). Candles still render the same
               DockTokenChartCard inside it; keyed by mint so switching
               tokens resets the window (the drawer's discipline). */}
        <SemiChartBox>
          {presale ? (
            // Founder 2026-08-23: the chart slot draws the RAISE OVER TIME
            // line (days × USD, up and to the right); the wheel lives in the
            // Audit tab only. Drawers slide over it exactly as over a chart.
            <DockPresaleRaiseChart
              launch={l}
              raisedNative={presaleRaised}
              nativeUsd={presaleNativeUsd}
            />
          ) : (
            <DockChartSurface
              key={l.mint}
              chart={chartToken}
              active
              hideSearch
              portalMenus
              candleLaunch={l}
              tradeMarks={tradeMarks.length ? tradeMarks : undefined}
            />
          )}
          {/* 📣 Call — THE shared callout drawer (founder 2026-08-23):
                 a bottom slide-up like every drawer, never a modal; the
                 same component the prediction modal mounts. */}
          <SemiCalloutDrawer
            open={callOpen}
            onClose={() => setCallOpen(false)}
            title={`Call $${l.ticker}`}
            subject={l.name}
            busy={callBusy}
            onSubmit={submitBandCall}
          />
          {/* ── Trade-settings sub-drawer (founder round 22) — the gear's
                 Transaction Priority / Slippage form as a SECOND drawer over
                 the trade drawer: same shell, same 320ms slide. ← Back
                 returns to the ticket (the trade drawer stays beneath). */}
          <SemiDrawer open={tradeSettingsOpen} testid="dock-semi-trade-settings" z={35}>
              <div className="flex shrink-0 items-center gap-2 border-b border-ink-800/60 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setTradeSettingsOpen(false)}
                  aria-label="Back to trade"
                  title="Back to trade"
                  data-testid="dock-semi-trade-settings-back"
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900/60 pl-1.5 pr-2.5 text-[11px] font-extrabold text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <ChevronLeft size={14} />
                  Back
                </button>
                <div className="min-w-0 flex-1 truncate text-right text-[10.5px] font-bold text-ink-400">
                  Trade settings
                </div>
              </div>
              {/* ONE cohesive view at FULL scale (founder round 23 — the
                  scaled composite was unreadable): a compact layout
                  authored for this box. No scrolling, no scaling. */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {tradeSettingsOpen && (
                  <DockFitScale>
                    <DockTradeSettings
                      onDone={() => setTradeSettingsOpen(false)}
                    />
                  </DockFitScale>
                )}
              </div>
          </SemiDrawer>
          {/* ── Holders drawer (founder round 32) — the footer's second
                 seat: same shell, same slide; body = the Frats linked-token
                 leaderboard on the token's holders read. */}
          <SemiDrawer open={holdersOpen} testid="dock-semi-holders-drawer">
              {holdersEverOpen && (
                <DockHoldersBoard
                  key={l.mint}
                  launch={l}
                  creator={token.creator}
                  onClose={() => setHoldersOpen(false)}
                  noun={presale ? "backers" : "holders"}
                  // Founder 2026-08-24: backer rows carry the ACTUAL
                  // dollars contributed (share of the real raise).
                  contributionUsdTotal={
                    presale
                      ? solUsd != null
                        ? presaleRaised * solUsd
                        : null
                      : undefined
                  }
                />
              )}
          </SemiDrawer>
          {/* ── Creator audit drawer (founder round 24) — the σ slot's
                 bottom drawer: same shell, same slide. */}
          <SemiDrawer open={auditOpen} testid="dock-semi-audit-drawer">
              {auditEverOpen && (
                <DockDevAudit
                  key={l.mint}
                  token={token}
                  probe={creatorBadges}
                  following={following}
                  remind={remind}
                  toggleRemind={toggleRemind}
                  onCloseDrawer={() => setAuditOpen(false)}
                />
              )}
          </SemiDrawer>
          {/* ── Chat drawer (founder round 18) — slides UP FROM THE BOTTOM
                 over the chart: the room ChatDrawer's slide, verbatim
                 (320ms cubic-bezier, inert + pointer-events gating). Body = the REAL community chat (ChatRoom,
                 roomKey c-<mint>): its built-in pinned strip carries the
                 main room's pins verbatim. ─────────────────────────── */}
          <SemiDrawer open={chatOpen} testid="dock-semi-chat-drawer">
            {chatOff ? (
              /* The chat seat's stand-in (see chatOff above): the host's
                 panel under a plain header, never a ChatRoom. */
              <>
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="truncate text-[13px] font-extrabold text-white">{l.name}</div>
                    <div className="truncate text-[10.5px] font-bold text-ink-400">
                      {chatSeatPanel?.label ?? "No community chat"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setChatOpen(false)}
                    aria-label="Close"
                    title="Close"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="relative flex min-h-0 flex-1 flex-col p-2" data-testid="dock-semi-chat-off-panel">
                  {chatEverOpen && chatSeatPanel ? chatSeatPanel.content : null}
                </div>
              </>
            ) : (
            <>
              {/* Header: room identity · Follow ⇄ Subscribe · ✕. The
                  follow button is the SAME lifted state as the banner's —
                  following here also satisfies the gate's follow leg. */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-[13px] font-extrabold text-white">
                    {/* A frat-founding creator's pre-sale chat IS the frat
                        room — title it so (the market drawer's rule). */}
                    {presale && presaleFrat ? presaleFrat.name : l.name}
                  </div>
                  <div className="truncate text-[10.5px] font-bold text-ink-400">
                    {presale
                      ? presaleFrat
                        ? "Frat chat"
                        : "Comments"
                      : "Community chat"}
                    {c.handle ? (
                      <>
                        {" · "}
                        <span className="text-amber-300">@{c.handle}</span>{" "}
                        {/* Affiliate/Δ marks right of the handle (founder
                            2026-08-23) — cached probe, zero extra fetch. */}
                        <HandleBadges handle={c.handle} size={10} />
                      </>
                    ) : null}
                  </div>
                </div>
                <DockFollowSubscribeButton
                  creator={c}
                  probe={creatorBadges}
                  following={following}
                  onFollowingChange={setFollowing}
                  showToast={showToast}
                />
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  aria-label="Close chat"
                  title="Close chat"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
              {/* Body: the real room. The gate wall overlays the BODY only
                  so the header's Follow button stays reachable — following
                  is half of unlocking a gated chat. */}
              <div className="relative flex min-h-0 flex-1 flex-col">
                {chatEverOpen &&
                  (presale ? (
                    // PRE-SALE: the prediction modal's exact branching
                    // (MarketChatAccess) — frat wall/live chat, else the OPEN
                    // comments room (p-<mint>). Not the community key: see the
                    // note on chatRoomKey above.
                    <CreatorChatBody subject={presaleChatSubject} />
                  ) : (
                    <ChatRoom
                      key={chatRoomKey}
                      roomKey={chatRoomKey}
                      roomName={l.name}
                      cast={chatCast}
                      // A FAKE_SIGMA_LAUNCHES mint has no Community row: its
                      // room is the local layer at once. Not isFixtureMint —
                      // ground real mints can end in "sigma" too.
                      backendless={chatIsFixture}
                      joinGate={{
                        joined: chatJoined,
                        busy: joinBusy,
                        onJoin: joinCommunity,
                      }}
                      // Kicked from the community: the Join button comes back
                      // (and the remembered join is forgotten), so a rejoin
                      // is one tap — the room says it removed them.
                      onMembershipLost={() => {
                        setChatJoined(false);
                        try {
                          window.localStorage.removeItem(`sigma:community-joined:${l.mint}`);
                        } catch {
                          /* localStorage unavailable */
                        }
                      }}
                    />
                  ))}
                {!presale && chatWall && (
                  <div
                    className="absolute inset-0 z-40 overflow-hidden"
                    data-testid="dock-semi-chat-gate"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* GatedContentWall's shimmer + the stream overlay's
                        cover — the house lock grammar. */}
                    <div
                      aria-hidden
                      className="absolute inset-0 scale-110 bg-gradient-to-br from-green-500/15 via-ink-800 to-ink-950 blur-2xl"
                    />
                    <div className="absolute inset-0 bg-black/60 backdrop-blur-md" />
                    <div className="relative flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-green-400/50 bg-green-400/10 text-green-300">
                        <Lock size={17} />
                      </span>
                      <div className="text-[14px] font-extrabold text-white">
                        This chat is token-gated
                      </div>
                      <p className="max-w-[34ch] text-[12px] font-semibold text-ink-300">
                        Hold ${l.ticker} to enter
                        {c.handle ? ` — and follow @${c.handle}` : ""}.
                      </p>
                      <div className="flex w-full max-w-[250px] flex-col gap-1.5">
                        <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-left">
                          <span
                            className={cn(
                              "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full",
                              chatHoldsOk
                                ? "bg-green-500/20 text-green-300"
                                : "bg-white/10 text-ink-400"
                            )}
                          >
                            <Check size={11} strokeWidth={3} />
                          </span>
                          <span className="min-w-0 flex-1 text-[11px] font-bold leading-tight text-white">
                            Hold ${l.ticker}
                            <span className="block text-[9.5px] font-semibold text-ink-400">
                              {chatIsFixture
                                ? chatHoldsOk
                                  ? "Session buy detected"
                                  : "You hold none yet"
                                : chatHeldRaw == null
                                  ? "Checking your wallet…"
                                  : chatHeldRaw > 0n
                                    ? "Requirement met"
                                    : "You hold none yet"}
                            </span>
                          </span>
                        </div>
                        {c.handle && (
                          <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-left">
                            <span
                              className={cn(
                                "inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full",
                                following
                                  ? "bg-green-500/20 text-green-300"
                                  : "bg-white/10 text-ink-400"
                              )}
                            >
                              <Check size={11} strokeWidth={3} />
                            </span>
                            <span className="min-w-0 flex-1 text-[11px] font-bold leading-tight text-white">
                              Follow @{c.handle}
                              <span className="block text-[9.5px] font-semibold text-ink-400">
                                {following
                                  ? "Requirement met"
                                  : "Use the Follow button above"}
                              </span>
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
            )}
          </SemiDrawer>
          {/* ── Trade drawer (founder rounds 19 + 19b) — the $ button's
                 bottom drawer: same height + slide as the chat drawer.
                 Inside: THE BUY/SELL TICKET from the pre-redesign
                 semi-expanded modal — TradePanel, the V2 ticket, with the
                 slippage readout in its aboveBalance slot. It reads this
                 token from the surrounding Tv2TokenProvider. TradePanel
                 gets one registry-gated, dock-only prop (`stock`) for
                 tokenized-stock buys through the intent rail; its Solana
                 and Robinhood submit paths are unchanged. */}
          <SemiDrawer open={swapOpen} testid="dock-semi-swap-drawer">
              {/* No header (founder round 20): the ticket owns the whole
                  drawer. Close = tap anywhere outside (the root catcher
                  below) or the $ footer button again. */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2.5 pb-2 pt-2">
                {swapEverOpen && (
                  <DockFitScale>
                    <TradePanel
                      controlsSize="lg"
                      populate={tradeFill}
                      hidePresets
                      stock={stock}
                      aboveBalance={
                        <div className="flex items-end justify-between">
                          {/* Which token this ticket trades — founder round
                              23: 2-3× bigger and thicker, "no mistakes on
                              what it is they think they are buying". */}
                          <span
                            className="text-[26px] font-black uppercase leading-none tracking-tight text-ink-200"
                            data-testid="dock-semi-trade-ticker"
                          >
                            ${l.ticker}
                          </span>
                          <DockSlipReadout />
                        </div>
                      }
                      onOpenTradeSettings={() => setTradeSettingsOpen(true)}
                    />
                    {/* Quick-populate row — same geometry, but wearing the
                        quick-trade BUY toggle's exact face (founder r20d:
                        the black gradient read too dark): the green wash
                        that predicts the armed bolt. No border, no $. */}
                    <div className="flex shrink-0 items-center gap-1.5 pt-2">
                      {[50, 100, 250, 500].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => fillTrade(v)}
                          data-testid={`dock-semi-trade-fill-${v}`}
                          title={`Add $${v}`}
                          className="h-9 min-w-0 flex-1 rounded-lg bg-green-500/[0.16] text-[13px] font-extrabold tabular-nums text-green-300 transition hover:bg-green-500/[0.24] hover:text-green-200 active:scale-[0.97]"
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </DockFitScale>
                )}
              </div>
          </SemiDrawer>
        </SemiChartBox>

        {/* ── 4. Live Room five-button bar — the shared SemiActionBar:
               chat · Holders · Σ bolt · σ · $ (LiveActionBar, 76px). ── */}
        <SemiActionBar
          onChat={toggleChat}
          {...(chatOff
            ? chatSeatPanel
              ? {
                  chatIcon: <Trophy size={16} />,
                  chatLabel: chatSeatPanel.label,
                  chatActive: chatOpen,
                }
              : { chatLabel: "No community chat", chatDisabled: true }
            : {})}
          onHolders={toggleHolders}
          holdersActive={holdersOpen}
          holdersLabel={presale ? "Backers" : "Holders"}
          onArm={armBolt}
          onSigma={toggleAudit}
          sigmaActive={auditOpen}
          onDollar={toggleSwap}
          bolt={
            boltArmed || boltBusy
              ? {
                  ticker: l.ticker,
                  armed: boltArmed,
                  // An armed registry stock spends amount + Sigma's on-top
                  // fee: the control's spoken "the next tap spends $X" must
                  // carry that all-in total, never the bare amount.
                  amountUsd:
                    stock && boltArmed && !boltBusy && stockArmTotalUsd != null
                      ? stockArmTotalUsd
                      : quickBuy.amountUsd,
                  mode: quickBuy.mode,
                  busy: boltBusy,
                }
              : null
          }
          onBolt={boltArmed || boltBusy ? handleBolt : undefined}
          boltRef={boltRef}
        />
        {/* Click-anywhere-outside closes an open drawer (founder round 20)
            — the room's transparent catcher: z-[25] sits below the drawers
            and the action bar (both z-30), above everything else, so any
            tap outside the drawer or the footer dismisses. */}
        <SemiOutsideCatcher
          open={swapOpen || chatOpen || auditOpen || holdersOpen || callOpen}
          onClose={() => {
            setSwapOpen(false);
            setChatOpen(false);
            setAuditOpen(false);
            setHoldersOpen(false);
            setTradeSettingsOpen(false);
            setCallOpen(false);
          }}
        />
        {/* The bolt's report pill — the room's notice, frame-scoped, above
            the action bar. role=status so screen readers hear the spend. */}
        <SemiBoltNotice notice={boltNotice} />
        {/* Confirmed-fill burst, frame-scoped (never the fixed full-window
            DiamondExplosion), erupting from the bolt's measured origin. */}
        <FastBuyCelebration fill={fastBuyFill} />
        {toastPortal}
        {repostComposer}

      </div>
    </Tv2TokenProvider>
  );
}

export function DockTokenSemiView({
  token,
  presale = false,
  onExpand,
  onClose,
  aggregated,
  ads,
  favoriteKey,
  chatOffPanel,
}: {
  /** The watchlist identity, when it differs from the mint. Hosts that open
   *  this view on an AGGREGATED row must pass it — see
   *  SemiTokenWatchlistControl's note. Sigma-launched subjects omit it. */
  favoriteKey?: string;
  /** What the footer's Chat seat opens for a token whose creator launched
   *  WITHOUT a community chat (token.launch.chatEnabled === false; founder
   *  2026-10-17). /communities passes a pre-launch's airdrop board here
   *  (§3.5a). Ignored while the token has its chat; omitted on a chat-off
   *  token, the seat is disabled rather than opening a room that is not
   *  there. */
  chatOffPanel?: SemiChatOffPanel;
  /** Prepared by the Terminal via its entryToTv2Token mapper — the same
   *  value the r29 rail fed Tv2TokenProvider. */
  token: Tv2TokenData;
  presale?: boolean;
  /** Navigate to the full TradeView V2 (?v2=<mint>). */
  onExpand: () => void;
  /** Dismiss the semi-view — renders the ✕ in the hero's control row.
   *  Omitted (the cue-card review catalog) simply renders no ✕. */
  onClose?: () => void;
  /** AGGREGATED PAIR — Sigma lists it, Sigma didn't launch it. Drives the
   *  alert control's refusal and the banner ad slot; see
   *  isAggregatedSubject for what happens when it is omitted. Every
   *  current host omits it, so nothing changes until one opts in — and
   *  DexScreener is the one that should, since it already holds the
   *  authoritative `row.isSigma`. */
  aggregated?: boolean;
  /** Banner ad creatives for the aggregated case. Omitted → the fixture
   *  creatives behind DEMO_MODE and nothing on a real build; `[]` → the
   *  slot stays off either way. */
  ads?: AdMedia[];
}) {
  const l = token.launch;
  // A pre-sale has no trade history to chart — treat the tab's flag and
  // the row's own phase as equivalent signals.
  const isPresale = presale || l.phase === "presale";
  // EVERY token routes to the redesign now — pre-sales included (flipped
  // live 2026-08-24; the legacy pre-sale JSX that lived here is gone with
  // it, not left unreachable).
  return (
    <DockTokenSemiRedesign
      // Keyed by MINT: the host mounts this view un-keyed at a fixed
      // slot, so a token switch would otherwise RECONCILE and carry
      // per-token state (session marks, following, reposted, remind,
      // open drawers) from token A into token B. A remount per mint
      // resets all of it — the review's cross-token-leak fix.
      key={token.launch.mint}
      token={token}
      onExpand={onExpand}
      onClose={onClose}
      presale={isPresale}
      aggregated={aggregated}
      favoriteKey={favoriteKey}
      ads={ads}
      chatOffPanel={chatOffPanel}
    />
  );
}

/** The chat seat's stand-in on a chat-off token — see DockTokenSemiView. */
export type SemiChatOffPanel = {
  /** The seat's label and the drawer's subtitle ("Airdrop leaderboard"). */
  label: string;
  /** The drawer's body; it fills the drawer and owns its own scrolling. */
  content: React.ReactNode;
  /** Open the seat's drawer when the view mounts — the Pre-launch tab's
   *  click is a request for the board, so it is on screen at once, one ✕
   *  from the chart. */
  openInitially?: boolean;
};

/* ── Prediction market ──────────────────────────────────────────── */

export function outcomePct(o: LivePredictionCardOutcome | undefined): string {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  return Number.isFinite(p) ? `${Math.round(p * 100)}¢` : "—";
}

/** The multiple a side pays per $1 at its current price, or null when the
 *  price is missing or outside (0,1) — 1/price is only meaningful inside
 *  it. Not a new number: PredictionBuyForm computes `maxPayout = stake /
 *  price`, so at the current price a $1 stake returns 1/price. In a thesis
 *  market it is what that dollar buys once the market's fee is out of it, as
 *  the same form has it. */
export function outcomePayout(o: LivePredictionCardOutcome | undefined, thesis = false): number | null {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  if (!(Number.isFinite(p) && p > 0 && p < 1)) return null;
  return thesis ? thesisShares(1, p) : 1 / p;
}

/** YES / NO price pair — the market's equivalent of the token card's
 *  price header. Two large, colour-coded chips instead of the v2's
 *  8px-tall subtitle text. Display only: betting happens in the
 *  InlineTrade ticket below, which owns the side selection.
 *
 *  ── Round 43: the PAYOUT moved onto this card ────────────────────────
 *  Round 41 put "Yes pays 5.26× / $5.26 per $1" in its own bordered card
 *  down in the density block — a second two-column YES/NO plate, 53px plus
 *  the 10px stack gap, restating the same two prices this card already
 *  leads with. Both facts belong on one line: the price IS the payout,
 *  inverted. Fusing them is 63px back for zero information, and it puts
 *  the multiple next to the cent price a bettor is reading it against
 *  instead of 500px below it. DockPayoutCell is deleted. */
export function DockOutcomePair({
  yes,
  no,
  thesis = false,
}: {
  yes: LivePredictionCardOutcome | undefined;
  no: LivePredictionCardOutcome | undefined;
  thesis?: boolean;
}) {
  const yesPay = outcomePayout(yes, thesis);
  const noPay = outcomePayout(no, thesis);
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="dock-semi-odds">
      <div className="rounded-xl border border-[#4ade80]/25 bg-[#4ade80]/[0.07] px-3 py-1.5">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#4ade80]/80">
          Yes
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[20px] font-extrabold leading-tight tabular-nums text-[#86efac]">
            {outcomePct(yes)}
          </span>
          <span
            className="truncate text-[10px] font-bold tabular-nums text-[#4ade80]/70"
            title={
              yesPay != null
                ? `A $1 Yes bet returns $${yesPay.toFixed(2)} if this market resolves Yes.`
                : undefined
            }
          >
            {yesPay != null ? `pays ${yesPay.toFixed(2)}×` : "no price"}
          </span>
        </div>
      </div>
      <div className="rounded-xl border border-[#fb7185]/25 bg-[#fb7185]/[0.07] px-3 py-1.5 text-right">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#fb7185]/80">
          No
        </div>
        <div className="flex items-baseline justify-end gap-1.5">
          <span
            className="truncate text-[10px] font-bold tabular-nums text-[#fb7185]/70"
            title={
              noPay != null
                ? `A $1 No bet returns $${noPay.toFixed(2)} if this market resolves No.`
                : undefined
            }
          >
            {noPay != null ? `pays ${noPay.toFixed(2)}×` : "no price"}
          </span>
          <span className="text-[20px] font-extrabold leading-tight tabular-nums text-[#fda4af]">
            {outcomePct(no)}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ⚠️ The legacy market semi-view (DockMarketSemiView + DockMarketDensity +
   DockActivityRow) WAS HERE. Retired 2026-08-24 when the real dock flipped
   to DockMarketSemiRedesign — deleted rather than left unreachable, the
   lockdown's dead-code rule. outcomePct / outcomePayout / DockOutcomePair
   above STAY: the redesign and the σ audit drawer's market detail use them. */

