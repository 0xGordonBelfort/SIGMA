"use client";

// Catalog of every reviewable cue-card variant, each wired to representative
// mock data drawn from the EXISTING seeds (no new fixtures invented). Imported
// only by the /cue-card-review client, so the whole module lives in the client
// bundle. Mock DATA is built at module scope (deterministic); the card JSX is
// produced by each `render()` and only mounted after the tool flags `mounted`
// (avoids SSR/Date hydration diffs).

import { useEffect, useRef, useState, type ReactNode } from "react";
import { TrendingUp } from "lucide-react";

import {
  reviewCardBaseSpecById,
  type ReviewCategory,
} from "@/lib/cuecards/reviewCardBaseSpecs";

// Timeline / cuecards family
import { CreatorTokenCueCard } from "@/components/cuecards/CreatorTokenCueCard";
import { PreSaleCueCard } from "@/components/cuecards/PreSaleCueCard";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import {
  launchToTokenCueVM,
  launchToPresaleCueVM,
  marketToCueVM,
} from "@/components/cuecards/adapters";
import type { MarketCueCardVM, PresaleCueCardVM } from "@/lib/cuecards/types";
import {
  TrendingRailCard,
} from "@/components/launchpad/TrendingRailCard";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import {
  terminalColumns,
  terminalEntryFromLaunch,
} from "@/components/launchpad/terminalData";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { LiveSpaceCard } from "@/components/feed/LiveSpacesGrid";
import { MOCK_LIVE_SPACES } from "@/lib/mock-content";
// DEV_PREVIEW_QCARDS, not PHASE2_DEMO_QCARDS: the app-facing export is now
// DEMO_MODE-gated (empty in this build) and this catalog reads a row by index.
// /cue-card-review hard-404s outside `next dev`, so the raw rows are fine here.
import { DEV_PREVIEW_QCARDS } from "@/components/feed/phase2DemoQCards";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import {
  TimelineLaunchCard,
  TimelineMarketCard,
} from "@/components/cuecards/TimelineCueCards";
import { LivePredictionCard } from "@/components/prediction-markets/LivePredictionCard";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
// Real local-function timeline bubbles, exported from FeedTabs so the tool
// mounts the EXACT For You / Clips bubbles (no re-implementation).
import {
  DiscoveryCard,
  ClipThumbCard,
  type FeedItem,
} from "@/components/feed/FeedTabs";
// The pool repost metric strip (r36) + the local-function PostCard timeline
// surfaces (gated wall + live-space overlay states + the live/ended wrapper
// shell) — all exported from their source files so the tool mounts the EXACT
// components (no re-implementation).
import { PoolEngagementRow } from "@/components/launchpad/PoolEngagementRow";
import {
  PostCard,
  GatedContentWall,
  LiveSpaceCardOverlay,
  LiveCardWrapper,
  type PostCardData,
  type LinkedStream,
} from "@/components/post/PostCard";

// ── Live Room v2 surfaces (ContentSlot board + drawers + overlays + tiles) ──
// Real components, exported from their source files so the tool mounts the
// EXACT live-room nodes (no re-implementation). Several were local functions
// given an `export` for this catalog (minimal, no behavior change).
import {
  ContentSlot,
  PinnedItemBubble,
  SuperChatCard,
  ChartPinCard,
  TokenCalloutsPanel,
  DRAWER_PINNED,
  DRAWER_SUPERCHATS,
  type ChartToken,
  type ContentMode,
} from "@/components/liveroom/content/ContentSlot";
import { SpeakerTile } from "@/components/liveroom/stage/SpeakerTile";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { MaxCoHostTile } from "@/components/max/MaxCoHostTile";
import {
  SuperChatSlideIn,
  type IncomingSuperChat,
} from "@/components/liveroom/money/SuperChatSlideIn";
import {
  SuperChatCelebration,
  type SuperChatAward,
} from "@/components/liveroom/money/SuperChatCelebration";
import { AdPlayerOverlay } from "@/components/liveroom/ads/AdPlayerOverlay";
import type { LiveAd } from "@/lib/liveroom/useLiveAds";
import {
  DexPanel,
  PredictionCard as DecksPredictionCard,
  PoolCard as DecksPoolCard,
  NftCard as DecksNftCard,
  // The unconditional fixtures, not the room's per-viewer universes: this
  // dev-only catalog reviews the CARD, so it always has a row to mount.
  DEMO_MARKETS as DECKS_MARKETS,
  DEMO_POOLS as DECKS_POOLS,
} from "@/components/liveroom/decks/DecksDrawer";
import { resetLiveChatForRoom } from "@/components/liveroom/chat/liveChatStore";
import { useRoomDemoFurniture } from "@/components/liveroom/roomDemo";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";
import {
  LiveChatTab,
  StageChatTab,
  RequestsTab,
  type SpeakRequest,
  type StageParticipant,
} from "@/components/liveroom/chat/ChatDrawer";
import {
  MinimizedBubble,
  type LiveRoomMeta,
} from "@/components/liveroom/LiveRoomController";
import {
  ClipRecBubble,
  CLIP_MAX_SEC,
} from "@/components/liveroom/clip/ClipRecorder";
import {
  ReactionsOverlay,
  type FloatingReaction,
} from "@/components/liveroom/stage/ReactionsOverlay";
import { LiveTopBar } from "@/components/liveroom/chrome/LiveTopBar";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { entryToTv2Token } from "@/components/launchpad/LaunchpadPageLayout";

// Diamond Marketplace
import { DiamondBundleCard } from "@/components/diamonds/DiamondBundleCard";
import { TrendingDiamondCard } from "@/components/collections/TrendingDiamondCard";
import { DiamondProfileCard } from "@/components/diamonds/DiamondProfileCard";
import { AuctionCard } from "@/components/auctions/AuctionCard";
import { LootBoxCard } from "@/components/auctions/LootBoxCard";
import { CollectionCard } from "@/components/collections/CollectionCard";
import { MintingCueCard } from "@/components/collections/MintingCueCard";
import { TrendingCueCard } from "@/components/collections/TrendingCueCard";
import { demoDiamonds } from "@/lib/collections/demoDiamonds";
import { demoCollections } from "@/lib/collections/demo";
import { demoAuctions } from "@/lib/auctions/demo";
import { demoDiamondMarket } from "@/lib/diamonds/demo";

// ── Newly catalogued variants (Launchpad / Streams / LiveRoom / Portfolio / Other) ──
import { CreatorTokenCard } from "@/components/launchpad/CreatorTokenCard";
import { LiquidityRepostCard } from "@/components/launchpad/LiquidityRepostCard";
import { PumpMaxCard } from "@/components/pump-max/PumpMaxCard";
import { Tv2ProfileHoverCard, type Tv2Profile } from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { MobileFeedCard } from "@/components/feed/MobileFeedCard";
import { LiveCard } from "@/components/streams/LiveCard";
import { ClipCard } from "@/components/streams/ClipCard";
import { ReplayCard } from "@/components/streams/ReplayCard";
import { TokenCard as DecksTokenCard } from "@/components/liveroom/decks/DecksDrawer";
import {
  PinnedTokenCard,
  AgentPinnedBubble,
  PinnedOverlayBubble,
} from "@/components/launchpad/PinnedItemsBar";
import { CollectibleCard } from "@/components/portfolio/PortfolioPanels";
import { BountyCard } from "@/components/bagwork/BountyCard";
import { KpiCueCard } from "@/app/(app)/admin/_components/KpiCueCard";
import type { ItemAction } from "@/components/launchpad/ItemActionsMenu";
import type { PinnedItem } from "@/components/launchpad/pinnedItems";
import type {
  LiveStreamCardVM,
  ClipCardVM,
  ReplayCardVM,
} from "@/lib/streams/liveTypes";
import type { LiquidityRepost } from "@/lib/liquidityReposts";
import { FAKE_PUMP_MAX } from "@/lib/fake-pump-max";
import {
  MOCK_FOR_YOU_POSTS,
  MOCK_CLIPS,
  MOCK_TRENDING_POSTS,
} from "@/lib/mock-content";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { FAKE_ENDED_SPACES } from "@/lib/fake-ended-spaces";
import { demoBounties } from "@/lib/bagwork/demo";
// Review route outside (app): the fixture libs take the viewer's `demo`, and
// this catalog passes the build flag instead (no viewer, hard-404s outside dev).
import { DEMO_MODE } from "@/lib/demoMode";

export interface ReviewVariant {
  id: string;
  label: string;
  category: ReviewCategory;
  /** Width of the centering box we mount the card in (its real render size). */
  renderWidth: number;
  render: () => ReactNode;
}

// ── shared no-op engagement surface (the cue cards are pure prop-driven) ──
const noop = () => {};

// ── mock data from existing seeds ─────────────────────────────────────
const tokenLaunch = FAKE_SIGMA_LAUNCHES[0];
const presaleLaunch = FAKE_SIGMA_LAUNCHES[3] ?? FAKE_SIGMA_LAUNCHES[0];
const tokenCueVM = launchToTokenCueVM(tokenLaunch, DEMO_MODE);
const presaleCueVM = launchToPresaleCueVM(presaleLaunch, DEMO_MODE);

// The EXACT presale from the user's For You screenshot — the ANCR seed
// (src/lib/cuecards/seeds.ts): Anchor Harbor / $ANCR, 312 / 500 SOL raised,
// 62% filled, @harbormaster, ♥1.9K ◆3.2K. Hand-built as a PresaleCueCardVM
// so the reviewed card matches the screenshot pixel-for-pixel (rings motif,
// hue 160) rather than reusing the launchpad's FAKE_SIGMA_LAUNCHES presale.
const ancrTimelinePresaleVM: PresaleCueCardVM = {
  kind: "presale",
  mint: "review-ancr-timeline-presale",
  name: "Anchor Harbor",
  ticker: "ANCR",
  imageUrl: null,
  raisedSol: 312,
  targetSol: 500,
  bondPct: 62,
  creator: { handle: "harbormaster", avatarUrl: null, isReal: false },
  hearts: 1900,
  diamonds: 3200,
  motif: "rings",
  hue: 160,
  launchedAt: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
};

const demoMarket = DEV_PREVIEW_QCARDS[3]?.quotedMarket ?? null;
const FALLBACK_MARKET_VM: MarketCueCardVM = {
  kind: "market",
  id: "review-market-1",
  slug: "review-btc-150k",
  question: "Will BTC hit $150K before 2026?",
  imageUrl: null,
  category: "Crypto",
  volumeUsd: 284_500,
  endsLabel: "3d",
  yesPct: 62,
  yesPriceUsd: 0.62,
  noPriceUsd: 0.38,
  winningSide: "YES",
  creator: { handle: "oraclemaxi", avatarUrl: null, isReal: false },
  hearts: 1280,
  diamonds: 640,
  createdAt: new Date(Date.now() - 40 * 60_000).toISOString(),
  motif: "wave",
  hue: 215,
};
// `true`, not DEMO_MODE: the review fixture always carries the demo thesis
// stand-in, and the flag is off in `next dev` — it would drop the thesis peek.
const marketCueVM: MarketCueCardVM =
  (demoMarket && marketToCueVM(demoMarket, true)) || FALLBACK_MARKET_VM;

const dexCols = terminalColumns("dex");
const trendCols = terminalColumns("trending");
const railEntry =
  trendCols.graduated[0] ?? trendCols.mid[0] ?? trendCols.new[0] ?? null;
const boardEntry = dexCols.mid[0] ?? dexCols.new[0] ?? dexCols.graduated[0] ?? null;
const dockEntry =
  dexCols.new[0] ?? dexCols.mid[1] ?? dexCols.graduated[0] ?? null;

const liveSpace = MOCK_LIVE_SPACES[0] ?? null;

const embedLaunch = FAKE_SIGMA_LAUNCHES[0];
const embedMarket = demoMarket;

const bundle = demoDiamondMarket(DEMO_MODE).bundles[0] ?? null;
const trendingDiamond = demoDiamonds()[0] ?? null;
const collections = demoCollections();
const collection = collections[0] ?? null;
const auctions = demoAuctions();
const nftAuction = auctions.find((a) => a.kind === "NFT") ?? auctions[0] ?? null;
const lootAuction =
  auctions.find((a) => a.kind === "LOOT_BOX") ?? auctions[0] ?? null;

// ── mock data for the newly catalogued variants ──────────────────────
const pumpMaxLaunch = FAKE_PUMP_MAX[0] ?? null;
const feedPost = MOCK_FOR_YOU_POSTS[0] ?? null;

// ── For You timeline bubbles (DiscoveryCard + ClipThumbCard) ─────────
// The DiscoveryCard renders server-served FeedItem kinds (token / market /
// space). Build one token + one market item from the existing seeds.
const discoveryTokenItem: FeedItem = {
  kind: "token",
  id: "review-discovery-token",
  launch: tokenLaunch,
};
const discoveryMarketItem: FeedItem | null = demoMarket
  ? { kind: "market", id: "review-discovery-market", market: demoMarket }
  : null;
// A VIDEO PostCardData for the Clips-tab thumbnail bubble.
const clipThumbPost =
  MOCK_TRENDING_POSTS.find((p) => p.media.some((m) => m.kind === "video")) ??
  null;

// Streams VMs — mapped from the SAME client-safe seeds the server assembler
// (livePageData.ts, which is server-only and can't be imported here) uses.
const fakeSpace = FAKE_LIVE_SPACES[0] ?? null;
const liveStreamVM: LiveStreamCardVM | null = fakeSpace
  ? {
      id: fakeSpace.id,
      title: fakeSpace.title,
      backgroundUrl: fakeSpace.backgroundUrl,
      mode: fakeSpace.mode,
      host: {
        id: fakeSpace.creator.id,
        username: fakeSpace.creator.username,
        displayName: fakeSpace.creator.displayName,
        avatarUrl: fakeSpace.creator.avatarUrl,
      },
      viewerCount: fakeSpace.listenerCount,
      audienceSample: fakeSpace.audienceSample,
      startedAt: fakeSpace.startedAt,
      spaceType: "COMMUNITY",
      isTokenLive: false,
      token: null,
      showTradingViewDefault: false,
      isBridge: false,
      heartCount: 2400,
      diamondCount: 5200,
    }
  : null;

const clipSeed = MOCK_CLIPS[0] ?? null;
const clipVM: ClipCardVM | null = clipSeed
  ? {
      id: clipSeed.id,
      title: clipSeed.title,
      thumbnailUrl: clipSeed.thumbnailUrl,
      videoUrl: clipSeed.videoUrl,
      views: clipSeed.views,
      author: {
        username: clipSeed.authorUsername,
        displayName: clipSeed.authorDisplayName,
        avatarUrl: clipSeed.authorAvatarUrl,
        badges: clipSeed.authorBadges,
      },
    }
  : null;

const endedSeed = FAKE_ENDED_SPACES[0] ?? null;
const replayVM: ReplayCardVM | null = endedSeed
  ? {
      id: endedSeed.id,
      title: endedSeed.title,
      backgroundUrl: endedSeed.backgroundUrl,
      host: {
        id: "__demo_host_0xfounder__",
        username: "0xfounder",
        displayName: "Founder",
        avatarUrl: "https://picsum.photos/seed/founder-avatar/200/200",
      },
      recordingUrl: endedSeed.recordingUrl,
      tunedInTotal: 1240,
      endedAt: endedSeed.endedAt,
      heartCount: 2400,
      diamondCount: 5200,
    }
  : null;

// LiquidityRepost has no seed (localStorage-backed in prod) — build a mock
// from the type, reusing an existing launch's ticker.
const liquidityRepost: LiquidityRepost = {
  id: "review-repost-1",
  poolId: "review-pool-1",
  ticker: tokenLaunch.ticker,
  quote: "SOL",
  emoji: "💧",
  imageUrl: null,
  creator: { handle: "sigmawhale", avatarUrl: null, isReal: false },
  feeBps: 30,
  tvlUsd: 184_500,
  apr: 42.6,
  volume24hUsd: 92_400,
  kind: "quote",
  note: "Deep liquidity, tight spread — added to the pool.",
  createdAt: Date.now() - 30 * 60_000,
};

const pinnedActions: ItemAction[] = [
  { label: "Open swap", icon: TrendingUp, onClick: noop },
];
const pinnedItem: PinnedItem = {
  id: "token:review",
  kind: "token",
  label: `$${tokenLaunch.ticker}`,
  sublabel: tokenLaunch.name,
};

const tv2Profile: Tv2Profile = {
  name: "Satoshi",
  handle: "satoshi",
  avatarUrl: null,
  bannerUrl: null,
  followers: 128_400,
  following: 312,
  diamonds: 48_200,
  hearts: 9_640,
  wallet: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
  badges: [],
};

const bountyBundle = demoBounties(null, DEMO_MODE);
const bounty = bountyBundle.available[0] ?? bountyBundle.mine[0] ?? null;

// ── Pool repost metric strip (PoolEngagementRow) ─────────────────────
// The strip is prop-driven: a poolId (seed key) + a buildRepost stub that
// returns the feed-card payload the sibling ⋮ PoolItemMenu would post.
const reviewPoolId = "review-pool-BONK";
const buildPoolRepost = (
  kind: "repost" | "quote",
  note?: string,
): Omit<LiquidityRepost, "id" | "createdAt"> => ({
  poolId: reviewPoolId,
  ticker: tokenLaunch.ticker,
  quote: "SOL",
  emoji: "💧",
  imageUrl: null,
  feeBps: 30,
  tvlUsd: 184_500,
  apr: 42.6,
  volume24hUsd: 92_400,
  kind,
  note,
});

// ── Gated subscriber-locked timeline post (GatedContentWall) ─────────
// A redacted PostCardData: body/media were stripped server-side, gate carries
// the price. One image media → the taller h-[220px] wall variant.
const gatedPost: PostCardData = {
  id: "review-gated-post",
  body: null,
  type: "PHOTO",
  createdAt: new Date(Date.now() - 90 * 60_000).toISOString(),
  author: {
    id: "review-creator",
    username: "satoshi",
    displayName: "Satoshi",
    avatarUrl: null,
  },
  media: [
    {
      id: "review-gated-media",
      url: "",
      thumbnailUrl: null,
      kind: "image",
      width: 1200,
      height: 800,
    },
  ],
  audience: "SUBSCRIBERS",
  gated: true,
  gate: { priceUsd: 9 },
};

// ── Timeline live-space embed states (LiveSpaceCardOverlay) ──────────
const overlayHost = {
  id: "review-host-0xfounder",
  username: "0xfounder",
  displayName: "Founder",
  avatarUrl: "https://picsum.photos/seed/founder-avatar/200/200",
};
const endedStream: LinkedStream = {
  id: "review-stream-ended",
  title: "Post-mortem: how we shipped the DEX in a weekend",
  backgroundUrl: "https://picsum.photos/seed/ended-space/1280/720",
  status: "ENDED",
  recordingUrl: "https://example.com/recordings/review-stream-ended",
  recordingEnabled: true,
  hosts: [overlayHost],
  listenerCount: 0,
  audience: [],
  viewMode: "AUDIO",
};
const scheduledStream: LinkedStream = {
  id: "review-stream-scheduled",
  title: "Weekly alpha call — memecoin rotations & new launches",
  backgroundUrl: "https://picsum.photos/seed/scheduled-space/1280/720",
  status: "SCHEDULED",
  recordingUrl: null,
  recordingEnabled: false,
  hosts: [overlayHost],
  scheduledFor: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
  viewerHasReminder: false,
  viewMode: "AUDIO",
};

function NeedsContext({ label }: { label: string }) {
  return (
    <div className="flex h-40 w-full items-center justify-center rounded-2xl border border-dashed border-amber-500/50 bg-amber-500/5 px-6 text-center text-sm text-amber-300">
      {label}
    </div>
  );
}

// ── Live Room v2 mock seeds (drawn from the real exported literals) ───
const speakerHost: MobileHost = {
  userId: "review-speaker-1",
  username: "devon",
  displayName: "Devon",
  avatarUrl: null,
  isCreator: false,
  badges: [],
};

const contentChartToken: ChartToken = {
  seed: tokenLaunch.mint,
  up: true,
  priceUsd: tokenLaunch.priceUsd ?? 0.42,
  ticker: tokenLaunch.ticker,
};
const contentVideoHost = { username: "satoshi", avatarUrl: null };

// One PinnedItemBubble per uncatalogued kind, from the real DRAWER_PINNED.
const pinnedPresaleItem = DRAWER_PINNED.find((i) => i.kind === "presale")!;
const pinnedPoolItem = DRAWER_PINNED.find((i) => i.kind === "pool")!;
const pinnedMarketItem = DRAWER_PINNED.find((i) => i.kind === "market")!;
const pinnedPostItem = DRAWER_PINNED.find((i) => i.kind === "post")!;
const drawerSuperChat = DRAWER_SUPERCHATS[0]!;

const incomingSuperChat: IncomingSuperChat = {
  id: "review-sc-1",
  username: "whale",
  amountUsd: 50,
  message: "buy the dip legends 🌊 straight to Valhalla from here",
};

// An IMAGE ad (avoids a network video autoplay inside the review tool).
const reviewImageAd: LiveAd = {
  id: "review-ad-image",
  name: "Anchor Harbor",
  url: "https://picsum.photos/seed/review-ad/1280/720",
  kind: "image",
  enabled: true,
};

// Decks-drawer card seeds (real exported literals).
const decksMarket = DECKS_MARKETS[0] ?? null;
const decksPool = DECKS_POOLS[0] ?? null;
const decksNftBundle = demoDiamondMarket(DEMO_MODE).bundles[0] ?? null;

// Chat surfaces + requests roster.
const chatUser = { username: "satoshi", avatarUrl: null };

/** The live-chat log is a module store that starts EMPTY and is seeded only by
 *  a room's reset (resetLiveChatForRoom). This card stands in for the room:
 *  it scopes the log to itself and seeds it under the same demo answer a room
 *  would get here — no room provider, so the build flag decides, as before. */
function ReviewLiveChatTab() {
  const demo = useRoomDemoFurniture();
  useEffect(() => {
    resetLiveChatForRoom("cue-card-review", demo);
  }, [demo]);
  return <LiveChatTab currentUser={chatUser} open />;
}
const mkHost = (username: string, displayName: string): MobileHost => ({
  userId: `review-${username}`,
  username,
  displayName,
  avatarUrl: null,
  isCreator: false,
  badges: [],
});
const reviewStage: StageParticipant[] = [
  { host: mkHost("devon", "Devon"), cohost: true, video: false, muted: false },
  { host: mkHost("ivy", "Ivy"), cohost: false, video: true, muted: false },
  { host: mkHost("kai", "Kai"), cohost: false, video: false, muted: true },
];
const reviewRequests: SpeakRequest[] = [
  {
    userId: "review-req-1",
    username: "lea",
    displayName: "Lea",
    avatarUrl: null,
    kind: "speak",
    requestedAt: Date.now() - 60_000,
    badges: [],
  },
  {
    userId: "review-req-2",
    username: "juno",
    displayName: "Juno",
    avatarUrl: null,
    kind: "video",
    requestedAt: Date.now() - 30_000,
    badges: [],
  },
];

const minimizedMeta: LiveRoomMeta = {
  title: "Sigma Live · $SIGMA launch room",
  hostName: "Satoshi",
  hostAvatarUrl: null,
};

const floatingReactions: FloatingReaction[] = [
  { id: "fr1", left: 20, emoji: "🔥", duration: 1500 },
  { id: "fr2", left: 45, emoji: "🚀", duration: 2200 },
  { id: "fr3", left: 68, emoji: "💎", duration: 1800 },
  { id: "fr4", left: 82, emoji: "❤️", duration: 2600 },
];

// ── Timeline PostCard mocks (base + quoted embed + presale Q-card) ────
const basePost: PostCardData = {
  id: "review-postcard-base",
  body: "gm — shipped the DEX swap ticket into the live-room drawer today. one-tap buy from any pinned token 🟢 no context-switch. what should we wire up next?",
  type: "PHOTO",
  createdAt: new Date(Date.now() - 42 * 60_000).toISOString(),
  author: {
    id: "review-author-satoshi",
    username: "satoshi",
    displayName: "Satoshi",
    avatarUrl: null,
    badges: [],
  },
  media: [
    {
      id: "review-postcard-media",
      url: "https://picsum.photos/seed/review-post/1200/800",
      thumbnailUrl: null,
      kind: "image",
      width: 1200,
      height: 800,
    },
  ],
  counts: { likes: 128, comments: 24, bookmarks: 12, reposts: 9 },
  viewer: { liked: false, bookmarked: false, reposted: false },
  reactions: [
    { emoji: "🔥", count: 42 },
    { emoji: "🚀", count: 18 },
  ],
};

const quotedInnerPost: PostCardData = {
  id: "review-quoted-inner",
  body: "the bonding curve just crossed $2M — buyback kicks in now. two-sided liquidity from creator fees. this is the model.",
  type: "PHOTO",
  createdAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
  author: {
    id: "review-quoted-author",
    username: "harbormaster",
    displayName: "Harbor Master",
    avatarUrl: null,
    badges: [],
  },
  media: [
    {
      id: "review-quoted-media",
      url: "https://picsum.photos/seed/review-quote/1200/800",
      thumbnailUrl: null,
      kind: "image",
      width: 1200,
      height: 800,
    },
  ],
};

// The KEY-FINDING presale Q-card: a shared presale in a post → quotedLaunch
// phase='presale' → LaunchCueCard compact isPresale branch.
const presaleQuotedLaunch =
  FAKE_SIGMA_LAUNCHES.find((x) => x.kind === "max" && x.phase === "presale") ??
  presaleLaunch;
const presaleQcardPost: PostCardData = {
  id: "review-postcard-presale",
  body: "aped the presale — early is a feeling 🪝 anchor harbor filling fast",
  type: "TEXT",
  createdAt: new Date(Date.now() - 15 * 60_000).toISOString(),
  author: {
    id: "review-presale-author",
    username: "earlybird",
    displayName: "Early Bird",
    avatarUrl: null,
    badges: [],
  },
  media: [],
  quotedLaunch: presaleQuotedLaunch,
};

// ── In-dock token view (feature branch) — the exact mapper chain the
// Terminal feeds Tv2TokenProvider. ──────────────────────────────────
// `true`, not DEMO_MODE: the review fixture always shows the seeded entry, and
// the flag is off in `next dev` — it would render as an unindexed token.
const dockToken = entryToTv2Token(terminalEntryFromLaunch(tokenLaunch, true));

// ── Animation harnesses ──────────────────────────────────────────────
// SuperChatCelebration is a one-shot burst (auto-clears ~6s) — re-fire the
// award key on an interval so the diamond burst keeps replaying for review.
function SuperChatCelebrationDemo() {
  const [award, setAward] = useState<SuperChatAward>({
    key: 1,
    diamonds: 250,
    senderUsername: "whale",
    creatorUsername: "satoshi",
  });
  useEffect(() => {
    const t = window.setInterval(
      () => setAward((a) => ({ ...a, key: a.key + 1 })),
      7000,
    );
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="relative h-[300px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
      <SuperChatCelebration award={award} />
    </div>
  );
}

// The reward layer isn't a standalone card — it lives ON the real Live Room top
// bar (LiveTopBar wires TopBarRewardFx internally). So mount the ACTUAL top bar
// (creator identity + room title + LIVE + listeners + hearts + diamonds + ⋯
// menu) and drive hearts in realistic FLURRIES: a burst of taps (the "+N" pops
// and accumulates), then an idle gap (the "+N" floats away), and the green
// diamond EXPLOSION + one diamond fluttering to the counter fire ONLY when a new
// 25-heart milestone is crossed (diamondAwardKey) — never a constant burst.
const TOPBAR_HEART_START = 9213; // just under a 25-milestone → first explosion
// after ~one flurry, then periodically.
const TOPBAR_FLURRY = 12; // ticks of tapping per flurry
const TOPBAR_IDLE = 12; // ticks of idle (so the "+N" floats away between flurries)
function TopBarRewardFxDemo() {
  const [hearts, setHearts] = useState(TOPBAR_HEART_START);
  const [awardKey, setAwardKey] = useState(0);
  const milestone = useRef(Math.floor(TOPBAR_HEART_START / 25));
  const tick = useRef(0);
  useEffect(() => {
    const iv = window.setInterval(() => {
      tick.current += 1;
      // flurry → idle → flurry … only tap hearts during the flurry window.
      if (tick.current % (TOPBAR_FLURRY + TOPBAR_IDLE) >= TOPBAR_FLURRY) return;
      setHearts((h) => {
        const next = h + 1;
        const m = Math.floor(next / 25);
        if (m > milestone.current) {
          milestone.current = m;
          setAwardKey((k) => k + 1); // ONE diamond explosion per 25-heart milestone
        }
        return next;
      });
    }, 200);
    return () => window.clearInterval(iv);
  }, []);
  return (
    <div
      className="overflow-hidden rounded-2xl border border-ink-600"
      style={{ width: 505, background: "#18181B" }}
    >
      <LiveTopBar
        title="Sigma Live — The Social Σxchange"
        token={null}
        host={{ username: "max", displayName: "Max", avatarUrl: null }}
        taggedBy="creator"
        floating={false}
        listenerCount={1284}
        heartTotal={hearts}
        diamondAwardKey={awardKey}
        diamondTotal={430}
        isHost
        isCreator
        coPilotEnabled
        readAloudEnabled={false}
        showOverlayEnabled={false}
        pendingRequestsCount={0}
        contentMode={"video" as ContentMode}
        onPickContentMode={noop}
        onTapHostInfo={noop}
        toggleReadAloud={noop}
        toggleShowOverlay={noop}
        onToggleCoPilot={noop}
        onOpenMaxLoreEditor={noop}
        muteAllSpeakers={noop}
        unmuteAllSpeakers={noop}
        endSpace={noop}
        drawerOpen={false}
        onToggleDrawer={noop}
        onOpenTicker={noop}
        hasAd={false}
        onOpenAds={noop}
      />
    </div>
  );
}

const l = (id: string) => reviewCardBaseSpecById[id]!.label;
const c = (id: string) => reviewCardBaseSpecById[id]!.category;

export const reviewVariants: ReviewVariant[] = [
  // ── Timeline ──────────────────────────────────────────────────────
  {
    id: "creator-token-cue-card",
    label: l("creator-token-cue-card"),
    category: c("creator-token-cue-card"),
    renderWidth: 224,
    render: () => (
      <CreatorTokenCueCard
        vm={tokenCueVM}
        hearts={tokenCueVM.hearts}
        diamonds={tokenCueVM.diamonds}
        hearted={false}
        onHeart={noop}
        onStar={noop}
        onDemoProfile={noop}
        onToast={noop}
      />
    ),
  },
  {
    id: "presale-cue-card",
    label: l("presale-cue-card"),
    category: c("presale-cue-card"),
    renderWidth: 224,
    render: () => (
      <PreSaleCueCard
        vm={presaleCueVM}
        hearts={presaleCueVM.hearts}
        diamonds={presaleCueVM.diamonds}
        hearted={false}
        onHeart={noop}
        onStar={noop}
        onDemoProfile={noop}
        onToast={noop}
      />
    ),
  },
  {
    id: "presale-timeline-embed",
    label: l("presale-timeline-embed"),
    category: c("presale-timeline-embed"),
    renderWidth: 380,
    // The presale from the user's For You screenshot — the REAL cuecards
    // PreSaleCueCard mounted with the ANCR reference data, in the HORIZONTAL
    // timeline layout the feed now renders (art+PRESALE-badge left, content
    // right, ◆/♥ bottom). Distinct from presale-cue-card (the vertical grid).
    render: () => (
      <PreSaleCueCard
        vm={ancrTimelinePresaleVM}
        hearts={ancrTimelinePresaleVM.hearts}
        diamonds={ancrTimelinePresaleVM.diamonds}
        hearted={false}
        onHeart={noop}
        onStar={noop}
        onDemoProfile={noop}
        onToast={noop}
        layout="timeline"
      />
    ),
  },
  {
    id: "prediction-market-cue-card",
    label: l("prediction-market-cue-card"),
    category: c("prediction-market-cue-card"),
    renderWidth: 224,
    render: () => (
      <PredictionMarketCueCard
        vm={marketCueVM}
        hearts={marketCueVM.hearts}
        diamonds={marketCueVM.diamonds}
        hearted={false}
        onHeart={noop}
        onStar={noop}
        onDemoProfile={noop}
        onToast={noop}
      />
    ),
  },
  {
    id: "trending-rail-card",
    label: l("trending-rail-card"),
    category: c("trending-rail-card"),
    renderWidth: 212,
    render: () =>
      railEntry ? (
        <TrendingRailCard
          entry={railEntry}
          rank={1}
          onOpen={noop}
          rankClass="text-sky-300"
          hearts={2400}
          hearted={false}
          onHeart={noop}
          onStar={noop}
        />
      ) : (
        <NeedsContext label="No terminal entry available to mount the rail card." />
      ),
  },
  {
    id: "terminal-token-row-board",
    label: l("terminal-token-row-board"),
    category: c("terminal-token-row-board"),
    renderWidth: 380,
    render: () =>
      boardEntry ? (
        <TerminalTokenRow
          entry={boardEntry}
          quickBuyUsd={100}
          onOpen={noop}
          onFastBuy={noop}
        />
      ) : (
        <NeedsContext label="No terminal entry available for the board row." />
      ),
  },
  {
    id: "terminal-token-row-dense",
    label: l("terminal-token-row-dense"),
    category: c("terminal-token-row-dense"),
    renderWidth: 456,
    render: () =>
      dockEntry ? (
        <TerminalTokenRow
          entry={dockEntry}
          quickBuyUsd={100}
          dense
          onOpen={noop}
          onFastBuy={noop}
        />
      ) : (
        <NeedsContext label="No terminal entry available for the dense row." />
      ),
  },
  {
    id: "live-space-card",
    label: l("live-space-card"),
    category: c("live-space-card"),
    renderWidth: 320,
    render: () =>
      liveSpace ? (
        <LiveSpaceCard space={liveSpace} context="feed" />
      ) : (
        <NeedsContext label="No MOCK_LIVE_SPACES entry available." />
      ),
  },
  {
    id: "post-embed-token",
    label: l("post-embed-token"),
    category: c("post-embed-token"),
    renderWidth: 600,
    render: () => (
      <div>
        <div className="rounded-2xl border border-ink-700 p-3">
          <TimelineLaunchCard launch={embedLaunch} />
        </div>
        <div className="mt-1 px-3">
          <MarketEngagementRow
            market={launchToPredictionShape(embedLaunch)}
            hideReply
          />
        </div>
      </div>
    ),
  },
  {
    id: "post-embed-market",
    label: l("post-embed-market"),
    category: c("post-embed-market"),
    renderWidth: 600,
    render: () =>
      embedMarket ? (
        <div>
          <div className="rounded-2xl border border-ink-700 p-3">
            <TimelineMarketCard market={embedMarket} />
          </div>
          <div className="mt-1 px-3">
            <MarketEngagementRow market={embedMarket} hideReply />
          </div>
        </div>
      ) : (
        <NeedsContext label="No demo market available for the market embed." />
      ),
  },
  {
    id: "discovery-token-bubble",
    label: l("discovery-token-bubble"),
    category: c("discovery-token-bubble"),
    renderWidth: 600,
    render: () => <DiscoveryCard item={discoveryTokenItem} />,
  },
  {
    id: "discovery-market-bubble",
    label: l("discovery-market-bubble"),
    category: c("discovery-market-bubble"),
    renderWidth: 600,
    render: () =>
      discoveryMarketItem ? (
        <DiscoveryCard item={discoveryMarketItem} />
      ) : (
        <NeedsContext label="No demo market available for the discovery bubble." />
      ),
  },
  {
    id: "clip-thumb-card",
    label: l("clip-thumb-card"),
    category: c("clip-thumb-card"),
    renderWidth: 260,
    render: () =>
      clipThumbPost ? (
        <ClipThumbCard post={clipThumbPost} onOpen={noop} />
      ) : (
        <NeedsContext label="No video post seed available for the clip thumbnail." />
      ),
  },
  {
    id: "pool-engagement-row",
    label: l("pool-engagement-row"),
    category: c("pool-engagement-row"),
    renderWidth: 220,
    render: () => (
      <PoolEngagementRow poolId={reviewPoolId} buildRepost={buildPoolRepost} />
    ),
  },
  {
    id: "gated-content-wall",
    label: l("gated-content-wall"),
    category: c("gated-content-wall"),
    renderWidth: 560,
    render: () => <GatedContentWall post={gatedPost} />,
  },
  {
    id: "live-space-overlay-ended",
    label: l("live-space-overlay-ended"),
    category: c("live-space-overlay-ended"),
    renderWidth: 560,
    render: () => <LiveSpaceCardOverlay stream={endedStream} />,
  },
  {
    id: "live-space-overlay-scheduled",
    label: l("live-space-overlay-scheduled"),
    category: c("live-space-overlay-scheduled"),
    renderWidth: 560,
    render: () => <LiveSpaceCardOverlay stream={scheduledStream} />,
  },
  {
    id: "live-card-wrapper",
    label: l("live-card-wrapper"),
    category: c("live-card-wrapper"),
    renderWidth: 560,
    // Isolate the wrapper primitive: viewMode="TRADE" shows its unique
    // low-opacity chart-overlay strategy (no LiveKit). The children are a
    // representative LIVE content slot — the wrapper's real full production
    // content is shown by live-space-overlay-ended.
    render: () => (
      <LiveCardWrapper
        href="#"
        className="group block rounded-2xl overflow-hidden border border-ink-600 relative hover:border-white transition w-full aspect-[16/9] min-h-[240px]"
        backgroundUrl="https://picsum.photos/seed/trade-space/1280/720"
        streamId="review-stream-wrapper"
        roomName={null}
        cameraHostIdentity={null}
        hostCameraOn={false}
        viewMode="TRADE"
      >
        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/55 to-black/85 pointer-events-none" />
        <div className="relative flex h-full flex-col justify-between px-7 py-6">
          <span className="self-start inline-flex items-center gap-1.5 rounded-md bg-ink-600 px-2.5 py-1 text-[10px] font-extrabold tracking-wider text-white">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400" />
            LIVE · TRADE
          </span>
          <h3 className="text-xl font-bold leading-tight text-white drop-shadow">
            Trade-mode room — wrapper chart-overlay strategy
          </h3>
        </div>
      </LiveCardWrapper>
    ),
  },

  // ── Marketplace ───────────────────────────────────────────────────
  {
    id: "diamond-bundle-card",
    label: l("diamond-bundle-card"),
    category: c("diamond-bundle-card"),
    renderWidth: 224,
    render: () =>
      bundle ? (
        <DiamondBundleCard bundle={bundle} owned={false} onBuy={noop} />
      ) : (
        <NeedsContext label="No demo diamond bundle available." />
      ),
  },
  {
    id: "trending-diamond-card",
    label: l("trending-diamond-card"),
    category: c("trending-diamond-card"),
    renderWidth: 168,
    render: () =>
      trendingDiamond ? (
        <TrendingDiamondCard diamond={trendingDiamond} onEngagement={noop} />
      ) : (
        <NeedsContext label="No demo diamond available." />
      ),
  },
  {
    id: "diamond-profile-card",
    label: l("diamond-profile-card"),
    category: c("diamond-profile-card"),
    renderWidth: 260,
    render: () => (
      <DiamondProfileCard
        handle="satoshi"
        verified
        diamonds={40000}
        openOn="click"
        className="relative flex h-14 w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-ink-800 px-3"
      >
        <span className="text-sm font-semibold text-white">@satoshi</span>
        <span className="ml-auto text-xs text-ink-400">click / hover →</span>
      </DiamondProfileCard>
    ),
  },
  {
    id: "auction-card",
    label: l("auction-card"),
    category: c("auction-card"),
    renderWidth: 244,
    render: () =>
      nftAuction ? (
        <AuctionCard auction={nftAuction} onBid={noop} />
      ) : (
        <NeedsContext label="No demo NFT auction available." />
      ),
  },
  {
    id: "loot-box-card",
    label: l("loot-box-card"),
    category: c("loot-box-card"),
    renderWidth: 244,
    render: () =>
      lootAuction ? (
        <LootBoxCard auction={lootAuction} onBid={noop} />
      ) : (
        <NeedsContext label="No demo loot-box auction available." />
      ),
  },
  {
    id: "collection-card",
    label: l("collection-card"),
    category: c("collection-card"),
    renderWidth: 300,
    render: () =>
      collection ? (
        <CollectionCard collection={collection} onMint={noop} onEngagement={noop} />
      ) : (
        <NeedsContext label="No demo collection available." />
      ),
  },
  {
    id: "minting-cue-card",
    label: l("minting-cue-card"),
    category: c("minting-cue-card"),
    renderWidth: 316,
    render: () =>
      collection ? (
        <MintingCueCard collection={collection} onMint={noop} onEngagement={noop} />
      ) : (
        <NeedsContext label="No demo collection available." />
      ),
  },
  {
    id: "trending-cue-card",
    label: l("trending-cue-card"),
    category: c("trending-cue-card"),
    renderWidth: 168,
    render: () =>
      collection ? (
        <TrendingCueCard collection={collection} rank={1} onEngagement={noop} />
      ) : (
        <NeedsContext label="No demo collection available." />
      ),
  },

  // ── Launchpad ─────────────────────────────────────────────────────
  {
    id: "creator-token-card",
    label: l("creator-token-card"),
    category: c("creator-token-card"),
    renderWidth: 224,
    render: () => <CreatorTokenCard launch={tokenLaunch} compact />,
  },
  {
    id: "creator-token-card-dense",
    label: l("creator-token-card-dense"),
    category: c("creator-token-card-dense"),
    renderWidth: 200,
    render: () => <CreatorTokenCard launch={tokenLaunch} dense />,
  },
  {
    id: "live-prediction-card",
    label: l("live-prediction-card"),
    category: c("live-prediction-card"),
    renderWidth: 360,
    render: () =>
      embedMarket ? (
        <LivePredictionCard market={embedMarket} />
      ) : (
        <NeedsContext label="No demo market available for the prediction card." />
      ),
  },
  {
    id: "live-prediction-card-dense",
    label: l("live-prediction-card-dense"),
    category: c("live-prediction-card-dense"),
    renderWidth: 240,
    render: () =>
      embedMarket ? (
        <LivePredictionCard market={embedMarket} compact dense />
      ) : (
        <NeedsContext label="No demo market available for the dense prediction tile." />
      ),
  },
  {
    id: "liquidity-repost-card",
    label: l("liquidity-repost-card"),
    category: c("liquidity-repost-card"),
    renderWidth: 460,
    render: () => <LiquidityRepostCard repost={liquidityRepost} />,
  },
  {
    id: "pump-max-card",
    label: l("pump-max-card"),
    category: c("pump-max-card"),
    renderWidth: 380,
    render: () =>
      pumpMaxLaunch ? (
        <PumpMaxCard launch={pumpMaxLaunch} />
      ) : (
        <NeedsContext label="No FAKE_PUMP_MAX entry available." />
      ),
  },
  {
    id: "tv2-profile-hover-card",
    label: l("tv2-profile-hover-card"),
    category: c("tv2-profile-hover-card"),
    renderWidth: 300,
    render: () => <Tv2ProfileHoverCard p={tv2Profile} />,
  },

  // ── Streams ───────────────────────────────────────────────────────
  {
    id: "live-card",
    label: l("live-card"),
    category: c("live-card"),
    renderWidth: 320,
    render: () =>
      liveStreamVM ? (
        <LiveCard stream={liveStreamVM} onOpen={noop} />
      ) : (
        <NeedsContext label="No FAKE_LIVE_SPACES seed available." />
      ),
  },
  {
    id: "clip-card",
    label: l("clip-card"),
    category: c("clip-card"),
    renderWidth: 200,
    render: () =>
      clipVM ? (
        <ClipCard clip={clipVM} />
      ) : (
        <NeedsContext label="No MOCK_CLIPS seed available." />
      ),
  },
  {
    id: "replay-card",
    label: l("replay-card"),
    category: c("replay-card"),
    renderWidth: 320,
    render: () =>
      replayVM ? (
        <ReplayCard replay={replayVM} />
      ) : (
        <NeedsContext label="No FAKE_ENDED_SPACES seed available." />
      ),
  },

  // ── LiveRoom ──────────────────────────────────────────────────────
  {
    id: "decks-token-card",
    label: l("decks-token-card"),
    category: c("decks-token-card"),
    renderWidth: 210,
    render: () => (
      <DecksTokenCard
        launch={tokenLaunch}
        tone="green"
        onOpen={noop}
        onMenu={noop}
      />
    ),
  },
  {
    id: "pinned-token-card",
    label: l("pinned-token-card"),
    category: c("pinned-token-card"),
    renderWidth: 300,
    render: () => (
      <PinnedTokenCard
        emoji="🐸"
        ticker={tokenLaunch.ticker}
        name={tokenLaunch.name}
        marketCapUsd={2_840_000}
        change24h={12.4}
        chartSeries={[3, 4, 3.5, 5, 6, 5.5, 7, 8, 7.5, 9]}
        footnote="Pinned by host"
        menuLabel={`$${tokenLaunch.ticker}`}
        actions={pinnedActions}
        onActivate={noop}
      />
    ),
  },
  {
    id: "agent-pinned-bubble",
    label: l("agent-pinned-bubble"),
    category: c("agent-pinned-bubble"),
    renderWidth: 220,
    render: () => (
      <AgentPinnedBubble ticker={tokenLaunch.ticker} status="active" creator={tokenLaunch.creator} onClick={noop} />
    ),
  },
  {
    id: "pinned-overlay-bubble",
    label: l("pinned-overlay-bubble"),
    category: c("pinned-overlay-bubble"),
    renderWidth: 260,
    render: () => (
      <PinnedOverlayBubble item={pinnedItem} onClose={noop} onActivate={noop} />
    ),
  },

  // ── Portfolio ─────────────────────────────────────────────────────
  {
    id: "collectible-card",
    label: l("collectible-card"),
    category: c("collectible-card"),
    renderWidth: 220,
    render: () => <CollectibleCard tier="gold" serial={142} />,
  },

  // ── Other ─────────────────────────────────────────────────────────
  {
    id: "bounty-card",
    label: l("bounty-card"),
    category: c("bounty-card"),
    renderWidth: 380,
    render: () =>
      bounty ? (
        <BountyCard bounty={bounty} onAction={noop} />
      ) : (
        <NeedsContext label="No demo bounty available." />
      ),
  },
  {
    id: "kpi-cue-card",
    label: l("kpi-cue-card"),
    category: c("kpi-cue-card"),
    renderWidth: 260,
    render: () => (
      <KpiCueCard
        icon={<TrendingUp size={18} />}
        label="Revenue (30d)"
        value="$284.5K"
        delta="+12.4%"
        tone="brand"
      />
    ),
  },
  {
    id: "mobile-feed-card",
    label: l("mobile-feed-card"),
    category: c("mobile-feed-card"),
    renderWidth: 380,
    render: () =>
      feedPost ? (
        <MobileFeedCard post={feedPost} />
      ) : (
        <NeedsContext label="No MOCK_FOR_YOU_POSTS seed available." />
      ),
  },

  // ── Live Room v2 (ContentSlot board / SpeakerGrid / drawers / overlays) ──
  {
    id: "content-slot-chart",
    label: l("content-slot-chart"),
    category: c("content-slot-chart"),
    renderWidth: 400,
    render: () => <ContentSlot mode="chart" chart={contentChartToken} />,
  },
  {
    id: "content-slot-streamer",
    label: l("content-slot-streamer"),
    category: c("content-slot-streamer"),
    renderWidth: 400,
    render: () => (
      <ContentSlot
        mode="streamer"
        chart={contentChartToken}
        videoHost={contentVideoHost}
      />
    ),
  },
  {
    id: "speaker-tile",
    label: l("speaker-tile"),
    category: c("speaker-tile"),
    renderWidth: 120,
    render: () => (
      <SpeakerTile host={speakerHost} isSpeaker role="speaker" micOn />
    ),
  },
  {
    id: "max-cohost-tile",
    label: l("max-cohost-tile"),
    category: c("max-cohost-tile"),
    renderWidth: 120,
    render: () => <MaxCoHostTile micOn />,
  },
  {
    id: "pinned-bubble-presale",
    label: l("pinned-bubble-presale"),
    category: c("pinned-bubble-presale"),
    renderWidth: 340,
    render: () => <PinnedItemBubble item={pinnedPresaleItem} />,
  },
  {
    id: "pinned-bubble-pool",
    label: l("pinned-bubble-pool"),
    category: c("pinned-bubble-pool"),
    renderWidth: 340,
    render: () => <PinnedItemBubble item={pinnedPoolItem} />,
  },
  {
    id: "pinned-bubble-market",
    label: l("pinned-bubble-market"),
    category: c("pinned-bubble-market"),
    renderWidth: 340,
    render: () => <PinnedItemBubble item={pinnedMarketItem} />,
  },
  {
    id: "pinned-bubble-post",
    label: l("pinned-bubble-post"),
    category: c("pinned-bubble-post"),
    renderWidth: 340,
    render: () => <PinnedItemBubble item={pinnedPostItem} />,
  },
  {
    id: "superchat-card",
    label: l("superchat-card"),
    category: c("superchat-card"),
    renderWidth: 340,
    render: () => <SuperChatCard sc={drawerSuperChat} onRead={noop} />,
  },
  {
    id: "chart-pin-card",
    label: l("chart-pin-card"),
    category: c("chart-pin-card"),
    renderWidth: 340,
    render: () => <ChartPinCard ticker="SIGMA" onUnpin={noop} onActivate={noop} />,
  },
  {
    id: "superchat-slide-in",
    label: l("superchat-slide-in"),
    category: c("superchat-slide-in"),
    renderWidth: 360,
    render: () => (
      <div className="relative h-[200px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <SuperChatSlideIn sc={incomingSuperChat} onRead={noop} />
      </div>
    ),
  },
  {
    id: "superchat-celebration",
    label: l("superchat-celebration"),
    category: c("superchat-celebration"),
    renderWidth: 360,
    render: () => <SuperChatCelebrationDemo />,
  },
  {
    id: "ad-player-overlay",
    label: l("ad-player-overlay"),
    category: c("ad-player-overlay"),
    renderWidth: 560,
    // Two states side-by-side: creator-skippable (a 5s YouTube-style gate that
    // flips "Skip in Ns" → "Skip Ad", plus the "1 / 2" back-to-back queue chip)
    // and fully forced (no skip control at all).
    render: () => (
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="mb-1 text-[11px] font-semibold text-ink-400">
            Skippable — 5s gate + queue
          </div>
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
            <AdPlayerOverlay
              ad={reviewImageAd}
              onEnded={noop}
              skippable
              skipAfterSec={5}
              queuePosition={{ index: 0, total: 2 }}
            />
          </div>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-ink-400">
            Forced — no skip
          </div>
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
            <AdPlayerOverlay
              ad={reviewImageAd}
              onEnded={noop}
              skippable={false}
              queuePosition={{ index: 1, total: 2 }}
            />
          </div>
        </div>
      </div>
    ),
  },
  {
    id: "decks-dex-row",
    label: l("decks-dex-row"),
    category: c("decks-dex-row"),
    renderWidth: 360,
    render: () => (
      <div className="flex h-[220px] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <DexPanel query="" onOpen={noop} onMenu={noop} />
      </div>
    ),
  },
  {
    id: "decks-prediction-card",
    label: l("decks-prediction-card"),
    category: c("decks-prediction-card"),
    renderWidth: 220,
    render: () =>
      decksMarket ? (
        <DecksPredictionCard market={decksMarket} onOpen={noop} onMenu={noop} />
      ) : (
        <NeedsContext label="No Decks MARKETS seed available." />
      ),
  },
  {
    id: "decks-pool-card",
    label: l("decks-pool-card"),
    category: c("decks-pool-card"),
    renderWidth: 220,
    render: () =>
      decksPool ? (
        <DecksPoolCard pool={decksPool} onOpen={noop} onMenu={noop} />
      ) : (
        <NeedsContext label="No Decks POOLS seed available." />
      ),
  },
  {
    id: "decks-nft-card",
    label: l("decks-nft-card"),
    category: c("decks-nft-card"),
    renderWidth: 200,
    render: () =>
      decksNftBundle ? (
        <DiamondAccountProvider initialSolBalance={12} onchainLive={false}>
          <DecksNftCard
            bundle={decksNftBundle}
            owned={false}
            onBuy={noop}
            onMenu={noop}
          />
        </DiamondAccountProvider>
      ) : (
        <NeedsContext label="No demo diamond bundle available." />
      ),
  },
  {
    id: "token-intel-callouts",
    label: l("token-intel-callouts"),
    category: c("token-intel-callouts"),
    renderWidth: 340,
    render: () => (
      <div className="h-[340px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310] p-2">
        <TokenCalloutsPanel token={tokenLaunch} onOpenMenu={noop} />
      </div>
    ),
  },
  {
    id: "live-chat-row",
    label: l("live-chat-row"),
    category: c("live-chat-row"),
    renderWidth: 360,
    render: () => (
      <div className="flex h-[360px] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <ReviewLiveChatTab />
      </div>
    ),
  },
  {
    id: "stage-max-chat",
    label: l("stage-max-chat"),
    category: c("stage-max-chat"),
    renderWidth: 360,
    render: () => (
      <div className="flex h-[360px] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <StageChatTab currentUser={chatUser} canPost open />
      </div>
    ),
  },
  {
    id: "requests-tab",
    label: l("requests-tab"),
    category: c("requests-tab"),
    renderWidth: 360,
    render: () => (
      <div className="flex h-[360px] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <RequestsTab
          requests={reviewRequests}
          stage={reviewStage}
          speakerCount={3}
          cohostCount={1}
          videoCount={1}
          onAccept={noop}
          onDecline={noop}
          onToggleCohost={noop}
          onToggleVideo={noop}
          onToggleMute={noop}
          onRemoveFromStage={noop}
          // Review harness — inert. `canBan` is left at its false default,
          // which is also exactly what a co-host sees in the real room, so
          // this card reviews the non-creator variant of the roster.
          onKick={noop}
          onBan={noop}
        />
      </div>
    ),
  },
  {
    id: "minimized-bubble",
    label: l("minimized-bubble"),
    category: c("minimized-bubble"),
    renderWidth: 320,
    // MinimizedBubble is position:fixed — the translateZ(0) transform makes the
    // fixed pill anchor to THIS box (viewport corner otherwise).
    render: () => (
      <div
        className="relative h-[150px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]"
        style={{ transform: "translateZ(0)" }}
      >
        <MinimizedBubble
          meta={minimizedMeta}
          hostAvatarUrl={null}
          onRestore={noop}
          onClose={noop}
        />
      </div>
    ),
  },
  {
    id: "clip-rec-bubble",
    label: l("clip-rec-bubble"),
    category: c("clip-rec-bubble"),
    renderWidth: 320,
    render: () => (
      // In-context placement preview so the REC bubble's REAL position is
      // reviewable: a mock video board with a bottom-left @handle name bubble,
      // and the REC bubble bottom-left RAISED above it (never covering it).
      <div className="relative h-[190px] w-full overflow-hidden rounded-xl bg-[#0d1310]">
        <div
          className="pointer-events-none absolute inset-0 z-10 rounded-xl animate-pulse"
          style={{ boxShadow: "inset 0 0 0 2px rgba(239,68,68,0.75)" }}
          aria-hidden
        />
        <div className="absolute bottom-2 left-2 z-20 inline-flex items-center gap-1 rounded-md bg-gradient-to-t from-black/80 to-black/40 px-1.5 py-0.5 text-[11px] font-bold text-white">
          @satoshi
          <span className="ml-0.5 inline-block h-3 w-3 rounded-[2px] bg-amber-400" />
        </div>
        <div className="absolute bottom-10 left-2 z-30">
          <ClipRecBubble elapsed={37} max={CLIP_MAX_SEC} onStop={noop} />
        </div>
      </div>
    ),
  },
  {
    id: "reactions-overlay",
    label: l("reactions-overlay"),
    category: c("reactions-overlay"),
    renderWidth: 320,
    render: () => (
      <div className="relative h-[380px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <ReactionsOverlay reactions={floatingReactions} />
      </div>
    ),
  },
  {
    id: "topbar-reward-fx",
    label: l("topbar-reward-fx"),
    category: c("topbar-reward-fx"),
    renderWidth: 505,
    render: () => <TopBarRewardFxDemo />,
  },

  // ── Timeline (PostCard base + embeds) ───────────────────────────────
  {
    id: "postcard-base",
    label: l("postcard-base"),
    category: c("postcard-base"),
    renderWidth: 600,
    render: () => <PostCard post={basePost} viewerUserId="review-viewer" />,
  },
  {
    id: "postcard-quoted-embed",
    label: l("postcard-quoted-embed"),
    category: c("postcard-quoted-embed"),
    renderWidth: 560,
    render: () => <PostCard post={quotedInnerPost} embedded />,
  },
  {
    id: "postcard-presale-qcard",
    label: l("postcard-presale-qcard"),
    category: c("postcard-presale-qcard"),
    renderWidth: 560,
    render: () => (
      <PostCard post={presaleQcardPost} viewerUserId="review-viewer" />
    ),
  },

  // ── Launchpad / Dock (feature-branch dock view) ─────────────────────
  {
    id: "dock-token-semi-view",
    label: l("dock-token-semi-view"),
    category: c("dock-token-semi-view"),
    renderWidth: 460,
    render: () => <DockTokenSemiView token={dockToken} onExpand={noop} />,
  },
];

// ─────────────────────────────────────────────────────────────────────
// Open-items review — the four variants still open for redesign, each shown
// in its REAL surrounding UI (not isolated) so the reviewer can see exactly
// where it lives and what it should look like. Rendered by the client's
// "Open Items" tab; label + grep-verified "Where it appears" come from
// reviewCardBaseSpecById, and each carries its original flag note.
// ─────────────────────────────────────────────────────────────────────

export interface OpenReviewItem {
  /** Matches a reviewCardBaseSpecs id (drives label + Where-it-appears). */
  id: string;
  /** The reviewer's original flag note (why this is still open). */
  flagNote: string;
  /** One line describing the mock surround shown in this panel. */
  contextNote: string;
  render: () => ReactNode;
}

// A second organic post for the discovery-feed context (distinct from basePost
// so the two feed rows aren't identical).
const openFeedPost = MOCK_FOR_YOU_POSTS[1] ?? feedPost ?? basePost;

export const openReviewItems: OpenReviewItem[] = [
  {
    id: "decks-dex-row",
    flagNote:
      "seems squished in this view? if this is correct it needs a second look",
    contextNote:
      "inside a mock of the Live Room's pull-down Decks drawer with the DEX tab active — the pool rows as they read over the video board.",
    render: () => (
      <div className="mx-auto w-full max-w-[380px] overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310] shadow-2xl shadow-black/50">
        <div className="flex justify-center pt-2">
          <div className="h-1 w-10 rounded-full bg-white/25" />
        </div>
        <div className="flex items-center gap-1 px-3 pb-1.5 pt-2 text-[11px] font-bold">
          {["Drawer", "DEX", "Callouts", "Trades"].map((t) => (
            <span
              key={t}
              className={
                "rounded-full px-2.5 py-1 " +
                (t === "DEX"
                  ? "bg-green-500/20 text-green-300"
                  : "text-ink-400")
              }
            >
              {t}
            </span>
          ))}
        </div>
        <div className="h-[280px] overflow-hidden border-t border-white/[0.06]">
          <DexPanel query="" onOpen={noop} onMenu={noop} />
        </div>
      </div>
    ),
  },
  {
    id: "bounty-card",
    flagNote: "needs full redesign",
    contextNote:
      "on a mock of the Bag Work bounties board — the card as one tile in the responsive grid.",
    render: () =>
      bounty ? (
        <div className="w-full rounded-2xl border border-white/10 bg-[#0b0e12] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-black text-white">Bag Work</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-300">
                Bounties
              </span>
            </div>
            <span className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-ink-300">
              Open · Newest
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BountyCard bounty={bounty} onAction={noop} />
            <div className="hidden min-h-[160px] rounded-2xl border border-dashed border-white/10 bg-white/[0.02] sm:block" />
          </div>
        </div>
      ) : (
        <NeedsContext label="No demo bounty available." />
      ),
  },
  {
    id: "discovery-token-bubble",
    flagNote: "needs full redesign",
    contextNote:
      "spliced between two organic For You posts — its real placement as the algorithmic DISCOVER token injection.",
    render: () => (
      <div className="mx-auto w-full max-w-[600px] overflow-hidden rounded-2xl border border-white/10 bg-[#0a0c0f]">
        <PostCard post={basePost} viewerUserId="review-viewer" />
        <DiscoveryCard item={discoveryTokenItem} />
        <PostCard post={openFeedPost} viewerUserId="review-viewer" />
      </div>
    ),
  },
  {
    id: "reactions-overlay",
    flagNote:
      "floating emojis go up the entire screen and constitute a video overlay — a clipper mid-edit would catch them as normal floating emojis for the rest of the audience.",
    contextNote:
      "floating over a mock live-room video board — the emojis rise the full height and are also captured into the recording/overlay.",
    render: () => (
      <div className="relative mx-auto aspect-video w-full max-w-[520px] overflow-hidden rounded-2xl border border-white/10 bg-[#0d1310]">
        <div className="absolute inset-0 bg-gradient-to-br from-[#132018] via-[#0c110e] to-[#0a0c0f]" />
        <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-[10px] font-extrabold uppercase tracking-widest text-white">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400" />
          Live
        </span>
        <span className="absolute bottom-2 left-2 z-10 inline-flex items-center gap-1 rounded-md bg-gradient-to-t from-black/80 to-black/40 px-2 py-1 text-[11px] font-bold text-white">
          @satoshi · Host
        </span>
        <ReactionsOverlay reactions={floatingReactions} />
      </div>
    ),
  },
];
