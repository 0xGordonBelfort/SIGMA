"use client";

// DockNftSemiView — the SEMI-EXPANDED NFT trade modal for the Docking
// Station. Founder 2026-10-08; the creator-token modal is the reference and
// this follows its pattern rather than inventing one.
//
// ── WHAT IS REUSED, NOT REBUILT ──────────────────────────────────────
// Every structural block comes from semiShared.tsx, the same file the token
// (DockSemiExpanded) and the prediction market (DockMarketSemiRedesign)
// mount: SemiBannerHeader, SemiBand, SemiChartBox, SemiDrawer,
// SemiActionBar, SemiBoltNotice, SemiTabStrip, SEMI_CTRL, ExpandButton. Plus
// RoomLeaderboardPanel for the holders board and CreatorChatBody for chat.
//
// ── THE TWO VARIANTS, mirroring the token's own split ────────────────
//   sigmaLaunched  the collection's banner, the NFT staggered half over its
//                  bottom edge, and the SELLER's @handle with Follow. This is
//                  the seller-promotion surface — the founder's "promote
//                  sellers the same way we promote token creators".
//   aggregated     a compact identity strip. No banner, no stagger, no
//                  Follow: an aggregated listing's seller is an address we
//                  indexed, not an account, and a Follow button pointed at
//                  nobody is the kind of dead control this codebase keeps
//                  arguing itself out of.
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS NO LONGER A DESIGN MOUNT. WHAT IS REAL, WHAT REFUSES, AND WHY.
// ─────────────────────────────────────────────────────────────────────────────
// It used to read `const c = DEMO_COLLECTION` at MODULE SCOPE, so the modal
// could only ever show Netizens. It now takes `collectionKey` + `itemIndex`
// and reads the live payloads through src/lib/marketplace/client.ts.
//
//   REAL (db / derived)      the item (composited art, rarity rank, traits),
//                            the collection's identity, supply, chain,
//                            standard, creator, owners and about; the holders
//                            cap table; the analytics series; the backend chat
//                            room; Follow and the alerts bell; the lister's
//                            holdings.
//   HONESTLY STAMPED (mock)  every listing / price / floor figure. There is no
//                            Listing model, so those are synthesized server
//                            side and arrive with GAP_LISTINGS(mocked: true)
//                            attached. Wherever one is rendered this file
//                            prints a SAMPLE chip beside it, derived from the
//                            payload rather than tracked as a boolean.
//   REFUSES OUT LOUD         quick buy and Buy Now. They quote for real, and
//                            the quote's `refusal` prose is rendered in the
//                            modal's own notice. There is no NFT settlement
//                            path (GAP_NFT_SETTLEMENT) — see purchase.ts, and
//                            do not "make the buy button work" here.
//   PROCESS MEMORY           offers. createOffer writes a real row that dies
//                            on restart and escrows nothing; the drawer says
//                            so in the drawer, sourced from the payload's gap.
//   WITHHELD BY POLICY       a third party's token balances in the σ drawer.
//                            The loader never issues that query — there is no
//                            money read-visibility policy in this product —
//                            and the drawer says so, never "none".
//
// ── THE RULE EVERY BLOCK FOLLOWS ─────────────────────────────────────
// Per BLOCK, never per page: real data renders; a genuinely EMPTY real table
// falls back to this file's fixture so the design stays reviewable AND is
// marked sample; a FAILED request shows an inline retry and NEVER a fixture
// (a DB failure must not fall through to sample rows — these rows carry
// prices); loading with no data yet shows a skeleton built from the real
// block's own geometry.
//
// ⚠️ money() AND compactMoney() ARE LIVE. They read the oracle rate pushed in
// by useMarketMoney, which this file mounts ONCE near the top with the
// COLLECTION'S OWN CHAIN. Without that mount every Crypto-view figure here is
// an em dash, because nothing would ever push a rate in. A null value prints
// an em dash by contract — never write `?? 0`.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { AlertTriangle, Bell, EyeOff, RefreshCw, Star, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ExpandButton,
  SEMI_CTRL,
  SemiActionBar,
  SemiBand,
  SemiBannerHeader,
  SemiChartBox,
  SemiDrawer,
  SemiBoltNotice,
  SemiOutsideCatcher,
  SemiReminderBell,
  SemiTabStrip,
} from "./semiShared";
import {
  RoomLeaderboardPanel,
  type RoomLeaderRow,
} from "@/components/chat/RoomLeaderboardPanel";
import {
  CreatorChatBody,
  type CreatorChatSubject,
} from "@/components/prediction-markets/MarketChatAccess";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { TokenAreaSparkline } from "@/components/launchpad/TokenAreaSparkline";
import { DOCK_RANGES, StripStat, type DockRange } from "./DockSemiExpanded";
import { useQuickBuy } from "@/lib/quickbuy";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  cancelOffer,
  createOffer,
  executeBuy,
  quoteBuy,
  useAnalytics,
  useCollection,
  useHoldings,
  useHolders,
  useItem,
  useMarketMoney,
  useOffers,
} from "@/lib/marketplace/client";
import {
  compactMoney,
  count as fmtCount,
  money,
  pct as fmtPct,
  type Currency,
} from "@/lib/marketplace/money";
import { GAP_FLOOR, GAP_LISTINGS, GAP_ROYALTY } from "@/lib/marketplace/gaps";
import type {
  MarketBuyQuote,
  MarketCollection,
  MarketGap,
  MarketHoldings,
  MarketIdentity,
  MarketItem,
  MarketItemArt,
  MarketChain,
  MarketSeries,
} from "@/lib/marketplace/types";
import { promptAfterTrade } from "@/lib/thesis/postTradePrompt";
import { nftTrade } from "@/lib/thesis/postTradeAssets";
import {
  DEFAULT_OFFER_DURATION,
  DEMO_COLLECTION,
  OFFER_DURATIONS,
  type DemoNft,
} from "@/lib/marketplace-demo";

/** A collection's chain as a thesis asset names it. */
const NFT_THESIS_CHAIN: Record<MarketChain, "solana" | "ethereum" | "robinhood"> = {
  Solana: "solana",
  Ethereum: "ethereum",
  Robinhood: "robinhood",
};

/* ════════════════════════════════════════════════════════════════════
   THE FIXTURE FALLBACK — one place, mapped onto the WIRE CONTRACT
   ════════════════════════════════════════════════════════════════════ */

/** The fixture is mapped to MarketCollection / MarketItem rather than read in
 *  its own shape, so the whole render path below types against the wire
 *  contract and exactly ONE block knows the fixture exists. That is what keeps
 *  the fallback from quietly becoming a second rendering path — the failure
 *  mode where the sample view and the real view drift apart.
 *
 *  ⚠️ IT IS STAMPED `source: "mock"` AND CARRIES ITS GAPS. "Is this sample
 *  data" is DERIVED from what was rendered (`isSample(source)`), never tracked
 *  as a separate boolean, so the chip cannot drift out of step with the
 *  figures beside it. */
const FX = DEMO_COLLECTION;

const FALLBACK_COLLECTION: MarketCollection = {
  source: "mock",
  gaps: [GAP_LISTINGS(true), GAP_FLOOR(true), GAP_ROYALTY(true)],
  id: FX.slug,
  slug: FX.slug,
  name: FX.name,
  symbol: null,
  verified: FX.verified,
  chain: FX.chain,
  standard: FX.standard,
  creator: {
    handle: FX.creator,
    displayName: FX.name,
    avatarUrl: null,
    wallet: null,
    verified: FX.creatorVerified,
    badges: [],
    href: `/profile/${FX.creator}`,
  },
  items: FX.items,
  minted: FX.items,
  supply: FX.items,
  status: "LIVE",
  // The fixture's own "Jan 2026", as an ISO date so the Info tab formats it
  // through the same Date path a real createdAt takes. Epoch 0 here would
  // print "Jan 1970" and read as a bug rather than as sample data.
  createdIso: "2026-01-15T00:00:00.000Z",
  clockIso: null,
  royaltyPct: FX.royaltyPct,
  address: FX.address,
  explorer: FX.explorer,
  explorerUrl: null,
  website: FX.website,
  x: FX.x,
  about: FX.about,
  avatarUrl: null,
  bannerUrl: null,
  glyph: FX.name.slice(0, 1),
  tier: null,
  mintPriceUsd: null,
  category: "PFPs",
  floorUsd: FX.floorUsd,
  floor1dPct: FX.floor1dPct,
  topOfferUsd: FX.topOfferUsd,
  vol24hUsd: FX.vol24hUsd,
  volTotalUsd: FX.volTotalUsd,
  listed: FX.listed,
  listedPct: FX.listedPct,
  owners: FX.owners,
  ownersPct: FX.ownersPct,
  art: FX.art,
  traitCategories: FX.traitCategories,
};

function fixtureItem(n: DemoNft, index: number): MarketItem {
  return {
    id: n.id,
    index,
    num: n.num,
    name: `${FX.name} #${n.num}`,
    imageUrl: null,
    art: { bg: n.bg, fig: n.fig },
    rank: n.rank,
    rarityScore: null,
    traits: n.traits.map((t) => ({
      label: t.label,
      value: t.value,
      count: t.count,
      pct: t.pct,
    })),
    owner: null,
    minted: false,
    mintedIso: null,
    mintPriceUsd: null,
    chain: FX.chain,
    assetId: null,
    listed: n.listed,
    priceUsd: n.priceUsd,
    lastSaleUsd: n.lastSaleUsd,
    topOfferUsd: n.topOfferUsd,
    listedAgoMin: n.listedAgoMin,
    lastSaleAgoMin: n.lastSaleAgoMin,
    transferredAgoMin: n.transferredAgoMin,
    createdAgoMin: n.createdAgoMin,
  };
}

/** The fallback item is picked by the requested index so two different cards
 *  do not fall back to the same picture — the fixture has 60 items and a real
 *  collection has thousands, so it wraps. */
function fallbackItemFor(index: number): MarketItem {
  const list = FX.items_;
  const i = ((index % list.length) + list.length) % list.length;
  return fixtureItem(list[i], index);
}

/* ════════════════════════════════════════════════════════════════════
   SMALL SHARED PIECES
   ════════════════════════════════════════════════════════════════════ */

/** Real sources are "db", "chain" and "derived". Everything else — a fixture
 *  we substituted, or a figure the server itself synthesized — is sample. */
function isSample(source: string | null | undefined): boolean {
  return source !== "db" && source !== "chain" && source !== "derived";
}

/** True when the PRICE figures in a payload are synthesized. Derived from the
 *  gap the loader attached, not from a flag we set at the call site. */
function pricesAreSample(gaps: MarketGap[] | undefined): boolean {
  return !!gaps?.some(
    (g) => (g.field === "listings" || g.field === "floorUsd") && g.mocked
  );
}

function findGap(gaps: MarketGap[] | undefined, field: string): MarketGap | null {
  return gaps?.find((g) => g.field === field) ?? null;
}

/** Shorten an address for display.
 *
 *  ⚠️ NOT imported from lib/marketplace/identity.ts even though that file
 *  exports the identical helper: that module opens with `import "server-only"`
 *  (it reaches Prisma and the badge reader), so importing ANY binding from it
 *  into a client component is a build error. Same four-and-four rule, stated
 *  here for the client half of the contract. */
function shortWallet(addr: string | null | undefined): string {
  if (!addr) return "—";
  return addr.length <= 10 ? addr : `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

/** THE NAVIGATION CONTRACT, rendered.
 *
 *  `MarketIdentity.href` is `/profile/<handle>` or NULL when the wallet
 *  belongs to nobody we know — which is most of a real cap table. Non-null
 *  navigates; null renders a truncated address with NO anchor. Never a link
 *  that goes nowhere. Avatars are SQUARE (the house <Avatar>, `avatar-square`);
 *  CircleAvatar was deleted in the branding pass. Badges go through BadgeRow,
 *  the single app-wide badge path. */
function IdentityChip({
  identity,
  avatarSize = 22,
  badgeSize = 12,
  nameClassName = "truncate text-[12.5px] font-extrabold text-white",
  showAvatar = true,
}: {
  identity: MarketIdentity | null;
  avatarSize?: number;
  badgeSize?: number;
  nameClassName?: string;
  showAvatar?: boolean;
}) {
  if (!identity) {
    return (
      <span className="truncate text-[12.5px] font-bold text-ink-500">
        No named seller
      </span>
    );
  }
  const label = identity.handle
    ? `@${identity.handle}`
    : shortWallet(identity.wallet);
  const inner = (
    <>
      {showAvatar && (
        <Avatar
          src={identity.avatarUrl}
          alt={identity.displayName ?? label}
          size={avatarSize}
          className="shrink-0"
        />
      )}
      <span className={nameClassName}>{label}</span>
      {identity.badges.length > 0 && (
        <BadgeRow badges={identity.badges} size={badgeSize} max={3} />
      )}
    </>
  );
  // No href ⇒ no anchor. A bare wallet is not a dead link to be styled like
  // one — resolveWalletIdentities' "unresolved wallets are simply absent".
  if (!identity.href) {
    return (
      <span className="flex min-w-0 items-center gap-1.5" title={identity.wallet ?? undefined}>
        {inner}
      </span>
    );
  }
  return (
    <Link
      href={identity.href}
      className="flex min-w-0 items-center gap-1.5 transition hover:opacity-80"
      title={`Open ${label}'s profile`}
    >
      {inner}
    </Link>
  );
}

/** A skeleton bar. `aria-hidden` so a screen reader is never read a shape. */
function Bar({ w, h = 10, className }: { w: number | string; h?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block animate-pulse rounded-sm bg-ink-800", className)}
      style={{ width: w, height: h }}
    />
  );
}

/** The INLINE, LOCAL failure. One block failed; the rest of the modal is
 *  still good, so this never replaces the view — and it NEVER substitutes a
 *  fixture (getCollections states the rule: "a DB failure in production must
 *  NOT fall through to sample rows", and it matters more here because these
 *  rows carry prices). */
function InlineFailure({
  what,
  code,
  onRetry,
  compact = false,
}: {
  what: string;
  code?: string | null;
  onRetry: () => void;
  compact?: boolean;
}) {
  useEffect(() => {
    if (code) console.warn(`[nft dock] couldn't load ${what}:`, code);
  }, [what, code]);
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/[0.06]",
        compact ? "px-2.5 py-2" : "px-3 py-2.5"
      )}
      role="alert"
    >
      <AlertTriangle size={13} className="mt-[1px] shrink-0 text-rose-300" />
      <span className="min-w-0 flex-1 text-[11px] font-bold leading-snug text-rose-200">
        Couldn&apos;t load {what}. Try again shortly.
        {/* The machine code stays out of rendered text (no raw internals on
            screen); it is still on the `code` prop for branching and is
            logged for debugging. */}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-rose-400/40 px-2 text-[10.5px] font-extrabold text-rose-200 transition hover:bg-rose-500/15"
      >
        <RefreshCw size={10} />
        Retry
      </button>
    </div>
  );
}

/** The SAMPLE mark. Derived, always — see FALLBACK_COLLECTION's note. */
function SampleChip({
  reason,
  className,
}: {
  reason?: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border border-amber-400/35 bg-amber-400/10 px-1.5 py-[1px] text-[9px] font-black uppercase tracking-[0.12em] text-amber-300",
        className
      )}
      title={reason ?? "Sample data — this figure isn't live."}
      data-testid="dock-nft-sample-chip"
    >
      Sample
    </span>
  );
}

/** A withheld / unavailable section, with the REASON from the payload's gap
 *  rather than a sentence invented here. */
function GapNotice({
  gap,
  icon,
  className,
}: {
  gap: MarketGap | null;
  icon?: ReactNode;
  className?: string;
}) {
  if (!gap) return null;
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 py-2",
        className
      )}
    >
      <span className="mt-[1px] shrink-0 text-ink-400">{icon ?? <EyeOff size={12} />}</span>
      <span className="min-w-0 flex-1 text-[10.5px] font-semibold leading-snug text-ink-400">
        {gap.reason}
      </span>
    </div>
  );
}

/* ── Art ─────────────────────────────────────────────────────────── */

/** The item's picture: the REAL composited art when the render worker has
 *  produced it, else the deterministic trait-derived figure the loader ships
 *  so the tile is never blank (MarketItemArt's own contract).
 *
 *  A plain <img>, not next/image: `imageUrl` is an arbitrary bucket URL on a
 *  host the image optimiser may not have in `remotePatterns`, and a 96px art
 *  tile is not worth a resize round trip. */
function NftTile({
  art,
  imageUrl,
  alt,
  size,
}: {
  art: MarketItemArt;
  imageUrl: string | null;
  alt: string;
  size: number;
}) {
  if (imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageUrl}
        alt={alt}
        className="rounded-2xl object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 100 100"
      shapeRendering="crispEdges"
      className="rounded-2xl"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <rect width="100" height="100" fill={art.bg} />
      <g transform="translate(24.8,24) scale(2.1)">
        <rect x="6" y="5" width="12" height="3" fill={art.fig.hat} />
        <rect x="6" y="8" width="12" height="11" fill={art.fig.skin} />
        <rect x="8" y="12" width="2" height="2" fill="#15131F" />
        <rect x="14" y="12" width="2" height="2" fill="#15131F" />
        <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
        <rect x="5" y="19" width="14" height="5" fill={art.fig.torso} />
        <rect x="11" y="19" width="2" height="5" fill={art.fig.tie} />
      </g>
    </svg>
  );
}

/** The collection banner, drawn into SemiBannerHeader's `bannerOverlay` slot.
 *  The shared header takes a banner URL; when the collection has none the
 *  loader ships a slug-derived palette instead (MarketCollection.art), so the
 *  page is the same colour every render. One component, no fork. */
function CollectionBannerArt({ art }: { art: MarketCollection["art"] }) {
  return (
    <svg viewBox="0 0 600 200" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden>
      <rect width="600" height="200" fill={art.ground} />
      <circle cx="500" cy="34" r="118" fill={art.wash[0]} />
      <circle cx="534" cy="18" r="66" fill={art.wash[1]} />
      <circle cx="552" cy="8" r="32" fill={art.disc} opacity=".9" />
      <circle cx="78" cy="188" r="92" fill={art.wash[0]} />
      <circle cx="58" cy="198" r="48" fill={art.wash[1]} />
      <g fill={art.disc} opacity=".45">
        <circle cx="250" cy="34" r="3" /><circle cx="300" cy="72" r="3" />
        <circle cx="348" cy="26" r="3" /><circle cx="196" cy="92" r="3" />
      </g>
    </svg>
  );
}

/* ── The 151px bubble ────────────────────────────────────────────── */

/** AUDIT is the default and it opens on the floor price (founder 2026-10-08)
 *  — the number a buyer checks first — and it is the ONLY place these figures
 *  live: the stats block that used to sit above it printed the same six
 *  numbers a few pixels higher, so the modal said everything twice. */
type BubbleTab = "audit" | "holders" | "info";
const BUBBLE_TABS = [
  ["audit", "Audit"],
  ["holders", "Holders"],
  ["info", "Info"],
] as const;

function BubbleRow({
  k,
  v,
  tone,
  sample,
  sampleReason,
}: {
  k: string;
  v: ReactNode;
  tone?: "up" | "down";
  sample?: boolean;
  sampleReason?: string | null;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-[7px] text-[11.5px]">
      <span className="flex min-w-0 items-center gap-1.5 truncate text-ink-400">
        <span className="truncate">{k}</span>
        {sample && <SampleChip reason={sampleReason} />}
      </span>
      <span
        className={cn(
          "shrink-0 font-extrabold tabular-nums",
          tone === "up" ? "text-green-400" : tone === "down" ? "text-rose-400" : "text-white"
        )}
      >
        {v}
      </span>
    </div>
  );
}

function BubbleSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-3 py-[7px]">
          <Bar w={92 - (i % 3) * 14} />
          <Bar w={54} />
        </div>
      ))}
    </div>
  );
}

/* ── The chart card ──────────────────────────────────────────────── */

/** The token card's own window set, so the two modals' range controls read as
 *  one control. Imported as values rather than re-typed. */
const NFT_RANGES = DOCK_RANGES;
const RANGE_DAYS: Record<DockRange, number> = {
  "1D": 1,
  "5D": 5,
  "1M": 30,
  "3M": 90,
  "1Y": 365,
};

/** THE CHART IS SERVED, NOT SYNTHESIZED (this pass).
 *
 *  It used to build OHLC candles out of DEMO_FLOOR and compute its "volume"
 *  band from `k.h - k.l` — the candle's own price RANGE, which is not volume
 *  by any definition. Both are gone. The series now comes from
 *  useAnalytics(collectionKey), and there is NO volume band at all: the
 *  analytics payload has a volume SERIES, and inventing a second one out of a
 *  price range to fill a 30px strip is how a fabricated number gets onto a
 *  surface a buyer reads direction off.
 *
 *  Candles are gone with it, for the same reason: MarketSeriesPoint carries a
 *  single value per bucket, so there is no high, low or open to draw. Deriving
 *  four numbers from one is a fiction about a fact. A line is what the data is.
 *
 *  ⚠️ THE FLOOR SERIES IS EMPTY TODAY AND THAT IS THE TRUTH, NOT A BUG. A
 *  floor is the cheapest active listing and this product has no listings, so
 *  analytics.ts deliberately serves `points: []` with the reason in the
 *  series' own `subtitle` rather than synthesizing a trend — "a source: mock
 *  badge in a corner does not undo a line sloping up and to the right". This
 *  renders that reason in the chart frame. When volume or mints DO have points
 *  the box shows the series that does, titled by the payload. */
function pickSeries(series: MarketSeries[] | undefined): {
  shown: MarketSeries | null;
  floor: MarketSeries | null;
} {
  const floor = series?.find((s) => s.key === "floor") ?? null;
  if (floor && floor.points.length >= 2) return { shown: floor, floor };
  const alt = series?.find((s) => s.points.length >= 2) ?? null;
  return { shown: alt, floor };
}

function NftFloorChart({
  collectionKey,
  collection,
  currency,
}: {
  collectionKey: string;
  collection: MarketCollection;
  currency: Currency;
}) {
  const [range, setRange] = useState<DockRange>("1M");
  const analytics = useAnalytics(collectionKey, RANGE_DAYS[range]);
  const payload = analytics.data?.analytics ?? null;
  const { shown, floor } = pickSeries(payload?.series);

  const priceSample = pricesAreSample(collection.gaps);
  const floorGap = findGap(collection.gaps, "floorUsd");

  const pts = shown?.points ?? [];
  const values = pts.map((p) => p.v);
  const lo = values.length ? Math.min(...values) : 0;
  const hi = values.length ? Math.max(...values) : 1;
  const last = values.length ? values[values.length - 1] : null;
  const first = values.length ? values[0] : null;
  const movePct =
    first != null && last != null && first !== 0 ? ((last - first) / first) * 100 : null;
  const up = movePct == null || movePct >= 0;

  // The geometry is the shipped card's: a right-hand price axis gutter and no
  // bottom band (the band was the fabricated volume — see the note above).
  const W = 360;
  const H = 158;
  const AXIS_W = 42;
  const PLOT_W = W - AXIS_W;
  const PLOT_H = H;
  const y = (v: number) => PLOT_H - ((v - lo) / Math.max(1e-6, hi - lo)) * (PLOT_H - 20) - 10;
  const x = (i: number) => (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * PLOT_W);
  const ticks = [0, 0.33, 0.66, 1].map((f) => lo + (hi - lo) * f);
  const fmt = (v: number) =>
    shown?.unit === "count" ? fmtCount(v) : money(v, currency).replace(/\s?(USD|SOL|ETH)$/, "");

  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.v)}`).join(" ");
  const area = pts.length >= 2 ? `${line} L${PLOT_W},${PLOT_H} L0,${PLOT_H} Z` : "";
  const gradId = `nft-chart-${collection.id.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="dock-nft-chart">
      {/* PRICE HEADER — the token card's row, with the FLOOR in the slot its
          market cap occupies: caption on the value's own baseline, change
          beside it, the range control on the right. */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-0.5 pt-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Floor
          </span>
          <span className="truncate text-[19px] font-extrabold leading-none tabular-nums text-white">
            {money(collection.floorUsd, currency)}
          </span>
          {priceSample && <SampleChip reason={floorGap?.reason} className="translate-y-[-2px]" />}
          {movePct != null && (
            <span
              className={cn(
                "shrink-0 text-[12px] font-extrabold tabular-nums",
                up ? "text-[#4ade80]" : "text-[#fb7185]"
              )}
            >
              {fmtPct(movePct)}
            </span>
          )}
        </div>
        {/* DockRangePills' own classes — that function is not exported from
            DockSemiExpanded, so this is its markup rather than a second
            design for the same control. Each pill RE-FETCHES: rangeDays is a
            server parameter, so a range that did not move the data would be
            exactly the dead control this pass removes. */}
        <div
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-ink-950/60 p-0.5"
          role="group"
          aria-label="Chart range"
        >
          {NFT_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              aria-pressed={range === r}
              className={cn(
                "h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition",
                range === r ? "bg-[#242824] text-white" : "text-ink-500 hover:text-white"
              )}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 px-1">
        {analytics.failed && !payload ? (
          <div className="flex h-full items-center px-2">
            <InlineFailure
              what="the price history"
              code={analytics.error}
              onRetry={analytics.reload}
            />
          </div>
        ) : analytics.loading && !payload ? (
          // Skeleton at the real chart's geometry — four gridlines and a
          // flat band where the line goes. Never a spinner on a surface that
          // already has a shape.
          <div className="flex h-full flex-col justify-between py-3" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <Bar key={i} w="100%" h={1} className="!animate-pulse opacity-60" />
            ))}
            <Bar w="100%" h={28} className="mt-1" />
          </div>
        ) : pts.length >= 2 && shown ? (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="block h-full w-full"
            role="img"
            aria-label={`${collection.name} — ${shown.title}, ${range}`}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={up ? "#4ade80" : "#fb7185"} stopOpacity="0.28" />
                <stop offset="100%" stopColor={up ? "#4ade80" : "#fb7185"} stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* Gridlines + the RIGHT-HAND AXIS, as on the real modal. */}
            {ticks.map((v, i) => (
              <g key={i}>
                <line x1="0" x2={PLOT_W} y1={y(v)} y2={y(v)} stroke="#232723" strokeWidth="1" />
                <text
                  x={W - 4}
                  y={y(v) + 3}
                  textAnchor="end"
                  fill="#5c665c"
                  style={{ font: "700 8px Inter, ui-sans-serif, system-ui" }}
                >
                  {fmt(v)}
                </text>
              </g>
            ))}
            <path d={area} fill={`url(#${gradId})`} />
            <path
              d={line}
              fill="none"
              stroke={up ? "#4ade80" : "#fb7185"}
              strokeWidth="1.6"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {last != null && (
              <>
                <line
                  x1="0"
                  x2={PLOT_W}
                  y1={y(last)}
                  y2={y(last)}
                  stroke={up ? "#4ade80" : "#fb7185"}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  opacity=".85"
                />
                <rect
                  x={PLOT_W}
                  y={y(last) - 7}
                  width={AXIS_W}
                  height="14"
                  rx="2"
                  fill={up ? "#4ade80" : "#fb7185"}
                />
                <text
                  x={W - 4}
                  y={y(last) + 3}
                  textAnchor="end"
                  fill="#0e100e"
                  style={{ font: "800 8px Inter, ui-sans-serif, system-ui" }}
                >
                  {fmt(last)}
                </text>
              </>
            )}
          </svg>
        ) : (
          // THE EMPTY STATE, WITH THE REASON FROM THE PAYLOAD. `subtitle` is
          // written by analytics.ts precisely so this frame can print why it
          // is empty instead of looking like a tab that forgot a chart.
          <div className="flex h-full flex-col justify-center gap-1.5 px-3" data-testid="dock-nft-chart-empty">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-500">
              {floor?.title ?? "Floor price"} · no data
            </div>
            <p className="m-0 text-[10.5px] font-semibold leading-snug text-ink-400">
              {floor?.subtitle ??
                findGap(payload?.gaps, "floorUsd")?.reason ??
                "No price history is available for this collection yet."}
            </p>
          </div>
        )}
      </div>

      {/* STAT STRIP — DockTokenChartCard's OWN wrapper: `grid-cols-3` with
          hairline dividers and a top border, `size="lg"`. Figures come
          straight from the collection payload, nulls included: money() prints
          an em dash for an unknown and never $0.00. */}
      <div className="mt-1 grid shrink-0 grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1">
        <StripStat
          label="Floor"
          value={money(collection.floorUsd, currency)}
          title={priceSample ? floorGap?.reason ?? undefined : undefined}
          size="lg"
        />
        <StripStat
          label="Top offer"
          value={money(collection.topOfferUsd, currency)}
          size="lg"
        />
        <StripStat
          label="24h vol"
          value={compactMoney(collection.vol24hUsd, currency)}
          size="lg"
        />
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE σ SEAT — THE LISTER'S HOLDINGS
   ════════════════════════════════════════════════════════════════════ */

/** It is a HOLDINGS tab, not an NFT view (founder 2026-10-08): the lister's
 *  NFT positions, token positions, diamond NFT positions and the tokens they
 *  hold. In THIS modal NFTs lead and tokens sit below, because the reader
 *  arrived asking about an NFT — the token modal's copy of this drawer
 *  reverses it for the same reason.
 *
 *  Every class below is lifted off DockDevAuditBody: the Frats leaderboard
 *  grammar ("ink-800 cards with ink-700 hairlines on the ink-900 drawer;
 *  square rounded-[6px] art with an ink-700 ring; 13.5px bold names; mono
 *  money"), the 40px square avatar on a black ring, the 30px total with its
 *  split line and the 150px sparkline beside it, the counted section labels,
 *  the star on every row, the 44px art and the mono value column.
 *
 *  EVERY SUBJECT'S FULL BOOK IS SHOWN — NFTs, tokens, diamonds — whoever is
 *  looking (founder 2026-10-09, radical transparency). An earlier version
 *  withheld a third party's tokens because no policy said who may read whose
 *  balances; the policy now exists and says everyone, so the section renders
 *  the same way for the owner and for a stranger.
 *
 *  ⚠️ AN EMPTY `tokens` ARRAY NOW MEANS EMPTY, and the drawer may say so.
 *  That was NOT safe to assume before — the array was also empty when the
 *  query had deliberately not been issued — which is why "no token positions"
 *  is only printed here now. A degraded read is a different state again and
 *  still carries its own gap. */
const AU_CARD = "overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700";
const AU_ROW = "flex items-center gap-3 py-2.5 pl-3 pr-2 transition-colors hover:bg-green-500/[0.04]";
const AU_ART = "relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700";
const AU_GREEN_GLOW = "0 0 10px rgba(74,222,128,0.45)";
const AU_ROSE_GLOW = "0 0 10px rgba(251,113,133,0.3)";

/** The row star — the token drawer's exact control (h-7 w-7 rounded-lg,
 *  Star 15, yellow-300 when on). */
function WatchStar({
  k,
  label,
  watched,
  onToggle,
}: {
  k: string;
  label: string;
  watched: Set<string>;
  onToggle: (k: string) => void;
}) {
  const on = watched.has(k);
  return (
    <button
      type="button"
      onClick={() => onToggle(k)}
      aria-pressed={on}
      aria-label={on ? `Remove ${label} from your watchlist` : `Add ${label} to your watchlist`}
      title={on ? "On your watchlist" : "Watchlist"}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors",
        on ? "text-yellow-300" : "text-ink-500 hover:text-yellow-200"
      )}
    >
      <Star size={15} fill={on ? "currentColor" : "none"} />
    </button>
  );
}

function AuSectionLabel({ children, n }: { children: ReactNode; n: number | string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5">
      <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
        {children}
      </span>
      <span className="rounded-md border border-ink-700 bg-ink-900/70 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums text-ink-400">
        {n}
      </span>
    </div>
  );
}

function ListerHoldings({
  handle,
  /** The drawer is always MOUNTED (SemiDrawer slides a rendered panel), so the
   *  fetch is gated on the seat having been used rather than on the panel
   *  existing. Gating on `handle` instead would make the closed drawer claim
   *  "No named seller" about a seller it simply had not been asked about. */
  armed,
  currency,
  following,
  onFollow,
  remind,
  onRemind,
  onClose,
}: {
  handle: string | null;
  armed: boolean;
  currency: Currency;
  following: boolean;
  onFollow: () => void;
  remind: boolean;
  onRemind: () => void;
  onClose: () => void;
}) {
  const res = useHoldings(armed ? handle : null);
  const h: MarketHoldings | null = res.data?.holdings ?? null;

  /** The star is LOCAL here on purpose. The token drawer writes to
   *  useLocalFavorites, which is keyed by MINT — putting collection ids in it
   *  would mix two id spaces in one store. Same control, same glyph, same
   *  states; its own keyring. */
  const [watched, setWatched] = useState<Set<string>>(new Set());
  const toggleWatch = (k: string) =>
    setWatched((w) => {
      const next = new Set(w);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const degradedGap = findGap(h?.gaps, "holdingsReadDegraded");
  const breadthGap = findGap(h?.gaps, "portfolioBreadth");

  const header = (
    <div className="flex items-center gap-2.5">
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        {h ? (
          <IdentityChip
            identity={h.identity}
            avatarSize={40}
            badgeSize={14}
            nameClassName="truncate text-[14px] font-extrabold text-white"
          />
        ) : handle ? (
          <>
            <Bar w={40} h={40} className="!rounded-[6px]" />
            <Bar w={120} h={14} />
          </>
        ) : (
          <span className="text-[12.5px] font-bold text-ink-500">No named seller</span>
        )}
      </span>
      {handle && (
        <button
          type="button"
          onClick={onRemind}
          aria-pressed={remind}
          aria-label={remind ? "Reminders on — tap to turn off" : `Remind me about @${handle}`}
          title={remind ? "Reminders on" : "Remind me"}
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
      <button type="button" onClick={onClose} aria-label="Close" className={SEMI_CTRL}>
        <X size={13} />
      </button>
    </div>
  );

  /* The hero figure. `nftValueUsd` is NULL by contract — no floor exists, so a
     bag of NFTs has no dollar value, and the loader refuses to sum the
     synthesized asks. money(null) prints an em dash, which is the whole point:
     never 0, never a guess.

     ⚠️ BOTH LEGS OR NEITHER. A partial sum — `(nft ?? 0) + (tokens ?? 0)` —
     would print a confident "Total holdings $4,820" for a book whose NFT half
     is unknown, which is a more convincing lie than an em dash. The em dash
     is also the only honest answer for a third party, whose token leg is
     withheld by policy rather than zero. */
  const total =
    h != null && h.totals.nftValueUsd != null && h.totals.tokenValueUsd != null
      ? h.totals.nftValueUsd + h.totals.tokenValueUsd
      : null;

  const spark = useMemo(() => {
    const s = h?.tokens.find((t) => t.series.length >= 2)?.series;
    return s && s.length >= 2 ? s : null;
  }, [h]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3.5 pb-2.5 pt-3">
        {header}

        <div className="mt-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
              Total holdings
            </div>
            <div className="mt-1 text-[30px] font-extrabold leading-none tabular-nums text-white">
              {h == null && handle ? <Bar w={140} h={26} /> : money(total, currency)}
            </div>
            {h && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums text-ink-400">
                {/* The modal's own asset type leads. */}
                <span>NFTs {money(h.totals.nftValueUsd, currency)}</span>
                <span className="text-ink-700">·</span>
                <span>tokens {money(h.totals.tokenValueUsd, currency)}</span>
                <span className="text-ink-700">·</span>
                <span>diamonds {fmtCount(h.totals.diamondCount)}</span>
                <span className="text-ink-700">·</span>
                <span>◆ {fmtCount(h.totals.diamondBalance)}</span>
              </div>
            )}
          </div>
          {spark && (
            <div className="flex w-[150px] shrink-0 flex-col items-end">
              <TokenAreaSparkline points={spark} height={60} className="h-[44px] w-full" />
            </div>
          )}
        </div>
      </div>

      <div
        className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 pb-3"
        style={{ scrollbarWidth: "none" }}
      >
        {!handle ? (
          // A synthesized listing has no lister, so there is nobody to audit.
          // Said out loud rather than drawn as an empty drawer.
          // Dev: Sigma has no Listing model, so the price shown is synthesized
          // from the item's own identity and carries no lister — and nothing
          // links a mint to the item it minted, so we cannot name who holds
          // this piece either. Blocked on GAP_LISTINGS and GAP_ITEM_MINT_LINK.
          // `handle` is also null on REAL data (Demo off) when the creator
          // identity resolves to an anonymous wallet or the user lookup fails,
          // so the viewer copy must not claim the listing is a sample.
          <GapNotice
            gap={{
              field: "lister",
              reason: "This listing has no named seller to show.",
              mocked: false,
            }}
            icon={<AlertTriangle size={12} />}
          />
        ) : res.failed && !h ? (
          <InlineFailure what="this seller's holdings" code={res.error} onRetry={res.reload} />
        ) : !h ? (
          <div className="space-y-3" aria-hidden>
            {[0, 1].map((s) => (
              <section key={s}>
                <AuSectionLabel n="—">{s === 0 ? "Holdings" : "Tokens"}</AuSectionLabel>
                <div className={cn("mt-1.5", AU_CARD)}>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className={AU_ROW}>
                      <Bar w={28} h={28} className="!rounded-lg" />
                      <Bar w={44} h={44} className="!rounded-[6px]" />
                      <span className="min-w-0 flex-1 space-y-1">
                        <Bar w={132} h={13} />
                        <Bar w={64} h={11} />
                      </span>
                      <span className="shrink-0 space-y-1 text-right">
                        <Bar w={62} h={13} />
                        <Bar w={40} h={11} className="ml-auto" />
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <>
            {degradedGap && <GapNotice gap={degradedGap} icon={<AlertTriangle size={12} />} />}

            {/* 1 · NFTs — the modal's own asset class leads. */}
            <section>
              <AuSectionLabel n={h.nfts.length}>
                Holdings
                {isSample(h.source) && <SampleChip />}
              </AuSectionLabel>
              <div className={cn("mt-1.5", AU_CARD)}>
                {h.nfts.length === 0 ? (
                  <div className="px-3 py-3 text-[11px] font-semibold text-ink-400">
                    No NFT positions we can attribute.{" "}
                    {findGap(h.gaps, "itemOwnership")?.reason ?? ""}
                  </div>
                ) : (
                  h.nfts.map((n) => (
                    <div key={`${n.collectionId}:${n.item.index}`} className={AU_ROW}>
                      <WatchStar
                        k={`${n.collectionId}:${n.item.index}`}
                        label={n.item.name}
                        watched={watched}
                        onToggle={toggleWatch}
                      />
                      <span className={AU_ART}>
                        <NftTile art={n.item.art} imageUrl={n.item.imageUrl} alt={n.item.name} size={44} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">
                          {n.collectionName}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                          #{n.item.num}
                          {n.item.rank != null ? ` · #${n.item.rank.toLocaleString()} rarity` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                          {money(n.valueUsd, currency)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[12px] font-bold tabular-nums text-ink-400">
                          {n.listed ? "listed" : "held"}
                        </span>
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 2 · TOKENS — the subject's live on-chain SPL balances. Shown for
                 EVERY subject: radical transparency, founder 2026-10-09. */}
            <section>
              <AuSectionLabel n={h.tokens.length}>Tokens</AuSectionLabel>
                <div className={cn("mt-1.5", AU_CARD)}>
                  {h.tokens.length === 0 ? (
                    <div className="px-3 py-3 text-[11px] font-semibold text-ink-400">
                      No token positions.
                    </div>
                  ) : (
                    h.tokens.map((t) => {
                      // A TINT, not a figure — and written without `?? 0` so
                      // nobody later mistakes it for one. The percentage
                      // itself only renders when it is non-null, below.
                      const up = t.change24hPct == null || t.change24hPct >= 0;
                      return (
                        <div key={t.mint} className={AU_ROW}>
                          <WatchStar k={t.mint} label={`$${t.ticker}`} watched={watched} onToggle={toggleWatch} />
                          <span className={AU_ART}>
                            {t.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={t.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-[14px] font-black text-ink-300">
                                {t.ticker.slice(0, 1)}
                              </span>
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">
                              {t.name}
                            </span>
                            <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                              {fmtCount(t.amount)} ${t.ticker}
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                              {money(t.valueUsd, currency)}
                            </span>
                            {t.change24hPct != null && (
                              <span
                                className={cn(
                                  "mt-0.5 block font-mono text-[12px] font-extrabold tabular-nums",
                                  up ? "text-green-300" : "text-rose-300"
                                )}
                                style={{ textShadow: up ? AU_GREEN_GLOW : AU_ROSE_GLOW }}
                              >
                                {fmtPct(t.change24hPct)}
                              </span>
                            )}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
            </section>

            {/* 3 · DIAMONDS — the token drawer renders its diamonds in a
                   two-column grid of cards rather than rows, so this does too. */}
            <section>
              <AuSectionLabel n={h.diamonds.length}>Diamonds</AuSectionLabel>
              {h.diamonds.length === 0 ? (
                <div className={cn("mt-1.5", AU_CARD)}>
                  <div className="px-3 py-3 text-[11px] font-semibold text-ink-400">
                    No diamond NFTs held.
                  </div>
                </div>
              ) : (
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {h.diamonds.map((d) => (
                    <div
                      key={d.id}
                      className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-2.5"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-[6px] bg-white/[0.06]" aria-hidden>
                        <span className="text-[15px] font-black leading-none text-white">{d.glyph}</span>
                      </span>
                      <span className="mt-2 block truncate text-[12.5px] font-extrabold text-white">
                        {d.title}
                      </span>
                      <span className="mt-0.5 block font-mono text-[13px] font-extrabold tabular-nums text-ink-300">
                        {money(d.valueUsd, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 4 · LISTED — what this account has up for sale right now.
                   Derived from the same flag the rows carry, so the two
                   cannot disagree. */}
            <section>
              <AuSectionLabel n={h.listed.length}>
                Listed
                {pricesAreSample(h.gaps) && <SampleChip reason={findGap(h.gaps, "listings")?.reason} />}
              </AuSectionLabel>
              <div className={cn("mt-1.5", AU_CARD)}>
                {h.listed.length === 0 ? (
                  <div className="px-3 py-3 text-[11px] font-semibold text-ink-400">
                    Nothing listed.
                  </div>
                ) : (
                  h.listed.map((n) => (
                    <div key={`l:${n.collectionId}:${n.item.index}`} className={AU_ROW}>
                      <WatchStar
                        k={`l:${n.collectionId}:${n.item.index}`}
                        label={n.item.name}
                        watched={watched}
                        onToggle={toggleWatch}
                      />
                      <span className={AU_ART}>
                        <NftTile art={n.item.art} imageUrl={n.item.imageUrl} alt={n.item.name} size={44} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block min-w-0 truncate text-[15px] font-extrabold text-white">
                          {n.item.name}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-ink-300">
                          {n.item.rank != null ? `#${n.item.rank.toLocaleString()} rarity` : "—"}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-[14px] font-extrabold tabular-nums text-white">
                          {money(n.item.priceUsd, currency)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[12px] font-bold tabular-nums text-ink-400">
                          listed
                        </span>
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 5 · THE NARROWNESS, STATED. The figures above are a floor, not
                   a total — only Sigma-minted collections and known launches
                   are indexed. */}
            {breadthGap && <GapNotice gap={breadthGap} />}

            {handle && (
              <button
                type="button"
                onClick={onFollow}
                className={cn(
                  "h-9 w-full rounded-lg text-[12.5px] font-extrabold transition active:scale-[0.98]",
                  following
                    ? "border border-green-300 bg-green-400/20 text-green-300"
                    : "bg-green-500 text-black hover:bg-green-400"
                )}
              >
                {following ? "Following" : `Follow @${handle}`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   FOLLOW + ALERTS — ONE HOOK, THREE BUTTONS
   ════════════════════════════════════════════════════════════════════ */

/** This file carries THREE follow controls (the banner, the chat drawer's
 *  header and the σ drawer's footer). They are one piece of state and one
 *  mutation, here, rather than three copies of the same fetch.
 *
 *  Same endpoints the token modal uses: POST / DELETE
 *  /api/users/[username]/follow for the follow row, and PATCH with
 *  `{ notifyOn }` on that row for the alerts bell (the per-follow
 *  notification preference — the profile header's own gate: you must follow
 *  before you can be reminded).
 *
 *  NOT imported from DockSemiExpanded's useCreatorReminder /
 *  DockFollowSubscribeButton, deliberately: both report through
 *  `flashItemToast`, a body-level DOM chip that paints OUTSIDE this modal's
 *  frame, and both roll back on a NETWORK throw. This pass's rule is the
 *  opposite and is the one useCollectionHeart documents — roll back only on an
 *  EXPLICIT server refusal; keep the optimistic value when the network threw,
 *  because it self-heals on the next load and yanking it is a second wrong
 *  answer. Refusals land in the modal's own SemiBoltNotice. */
function useFollowAlerts(handle: string | null, say: (m: string) => void) {
  const [following, setFollowing] = useState(false);
  const [remind, setRemind] = useState(false);
  const busy = useRef(false);

  const toggleFollow = useCallback(async () => {
    if (!handle || busy.current) return;
    busy.current = true;
    const next = !following;
    setFollowing(next); // optimistic
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(handle)}/follow`, {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) {
        // EXPLICIT refusal → roll back and say why.
        setFollowing(!next);
        if (next) setRemind(false);
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        say(
          res.status === 401
            ? "Sign in to follow."
            : body?.error === "BLOCKED"
              ? `@${handle} can't be followed.`
              : `Couldn't ${next ? "follow" : "unfollow"} @${handle}.`
        );
      } else if (!next) {
        // Unfollowing drops the follow row, and the reminder lives ON it.
        setRemind(false);
      }
    } catch {
      // NETWORK throw → keep the optimistic value. It self-heals next load.
      say("Couldn't reach Sigma — we'll retry on the next load.");
    } finally {
      busy.current = false;
    }
  }, [handle, following, say]);

  const toggleRemind = useCallback(async () => {
    if (!handle || busy.current) return;
    if (!following) {
      say("Follow this account first to set up alerts.");
      return;
    }
    busy.current = true;
    const next = !remind;
    setRemind(next);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(handle)}/follow`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notifyOn: next ? "POSTS" : "NONE" }),
      });
      if (!res.ok) {
        setRemind(!next);
        say(res.status === 401 ? "Sign in to set alerts." : "Couldn't save that alert.");
      }
    } catch {
      say("Couldn't reach Sigma — we'll retry on the next load.");
    } finally {
      busy.current = false;
    }
  }, [handle, following, remind, say]);

  return { following, remind, toggleFollow, toggleRemind };
}

/** The token modal's Follow face, to the glyph: DockFollowSubscribeButton's
 *  own RECT + the 102px fixed slot that keeps Follow / Following / Unfollow
 *  from resizing on hover, and the same three colour states. Rebuilt rather
 *  than imported because that component takes Tv2TokenData's creator, a
 *  /badges probe and a toast bus — none of which an NFT listing has. The LOOK
 *  is what has to match, and this is that file's own class string.
 *
 *  ⚠️ NOTHING RENDERS WITHOUT A HANDLE. A Follow button pointed at nobody is
 *  the dead control this modal's own header argues against. */
const FOLLOW_RECT =
  "h-8 rounded-lg text-[12px] font-extrabold inline-flex items-center gap-1.5 transition active:scale-[0.97] disabled:opacity-60";

function NftFollowButton({
  handle,
  following,
  onToggle,
}: {
  handle: string | null;
  following: boolean;
  onToggle: () => void;
}) {
  const [hovering, setHovering] = useState(false);
  if (!handle) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      aria-pressed={following}
      title={!following ? `Follow @${handle}` : hovering ? "Unfollow" : "Following"}
      data-testid="dock-nft-follow"
      style={{ minWidth: 102 }}
      className={cn(
        FOLLOW_RECT,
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
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE VIEW
   ════════════════════════════════════════════════════════════════════ */

export interface DockNftSemiViewProps {
  collectionKey: string;
  itemIndex: number;
  lister?: string | null;
  sigmaLaunched?: boolean;
  currency?: Currency;
  /** Absent = no expand control (see useOpenNftSemi's expandOffered). */
  onExpand?: () => void;
  onClose: () => void;
}

/** A refusal arrives as `CODE: sentence` (purchase.ts keeps the code in the
 *  prose so the wire type does not have to grow a column for it). The code is
 *  for branching, not for reading aloud — strip it for display. */
function refusalProse(refusal: string | null | undefined): string | null {
  if (!refusal) return null;
  const m = /^([A-Z0-9_]{3,40}):\s*(.+)$/s.exec(refusal);
  return m ? m[2] : refusal;
}

export function DockNftSemiView({
  collectionKey,
  itemIndex,
  lister = null,
  sigmaLaunched = true,
  currency = "USD",
  onExpand,
  onClose,
}: DockNftSemiViewProps) {
  /* ── READS ──────────────────────────────────────────────────────── */
  const demo = useDemoMode();
  const colRes = useCollection(collectionKey);
  const itemRes = useItem(collectionKey, itemIndex);

  /** THE FIXTURE RULE, per block. A payload that FAILED keeps its fixture out
   *  and shows an inline retry; a payload that has not landed yet renders
   *  skeletons; and a payload that is genuinely absent falls back so the
   *  design never goes blank. `colIsFixture` / `itemIsFixture` are DERIVED
   *  from which object we ended up rendering — never tracked as their own
   *  state — so the SAMPLE chip cannot disagree with what is on screen. */
  const collection: MarketCollection = colRes.data?.collection ?? FALLBACK_COLLECTION;
  const item: MarketItem = itemRes.data?.item ?? fallbackItemFor(itemIndex);
  const colIsFixture = colRes.data?.collection == null;
  const itemIsFixture = itemRes.data?.item == null;
  const priceSample = pricesAreSample(collection.gaps) || itemIsFixture;
  const listingGap = findGap(collection.gaps, "listings");
  const royaltyGap = findGap(collection.gaps, "royaltyPct");

  /** ⚠️ MOUNTED ONCE, HIGH, WITH THE COLLECTION'S OWN CHAIN. This is what
   *  pushes the live oracle rate into ./money; without it every Crypto-view
   *  figure in this file is an em dash because nothing ever sets the rate.
   *  Quoting a Robinhood collection at the SOL rate would be a fabricated
   *  number, not an approximation — hence the chain, not a default. */
  const { rate: nativeRate } = useMarketMoney(collection.chain);

  /* ── DRAWERS + TICKET ───────────────────────────────────────────── */
  const [chatOpen, setChatOpen] = useState(false);
  const [holdersOpen, setHoldersOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  // The ticket is two different jobs. BUY takes the listing at its price;
  // OFFER proposes one, which is a price the user chooses, normally under the
  // floor. Shipping one drawer for both is what put "Buy for $35.11" — the
  // floor — behind a button that says Make offer.
  const [ticket, setTicket] = useState<"buy" | "offer" | null>(null);
  const ticketOpen = ticket !== null;
  const [bubble, setBubble] = useState<BubbleTab>("audit");

  /** LAZY, THEN STICKY. The holders board, the offer book and the seller's
   *  holdings are three more server reads, and a modal that fires all of them
   *  on open pays for four tabs the reader may never touch. Each is armed the
   *  first time its seat is used and then stays armed, so re-opening a drawer
   *  is instant and the hook order never changes. */
  const [holdersArmed, setHoldersArmed] = useState(false);
  const [offersArmed, setOffersArmed] = useState(false);
  const [holdingsArmed, setHoldingsArmed] = useState(false);
  useEffect(() => {
    if (bubble === "holders") setHoldersArmed(true);
  }, [bubble]);

  const holdersRes = useHolders(holdersArmed ? collectionKey : null, 10);
  const holdersData = holdersRes.data?.holders ?? null;
  const offersRes = useOffers(offersArmed ? collectionKey : null);
  const offersData = offersRes.data?.offers ?? null;

  /* ── THE NOTICE CHANNEL ─────────────────────────────────────────── */
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Every refusal in this modal speaks through here — SemiBoltNotice, which
   *  is frame-scoped and sits above the action bar. Refusal prose is long, so
   *  it holds for 9s rather than the toast's 2.6. */
  const say = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 9000);
  }, []);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );

  /* ── FOLLOW + ALERTS ────────────────────────────────────────────── */
  /** The subject we promote. The LISTER when there is one — this is the
   *  seller-promotion surface — and the COLLECTION'S CREATOR otherwise, which
   *  is the honest subject for a piece nobody has listed. Never a made-up
   *  handle: the old default (`lister = "tobimakes"`) put a real persona's
   *  name on every listing in the product. */
  const subjectHandle = lister ?? collection.creator.handle;
  const { following, remind, toggleFollow, toggleRemind } = useFollowAlerts(
    subjectHandle,
    say
  );

  /** The banner identity. A handle always has a profile, so href is derivable
   *  immediately; avatar, badges and the gold check arrive with the holdings
   *  payload once the σ drawer has been opened, and the chip upgrades itself.
   *  There is no cheap identity-only read for a handle today — see the report. */
  // `holdings` is nullable on the payload: the route degrades inside a 200,
  // returning { holdings: null, error } so a caller can tell a failed read
  // from an empty one. Hence the second `?.`.
  const holdingsIdentity = useHoldings(holdingsArmed ? subjectHandle : null).data
    ?.holdings?.identity;
  const subjectIdentity: MarketIdentity | null = useMemo(() => {
    if (lister == null) return collection.creator;
    if (holdingsIdentity && holdingsIdentity.handle === lister) return holdingsIdentity;
    return {
      handle: lister,
      displayName: null,
      avatarUrl: null,
      wallet: null,
      verified: false,
      badges: [],
      href: `/profile/${lister}`,
    };
  }, [lister, collection.creator, holdingsIdentity]);

  const closeAll = useCallback(() => {
    setChatOpen(false);
    setHoldersOpen(false);
    setAuditOpen(false);
    setTicket(null);
  }, []);

  /* ── (d) THE CHAT ROOM — `col-<id>`, NOT `n-<slug>` ─────────────── */
  /** ⚠️ THE KEY WAS THE BUG. This asked for `n-${slug}`, a room kind NO
   *  server branch matches: parseRoomKey tests col-, c-, p-, sq-, s- and m-
   *  and nothing else, so all three verbs answered 400 BAD_ROOM_KEY before
   *  requireUser even ran — and the client reads that as "no backend" and
   *  silently drops to device-local storage. So the modal's chat was a
   *  different, private room from the collection page's.
   *
   *  `col-<Collection.id>` is the key the collection page already uses: it is
   *  already parsed, already an open door (like m- and p-), and already grants
   *  admin to `collection.createdById`. Nothing new on the server.
   *
   *  NOT an `n-` branch. A second key for one subject is exactly the failure
   *  CreatorChatSubject.commentsRoomKey exists to prevent — "two surfaces
   *  passing the same key genuinely sync", and two keys mean they never do.
   *
   *  THE ID, NOT THE SLUG: `col-` resolves a Collection row by id.
   *
   *  ⚠️ AND THE DEPENDENCY ARRAY WAS A LATENT BUG. This useMemo had `[]` —
   *  correct only while the collection was a module constant, and wrong the
   *  moment it became a prop: the modal would have kept the FIRST
   *  collection's room for its whole life. */
  const chatSubject = useMemo<CreatorChatSubject>(
    () => ({
      creatorHandle: collection.creator.handle,
      creatorAvatarUrl: collection.creator.avatarUrl,
      commentsRoomKey: `col-${collection.id}`,
      commentsRoomName: `${collection.name} chat`,
      sheetTitle: collection.name,
    }),
    [
      collection.creator.handle,
      collection.creator.avatarUrl,
      collection.id,
      collection.name,
    ]
  );

  /* ── HOLDERS ROWS ───────────────────────────────────────────────── */
  /** REAL SIGMA USERS, not bare addresses: square profile picture, @handle and
   *  whatever badges they actually carry, through BadgeRow — the app's single
   *  render path for badges.
   *
   *  ⚠️ 0 Mint ROWS TODAY, so this is REAL CODE OVER AN EMPTY TABLE. An empty
   *  real answer falls back to the fixture per the block rule and is marked;
   *  a FAILED read shows a retry and no rows at all. */
  const holderRows = useMemo<RoomLeaderRow[]>(() => {
    if (holdersData && holdersData.holders.length > 0) {
      return holdersData.holders.map((h) => ({
        handle: h.identity.handle ?? "",
        displayName:
          h.identity.displayName ??
          (h.identity.handle ? `@${h.identity.handle}` : shortWallet(h.identity.wallet)),
        avatarUrl: h.identity.avatarUrl,
        sub: h.identity.handle ? undefined : shortWallet(h.identity.wallet),
        nameSuffix:
          h.identity.badges.length > 0 ? <BadgeRow badges={h.identity.badges} size={12} /> : undefined,
        value: String(h.owned),
        valueSub: `${h.ownedPct.toFixed(1)}% of supply`,
      }));
    }
    return [];
  }, [holdersData]);

  const holdersAreEmpty = !!holdersData && holdersData.holders.length === 0;

  /* ── (a) QUICK BUY + BUY NOW — QUOTE, THEN REFUSE OUT LOUD ──────── */
  const quickBuy = useQuickBuy();
  const [quote, setQuote] = useState<MarketBuyQuote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [buyBusy, setBuyBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const boltRef = useRef<HTMLButtonElement | null>(null);
  const inFlight = useRef<Set<string>>(new Set());
  const flightKey = `${collectionKey}:${itemIndex}`;

  /** Price the item whenever the BUY ticket is open. Quote-then-execute: the
   *  figure the user approves is the figure that fires, and a price that moved
   *  in between is a refusal rather than a silent fill. Cancellation is a
   *  closure flag, matching the 78 files that do it that way here. */
  useEffect(() => {
    if (ticket !== "buy") return;
    let alive = true;
    setQuoteBusy(true);
    setQuoteErr(null);
    void (async () => {
      const res = await quoteBuy(collectionKey, [itemIndex]);
      if (!alive) return;
      setQuoteBusy(false);
      if (!res.ok) {
        setQuote(null);
        setQuoteErr(res.message ?? res.error ?? "Couldn't price this item.");
        return;
      }
      // The route degrades a failed read to `{ quotes: [], error }` rather
      // than 500ing inside an open modal, so an empty array is a FAILURE and
      // not a statement about the item.
      const payload = res.data as unknown as
        | { quotes?: MarketBuyQuote[]; error?: string | null }
        | null;
      const q = payload?.quotes?.[0] ?? null;
      setQuote(q);
      setQuoteErr(
        q
          ? null
          : payload?.error
            ? "The price could not be read just now. Nothing was charged — try again."
            : "That item could not be priced."
      );
    })();
    return () => {
      alive = false;
    };
  }, [ticket, collectionKey, itemIndex, quoteNonce]);

  /** THE GUARD LADDER, in DockSemiExpanded's order: master switch → amount →
   *  live rate or refuse → FIXTURE CHECK FIRST → chain guard → configured →
   *  in-flight → wallet/session ready → quote → fill.
   *
   *  The fixture check sits ABOVE the chain guard on purpose (doctrine
   *  2026-08-13): a real Robinhood collection also fails a naive address
   *  check, so a chain-first ladder told the user a LIVE market was a demo.
   *  Calling a real asset fake is its own defect.
   *
   *  ⚠️ NEVER CELEBRATE BEFORE CONFIRMATION. The only success branch requires
   *  `ok && txHash`, which cannot happen today — there is no NFT settlement
   *  path on any chain (GAP_NFT_SETTLEMENT). Everything else speaks the
   *  server's own refusal. */
  const attemptBuy = useCallback(
    async (origin: "bolt" | "ticket") => {
      // 1 · MASTER SWITCH (bolt only — the ticket's button IS the deliberate
      //     second confirmation that the ⚡ panel stands in for).
      if (origin === "bolt" && !quickBuy.on) {
        say("Quick Buy is off — turn it on in the ⚡ panel in the top bar to buy from here.");
        return;
      }
      // 2 · AMOUNT. The NFT's price is the amount; the ⚡ panel's figure is the
      //     per-tap CEILING the user set, so a piece above it is refused
      //     rather than quietly overspending it.
      const priceUsd = item.priceUsd;
      if (!(priceUsd != null && priceUsd > 0)) {
        say("This item has no price — there is nothing listed to buy.");
        return;
      }
      if (origin === "bolt" && priceUsd > quickBuy.amountUsd) {
        say(
          `Your Quick Buy cap is $${quickBuy.amountUsd.toLocaleString("en-US")} and this item is ` +
            `${money(priceUsd, "USD")}. Raise the cap in the ⚡ panel or use the ticket.`
        );
        return;
      }
      // 3 · LIVE RATE. The data is USD, so a USD purchase needs no rate — but
      //     in the Crypto view the figure the user is approving is RENDERED
      //     through the rate, and approving a withheld number is not consent.
      if (currency === "Crypto" && nativeRate == null) {
        say("Live price unavailable, so the figure you'd be approving can't be shown. Nothing was charged.");
        return;
      }
      // 4 · FIXTURE FIRST.
      if (colIsFixture || itemIsFixture) {
        // Dev: the collection or the item could not be read from the
        // database, so the modal is showing the design fixture.
        say(
          "This is a sample, so it can't be bought. No transaction was created and nothing was charged."
        );
        return;
      }
      // 5 · CHAIN GUARD.
      if (collection.chain == null) {
        say(
          `${collection.name} has not been deployed to a chain yet, so there is no network to settle on.`
        );
        return;
      }
      // 6 · CONFIGURED. There is no marketplace fill instruction on any chain;
      //     the quote below is the authority on it and says so by name, so
      //     this rung is deliberately the quote rather than a guess made here.
      // 7 · IN FLIGHT.
      if (inFlight.current.has(flightKey)) {
        say(`${item.name} — a purchase is already in progress.`);
        return;
      }
      inFlight.current.add(flightKey);
      setBuyBusy(true);
      try {
        // 8 · QUOTE. Fresh for the bolt (its tap is the whole interaction);
        //     the ticket already holds one and re-quotes only if it has none.
        let q = origin === "ticket" ? quote : null;
        if (!q) {
          const qr = await quoteBuy(collectionKey, [itemIndex]);
          if (!qr.ok) {
            say(qr.message ?? `Couldn't price ${item.name}. Nothing was charged.`);
            return;
          }
          const payload = qr.data as unknown as { quotes?: MarketBuyQuote[] } | null;
          q = payload?.quotes?.[0] ?? null;
          if (origin === "ticket") setQuote(q);
        }
        if (!q) {
          say(`Couldn't price ${item.name}. Nothing was charged.`);
          return;
        }
        // The quote's OWN refusal, spoken verbatim (minus the machine code).
        // MarketBuyQuote carries `refusal` precisely so a Buy control can say
        // why it cannot fill instead of pretending.
        const refused = refusalProse(q.refusal);
        if (refused) {
          say(refused);
          return;
        }
        // 9 · FILL. UNAUTHORIZED here is the session rung — the server owns
        //     that answer, so it is rendered rather than pre-judged.
        const r = await executeBuy(collectionKey, q.quoteId);
        const result = r.data as unknown as
          | { ok?: boolean; txHash?: string | null; message?: string | null }
          | null;
        if (r.ok && result?.ok && result.txHash) {
          say(`Bought ${item.name} for ${money(q.totalUsd, currency)}.`);
          // A confirmed purchase of a real piece (a sample returned at step
          // 4): the post-trade prompt (src/lib/thesis/postTradePrompt.ts).
          promptAfterTrade(
            nftTrade({
              collectionId: collection.id,
              name: collection.name,
              symbol: collection.symbol,
              chain: collection.chain ? NFT_THESIS_CHAIN[collection.chain] : null,
              imageUrl: collection.avatarUrl,
              id: result.txHash,
            })
          );
          setQuoteNonce((n) => n + 1);
          return;
        }
        say(
          refusalProse(result?.message ?? null) ??
            refusalProse(r.message) ??
            "That purchase could not be completed. Nothing was charged."
        );
      } catch {
        // A network throw is NOT a refusal — "we don't know what happened"
        // must never be rendered as a clean decline on a money path.
        say("Couldn't reach Sigma. We don't know whether that went through — check before retrying.");
      } finally {
        inFlight.current.delete(flightKey);
        setBuyBusy(false);
      }
    },
    [
      quickBuy.on,
      quickBuy.amountUsd,
      item.priceUsd,
      item.name,
      currency,
      nativeRate,
      colIsFixture,
      itemIsFixture,
      collection.chain,
      collection.name,
      collection.id,
      collection.symbol,
      collection.avatarUrl,
      flightKey,
      quote,
      collectionKey,
      itemIndex,
      say,
    ]
  );

  /* ── (b) THE OFFER DRAWER ───────────────────────────────────────── */
  /** USD ONLY. No settlement asset and no wrapped-token symbol anywhere — the
   *  front end is denominated in USD and the real leg (USDC on Solana) is
   *  swapped in the background. An earlier pass put "wSOL / WETH" on these
   *  forms, reasoning from OpenSea; that leaks the settlement leg into the one
   *  surface whose job is to hide it.
   *
   *  ⚠️ NOT VALIDATED AGAINST THE FLOOR. An ITEM offer is priced BELOW the
   *  floor by nature — above it you would simply buy the floor — so a
   *  floor-gate would reject the normal case. The floor stays on screen as the
   *  thing being bid against, and the only bound is the server's own
   *  MIN_OFFER_USD. */
  const [offerUsd, setOfferUsd] = useState("");
  const [offerDuration, setOfferDuration] = useState<string>(DEFAULT_OFFER_DURATION);
  const [offerBusy, setOfferBusy] = useState(false);
  const offerAmount = Number(offerUsd);
  const offerValid = Number.isFinite(offerAmount) && offerAmount >= 0.01;

  // Seed the field from the floor ONCE it is known, and only while untouched —
  // a default that keeps overwriting what the user typed is worse than none.
  const offerSeeded = useRef(false);
  useEffect(() => {
    if (offerSeeded.current) return;
    if (collection.floorUsd == null) return;
    offerSeeded.current = true;
    setOfferUsd((collection.floorUsd * 0.95).toFixed(2));
  }, [collection.floorUsd]);

  const offersGap = findGap(offersData?.gaps, "offers");
  const myItemOffers = useMemo(
    () => offersData?.mine.filter((o) => o.scope === "item" && o.itemIndex === itemIndex) ?? [],
    [offersData, itemIndex]
  );

  const submitOffer = useCallback(async () => {
    if (offerBusy || !offerValid) return;
    const days = OFFER_DURATIONS.find((d) => d.label === offerDuration)?.days;
    if (days == null) {
      say("Pick how long the offer should stand.");
      return;
    }
    setOfferBusy(true);
    try {
      const res = await createOffer(collectionKey, {
        scope: "item",
        itemIndex,
        priceUsd: offerAmount,
        durationDays: days,
      });
      if (!res.ok) {
        say(res.message ?? `Couldn't place that offer (${res.error ?? "unknown"}).`);
        return;
      }
      // Show it as the viewer's own: re-read the book so `mine` is the server's
      // answer rather than a row we drew ourselves.
      setOffersArmed(true);
      offersRes.reload();
      say(
        `Offer of ${money(offerAmount, currency)} placed on ${item.name} for ${offerDuration}. ` +
          `Nothing is escrowed — see the note in the drawer.`
      );
    } catch {
      say("Couldn't reach Sigma. That offer may not have been recorded.");
    } finally {
      setOfferBusy(false);
    }
  }, [
    offerBusy,
    offerValid,
    offerDuration,
    offerAmount,
    collectionKey,
    itemIndex,
    currency,
    item.name,
    offersRes,
    say,
  ]);

  const cancelMyOffer = useCallback(
    async (offerId: string) => {
      const res = await cancelOffer(collectionKey, offerId);
      if (!res.ok) {
        say(res.message ?? "Couldn't cancel that offer.");
        return;
      }
      offersRes.reload();
      say("Offer cancelled.");
    },
    [collectionKey, offersRes, say]
  );

  /* ── HEADER PIECES ──────────────────────────────────────────────── */

  /** THE TITLE LIVES ON THE BANNER (founder 2026-10-08). In the stagger band
   *  the column is ~250px between the 96px avatar and the Follow button, so
   *  the name truncated and the meta line repeated the collection name a third
   *  time. Raised onto the art it has the banner's full width. */
  const bannerTitle = (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 left-[118px] z-10">
      <h1
        className="m-0 truncate text-[20px] font-extrabold leading-tight tracking-[-0.01em] text-white"
        style={{ textShadow: "0 2px 14px rgba(0,0,0,.7)" }}
      >
        {item.name}
      </h1>
    </div>
  );

  /** The band under the banner, in eyeline order (founder 2026-10-08): the
   *  SELLER leads — they are the thing a buyer acts on — and the number sits
   *  on the line beneath. The collection name is absent from both: it is in
   *  the title directly above. Every avatar and @handle here navigates through
   *  MarketIdentity.href, and renders as a plain truncated address when there
   *  is no profile to open. */
  const identityRow = (
    <>
      <span className="shrink-0 text-[12.5px] font-bold text-ink-400">
        {lister ? "Listed by" : "Created by"}
      </span>
      <IdentityChip
        identity={subjectIdentity}
        avatarSize={20}
        badgeSize={13}
        nameClassName="truncate text-[14px] font-extrabold text-white"
      />
    </>
  );

  const chainLabel = collection.chain ?? "No chain";

  /* ── NO FIXTURE WITH THE DEMO SWITCH OFF ───────────────────────────
     The design fixture above stands in for a collection or item the live
     read did not return ONLY with the viewer's demo switch on. Off, the
     modal says what actually happened — still loading, failed (with a
     retry), or not found — and never draws the sample collection. Placed
     after every hook so the hook order never changes. */
  //
  // AND, WHATEVER THE SWITCH: the fixture ITEM never renders under a REAL
  // collection. fallbackItemFor() is a piece of the fixture collection
  // ("Netizens #N"); drawn beneath a collection the read DID return, it put
  // another collection's piece under that collection's name (founder
  // 2026-11-12, "Sigma Mint Path Test"). A real collection with no such item
  // says so — loading, failed, or not available — like the switch-off view.
  if ((!demo && (colIsFixture || itemIsFixture)) || (!colIsFixture && itemIsFixture)) {
    const failedRes =
      colIsFixture && colRes.failed ? colRes : itemIsFixture && itemRes.failed ? itemRes : null;
    const pending = (colIsFixture && !colRes.loaded) || (itemIsFixture && !itemRes.loaded);
    return (
      <div
        className="relative flex h-full min-h-0 flex-col gap-1.5 py-1.5"
        data-testid="dock-nft-semi"
        data-variant={sigmaLaunched ? "sigma" : "aggregated"}
        data-fixture="false"
      >
        <div className="flex shrink-0 items-center justify-end gap-2 px-2">
          <button type="button" onClick={onClose} aria-label="Close" title="Close" className={SEMI_CTRL}>
            <X size={14} />
          </button>
        </div>
        <div className="px-3">
          {failedRes ? (
            <InlineFailure
              what={failedRes === colRes ? "this collection" : "this item"}
              code={failedRes.error}
              onRetry={failedRes.reload}
            />
          ) : pending ? (
            <BubbleSkeleton rows={6} />
          ) : (
            <p className="py-6 text-center text-[12px] font-semibold text-ink-400">
              This NFT isn&apos;t available.
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col gap-1.5 py-1.5"
      data-testid="dock-nft-semi"
      data-variant={sigmaLaunched ? "sigma" : "aggregated"}
      data-fixture={colIsFixture || itemIsFixture ? "true" : "false"}
    >
      {sigmaLaunched ? (
        // ── SIGMA-LAUNCHED — the full identity: collection banner, the NFT
        //    staggered half over its bottom edge where the token's profile
        //    picture sits, and the SELLER with Follow beside it.
        <SemiBannerHeader
          bannerUrl={collection.bannerUrl}
          bannerIsVideo={false}
          bannerOverlay={
            <>
              {/* No uploaded banner ⇒ the slug-derived palette, so the page is
                  the same colour every render. */}
              {!collection.bannerUrl && <CollectionBannerArt art={collection.art} />}
              <div
                className="absolute inset-x-0 bottom-0 h-1/2"
                style={{ background: "linear-gradient(180deg,rgba(14,16,14,0) 0%,rgba(14,16,14,.55) 100%)" }}
              />
              {bannerTitle}
            </>
          }
          onShare={() => {
            const url =
              typeof window === "undefined"
                ? ""
                : window.location.pathname === "/preview"
                  ? `${window.location.origin}/preview?view=nft&collection=${encodeURIComponent(
                      collection.slug || collection.id
                    )}&index=${itemIndex}`
                  : // Off /preview the link is the production collection page,
                    // which reopens this item from `?item=` (CollectionBody).
                    // Keyed by the KEY THIS SEMI WAS OPENED WITH, not the
                    // rendered collection: while the read is loading or after
                    // it failed, `collection` is the fixture, whose slug the
                    // production route cannot resolve.
                    `${window.location.origin}/diamonds/collection/${encodeURIComponent(
                      colIsFixture ? collectionKey : collection.slug || collection.id
                    )}?item=${itemIndex}`;
            // A real copy, with the real link — not a toast about a copy.
            void navigator?.clipboard
              ?.writeText(url)
              .then(() => say("Link copied."))
              .catch(() => say("Couldn't copy that link."));
          }}
          shareLabel={`Share ${item.name}`}
          onExpand={onExpand}
          onClose={onClose}
          isLive={false}
          liveLabel=""
          onLive={() => {}}
          avatar={<NftTile art={item.art} imageUrl={item.imageUrl} alt={item.name} size={96} />}
          title={identityRow}
          meta={
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate tabular-nums text-ink-300">
                {item.rank != null ? `#${item.rank.toLocaleString()}` : "Rarity —"}
              </span>
              {(colIsFixture || itemIsFixture) && (
                <SampleChip reason="This couldn't load, so you're seeing a sample." />
              )}
            </span>
          }
          // Alerts bell LEFT of Follow, the token header's own order and the
          // token header's own bell component. Both are hidden without a
          // handle — there is nobody to follow or be alerted about.
          right={
            subjectHandle ? (
              <>
                <SemiReminderBell
                  remind={remind}
                  onToggle={() => void toggleRemind()}
                  testid="dock-nft-header-bell"
                  subject={`@${subjectHandle}`}
                />
                <NftFollowButton
                  handle={subjectHandle}
                  following={following}
                  onToggle={() => void toggleFollow()}
                />
              </>
            ) : null
          }
        />
      ) : (
        // ── AGGREGATED — indexed from another marketplace. No banner, no
        //    stagger, no Follow: the seller is an address, not an account.
        <div className="shrink-0 px-2">
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-ink-800 p-2.5">
            <NftTile art={item.art} imageUrl={item.imageUrl} alt={item.name} size={52} />
            <div className="min-w-0 flex-1">
              <h1 className="m-0 flex min-w-0 items-center gap-2 text-[15px] font-bold leading-tight text-white">
                {item.name}
              </h1>
              <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px] font-extrabold leading-tight">
                <span className="shrink-0 tabular-nums text-ink-300">
                  {item.rank != null ? `#${item.rank.toLocaleString()}` : "Rarity —"}
                </span>
                <span className="shrink-0 text-ink-500">·</span>
                <span className="shrink-0 truncate text-ink-500">Aggregated listing</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onExpand && <ExpandButton onExpand={onExpand} />}
              <button type="button" onClick={onClose} aria-label="Close" title="Close" className={SEMI_CTRL}>
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NO STATS BLOCK HERE. It printed price / last sold / top offer /
             holders / floor / 1D floor — every one of which the audit window
             below repeats — so the modal stated the same six numbers twice.
             Removed (founder 2026-10-08); the audit window is the single
             source for them, and the NFT's own price still leads the band. */}

      {/* ── The switchable window, the token's strip + fixed 151px box ── */}
      <SemiTabStrip
        tabs={BUBBLE_TABS}
        active={bubble}
        onChange={setBubble}
        right={
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
            {chainLabel}
          </span>
        }
      >
        <div className="no-scrollbar h-full overflow-y-auto" style={{ scrollbarWidth: "none" }}>
          {bubble === "audit" ? (
            colRes.failed && !colRes.data ? (
              <div className="p-2.5">
                <InlineFailure what="this collection" code={colRes.error} onRetry={colRes.reload} compact />
              </div>
            ) : colRes.loading && !colRes.data ? (
              <BubbleSkeleton />
            ) : (
              <>
                <BubbleRow
                  k="Floor price"
                  v={money(collection.floorUsd, currency)}
                  sample={priceSample}
                  sampleReason={findGap(collection.gaps, "floorUsd")?.reason}
                />
                <BubbleRow
                  k="1D floor"
                  v={fmtPct(collection.floor1dPct)}
                  tone={
                    collection.floor1dPct == null
                      ? undefined
                      : collection.floor1dPct >= 0
                        ? "up"
                        : "down"
                  }
                  sample={priceSample}
                />
                <BubbleRow
                  k="Top offer"
                  v={money(collection.topOfferUsd, currency)}
                  sample={priceSample}
                />
                <BubbleRow
                  k="Creator fee"
                  v={collection.royaltyPct != null ? `${collection.royaltyPct}%` : "—"}
                  sample={collection.royaltyPct != null && !!royaltyGap?.mocked}
                  sampleReason={royaltyGap?.reason}
                />
                <BubbleRow k="Listed" v={fmtCount(collection.listed)} sample={priceSample} />
                <BubbleRow k="Standard" v={collection.standard ?? "—"} />
              </>
            )
          ) : bubble === "holders" ? (
            holdersRes.failed && !holdersData ? (
              <div className="p-2.5">
                <InlineFailure what="the cap table" code={holdersRes.error} onRetry={holdersRes.reload} compact />
              </div>
            ) : !holdersData ? (
              <BubbleSkeleton rows={6} />
            ) : holdersAreEmpty ? (
              // A TRUE EMPTY ANSWER, not a failure: there are 0 Mint rows, so
              // this collection genuinely has no owners yet. Said plainly
              // rather than filled with sample people — a fabricated cap table
              // is a claim about who owns what.
              <div className="px-3 py-3 text-[11px] font-semibold leading-snug text-ink-400">
                No owners yet — nothing in this collection has been minted.
                {findGap(holdersData.gaps, "itemOwnership") ? (
                  <span className="mt-1 block text-ink-500">
                    {findGap(holdersData.gaps, "itemOwnership")?.reason}
                  </span>
                ) : null}
              </div>
            ) : (
              holdersData.holders.slice(0, 6).map((h, i) => (
                <div
                  key={h.identity.handle ?? h.identity.wallet ?? i}
                  className="flex items-center gap-2.5 px-3 py-[5px] text-[11.5px]"
                >
                  <span className="w-3.5 shrink-0 tabular-nums text-ink-500">{h.rank}</span>
                  {/* Square profile picture and a navigating @handle — Sigma's
                      signature shape; there is no circular avatar. */}
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <IdentityChip identity={h.identity} avatarSize={22} badgeSize={11} nameClassName="truncate font-bold text-white" />
                  </span>
                  <span className="shrink-0 tabular-nums text-ink-300">{h.owned} items</span>
                </div>
              ))
            )
          ) : colRes.failed && !colRes.data ? (
            <div className="p-2.5">
              <InlineFailure what="this collection" code={colRes.error} onRetry={colRes.reload} compact />
            </div>
          ) : colRes.loading && !colRes.data ? (
            <BubbleSkeleton rows={7} />
          ) : (
            <>
              <BubbleRow
                k="Creator"
                v={<IdentityChip identity={collection.creator} showAvatar={false} nameClassName="truncate text-[11.5px] font-extrabold text-white" badgeSize={11} />}
              />
              <BubbleRow k="Chain" v={chainLabel} />
              <BubbleRow k="Standard" v={collection.standard ?? "—"} />
              <BubbleRow
                k="Created"
                v={new Date(collection.createdIso).toLocaleDateString("en-US", {
                  month: "short",
                  year: "numeric",
                })}
              />
              <BubbleRow k="Items" v={fmtCount(collection.items)} />
              <BubbleRow k="Minted" v={fmtCount(collection.minted)} />
              <BubbleRow
                k="Owners"
                v={
                  collection.owners == null
                    ? "—"
                    : `${fmtCount(collection.owners)}${
                        collection.ownersPct != null ? ` (${collection.ownersPct.toFixed(1)}%)` : ""
                      }`
                }
              />
              {collection.address && (
                <BubbleRow
                  k={collection.explorer ?? "Address"}
                  v={
                    collection.explorerUrl ? (
                      <a
                        href={collection.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] text-green-300 hover:underline"
                      >
                        {shortWallet(collection.address)}
                      </a>
                    ) : (
                      <span className="font-mono text-[11px]">{shortWallet(collection.address)}</span>
                    )
                  }
                />
              )}
              {collection.website ? (
                <BubbleRow
                  k="Website"
                  v={
                    <a
                      href={collection.website.startsWith("http") ? collection.website : `https://${collection.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-green-300 hover:underline"
                    >
                      {collection.website}
                    </a>
                  }
                />
              ) : (
                // The link row has nothing to link to, and the payload says
                // why. Rendered rather than dropped, so the absence is a fact
                // and not a layout accident.
                <div className="px-3 pb-1 pt-1.5">
                  <GapNotice gap={findGap(collection.gaps, "socials")} />
                </div>
              )}
              {collection.about && (
                <div className="px-3 pb-2 pt-1 text-[11px] leading-relaxed text-ink-400">
                  {collection.about}
                </div>
              )}
            </>
          )}
        </div>
      </SemiTabStrip>

      {/* ── Band ──────────────────────────────────────────────────────
             The listing state is a STATE CHIP — a dot that is the state, the
             word beside it, and the live price under it. */}
      <SemiBand
        left={
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className={cn("relative flex h-2 w-2 shrink-0", item.listed && "animate-pulse")}>
              <span
                className={cn(
                  "relative inline-flex h-2 w-2 rounded-full",
                  item.listed ? "bg-green-400" : "bg-ink-600"
                )}
              />
            </span>
            <span className="min-w-0 leading-tight">
              <span
                className={cn(
                  "flex items-center gap-1 truncate text-[10px] font-extrabold uppercase tracking-wider",
                  item.listed ? "text-green-300" : "text-ink-500"
                )}
              >
                {item.listed ? "Listed now" : "Not listed"}
                {priceSample && <SampleChip reason={listingGap?.reason} />}
              </span>
              <span className="block truncate text-[13px] font-extrabold tabular-nums text-white">
                {itemRes.loading && !itemRes.data ? <Bar w={72} h={13} /> : money(item.priceUsd, currency)}
              </span>
            </span>
          </span>
        }
        right={
          <>
            <button
              type="button"
              onClick={() => {
                closeAll();
                setOffersArmed(true);
                setTicket("offer");
              }}
              className="inline-flex h-8 items-center rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.97]"
            >
              Make offer
            </button>
            <button
              type="button"
              onClick={() => {
                closeAll();
                setTicket("buy");
              }}
              className="inline-flex h-8 items-center rounded-lg bg-green-400 px-4 text-[12px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.97]"
            >
              Buy now
            </button>
          </>
        }
      />

      {/* ── Chart box + the drawers that pop up over it ───────────── */}
      <SemiChartBox>
        <NftFloorChart collectionKey={collectionKey} collection={collection} currency={currency} />

        {/* CHAT — the collection's BACKEND room, through the SAME
            CreatorChatBody the token modal's chat drawer uses. The key is
            `col-<id>`; see the chatSubject note above for why it was broken
            and why there is no `n-` branch. */}
        <SemiDrawer open={chatOpen} testid="dock-nft-chat-drawer">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800/60 px-3 py-2">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-extrabold text-white">{collection.name}</div>
              <div className="truncate text-[10.5px] font-bold text-ink-400">
                {colIsFixture ? "Community chat · sample collection" : "Community chat"}
              </div>
            </div>
            <NftFollowButton
              handle={collection.creator.handle}
              following={following}
              onToggle={() => void toggleFollow()}
            />
            <button type="button" onClick={() => setChatOpen(false)} aria-label="Close" className={SEMI_CTRL}>
              <X size={13} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {/* `key` forces a fresh room when the subject changes — the body
                caches per room and would otherwise show the previous one. */}
            <CreatorChatBody key={chatSubject.commentsRoomKey} subject={chatSubject} />
          </div>
        </SemiDrawer>

        {/* HOLDERS — the app's own leaderboard component, not a lookalike:
            RoomLeaderboardPanel is what the token modal, the live rooms and
            the frats all render, so the rows match by construction. */}
        <SemiDrawer open={holdersOpen} testid="dock-nft-holders-drawer">
          {holdersRes.failed && !holdersData ? (
            <div className="flex flex-1 items-center p-3">
              <InlineFailure what="the cap table" code={holdersRes.error} onRetry={holdersRes.reload} />
            </div>
          ) : holdersAreEmpty ? (
            <div className="flex flex-1 flex-col gap-2 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-extrabold text-white">Top holders</span>
                <button type="button" onClick={() => setHoldersOpen(false)} aria-label="Close" className={SEMI_CTRL}>
                  <X size={13} />
                </button>
              </div>
              <p className="m-0 text-[11px] font-semibold leading-snug text-ink-400">
                No owners yet — nothing in {collection.name} has been minted, so there is no cap
                table to rank.
              </p>
              <GapNotice gap={findGap(holdersData?.gaps, "itemOwnership")} />
            </div>
          ) : (
            <RoomLeaderboardPanel
              title="Top holders"
              subtitle={
                holdersData
                  ? `${collection.name} · ${fmtCount(holdersData.total)} owners${
                      holdersData.top10Pct != null ? ` · top 10 hold ${holdersData.top10Pct.toFixed(1)}%` : ""
                    }`
                  : `${collection.name} · loading`
              }
              rows={holderRows}
              onClose={() => setHoldersOpen(false)}
            />
          )}
        </SemiDrawer>

        {/* σ — THE SELLER'S HOLDINGS. A drawer like the other three, not a tab
            flip: the token modal's σ seat slides this up, and so does this. */}
        <SemiDrawer open={auditOpen} testid="dock-nft-audit-drawer">
          <ListerHoldings
            handle={subjectHandle}
            armed={holdingsArmed}
            currency={currency}
            following={following}
            onFollow={() => void toggleFollow()}
            remind={remind}
            onRemind={() => void toggleRemind()}
            onClose={() => setAuditOpen(false)}
          />
        </SemiDrawer>

        {/* TICKET — the $ seat, in whichever of its two jobs was asked for. */}
        <SemiDrawer open={ticketOpen} testid="dock-nft-ticket-drawer" z={35}>
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
            <span className="truncate text-[12px] font-extrabold text-white">
              {ticket === "offer" ? "Make offer" : "Buy"} · {item.name}
            </span>
            <button type="button" onClick={() => setTicket(null)} aria-label="Close" className={SEMI_CTRL}>
              <X size={13} />
            </button>
          </div>
          <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3" style={{ scrollbarWidth: "none" }}>
            <div className="flex items-center gap-3 rounded-xl border border-white/10 p-2.5">
              <NftTile art={item.art} imageUrl={item.imageUrl} alt={item.name} size={44} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-bold text-white">{item.name}</div>
                <div className="flex min-w-0 items-center gap-1 truncate text-[11px] text-ink-400">
                  {lister ? "Listed by" : "Created by"}{" "}
                  <IdentityChip
                    identity={subjectIdentity}
                    showAvatar={false}
                    nameClassName="truncate text-[11px] font-bold text-ink-300"
                    badgeSize={11}
                  />
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-500">
                  {ticket === "offer" ? "Floor" : "Price"}
                </div>
                <div className="text-[14px] font-extrabold tabular-nums text-white">
                  {money(ticket === "offer" ? collection.floorUsd : item.priceUsd, currency)}
                </div>
              </div>
            </div>

            {ticket === "offer" ? (
              <>
                {/* OFFERS ARE PROCESS MEMORY. Stated in the drawer, from the
                    payload's own gap — a field nobody reads is not a warning. */}
                {offersGap && <GapNotice gap={offersGap} icon={<AlertTriangle size={12} />} />}

                <label className="block">
                  <span className="mb-1.5 flex items-baseline justify-between text-[11px] font-bold text-ink-400">
                    Your offer
                    <span className="flex items-center gap-1 tabular-nums text-ink-500">
                      Floor {money(collection.floorUsd, currency)}
                      {priceSample && <SampleChip reason={findGap(collection.gaps, "floorUsd")?.reason} />}
                    </span>
                  </span>
                  <span className="flex h-10 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
                    <span className="shrink-0 text-[13px] font-extrabold text-ink-500">$</span>
                    <input
                      inputMode="decimal"
                      value={offerUsd}
                      onChange={(e) => setOfferUsd(e.target.value.replace(/[^\d.]/g, ""))}
                      aria-label="Your offer in US dollars"
                      className="min-w-0 flex-1 bg-transparent text-[15px] font-extrabold tabular-nums text-white focus:outline-none"
                    />
                  </span>
                  {/* The distance to the floor is INFORMATION, not validation:
                      an item offer below the floor is the normal case. */}
                  {collection.floorUsd != null && offerValid && (
                    <span
                      className={cn(
                        "mt-1.5 block text-[10.5px] font-bold tabular-nums",
                        offerAmount < collection.floorUsd ? "text-ink-400" : "text-amber-300"
                      )}
                    >
                      {offerAmount < collection.floorUsd
                        ? `${(((collection.floorUsd - offerAmount) / collection.floorUsd) * 100).toFixed(1)}% below floor`
                        : `${(((offerAmount - collection.floorUsd) / collection.floorUsd) * 100).toFixed(1)}% above floor — buying outright costs ${money(item.priceUsd, currency)}`}
                    </span>
                  )}
                  {!offerValid && offerUsd !== "" && (
                    <span className="mt-1.5 block text-[10.5px] font-bold text-rose-300">
                      The smallest offer the server accepts is $0.01.
                    </span>
                  )}
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-bold text-ink-400">Duration</span>
                  <select
                    value={offerDuration}
                    onChange={(e) => setOfferDuration(e.target.value)}
                    className="h-9 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] font-bold text-white focus:outline-none"
                  >
                    {/* 30 days default, six-month ceiling — an approval that
                        outlives the price it was signed against is a standing
                        bid nobody is watching. */}
                    {OFFER_DURATIONS.map((d) => (
                      <option key={d.label} value={d.label}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>

                {/* THE VIEWER'S OWN OFFERS on this item, from the server's
                    `mine` rather than a row we drew optimistically. */}
                {myItemOffers.length > 0 && (
                  <div className="rounded-lg border border-green-400/25 bg-green-400/[0.05] p-2">
                    <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-green-300">
                      Your offers on this item
                    </div>
                    {myItemOffers.map((o) => (
                      <div key={o.id} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="truncate text-[11.5px] font-bold tabular-nums text-white">
                          {money(o.priceUsd, currency)}
                        </span>
                        <span className="shrink-0 text-[10.5px] font-semibold text-ink-400">
                          expires {new Date(o.expiresIso).toLocaleDateString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => void cancelMyOffer(o.id)}
                          className="shrink-0 rounded-md border border-ink-700 px-1.5 py-0.5 text-[10px] font-extrabold text-ink-300 transition hover:border-rose-400/40 hover:text-rose-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {offersRes.failed && !offersData && (
                  <InlineFailure what="the offer book" code={offersRes.error} onRetry={offersRes.reload} compact />
                )}

                <button
                  type="button"
                  disabled={!offerValid || offerBusy}
                  onClick={() => void submitOffer()}
                  className="mt-auto h-10 shrink-0 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98] disabled:opacity-40"
                >
                  {offerBusy
                    ? "Placing…"
                    : `Place offer · ${money(offerValid ? offerAmount : null, currency)}`}
                </button>
              </>
            ) : (
              <>
                {/* THE QUOTE, ITEMISED. Every figure is nullable and prints an
                    em dash when it is unknown — a fee or a royalty nobody has
                    defined is UNKNOWN, not zero, and the quote refuses rather
                    than stating an all-in total it cannot compute. */}
                {quoteBusy && !quote ? (
                  <div className="space-y-2" aria-hidden>
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="flex items-center justify-between">
                        <Bar w={78} />
                        <Bar w={56} />
                      </div>
                    ))}
                  </div>
                ) : quoteErr && !quote ? (
                  <InlineFailure
                    what="a price for this item"
                    onRetry={() => setQuoteNonce((n) => n + 1)}
                    compact
                  />
                ) : (
                  <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[11.5px]">
                    {[
                      // ⚠️ NOT `quote?.priceUsd ?? item.priceUsd`. Once a
                      // quote exists IT is the authority, and silently
                      // substituting the grid's figure for a null quote price
                      // would show a number the server did not quote.
                      ["Price", quote ? money(quote.priceUsd, currency) : money(item.priceUsd, currency)],
                      ["Platform fee", money(quote?.feeUsd, currency)],
                      [
                        "Creator fee",
                        quote
                          ? money(quote.royaltyUsd, currency)
                          : collection.royaltyPct != null
                            ? `${collection.royaltyPct}%`
                            : "—",
                      ],
                      ["Network fee", money(quote?.gasUsd, currency)],
                      ["Chain", chainLabel],
                      ["Standard", collection.standard ?? "—"],
                    ].map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-ink-500">{k}</dt>
                        <dd className="m-0 text-right font-semibold text-white">{v}</dd>
                      </div>
                    ))}
                    <div className="contents">
                      <dt className="pt-1 text-[12px] font-extrabold text-white">Total</dt>
                      <dd className="m-0 pt-1 text-right text-[13px] font-extrabold tabular-nums text-white">
                        {money(quote?.totalUsd, currency)}
                      </dd>
                    </div>
                  </dl>
                )}

                {/* THE REFUSAL, OUT LOUD AND IN PLACE. MarketBuyQuote carries
                    `refusal` precisely so this control can say why it cannot
                    fill instead of pretending. The button is then disabled
                    WITH the reason beside it — not disabled and silent. */}
                {refusalProse(quote?.refusal) && (
                  <div
                    className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] px-2.5 py-2"
                    data-testid="dock-nft-buy-refusal"
                  >
                    <AlertTriangle size={13} className="mt-[1px] shrink-0 text-amber-300" />
                    <span className="min-w-0 flex-1 text-[10.5px] font-semibold leading-snug text-amber-200">
                      {refusalProse(quote?.refusal)}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={buyBusy || !!quote?.refusal || (!quote && !!quoteErr)}
                  onClick={() => void attemptBuy("ticket")}
                  className="mt-auto h-10 shrink-0 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98] disabled:opacity-40"
                >
                  {buyBusy
                    ? "Submitting…"
                    : quote?.refusal
                      ? "Can't buy this yet"
                      : `Buy for ${
                          quote
                            ? money(quote.totalUsd, currency)
                            : money(item.priceUsd, currency)
                        }`}
                </button>
              </>
            )}
          </div>
        </SemiDrawer>
      </SemiChartBox>

      <SemiBoltNotice notice={notice} />

      {/* Click outside an open drawer closes it — the token modal's own
          catcher, same z-[25] band below the drawers and the footer. */}
      <SemiOutsideCatcher open={chatOpen || holdersOpen || auditOpen || ticketOpen} onClose={closeAll} />

      {/* ── The five-seat footer, the token modal's exact component ──
             chat · Holders · Σ quick buy · σ holdings · $ ticket.

             THE Σ STARTS AS Σ. LiveActionBar hands the centre seat to the
             bolt the moment `bolt` is non-null, so passing a bolt object
             unconditionally rendered the ⚡ before the first tap and threw
             away tap one. Gated on `armed`: Σ is the resting face, tap one
             arms and swaps it to ⚡, tap two fires. The two-click arming is
             unchanged — only what tap two DOES is new. */}
      <SemiActionBar
        onChat={() => {
          const next = !chatOpen;
          closeAll();
          setChatOpen(next);
        }}
        onHolders={() => {
          const next = !holdersOpen;
          setHoldersArmed(true);
          closeAll();
          setHoldersOpen(next);
        }}
        holdersActive={holdersOpen}
        holdersLabel="Top holders"
        onArm={() => {
          // ARM. Refuses before arming when the master switch is off: an armed
          // face is a promise tap 2 would have to break.
          if (!quickBuy.on) {
            say("Quick Buy is off — turn it on in the ⚡ panel in the top bar to buy from here.");
            return;
          }
          setArmed(true);
        }}
        onSigma={() => {
          const next = !auditOpen;
          setHoldingsArmed(true);
          closeAll();
          setAuditOpen(next);
        }}
        sigmaActive={auditOpen}
        sigmaLabel={subjectHandle ? `@${subjectHandle}'s holdings` : "Seller holdings"}
        onDollar={() => {
          const next = ticketOpen ? null : ("buy" as const);
          closeAll();
          setTicket(next);
        }}
        dollarLabel="Open ticket"
        bolt={
          armed
            ? {
                ticker: `#${item.num}`,
                armed: true,
                amountUsd: item.priceUsd,
                mode: "buy" as const,
                busy: buyBusy,
              }
            : null
        }
        onBolt={
          armed
            ? () => {
                // Disarm FIRST, so a refusal below needs no revert.
                setArmed(false);
                void attemptBuy("bolt");
              }
            : undefined
        }
        boltRef={boltRef}
      />
    </div>
  );
}
