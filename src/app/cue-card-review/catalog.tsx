"use client";

// Catalog of every reviewable cue-card variant, each wired to representative
// mock data drawn from the EXISTING seeds (no new fixtures invented). Imported
// only by the /cue-card-review client, so the whole module lives in the client
// bundle. Mock DATA is built at module scope (deterministic); the card JSX is
// produced by each `render()` and only mounted after the tool flags `mounted`
// (avoids SSR/Date hydration diffs).

import type { ReactNode } from "react";

import { reviewCardBaseSpecById } from "@/lib/cuecards/reviewCardBaseSpecs";

// Timeline / cuecards family
import { CreatorTokenCueCard } from "@/components/cuecards/CreatorTokenCueCard";
import { PreSaleCueCard } from "@/components/cuecards/PreSaleCueCard";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import {
  launchToTokenCueVM,
  launchToPresaleCueVM,
  marketToCueVM,
} from "@/components/cuecards/adapters";
import type { MarketCueCardVM } from "@/lib/cuecards/types";
import {
  TrendingRailCard,
  railStatsForEntry,
} from "@/components/launchpad/TrendingRailCard";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import { terminalColumns } from "@/components/launchpad/terminalData";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { LiveSpaceCard } from "@/components/feed/LiveSpacesGrid";
import { MOCK_LIVE_SPACES } from "@/lib/mock-content";
import { PHASE2_DEMO_QCARDS } from "@/components/feed/phase2DemoQCards";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { LaunchCueCard } from "@/components/launchpad/LaunchCueCard";
import { LivePredictionCard } from "@/components/prediction-markets/LivePredictionCard";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";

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

export interface ReviewVariant {
  id: string;
  label: string;
  category: "Timeline" | "Marketplace";
  /** Width of the centering box we mount the card in (its real render size). */
  renderWidth: number;
  render: () => ReactNode;
}

// ── shared no-op engagement surface (the cue cards are pure prop-driven) ──
const noop = () => {};

// ── mock data from existing seeds ─────────────────────────────────────
const tokenLaunch = FAKE_SIGMA_LAUNCHES[0];
const presaleLaunch = FAKE_SIGMA_LAUNCHES[3] ?? FAKE_SIGMA_LAUNCHES[0];
const tokenCueVM = launchToTokenCueVM(tokenLaunch);
const presaleCueVM = launchToPresaleCueVM(presaleLaunch);

const demoMarket = PHASE2_DEMO_QCARDS[2]?.quotedMarket ?? null;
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
const marketCueVM: MarketCueCardVM =
  (demoMarket && marketToCueVM(demoMarket)) || FALLBACK_MARKET_VM;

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

const bundle = demoDiamondMarket().bundles[0] ?? null;
const trendingDiamond = demoDiamonds()[0] ?? null;
const collections = demoCollections();
const collection = collections[0] ?? null;
const auctions = demoAuctions();
const nftAuction = auctions.find((a) => a.kind === "NFT") ?? auctions[0] ?? null;
const lootAuction =
  auctions.find((a) => a.kind === "LOOT_BOX") ?? auctions[0] ?? null;

function NeedsContext({ label }: { label: string }) {
  return (
    <div className="flex h-40 w-full items-center justify-center rounded-2xl border border-dashed border-amber-500/50 bg-amber-500/5 px-6 text-center text-sm text-amber-300">
      {label}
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
          stats={railStatsForEntry(railEntry)}
          hearts={2400}
          diamonds={5200}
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
          quickBuySol={1}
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
          quickBuySol={1}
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
        <div className="h-[280px] overflow-hidden rounded-2xl border border-ink-700">
          <LaunchCueCard launch={embedLaunch} compact />
        </div>
        <div className="mt-1 max-w-md">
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
          <div className="overflow-hidden rounded-2xl border border-ink-700">
            <LivePredictionCard market={embedMarket} compact />
          </div>
          <div className="mt-1 max-w-md">
            <MarketEngagementRow market={embedMarket} hideReply />
          </div>
        </div>
      ) : (
        <NeedsContext label="No demo market available for the market embed." />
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
];
