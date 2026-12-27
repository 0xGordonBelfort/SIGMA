"use client";

// DecksDrawer — the Live Room v2 right-side "Decks" command deck (preview).
// (Cue-card ♥ is interactive; broadcast controls gated to host/co-host.)
//
// One drawer, sized/styled to match ChatDrawer EXACTLY (absolute inset-0 z-30,
// translateY slide, charcoal blurred scrim, small square-rounded h-8 w-8 icon
// tabs). Six tabs: DEX · Callouts · Liquidity Pools · Creator Tokens · Pre-Sales ·
// Predictions.
//
// Cards REPLICATE the app's existing designs (pump.fun-style square graph cards
// = CreatorTokenCard; prediction cue cards = LivePredictionCard; DEX rows =
// TerminalTokenRow) using the REAL `fakeLaunches` fixtures + the real Sparkline
// + square-rounded Avatar, so the look is consistent. Every card carries a
// 3-dot VERTICAL menu (Post / Quote Post / Send via DM / Pin / Overlay),
// anchored in panel coordinates (ContentSlot.openMenuAt technique) so it is
// never clipped by the scroll container. Tapping a card opens a detail view
// (chart + metrics, or the Add Liquidity screen for a pool) INSIDE the drawer.
// Vertical SNAP scrolling (2 cards per row) — no parallax. MOCK: no real trade.

import { seededSeries } from "@/lib/streams/seededSeries";
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type MouseEvent as ReactMouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
// Mount only what is on screen — the panel + its slide stay put, the CONTENT
// unmounts once the close animation has finished. See the module's header.
// The flip side of that win: the tabs unmount on every tab CHANGE too, so
// anything the reader typed or scrolled has to be checkpointed in a bag held by
// this always-mounted shell — the same mechanic behind the chat drafts.
import {
  useDrawerContentMounted,
  useStickyBag,
  type StickyBag,
} from "../drawerContentMount";
// Whether the deck shows its fixture inventory is the ROOM's call (the
// viewer's demo switch AND not a real space) — see useDeckFixtures.
import { useRoomDemoFurniture } from "../roomDemo";
import {
  CandlestickChart,
  Droplet,
  Rocket,
  Ticket,
  TrendingUp,
  TrendingDown,
  Search,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Repeat2,
  Quote,
  Send,
  ExternalLink,
  GraduationCap,
  LineChart,
  Pin,
  PictureInPicture2,
  Heart,
  Plus,
  Gem,
  Megaphone,
  X,
  Link2,
  Image as ImageIcon,
  Check,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ArtImg } from "@/components/ui/ArtImg";
import { Sparkline } from "@/components/streams/Sparkline";
import { LaunchMiniChart } from "@/components/launchpad/LaunchMiniChart";
import {
  ChartSurface,
  type ChartToken,
} from "@/components/liveroom/content/ContentSlot";
import {
  liveFairLaunches,
  activePresales,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
// The shared cue-card art painter + its VM adapter. The DEX list rows reuse the
// EXACT art treatment the cue cards use (same motif/hue/"thumb" seed) so a token
// paints identically in the list and on its card — square + rounded, never a
// circular avatar.
import { CueCardArt } from "@/components/cuecards/CueCardArt";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import {
  useCardEngagement,
  type EngagementBaseline,
} from "@/components/cuecards/useCardEngagement";
// Diamond Marketplace — reuse the REAL demo market + buy modal + purchase hook
// (demo branch = pure local state, no wallet/on-chain) so the in-drawer Buy
// triggers the same purchase execution flow as /diamonds.
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { ThesisMarketList } from "@/components/thesis/ThesisMarketsBoard";
import { useThesisMarkets } from "@/components/thesis/useThesisMarkets";
import { TokenCalloutsPanel } from "@/components/liveroom/content/ContentSlot";
import { CreatorProfileHoverBubble } from "@/components/cuecards/CreatorProfileHoverBubble";
import { SocialIcon, XLogo } from "@/components/launchpad/TerminalTokenRow";
import { terminalLinks } from "@/lib/terminal/source";
import { demoDiamondMarket } from "@/lib/diamonds/demo";
import type { DiamondBundleVM, DiamondMarketData } from "@/lib/diamonds/types";
import {
  DiamondAccountProvider,
  useDiamondAccount,
} from "@/components/diamonds/DiamondAccountProvider";
import { TierDiamondVideo } from "@/components/diamonds/TierDiamondVideo";
// The Vault — the REAL scanner, mounted compactly in this drawer. Same component
// /diamonds mounts, same wiring hook, same server-authoritative endpoint. No local
// outcome, no demo branch: see DeckVaultPanel at the bottom of this file.
import { DiamondVault } from "@/components/diamonds/DiamondVault";
import { DiamondListModal } from "@/components/diamonds/DiamondListModal";
import { DiamondExplosion } from "@/components/diamonds/DiamondExplosion";
import { useVaultScan } from "@/components/diamonds/useVaultScan";
import { useWalletMe } from "@/components/wallet/WalletIdentityHeader";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { formatSol, platformFee, sellerProceeds } from "@/lib/diamonds/format";
import { Avatar } from "@/components/ui/Avatar";
import type { DeckTarget } from "./deckTarget";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";

type Tab =
  "dex" | "callouts" | "liquidity" | "creator" | "presales" | "thesis";

const TABS: { id: Tab; label: string; icon: typeof CandlestickChart }[] = [
  { id: "dex", label: "DEX", icon: CandlestickChart },
  // ⚠️ SWAP's SLOT, REPURPOSED (founder 2026-08-16): "remove the swap
  // feature entirely since users can swap in the Trenches tab." Same
  // position in the row so the icon order every reader has learned does
  // not shuffle.
  //
  // ⚠️ Megaphone, NOT a new glyph. It is THE callout icon everywhere else in
  // this app — ContentSlot's own Callouts tab, CreateCalloutComposer,
  // CalloutRewardToaster, the dashboard's Calls KPI — and the founder asked
  // for the exact icon callouts already use.
  { id: "callouts", label: "Callouts", icon: Megaphone },
  { id: "liquidity", label: "Liquidity Pools", icon: Droplet },
  { id: "creator", label: "Creator Tokens", icon: Rocket },
  ...(PRESALES_SURFACED ? [{ id: "presales" as const, label: "Pre-Sales", icon: Ticket }] : []),
  { id: "thesis", label: "Thesis Markets", icon: TrendingUp },
];

/* ── Fixtures ─────────────────────────────────────────────────────────── */

// The fixture inventory itself — `true` because these arrays ARE the demo
// set (viewer-independent fixture data); which set a panel renders is chosen
// at render by useDeckFixtures() below.
const _fair = liveFairLaunches(true);
// The room's flagship token. Pinned bubbles + the preview top-bar reference
// "$SIGMA", but the live fair-launch fixtures don't include it — so a click
// deep-link couldn't resolve its chart. Seed it here (cloned shape, relabeled)
// so clicking a $SIGMA bubble lands straight on its chart + Trade button.
const SIGMA_FIXTURE_MARKET = (() => {
  const priceUsd = 0.0184;
  const supply = 1_000_000_000;
  // Deterministic seeded walk, rescaled so its last point IS the price and the
  // 24h change is read off the same line the sparkline draws.
  const raw = seededSeries("sigma-room-flagship", 48);
  const k = priceUsd / raw[raw.length - 1];
  const chartSeries = raw.map((v) => v * k);
  const change24h =
    Math.round(((chartSeries[chartSeries.length - 1] / chartSeries[0] - 1) * 100) * 10) / 10;
  return {
    priceUsd,
    change24h,
    marketCapUsd: priceUsd * supply,
    volumeUsd24h: 2_460_000,
    holders: 8_420,
    athUsd: priceUsd * 1.34,
    chartSeries,
  } satisfies Partial<FakeSigmaLaunch>;
})();
const SIGMA_TOKEN: FakeSigmaLaunch = {
  ..._fair[0],
  mint: "sigma-room-flagship",
  ticker: "SIGMA",
  name: "Sigma",
  emoji: "Σ",
  creator: "max",
  // Null the cloned photo so TokenGraphic renders the "Σ" glyph, not WIF's image.
  imageUrl: null,
  logoUrl: null,
  // Its OWN fixture figures. Only identity used to be overridden, so the
  // $SIGMA row showed WIF's exact price / MC / 24h directly above dogwifhat.
  ...SIGMA_FIXTURE_MARKET,
};
// DEMO SEAM. Every card tab below is fixture inventory — invented prices,
// market caps, raises, APRs and odds. Rendering those beside Buy / Add
// Liquidity / Swap controls in a REAL room presents fabricated numbers as
// market data, so outside a demo room the universes are empty and the panels
// say why (DeckNoFeed). Same call PurchaseDexBoostsModal makes for its
// boostable-token picker: fixtures are fine as a showcase, never as a money
// surface.
//
// The DEMO_* arrays are unconditional fixtures; WHICH set a panel renders is
// chosen at render by useDeckFixtures(). They used to be `DEMO_MODE ? … : []`
// at module scope, which cannot follow a per-viewer switch — and a REAL space
// must get the empty set even with the switch on.
export const DEMO_DEX_TOKENS: FakeSigmaLaunch[] = [SIGMA_TOKEN, ..._fair];
export const DEMO_PRESALES: FakeSigmaLaunch[] = activePresales(true);
// The real demo Diamond Marketplace (12 collectibles + market stats). Client-safe
// (types-only import); the drawer's ◆ tab renders these + the real buy flow.
// demoDiamondMarket() is fixture inventory with a fixture SOL balance, and
// the in-drawer buy flow's demo branch just debits that local balance and
// marks the bundle owned — then renders "Purchased! … is now in your
// collection." No listing is bought and nothing enters the user's wallet.
// Demo seam only; outside demo the drawer says so and points at /diamonds,
// which runs the real market. (Whether the fixture source is live is
// useDeckFixtures().diamondLive.) Built lazily, and only for the demo set —
// with the fixtures off it is never consulted.
// Both memos keep the object STABLE across renders (the chart's floor memo
// depends on it).
let diamondMarketMemo: DiamondMarketData | null = null;
let noDiamondMarketMemo: DiamondMarketData | null = null;
function deckDiamondMarket(diamondLive: boolean): DiamondMarketData {
  if (!diamondLive) return (noDiamondMarketMemo ??= demoDiamondMarket(false));
  return (diamondMarketMemo ??= demoDiamondMarket(true));
}

export interface DeckMarket {
  id: string;
  question: string;
  category: string;
  yesPct: number; // 0..100
  volumeUsd: number;
  closesIn: string;
  series: number[]; // yes-probability history for the sparkline
  fresh?: boolean;
  /** Who opened the market — a persona handle in the demo cohort, so the
   *  bubble's creator chip and its profile hover resolve the same way every
   *  other demo surface's do. Same species of demo fiction as the fixture
   *  launches' `creator`. */
  creator: string;
}
export const DEMO_MARKETS: DeckMarket[] = [
  {
    id: "m-sol",
    creator: "tobimakes",
    question: "Will $SIGMA cross $3M market cap today?",
    category: "Crypto",
    yesPct: 63,
    volumeUsd: 8400,
    closesIn: "2h 40m",
    series: [48, 51, 49, 55, 58, 54, 60, 63],
  },
  {
    id: "m-host",
    creator: "ariascout",
    question: "Does the host hit 2,000 listeners this stream?",
    category: "Stream",
    yesPct: 38,
    volumeUsd: 2100,
    closesIn: "58m",
    fresh: true,
    series: [50, 47, 44, 46, 41, 39, 40, 38],
  },
  {
    id: "m-price",
    creator: "junodelta",
    question: "SOL above $160 by Friday close?",
    category: "Crypto",
    yesPct: 71,
    volumeUsd: 14900,
    closesIn: "2d 6h",
    series: [60, 62, 65, 63, 68, 70, 69, 71],
  },
  {
    id: "m-launch",
    creator: "ronanmint",
    question: "Will a token graduate on stream tonight?",
    category: "Launchpad",
    yesPct: 55,
    volumeUsd: 5200,
    closesIn: "4h 10m",
    series: [45, 48, 52, 50, 53, 54, 56, 55],
  },
];

interface DeckPool {
  id: string;
  launch: FakeSigmaLaunch; // the token side of the pair
  quote: "SOL" | "USDC"; // the paired asset
  tvlUsd: number;
  volume24hUsd: number;
  aprPct: number;
  feePct: number; // fee tier
}
// Pools reuse the real fair-launch tokens, each paired with SOL or USDC. TVL /
// APR / volume are derived deterministically from the token's own numbers (no
// RNG — stays SSR-stable).
export const DEMO_POOLS: DeckPool[] = liveFairLaunches(true)
  .slice(0, 8)
  .map((l, i) => {
    const tvlUsd = Math.max(5000, Math.round(l.marketCapUsd * 0.28));
    const feePct = i % 3 === 0 ? 0.3 : i % 3 === 1 ? 1 : 0.05;
    const apr = ((l.volumeUsd24h * (feePct / 100) * 365) / tvlUsd) * 100;
    return {
      id: `pool-${l.mint}`,
      launch: l,
      quote: i % 2 === 0 ? ("SOL" as const) : ("USDC" as const),
      tvlUsd,
      volume24hUsd: l.volumeUsd24h,
      aprPct: Math.min(280, Math.max(6, Math.round(apr))),
      feePct,
    };
  });

/** The deck's universes for THIS room: the demo inventory in a demo room,
 *  empty everywhere else (a real space included, whatever the switch says). */
export interface DeckFixtures {
  dexTokens: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
  /** The diamond market is fixture inventory with a local-only buy. */
  diamondLive: boolean;
  markets: DeckMarket[];
  pools: DeckPool[];
}
// Two module constants, so the hook hands back the SAME object on every
// render — the panels' memoized baselines and the drawer's resolver can depend
// on it without recomputing.
const DECK_FIXTURES_DEMO: DeckFixtures = {
  dexTokens: DEMO_DEX_TOKENS,
  presales: DEMO_PRESALES,
  diamondLive: true,
  markets: DEMO_MARKETS,
  pools: DEMO_POOLS,
};
const DECK_FIXTURES_NONE: DeckFixtures = {
  dexTokens: [],
  presales: [],
  diamondLive: false,
  markets: [],
  pools: [],
};
export function useDeckFixtures(): DeckFixtures {
  return useRoomDemoFurniture() ? DECK_FIXTURES_DEMO : DECK_FIXTURES_NONE;
}

/* ── Formatting ───────────────────────────────────────────────────────── */

function fmtCompactUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}
function fmtPrice(n: number): string {
  if (!n) return "—";
  if (n < 0.01) return `$${n.toPrecision(2)}`;
  return `$${n.toFixed(n < 1 ? 4 : 2)}`;
}
/** Signed 24h change. ONE implementation, shared by the DEX list rows and the
 *  DetailView they open — a token's 24h must never read two ways between the
 *  row you tapped and the panel it opened. */
function fmtPct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}
function bondingPct(l: FakeSigmaLaunch): number {
  if (l.phase === "presale" && l.raisedSol != null && l.graduationSol > 0) {
    return Math.min(100, Math.round((l.raisedSol / l.graduationSol) * 100));
  }
  // Fair launches bond toward the ~$69K graduation target.
  return Math.min(100, Math.round((l.marketCapUsd / 69_000) * 100));
}
function chunk2<T>(arr: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += 2) out.push(arr.slice(i, i + 2));
  return out;
}

/* ── The 2-up cue-card grid geometry, shared by EVERY card tab (Liquidity
      Pools · Creator Tokens · Pre-Sales · Predictions) ────────────────────

   One definition, not four copies — the four tabs must snap identically.

   The scroller carries NO vertical padding on purpose: each row is `h-full`,
   so a row is exactly the scroller's content height and every snap position
   is an exact multiple of it. Padding here would shrink `h-full` below the
   viewport and let the next row peek.

   The row's max-width caps the PAIR's width, which is what caps the square
   art (art = card width = (row width − gap) / 2) and therefore the card's
   total height. The drawer only owns the room's speaker band (~332px of
   scroller), and a full-bleed square would alone be 239px — leaving too
   little for the title/metric/creator/♥◆ stack, which is why the ♥/◆ row
   used to be clipped by `content-center`. Capping the pair keeps the art
   SQUARE and the cards side by side; they just don't run edge to edge.

   The old flat 452px cap is GONE (founder 2026-08-10: the squares looked
   smushed and floated off the edges; they must reach for the drawer edge like
   the Diamond Marketplace grid does). The pair now runs to the full drawer
   width and the HEIGHT is the only thing that limits the art:
     • `max-w-full` (class) — no artificial width cap; the fallback if the
       browser lacks `cqh` is simply "fill the drawer".
     • DECK_CARD_ROW_FIT (inline, wins when supported) — the real constraint,
       re-derived from the band's ACTUAL height via container-query units, so
       a shorter speaker band shrinks the art instead of clipping the ♥/◆ row.
       At the 362px band it yields 524px (art ~257, matching Diamond's 256);
       when a linked token's strip shortens the band it tightens automatically,
       which is what protects the ♥/◆ row now that the flat cap is gone. */
// 119px reserved for the stack under the art (title / ticker / price /
// creator / ♥◆). Measured 2026-08-10: at the 362px band the `100%` term wins
// (488 < 496) so this costs NOTHING in the normal case; it only bites on the
// SHORT band you get with a token linked, where too small a reserve leaves
// Predictions — the tallest stack — a few px from clipping.
// 105 -> 112 when Predictions measured 3px; 112 -> 119 on 2026-08-11 to pay
// for the art→metrics gap widening (mt-[5px] -> mt-[12px]), which grows every
// stack by 7px. Keep this in lockstep with that gap.
const DECK_CARD_ROW_FIT = "min(100%, calc((100cqh - 119px) * 2 + 10px))";
const DECK_CARD_SCROLLER =
  "flex-1 min-h-0 overflow-y-auto snap-y snap-mandatory px-3 [container-type:size]";
const DECK_CARD_ROW =
  "mx-auto grid h-full w-full max-w-full snap-start snap-always grid-cols-2 content-center gap-x-2.5";

/* ── A confirmed Fast Buy, marked on the token's chart. ────────────────
 *
 * Produced by the room's bottom-bar bolt and handed down so the chart the
 * bolt opened carries a record of the fill it just made.
 *
 * ⚠️ CONFIRMED FILLS ONLY, and ⚠️ PLACED BY TIME, NOT BY PRICE — the same two
 * rules HostTradeBubbles carries. The room's charts are TradingViewCandles /
 * DockTokenChartCard and this marker sits OUTSIDE them, with no access to the
 * price scale, so it is anchored to the right edge (the newest point on the
 * time axis, which is when the fill happened) at a fixed band. It claims
 * nothing about the candle it filled at — the buy path never reads a fill
 * price back, so any price implied here would be invented.
 *
 * ⚠️ IT PRINTS NOTHING (founder 2026-08-13). The mark is a green disc with a
 * ⚡ inside and no label at all: no SOL figure, no signature, no SAMPLE chip.
 * The fields below still travel because the marker's accessible name is built
 * from them, but nothing about a SIMULATED fill is visible on the chart any
 * more — that was the founder's explicit call. What still separates the two,
 * unchanged by that decision: the fire-time bolt notice ("$X is a demo token —
 * SAMPLE fill only. No transaction was created and nothing was charged."), the
 * Super Chat-style celebration plate ("Sample fill · nothing charged · no
 * diamonds earned", amber ⚠️ SAMPLE chip), and the structural fact that a
 * simulated fill has NO signature and NO diamond figure to render. */
export interface DeckBuyMarker {
  /** Mint the fill was made against — the marker only draws on THIS chart. */
  mint: string;
  ticker: string;
  /** WHICH WAY (founder 2026-08-16: "green lightning bolt for buys and a red
   *  lightning bolt for sells"). Previously absent because only buys were ever
   *  recorded — the Quick Sell path wrote nothing at all. */
  side: "buy" | "sell";
  /** WHEN the fill confirmed, ms since epoch. This is what anchors the mark to
   *  a point on the line instead of to the right edge: x comes from this, and
   *  y from the series' own value at this time.
   *
   *  ⚠️ IT IS A TIME, NOT A PRICE, AND THAT DISTINCTION IS THE WHOLE POINT.
   *  No venue returns a fill price — `swap`/`buy`/`sell` all resolve to
   *  `{ signature, mint }` — so the mark states WHEN the trade happened and
   *  lets the chart say where it was drawing at that moment. It must never
   *  acquire a "filled at $X" label off that y, which would be a fabrication. */
  at: number;
  /** SOL that went in (buy) or was targeted out (sell). */
  solIn: number;
  /** Confirmed transaction signature. REAL fills only — a simulated fill has
   *  none. The absence is the point: there is no code path that can render a
   *  signature for a fill that never existed. */
  signature?: string;
  /** TRUE ⇒ the room's linked token is a FIXTURE, so no transaction was
   *  created and nothing was charged. The mark still goes on the chart — the
   *  bolt's whole flow is otherwise invisible in a demo room — and since
   *  2026-08-13 it is the SAME green mark a real fill gets, by founder
   *  instruction ("just show the clean marker"). It survives here for the
   *  accessible name and for `data-simulated`; it no longer re-colours or
   *  re-labels anything on screen. The honest copy moved nowhere — it is
   *  still on the bolt's own notice and on the celebration plate. */
  simulated?: boolean;
}

/* ── A tapped subject (drives the in-drawer detail view). ─────────────── */

type Subject =
  | {
      kind: "token";
      launch: FakeSigmaLaunch;
      tone: "green" | "blue";
      /* ⚠️ `chartOnly` is GONE (founder 2026-08-14). It existed to give the
         BOLT'S route — and only that route — a full-bleed chart with no Buy
         CTA. The founder hit the CTA on the ordinary route (Decks → token row →
         detail) and removed it everywhere: "Remove that large Buy button
         completely. We'll handle buying through the lightning bolt in the
         bottom nav." With the CTA gone on every path, a flag that only ever
         meant "no CTA here" can no longer be false in any way that shows, so it
         is deleted rather than left as a branch nothing can take. */
    }
  | { kind: "market"; market: DeckMarket }
  | { kind: "pool"; pool: DeckPool };

/* ── WHAT THE DRAWER CURRENTLY HAS OPEN, reported to the room ──────────
 *
 * Founder 2026-08-14: "When you open any token in the DEX drawer, it should
 * automatically become the linked token for the lightning bolt." The bolt lives
 * on the room's bottom bar, so the room has to be told — continuously, and
 * without a frame of lag — which subject is on screen in here.
 *
 * ⚠️ PRESALES ARE FAST-BUY TARGETS (founder correction 2026-08-17). The old
 * split between `token` and `presale` enforced a no-buying doctrine that no
 * longer matches the model: presale contributions go through the SAME
 * program path the launchpad's own action panel uses — `sigma.buy` with no
 * min-out (fixed price, the program ignores it), SOL escrowed on-chain until
 * graduation, tokens claimed via `sigma.claimPresale` after finalize. The
 * room's bolt now carries that exact branch, so a presale reports as a
 * buyable `token` subject. The `presale` member survives in the type for any
 * external consumer, but nothing in this file produces it any more.
 *
 * `market` (prediction) and `pool` (Add Liquidity) are reported for the same
 * reason: they are subjects the reader deliberately opened, and the room needs
 * to know that the chart under the bolt is NOT a buyable token. Reporting
 * `null` for them would be indistinguishable from "the reader is browsing a
 * grid", which is a materially different situation.
 *
 * ⚠️ REPORTED IN THE SAME COMMIT AS THE STATE CHANGE — see `applyDetail`. An
 * effect-based report would be ONE COMMIT LATE, and the room arms a spend off
 * this value; this file's own buy-marker doctrine (see DeckBuyMarker) was
 * rewritten for exactly that class of bug. */
export type DeckOpenSubject =
  | { kind: "token"; launch: FakeSigmaLaunch }
  | { kind: "presale"; launch: FakeSigmaLaunch }
  | { kind: "market"; market: DeckMarket }
  /** A diamond NFT's chart is open — its Buy is the bolt's second tap
   *  (founder 2026-08-17). Reported by the diamonds view, not applyDetail. */
  | { kind: "diamond"; bundle: DiamondBundleVM }
  | { kind: "pool" };

/** Subject → report. Presale is split out of `token` by PHASE (the authority),
 *  with the card's blue tone as a corroborating signal — the Pre-Sales grid and
 *  the `ticker` deep-link both paint blue, and neither may ever be handed to
 *  the room as a buyable token. */
function toOpenSubject(s: Subject | null): DeckOpenSubject | null {
  if (!s) return null;
  // The market rides along (founder 2026-08-17) so the room can point the
  // bolt at THIS prediction — same reason the token member carries its launch.
  if (s.kind === "market") return { kind: "market", market: s.market };
  if (s.kind === "pool") return { kind: "pool" };
  /* Presales report as buyable tokens (founder 2026-08-17): the bolt's fire
     path carries the launchpad's own contribution branch — sigma.buy, no
     min-out, SOL escrowed by the program until graduation. See the
     DeckOpenSubject note above. */
  return { kind: "token", launch: s.launch };
}

/** A confirmed (or SAMPLE) prediction bet — the market chart's marker unit.
 *  Time and stake only; the y the chart draws it at is the series' own value,
 *  the same honesty rule the token trade marks carry. */
export interface DeckBetMark {
  side: "yes" | "no";
  at: number;
  sol: number;
  simulated?: boolean;
}

/* ── Drawer shell ─────────────────────────────────────────────────────── */

export function DecksDrawer({
  open,
  onClose,
  target,
  isHost = false,
  onHeart,
  onLinkToken,
  buyMarkers,
  linkedToken,
  onOpenSubjectChange,
  predictionArm,
  onArmPrediction,
  betMarkers,
  diamondFireNonce,
}: {
  open: boolean;
  onClose: () => void;
  /** A deep-link set when the viewer clicks a pinned/overlay bubble on the video
   *  — jumps the drawer straight to the matching tab (+ that token's chart). A
   *  fresh object per click re-applies even for the same tab. */
  target?: DeckTarget | null;
  /** Host / co-host. Gates the room-config "Link Token" option in the + menu —
   *  audience members can still create their own token / pre-sale / prediction,
   *  but can't attach a token to the room. */
  isHost?: boolean;
  /** Tapping a cue card's ♥ fires this — floats a heart up over the room and
   *  gives the creator a diamond. Threaded to every card via DeckHeartContext. */
  onHeart?: () => void;
  /** + → Link Token → "Link": attaches the picked token to the ROOM (the room
   *  flips to its token top bar + token drawer tabs). Host/co-host only. */
  onLinkToken?: (token: FakeSigmaLaunch) => void;
  /** CONFIRMED Fast Buys from the room's bottom-bar bolt, KEYED BY MINT.
   *
   *  ⚠️ A MAP, NOT A SINGLE MARKER (2026-08-14). It used to be one pre-matched
   *  marker for the room's LINKED token, which was correct only while the bolt
   *  could buy nothing else. The bolt now buys whatever chart this drawer has
   *  open, so a fill can belong to a token the room is not linked to, and a
   *  pre-matched prop would have hidden it on its own chart.
   *
   *  Handing the whole record down keeps the safety property STRONGER, not
   *  weaker: the marker is LOOKED UP by the mint being charted, on every
   *  render, so there is no commit in which a fill against one mint is handed
   *  to another mint's chart. (The previous shape needed a second `mint ===`
   *  gate here precisely because the prop could be one commit stale.) */
  /** Every fill of this session, per mint — a buy and a later sell are two
   *  different points on the line, so this can no longer be one mark. */
  buyMarkers?: Record<string, DeckBuyMarker[]>;
  /** The token linked to the ROOM. A deep-link for ITS ticker resolves to
   *  THIS row rather than to the deck's own inventory.
   *
   *  Two reasons, both load-bearing now that the bottom-bar bolt deep-links
   *  here before it buys:
   *    1. WHAT YOU SEE IS WHAT YOU BUY. The bolt buys the room's linked row;
   *       if the drawer charted a same-ticker fixture instead, the chart under
   *       the confirm tap would be a different token's.
   *    2. The deck's own universes are empty outside a demo room (deliberately
   *       — see useDeckFixtures), so there a ticker lookup finds nothing and
   *       the deep link lands on a bare tab. The room's linked token is not fixture
   *       inventory, so it resolves in every mode. */
  linkedToken?: FakeSigmaLaunch | null;
  /** Fires whenever the drawer's open SUBJECT changes — the room reads this to
   *  decide what the bottom-bar bolt targets (founder 2026-08-14: "the
   *  lightning bolt always buys whatever chart you're currently viewing in the
   *  drawer"). See DeckOpenSubject, and `applyDetail` for the timing rule. */
  onOpenSubjectChange?: (subject: DeckOpenSubject | null) => void;
  /** Which outcome the room's bolt is currently armed on, if any — drives the
   *  YES/NO pair's active state so the header and the bolt can never disagree
   *  about what the next tap stakes. */
  predictionArm?: { marketId: string; side: "yes" | "no" } | null;
  /** Fired by the YES/NO pair (founder 2026-08-17: "clicking Yes or No should
   *  arm the lightning bolt for that outcome"). Owned by the ROOM, like every
   *  other bolt arm — the drawer only reports the choice. */
  onArmPrediction?: (market: DeckMarket, side: "yes" | "no") => void;
  /** This session's bets per market id — the market chart's markers. */
  betMarkers?: Record<string, DeckBetMark[]>;
  /** Increments each time the room's ARMED bolt is tapped while a diamond
   *  chart is open — the drawer executes that diamond's purchase (the buy
   *  machinery lives in the drawer's DiamondAccountProvider, so the room can
   *  only signal, never spend directly). */
  diamondFireNonce?: number;
}) {
  const fixtures = useDeckFixtures();
  const [tab, setTab] = useState<Tab>("dex");
  const [detail, setDetail] = useState<Subject | null>(null);
  /* ⚠️ EVERY WRITE TO `detail` GOES THROUGH HERE — there is no bare
   * `setDetail` left in this file, deliberately.
   *
   * The room ARMS A SPEND against whatever this drawer has open. React batches
   * both state writes below into ONE commit, so the room's idea of the open
   * subject can never trail the chart the reader is actually looking at. An
   * effect on `[detail]` would have reported the change a commit LATER, which
   * means a window — however short — in which the bolt is armed on token A
   * while token B's chart is on screen. That is the single failure this whole
   * feature has to be impossible, and it is the same "an effect clear is one
   * commit late" trap the buy marker was rewritten to escape (see
   * DeckBuyMarker). Do not replace this with an effect. */
  const onOpenSubjectChangeRef = useRef(onOpenSubjectChange);
  onOpenSubjectChangeRef.current = onOpenSubjectChange;
  const applyDetail = useCallback((next: Subject | null) => {
    setDetail(next);
    onOpenSubjectChangeRef.current?.(toOpenSubject(next));
  }, []);
  // Unmounting is also "nothing is open any more". Without this the room would
  // keep a target for a drawer that no longer exists.
  useEffect(
    () => () => {
      onOpenSubjectChangeRef.current?.(null);
    },
    []
  );
  const [queryByTab, setQueryByTab] = useState<Partial<Record<Tab, string>>>({});
  const query = queryByTab[tab] ?? "";
  const setQuery = useCallback(
    (v: string) => setQueryByTab((prev) => ({ ...prev, [tab]: v })),
    [tab]
  );
  // The + action icon (FIRST in the tab row) opens a small popup: Create Token
  // (a modal) or Link Token (the in-drawer token picker view). The ◆ icon (LAST)
  // opens the Diamond Marketplace IN the drawer (no navigation).
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [createTokenOpen, setCreateTokenOpen] = useState(false);
  const [createPresaleOpen, setCreatePresaleOpen] = useState(false);
  const [createPredictionOpen, setCreatePredictionOpen] = useState(false);
  const [linkView, setLinkView] = useState(false);
  const [diamondsView, setDiamondsView] = useState(false);
  // The Vault, opened by the VAULT button that takes the search field's vacated
  // slot in the diamonds view. Only reachable from there (it is cleared with every
  // other sub-view), so the header can never show it out of context.
  const [vaultView, setVaultView] = useState(false);
  // True only while a scan POST is in flight. The scan spends real Green
  // Diamonds and delivers a real cNFT ~10s before the reveal finishes, so both
  // ways OUT of the Vault lock for that window — otherwise a stray tap charges
  // the user and throws the result away. See DeckVaultPanel's guardedScan.
  const [vaultBusy, setVaultBusy] = useState(false);
  // Reset the + overlays / sub-views when the drawer closes so nothing reappears
  // over the deck on reopen (the drawer stays mounted; only `open` toggles).
  useEffect(() => {
    if (!open) {
      setCreateTokenOpen(false);
      setCreatePresaleOpen(false);
      setCreatePredictionOpen(false);
      setPlusMenuOpen(false);
      setLinkView(false);
      setDiamondsView(false);
      setVaultView(false);
      applyDetail(null);
      // Every tab's search, not just the active one — closing the drawer is the
      // deliberate "start clean" reset it has always been.
      setQueryByTab({});
      setCardMenu(null);
      setToast(null);
    }
  }, [open, applyDetail]);

  // Always-current linked token for the deep-link resolver below, which runs
  // only on a fresh `target` and so must not close over a stale one.
  const linkedTokenRef = useRef<FakeSigmaLaunch | null>(null);
  linkedTokenRef.current = linkedToken ?? null;

  // Deep-link: when a bubble on the video is clicked, jump straight to the
  // matching tab (+ that token's chart), resetting any open sub-view/search.
  // Runs once per fresh `target` object (a new click = a new object).
  useEffect(() => {
    if (!target) return;
    setLinkView(false);
    setDiamondsView(false);
    setVaultView(false);
    // A bubble tap is an explicit jump to a specific thing — it must land on it,
    // never on a leftover filter that hides it.
    setQueryByTab({});
    applyDetail(null);
    // The ROOM's linked token wins its own ticker (see the `linkedToken`
    // prop). Read through a ref so a token swapped between deep-links can't
    // leave this effect resolving the previous one — the effect deliberately
    // runs only on a fresh `target`.
    const findTok = (tk?: string) => {
      if (!tk) return undefined;
      const linked = linkedTokenRef.current;
      if (linked && linked.ticker.toLowerCase() === tk.toLowerCase())
        return linked;
      return fixtures.dexTokens.find(
        (x) => x.ticker.toLowerCase() === tk.toLowerCase()
      );
    };
    switch (target.kind) {
      case "diamonds":
        setDiamondsView(true);
        break;
      case "thesis":
        setTab("thesis");
        break;
      case "presale":
        setTab("presales");
        break;
      case "pool":
        setTab("liquidity");
        break;
      case "token": {
        setTab("creator");
        const tok = findTok(target.ticker);
        // Every caller of this case — the bolt, the top bar's "Trade $TICKER"
        // chip, a pinned/overlay bubble — now lands on the SAME detail view:
        // one full-height chart, no Buy CTA (founder 2026-08-14). The old
        // `chartOnly: target.via === "bolt"` branch is gone with the CTA.
        if (tok)
          applyDetail({
            kind: "token",
            launch: tok,
            tone: "green",
          });
        break;
      }
      case "ticker": {
        setTab("dex");
        const tok =
          findTok(target.ticker) ??
          fixtures.presales.find(
            (x) => x.ticker.toLowerCase() === target.ticker.toLowerCase()
          );
        if (tok)
          applyDetail({
            kind: "token",
            launch: tok,
            tone: tok.phase === "presale" ? "blue" : "green",
          });
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  // The header search only renders on the tabs that actually FILTER by it (DEX /
  // Creator / Pre-Sales / Liquidity — the grid/row panels), never on Swap or
  // Predictions (which ignore `query`), and never while a sub-view is open
  // (detail / Link Token / Diamonds each have their own layout). It's the last,
  // right-aligned flex-1 element, so the left-packed icons never shift when it
  // hides — no header reflow, just no dead/inert search box where it does
  // nothing.
  /* The ⚡ store — subscribed, not passed, so this header pair and the header
     dropdown are ONE piece of state. Flipping either moves the bolt, and
     neither can display a mode the other does not have. */
  const quickBuy = useQuickBuy();

  /* ⚠️ THE SLOT IS NEVER BLANK (founder 2026-08-17: "the search bar should
     always be visible unless it's dynamically switched to another function —
     no blank real estate"). So the search shows on EVERY tab, and the tab
     allowlist that used to live here is gone — it existed to hide the field
     on Predictions, the one tab whose panel ignored the query, and the fix
     for a dead search box is to make the query WORK there (PredictionsPanel
     filters by market question now), not to leave the slot empty.

     The three exclusions that remain are each a SWITCH, not a hole:
       · detail       → the Buy/Sell pair takes the slot
       · diamondsView → the Vault button takes the slot
       · linkView     → the Link Token view carries its OWN search field
                        inside its own layout; a second one in the header
                        would be a duplicate, not coverage. */
  const showSearch = !linkView && !diamondsView && !detail;
  // The VAULT button fills the SAME slot the search field vacates, and only in the
  // diamonds view — the one place `showSearch` is false because of `diamondsView`.
  // NOTE what this deliberately does NOT depend on: hearting a cue card, opening a
  // card's ⋯ menu, a toast, or any other card action. Those live in `cardMenu` /
  // `toast` / the cards' own engagement state and touch neither `showSearch` nor
  // this flag, so the search field stays put through all of them.
  const showVaultButton = diamondsView && !detail && !linkView;
  /* ── BUY / SELL — THE BOLT'S DIRECTION, IN THE HEADER (founder 2026-08-16) ──
     "Put the Buy and Sell buttons in the top bar of the DEX drawer, to the
      right of the diamond icon, on the same row as the other icons (where the
      search bar disappears when a chart is open)."

     So the condition is the INVERSE of the search's, for the one case that
     vacates its slot for a chart: a card detail is open. `showSearch` also
     goes false in the link and diamond views, and those are NOT this — the
     Vault button already claims the slot in one of them.

     Deliberately keyed on `detail` rather than on `!showSearch`: two controls
     silently sharing one negation is how they end up rendering on top of each
     other the day a third view hides the search. */
  const showTradeMode =
    !!detail && detail.kind !== "market" && !linkView && !diamondsView;
  /* ── YES / NO — THE BOLT'S OUTCOME, IN THE HEADER (founder 2026-08-17):
     "the search bar area should be replaced with Yes and No buttons (same
      position and style as the Buy/Sell buttons)". Same slot, same geometry,
     the predictions' own blue/orange voice. */
  const showPredictMode = detail?.kind === "market" && !linkView && !diamondsView;
  // Short + clean so it never gets clipped in the dense header search field.
  const searchPlaceholder = "Search";

  // Single shared 3-dot menu, anchored in panel coordinates (never clipped).
  // `onAction` (when present) overrides what a tapped item does; without one
  // the render site below falls back to an HONEST "isn't available yet" toast —
  // no item is wired to a real post/DM/pin engine in the room yet, and a tap
  // must never claim success or silently do nothing.
  const panelRef = useRef<HTMLDivElement>(null);
  // The header tab row's single scale factor (see the row's comment). Measure
  // at zoom 1 — the in-flow extent from the first control to the last, with
  // the flex-1 slot at its min width — then zoom by available / natural.
  // `zoom` (not transform) so the row's box really shrinks and the + popup is
  // not trapped in a transformed ancestor. Wide drawers measure ≤ 1: no zoom.
  const tabRowRef = useRef<HTMLDivElement>(null);
  const [cardMenu, setCardMenu] = useState<{
    style: CSSProperties;
    onAction?: (action: string) => void;
  } | null>(null);
  const openCardMenuAt = (
    rect: DOMRect,
    onAction?: (action: string) => void
  ) => {
    const panel = panelRef.current;
    // Worst-case menu height: the host/co-host menu is 6 rows + a divider +
    // Overlay (~232px). Over-estimating just makes the menu flip up a touch
    // earlier, which is safe.
    const menuH = 236;
    // The bottom action bar sits ON TOP of the drawer (it's a later sibling at
    // the same z-layer), and the menu can't out-stack it from inside the
    // drawer's z-30 context. So we reserve its band: near the bottom the menu
    // opens UPWARD instead, keeping it fully in the content area and never
    // clipped behind the nav. The bar is 76px tall AND offset 16px up from the
    // panel bottom (bottom: env(safe-area-inset-bottom)+16px), so its TOP is at
    // ~p.bottom-92; reserve a bit more to cover the safe-area inset on mobile.
    const NAV_H = 104;
    let style: CSSProperties = { right: 8, top: 8 };
    if (panel) {
      const p = panel.getBoundingClientRect();
      // Effective render scale — the docked room is transform-scaled, so
      // gBCR deltas are in scaled px while this style applies in local px.
      const s = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
      const openUp = rect.bottom + (menuH + NAV_H) * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setCardMenu({ style, onAction });
  };

  // Transient confirmation toast (bottom of the drawer) — fires when a card
  // action runs so the host sees it took effect.
  /* ⚠️ THE TONE IS NOT DECORATION. This pill hardcoded a green border and a
     green ✓ because every caller was a confirmation. The callout card can now
     FAIL to open a token, and printing "Couldn't open that token" beside a
     green tick is precisely the dishonesty the note below was written against.
     "warn" swaps the icon and border; "ok" is unchanged, so every existing
     caller keeps the pill it already had. */
  type ToastTone = "ok" | "warn";
  const [toast, setToast] = useState<{ msg: string; tone: ToastTone } | null>(
    null
  );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (msg: string, tone: ToastTone = "ok") => {
    setToast({ msg, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1900);
  };
  // Clear a pending toast timer on unmount so it never fires after teardown.
  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  // ── Closed drawer = no work. ────────────────────────────────────────────
  // The sliding panel (and its transform) is ALWAYS mounted so the open/close
  // animation is untouched; everything INSIDE it is mounted only while the
  // drawer is open or still sliding shut. A closed drawer used to keep the
  // whole active deck — every cue card, its canvas art and its 7-seg tickers —
  // rendering behind the room.
  const contentMounted = useDrawerContentMounted(open);
  useLayoutEffect(() => {
    const row = tabRowRef.current;
    const box = row?.parentElement;
    if (!row || !box) return;
    const fit = () => {
      row.style.zoom = "";
      const first = row.firstElementChild as HTMLElement | null;
      const last = row.lastElementChild as HTMLElement | null;
      if (!first || !last) return;
      const natural = last.offsetLeft + last.offsetWidth - first.offsetLeft;
      const available = row.clientWidth;
      const f = natural > 0 && available > 0 ? Math.min(1, available / natural) : 1;
      row.style.zoom = f < 1 ? String(Math.floor(f * 1000) / 1000) : "";
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [contentMounted, showTradeMode, showPredictMode, showSearch, showVaultButton]);
  // The checkpoint the unmounted panels park their user state in. The shell
  // itself never unmounts (only `open` toggles), so a ref here outlives both the
  // close→open cycle AND the tab→tab cycle that swaps one panel for another.
  const bag = useStickyBag();

  // ── Deck scroll memory ──────────────────────────────────────────────────
  // The body unmounts on close, which would otherwise drop the reader back to
  // the top of the deck on every reopen. Scroll events do not bubble, so listen
  // in the CAPTURE phase on the always-mounted shell: one block here instead of
  // threading a ref through all four card panels. Keyed by tab — the sub-views
  // (detail / Link Token / Diamonds / Vault) are already reset on close, so the
  // tab is the whole key.
  //
  // ONLY THE READER'S OWN SCROLLING IS RECORDED. A scroll event says where a
  // scroller now is, never who moved it — and the browser moves these scrollers
  // by itself. Every deck scroller is `snap-y snap-mandatory` over rows that
  // measure themselves after mount, so an offset put back before the rows have
  // their real height is CLAMPED to the short scrollHeight, and then, when the
  // heights land, resolved FORWARD to a snap position. Recording that fed the
  // next restore its own output and the deck walked a row further down on every
  // reopen until it stuck at the bottom (measured 0 → 539 → 803 → 803). Two
  // gates keep the browser's own scrolling out of the record: the drawer must be
  // OPEN, and a real input gesture must have driven that scroller since it
  // mounted.
  const shellRef = useRef<HTMLDivElement>(null);
  const deckScroll = useRef<Record<string, number>>({});
  const scrollKeyRef = useRef<Tab>(tab);
  const readerScrolledRef = useRef(false);
  const openRef = useRef(open);
  useEffect(() => {
    scrollKeyRef.current = tab;
    // A tab change swaps in a fresh panel at the top. Nothing it settles before
    // the reader touches it is worth remembering.
    readerScrolledRef.current = false;
  }, [tab]);
  useEffect(() => {
    openRef.current = open;
    // The content outlives a close by one slide (320ms). Whatever the browser
    // settles while the panel slides away and comes apart is not a reader
    // scroll — and it used to overwrite the offset the reader actually left.
    if (!open) readerScrolledRef.current = false;
  }, [open]);
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    // The gestures that actually move a deck: wheel/trackpad, a touch drag, the
    // keyboard (arrows / PgDn / Tab onto an off-screen card), and a drag of the
    // scrollbar — which targets the scroller itself, never a card inside it.
    const arm = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.closest("[data-deck-scroll]")) {
        readerScrolledRef.current = true;
      }
    };
    const armScrollbar = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.dataset.deckScroll !== undefined) {
        readerScrolledRef.current = true;
      }
    };
    const onScroll = (e: Event) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.dataset.deckScroll === undefined) {
        return;
      }
      if (!openRef.current || !readerScrolledRef.current) return;
      deckScroll.current[scrollKeyRef.current] = t.scrollTop;
    };
    el.addEventListener("scroll", onScroll, true);
    el.addEventListener("wheel", arm, { capture: true, passive: true });
    el.addEventListener("touchstart", arm, { capture: true, passive: true });
    el.addEventListener("keydown", arm, true);
    el.addEventListener("pointerdown", armScrollbar, true);
    return () => {
      el.removeEventListener("scroll", onScroll, true);
      el.removeEventListener("wheel", arm, true);
      el.removeEventListener("touchstart", arm, true);
      el.removeEventListener("keydown", arm, true);
      el.removeEventListener("pointerdown", armScrollbar, true);
    };
  }, []);
  // Put the offset back on the remount that follows a REOPEN only (before
  // paint). Switching tabs while open still starts at the top, exactly as it
  // did before.
  //
  // One assignment cannot do it: at layout-effect time the rows are still
  // collapsed, so the offset is clamped to the little there is to scroll. Hold
  // it — re-assert as the rows measure, and stop the moment it lands, or the
  // moment the reader takes over. The reader always wins.
  const wasMounted = useRef(contentMounted);
  useLayoutEffect(() => {
    const justRemounted = contentMounted && !wasMounted.current;
    wasMounted.current = contentMounted;
    if (!justRemounted) return;
    // Fresh mount, fresh gate: the restore below must never record itself.
    readerScrolledRef.current = false;
    const el = shellRef.current?.querySelector<HTMLElement>("[data-deck-scroll]");
    const target = deckScroll.current[tab];
    // Nothing remembered, or the top — where an unmeasured deck already sits, so
    // there is nothing to hold.
    if (!el || typeof target !== "number" || target <= 0) return;
    let ro: ResizeObserver | null = null;
    let done = false;
    const stop = () => {
      done = true;
      ro?.disconnect();
      ro = null;
    };
    const apply = () => {
      if (done) return;
      if (readerScrolledRef.current) {
        stop();
        return;
      }
      el.scrollTop = target;
      // Read back: the browser clamps to whatever is scrollable right now.
      if (Math.abs(el.scrollTop - target) <= 1) stop();
    };
    apply();
    if (!done) {
      ro = new ResizeObserver(apply);
      ro.observe(el);
      const firstRow = el.firstElementChild;
      if (firstRow) ro.observe(firstRow);
    }
    return stop;
  }, [contentMounted, tab]);

  // The DEX list's "current" row. It lives HERE, not in DexPanel, because the
  // panel is unmounted the moment its DetailView takes over — panel-local state
  // would be gone by the time the reader comes back to the list.
  const [dexSelectedMint, setDexSelectedMint] = useState<string | null>(null);
  /* WHICH token the Callouts tab is about: the DEX tab's selected mint —
     the same one the chart and the ⚡ bolt are pointed at, so "recent callouts"
     always means the token on screen rather than a second, separate notion of
     "current". Null until something is selected, which the panel says out loud
     instead of guessing a token. */
  const calloutsToken = useMemo(
    () =>
      dexSelectedMint
        ? (_fair.find((l) => l.mint === dexSelectedMint) ?? null)
        : null,
    [dexSelectedMint]
  );

  const openDetail = (s: Subject) => {
    if (s.kind === "token") setDexSelectedMint(s.launch.mint);
    applyDetail(s);
  };

  /* ── A CALLOUT CARD WAS TAPPED (founder 2026-08-16) ───────────────────────
     "Clicking anywhere on a callout card … should link that token, open its
      chart in the DEX drawer, and close the callouts panel."

     Lives HERE, not in the panel, because the click's own success unmounts the
     panel — the body below renders `detail` ahead of the tab — so any resolve
     state kept there would evaporate mid-flight.

     ⚠️ RESOLUTION IS THE HARD PART, AND THE DECK'S OWN INVENTORY IS EMPTY IN
     PRODUCTION (useDeckFixtures is empty outside a demo room). Matching a
     callout against those alone would make every card dead outside demo. So
     the ladder ends at the real per-mint route, and NEVER at a same-ticker
     fixture: charting a different token than the one called — under a bolt
     armed to buy it — is worse than declining the tap. */
  const launchCache = useRef(new Map<string, FakeSigmaLaunch>());
  /** Mints whose fetch is already out. Mashing a card — or two cards on the
   *  same token — must not fire one DB round trip per tap. */
  const launchInflight = useRef(new Map<string, Promise<FakeSigmaLaunch | null>>());
  const resolveLaunch = useCallback(
    async (mint: string): Promise<FakeSigmaLaunch | null> => {
      const cached = launchCache.current.get(mint);
      if (cached) return cached;
      // 1. The room's linked token. The one REAL launch object this drawer
      //    holds in every mode — same precedence `findTok` already applies.
      const linked = linkedTokenRef.current;
      if (linked?.mint === mint) return linked;
      // 2. The demo cohort (WIF/BONK/… are fair launches).
      const local =
        fixtures.dexTokens.find((l) => l.mint === mint) ??
        fixtures.presales.find((l) => l.mint === mint);
      if (local) return local;
      // 3. The real row. `serializeForCard` is the shape every launch surface
      //    consumes, and the route answers fixture mints behind the demo seam
      //    too, so this one fetch covers both modes. 404 → an honest null.
      const inflight = launchInflight.current.get(mint);
      if (inflight) return inflight;
      const p = (async () => {
        try {
          const res = await fetch(
            `/api/launchpad/${encodeURIComponent(mint)}`,
            { cache: "no-store" }
          );
          if (!res.ok) return null;
          const body = (await res.json()) as { launch?: FakeSigmaLaunch };
          if (!body.launch) return null;
          launchCache.current.set(mint, body.launch);
          return body.launch;
        } catch {
          return null;
        } finally {
          launchInflight.current.delete(mint);
        }
      })();
      launchInflight.current.set(mint, p);
      return p;
    },
    [fixtures]
  );

  /* ⚠️ THE RESOLVE IS ASYNC, SO THE TAP THAT STARTED IT MAY NO LONGER BE THE
     ONE THAT MATTERS. Ladder steps 1–2 settle in a microtask; step 3 is a real
     network fetch — and in production steps 1–2 are usually empty, so nearly
     every first tap takes the slow path. Without a generation token the LAST
     RESPONSE wins rather than the last click: tap a card that must be fetched,
     tap a second that resolves instantly, and the first one lands afterwards
     and re-points both the chart and — for a host — the room's broadcast
     token at the card the reader already moved off. */
  const openSeq = useRef(0);
  /** Which mint is being resolved right now, so the card can say so instead of
   *  looking dead for the length of a fetch. */
  const [pendingMint, setPendingMint] = useState<string | null>(null);
  /* `openRef` (declared above, kept current by its own effect) is what makes
     the liveness check below possible: a resolve that lands after the drawer
     was shut must not reopen a chart behind it. */
  const openCalloutToken = useCallback(
    async (mint: string) => {
      const seq = ++openSeq.current;
      setPendingMint(mint);
      const launch = await resolveLaunch(mint);
      // Superseded by a later tap, or the drawer closed while we waited.
      // Both must abandon silently: the reader has already moved on, and the
      // close-reset has cleared `detail` behind us.
      if (seq !== openSeq.current) return;
      setPendingMint(null);
      if (!openRef.current) return;
      if (!launch) {
        // Never silently swallow the tap.
        showToast("Couldn't open that token", "warn");
        return;
      }
      /* (1) LINK IT TO THE ROOM — host only, and that is deliberate, not an
         oversight. `onLinkToken` is passed as `isHost ? … : undefined`
         (NewLiveRoomPreview.tsx:3163, "we default-deny here too"): retargeting
         the room's token is a broadcast control, and the audience must never
         hold one. The chart still opens for everyone. */
      onLinkToken?.(launch);
      /* (2) LEAVE THE CALLOUTS TAB. The panel unmounts either way once
         `detail` is set, but the drawer's close-reset clears `detail` and NOT
         `tab` — so without this, closing and reopening drops the reader back
         on Callouts with no chart. */
      setTab("dex");
      /* (3) CHART IT. `openDetail`, never a bare setDetail: it also records
         the DEX selection, and `applyDetail` aims the room's Fast-Buy bolt in
         the SAME commit — no window where the bolt is armed on one token while
         another's chart is on screen. `tone` decides whether the bolt treats
         it as buyable, so it is derived, never hardcoded. */
      openDetail({
        kind: "token",
        launch,
        tone: launch.phase === "presale" ? "blue" : "green",
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onLinkToken, resolveLaunch]
  );

  // A drawer that closes mid-resolve invalidates whatever is in flight, so a
  // reopen never inherits the old tap's chart.
  useEffect(() => {
    if (!open) {
      openSeq.current += 1;
      setPendingMint(null);
    }
  }, [open]);

  // The slide, authored ONCE and handed to both sliding layers (the seam
  // layer's scrim and the panel) in the same commit, so the two can never
  // drift a frame apart.
  const slideTransform = open ? "translateY(0)" : "translateY(100%)";
  const slideTransition = "transform 320ms cubic-bezier(0.4, 0, 0.2, 1)";

  return (
    <DeckHeartContext.Provider value={onHeart ?? null}>
      {/* SEAM LAYER — one solid sliver of the drawer's own bottom colour, in
          its own clipper whose bottom edge sits 4px BELOW the drawer's.
          (founder 2026-08-14: "a 1-2 pixel bleed below the metrics at the
          bottom of the DEX drawer chart".)

          THE MECHANISM. The room is a uniformly SCALED composition, so the
          drawer's bottom lands on a FRACTIONAL device pixel (e.g. 565.054 at
          scale 0.767, 677.158 at 0.945). Chrome PIXEL-SNAPS an overflow clip
          but ANTI-ALIASES ordinary paint, so at a fractional boundary the
          speaker grid's last partially-covered row falls just OUTSIDE the
          drawer's snapped clip: the room paints that row and the drawer does
          not. Tinting [data-speaker-scroller] magenta and sampling device
          pixels showed the boundary row carrying 42-59% room colour across the
          drawer's whole width (#970c99 at 0.767, #6c116e at 0.945) while every
          row above and below was clean. At scale 1.0, and at any whole-pixel
          boundary, the row is clean — the signature of a sub-pixel edge.

          THE FIX, at the edge and not with another layer: the paint OVERSHOOTS
          the boundary by 4px, so the fractional row falls INSIDE solid colour
          instead of on the drawer's edge. clip-path is used deliberately —
          `overflow: clip` + `overflow-clip-margin` snaps the same broken way and
          just moves the seam down 4px (measured), while clip-path is applied
          with anti-aliasing and leaves zero bleed at every scale tested
          (1.0 / 0.945 / 0.83 / 0.767 / 0.62).

          WHAT PAINTS HERE is a 24px sliver of flat rgb(24,24,27) hugging the
          bottom, NOT the drawer's scrim. Two reasons. (1) The scrim carries
          `backdrop-filter`, and clip-path makes this wrapper a BACKDROP ROOT —
          moving the scrim in here emptied its backdrop and silently switched
          the drawer's blur off (measured: the translucent header jumped by up
          to 48/255). The scrim therefore stays exactly where it was, inside the
          panel. (2) Nothing more is needed: the scrim's bottom band is already
          fully opaque rgb(24,24,27) for its last 24px, so this sliver is
          invisible under it — it spans boundary-20 → boundary+4, a 4px margin
          inside that opaque band at BOTH ends.

          WHY A SEPARATE LAYER rather than widening the drawer's own clip: the
          shell's `overflow-hidden` is what hides the closed panel and what
          bounds the PlusMenu's `fixed inset-0` outside-click backdrop, and
          widening it would also let 4px of real drawer CONTENT show below the
          boundary mid-slide. This clipper holds nothing but the sliver, so the
          only thing that can ever reach the extra 4px is opaque rgb(24,24,27) —
          the EXACT colour the frame already paints in the 96px band under the
          drawer. It is invisible there at any point in the slide, it is
          aria-hidden + pointer-events-none so nothing new is clickable, and it
          stops 4px down: the footer nav's box starts exactly there and its
          buttons are another 20px below, so the overshoot never reaches them.
          It slides on the SAME transform as the panel and is gated on the same
          `contentMounted` — a CLOSED drawer still paints nothing at all; the
          two wrappers carry no paint of their own. */}
      <div
        className="absolute inset-0 z-30 pointer-events-none"
        aria-hidden
        style={{ clipPath: "inset(0px 0px -4px 0px)" }}
      >
        <div
          className="absolute inset-0"
          style={{ transform: slideTransform, transition: slideTransition }}
        >
          {contentMounted && (
            // HEIGHT 64, not 24. At 24 CSS px the sliver is only ~14.9 DEVICE
            // px once the room is scaled to 0.62, and the scrim's
            // `backdrop-filter: blur(6px)` then samples PAST the sliver's top
            // edge into the still-visible speaker grid — that blurred grid
            // shows through the boundary row's anti-aliased fringe. Measured
            // A/B at 0.62: bottom:-12 (more overshoot) changed nothing, while
            // height:200 took the leak to zero — so it is the blur's sample
            // radius that needs covering, not the overshoot. 64 clears it at
            // every scale and stays invisible: it sits under the scrim's
            // already-opaque bottom band exactly as the 24 did.
            <div
              className="absolute inset-x-0"
              style={{ bottom: -4, height: 64, background: "rgb(24,24,27)" }}
            />
          )}
        </div>
      </div>
      <div
        ref={shellRef}
        className="absolute inset-0 z-30 overflow-hidden"
        aria-hidden={!open}
        // inert (React 19): when closed, the off-screen drawer is fully removed
        // from the tab order + hit-testing — not just aria-hidden — so its
        // controls can't be Tab-focused behind the room. Still needed during the
        // 320ms slide-out, while the content is on its way out but present.
        inert={!open}
        style={{ pointerEvents: open ? "auto" : "none" }}
      >
        <div
          className="absolute inset-0 flex flex-col"
          style={{
            transform: slideTransform,
            transition: slideTransition,
            // CONTAINER-LEVEL SEAL. The drawer's own box is opaque across its full
            // height in #18181B — the room-frame charcoal — so nothing behind it can
            // show through regardless of what its children do or do not paint.
            // The seal used to be EMERGENT (it depended on ChartSurface's root
            // happening to paint down to the edge), which is why a later refactor
            // looked like it broke the bleed fix and why I mis-diagnosed it.
            // The panel's transform makes it the stacking context, so this paints
            // FIRST — behind the scrim, the chart, the marker and the strip. The
            // metrics strip keeps NO background of its own; the seal is one level up.
            // Gated on `contentMounted` so a CLOSED drawer still paints nothing.
            // ⚠️ RESTORED: shipped as 3c63634, lost when main was reset underneath it.
            background: contentMounted ? "#18181B" : undefined,
          }}
        >
          {contentMounted && (
            <>
              {/* Charcoal blurred gradient scrim — matches ChatDrawer.
                  SOLID BOTTOM EDGE (founder 2026-08-14). The drawer's panels
                  paint no background of their own, so this scrim is the ONLY
                  thing between the reader and the speaker grid behind it. At
                  0.92 the old bottom stop still let 8% of the avatars through,
                  and the drawer's last ~17px — the strip below the final row,
                  sitting directly above the action bar — has no card art or
                  text over it, so that leak read as a see-through GAP between
                  the drawer and the footer nav.
                  The fix is colour only, no geometry: the bottom band is now
                  fully opaque #18181B — the EXACT frame background the room
                  paints in the 96px band under the drawer — so the drawer ends
                  on a solid edge that continues seamlessly into the bar's band.
                  It ramps back to the authored 0.92/0.58 blur by 48px, so the
                  rest of the drawer keeps its charcoal see-through look and
                  there is no visible seam. Still inside `contentMounted`, still
                  on the sliding panel: a CLOSED drawer paints nothing, and the
                  slide is untouched.
                  DO NOT move this out of the panel: `backdrop-filter` blurs the
                  BACKDROP ROOT it sits in, and the seam layer above is one
                  (clip-path creates a backdrop root), so relocating it there
                  empties the backdrop and switches the drawer's blur off. The
                  seam layer paints its own flat sliver instead — see above. */}
              <div
                className="absolute inset-0 pointer-events-none"
                aria-hidden
                style={{
                  zIndex: -1,
                  background:
                    "linear-gradient(0deg, rgb(24,24,27) 0px, rgb(24,24,27) 24px, rgba(24,24,27,0.92) 48px, rgba(24,24,27,0.58) 100%)",
                  backdropFilter: "blur(6px)",
                  WebkitBackdropFilter: "blur(6px)",
                }}
              />

              {/* Header — grab handle strip, then the single tab row spanning the
                width: + (Create / Link Token popup) · the six content tabs · ◆
                (Diamond Marketplace). The + is FIRST, the ◆ is LAST. */}
              <div className="relative shrink-0 px-2.5 pt-1.5 pb-1.5">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close decks"
                  className="mx-auto mb-1 block py-0.5 cursor-pointer"
                >
                  <span className="block h-1 w-10 rounded-full bg-white/35" />
                </button>
                {/* Icons stay LEFT-packed on every tab/view so hiding the search
                    field (on Swap / Predictions / sub-views) never slides them —
                    no header reflow when switching tabs. */}
                {/* One scale factor for the whole row (tabRowRef): when the
                    icons plus the BUY/SELL or YES/NO switch's 92px minimum
                    do not fit (a phone), the row is zoomed as one block, so
                    icons, glyphs, gaps and switch faces all shrink together
                    instead of any one control being crushed. */}
                <div ref={tabRowRef} className="flex items-center gap-1">
                  {/* + — FIRST. Opens the Create Token / Link Token popup. */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setPlusMenuOpen((v) => !v)}
                      aria-label="Create or link a token"
                      aria-expanded={plusMenuOpen}
                      aria-haspopup="menu"
                      title="Create or link a token"
                      className={cn(
                        "h-[38px] w-[38px] rounded-lg inline-flex items-center justify-center border transition",
                        plusMenuOpen
                          ? "bg-ink-700 text-green-200 border-green-400/50"
                          : "bg-ink-800 text-green-300 border-ink-700 hover:bg-ink-700"
                      )}
                    >
                      <Plus size={20} />
                    </button>
                    {plusMenuOpen && (
                      <PlusMenu
                        onClose={() => setPlusMenuOpen(false)}
                        onCreateToken={() => {
                          setPlusMenuOpen(false);
                          setCreateTokenOpen(true);
                        }}
                        onCreatePreSale={() => {
                          setPlusMenuOpen(false);
                          setCreatePresaleOpen(true);
                        }}
                        onCreatePrediction={() => {
                          setPlusMenuOpen(false);
                          setCreatePredictionOpen(true);
                        }}
                        onLinkToken={() => {
                          setPlusMenuOpen(false);
                          applyDetail(null);
                          setLinkView(true);
                        }}
                        canLinkToken={isHost}
                      />
                    )}
                  </div>
                  {/* The six content tabs. */}
                  {TABS.map((t) => {
                    const isActive = !linkView && !diamondsView && tab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          applyDetail(null);
                          setLinkView(false);
                          setDiamondsView(false);
                          setVaultView(false);
                          // No search reset: each tab owns its own query now, so
                          // the one we are leaving keeps what was typed in it and
                          // the one we land on shows its own (usually empty).
                          setTab(t.id);
                        }}
                        aria-label={t.label}
                        aria-pressed={isActive}
                        title={t.label}
                        className={cn(
                          "relative h-[38px] w-[38px] shrink-0 rounded-lg inline-flex items-center justify-center border transition",
                          isActive
                            ? "bg-green-500 text-black border-green-400"
                            : "bg-ink-800 text-ink-300 border-ink-700 hover:text-white"
                        )}
                      >
                        <t.icon size={19} />
                      </button>
                    );
                  })}
                  {/* ◆ — LAST. Opens the Diamond Marketplace IN the drawer (no nav). */}
                  <button
                    type="button"
                    onClick={() => {
                      if (vaultBusy) return; // scan in flight — see vaultBusy
                      applyDetail(null);
                      setLinkView(false);
                      setDiamondsView(true);
                      // ◆ always lands on the diamond LIST — it is also how you get
                      // back out of the Vault.
                      setVaultView(false);
                      // Same round-trip rule as the tab buttons: ◆ is a sub-view
                      // of the tab you were on (search is only HIDDEN while it is
                      // up), so stepping in and back out must not eat the query.
                    }}
                    disabled={vaultBusy}
                    aria-label="Diamond Marketplace"
                    aria-pressed={diamondsView}
                    title="Diamond Marketplace"
                    className={cn(
                      "h-[38px] w-[38px] shrink-0 rounded-lg inline-flex items-center justify-center border transition",
                      diamondsView
                        ? "bg-green-500 text-black border-green-400"
                        : "bg-ink-800 text-green-300 border-ink-700 hover:bg-ink-700 hover:text-white"
                    )}
                  >
                    <Gem size={18} />
                  </button>
                  {/* ── BUY / SELL ── Takes the search field's exact slot (the
                      flex-1 remainder to the RIGHT of the ◆), so the
                      left-packed icon row never shifts. 38px to match the icon
                      height, and NO border: the row's icons are bordered
                      because they are a set of six that must read as one
                      group; this is a two-state switch, and the founder asked
                      for "no heavy borders, just a subtle highlight on the
                      active one". The active tint is the SAME green/rose the
                      armed bolt uses, so the colour here predicts the colour
                      the bolt turns. */}
                  {showTradeMode && (
                    <div
                      className="flex min-w-[92px] flex-1 items-center gap-1.5 pl-0.5"
                      data-testid="deck-trade-mode"
                    >
                      {(["buy", "sell"] as const).map((m) => {
                        const active = quickBuy.mode === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              writeQuickBuy({ ...quickBuy, mode: m })
                            }
                            aria-pressed={active}
                            data-testid={`deck-trade-mode-${m}`}
                            title={
                              m === "buy"
                                ? "Lightning bolt buys"
                                : "Lightning bolt sells"
                            }
                            className={cn(
                              "h-[38px] min-w-0 flex-1 rounded-lg text-[12px] font-extrabold uppercase tracking-wide transition",
                              active
                                ? m === "buy"
                                  ? "bg-green-500/[0.16] text-green-300"
                                  : "bg-rose-500/[0.16] text-rose-300"
                                : "bg-ink-800/60 text-ink-400 hover:text-white"
                            )}
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {/* YES / NO — the Buy/Sell pair's slot and geometry, the
                      predictions' blue/orange voice. Tapping arms the ROOM's
                      bolt for that outcome; the active face reflects
                      `predictionArm` so this pair and the bolt can never
                      disagree about what the next tap stakes. */}
                  {showPredictMode && detail?.kind === "market" && (
                    <div
                      className="flex min-w-[92px] flex-1 items-center gap-1.5 pl-0.5"
                      data-testid="deck-predict-mode"
                    >
                      {(["yes", "no"] as const).map((side) => {
                        const active =
                          predictionArm?.marketId === detail.market.id &&
                          predictionArm?.side === side;
                        return (
                          <button
                            key={side}
                            type="button"
                            onClick={() =>
                              onArmPrediction?.(detail.market, side)
                            }
                            aria-pressed={active}
                            data-testid={`deck-predict-${side}`}
                            title={`Arm the lightning bolt to bet ${side.toUpperCase()}`}
                            className={cn(
                              "h-[38px] min-w-0 flex-1 rounded-lg text-[12px] font-extrabold uppercase tracking-wide transition",
                              active
                                ? side === "yes"
                                  ? "bg-sky-500/[0.16] text-sky-300"
                                  : "bg-orange-500/[0.16] text-orange-300"
                                : "bg-ink-800/60 text-ink-400 hover:text-white"
                            )}
                          >
                            {side}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {/* Shared search — SAME row as the icons, fills the remaining width.
                    Removing the per-panel search rows gives the cue cards more
                    vertical room. */}
                  {showSearch && (
                    <div className="flex-1 min-w-0 pl-0.5">
                      <SearchField
                        value={query}
                        onChange={setQuery}
                        placeholder={searchPlaceholder}
                        dense
                      />
                    </div>
                  )}
                  {/* VAULT — takes the search field's exact slot (the same flex-1
                      remainder to the RIGHT of the ◆ diamond icon), and ONLY in the
                      diamonds view, where the search field is hidden. Same 38px height,
                      so the left-packed icon row cannot shift either way. Toggles the
                      real in-drawer Vault; ◆ also takes you back to the list. */}
                  {showVaultButton && (
                    <div className="flex-1 min-w-0 pl-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (vaultBusy) return; // scan in flight — see vaultBusy
                          setVaultView((v) => !v);
                        }}
                        disabled={vaultBusy}
                        aria-pressed={vaultView}
                        title="The Vault — spend Green Diamonds to scan for a collectible"
                        className={cn(
                          "h-[38px] w-full rounded-lg inline-flex items-center justify-center gap-1.5 border text-[12px] font-extrabold uppercase tracking-[0.18em] transition",
                          vaultView
                            ? "bg-green-500 text-black border-green-400"
                            : "bg-ink-800 text-green-300 border-ink-700 hover:bg-ink-700 hover:text-white"
                        )}
                      >
                        <Gem size={15} className="shrink-0" />
                        Vault
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Body (positioned so the card menu can anchor to it). */}
              <div ref={panelRef} className="relative flex-1 min-h-0 flex flex-col">
                {detail ? (
                  detail.kind === "pool" ? (
                    <AddLiquidityView
                      pool={detail.pool}
                      onBack={() => applyDetail(null)}
                    />
                  ) : detail.kind === "market" ? (
                    /* Predictions get their own bet surface (founder
                       2026-08-17) — graphic, dual YES/NO lines, bet marks —
                       instead of the token-centric DetailView chart. */
                    <MarketBetView
                      market={detail.market}
                      marks={betMarkers?.[detail.market.id] ?? []}
                      onBack={() => applyDetail(null)}
                    />
                  ) : (
                    <DetailView
                      subject={detail}
                      // ⚠️ LOOKED UP BY THE MINT ON SCREEN, every render. This
                      // lookup IS the rule "a fill against one mint must never
                      // draw on another's chart" — not a check applied after
                      // the fact to a value that could already be stale. There
                      // is no commit in which the wrong marker exists.
                      buyMarker={
                        detail.kind === "token"
                          ? (buyMarkers?.[detail.launch.mint] ?? null)
                          : null
                      }
                    />
                  )
                ) : linkView ? (
                  <LinkTokenPanel
                    onBack={() => setLinkView(false)}
                    onSelect={(t) => {
                      setLinkView(false);
                      onLinkToken?.(t);
                    }}
                  />
                ) : diamondsView ? (
                  vaultView ? (
                    // The REAL Vault, compact — not a room-local copy. See DeckVaultPanel.
                    <DeckVaultPanel onBusyChange={setVaultBusy} />
                  ) : (
                    // Diamond cards used to wire the ⋮ items to a fake "Posted /
                    // Sent via DM / Pinned" success toast with no action behind it —
                    // now they share the honest not-available fallback below.
                    <DiamondsPanel
                      onMenu={(rect) => openCardMenuAt(rect)}
                      // The open diamond IS a bolt subject (founder
                      // 2026-08-17): report it so the room arms, and clear on
                      // back/unmount/purchase so a stale arm cannot fire.
                      onTarget={(b) =>
                        onOpenSubjectChangeRef.current?.(
                          b ? { kind: "diamond", bundle: b } : null
                        )
                      }
                      fireNonce={diamondFireNonce}
                    />
                  )
                ) : tab === "dex" ? (
                  <DexPanel
                    query={query}
                    onOpen={openDetail}
                    bag={bag}
                    selectedMint={dexSelectedMint}
                  />
                ) : tab === "callouts" ? (
                  /* ── CALLOUTS — the REAL panel, not a new one ──────────────
                     TokenCalloutsPanel is the live room's own callouts list
                     (ContentSlot.tsx), already shipped and already carrying
                     the square-rounded PFPs, green @handles and the ⋮ that
                     reports a rect upward. Mounted here rather than
                     reimplemented, per the project rule about reusing the live
                     component. It reads the DEX tab's selected token, so the
                     list is "recent callouts for the token you are looking
                     at"; with none selected it says so instead of guessing. */
                  /* ⚠️ NO "no token selected" BRANCH ANY MORE (founder
                     2026-08-16). The panel takes null as a MODE: with a chart
                     open it shows that token's callers, without one it shows
                     recent calls across every token — "contextual when you're
                     looking at a chart, but still useful when you're just
                     browsing". An empty tab was the worst of both. */
                  <TokenCalloutsPanel
                    token={calloutsToken}
                    onOpenMenu={(rect) => openCardMenuAt(rect)}
                    onOpenToken={openCalloutToken}
                    pendingMint={pendingMint}
                  />
                ) : tab === "liquidity" ? (
                  <LiquidityPanel
                    query={query}
                    onOpen={openDetail}
                    onMenu={openCardMenuAt}
                  />
                ) : tab === "creator" ? (
                  <CardGridPanel
                    launches={fixtures.dexTokens}
                    tone="green"
                    query={query}
                    onOpen={openDetail}
                    onMenu={openCardMenuAt}
                  />
                ) : tab === "presales" ? (
                  <CardGridPanel
                    launches={fixtures.presales}
                    tone="blue"
                    query={query}
                    onOpen={openDetail}
                    onMenu={openCardMenuAt}
                  />
                ) : (
                  <PredictionsPanel
                    query={query}
                    onOpen={openDetail}
                    onMenu={openCardMenuAt}
                  />
                )}

                {cardMenu && (
                  <CardActionMenu
                    style={cardMenu.style}
                    onClose={() => setCardMenu(null)}
                    // No card action is wired to a real engine yet — tell the user
                    // so instead of closing silently (or faking a confirmation).
                    onAction={
                      cardMenu.onAction ??
                      ((action) => showToast(`${action} isn't available in rooms yet`))
                    }
                    canModerate={isHost}
                  />
                )}
              </div>

              {/* Action confirmation toast — bottom-center, auto-dismisses. */}
              {toast && (
                <div
                  className="pointer-events-none absolute bottom-3 left-1/2 z-[70] -translate-x-1/2"
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border bg-ink-800/95 px-3.5 py-2 text-[12px] font-semibold text-white shadow-2xl backdrop-blur",
                      toast.tone === "warn"
                        ? "border-amber-400/40"
                        : "border-green-400/40"
                    )}
                  >
                    {toast.tone === "warn" ? (
                      <AlertTriangle size={14} className="text-amber-300" />
                    ) : (
                      <Check size={14} className="text-green-300" />
                    )}
                    {toast.msg}
                  </span>
                </div>
              )}

              {/* Creation sheets — opened by the + action icon; cover the drawer. */}
              {createTokenOpen && (
                <CreateTokenModal onClose={() => setCreateTokenOpen(false)} />
              )}
              {createPresaleOpen && (
                <CreatePreSaleModal onClose={() => setCreatePresaleOpen(false)} />
              )}
              {createPredictionOpen && (
                <CreatePredictionModal
                  onClose={() => setCreatePredictionOpen(false)}
                />
              )}
            </>
          )}
        </div>
      </div>
    </DeckHeartContext.Provider>
  );
}

/* ── Create Token modal (preview) — opened by the + action icon ───────── */

// Shared field styles for the in-drawer creation sheets.
const CREATE_INPUT_CLS =
  "w-full h-10 rounded-xl bg-ink-950 border border-ink-700 px-3 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/60 transition";
const CREATE_LABEL_CLS =
  "text-[11px] font-bold uppercase tracking-wide text-ink-500 mb-1 block";

type CreateAccent = "green" | "blue" | "orange";
const CREATE_ACCENT: Record<
  CreateAccent,
  { chip: string; btn: string; glow: string }
> = {
  green: {
    chip: "bg-green-500/15 text-green-300",
    btn: "bg-green-500 text-black hover:bg-green-400",
    glow: "0 0 16px rgba(74,222,128,0.4)",
  },
  blue: {
    chip: "bg-blue-500/15 text-blue-300",
    btn: "bg-blue-500 text-black hover:bg-blue-400",
    glow: "0 0 16px rgba(96,165,250,0.4)",
  },
  orange: {
    chip: "bg-orange-500/15 text-orange-300",
    btn: "bg-orange-500 text-black hover:bg-orange-400",
    glow: "0 0 16px rgba(251,146,60,0.4)",
  },
};

// A generic in-drawer creation bottom-sheet — the shared shell behind Create
// Token / Pre-Sale / Prediction. Covers the drawer (absolute inset-0 z-60) with
// a header (icon + title + subtitle + close), a scrollable field body, and a
// sticky accent CTA. The real creation flows aren't wired into the room yet, so
// the CTA shows an honest "isn't available yet" notice and KEEPS the sheet (and
// the user's input) open — it must never silently close and discard the form.
function CreateSheet({
  title,
  subtitle,
  icon,
  accent,
  ctaLabel,
  ctaIcon,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  accent: CreateAccent;
  ctaLabel: string;
  ctaIcon: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const a = CREATE_ACCENT[accent];
  // Set when the CTA is pressed — creation isn't wired up yet, and silently
  // closing (discarding the filled form) read as a broken core action.
  const [notLive, setNotLive] = useState(false);
  return (
    <div className="absolute inset-0 z-[60] overflow-hidden">
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="absolute inset-x-0 bottom-0 flex max-h-[94%] flex-col rounded-t-3xl border-t border-white/10 bg-ink-900"
      >
        <div className="shrink-0 px-4 pt-2 pb-3">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" />
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                "h-9 w-9 shrink-0 rounded-xl inline-flex items-center justify-center",
                a.chip
              )}
            >
              {icon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-extrabold text-white leading-tight">
                {title}
              </div>
              <div className="text-[11px] text-ink-400 leading-tight">
                {subtitle}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="h-8 w-8 shrink-0 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 space-y-3">
          {children}
        </div>
        <div className="shrink-0 px-4 pt-2 pb-3 border-t border-white/5">
          {/* Honest not-available notice — same error-line grammar as the
              DiamondBuyView purchase error below. */}
          {notLive && (
            <p
              role="status"
              className="mb-2 px-1 text-center text-[12px] font-semibold text-rose-400"
            >
              {ctaLabel} isn&apos;t available in rooms yet — nothing was
              created.
            </p>
          )}
          <button
            type="button"
            onClick={() => setNotLive(true)}
            className={cn(
              "w-full h-12 rounded-2xl font-extrabold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.99] transition",
              a.btn
            )}
            style={{ boxShadow: a.glow }}
          >
            {ctaIcon}
            {ctaLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateTokenModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [desc, setDesc] = useState("");
  return (
    <CreateSheet
      title="Create Token"
      subtitle="Launch a new token right from the room."
      icon={<Rocket size={18} />}
      accent="green"
      ctaLabel="Create Token"
      ctaIcon={<Rocket size={15} fill="currentColor" />}
      onClose={onClose}
    >
      <button
        type="button"
        className="w-full aspect-[3/1] rounded-2xl border border-dashed border-ink-600 bg-ink-950/50 flex flex-col items-center justify-center gap-1 text-ink-500 hover:border-green-400/60 hover:text-ink-300 transition"
      >
        <ImageIcon size={20} />
        <span className="text-[12px] font-semibold">Add token image</span>
      </button>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={CREATE_LABEL_CLS}>Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Sigma Coin"
            className={CREATE_INPUT_CLS}
          />
        </div>
        <div>
          <label className={CREATE_LABEL_CLS}>Ticker</label>
          <input
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="SIGMA"
            className={cn(CREATE_INPUT_CLS, "tabular-nums")}
          />
        </div>
      </div>
      <div>
        <label className={CREATE_LABEL_CLS}>Description</label>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="What is this token about?"
          rows={3}
          className="w-full rounded-xl bg-ink-950 border border-ink-700 px-3 py-2 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/60 transition resize-none"
        />
      </div>
    </CreateSheet>
  );
}

function CreatePreSaleModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [target, setTarget] = useState("");
  const [duration, setDuration] = useState("24h");
  return (
    <CreateSheet
      title="Create Pre-Sale"
      subtitle="Raise funds toward a launch target before you go live."
      icon={<Ticket size={18} />}
      accent="blue"
      ctaLabel="Create Pre-Sale"
      ctaIcon={<Ticket size={15} />}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={CREATE_LABEL_CLS}>Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Anchor Harbor"
            className={CREATE_INPUT_CLS}
          />
        </div>
        <div>
          <label className={CREATE_LABEL_CLS}>Ticker</label>
          <input
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="ANCR"
            className={cn(CREATE_INPUT_CLS, "tabular-nums")}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={CREATE_LABEL_CLS}>Target (USD)</label>
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="150000"
            inputMode="decimal"
            className={cn(CREATE_INPUT_CLS, "tabular-nums")}
          />
        </div>
        <div>
          <label className={CREATE_LABEL_CLS}>Duration</label>
          <select
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            className={cn(CREATE_INPUT_CLS, "appearance-none")}
          >
            <option value="12h">12 hours</option>
            <option value="24h">24 hours</option>
            <option value="3d">3 days</option>
            <option value="7d">7 days</option>
          </select>
        </div>
      </div>
    </CreateSheet>
  );
}

function CreatePredictionModal({ onClose }: { onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [category, setCategory] = useState("Crypto");
  const [closesIn, setClosesIn] = useState("24h");
  return (
    <CreateSheet
      title="Create Prediction"
      subtitle="Open a YES / NO market for the room to trade."
      icon={<TrendingUp size={18} />}
      accent="orange"
      ctaLabel="Create Prediction"
      ctaIcon={<TrendingUp size={15} />}
      onClose={onClose}
    >
      <div>
        <label className={CREATE_LABEL_CLS}>Question</label>
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Will $SIGMA cross $3M market cap today?"
          rows={2}
          className="w-full rounded-xl bg-ink-950 border border-ink-700 px-3 py-2 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-orange-400/60 transition resize-none"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={CREATE_LABEL_CLS}>Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={cn(CREATE_INPUT_CLS, "appearance-none")}
          >
            <option>Crypto</option>
            <option>Stream</option>
            <option>Launchpad</option>
            <option>Sports</option>
          </select>
        </div>
        <div>
          <label className={CREATE_LABEL_CLS}>Closes in</label>
          <select
            value={closesIn}
            onChange={(e) => setClosesIn(e.target.value)}
            className={cn(CREATE_INPUT_CLS, "appearance-none")}
          >
            <option value="1h">1 hour</option>
            <option value="24h">24 hours</option>
            <option value="3d">3 days</option>
            <option value="7d">7 days</option>
          </select>
        </div>
      </div>
      {/* Both sides open at even odds — the market moves as the room trades. */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-blue-400/35 bg-blue-500/[0.12] px-3 py-2 text-center">
          <div className="text-[10px] font-extrabold uppercase tracking-wide text-blue-300">
            Yes
          </div>
          <div className="text-[15px] font-extrabold tabular-nums text-blue-300">
            $0.50
          </div>
        </div>
        <div className="rounded-xl border border-orange-400/35 bg-orange-500/[0.12] px-3 py-2 text-center">
          <div className="text-[10px] font-extrabold uppercase tracking-wide text-orange-300">
            No
          </div>
          <div className="text-[15px] font-extrabold tabular-nums text-orange-300">
            $0.50
          </div>
        </div>
      </div>
    </CreateSheet>
  );
}

/* ── + popup — Create Token · Link Token ──────────────────────────────── */

function PlusMenu({
  onClose,
  onCreateToken,
  onCreatePreSale,
  onCreatePrediction,
  onLinkToken,
  canLinkToken,
}: {
  onClose: () => void;
  onCreateToken: () => void;
  onCreatePreSale: () => void;
  onCreatePrediction: () => void;
  onLinkToken: () => void;
  /** Host / co-host only. "Link Token" attaches a token to THIS room, so
   *  audience members don't get it (they can still create their own). */
  canLinkToken: boolean;
}) {
  const items: {
    label: string;
    icon: typeof Rocket;
    color: string;
    onClick: () => void;
  }[] = [
    {
      label: "Create Token",
      icon: Rocket,
      color: "text-green-300",
      onClick: onCreateToken,
    },
    ...(PRESALES_SURFACED
      ? [
          {
            label: "Create Pre-Sale",
            icon: Ticket,
            color: "text-blue-300",
            onClick: onCreatePreSale,
          },
        ]
      : []),
    {
      label: "Create Prediction",
      icon: TrendingUp,
      color: "text-orange-300",
      onClick: onCreatePrediction,
    },
    // Link Token = attach an existing token to the room → host / co-host only.
    ...(canLinkToken
      ? [
          {
            label: "Link Token",
            icon: Link2,
            color: "text-green-300",
            onClick: onLinkToken,
          },
        ]
      : []),
  ];
  return (
    <>
      {/* Outside-click backdrop. */}
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute top-full left-0 mt-1 z-50 min-w-[184px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ background: "#242429" }}
      >
        {items.map(({ label, icon: Icon, color, onClick }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            onClick={onClick}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
          >
            <Icon size={15} className={cn("shrink-0", color)} />
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

/* ── Link Token — in-drawer picker (DEX-tab style), opened from the + popup ─ */

function LinkTokenPanel({
  onBack,
  onSelect,
}: {
  onBack: () => void;
  /** Fires with the token the "Link" button was tapped on. */
  onSelect: (token: FakeSigmaLaunch) => void;
}) {
  const { dexTokens } = useDeckFixtures();
  const [q, setQ] = useState("");
  const shown = dexTokens.filter(
    (t) =>
      !q ||
      t.ticker.toLowerCase().includes(q.toLowerCase()) ||
      t.name.toLowerCase().includes(q.toLowerCase())
  );
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Back header. */}
      <div className="shrink-0 flex items-center gap-2 px-2 pt-1 pb-1">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-extrabold text-white truncate leading-tight">
            Link a token
          </div>
          <div className="text-[11px] text-ink-400 truncate leading-tight">
            Attach a token to the room.
          </div>
        </div>
      </div>
      <div className="shrink-0 px-3 pt-1 pb-2">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder="Search token or ticker…"
        />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-2">
        {shown.map((t) => (
          <button
            key={t.mint}
            type="button"
            onClick={() => onSelect(t)}
            className="w-full flex items-center gap-2.5 rounded-2xl border border-white/[0.07] bg-ink-800 p-2 cursor-pointer hover:border-white/20 transition text-left"
          >
            <TokenGraphic
              launch={t}
              className="shrink-0 w-[46px] h-[46px] rounded-xl ring-1 ring-inset ring-white/10"
              fontSize={22}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-extrabold text-white truncate">
                ${t.ticker}
              </div>
              <div className="text-[11px] text-ink-400 truncate">{t.name}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[13px] font-extrabold text-white tabular-nums leading-none">
                {fmtCompactUsd(t.marketCapUsd)}
              </div>
              <div className="text-[9px] text-ink-500 uppercase tracking-wide">
                MC
              </div>
            </div>
            <span className="shrink-0 inline-flex items-center rounded-lg bg-green-500/15 text-green-300 border border-green-400/40 text-[11px] font-extrabold px-2.5 h-8">
              Link
            </span>
          </button>
        ))}
        {shown.length === 0 &&
          (dexTokens.length === 0 ? (
            <DeckNoFeed />
          ) : (
            <div className="pt-8 text-center text-[12px] text-ink-500">
              No tokens found.
            </div>
          ))}
      </div>
    </div>
  );
}

/* ── Shared bits ──────────────────────────────────────────────────────── */

/** What every card tab renders when its universe is empty because there is no
 *  live feed behind it (see the DEMO SEAM note on the fixtures). Same grammar
 *  as the drawer's other honest fallbacks ("Swaps aren't available in rooms
 *  yet"), so a real room reads as unfinished rather than as a market. */
function DeckNoFeed() {
  return (
    <div className="pt-8 px-6 text-center text-[12px] text-ink-500">
      Live market data isn&apos;t available in rooms yet.
    </div>
  );
}

const TINTS = [
  { bg: "#22c55e22", fg: "#4ade80" },
  { bg: "#a855f722", fg: "#c084fc" },
  { bg: "#f59e0b22", fg: "#fbbf24" },
  { bg: "#06b6d422", fg: "#22d3ee" },
  { bg: "#ec489922", fg: "#f472b6" },
  { bg: "#3b82f622", fg: "#60a5fa" },
];

function TokenGraphic({
  launch,
  className,
  fontSize = 40,
}: {
  launch: FakeSigmaLaunch;
  className?: string;
  fontSize?: number;
}) {
  const tint = TINTS[launch.ticker.charCodeAt(0) % TINTS.length];
  return (
    <div
      className={cn(
        "overflow-hidden bg-ink-900 inline-flex items-center justify-center",
        className
      )}
    >
      {launch.imageUrl ? (
        <ArtImg src={launch.imageUrl} alt={launch.ticker} className="w-full h-full object-cover" />
      ) : (
        <span
          className="select-none leading-none"
          style={{ fontSize, background: tint.bg, color: tint.fg }}
        >
          {launch.emoji}
        </span>
      )}
    </div>
  );
}

function ChangePill({ change }: { change: number }) {
  const up = change >= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 font-bold tabular-nums",
        up ? "text-green-400" : "text-rose-400"
      )}
    >
      {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
      {up ? "+" : ""}
      {change.toFixed(1)}%
    </span>
  );
}

/* ── Dense cue-card grammar (ported from the locked Docking Station design) ──
   The app-wide "pump.fun-minimal" cue card: a borderless 5:3 art tile carrying a
   7-segment LCD + state pill (+ live sparkline), then a text stack — title · ⋮,
   $ticker, a hero metric, a 16px creator chip, and the ◆ / ♥ engagement row.
   The four DEX card types (Creator Tokens · Pre-Sales · Liquidity Pools ·
   Thesis Markets) all speak this grammar; only the accent + hero differ. The
   Diamond Marketplace cards are intentionally NOT part of this — they keep the
   video-tile design finalized separately. */

// 7-segment LCD renderer (skewed, ghosted). Digits + "%" + "," per the artifact.
const LCD_SEGS: Record<string, [number, number, number, number]> = {
  A: [10, 0, 36, 14],
  B: [42, 8, 14, 38],
  C: [42, 54, 14, 38],
  D: [10, 86, 36, 14],
  E: [0, 54, 14, 38],
  F: [0, 8, 14, 38],
  G: [10, 43, 36, 14],
};
const LCD_DIGITS: Record<string, string> = {
  "0": "ABCDEF",
  "1": "BC",
  "2": "ABGED",
  "3": "ABCDG",
  "4": "FGBC",
  "5": "AFGCD",
  "6": "AFGEDC",
  "7": "ABC",
  "8": "ABCDEFG",
  "9": "ABCFGD",
};
function SevenSeg({
  value,
  height,
  color,
  ghost = true,
}: {
  value: string;
  height: number;
  color: string;
  ghost?: boolean;
}) {
  const parts: ReactNode[] = [];
  let x = 0;
  let k = 0;
  const gap = 16;
  const seg = (xx: number, keys: string, alpha: number) => {
    for (const key of keys) {
      const s = LCD_SEGS[key];
      parts.push(
        <rect
          key={k++}
          x={xx + s[0]}
          y={s[1]}
          width={s[2]}
          height={s[3]}
          rx={7}
          opacity={alpha < 1 ? alpha : undefined}
        />
      );
    }
  };
  for (const ch of value) {
    if (LCD_DIGITS[ch]) {
      if (ghost) seg(x, "ABCDEFG", 0.09);
      seg(x, LCD_DIGITS[ch], 1);
      x += 56 + gap;
    } else if (ch === "%") {
      parts.push(
        <circle
          key={k++}
          cx={x + 12}
          cy={14}
          r={11}
          fill="none"
          stroke={color}
          strokeWidth={10}
        />,
        <circle
          key={k++}
          cx={x + 46}
          cy={86}
          r={11}
          fill="none"
          stroke={color}
          strokeWidth={10}
        />,
        <line
          key={k++}
          x1={x + 52}
          y1={2}
          x2={x + 6}
          y2={98}
          stroke={color}
          strokeWidth={10}
          strokeLinecap="round"
        />
      );
      x += 58 + gap;
    } else if (ch === ",") {
      parts.push(
        <rect key={k++} x={x} y={90} width={13} height={24} rx={6.5} />
      );
      x += 13 + gap;
    }
  }
  return (
    <svg
      viewBox={`-16 -6 ${x + 22} 126`}
      height={height}
      style={{ overflow: "visible", display: "block" }}
      aria-hidden
    >
      <g transform="skewX(-6)" fill={color}>
        {parts}
      </g>
    </svg>
  );
}

// Seeded RNG → deterministic art (SSR-safe: the canvas only paints client-side).
function seedFrom(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MOTIFS = ["sigma", "rings", "wave", "pixels", "grid"] as const;
export type Motif = (typeof MOTIFS)[number];
export function motifFor(seed: string): Motif {
  return MOTIFS[seedFrom(seed) % MOTIFS.length];
}
// Art hue is per-type (green / teal / sky / indigo) with a small per-item jitter
// so no two neighbours share the exact same wash. The LCD + pill accents are set
// separately (they don't follow the art hue).
export function hueFor(seed: string, base: number): number {
  return base + (seedFrom(seed + "h") % 22) - 11;
}

// The borderless motif art tile — a direct port of the artifact's `paintArt`.
function paintArt(
  canvas: HTMLCanvasElement,
  seed: string,
  hue: number,
  motif: Motif
) {
  const W = (canvas.width = 480);
  const H = (canvas.height = 288);
  const g = canvas.getContext("2d");
  if (!g) return;
  const rnd = mulberry32(seedFrom(seed + "-dock"));
  const col = (s: number, l: number, a: number) =>
    `hsla(${hue},${s}%,${l}%,${a})`;
  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, `hsl(${hue},12%,10%)`);
  base.addColorStop(1, `hsl(${hue},9%,6%)`);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(
    W * 0.5,
    H * 0.42,
    10,
    W * 0.5,
    H * 0.42,
    W * 0.55
  );
  glow.addColorStop(0, col(60, 45, 0.12));
  glow.addColorStop(1, "transparent");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  if (motif === "grid") {
    g.strokeStyle = col(70, 50, 0.42);
    g.lineWidth = 1.4;
    const hor = H * 0.46;
    for (let i = 0; i <= 14; i++) {
      const x = W * 0.5 + (i - 7) * (W / 7);
      g.beginPath();
      g.moveTo(W * 0.5 + (i - 7) * 16, hor);
      g.lineTo(x, H);
      g.stroke();
    }
    for (let j = 0; j < 9; j++) {
      const y = hor + Math.pow(j / 8, 1.8) * (H - hor);
      g.globalAlpha = 0.22 + j * 0.07;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }
    g.globalAlpha = 1;
    const sun = g.createLinearGradient(0, hor - 90, 0, hor);
    sun.addColorStop(0, col(75, 58, 0.8));
    sun.addColorStop(1, col(75, 40, 0.12));
    g.fillStyle = sun;
    g.beginPath();
    g.arc(W * 0.5, hor, H * 0.28, Math.PI, 0);
    g.fill();
    g.fillStyle = `hsl(${hue},12%,8%)`;
    for (let s = 0; s < 4; s++)
      g.fillRect(W * 0.5 - H * 0.3, hor - 14 - s * 18, H * 0.6, 6 + s);
  } else if (motif === "rings") {
    g.strokeStyle = col(65, 50, 0.42);
    for (let r = H * 0.1; r < W * 0.62; r += H * 0.15) {
      g.lineWidth = 1.4;
      g.globalAlpha = 0.14 + 0.42 * (1 - r / (W * 0.62));
      g.beginPath();
      g.arc(W * 0.5, H * 0.5, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    for (let b = 0; b < 6; b++) {
      const a = rnd() * Math.PI * 2;
      const d = H * 0.15 + rnd() * H * 0.45;
      g.fillStyle = col(75, 60, 0.8);
      g.shadowColor = col(75, 58, 0.7);
      g.shadowBlur = 7;
      g.beginPath();
      g.arc(
        W * 0.5 + Math.cos(a) * d,
        H * 0.5 + Math.sin(a) * d,
        3,
        0,
        Math.PI * 2
      );
      g.fill();
      g.shadowBlur = 0;
    }
  } else if (motif === "wave") {
    for (let w = 0; w < 4; w++) {
      g.strokeStyle = col(68, 52, 0.18 + w * 0.15);
      g.lineWidth = 1.6 + w * 0.6;
      g.shadowColor = col(75, 52, 0.4);
      g.shadowBlur = w === 3 ? 7 : 0;
      g.beginPath();
      const amp = H * 0.07 + w * H * 0.05;
      const ph = rnd() * 6;
      const yb = H * (0.28 + w * 0.15);
      for (let x = 0; x <= W; x += 6) {
        const y =
          yb +
          Math.sin(x / 62 + ph) * amp +
          Math.sin(x / 24 + ph * 2) * amp * 0.3;
        x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
      g.shadowBlur = 0;
    }
  } else if (motif === "pixels") {
    const cell = Math.round(H / 14);
    for (let y = 0; y < H; y += cell)
      for (let x = 0; x < W; x += cell) {
        const r = rnd();
        if (r > 0.82) {
          g.fillStyle = col(60, 16 + rnd() * 18, 0.7);
          g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        }
        if (r > 0.968) {
          g.fillStyle = col(75, 52, 0.85);
          g.shadowColor = col(75, 52, 0.7);
          g.shadowBlur = 9;
          g.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          g.shadowBlur = 0;
        }
      }
  } else {
    // sigma
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.strokeStyle = col(65, 48, 0.15);
    g.lineWidth = 3;
    g.font = `900 ${H * 1.05}px Inter,system-ui,sans-serif`;
    g.strokeText("Σ", W * 0.76, H * 0.56);
    g.fillStyle = col(70, 50, 0.8);
    g.shadowColor = col(75, 52, 0.6);
    g.shadowBlur = 24;
    g.font = `900 ${H * 0.62}px Inter,system-ui,sans-serif`;
    g.fillText("Σ", W * 0.38, H * 0.54);
    g.shadowBlur = 0;
  }
  for (let i = 0; i < 120; i++) {
    g.fillStyle = `rgba(255,255,255,${rnd() * 0.05})`;
    g.fillRect(rnd() * W, rnd() * H, 1.6, 1.6);
  }
  const vg = g.createRadialGradient(
    W * 0.5,
    H * 0.5,
    H * 0.34,
    W * 0.5,
    H * 0.5,
    W * 0.62
  );
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(0,0,0,.42)");
  g.fillStyle = vg;
  g.fillRect(0, 0, W, H);
}

/** Exported (dock semi Predictions variant): the market's own graphic —
 *  the semi-expanded market modal's big avatar is this art when the market
 *  has no image, the same tile the bubbles and the bet surface draw. */
export function MotifArt({
  seed,
  hue,
  motif,
  className,
}: {
  seed: string;
  hue: number;
  motif: Motif;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) paintArt(ref.current, seed, hue, motif);
  }, [seed, hue, motif]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      className={cn("absolute inset-0 h-full w-full", className)}
    />
  );
}

// The state / identity pill (top-right of the art) — LIVE · PRESALE · POOL.
function CuePill({
  tone,
  label,
  live,
}: {
  tone: "green" | "blue" | "sky";
  label: string;
  live?: boolean;
}) {
  const color =
    tone === "blue"
      ? "text-blue-300"
      : tone === "sky"
        ? "text-sky-300"
        : "text-green-300";
  const dot = tone === "blue" ? "bg-blue-400" : "bg-green-400";
  return (
    <span
      className={cn(
        "absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.08em] backdrop-blur-md",
        color
      )}
    >
      {tone === "sky" ? (
        <Droplet size={9} />
      ) : (
        <span
          className={cn(
            "h-[5px] w-[5px] rounded-full",
            dot,
            live && "animate-pulse"
          )}
        />
      )}
      {label}
    </span>
  );
}

// The bond-% / odds LCD, glow-matched to its accent, pinned bottom-right of art.
function CueLcd({
  value,
  accent,
  inline = false,
}: {
  value: string;
  accent: "green" | "blue" | "red" | "orange";
  inline?: boolean;
}) {
  const color =
    accent === "blue"
      ? "rgba(96,165,250,.62)"
      : accent === "orange"
        ? "rgba(251,146,60,.62)"
        : accent === "red"
          ? "rgba(248,113,113,.62)"
          : "rgba(74,222,128,.62)";
  const glow =
    accent === "blue"
      ? "rgba(96,165,250,.3)"
      : accent === "orange"
        ? "rgba(251,146,60,.3)"
        : accent === "red"
          ? "rgba(248,113,113,.3)"
          : "rgba(74,222,128,.3)";
  return (
    <div
      className={
        inline
          ? "pointer-events-none flex shrink-0 items-end"
          : "pointer-events-none absolute bottom-[5px] right-1.5 flex items-end"
      }
      style={{
        filter: `drop-shadow(0 0 6px ${glow}) drop-shadow(0 1px 3px rgba(0,0,0,.8))`,
      }}
    >
      <SevenSeg value={value} height={inline ? 15 : 20} color={color} />
    </div>
  );
}

// 16px square-rounded creator chip — painted letter avatar, matching the artifact.
function CueAvatar({
  name,
  hue,
  sizePx = 16,
}: {
  name: string;
  hue: number;
  /** 16 everywhere it always was; the creator-token bubble passes 18
   *  (founder 2026-08-17: "+10–15%"). */
  sizePx?: number;
}) {
  return (
    <span
      style={{ width: sizePx, height: sizePx }}
      className="relative block shrink-0 overflow-hidden rounded-[3px]"
    >
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          background: `linear-gradient(135deg, hsl(${hue},22%,18%), hsl(${hue},18%,9%))`,
        }}
      />
      <span
        className="absolute inset-0 grid place-items-center text-[9px] font-black leading-none"
        style={{ color: `hsla(${hue},65%,62%,.95)` }}
      >
        {(name[0] ?? "?").toUpperCase()}
      </span>
    </span>
  );
}

// Fires the room's floating-heart animation (+ gives the creator a diamond)
// when a card's ♥ is tapped. Provided by DecksDrawer so every cue card's heart
// can reach the preview's reward bus without prop-drilling. null → hearts are
// display-only (no handler wired).
// Round 30 (dock item 2): exported so the Docking Station's Live Tokens
// module can provide the room-outside equivalent (the app-wide
// DiamondRewards bus) to the drawer bubbles it reuses.
export const DeckHeartContext = createContext<(() => void) | null>(null);

/* ── Card-tab engagement scope ────────────────────────────────────────────
 *
 * The four CARD tabs (Liquidity Pools · Creator Tokens · Pre-Sales ·
 * Predictions) used to run their ♥ off a LOCAL `bump` counter plus a bare
 * `DeckHeartContext` call: the number moved and the room floated an emoji,
 * but nothing ever reached the app-wide DiamondRewards bus — no burst, no
 * flying diamonds, no PTS credit. This context carries the REAL
 * `useCardEngagement` store (the same one the DEX rows list and every
 * sibling cue-card grid ride) down to `CueStats`, so a tap in the drawer
 * behaves EXACTLY like a tap on a cue card anywhere else in the app:
 *
 *   • the app-standard 1h `sigma:heart:<id>` cooldown + its toast,
 *   • the CueHeart ledger (POST /api/cue-hearts, 401 → local-optimistic),
 *   • `rewards.rewardFromHeart` → heart flutters up from the tapped ♥, the
 *     burst erupts there, one diamond flies to THAT card's own ◆ counter and
 *     one to the footer PTS counter (which increments).
 *
 * `null` (no scope) keeps the old local-bump behaviour, so the exported
 * TokenCard / PredictionCard / PoolCard still work when mounted standalone
 * (the cue-card review catalog, the dock's Live Tokens module).
 */
type DeckCardEngagement = ReturnType<typeof useCardEngagement>;
const DeckCardEngagementContext = createContext<DeckCardEngagement | null>(
  null
);

/** Mounts one engagement store for a card tab and provides it to every
 *  CueStats below. Rendered INSIDE each panel so it re-mounts on tab change
 *  and re-hydrates the localStorage cooldown + the ledger totals — a heart
 *  sent on the DEX rows tab is therefore already "spent" when you come back
 *  to Creator Tokens. Renders no DOM of its own (the toast is a portal), so
 *  panel layout is untouched. */
function CardEngagementScope({
  items,
  children,
}: {
  items: EngagementBaseline[];
  children: ReactNode;
}) {
  const eng = useCardEngagement(items);
  return (
    <DeckCardEngagementContext.Provider value={eng}>
      {children}
      {eng.toastPortal}
    </DeckCardEngagementContext.Provider>
  );
}

// The ◆ (diamonds) / ♥ (hearts) engagement row that closes every cue card. The
// ♥ is INTERACTIVE: tapping it runs the app-standard heart reward — the heart
// flutters up from the ♥ itself, the diamond burst erupts there, one diamond
// flies to THIS card's ◆ counter (bumping it) and one to the user's PTS
// counter — plus the room's floating ❤️ over the video via DeckHeartContext.
//
// Rect scoping: the ◆ we hand the bus is found by climbing to THIS row's own
// `[data-cue-stats]` wrapper and querying inside it. The ♥ and the ◆ are
// siblings under that wrapper, so card A's heart can never resolve card B's
// ◆ — no ancestor walk, no "more than one match" ambiguity to guard against.
function CueStats({
  id,
  hearts,
  diamonds,
}: {
  /** Engagement subject key — token MINT, market id, or pool id. Drives the
   *  shared store, the 1h cooldown stamp and the CueHeart ledger row. */
  id: string;
  hearts: number;
  diamonds: number;
}) {
  const onRoomHeart = useContext(DeckHeartContext);
  const eng = useContext(DeckCardEngagementContext);
  const [bump, setBump] = useState(0);
  const [pop, setPop] = useState(false);
  // With a scope the counts come from the shared store (baseline + ledger +
  // this session's taps); without one we fall back to the old local bump.
  const heartCount = eng ? eng.heartsOf(id, hearts) : hearts + bump;
  const diamondCount = eng ? eng.diamondsOf(id, diamonds) : diamonds + bump;
  const tap = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation(); // don't open the card's detail view
    if (eng) {
      // On cooldown the store only toasts — don't pop the ♥ or float a room
      // heart, which would imply a heart that was never sent.
      if (eng.isHearted(id)) {
        eng.onHeart(id, { heartRect: null, diamondRect: null });
        return;
      }
      const row = e.currentTarget.closest("[data-cue-stats]");
      const dEl = row?.querySelector("[data-cue-diamond]") ?? null;
      eng.onHeart(id, {
        heartRect: e.currentTarget.getBoundingClientRect(),
        diamondRect: dEl?.getBoundingClientRect() ?? null,
      });
    } else {
      setBump((b) => b + 1);
    }
    setPop(true);
    onRoomHeart?.(); // ❤️ floats up over the room's video
    window.setTimeout(() => setPop(false), 260);
  };
  return (
    <div
      data-cue-stats
      className="mt-1 flex items-center justify-between gap-1.5 leading-none"
    >
      {/* ♥ LEFT, ◆ RIGHT (founder 2026-08-11). This is the reverse of the
          app-wide cue-card convention (◆ left, ♥ right) and is deliberately
          scoped to the deck drawers — `justify-between` pins each to its
          corner, so the ORDER of these two children is the whole swap. */}
      <button
        type="button"
        onClick={tap}
        aria-label="Send a heart"
        title={`${fmtCount(heartCount)} hearts — tap to send one`}
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-bold text-rose-300 transition active:scale-90 hover:text-rose-200",
          pop && "scale-110"
        )}
      >
        <Heart
          size={11}
          fill="currentColor"
          className={cn(
            "transition-transform duration-200",
            pop && "scale-125"
          )}
        />
        <span key={heartCount} className="sigma-count-pop tabular-nums">
          {fmtCount(heartCount)}
        </span>
      </button>
      <span
        data-cue-diamond
        className="inline-flex items-center gap-1 text-[11px] font-bold text-green-300"
        title={`${fmtCount(diamondCount)} diamonds`}
      >
        <Gem size={11} />
        <span key={diamondCount} className="sigma-count-pop tabular-nums">
          {fmtCount(diamondCount)}
        </span>
      </span>
    </div>
  );
}

// The inline ⋮ menu button that sits in the card's title row (reports its rect so
// the shared panel-anchored menu opens beside it, never clipped by the scroller).
function InlineMenuButton({
  onMenu,
  frameless = false,
}: {
  onMenu: (rect: DOMRect) => void;
  /** Drop the 1px inset ring (founder 2026-08-17, Liquidity Pools: "remove
   *  the border around the three-dot menu"). Opt-in per call site so every
   *  other card keeps the frame it shipped with. */
  frameless?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label="Card options"
      onClick={(e) => {
        e.stopPropagation();
        onMenu(e.currentTarget.getBoundingClientRect());
      }}
      className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md bg-white/[0.03] text-ink-400 transition hover:bg-white/10 hover:text-white active:scale-95"
      style={frameless ? undefined : { boxShadow: "inset 0 0 0 1px rgba(255,255,255,.1)" }}
    >
      <MoreVertical size={13} />
    </button>
  );
}

// Compact count formatter (4600 → 4.6K) for the ◆ / ♥ stats.
function fmtCount(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  if (k >= 9.95) return `${Math.round(k)}K`;
  return `${k.toFixed(1).replace(/\.0$/, "")}K`;
}
// Deterministic engagement counts from the token's own numbers (SSR-stable).
const heartsFor = (l: FakeSigmaLaunch) =>
  Math.max(24, Math.round(l.marketCapUsd / 2600));
const diamondsFor = (l: FakeSigmaLaunch) =>
  Math.max(8, Math.round(l.volumeUsd24h / 1400));
// Same idea for markets + pools, hoisted out of the cards so each panel can
// build the ENGAGEMENT BASELINE (id + hearts + diamonds) it hands the shared
// store from exactly the numbers its cards render.
const marketHeartsFor = (m: DeckMarket) =>
  Math.max(24, Math.round(m.volumeUsd / 90));
const marketDiamondsFor = (m: DeckMarket) =>
  Math.max(8, Math.round(m.volumeUsd / 420));
const poolDiamondsFor = (p: DeckPool) =>
  Math.max(6, Math.round(p.volume24hUsd / 2200));

// The ⋯ trigger, rendered on every card. Reports its rect so the shared menu
// anchors next to it.
function CardMenuButton({ onMenu }: { onMenu: (rect: DOMRect) => void }) {
  return (
    <button
      type="button"
      aria-label="Card options"
      onClick={(e) => {
        e.stopPropagation();
        onMenu(e.currentTarget.getBoundingClientRect());
      }}
      className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/55 backdrop-blur-sm text-white/85 hover:text-white hover:bg-black/75 transition"
    >
      <MoreVertical size={15} />
    </button>
  );
}

// The single shared card menu. Post / Quote Post / React / Send via DM are
// personal actions everyone gets; Pin ("Pinned to room") and Overlay (onto the
// video) are broadcast / room-state controls, so they're HOST / CO-HOST ONLY
// (canModerate) — audience members never see them, mirroring the Live Chat
// message menu. None is wired to a real engine yet — the drawer passes an
// honest "isn't available yet" toast as the onAction fallback.
function CardActionMenu({
  style,
  onClose,
  onAction,
  canModerate,
}: {
  style: CSSProperties;
  onClose: () => void;
  /** Fires the tapped action's label (Post / Quote Post / …). When absent the
   *  item just closes (preview cards without a wired action). */
  onAction?: (action: string) => void;
  /** Host / co-host — may Pin + Overlay a card. Audience can't. */
  canModerate: boolean;
}) {
  const items: { icon: typeof Repeat2; label: string }[] = [
    { icon: Repeat2, label: "Post" },
    { icon: Quote, label: "Quote Post" },
    // Camera reaction over the card (Clip Studio green-screen/PiP). The
    // drawer's actions are preview stubs; real launcher wiring arrives
    // with the main-branch merge (ReactStudioLauncher lands there).
    { icon: PictureInPicture2, label: "React" },
    { icon: Send, label: "Send via DM" },
    // Pin = "Pinned to room" (broadcast) → host / co-host only.
    ...(canModerate ? [{ icon: Pin, label: "Pin" }] : []),
  ];
  const run = (label: string) => {
    onAction?.(label);
    onClose();
  };
  return (
    <>
      <div className="absolute inset-0 z-[75]" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute z-[80] min-w-[188px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ ...style, background: "#242429" }}
      >
        {items.map(({ icon: Icon, label }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            onClick={() => run(label)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
          >
            <Icon size={15} className="text-ink-300 shrink-0" />
            {label}
          </button>
        ))}
        {canModerate && (
          <>
            <div className="my-1 mx-2 h-px bg-white/10" aria-hidden />
            <button
              type="button"
              role="menuitem"
              onClick={() => run("Overlay")}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-green-300 hover:bg-green-500/10 transition text-left"
            >
              <PictureInPicture2
                size={15}
                className="text-green-300 shrink-0"
              />
              Overlay
            </button>
          </>
        )}
      </div>
    </>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
  dense,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  /** Header variant: 38px tall to line up with the tab icons. */
  dense?: boolean;
}) {
  return (
    <div className="relative">
      <Search
        size={15}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
      />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        /* rounded-lg, not rounded-full (founder 2026-08-17: "the search bar
           should be rectangle rounded corners") — a rectangle with soft
           corners instead of the pill. One component, so the header slot and
           the Link Token view change together. */
        className={cn(
          "w-full rounded-lg bg-ink-950 border border-ink-700 pl-9 pr-3 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/60 transition",
          dense ? "h-[38px]" : "h-10"
        )}
      />
    </div>
  );
}

/* ── DEX — search + rows (Market Cap most prominent) ──────────────────── */

/** How long the deck has to go without a row resizing before the restore below
 *  calls it done. Two idle frames' worth — long enough to ride out the panel's
 *  own measure pass, short enough that the reader is never held. */
const DECK_RESTORE_IDLE_MS = 120;

/**
 * Remember a deck scroller's offset across the unmount that a tab change (or a
 * drawer close) puts it through, parking the value in the shell's sticky bag.
 *
 * Why not `useStickyScrollTop`, which does exactly this for the chat logs: its
 * one-shot layout-effect restore cannot survive a DEX deck's mount. Two things
 * are in the way, and both need the restore to be held open rather than fired
 * once:
 *
 *   • The rows may have no height yet. Until every row has measured, the deck is
 *     a fraction of its real height and the browser clamps the offset to the
 *     little there is to scroll — for a fresh mount, usually zero. So watch the
 *     first row and re-assert every time the deck grows.
 *   • A deck may snap MANDATORILY. Every one of those resizes makes the browser
 *     re-snap, and mid-measure the offset we are restoring is nearest a
 *     DIFFERENT card than it will be once the rows are full height — which
 *     landed the reader a whole card past where they left off. So snapping is
 *     switched off for the length of the restore and put back at the end, over
 *     an offset that is already a snap position. (The DEX list itself no longer
 *     snaps — it is a plain row list now — but the park/restore is kept so this
 *     hook stays correct for any snapping deck that adopts it.)
 *
 * The reader always wins: a real scroll gesture ends the restore on the spot.
 *
 * And ONLY the reader's own scrolling is ever recorded — the same gate the shell
 * puts on its per-tab record above, for the same reason. A scroll event says
 * where a scroller now is, never who moved it, and between the restore and the
 * mandatory re-snap the browser moves this one plenty. Recording that would feed
 * the next restore its own output and walk the deck down a row at a time.
 */
function useDeckScrollMemory(
  bag: StickyBag | null | undefined,
  key: string,
  ref: RefObject<HTMLElement | null>
): () => void {
  const settled = useRef(false);
  const readerScrolled = useRef(false);
  // Wheel / trackpad, a touch drag, the keyboard (arrows, PgDn, Tab onto an
  // off-screen card) and a drag of the scrollbar — which targets the scroller
  // itself, never a card inside it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const arm = () => {
      readerScrolled.current = true;
    };
    const armScrollbar = (e: Event) => {
      if (e.target === el) readerScrolled.current = true;
    };
    el.addEventListener("wheel", arm, { passive: true });
    el.addEventListener("touchstart", arm, { passive: true });
    el.addEventListener("keydown", arm);
    el.addEventListener("pointerdown", armScrollbar);
    return () => {
      el.removeEventListener("wheel", arm);
      el.removeEventListener("touchstart", arm);
      el.removeEventListener("keydown", arm);
      el.removeEventListener("pointerdown", armScrollbar);
    };
  }, [ref]);
  useLayoutEffect(() => {
    // Every run of this effect starts a fresh restore. `settled` has to be a ref
    // (the recorder below reads it), which means it SURVIVES the mount → cleanup
    // → mount that StrictMode does in dev — and without this line the cleanup's
    // `done()` left the second, real pass inert, parking the deck on whatever
    // half-measured offset the first pass managed.
    settled.current = false;
    const el = ref.current;
    const saved = bag?.current[key];
    const target = typeof saved === "number" ? saved : 0;
    // Nothing remembered (or nowhere to put it back) — the top is where an
    // unmeasured deck already sits, so there is nothing to hold.
    if (!el || target <= 0) {
      settled.current = true;
      return;
    }
    const snapType = el.style.scrollSnapType;
    el.style.scrollSnapType = "none";
    let ro: ResizeObserver | null = null;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled.current) return;
      settled.current = true;
      if (idle) clearTimeout(idle);
      idle = null;
      ro?.disconnect();
      ro = null;
      // Back to the class's `snap-y snap-mandatory`.
      el.style.scrollSnapType = snapType;
      el.removeEventListener("wheel", readerTookOver);
      el.removeEventListener("touchstart", readerTookOver);
      // Handing snapping back can resolve the offset forward on its own if the
      // deck is still settling — which is exactly what a reopen onto a longer
      // row set (the close reset clears the search) does. One last assert with
      // snapping already back on makes the landing deterministic; on a deck that
      // has genuinely finished it is a no-op, because the offset is a snap
      // position. Not when the READER ended the restore — they keep what they
      // scrolled to.
      if (!readerScrolled.current && el.isConnected) el.scrollTop = target;
    };
    // Flag FIRST, then end the restore. The arming listener above is a passive
    // effect, so it is registered after this one — leaving `done` to run on the
    // reader's own wheel while the flag was still false, and snap them straight
    // back to the offset they were scrolling away from.
    const readerTookOver = () => {
      readerScrolled.current = true;
      done();
    };
    const apply = () => {
      if (settled.current) return;
      if (readerScrolled.current) {
        done();
        return;
      }
      el.scrollTop = target;
      // Done once the rows have gone quiet — not on the first frame the offset
      // happens to stick, which is still mid-measure.
      if (idle) clearTimeout(idle);
      idle = setTimeout(done, DECK_RESTORE_IDLE_MS);
    };
    apply();
    const first = el.firstElementChild;
    if (first) {
      // The first row catches the rows measuring themselves; the scroller
      // catches the panel itself being resized around them.
      ro = new ResizeObserver(apply);
      ro.observe(first);
      ro.observe(el);
      el.addEventListener("wheel", readerTookOver, { passive: true });
      el.addEventListener("touchstart", readerTookOver, { passive: true });
    } else {
      done();
    }
    return done;
    // Mount-only: this restores the offset the panel was unmounted at. Everything
    // after is recorded by the handler below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return useCallback(() => {
    const el = ref.current;
    // Both gates: the restore has finished handing the offset back, and the
    // reader — not the browser, and not us — is the one who moved this deck.
    if (el && bag && settled.current && readerScrolled.current) {
      bag.current[key] = el.scrollTop;
    }
  }, [bag, key, ref]);
}

export function DexPanel({
  query,
  onOpen,
  bag,
  selectedMint = null,
}: {
  query: string;
  onOpen: (s: Subject) => void;
  /** No longer read by the row. The clean list carries no ⋮: every action that
   *  menu offered on a DEX row resolved to the drawer's "isn't available in
   *  rooms yet" toast (DexPanel passed `onMenu` a bare rect, so `onAction` was
   *  always undefined). Kept in the type so the existing call sites — the
   *  drawer shell and the cue-card review catalog — still type-check. */
  onMenu?: (rect: DOMRect) => void;
  /** The drawer shell's checkpoint. This panel is unmounted by every tab change,
   *  so its scroller offset lives up there — see useDeckScrollMemory. Absent when
   *  the review catalog mounts the panel standalone, where it degrades to the
   *  old behaviour (always start at the top). */
  bag?: StickyBag;
  /** The row the reader last drilled into — subtly highlighted so the list
   *  reads like a rail with a current token. Owned by the drawer shell because
   *  this panel is UNMOUNTED while its DetailView is up, so panel-local state
   *  could never survive the round trip. */
  selectedMint?: string | null;
}) {
  const { dexTokens } = useDeckFixtures();
  const demo = useRoomDemoFurniture();
  const q = query.trim().toLowerCase();
  const rows = dexTokens.filter(
    (t) =>
      !q ||
      t.ticker.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q)
  );
  // Where the reader had this deck when the panel was last torn down.
  const scrollRef = useRef<HTMLDivElement>(null);
  const onScroll = useDeckScrollMemory(bag, "dex.scroll", scrollRef);
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* The list scrolls INSIDE the drawer band — the room's authored 520x910
          composition is untouched and nothing here can widen it. No snap: these
          are ~64px rows, not the two full-height cue-card bubbles this list
          replaced, so free scrolling reads better than a mandatory landing.
          (useDeckScrollMemory still parks/restores scrollSnapType around its
          restore, which is a no-op with no snap class — the offset memory is
          unaffected.) */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        data-deck-scroll
        className="flex-1 min-h-0 overflow-y-auto"
      >
        {rows.map((t) => {
          // Same adapter the cue cards use — the row's ART is therefore the
          // EXACT cue-card art for this mint (same motif, same hue, same
          // "thumb" seed), so a token paints identically here and on its card.
          const vm = launchToTokenCueVM(t, demo);
          const selected = selectedMint === t.mint;
          const up = t.change24h >= 0;
          return (
            <button
              key={t.mint}
              type="button"
              data-dex-row
              onClick={() =>
                onOpen({ kind: "token", launch: t, tone: "green" })
              }
              title={`${t.name} ($${t.ticker})`}
              aria-label={`${t.name}, $${t.ticker}`}
              aria-current={selected ? "true" : undefined}
              /* ── FOMO-REFERENCE ROW (founder 2026-08-16) ──────────────────
                 py-3 (was 2.5): the reference rows carry more air, and the
                 extra 4px is what makes the two-line stack read relaxed
                 instead of packed. The hairline separator STAYS — "the lined
                 style" is the founder's own name for this list. */
              className={cn(
                "relative flex w-full items-center gap-3 border-b border-white/[0.06] px-3 py-3 text-left transition last:border-b-0",
                selected
                  ? "bg-green-400/[0.07] shadow-[inset_2px_0_0_0_rgba(74,222,128,0.75)]"
                  : "hover:bg-white/[0.04]"
              )}
            >
              {/* ART — hard left, SQUARE + rounded. Deliberately NOT the
                  reference rail's circular avatar: this is our own cue-card art
                  treatment (aspect-square, rounded-xl, black plate, the shared
                  <CueCardArt/> painter) so the list still reads as Sigma. */}
              <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-black">
                <CueCardArt
                  ticker={vm.ticker}
                  motif={vm.motif}
                  hue={vm.hue}
                  imageUrl={vm.imageUrl}
                  tag="thumb"
                />
              </span>
              {/* NAME over PRICE — left-aligned beside the art.
                  ⚠️ FOMO TYPOGRAPHY (founder 2026-08-16): the reference label
                  is a solid BOLD at ~14px, not black/extrabold at 13 — heavier
                  type at a smaller size was what made our rows feel cramped
                  next to the screenshot. The price drops to font-medium: it is
                  the quiet line, and semibold made it compete with the name. */}
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-[16.5px] font-bold text-white">
                  {t.name}
                </span>
                {/* ⚠️ PRICE AND 24h ARE ONE TIER (founder 2026-08-17: "make
                    sure the 24 hour percent metrics and price metrics are the
                    same size etc") — same 14.5px, same semibold, on both
                    second lines. Only the color differs: muted for the price,
                    signal green/rose for the change. */}
                <span className="mt-[3px] truncate text-[14.5px] font-semibold tabular-nums text-ink-400">
                  {fmtPrice(t.priceUsd)}
                </span>
              </span>
              {/* MARKET CAP over 24h CHANGE — right-aligned at the row end.
                  Both formatters are the drawer's own (fmtCompactUsd/fmtPct), so
                  the numbers are byte-identical to the DetailView this row
                  opens. */}
              <span className="flex shrink-0 flex-col items-end text-right leading-tight">
                {/* "$676.3K MC" — the reference sets the MC suffix at reading
                    size on the value's own baseline, a word rather than our
                    old 9px tracked micro-chip floating above it. */}
                <span className="text-[16.5px] font-bold tabular-nums text-white">
                  {fmtCompactUsd(t.marketCapUsd)}
                  {/* Founder 2026-08-17: "make the letters MC larger and the
                      same font color as the metrics to the left" — so the
                      suffix now IS part of the metric: same size, same weight,
                      same white. "$1.84B MC" reads as one figure, which is
                      exactly how the FOMO rail sets it. */}
                  <span className="ml-1 font-bold text-white">MC</span>
                </span>
                {/* ▲/▼ + magnitude, the reference's change treatment. The
                    NUMBER is still fmtPct's — same input, same one decimal —
                    with the sign expressed as the triangle instead of "+"/"−",
                    so the row and the DetailView it opens can never disagree
                    about the value, only spell its sign differently. */}
                <span
                  className={cn(
                    // Same tier as the price line opposite — see its note.
                    "mt-[3px] text-[14.5px] font-semibold tabular-nums",
                    up ? "text-green-400" : "text-rose-400"
                  )}
                >
                  <span aria-hidden className="mr-0.5 text-[11px] align-[1px]">
                    {up ? "\u25B2" : "\u25BC"}
                  </span>
                  {fmtPct(Math.abs(t.change24h)).replace(/^\+/, "")}
                </span>
              </span>
            </button>
          );
        })}
        {rows.length === 0 &&
          (dexTokens.length === 0 ? (
            <DeckNoFeed />
          ) : (
            <div className="pt-8 text-center text-[12px] text-ink-500">
              No tokens match “{query}”.
            </div>
          ))}
      </div>
    </div>
  );
}

/* ── CALLOUT-FAMILY BUBBLES (founder 2026-08-17) ──────────────────────────
   "I really like how the callouts look… apply that same design language to
    Liquidity Pools, Creator Tokens, Pre-sales, Predictions. Same bubble
    style, same background treatment, same visual weight and spacing."

   These are the callout card's OWN classes, copied from TokenCalloutsPanel —
   container, list rhythm and footer — so the four tabs and the Callouts tab
   are one family by construction rather than by resemblance. The row grammar
   is the callout card's too: identity line (38px art · bold name · muted
   qualifier · ⋮), a figures line with the hero number large and the verdict
   in a tinted pill on the right, and a bottom line with the live ♥/◆ stats
   where the callout keeps its earned figure, and the "who" chip bottom-right
   where the callout keeps its caller.

   ⚠️ THE 2-UP CUE-CARD GRIDS THESE REPLACE ARE PANEL-LOCAL CHANGES ONLY. The
   cue-card components themselves (TokenCard / PoolCard / PredictionCard) are
   untouched and still exported — the cue-card system is the app-wide LOCKED
   standard elsewhere, and the review catalog still renders them. Only the
   DRAWER's presentation moved to the callout family, by founder request. */
const DECK_BUBBLE =
  "w-full rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-2.5 py-2 text-left cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70";
const DECK_BUBBLE_LIST = "flex flex-col gap-1.5 pt-4 pb-2";
const DECK_BUBBLE_SCROLLER = "flex-1 min-h-0 overflow-y-auto px-3 pr-2.5";
/** The callout list's own footer line — states which set is on screen. */
function DeckBubbleFooter({ count, label }: { count: number; label: string }) {
  return (
    <div className="px-1 py-1.5 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
      {count} {label}
    </div>
  );
}
/** Enter/Space opens the bubble — but only when the BUBBLE itself is focused,
 *  never a nested ♥ / ⋮ / YES-NO whose keydown bubbled up. Same guard every
 *  clickable card in this file carries. */
function bubbleKeydown(open: () => void) {
  return (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };
}

/** Creator token / pre-sale, in the callout card's grammar. */
function TokenBubble({
  launch,
  tone,
  onOpen,
  onMenu,
}: {
  launch: FakeSigmaLaunch;
  tone: "green" | "blue";
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: deckSolUsd } = useSolUsd();
  const demo = useRoomDemoFurniture();
  const isPresale = tone === "blue";
  const pct = bondingPct(launch);
  const vm = launchToTokenCueVM(launch, demo);
  const up = launch.change24h >= 0;
  const open = () => onOpen({ kind: "token", launch, tone });
  /* Creator-diamond destination — measured off the chip at tap time. */
  const creatorChipRef = useRef<HTMLSpanElement>(null);
  const art = (
    <span className="relative block h-[38px] w-[38px] overflow-hidden rounded-lg bg-black">
      <CueCardArt
        ticker={vm.ticker}
        motif={vm.motif}
        hue={vm.hue}
        imageUrl={vm.imageUrl}
        tag="thumb"
      />
    </span>
  );
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        // Portal guard — the hover bubbles' cards live on document.body but
        // their clicks propagate along the REACT tree back to here.
        if (!e.currentTarget.contains(e.target as Node)) return;
        open();
      }}
      onKeyDown={bubbleKeydown(open)}
      aria-label={`${launch.name}, $${launch.ticker}`}
      className={DECK_BUBBLE}
    >
      {/* identity line — art · name · muted ticker · status icons · ⋮ */}
      <div className="flex items-center gap-2">
        {isPresale ? (
          <span className="shrink-0">{art}</span>
        ) : (
          /* Hover the art → creator profile preview w/ Follow (founder
             2026-08-17). Preview only — a CLICK still falls through and
             opens the token detail. */
          <CreatorProfileHoverBubble
            creator={{ handle: launch.creator, avatarUrl: null, isReal: true }}
            className="shrink-0"
          >
            {art}
          </CreatorProfileHoverBubble>
        )}
        <span className="min-w-0 flex items-baseline gap-1.5">
          <span className="truncate text-[15px] font-extrabold text-white">
            {launch.name}
          </span>
          <span className="shrink-0 text-[12px] font-bold text-ink-400">
            ${launch.ticker}
          </span>
        </span>
        <span className="ml-auto shrink-0 text-[10px] font-bold uppercase tracking-wide text-ink-500">
          {isPresale ? "Presale" : launch.isLive ? "Live" : ""}
        </span>
        {/* ── STATUS ICONS, LEFT OF THE ⋮ (founder 2026-08-17): the trenches
            row's own SocialIcon/XLogo components, not lookalikes. Rendered
            from what the LAUNCH actually carries — graduated cap on phase,
            X/Telegram derived exactly the way the trenches derives them. No
            golden-hour icon here: that flag lives on Terminal board entries,
            and this launch object has no such field to read. */}
        {!isPresale && (
          /* Σ and the world icon are GONE (founder 2026-08-17: every creator
             token launched on Sigma, so those indicators said nothing). In
             their place: a chart icon whose hover shows the token's green
             line, and a graduation cap that is ALWAYS present — yellow when
             graduated, muted with the bonding %% while it is not, so the icon
             answers "has it graduated?" in both directions. */
          <span
            className="flex shrink-0 items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="group/spark relative">
              <span
                aria-label={`$${launch.ticker} chart`}
                title={`$${launch.ticker} chart`}
                className="inline-flex h-6 w-6 cursor-default items-center justify-center rounded-md bg-white/[0.03] text-ink-400 ring-1 ring-inset ring-white/10 transition hover:bg-white/10 hover:text-green-300"
              >
                <LineChart size={12} />
              </span>
              {launch.chartSeries.length > 1 && (
                <span className="pointer-events-none absolute right-0 top-[calc(100%+6px)] z-40 hidden w-44 rounded-xl border border-ink-700 bg-ink-900 p-2 shadow-xl group-hover/spark:block">
                  <span className="block text-[9px] font-bold uppercase tracking-wide text-ink-500">
                    ${launch.ticker} ·{" "}
                    <span className={up ? "text-green-300" : "text-rose-300"}>
                      {fmtPct(launch.change24h)}
                    </span>
                  </span>
                  <span className="mt-1 block h-12">
                    <Sparkline
                      points={launch.chartSeries}
                      className="h-full w-full"
                      strokeWidth={2}
                    />
                  </span>
                </span>
              )}
            </span>
            <span
              title={
                launch.phase === "graduated"
                  ? "Graduated"
                  : `Not graduated · ${pct}% bonded`
              }
              aria-label={
                launch.phase === "graduated" ? "Graduated" : "Not graduated"
              }
              className={cn(
                "inline-flex h-6 w-6 items-center justify-center rounded-md ring-1 ring-inset",
                launch.phase === "graduated"
                  ? "bg-yellow-500/15 text-yellow-300 ring-yellow-400/40"
                  : "bg-white/[0.03] text-ink-500 ring-white/10"
              )}
            >
              <GraduationCap size={12} />
            </span>
            <SocialIcon
              icon={<XLogo size={11} />}
              label="X / Twitter"
              href={launch.socials?.twitter ?? terminalLinks.twitter(launch.creator)}
            />
            <SocialIcon
              icon={<Send size={12} />}
              label="Telegram"
              href={launch.socials?.telegram ?? `https://t.me/${launch.creator}`}
            />
            <SocialIcon
              icon={<ExternalLink size={12} />}
              label="Solscan"
              href={terminalLinks.solscanToken(launch.mint)}
            />
          </span>
        )}
        <InlineMenuButton onMenu={onMenu} frameless={!isPresale} />
      </div>
      {/* figures — hero large, context beside it, verdict pill right */}
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-400">
          {isPresale ? "Raised" : "MC"}
        </span>
        <span className="text-[17px] font-extrabold tabular-nums text-white truncate">
          {isPresale
            ? deckSolUsd != null
              ? `$${Math.round((launch.raisedSol ?? 0) * deckSolUsd).toLocaleString()}`
              : "—"
            : fmtCompactUsd(launch.marketCapUsd)}
        </span>
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
          {isPresale ? "Target" : "Price"}
        </span>
        <span className="text-[12.5px] font-bold tabular-nums text-ink-300 truncate">
          {isPresale
            ? deckSolUsd != null
              ? `$${Math.round(launch.graduationSol * deckSolUsd).toLocaleString()}`
              : "—"
            : fmtPrice(launch.priceUsd)}
        </span>
        {!isPresale && (
          <span
            className={cn(
              "ml-auto shrink-0 text-[13px] font-extrabold tabular-nums",
              up ? "text-green-300" : "text-rose-300"
            )}
          >
            {fmtPct(launch.change24h)}
          </span>
        )}
        <span
          className={cn(
            "shrink-0 text-[14px] font-extrabold tabular-nums px-2 py-0.5 rounded-lg",
            isPresale && "ml-auto",
            isPresale
              ? "text-sky-300 bg-sky-500/[0.16]"
              : "text-green-300 bg-green-500/[0.16]"
          )}
        >
          {pct}%
        </span>
      </div>
      {/* ── BOTTOM (founder 2026-08-17, both rounds): chip bottom-LEFT with
          the avatar one size up and its own hover-preview, heart WITH its
          count bottom-RIGHT — diamond explosion fires (user + creator legs),
          heart count shown, diamond count NOT. Presales adopted the same row
          in round two ("Pre-sales: move creator @handle + profile pic to
          bottom left, heart to bottom right, do not show diamond count"). */}
      {(
        <div className="mt-1.5 flex items-center gap-2">
          <CreatorProfileHoverBubble
            creator={{ handle: launch.creator, avatarUrl: null, isReal: true }}
            className="inline-flex min-w-0 shrink items-center gap-1.5"
          >
            <span
              ref={creatorChipRef}
              className="inline-flex min-w-0 items-center gap-1.5"
            >
              {/* 16 → 18px (+12.5%). */}
              <CueAvatar name={launch.creator} hue={vm.hue} sizePx={18} />
              <span className="truncate text-[11.5px] font-extrabold text-green-300">
                @{launch.creator}
              </span>
            </span>
          </CreatorProfileHoverBubble>
          <span className="ml-auto shrink-0">
            <BubbleHeart
              id={launch.mint}
              hearts={heartsFor(launch)}
              creatorRef={creatorChipRef}
              label={`$${launch.ticker}`}
            />
          </span>
        </div>
      )}
    </div>
  );
}

/** The pool bubble's ♥ — callout-card placement (bare heart, bottom right)
 *  on the REAL engagement store (cooldown, ledger, counts), not a second
 *  heart implementation.
 *
 *  ⚠️ THE CREATOR LEG IS EXPLICIT (founder 2026-08-17: "one diamond goes to
 *  the user, one to the creator"). `useCardEngagement.onHeart` has always
 *  accepted a third `creatorRect` argument and every drawer call site left it
 *  undefined — this is the first to pass it, aimed at the creator chip
 *  bottom-left. The user's diamond needs no rect: the bus flies it to the
 *  last visible registered counter (the nav PTS pill). */
function BubbleHeart({
  id,
  hearts,
  creatorRef,
  label,
}: {
  id: string;
  /** Baseline heart count — the store lays this session's taps and the
   *  ledger's totals on top (founder 2026-08-17: "show the heart count next
   *  to the heart button"). */
  hearts: number;
  creatorRef: RefObject<HTMLSpanElement | null>;
  label: string;
}) {
  const eng = useContext(DeckCardEngagementContext);
  const onRoomHeart = useContext(DeckHeartContext);
  const hearted = eng ? eng.isHearted(id) : false;
  const count = eng ? eng.heartsOf(id, hearts) : hearts;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (!eng) return;
        if (eng.isHearted(id)) {
          // Cooldown: the store toasts; no FX for a heart that was not sent.
          eng.onHeart(id, { heartRect: null, diamondRect: null });
          return;
        }
        eng.onHeart(
          id,
          {
            heartRect: e.currentTarget.getBoundingClientRect(),
            // No ◆ counter on this bubble — null skips that leg rather than
            // aiming a diamond at something arbitrary (the bus's own rule).
            diamondRect: null,
          },
          creatorRef.current?.getBoundingClientRect() ?? null
        );
        onRoomHeart?.(); // ❤️ floats up over the room's video, as everywhere
      }}
      aria-label={hearted ? `Hearted ${label}` : `Heart ${label}`}
      aria-pressed={hearted}
      title={hearted ? "Hearted" : "Heart this pool"}
      data-testid="pool-bubble-heart"
      className={cn(
        "shrink-0 inline-flex items-center justify-center gap-1 h-6 rounded-md px-1.5 transition",
        hearted
          ? "text-rose-300"
          : "text-ink-500 hover:text-rose-300 hover:bg-white/[0.06]"
      )}
    >
      <Heart size={13} fill={hearted ? "currentColor" : "none"} />
      {/* The COUNT, beside the glyph — the store's number, so it moves the
          moment the tap lands and agrees with the ♥ figure the cue cards
          show for the same id everywhere else. */}
      <span className="text-[11px] font-bold tabular-nums leading-none">
        {fmtCount(count)}
      </span>
    </button>
  );
}

/** Liquidity pool, same grammar — TVL is the hero, APR is the pill. */
function PoolBubble({
  pool,
  onOpen,
  onMenu,
}: {
  pool: DeckPool;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const { launch, quote } = pool;
  const seed = `${launch.ticker}-pool`;
  const hue = hueFor(seed, 198);
  const motif = motifFor(seed);
  const open = () => onOpen({ kind: "pool", pool });
  /* Where the creator's diamond flies TO — measured at tap time off the chip
     itself, so layout changes can never leave the FX aimed at a stale spot. */
  const creatorChipRef = useRef<HTMLSpanElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        /* The profile hover card is portaled to document.body but its clicks
           still propagate along the REACT tree to this handler — same guard
           the callout card carries, for the same reason. */
        if (!e.currentTarget.contains(e.target as Node)) return;
        open();
      }}
      onKeyDown={bubbleKeydown(open)}
      aria-label={`$${launch.ticker} / ${quote} pool`}
      className={DECK_BUBBLE}
    >
      <div className="flex items-center gap-2">
        {/* Hover the art → the app-standard creator profile preview (founder
            2026-08-17). No onActivate: hover/preview only, so a CLICK on the
            art still falls through to the bubble and opens Add Liquidity —
            the fall-through the bubble was built to preserve. */}
        <CreatorProfileHoverBubble
          creator={{ handle: launch.creator, avatarUrl: null, isReal: true }}
          className="shrink-0"
        >
          <span className="relative block h-[38px] w-[38px] overflow-hidden rounded-lg bg-black">
            <MotifArt seed={seed} hue={hue} motif={motif} />
          </span>
        </CreatorProfileHoverBubble>
        <span className="min-w-0 flex items-baseline gap-1.5">
          <span className="truncate text-[15px] font-extrabold text-white">
            ${launch.ticker} <span className="text-ink-500">/ {quote}</span>
          </span>
          <span className="shrink-0 text-[12px] font-bold text-ink-400">
            {pool.feePct}% fee
          </span>
        </span>
        <span className="ml-auto" />
        <InlineMenuButton onMenu={onMenu} frameless />
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-400">
          TVL
        </span>
        <span className="text-[17px] font-extrabold tabular-nums text-white truncate">
          {fmtCompactUsd(pool.tvlUsd)}
        </span>
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
          24h Vol
        </span>
        <span className="text-[12.5px] font-bold tabular-nums text-ink-300 truncate">
          {fmtCompactUsd(pool.volume24hUsd)}
        </span>
        <span className="ml-auto shrink-0 text-[14px] font-extrabold tabular-nums px-2 py-0.5 rounded-lg text-sky-300 bg-sky-500/[0.16]">
          {pool.aprPct}% APR
        </span>
      </div>
      {/* ── BOTTOM (founder 2026-08-17): creator chip bottom-LEFT below the
          TVL, bare heart bottom-RIGHT — the callout card's own corners. The
          ♥/◆ CueStats row this replaces is pool-tab only; every other tab
          keeps its counters. */}
      <div className="mt-1.5 flex items-center gap-2">
        <span
          ref={creatorChipRef}
          className="inline-flex min-w-0 shrink items-center gap-1.5"
        >
          <CueAvatar name={launch.creator} hue={hue} />
          <span className="truncate text-[11.5px] font-extrabold text-green-300">
            @{launch.creator}
          </span>
        </span>
        <span className="ml-auto shrink-0">
          <BubbleHeart
            id={pool.id}
            hearts={heartsFor(launch)}
            creatorRef={creatorChipRef}
            label={`the $${launch.ticker} / ${quote} pool`}
          />
        </span>
      </div>
    </div>
  );
}

/** Prediction market — the question is the identity, the leading side is the
 *  pill (blue = YES ahead, orange = NO ahead, the cards' own convention). */
export function MarketBubble({
  market,
  onOpen,
  onMenu,
}: {
  market: DeckMarket;
  onOpen: (s: Subject) => void;
  /** Opens the ⋮ menu. Omitted → no ⋮ is drawn (a host with no menu to open,
   *  e.g. the dock's creator audit, must not render a button that does nothing). */
  onMenu?: (rect: DOMRect) => void;
}) {
  const hue = hueFor(market.id, 220);
  const motif = motifFor(market.id);
  const yesWinning = market.yesPct >= 50;
  const winningPct = yesWinning ? market.yesPct : 100 - market.yesPct;
  const open = () => onOpen({ kind: "market", market });
  /* Creator-diamond destination — measured off the chip at tap time. */
  const creatorChipRef = useRef<HTMLSpanElement>(null);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        // Portal guard — the chip's profile hover card lives on document.body
        // but its clicks propagate along the REACT tree back to here.
        if (!e.currentTarget.contains(e.target as Node)) return;
        open();
      }}
      onKeyDown={bubbleKeydown(open)}
      aria-label={market.question}
      className={DECK_BUBBLE}
    >
      {/* items-CENTER (founder 2026-08-17: "align the prediction title with
          the graphic on the same eye line, exactly like tokens"). The genre
          rides the top-right, left of a frameless ⋮ — the token bubbles'
          status-cluster position. */}
      <div className="flex items-center gap-2">
        <span className="relative block h-[38px] w-[38px] shrink-0 overflow-hidden rounded-lg bg-black">
          <MotifArt seed={market.id} hue={hue} motif={motif} />
        </span>
        <span className="min-w-0 flex-1 text-[13.5px] font-extrabold leading-snug text-white line-clamp-2">
          {market.question}
        </span>
        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-ink-500">
          {market.category}
        </span>
        {onMenu ? <InlineMenuButton onMenu={onMenu} frameless /> : null}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-400">
          Yes
        </span>
        <span className="text-[17px] font-extrabold tabular-nums text-white">
          {market.yesPct}%
        </span>
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Vol
        </span>
        <span className="text-[12.5px] font-bold tabular-nums text-ink-300 truncate">
          {fmtCompactUsd(market.volumeUsd)}
        </span>
        <span className="shrink-0 text-[12.5px] font-bold text-ink-500 truncate">
          ends {market.closesIn}
        </span>
        <span
          className={cn(
            "ml-auto shrink-0 text-[14px] font-extrabold tabular-nums px-2 py-0.5 rounded-lg",
            yesWinning
              ? "text-sky-300 bg-sky-500/[0.16]"
              : "text-orange-300 bg-orange-500/[0.16]"
          )}
        >
          {yesWinning ? "YES" : "NO"} {winningPct}%
        </span>
      </div>
      {/* ── BOTTOM (founder 2026-08-17): creator chip bottom-LEFT with the
          app-standard profile hover, heart + count bottom-RIGHT, NO diamond
          count — the same corners every other tab now uses. */}
      <div className="mt-1.5 flex items-center gap-2">
        <CreatorProfileHoverBubble
          creator={{ handle: market.creator, avatarUrl: null, isReal: true }}
          className="inline-flex min-w-0 shrink items-center gap-1.5"
        >
          <span
            ref={creatorChipRef}
            className="inline-flex min-w-0 items-center gap-1.5"
          >
            <CueAvatar name={market.creator} hue={hue} sizePx={18} />
            <span className="truncate text-[11.5px] font-extrabold text-green-300">
              @{market.creator}
            </span>
          </span>
        </CreatorProfileHoverBubble>
        <span className="ml-auto shrink-0">
          <BubbleHeart
            id={market.id}
            hearts={marketHeartsFor(market)}
            creatorRef={creatorChipRef}
            label={market.question}
          />
        </span>
      </div>
    </div>
  );
}

/* ── Creator Tokens / Pre-Sales — 2-wide snap grid of square cards ────── */

function CardGridPanel({
  launches,
  tone,
  query,
  onOpen,
  onMenu,
}: {
  launches: FakeSigmaLaunch[];
  tone: "green" | "blue";
  query: string;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const q = query.trim().toLowerCase();
  const shown = launches.filter(
    (t) =>
      !q ||
      t.ticker.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q)
  );
  // Baseline off the UNFILTERED list so typing in search never changes the
  // store's id set (which would re-fire the ledger hydration mid-keystroke).
  const engagementBaseline = useMemo<EngagementBaseline[]>(
    () =>
      launches.map((l) => ({
        id: l.mint,
        hearts: heartsFor(l),
        diamonds: diamondsFor(l),
      })),
    [launches]
  );
  return (
    <CardEngagementScope items={engagementBaseline}>
      <div className="flex-1 min-h-0 flex flex-col">
        {/* Callout-family bubble list (founder 2026-08-17) — the 2-up snap
            grid of cue cards this replaces lives on in TokenCard for every
            other surface; the DRAWER's tabs now share the Callouts tab's
            single-column rhythm. */}
        <div data-deck-scroll className={DECK_BUBBLE_SCROLLER}>
          <div className={DECK_BUBBLE_LIST}>
            {shown.map((l) => (
              <TokenBubble
                key={l.mint}
                launch={l}
                tone={tone}
                onOpen={onOpen}
                onMenu={onMenu}
              />
            ))}
          </div>
          {shown.length === 0 &&
            (launches.length === 0 ? (
              <DeckNoFeed />
            ) : (
              <div className="pt-8 text-center text-[12px] text-ink-500">
                Nothing here yet.
              </div>
            ))}
          {shown.length > 0 && (
            <DeckBubbleFooter
              count={shown.length}
              label={tone === "blue" ? "pre-sales" : "creator tokens"}
            />
          )}
        </div>
      </div>
    </CardEngagementScope>
  );
}

// Round 30 (dock item 2): exported — the Docking Station's Live Tokens
// module renders THESE bubbles (the v2 live room's DEX-drawer 2-up band
// card grammar) instead of cloning them.
export function TokenCard({
  launch,
  tone,
  onOpen,
  onMenu,
}: {
  launch: FakeSigmaLaunch;
  tone: "green" | "blue";
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: cueSolUsd } = useSolUsd();
  const isPresale = tone === "blue";
  const pct = bondingPct(launch);
  const hue = hueFor(launch.ticker, isPresale ? 168 : 142);
  const motif = motifFor(launch.ticker);
  const open = () => onOpen({ kind: "token", launch, tone });
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        // Only when the CARD itself is focused — not a nested ♥ / ⋮ / YES-NO
        // button whose Enter/Space keydown bubbled up (that would open the
        // detail view on top of the button's own action).
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      className="group relative min-w-0 cursor-pointer text-left transition-transform duration-150 hover:-translate-y-0.5"
    >
      {/* Borderless SQUARE art tile — motif art + spark + state pill (bond %
          moved off the art onto the MC eyeline, matching the real creator cue card). */}
      <div className="relative aspect-square overflow-hidden rounded-[7px] bg-black">
        <MotifArt
          seed={launch.ticker}
          hue={hue}
          motif={motif}
          className="transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {/* Live price spark (creator tokens; presales lead with SOL-raised). */}
        {!isPresale && launch.chartSeries.length > 1 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] opacity-90">
            <Sparkline
              points={launch.chartSeries}
              className="h-full w-full"
              strokeWidth={2}
            />
          </div>
        )}
        {isPresale ? (
          <CuePill tone="blue" label="Presale" live />
        ) : launch.isLive ? (
          <CuePill tone="green" label="Live" live />
        ) : null}
      </div>

      {/* Title · ⋮ */}
      <div className="mt-[12px] flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-[12.5px] font-bold leading-[1.3] text-white transition-colors",
            isPresale
              ? "group-hover:text-blue-300"
              : "group-hover:text-green-300"
          )}
        >
          {launch.name}
        </span>
        <InlineMenuButton onMenu={onMenu} />
      </div>
      {/* $ticker */}
      <div className="truncate text-[10.5px] font-medium leading-tight text-ink-400">
        ${launch.ticker}
      </div>
      {/* Hero metric on the LEFT — MC (creator) or SOL raised (presale) — with
          the bonding-% LCD right-aligned on the SAME eyeline (moved off the art,
          matching the creator-token cue card). */}
      <div className="mt-0.5 flex items-center justify-between gap-2 leading-none">
        {isPresale ? (
          <div className="min-w-0 text-[14px] font-extrabold tabular-nums text-white">
            {cueSolUsd != null ? (
              <>
                ${Math.round((launch.raisedSol ?? 0) * cueSolUsd).toLocaleString()} /{" "}
                ${Math.round(launch.graduationSol * cueSolUsd).toLocaleString()}
              </>
            ) : (
              "— / —"
            )}
            <span className="ml-[3px] text-[9px] font-semibold tracking-wide text-ink-500">
              RAISED
            </span>
          </div>
        ) : (
          <div className="min-w-0 text-[14px] font-extrabold tabular-nums text-white">
            {fmtCompactUsd(launch.marketCapUsd)}
            <span className="ml-[3px] text-[9px] font-semibold tracking-wide text-ink-500">
              MC
            </span>
          </div>
        )}
        <CueLcd value={`${pct}%`} accent={isPresale ? "blue" : "green"} inline />
      </div>
      {/* Creator chip */}
      <div className="mt-1 flex min-w-0 items-center gap-1.5">
        <CueAvatar name={launch.creator} hue={hue} />
        <span className="min-w-0 truncate text-[10.5px] font-semibold text-ink-300">
          @{launch.creator}
        </span>
      </div>
      <CueStats
        id={launch.mint}
        hearts={heartsFor(launch)}
        diamonds={diamondsFor(launch)}
      />
    </div>
  );
}

/* ── Predictions — 2-wide snap grid of cue cards ──────────────────────── */

function PredictionsPanel({
  query = "",
  onOpen,
  onMenu,
}: {
  /** Header search, per-tab like every other deck. This panel used to ignore
   *  it — which is WHY the search was hidden on this tab. The field is
   *  always on screen now, so it has to do something honest here. */
  query?: string;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const { markets } = useDeckFixtures();
  // REAL thesis markets, every token (founder correction 2026-10-23:
  // "appear under a thesis markets tab in live rooms") — the shared card,
  // above whatever demo furniture the room carries.
  const real = useThesisMarkets(null);
  const q = query.trim().toLowerCase();
  const shown = markets.filter((m) => !q || m.question.toLowerCase().includes(q));
  const realShown = (real.markets ?? []).filter((m) => !q || m.question.toLowerCase().includes(q));
  const engagementBaseline = useMemo<EngagementBaseline[]>(
    () =>
      markets.map((m) => ({
        id: m.id,
        hearts: marketHeartsFor(m),
        diamonds: marketDiamondsFor(m),
      })),
    [markets]
  );
  return (
    <CardEngagementScope items={engagementBaseline}>
      {/* Callout-family bubbles — see the DECK_BUBBLE note. */}
      <div data-deck-scroll className={DECK_BUBBLE_SCROLLER}>
        {realShown.length > 0 && (
          <div className="px-1 pb-2" data-testid="deck-thesis-markets">
            <ThesisMarketList markets={realShown} testIdPrefix="deck-thesis" />
          </div>
        )}
        <div className={DECK_BUBBLE_LIST}>
          {shown.map((m) => (
            <MarketBubble
              key={m.id}
              market={m}
              onOpen={onOpen}
              onMenu={onMenu}
            />
          ))}
        </div>
        {shown.length === 0 &&
          realShown.length === 0 &&
          (markets.length === 0 && (real.markets ?? []).length === 0 ? (
            <DeckNoFeed />
          ) : (
            // Same distinction every other deck draws: an empty FEED and an
            // empty FILTER are different facts.
            <div className="pt-8 text-center text-[12px] text-ink-500">
              No markets match “{query}”.
            </div>
          ))}
        {shown.length > 0 && (
          <DeckBubbleFooter count={shown.length} label="markets" />
        )}
      </div>
    </CardEngagementScope>
  );
}

// Prediction cue card — deliberately NOT the media-tile grammar of the token
// cards. A prediction has no logo/chart to show; the confusing odds chart + big
// LCD % are gone. The resting card is just the QUESTION and two clean,
// colour-matched YES / NO outcomes (blue Yes / orange No) — no raw "$0.63"
// number cluttering the label. HOVERING (or focusing) an outcome swaps the
// label IN PLACE for its implied probability + share price (e.g. "63% • $0.63"),
// the way a trader reads it — no floating tooltip. Tapping opens the market.
function OutcomeButton({
  label,
  pct,
  price,
  tone,
  onClick,
}: {
  label: string;
  /** Implied probability for this outcome, e.g. "63%". */
  pct: string;
  /** Share price for this outcome, e.g. "$0.63". */
  price: string;
  tone: "yes" | "no";
  onClick: (e: ReactMouseEvent) => void;
}) {
  const c =
    tone === "yes"
      ? "border-blue-400/35 bg-blue-500/[0.13] text-blue-300 hover:bg-blue-500/25"
      : "border-orange-400/35 bg-orange-500/[0.13] text-orange-300 hover:bg-orange-500/25";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label} — ${pct}, ${price}`}
      className={cn(
        "group/oc relative flex w-full items-center justify-center rounded-lg border px-2.5 py-1.5 leading-none transition active:scale-[0.98]",
        c
      )}
    >
      {/* Resting label — clean YES / NO. Hidden on hover/focus so the numbers
          take its place. It stays in flow (drives the button height). The swap
          is instant (both spans toggle in the same recalc) so the two texts
          never cross-fade into a muddy overlap. */}
      <span className="text-[13px] font-extrabold uppercase tracking-wide group-hover/oc:opacity-0 group-focus/oc:opacity-0">
        {label}
      </span>
      {/* Hover / focus content — implied probability + share price, swapped IN
          over the same spot (absolute inset-0, so the button never resizes and
          there's no floating tooltip). */}
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center whitespace-nowrap text-[12px] font-extrabold tabular-nums opacity-0 group-hover/oc:opacity-100 group-focus/oc:opacity-100">
        {pct} <span className="px-0.5 opacity-50">•</span> {price}
      </span>
    </button>
  );
}

export function PredictionCard({
  market,
  onOpen,
  onMenu,
}: {
  market: DeckMarket;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const hue = hueFor(market.id, 220);
  const motif = motifFor(market.id);
  const open = () => onOpen({ kind: "market", market });
  const bet = (e: ReactMouseEvent) => {
    e.stopPropagation();
    open();
  };
  // Outcome share price = implied probability, shown as the "current price".
  const yesPrice = `$${(market.yesPct / 100).toFixed(2)}`;
  const noPrice = `$${((100 - market.yesPct) / 100).toFixed(2)}`;
  // Current winning side + its %, shown on the art's LCD (blue = YES ahead,
  // orange = NO ahead). Ties (50/50) read as YES/blue.
  const yesWinning = market.yesPct >= 50;
  const winningPct = yesWinning ? market.yesPct : 100 - market.yesPct;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        // Only when the CARD itself is focused — not a nested ♥ / ⋮ / YES-NO
        // button whose Enter/Space keydown bubbled up (that would open the
        // detail view on top of the button's own action).
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      className="group relative flex h-full min-w-0 cursor-pointer flex-col text-left transition-transform duration-150 hover:-translate-y-0.5"
    >
      {/* Borderless SQUARE graphic tile — matches the real creator-token cue cards
          (aspect-square). The confusing odds chart + big % LCD are gone; just the art. */}
      <div className="relative aspect-square overflow-hidden rounded-[7px] bg-black">
        <MotifArt
          seed={market.id}
          hue={hue}
          motif={motif}
          className="transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {market.fresh && (
          <span className="absolute left-1.5 top-1.5 inline-flex items-center rounded-md bg-black/65 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.08em] text-green-300 backdrop-blur-md">
            New
          </span>
        )}
        {/* Current winning % on the calculator/7-seg LCD, bottom-right of the
            art — blue when YES is ahead, orange when NO is ahead. */}
        <CueLcd
          value={`${winningPct}%`}
          accent={yesWinning ? "blue" : "orange"}
        />
      </div>

      {/* Question · ⋮ — hovering the question reveals a tooltip with the FULL
          (un-clamped) question plus the odds split & resolution facts. */}
      <div className="mt-[12px] flex min-w-0 items-start gap-1.5">
        <div className="group/q relative min-w-0 flex-1">
          {/* NO `block` here: `line-clamp-2` needs display:-webkit-box, and a
              `block` alongside it silently won the display cascade — the
              question was free to run to 3–4 lines and push the ♥/◆ row out
              of the band. The clamp is what makes this card's height bounded. */}
          <span className="text-[12.5px] font-bold leading-[1.3] text-white line-clamp-2 transition-colors group-hover:text-green-300">
            {market.question}
          </span>
          <div className="pointer-events-none absolute left-0 right-0 top-full z-30 mt-1 hidden group-hover/q:block">
            <div className="rounded-lg border border-ink-700 bg-ink-900 p-2 shadow-xl">
              <span className="block text-[11px] font-bold leading-snug text-white">
                {market.question}
              </span>
              <span className="mt-1 block text-[10px] font-medium leading-snug text-ink-400">
                {market.yesPct}% YES · {100 - market.yesPct}% NO ·{" "}
                {market.category} · {fmtCompactUsd(market.volumeUsd)} vol ·
                resolves {market.closesIn}
              </span>
            </div>
          </div>
        </div>
        <InlineMenuButton onMenu={onMenu} />
      </div>
      {/* Meta — category · volume · closes. */}
      <div className="truncate text-[10.5px] font-medium leading-tight text-ink-400">
        {market.category} · {fmtCompactUsd(market.volumeUsd)} · ends{" "}
        {market.closesIn}
      </div>
      {/* Two clean colour-matched YES / NO outcomes (blue Yes / orange No);
          each reveals its probability + price on hover. Pinned to the bottom so
          paired cards line up. */}
      <div className="mt-auto grid grid-cols-2 gap-1.5 pt-1.5">
        <OutcomeButton
          label="Yes"
          pct={`${market.yesPct}%`}
          price={yesPrice}
          tone="yes"
          onClick={bet}
        />
        <OutcomeButton
          label="No"
          pct={`${100 - market.yesPct}%`}
          price={noPrice}
          tone="no"
          onClick={bet}
        />
      </div>
      <CueStats
        id={market.id}
        hearts={marketHeartsFor(market)}
        diamonds={marketDiamondsFor(market)}
      />
    </div>
  );
}

/* ── Liquidity Pools — DEX-tab-style ROWS (square graphic + info + a green
      Add Liquidity button); tapping a row → the in-drawer Add Liquidity. ──── */

function LiquidityPanel({
  query,
  onOpen,
  onMenu,
}: {
  query: string;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const { pools } = useDeckFixtures();
  const q = query.trim().toLowerCase();
  const shown = pools.filter(
    (p) =>
      !q ||
      p.launch.ticker.toLowerCase().includes(q) ||
      p.launch.name.toLowerCase().includes(q) ||
      p.quote.toLowerCase().includes(q)
  );
  const engagementBaseline = useMemo<EngagementBaseline[]>(
    () =>
      pools.map((p) => ({
        id: p.id,
        hearts: heartsFor(p.launch),
        diamonds: poolDiamondsFor(p),
      })),
    [pools]
  );
  return (
    <CardEngagementScope items={engagementBaseline}>
      <div className="flex-1 min-h-0 flex flex-col">
        {/* Callout-family bubbles — see the DECK_BUBBLE note. */}
        <div data-deck-scroll className={DECK_BUBBLE_SCROLLER}>
          <div className={DECK_BUBBLE_LIST}>
            {shown.map((p) => (
              <PoolBubble key={p.id} pool={p} onOpen={onOpen} onMenu={onMenu} />
            ))}
          </div>
          {shown.length === 0 &&
            (pools.length === 0 ? (
              <DeckNoFeed />
            ) : (
              <div className="pt-8 text-center text-[12px] text-ink-500">
                No pools found.
              </div>
            ))}
          {shown.length > 0 && (
            <DeckBubbleFooter count={shown.length} label="pools" />
          )}
        </div>
      </div>
    </CardEngagementScope>
  );
}

// Liquidity Pool cue card — dense grammar (sky accent). No spark/LCD/hero-ticker
// (a pool has no bonding curve or price line); the fee · APR line + TVL hero +
// provider chip carry it. Tapping opens the in-drawer Add Liquidity screen.
export function PoolCard({
  pool,
  onOpen,
  onMenu,
}: {
  pool: DeckPool;
  onOpen: (s: Subject) => void;
  onMenu: (rect: DOMRect) => void;
}) {
  const { launch, quote } = pool;
  const seed = `${launch.ticker}-pool`;
  const hue = hueFor(seed, 198);
  const motif = motifFor(seed);
  const open = () => onOpen({ kind: "pool", pool });
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        // Only when the CARD itself is focused — not a nested ♥ / ⋮ / YES-NO
        // button whose Enter/Space keydown bubbled up (that would open the
        // detail view on top of the button's own action).
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      className="group relative min-w-0 cursor-pointer text-left transition-transform duration-150 hover:-translate-y-0.5"
    >
      <div className="relative aspect-square overflow-hidden rounded-xl bg-black">
        <MotifArt
          seed={seed}
          hue={hue}
          motif={motif}
          className="transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <CuePill tone="sky" label="Pool" />
      </div>

      {/* Pair · ⋮ */}
      <div className="mt-[12px] flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold leading-[1.3] text-white transition-colors group-hover:text-sky-300">
          ${launch.ticker} <span className="text-ink-500">/ {quote}</span>
        </span>
        <InlineMenuButton onMenu={onMenu} />
      </div>
      <div className="truncate text-[10.5px] font-medium leading-tight text-ink-400">
        {pool.feePct}% fee · APR {pool.aprPct}%
      </div>
      <div className="mt-0.5 text-[14px] font-extrabold leading-none tabular-nums text-white">
        {fmtCompactUsd(pool.tvlUsd)}
        <span className="ml-[3px] text-[9px] font-semibold tracking-wide text-ink-500">
          TVL
        </span>
      </div>
      <div className="mt-1 flex min-w-0 items-center gap-1.5">
        <CueAvatar name={launch.creator} hue={hue} />
        <span className="min-w-0 truncate text-[10.5px] font-semibold text-ink-300">
          @{launch.creator}
        </span>
      </div>
      <CueStats
        id={pool.id}
        hearts={heartsFor(launch)}
        diamonds={poolDiamondsFor(pool)}
      />
    </div>
  );
}

/* ── Prediction bet view (in-drawer) — graphic · dual-line chart · marks ──
   Founder 2026-08-17: "show the prediction's graphic at the top; under it a
   dual-line chart — one blue line for Yes, one orange line for No, both
   starting from the same left point; the chart should support trade markers
   (small circles showing where the user bought Yes or No)."

   ⚠️ THE TWO LINES ARE ONE SERIES, STATED TWICE. `market.series` is the YES
   probability history; NO is its complement (100 − yes) by definition, so the
   orange line is DERIVED rather than a second data source — the two can never
   drift, and they share the left origin because index 0 is index 0.

   ⚠️ MARKERS SIT ON THE LINE'S NEWEST POINT. The fixture series is static —
   every bet lands "now", which IS the last index — and y is the series' own
   value there, the same honesty rule the token trade marks carry: the mark
   states WHEN and lets the chart say where it was drawing. Consecutive marks
   nudge left a few px purely so they don't paint on top of each other. */
/** Exported (dock semi Predictions variant, 2026-08-22): the semi-expanded
 *  market modal mounts this SAME binary bet surface in its chart slot. */
export function MarketBetView({
  market,
  marks,
  onBack,
  showCreator = true,
  hideEnds = false,
}: {
  market: DeckMarket;
  marks: DeckBetMark[];
  onBack: () => void;
  /** Additive (dock semi Predictions variant): the host shows the creator
   *  elsewhere (its band) — hide the strip's creator chip. Default on. */
  showCreator?: boolean;
  /** Additive (founder 2026-08-24, dock semi Predictions variant): the
   *  band's 7-seg clock + MARKET ENDS tag already state the close — drop
   *  the strip's redundant bottom-right "Ends" cell. Default off: the
   *  live-room DEX drawer (no band clock) keeps its cell untouched. */
  hideEnds?: boolean;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: markSolUsd } = useSolUsd();
  const phone = usePhoneLayout();
  void onBack; // exits ride the tab icons, the token chart's own way out
  const hue = hueFor(market.id, 220);
  const motif = motifFor(market.id);
  /* ── "MAKE THEM LOOK ACTIVE LIKE A TOKEN CHART" (founder 2026-08-17) ─────
     The fixture series is 8 points — drawn raw it reads as a folded ruler,
     nothing like the token chart's living line. Upsample: linear interpolation
     between the fixture's own points plus a small SEEDED wiggle (xorshift off
     the market id — deterministic, SSR-stable, never Math.random). The
     fixture's endpoints are preserved exactly, so the tags, the strip and the
     bubble list all still state the same YES%. Presentation smoothing of a
     demo fixture, not invented odds: the shape between the 8 real points is
     already fiction either way. */
  const dense = useMemo(() => {
    const src = market.series;
    if (src.length < 2) return src;
    let x = 0;
    for (const ch of market.id) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
    x = x || 1;
    const rnd = () => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      return x / 0xffffffff;
    };
    const STEPS = 10; // points per fixture segment → ~70 for an 8-point series
    const out: number[] = [];
    for (let i = 0; i < src.length - 1; i++) {
      for (let k = 0; k < STEPS; k++) {
        const t = k / STEPS;
        const base = src[i] + (src[i + 1] - src[i]) * t;
        // Wiggle fades at segment ends so the REAL fixture points stay exact.
        const amp = Math.sin(Math.PI * t) * 1.6;
        out.push(
          Math.min(97, Math.max(3, base + (rnd() * 2 - 1) * amp))
        );
      }
    }
    out.push(src[src.length - 1]);
    return out;
  }, [market.id, market.series]);

  /* ── TIMEFRAME CYCLE (founder 2026-08-17: "a small time interval selector
     that shows one timeframe at a time with a small arrow to cycle").
     Windows are slices of the SAME series — shorter frames show the most
     recent stretch of the exact data the All view draws, so no window can
     ever state odds the full chart does not. */
  const TIMEFRAMES = [
    { label: "5m", frac: 0.15 },
    { label: "15m", frac: 0.25 },
    { label: "30m", frac: 0.4 },
    { label: "4h", frac: 0.65 },
    { label: "1D", frac: 0.85 },
    { label: "All", frac: 1 },
  ] as const;
  const [tfIdx, setTfIdx] = useState(TIMEFRAMES.length - 1); // opens on All
  const tf = TIMEFRAMES[tfIdx];

  /* ── BOTH LINES START AT THE BOTTOM LEFT (founder 2026-08-17: "just like a
     normal token price chart — don't start them in the middle").
     A short eased lead-in ramps EACH line from 0 up to its own first value —
     yes to yes[0], no to (100 − yes[0]) — so the two rise together from the
     same corner and only then diverge. During the ramp the NO line is
     deliberately NOT the complement (the complement of 0 is 100, the top);
     past it, complement arithmetic resumes and the lines can never disagree.
     The ramp renders only on the All view: a windowed frame is mid-history,
     where a floor-start would claim the odds were once 0 at that moment. */
  /* Founder 2026-08-17 (round two): the ramp renders on EVERY timeframe —
     "they should consistently originate from the bottom left across all time
     ranges". The earlier build skipped it on windowed frames as a
     mid-history nicety; consistency of origin is the product's call and it
     wins. The ramp is a presentation lead-in, not data: past it, every drawn
     point is the series' own. */
  const { yesLine, noLine } = useMemo(() => {
    const win = Math.max(8, Math.ceil(dense.length * tf.frac));
    const core = dense.slice(-win);
    const RAMP = Math.max(4, Math.round(core.length * 0.08));
    const ease = (t: number) => 1 - Math.pow(1 - t, 2);
    const ramp = (to: number) =>
      Array.from({ length: RAMP }, (_, k) => ease(k / RAMP) * to);
    return {
      yesLine: [...ramp(core[0]), ...core],
      noLine: [...ramp(100 - core[0]), ...core.map((v) => 100 - v)],
    };
  }, [dense, tf.frac]);

  const n = yesLine.length;
  const PAD = 8;
  const xAt = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 0);
  const yAt = (pct: number) => PAD + ((100 - pct) / 100) * (100 - PAD * 2);
  const yesPts = yesLine.map((v, i) => `${xAt(i)},${yAt(v)}`).join(" ");
  const noPts = noLine.map((v, i) => `${xAt(i)},${yAt(v)}`).join(" ");
  const yesNow = yesLine[n - 1] ?? market.yesPct;
  return (
    /* ── THE DEX TOKEN CHART'S OWN LAYOUT, TWO LINES (founder 2026-08-17:
       "use that chart style almost to the exact"). Full-bleed: the chart IS
       the drawer band, exactly like the token detail — no sub-view header
       (the tab icons exit, the same way they exit a token chart). Where the
       token chart's top-left arrow sits, the MARKET's identity: its square
       rounded graphic with the question to its right. Where the token chart's
       MCap/Price/24h strip rides, the market's facts: creator · Yes · No ·
       Vol · Ends. */
    <div className="flex-1 min-h-0 flex flex-col" data-testid="market-bet-view">
      <div className="relative flex-1 min-h-0" data-testid="market-bet-chart">
        {/* right probability scale — the price scale's role */}
        {[100, 75, 50, 25, 0].map((v) => (
          <span
            key={v}
            className="pointer-events-none absolute right-1 -translate-y-1/2 text-[8.5px] font-semibold tabular-nums text-ink-600"
            style={{ top: `${PAD + ((100 - v) / 100) * (100 - PAD * 2)}%` }}
          >
            {v}
          </span>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-y-0 left-0 h-full"
          style={{ width: "calc(100% - 24px)" }}
          aria-hidden
        >
          <defs>
            <linearGradient id="mkt-yes-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="mkt-no-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb923c" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#fb923c" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[25, 50, 75].map((v) => {
            const y = PAD + ((100 - v) / 100) * (100 - PAD * 2);
            return (
              <line
                key={v}
                x1="0"
                x2="100"
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.05)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          <polygon points={`0,100 ${yesPts} 100,100`} fill="url(#mkt-yes-fill)" />
          <polygon points={`0,100 ${noPts} 100,100`} fill="url(#mkt-no-fill)" />
          <polyline
            points={yesPts}
            fill="none"
            stroke="#38bdf8"
            strokeWidth={1.8}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <polyline
            points={noPts}
            fill="none"
            stroke="#fb923c"
            strokeWidth={1.8}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        {/* ── TOP LEFT: THE MARKET'S IDENTITY, where the token chart parks its
            arrow group — square rounded graphic, question to its right. */}
        {/* graphic 26 → 30px, title 12.5 → 14.5px (founder: "+10–20%"). */}
        <div className="pointer-events-none absolute left-2 top-2 right-24 flex items-center gap-2">
          <span className="relative block h-[30px] w-[30px] shrink-0 overflow-hidden rounded-md bg-black">
            <MotifArt seed={market.id} hue={hue} motif={motif} />
          </span>
          <span className="min-w-0 truncate text-[14.5px] font-extrabold text-white/90">
            {market.question}
          </span>
        </div>
        {/* ── TIMEFRAME CHIP, top right — one frame at a time, the arrow
            cycles. Wears the chart controls' blended skin so it reads as part
            of the surface, exactly like the token chart's tools. */}
        <button
          type="button"
          onClick={() => setTfIdx((i) => (i + 1) % TIMEFRAMES.length)}
          aria-label={`Timeframe ${tf.label} — tap to cycle`}
          title="Cycle timeframe"
          data-testid="market-tf-cycle"
          className="absolute right-7 top-2 inline-flex h-6 items-center gap-1 rounded-lg bg-[#1d1d22]/90 border border-white/[0.07] px-2 text-[10px] font-extrabold uppercase tracking-wide text-ink-400 hover:text-white hover:border-white/20 transition"
        >
          {tf.label}
          <ChevronRight size={10} />
        </button>
        {/* current-probability tags riding the line ends */}
        <span
          className="absolute right-7 -translate-y-1/2 rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-sky-300"
          style={{ top: `${yAt(yesNow)}%` }}
        >
          YES {Math.round(yesNow)}%
        </span>
        <span
          className="absolute right-7 -translate-y-1/2 rounded-md bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-orange-300"
          style={{ top: `${yAt(100 - yesNow)}%` }}
        >
          NO {Math.round(100 - yesNow)}%
        </span>
        {/* bet marks — circles on the line the bet backed */}
        {marks.map((m, i) => (
          <span
            key={`${m.at}-${i}`}
            data-testid="bet-mark"
            data-side={m.side}
            role="img"
            aria-label={`${m.simulated && phone !== true ? "Sample bet" : "Bet"} — ${
              markSolUsd != null
                ? `$${String(Number((m.sol * markSolUsd).toFixed(2)))} on `
                : "on "
            }${m.side.toUpperCase()}`}
            className={cn(
              "absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border shadow-[0_0_0_2px_rgba(0,0,0,0.55)]",
              m.side === "yes"
                ? "bg-sky-400 border-sky-100/80"
                : "bg-orange-400 border-orange-100/80"
            )}
            style={{
              left: `calc((100% - 24px) - ${i * 8}px)`,
              top: `${yAt(m.side === "yes" ? yesNow : 100 - yesNow)}%`,
            }}
          />
        ))}
      </div>
      {/* ── BOTTOM STRIP — the token chart's metric band, in this market's
          terms: the CREATOR leads (founder: "use that area to display the
          creator of the market and prediction metrics"). */}
      <div
        className={cn(
          "shrink-0 flex items-center border-t border-white/5 py-2 tabular-nums",
          // Creator hidden (dock semi): the four metrics spread edge to edge
          // instead of huddling right of an empty slot.
          showCreator ? "justify-between px-3" : "justify-between px-5"
        )}
        data-testid="market-bet-strip"
      >
        {/* data-fx-creator: the purchase reward's creator-diamond target. */}
        {showCreator ? (
          <span
            className="inline-flex min-w-0 items-center gap-1.5"
            data-fx-creator
          >
            <CueAvatar name={market.creator} hue={hue} sizePx={18} />
            <span className="truncate text-[12px] font-extrabold text-green-300">
              @{market.creator}
            </span>
          </span>
        ) : null}
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Yes{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-sky-300">
            {Math.round(yesNow)}%
          </span>
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          No{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-orange-300">
            {Math.round(100 - yesNow)}%
          </span>
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Vol{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-white">
            {fmtCompactUsd(market.volumeUsd)}
          </span>
        </span>
        {!hideEnds && (
          <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            Ends{" "}
            <span className="ml-0.5 text-[12.5px] font-extrabold normal-case tracking-normal text-ink-200">
              {market.closesIn}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}

/* ── Add Liquidity (in-drawer) — pool stats + deposit pair + CTA ───────── */

function AddLiquidityView({
  pool,
  onBack,
}: {
  pool: DeckPool;
  onBack: () => void;
}) {
  const { launch, quote } = pool;
  const [amtA, setAmtA] = useState("");
  const [amtB, setAmtB] = useState("");
  // The real liquidity flow isn't wired into the room yet — the CTA says so
  // honestly instead of doing nothing (it previously had no onClick at all).
  const [notLive, setNotLive] = useState(false);
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Back header. */}
      <div className="shrink-0 flex items-center gap-2 px-2 pt-1 pb-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
        >
          <ChevronLeft size={18} />
        </button>
        {/* Identity line: the pool's own square-rounded art (the SAME
            MotifArt seed the bubble that opened this view paints, so the
            reader lands on the graphic they tapped) beside the pair. */}
        <span className="relative block h-[26px] w-[26px] shrink-0 overflow-hidden rounded-md bg-black">
          <MotifArt
            seed={`${launch.ticker}-pool`}
            hue={hueFor(`${launch.ticker}-pool`, 198)}
            motif={motifFor(`${launch.ticker}-pool`)}
          />
        </span>
        {/* 14 → 16px (founder 2026-08-17: "+15%"). */}
        <span className="min-w-0 flex-1 text-[16px] font-extrabold text-white truncate">
          ${launch.ticker} <span className="text-ink-500">/ {quote}</span>
        </span>
      </div>

      {/* ── STATS, ONE EYE LINE DOWN (founder 2026-08-17: "move TVL, APR and
          24h Volume down one eye line below the token pair, using nice
          thick/bold font"). Labels stay small caps; the FIGURES carry the
          weight. */}
      {/* Packed trio in ONE bubble (founder 2026-08-17: "closer together…
          a bubble/rounded background around those three metrics… a little
          more prominent"): the callout-family container, gap-5 instead of
          full-width justify-between, labels 9 → 10px and figures 13 → 15px. */}
      <div className="shrink-0 px-3 pb-2">
        <div
          data-testid="pool-stats-bubble"
          className="inline-flex items-center gap-5 rounded-xl border border-ink-800/70 bg-white/[0.03] px-3 py-1.5 tabular-nums"
        >
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
            TVL{" "}
            <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-white">
              {fmtCompactUsd(pool.tvlUsd)}
            </span>
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
            APR{" "}
            <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-green-300">
              {pool.aprPct}%
            </span>
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
            24h Vol{" "}
            <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-white">
              {fmtCompactUsd(pool.volume24hUsd)}
            </span>
          </span>
        </div>
      </div>

      {/* ── ONE SCREEN, NO SCROLL (founder 2026-08-17: "get everything on one
          screen without scrolling… feels disconnected from the main swap UI").
          The old body stacked a 3-up metric grid, a padded deposit box with
          22px inputs, a three-LINE summary card and a full-width h-12 footer
          CTA — taller than the drawer band, hence the parallax feel. Compress,
          don't drop: every fact it showed is still here, in the swap panel's
          own dense grammar. overflow-y-auto stays as an invisible safety valve
          for the short-column room, but the content now FITS (verified:
          scrollHeight === clientHeight at 1440×900). */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-2 space-y-1.5">
        {/* ── DEPOSIT PAIR, SIDE BY SIDE (founder 2026-08-17: "try placing
            the two token inputs side by side with a plus sign in the middle…
            more breathing room"). Halving the stack's height is what buys the
            air back: the boxes get py-2.5 again, the chip sits ABOVE its
            input so each half owns a clean column, and the + joins them on
            the shared centerline. */}
        <div className="rounded-2xl border border-ink-700 bg-ink-950 p-2.5">
          <div className="flex items-stretch gap-2">
            <div className="min-w-0 flex-1 rounded-xl bg-ink-900 border border-ink-800 px-3 py-2.5">
              {/* Rectangle-rounded, on-brand (founder 2026-08-17) — the pill
                  and its circular tile were the drawer's last rounded-full
                  holdouts on this screen. */}
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-ink-800 border border-ink-700 pl-1 pr-2.5 py-1">
                <span className="h-5 w-5 rounded-[3px] inline-flex items-center justify-center text-[10px] font-black bg-green-500/25 text-green-200">
                  {launch.emoji}
                </span>
                <span className="text-[12px] font-bold text-white">
                  {launch.ticker}
                </span>
              </span>
              <input
                value={amtA}
                onChange={(e) => setAmtA(e.target.value)}
                inputMode="decimal"
                placeholder="0.0"
                aria-label={`${launch.ticker} amount`}
                className="mt-1.5 w-full min-w-0 bg-transparent text-[19px] font-extrabold text-white tabular-nums focus:outline-none placeholder:text-ink-600"
              />
              <div className="mt-0.5 text-[9.5px] text-ink-500 truncate">
                Balance 0 {launch.ticker}
              </div>
            </div>
            <div className="shrink-0 self-center">
              <span className="h-6 w-6 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 text-ink-200 text-[13px] font-black leading-none">
                +
              </span>
            </div>
            <div className="min-w-0 flex-1 rounded-xl bg-ink-900 border border-ink-800 px-3 py-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-ink-800 border border-ink-700 pl-1 pr-2.5 py-1">
                <span className="h-5 w-5 rounded-[3px] inline-flex items-center justify-center text-[10px] font-black bg-violet-500/25 text-violet-200">
                  $
                </span>
                <span className="text-[12px] font-bold text-white">
                  USD{quote === "SOL" ? " · as SOL" : ""}
                </span>
              </span>
              <input
                value={amtB}
                onChange={(e) => setAmtB(e.target.value)}
                inputMode="decimal"
                placeholder="0.0"
                aria-label={`${quote} amount`}
                className="mt-1.5 w-full min-w-0 bg-transparent text-[19px] font-extrabold text-white tabular-nums focus:outline-none placeholder:text-ink-600"
              />
              <div className="mt-0.5 text-[9.5px] text-ink-500 truncate">
                Balance {quote === "SOL" ? "$52" : "$40"}
              </div>
            </div>
          </div>
        </div>

        {notLive && (
          <p
            role="status"
            className="px-1 text-center text-[12px] font-semibold text-rose-400"
          >
            Adding liquidity isn&apos;t available in rooms yet — no deposit was
            made.
          </p>
        )}

        {/* Summary + CTA on ONE line — the three-line summary card and the
            full-width footer band collapsed into it. The button is ~25% of
            the width it had (w-full ≈ 490 authored px → ~120), the house
            green recipe unchanged (founder: "much smaller… '+ Liquidity'"). */}
        <div className="flex items-center gap-2 pt-0.5">
          {/* One size up and the values in white (founder 2026-08-17: "make
              the fee tier text more legible"). */}
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-400 tabular-nums">
            Share <span className="font-extrabold text-white">~0.00%</span>
            <span className="mx-1.5 text-ink-600">·</span>
            LP <span className="font-extrabold text-white">—</span>
            <span className="mx-1.5 text-ink-600">·</span>
            <span className="font-extrabold text-white">{pool.feePct}%</span>{" "}
            LP fee
          </span>
          {/* No glyph (founder 2026-08-17: "remove the teardrop icon") —
              "+ Liquidity" keeps the +, which does the icon's whole job in a
              120px button. */}
          <button
            type="button"
            onClick={() => setNotLive(true)}
            data-testid="add-liquidity-cta"
            className="shrink-0 h-9 w-[120px] rounded-xl bg-green-500 text-black font-extrabold text-[12px] inline-flex items-center justify-center hover:bg-green-400 active:scale-[0.99] transition"
          >
            + Liquidity
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Detail view (in-drawer) — chart + metrics + Trade → Swap ─────────── */

function DetailView({
  subject,
  buyMarker,
}: {
  // Pools route to AddLiquidityView, so this view only handles token / market.
  subject: Exclude<Subject, { kind: "pool" }>;
  /** Opens the Swap tab. Fired ONLY by the market (prediction) detail's
   *  "Trade" footer, which passes null — the token detail has no CTA of any
   *  kind since 2026-08-14 (see the token branch below). */
  /** A CONFIRMED bolt buy against THIS token — pre-matched by the drawer. */
  buyMarker?: DeckBuyMarker[] | null;
  /* ⚠️ NO `chartOnly` PROP ANY MORE (founder 2026-08-14). It used to single
     out the bolt's route for the full-bleed, no-CTA chart. The token detail is
     now that layout on EVERY route, so the flag had exactly one possible value
     and is deleted instead of being left as an unreachable branch. */
}) {
  const isToken = subject.kind === "token";
  const series = isToken ? subject.launch.chartSeries : subject.market.series;
  /* Chart identity for the full ChartSurface (seed drives the synthetic
     OHLC/line exactly like the room's Chart mode) — PLUS the four metric
     fields ChartToken already carries.
     ⚠️ THOSE FOUR ARE WHAT DRESSES THE LINE CHART (founder 2026-08-13: "MCap in
     the top-left, and the three small metrics (Price, 24h Vol, Holders) in a
     neat strip along the bottom … applies to BOTH the default green line chart
     AND when switched to candles"). ChartSurface has carried that exact chrome
     for the room since 2026-08-07 — the MCap header and a Price / 24h Vol /
     Holders strip built from DockTokenChartCard's OWN exported StripStat and
     its own formatters (fmtUsdCompact / tv2FmtPrice / fmtCount) — and it was
     dormant here for one reason only: this object omitted the figures, so the
     `chart?.marketCapUsd != null` gate never opened. Supplying them is the
     whole fix; nothing about that chrome is rebuilt, re-styled or re-formatted
     locally, which is the instruction ("Do not build a new version").
     The same gate ALSO stands the chrome down on candles (`!cardActive`),
     where DockTokenChartCard prints the identical header + strip itself — so
     market cap renders exactly ONCE in either mode. */
  const chartToken: ChartToken | null = isToken
    ? {
        seed: subject.launch.mint,
        up: subject.launch.change24h >= 0,
        priceUsd: subject.launch.priceUsd,
        ticker: subject.launch.ticker,
        marketCapUsd: subject.launch.marketCapUsd,
        change24h: subject.launch.change24h,
        volumeUsd24h: subject.launch.volumeUsd24h,
        holders: subject.launch.holders,
      }
    : null;

  /* ── THE TICKER WATERMARK'S SYMBOL (founder 2026-08-15) ──────────────────
     "Add a low opacity ticker symbol (around 60% opacity) in the top right
      corner of both the green line chart and the candlestick chart, so users
      always know what token they are looking at."

     THE REAL SYMBOL OR NOTHING. It is read straight off the launch row this
     view is charting — the same object that feeds `chartToken` — so it can
     only ever name the token actually on screen. It is deliberately NOT taken
     from ChartSurface's `defaultTicker`, which falls back to the literal
     string "SIGMA" when no chart identity is supplied: a watermark whose whole
     job is "know what you are looking at" must never be able to print a
     placeholder over someone else's chart. An empty/blank ticker therefore
     renders NOTHING rather than a stand-in.

     A market (prediction) detail has no token and no ticker — null, and the
     block below never renders for it either way. */
  const watermarkTicker = isToken
    ? subject.launch.ticker.trim().toUpperCase() || null
    : null;

  /* ── WHERE THE PLOT ACTUALLY ENDS — MEASURED, NOT GUESSED ────────────────
     The buy marker has to sit on the NEWEST POINT OF THE TIME AXIS, which is
     the right edge of the plot. That edge is NOT at a fixed inset, because two
     different engines draw this chart and they reserve different widths for
     the price scale (measured at 1600×900, room scale 1×):

       line    → TradingViewCandles   plot ends 42px from this box's right
       candles → DockTokenChartCard   plot ends 58px from it

     The old marker hardcoded 40px. That is within 2px of correct on line and
     18px INSIDE the price scale on candles — i.e. on candles it floated past
     the last bar, on top of the axis labels, claiming a time the series does
     not contain. Since ChartSurface deliberately no longer tells anyone which
     way it is drawing (`onChartTypeChange` was removed on purpose), the honest
     way to get this right in both modes is to measure it.

     Both engines are lightweight-charts, and both lay out the same way: a WIDE
     plot canvas plus a NARROW price-scale canvas to its right. So the widest
     canvas in this box is the plot, and its right edge is the newest point.
     No chart internals are touched and no prop is threaded back out.

     Cheap and bounded: it only runs while something is actually anchored to
     that edge, the observers coalesce into ONE rAF (a single frame, never a
     loop), and the state write no-ops when the number has not moved.
     ResizeObserver catches the drawer/room resizing; MutationObserver catches
     the Line↔Candles swap, which mounts and unmounts whole canvases without
     changing this box's size. `40` stays as the pre-measurement default so the
     first paint is where the marker has always been rather than at the box
     edge.

     ⚠️ TWO CONSUMERS SINCE 2026-08-15, not one. The ticker watermark hangs off
     the SAME measured edge as the marker, for the same reason and with the
     same payoff: right-aligning it to the PLOT keeps it off the price-scale
     labels in both engines (42px of scale on line, 58px on candles), where a
     fixed inset from the box would have printed it over the topmost price on
     one mode or the other. So the gate is now "is anything anchored to the
     plot edge", not "is there a marker" — the effect still does nothing at all
     on a chart that has neither. */
  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const [plotInset, setPlotInset] = useState(40);
  /* ⚠️ NO LONGER "is there a marker". The mark that needed the plot's right
     edge is gone (it lives inside the engine now, pinned to the series), so the
     watermark is the only thing left anchored to that edge. */
  const needsPlotEdge = !!watermarkTicker;
  useEffect(() => {
    const box = chartBoxRef.current;
    if (!box || !needsPlotEdge) return;
    let frame = 0;
    let settle = 0;
    const measure = () => {
      const b = box.getBoundingClientRect();
      if (!b.width) return;
      let widest = 0;
      let plotRight = 0;
      box.querySelectorAll("canvas").forEach((c) => {
        const r = c.getBoundingClientRect();
        if (r.width > widest) {
          widest = r.width;
          plotRight = r.right;
        }
      });
      /* ⚠️ REJECT AN UNSETTLED ENGINE. Both engines mount their canvases
         before they size them, so a measurement taken in that window can find
         only the narrow price-scale canvas and mistake IT for the plot —
         observed once, and it parked the marker 6px from the box edge, i.e.
         further onto the axis than the hardcoded 40 it replaced. A real plot
         canvas is most of this box's width; anything under 40% is the chart
         mid-build, so keep the last good value and wait for the trailing
         re-measure below. */
      if (widest < b.width * 0.4) return;
      const next = Math.max(0, Math.round(b.right - plotRight));
      setPlotInset((prev) => (prev === next ? prev : next));
    };
    // Two shots per burst and no more: one on the next frame (the common
    // case) and one trailing, for the swap that is still laying itself out a
    // frame later. Both are one-shot handles — there is no polling loop here.
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
      if (settle) window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        settle = 0;
        measure();
      }, 300);
    };
    schedule();
    const ro = new ResizeObserver(schedule);
    ro.observe(box);
    const mo = new MutationObserver(schedule);
    mo.observe(box, { childList: true, subtree: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (settle) window.clearTimeout(settle);
      ro.disconnect();
      mo.disconnect();
    };
  }, [needsPlotEdge]);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* No back arrow — clicking the DEX (or any) tab returns to the bubbles. */}
      {subject.kind === "token" ? (
        // ONE layout for every route — a plain flex column, no scroller, no
        // footer. It used to fork: FULL BLEED took the whole region, while the
        // CTA route was an `overflow-y-auto` scroller with the chart pinned to
        // the visible height and a 206px stats grid parked below the fold
        // (measured: clientHeight 263 vs scrollHeight 469 at 1440×790).
        // That grid is gone — its Market cap / 24h / Price / 24h volume /
        // Holders cells are the very figures the chart now prints in its own
        // header and strip, and keeping both would have stated the same six
        // numbers twice through two different formatter sets. With nothing
        // left below the fold the scroller is dead weight, so both routes are
        // the same non-scrolling column and the chart takes the region.
        //
        // ── AND NOTHING BELOW IT (founder 2026-08-14) ─────────────────────
        // "When you open a token in the DEX drawer, there's a huge Buy button
        //  taking up space at the bottom. Remove that large Buy button
        //  completely. We'll handle buying through the lightning bolt in the
        //  bottom nav."
        // The `shrink-0` footer + 48px "Buy $TICKER" CTA — 69px measured at
        // 1440×790 — used to sit under this column on every route except the
        // bolt's. It is deleted for ALL of them, and the space is not
        // re-spent: this column is `flex-1 min-h-0`, so the chart simply grows
        // into it (109.8px → 178.8px, measured). No replacement control was
        // added — the founder deferred the small hover-corner buy control
        // explicitly ("If needed, we can add a small, subtle buy control
        // later … but for now just remove the giant button").
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Chart — the app's FULL ChartSurface: green line + grid + the same
              top-bar tools (drawing / indicators / chart type + timeframe) as
              the room's expanded chart view. Opens on the green line
              (initialChartType="line").
              `flex-1 min-h-0`: it takes the region's real height, whatever
              that is, and NO min-height floor, because a floor taller than the
              drawer is exactly what clipped the chart before. The old
              `h-full min-h-[200px]` measured the SAME 263px here at 1440×790
              (it was h-full of the scroller) but carried that 200px floor, so
              on a short viewport it could out-size its box again — and it only
              ever needed a fixed height to push the stats grid below the fold,
              which no longer exists.
              This is now the ONLY thing in the token detail, so it also
              inherits the 69px the Buy CTA's footer used to hold: measured
              109.8px → 178.8px at 1440×790 (2026-08-14).
              ── SYMMETRIC CUSHION, AND IT IS THE VIDEO PLAYER'S OWN NUMBER
                 (founder 2026-08-15) ─────────────────────────────────────────
              "The DEX drawer has uneven padding. The left side has proper
               cushion/margin, but the right side goes all the way to the edge
               of the screen. Make the left and right padding match so the
               chart has consistent cushion on both sides, matching the video
               player padding."

              This box was `pl-2.5` — 10px of LEFT padding and NO right padding
              at all — so the plot ran flush into the drawer's right edge while
              the left had a visible margin. Measured at 1440×790 before the
              change: padding-left 10px, padding-right 0px.

              THE REPLACEMENT VALUE IS NOT A GUESS AND NOT A NEW NUMBER. It is
              read off the room's video panel, the surface the founder named:
              ContentSlot's panel wrapper is `px-4 pt-3 shrink-0`, i.e. 16px
              each side (computed padding-left/right both 16px, measured live).
              `px-4` here is that same Tailwind token, so the chart's cushion
              and the video window's cushion are one decision in two files and
              cannot drift apart by a pixel. It pairs with the `rounded-xl`
              clipper below, which already borrows that same panel's 12px
              radius — the chart now matches the video player on BOTH the
              corner and the inset.

              WHAT THIS COSTS, STATED PLAINLY: the chart no longer lines up
              with the `+` icon in the toolbar row above it (that row is
              `px-2.5` = 10px), which is what the old `pl-2.5` was chosen for.
              The founder's brief supersedes that: the reference surface is the
              video player, not the toolbar, and symmetry was the actual
              complaint. The toolbar is deliberately NOT re-padded to match —
              that row is shared by every deck tab, and widening it would move
              the tab strip on all six.

              THE OVERLAYS DO NOT NEED RE-AIMING, BY CONSTRUCTION. The ticker
              watermark and the buy marker are absolutely positioned at
              `right: plotInset`, and an abspos child resolves `right` against
              this box's PADDING BOX — whose right edge is the border-box edge,
              the very edge `plotInset` is measured from (`b.right - plotRight`
              in the effect above). Adding right padding shrinks the plot
              canvas, the ResizeObserver re-measures, `plotInset` grows by the
              same 16px, and both overlays stay pinned to where the series
              actually ends. Verified after the change: plotInset 42 → 58 on
              line, watermark and marker still on the plot edge and off the
              price scale. Nothing vertical moved, so the marker's
              `calc(100% - 82px)` floor and the 43px stat strip are untouched.
              ── */}
          <div ref={chartBoxRef} className="relative px-4 flex-1 min-h-0">
            {/* ── ROUNDED OUTER EDGE (founder 2026-08-15) ────────────────────
                "Apply rounded corners to the outer edge of the chart container
                 to match the rounded style used on the video player."

                THE RADIUS IS THE VIDEO PLAYER'S OWN, NOT A GUESS: ContentSlot's
                panel — the room's video window — is `rounded-xl`, computed
                border-radius 12px (measured live at 1440×790). `rounded-xl`
                here is the same token, so the two can never drift apart.

                A CLIPPER, NOT AN INSET. This wrapper adds no padding, no
                margin, no border and no background; it is `h-full w-full` and
                its only job is to round the corners of whatever the surface
                paints, in BOTH engines at once (the green line chart's own
                #1d1d22 root and the dock card's opaque #151815 plate). That is
                the whole reason it is a wrapper rather than a radius on the
                card: the card is deliberately squared off INSIDE ChartSurface
                (`[&>*]:rounded-none`) so it reads as the chart surface itself
                rather than as a floating tile, and that stays exactly as it is.
                ⚠️ NO LONGER FULL-BLEED ON THE RIGHT (2026-08-15). This text
                used to read "the chart still meets the drawer's right and
                bottom edges"; the right half of that is now false, because the
                box gained the video player's `px-4` (see the symmetry note
                above). The chart meets the drawer's BOTTOM edge only, and sits
                16px in from both side edges. The radius is unaffected — this
                wrapper is still `h-full w-full` of whatever box it is given.

                WHAT THE CLIP CAN AND CANNOT REACH (measured at 1440×790):
                  · top-left     the collapse arrow's chip sits at 8,8 with its
                                 own rounded-lg, i.e. INSIDE the 12px arc —
                                 nothing of it is cut.
                  · bottom       the stat strip is 43px tall with 10.5px of
                                 padding under its glyphs, so at the corner
                                 columns the arc bites ~0.2px of empty padding
                                 and no text at all. Its `border-t` hairline is
                                 21px above the arc entirely.
                  · the marker + watermark are SIBLINGS of this wrapper, so the
                    clip cannot touch either; both are anchored to the plot's
                    right edge (42–58px in) and never approach a corner.
                Only the two chart canvases are actually clipped, and only in
                the ~12px corner squares — grid/axis pixels, no readout. */}
            <div className="h-full w-full overflow-hidden rounded-xl">
            {/* key by mint so switching tokens (incl. deep-links) remounts the
                chart on the new symbol instead of keeping the prior ticker. */}
            <ChartSurface
              key={subject.launch.mint}
              chart={chartToken}
              active
              // This session's fills on THIS mint, pinned to the series inside
              // the engine. Looked up by the mint on screen, so a fill against
              // one token can never draw on another's chart.
              tradeMarks={buyMarker ?? undefined}
              initialChartType="line"
              hideSearch
              scrollFriendly
              // ⚠️ `cornerControls` USED TO BE PASSED HERE AND IS GONE
              // (2026-08-15). NOTHING ABOUT THIS CHART CHANGED — the flag was
              // deleted from ChartSurface because the LIVE ROOM adopted this
              // chart's treatment wholesale (founder: "the room chart adopts
              // the drawer chart treatment … identical bottom metrics,
              // identical top-left collapsible arrow group"), so the three
              // things the flag switched are now simply how that surface draws:
              //   · collapse arrow 8px in, in the very top-left corner, not one
              //     eye line down (founder 2026-08-11) — and still dropping
              //     back to 42px on candles, where the trading card's own MCap
              //     header takes that corner;
              //   · the MCap header hung off the arrow's own row as its last
              //     child, so the tools slide it right when they open. Stacking
              //     it above was tried and is impossible here — 21px header +
              //     28px arrow + 23px strip did not fit the 78px this chart
              //     used to get at 1440×790, and the arrow landed on the strip;
              //   · the stat strip IN FLOW beneath the plot, 43px, `size="lg"`.
              // A flag with one caller and no dissenting caller is not a
              // choice; re-measured after the deletion, this chart is
              // unchanged to the pixel.
              // ── ALL THE CHART TOOLS LIVE INSIDE THE ARROW (founder
              // 2026-08-15, reverting the 08-15 corner-switcher pass) ─────────
              // "The chart switcher (line vs candles) and time range buttons
              //  got moved out of the collapsible arrow section. Put them back
              //  exactly how they were before: all the chart tools (switcher +
              //  time range) should be inside the collapsible arrow group in
              //  the top left, so they expand and collapse together."
              // So the ONLY thing in the corner is the collapse arrow, and the
              // chart type + timeframe are back in ONE `ChartTypeSelector`
              // dropdown inside the group the arrow expands — the shape they
              // have always had here (a listbox of Candles/Line plus the
              // tap-to-cycle timeframe row under a separator), not a toggle.
              //
              // The chart-type dropdown PORTALS out of this sheet (fixed,
              // z-[210]). It has to: the drawer SHELL is `overflow-hidden` and
              // the room frame clips everything, so an in-flow panel opening
              // off a 147px-tall chart is cut off by the shell. (It also used
              // to be covered from below by the Buy CTA's `shrink-0` footer —
              // elementFromPoint on the timeframe row returned the CTA — but
              // that footer is gone; the shell clip alone still requires this.)
              portalMenus
              // CANDLES → the Docking Station's own semi-expanded trading
              // card, mounted whole: its MCap/24h price header, its range
              // pills, its real chart canvas and its Price / 24h Vol / Holders
              // strip. THE ROW, not five formatted figures — the card resolves
              // its own series off the launch (founder 2026-08-11: reuse the
              // existing implementation, do not build a new version). LINE now
              // wears the SAME header + strip, from ChartSurface's own copy of
              // that chrome (the exported StripStat and the exact same
              // formatters) — see the chartToken note above.
              candleLaunch={subject.launch}
            />
            </div>

            {/* ── THE TICKER WATERMARK (founder 2026-08-15) ──────────────────
                "Add a low opacity ticker symbol (around 60% opacity) in the
                 top right corner of both the green line chart and the
                 candlestick chart, so users always know what token they are
                 looking at."

                A SIBLING OF ChartSurface, exactly like the buy marker below
                and for the identical reason: the surface no longer reports
                which way it is drawing, and this must read the same on the
                green line chart and on the dock card's candles. One element,
                mounted once, unaffected by the Line⇄Candles swap — not two
                copies inside two engines that could drift apart.

                WHAT IS ALREADY IN THAT CORNER — checked in both modes before
                choosing this spot, at 1440×790:
                  · LINE    nothing of ours. The ticker SEARCH row that owns
                            `right-2 top-2` inside ChartSurface renders empty
                            here (`hideSearch`), and the pin dot is not wired
                            on this mount at all. elementFromPoint at the
                            corner returns the chart CANVAS — i.e. the price
                            scale, whose topmost price label is drawn there.
                  · CANDLES the dock card's price-header row, whose right half
                            is empty because this mount passes `hideRangePills`
                            (the window moved to the top-left arrow tool in
                            2026-08-11). MCap is left-packed and, even shifted
                            right by the tool group, ends ~150px short of here.

                So the ONE thing it could ever have collided with is the price
                axis, and it doesn't: it is right-aligned to the PLOT's right
                edge (`plotInset`, the same measured edge the marker uses), so
                it stops where the drawn series stops and the scale's labels
                keep their column in both engines. `top-1.5` puts it on the
                chart's first eye line in both modes.

                pointer-events-none is load-bearing, not hygiene: this sits
                over a chart you can pan, scale and crosshair, and a watermark
                that ate a drag would be a worse bug than no watermark. Nothing
                here is interactive, so there is no control to cover.

                text-white/60 IS the "around 60% opacity" — alpha on the glyph
                colour itself rather than `opacity` on a box, so there is no
                new compositing layer over the canvas, and no plate, scrim or
                shadow comes with it. ── */}
            {watermarkTicker && (
              <span
                className="pointer-events-none absolute top-1.5 z-[64] select-none text-[13px] font-extrabold uppercase tracking-wide leading-none text-white/60"
                style={{ right: plotInset }}
                data-testid="deck-chart-ticker"
              >
                ${watermarkTicker}
              </span>
            )}

            {/* ── THE BUY MARKER (founder 2026-08-13) ────────────────────────
                "When the Quick Buy fires from the lightning bolt, place a
                 visible buy marker on the chart (a small circle with a
                 lightning bolt inside, green colored) exactly where the
                 purchase happened. This marker should stay visible on the
                 chart for as long as the chart is open. Remove the current
                 'sample' or demo text that appears — just show the clean
                 marker."

                So: ONE 16px green disc with a filled ⚡ inside, and NOTHING
                else. What used to hang here and is deliberately gone — the
                "+0.5 SOL" pill, the amber SAMPLE badge, the "Sample fill ·
                nothing charged" / "Your buy · sig…" caption and the dashed
                time hairline. It is the same mark in both cases, per the
                founder's instruction; see below for what still tells the two
                apart, because that did NOT move here.

                ⚠️ PLACED BY TIME, NOT BY PRICE — the same rule
                HostTradeBubbles carries over the room chart, and the reason
                is factual, not stylistic: neither `dex.swap` nor `sigma.buy`
                returns a fill price, so there is no price to place it at. x
                is the purchase's column on the TIME axis — the newest point
                of the drawn series, i.e. the right edge of the PLOT, measured
                per engine (see plotInset above); y is a FIXED BAND and means
                nothing at all. This overlay sits OUTSIDE both chart engines —
                TradingViewCandles on line, DockTokenChartCard on candles —
                and has no handle on
                either price scale, so it cannot read the series value back
                either. It marks WHEN, and claims nothing about the candle it
                filled at; a vertical position derived from an invented price
                would be a fabricated fill drawn onto a trading chart.

                Rendered as a SIBLING of ChartSurface, so it is untouched by
                the surface's internal Line↔Candles state and draws identically
                in both modes. Non-interactive, so it can never eat a
                pan/scroll/crosshair over the chart. The honest description
                still exists for assistive tech via aria-label — that is not
                visible chrome, so it does not re-introduce what was removed.
                ── */}
            {/* ⚠️ THE FIXED-BAND MARKER THAT LIVED HERE IS DELETED
                (founder 2026-08-16: "show the trade directly on the chart line,
                not floating next to it").

                It was pinned to the plot's RIGHT EDGE at `min(58%, calc(100% -
                82px))` — a band, not a price — and its own doc conceded it
                "claims nothing about the candle it filled at". It sat OUT HERE
                because this component has no access to the chart's price scale.

                The mark now lives INSIDE the engine, where the scale is, and is
                pinned to the series: x from the fill's time, y from the value
                the chart was drawing then. See ChartTradeMark in
                TradingViewCandles.tsx. Leaving this block in place would draw a
                second, meaningless mark for the same fill. */}

            {/* ── EVERY BESPOKE READOUT THAT USED TO SIT ON THIS CHART IS GONE
                (founder 2026-08-13: "Remove all the messy metrics and UI that
                are currently cluttering the bottom of the chart. Make the chart
                look clean and full.") Four things were deleted here, and the
                fact each carried is either on the chart's own chrome now or one
                tap back on the card that opened this view:

                  · top-RIGHT MC + 24h chip  → the MCap header, top-LEFT, in
                    BOTH modes. That chip existed only because the line chart
                    had no header; it was already `hidden` on candles to stop
                    market cap printing twice, and with the line chart now
                    carrying the same header it would have printed twice in the
                    OTHER mode instead. One readout, one corner, one mode-
                    independent position.
                  · bottom-LEFT four-cell rail (Price / 24h vol / Holders /
                    Bonding) → the Price / 24h Vol / Holders strip along the
                    bottom, in BOTH modes.
                  · candles-only Bonding chip, top-right → the founder's list is
                    MCap + those three, and the two modes must look the same;
                    bonding is still on the cue card you tapped to get here (the
                    CueLcd on its MC eyeline) and in the pool/presale views.
                  · the 206px below-the-fold Metric grid the old CTA layout
                    carried → all six of its cells are now either on the chart
                    or, for Bonding, on that card.

                Formatting is no longer done twice, either: the surviving chrome
                is ChartSurface's, which formats through fmtUsdCompact /
                tv2FmtPrice / fmtCount — the dock card's OWN helpers — so line
                and candles cannot disagree about a figure. The drawer's local
                fmtCompactUsd / fmtPrice / fmtPct stay for the list rows, pool
                and prediction views that still use them. ── */}
          </div>
        </div>
      ) : (
        // Market (prediction) — a simple green probability line + its metrics,
        // and the ONLY detail that still carries a footer CTA.
        <>
          <div className="flex-1 min-h-0 overflow-y-auto px-3 pt-1.5 pb-3 space-y-3">
            <LaunchMiniChart
              mint={subject.market.id}
              series={series}
              height={176}
            />
            <div className="grid grid-cols-2 gap-2">
              <Metric
                label="Yes"
                value={`${subject.market.yesPct}%`}
                tone="green"
                big
              />
              <Metric
                label="No"
                value={`${100 - subject.market.yesPct}%`}
                tone="rose"
                big
              />
              <Metric
                label="Volume"
                value={fmtCompactUsd(subject.market.volumeUsd)}
              />
              <Metric label="Closes in" value={subject.market.closesIn} />
            </div>
          </div>

          {/* ⚠️ THE "TRADE" FOOTER IS GONE (founder 2026-08-16). It was
              goSwap's only surviving caller, and goSwap opened the Swap tab —
              which no longer exists ("remove the swap feature entirely since
              users can swap in the Trenches tab"). It was never a money path:
              it landed on SwapPanel, whose own button answered "Swaps aren't
              available in rooms yet — no trade was made." Buying from this
              surface is the bottom bar's ⚡ bolt. */}
        </>
      )}
    </div>
  );
}

/* ⚠️ The private `ChartStat` cell is GONE (2026-08-13). It was a local
   approximation of DockTokenChartCard's stat cell, drawn on a blurred plate
   over the full-bleed chart. The chart now renders the card's ACTUAL exported
   StripStat, so a second cell component that merely resembled it was the exact
   "do not build a new version" duplication this pass removes. */

function Metric({
  label,
  value,
  big,
  tone,
}: {
  label: string;
  value: string;
  big?: boolean;
  tone?: "green" | "rose";
}) {
  return (
    <div className="rounded-xl border border-ink-800 bg-ink-950 px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "font-extrabold tabular-nums leading-tight mt-0.5",
          big ? "text-[18px]" : "text-[14px]",
          tone === "green"
            ? "text-green-400"
            : tone === "rose"
              ? "text-rose-400"
              : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

/* ⚠️ SwapPanel IS DELETED (founder 2026-08-16): "remove the swap feature
   entirely since users can swap in the Trenches tab." It was drawer-local and
   had exactly one mount (the retired `swap` tab), so nothing outside this file
   changed. (Unrelated to src/components/launchpad/SwapPanel.tsx, which still
   exists and is used by LiquiditySection.) NOT to be confused with
   SimpleSwapPanel — a different component, the app's real trade ticket, and
   untouched.

   ⚠️ CORRECTED 2026-08-29: this note used to say SimpleSwapPanel was "still
   mounted by LaunchDexDrawer". It is not. LaunchDexDrawer is imported by
   NOTHING, and neither is FullSwapModal — both import SimpleSwapPanel and
   neither renders. SharedLaunchRightRail imports it too and is likewise no
   longer mounted (LaunchpadPageLayout only ever calls setRightRail(null)); only
   its BondingCurveRow / AthBar / ChartTimeframeCycle helpers are still used.
   The ONE live import site is ModalRightColumn.tsx, which mounts it in all
   three of LaunchDetailModal's view-mode rails. Re-grep before citing any of
   those three files as a live trade surface. */

/* ── Diamond Marketplace (in-drawer) — real demo NFTs + real buy flow ──────
   Opened by the ◆ icon. Renders the REAL demoDiamondMarket() collectibles as a
   2-wide grid of NFT cards (art + metrics + a Buy button BELOW each). Buy swaps
   the drawer body to an in-drawer confirmation SCREEN for that NFT (NOT a
   full-screen modal) whose confirm runs the REAL purchase execution
   (useDiamondAccount().buy → demo branch = local SOL debit + mark owned). The
   whole thing is wrapped in its own DiamondAccountProvider (onchainLive=false),
   which useDiamondAccount requires, so no wallet / RPC / env is touched. */
function DiamondsPanel({
  onMenu,
  onTarget,
  fireNonce,
}: {
  onMenu: (rect: DOMRect, bundle: DiamondBundleVM) => void;
  onTarget?: (bundle: DiamondBundleVM | null) => void;
  fireNonce?: number;
}) {
  const { diamondLive } = useDeckFixtures();
  // No fixture inventory outside a demo room: say so instead of an empty grid
  // under a $0.00 floor and "0 listings".
  if (!diamondLive) {
    return (
      <div className="pt-8 px-6 text-center text-[12px] text-ink-500">
        Diamond listings aren&apos;t available in rooms yet.
      </div>
    );
  }
  return (
    <DiamondAccountProvider
      initialSolBalance={deckDiamondMarket(diamondLive).solBalance}
      onchainLive={false}
    >
      <DiamondsMarket onMenu={onMenu} onTarget={onTarget} fireNonce={fireNonce} />
    </DiamondAccountProvider>
  );
}

/* ── The Vault (in-drawer) — the REAL scanner ──────────────────────────────
   Opened by the VAULT button that takes the search field's vacated slot.

   This is NOT a second vault. It mounts the SAME <DiamondVault/> component the
   /diamonds "The Vault" tab mounts, wired by the SAME useVaultScan hook — one
   copy of the scan fetch, the optimistic debit + restore, the server-quoted
   price/tier and the error copy. Pressing ACTIVATE therefore issues the real
   POST /api/diamonds/vault/scan: server-side RNG, a real Green Diamond debit,
   the dispenser hot wallet and signature-confirmed cNFT delivery. Nothing here
   can decide an outcome, and there is no demo/preview branch — if the request
   fails (signed out in the no-auth preview, no wallet, rate limited…) the scan
   promise REJECTS and DiamondVault shows its own "Scan Interrupted" panel. A
   reveal the server did not authorise is impossible by construction.

   After a win, DiamondVault's own result screen renders — the tier reveal plus
   Scan again / List / Share / Post, exactly as on /diamonds. List opens the
   real DiamondListModal pre-selected to the won tier (both portal to
   document.body, so neither is clipped by the drawer).

   BALANCE: read from the existing GET /api/me (useWalletMe). A 401 leaves it
   UNKNOWN — `balanceKnown={false}` — so the scanner never renders a balance it
   cannot see as zero, and the endpoint stays the only gate. */
function DeckVaultPanel({
  onBusyChange,
}: {
  /** Fired true for the whole life of a scan request. The header uses it to
   *  lock the VAULT and ◆ toggles — see the guard where they render. */
  onBusyChange: (busy: boolean) => void;
}) {
  // `true`: the panel only mounts once the user has tapped VAULT, so the one
  // lazy /api/me read is already gated by that.
  const me = useWalletMe(true);
  const vault = useVaultScan();
  const { setBalance, scan } = vault;
  // Seed the balance once /api/me answers. Signed out → `me` stays null and the
  // balance stays unknown.
  useEffect(() => {
    if (me) setBalance(me.greenDiamonds);
  }, [me, setBalance]);

  // ⚠️ MONEY-ADJACENT GUARD. The scan POST spends real Green Diamonds and
  // delivers a real cNFT; the reveal animation runs for ~10s AFTER the request
  // is already in flight. Leaving VAULT / ◆ live during that window let a tap
  // unmount this panel mid-scan — the user is charged and the NFT is delivered,
  // but the reveal is discarded and they never learn they won. So the scan
  // reports its in-flight window upward and the toggles lock for its duration.
  const rewards = useDiamondRewards();
  const panelRef = useRef<HTMLDivElement>(null);
  const guardedScan = useCallback(
    async (nonce: string) => {
      onBusyChange(true);
      try {
        const result = await scan(nonce);
        /* Founder 2026-08-17: the Vault joins the drawer-wide purchase
           reward. Fired on a RESOLVED scan — a win delivers a diamond cNFT,
           so a diamond flying to the user's counter is the honest receipt.
           Origin = the vault chamber itself (the panel's center); no creator
           leg — the Vault has no counterparty on screen. The reveal's own
           DiamondExplosion below still runs; this adds the counter trickle
           the other tabs have. A rejected scan (signed out, no balance,
           rate-limited) throws past this line and celebrates nothing. */
        const box = panelRef.current?.getBoundingClientRect();
        if (box) {
          rewards?.rewardFromHeart({
            heartRect: new DOMRect(
              box.left + box.width / 2 - 8,
              box.top + box.height / 2 - 8,
              16,
              16
            ),
            diamondRect: null,
            creatorRect: null,
            amount: 1,
            glyph: "none",
          });
        }
        return result;
      } finally {
        onBusyChange(false);
      }
    },
    [scan, onBusyChange, rewards]
  );
  // Never strand the lock if the panel unmounts some other way.
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  return (
    // SCROLL, NEVER CLIP. DiamondVault's compact wrapper carries a hard floor
    // (`min-h-[91px]` — footer 45 + chamber border 2 + gap 8 + odds strip 36), the
    // height below which the Vault cannot shed anything else without losing a
    // control. This panel is `flex-1 min-h-0` inside a drawer that DOES go shorter
    // than that: on a <700px-tall window the whole drawer collapses (measured at
    // 1280×640: drawer root 102.8px, this panel 40.8px) and every view inside it is
    // squeezed the same way — a room-layout problem, not a Vault one. Without an
    // overflow rule the deficit lands on the vault's shrink-0 footer and the
    // chamber's own `overflow-hidden` deletes it, buttons and all. With it the panel
    // simply scrolls and every control stays reachable.
    //   · `overflow-y-auto` — no scrollbar at or above the floor (at 1280×720 the
    //     panel is 114.4px against 91 + 14px of padding = 105, so scrollHeight ===
    //     clientHeight and nothing changes visually).
    //   · `overscroll-contain` — a scroll that reaches this panel's end must not
    //     chain out to the drawer / the room behind it.
    <div
      ref={panelRef}
      className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain px-3 pt-1.5 pb-2"
    >
      <DiamondVault
        compact
        balance={vault.balance ?? 0}
        balanceKnown={vault.balance !== null}
        cost={vault.cost}
        costTierLabel={vault.costTierLabel}
        onScan={guardedScan}
        onResult={vault.handleResult}
        onSell={vault.openList}
      />
      <DiamondListModal
        open={vault.listOpen}
        defaultTier={vault.listTier}
        defaultAssetId={vault.listAssetId}
        onClose={vault.closeList}
      />
      <DiamondExplosion
        trigger={vault.burst.trigger}
        colorRgb={vault.burst.colorRgb}
        intensity={vault.burst.intensity}
      />
    </div>
  );
}

function DiamondsMarket({
  onMenu,
  onTarget,
  fireNonce,
}: {
  onMenu: (rect: DOMRect, bundle: DiamondBundleVM) => void;
  onTarget?: (bundle: DiamondBundleVM | null) => void;
  fireNonce?: number;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: dmSolUsd } = useSolUsd();
  const { diamondLive } = useDeckFixtures();
  const market = deckDiamondMarket(diamondLive);
  const { spendFor, isOwned, buy } = useDiamondAccount();
  const [buyTarget, setBuyTarget] = useState<DiamondBundleVM | null>(null);
  /* Report the open diamond up as the bolt's subject — and null it on back
     and on unmount, so the room's arm dies with the chart it was for. */
  const onTargetRef = useRef(onTarget);
  onTargetRef.current = onTarget;
  useEffect(() => {
    onTargetRef.current?.(buyTarget);
    return () => onTargetRef.current?.(null);
  }, [buyTarget]);

  // Buy → an in-drawer confirmation SCREEN for that NFT (replaces the grid,
  // stays inside the same drawer — no full-screen modal / body portal).
  if (buyTarget) {
    return (
      /* Founder 2026-08-17: Buy lands on the tier-floor CHART, not the old
         confirm screen — DiamondBuyView survives unmounted for reference. */
      <DiamondChartView
        key={buyTarget.id}
        bundle={buyTarget}
        spend={spendFor(buyTarget)}
        onConfirm={() => buy(buyTarget)}
        onBack={() => setBuyTarget(null)}
        fireNonce={fireNonce}
        // A completed purchase retires the bolt subject — an armed bolt is
        // one tap from spending, and there is nothing left to spend on.
        onPurchased={() => onTargetRef.current?.(null)}
      />
    );
  }

  const rows = chunk2(market.bundles);
  const s = market.stats;
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Slim market stats — ONE compact line so it doesn't push the NFT cards
          down (the taller 3-tile header was cropping the cards' Buy area). */}
      <div className="shrink-0 flex items-center justify-center gap-2 px-3 pt-2 pb-1.5 text-[11px] tabular-nums">
        <span className="text-ink-400">
          Floor{" "}
          <span className="font-bold text-white">
            {dmSolUsd != null ? `$${(s.floorSol * dmSolUsd).toFixed(2)}` : "—"}
          </span>
        </span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">
          Vol{" "}
          <span className="font-bold text-green-300">
            {dmSolUsd != null && s.volume24hSol != null ? `$${(s.volume24hSol * dmSolUsd).toFixed(2)}` : "—"}
          </span>
        </span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">
          <span className="font-bold text-white">
            {s.listings.toLocaleString()}
          </span>{" "}
          listings
        </span>
      </div>
      {/* NFT grid — 2-wide snap scroll. Each card is the collectible's real tier
          video; its metrics + Buy button reveal ON HOVER (overlaid on the card,
          not below it), so nothing gets cut off. */}
      <div className="flex-1 min-h-0 overflow-y-auto snap-y snap-mandatory scroll-pt-2 px-3 pt-1 pb-4">
        {rows.map((pair, i) => (
          <div
            key={i}
            className="snap-start snap-always grid grid-cols-2 gap-1.5 pb-1.5"
          >
            {pair.map((b) => (
              <NftCard
                key={b.id}
                bundle={b}
                owned={isOwned(b.id, b.seller.wallet)}
                onBuy={() => setBuyTarget(b)}
                onMenu={(rect) => onMenu(rect, b)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* In-drawer purchase confirmation for ONE collectible — replaces the grid while
   buying. Mirrors DiamondBuyModal's logic (SOL price breakdown, 10% fee split,
   affordability gate, confirm → busy → success) but rendered as a drawer
   sub-view (back header + scroll body + bottom CTA), so the flow never leaves
   the drawer. Confirm runs the REAL purchase execution passed in from the
   provider; on success it marks the piece owned (grid card reads "Owned"). */
/* ── Diamond floor chart (founder 2026-08-17) — Buy on a diamond NFT opens
   THIS instead of the confirm screen: the prediction chart's exact grammar,
   three lines for the three tier floors.

   ⚠️ THE ENDPOINTS ARE REAL, THE HISTORY IS DEMO FICTION. Each line ends at
   its tier's CURRENT floor — min(ask) over the live bundle list, the same
   figure the market header prints — and the walk up to it is a seeded
   xorshift (deterministic per tier, never Math.random). Rising from the
   bottom left is the founder's spec, same as the market chart's ramp.

   ⚠️ LOG-SCALED Y, and it has to be. Gold's floor (~35 ◎) is ~25× green's
   (~1.4 ◎); on a linear scale two of the three lines would be a flatline on
   the floor of the plot. log1p keeps all three legible while the stacked
   right-side tags state the REAL SOL figures. */
export function DiamondChartView({
  bundle,
  spend,
  onConfirm,
  onBack,
  fireNonce,
  onPurchased,
  hideSeller = false,
}: {
  bundle: DiamondBundleVM;
  spend: {
    solBalance: number;
    walletConnected: boolean;
    balanceLoading: boolean;
    feeBufferSol: number;
  };
  onConfirm: () => void | Promise<void>;
  onBack: () => void;
  /** Room bolt tap counter — each increment executes THIS diamond's buy. */
  fireNonce?: number;
  onPurchased?: () => void;
  /** Founder 2026-08-24 (the semi modals' diamond drawer): its NEW header
   *  already carries the seller identity, so the chart's own top-left
   *  avatar+@handle overlay ducks out. The purchase reward's creator
   *  flight simply skips when the overlay is hidden. Default false —
   *  the live room keeps the overlay (it has no header). */
  hideSeller?: boolean;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: dcSolUsd } = useSolUsd();
  // The fixture inventory's floors and stats only where fixtures show (a demo
  // room, or the viewer's switch outside one); otherwise no tier lines are
  // drawn and the stats read "—".
  const { diamondLive } = useDeckFixtures();
  const market = deckDiamondMarket(diamondLive);
  void onBack; // exits ride the ◆ / tab icons, the chart views' way out
  const seller = bundle.seller;
  const price = bundle.priceSol;
  const needed = price + spend.feeBufferSol;
  const balanceKnown = spend.walletConnected && !spend.balanceLoading;
  const canAfford = balanceKnown && spend.solBalance >= needed;
  const [purchased, setPurchased] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rewards = useDiamondRewards();
  const buyBtnRef = useRef<HTMLButtonElement>(null);
  const sellerRef = useRef<HTMLDivElement>(null);
  const confirm = async () => {
    if (!canAfford || purchased || busy) return;
    setError(null);
    setBusy(true);
    try {
      await onConfirm();
      setPurchased(true);
      /* The drawer-wide purchase reward (founder 2026-08-17): explosion at
         the control that spent — the room's bolt when it fired, else this
         strip's own Buy — one diamond to the user's counter, one to the
         seller identity top-left. Fired HERE, on confirmed success, so both
         trigger paths (strip tap and bolt nonce) celebrate once and a failed
         purchase never celebrates at all. */
      const boltEl = document.querySelector('[data-testid="liveroom-bolt"]');
      const heartRect =
        (boltEl ?? buyBtnRef.current)?.getBoundingClientRect() ?? null;
      if (heartRect) {
        rewards?.rewardFromHeart({
          heartRect,
          diamondRect: null,
          // A hidden overlay measures 0×0 at the origin — skip the leg
          // rather than fly a diamond to the viewport corner.
          creatorRect: hideSeller
            ? null
            : sellerRef.current?.getBoundingClientRect() ?? null,
          amount: 1,
          glyph: "none",
        });
      }
      onPurchased?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Purchase failed.");
    } finally {
      setBusy(false);
    }
  };

  /* The room's armed bolt fired — run the SAME confirm the strip button
     runs. Skips the mount value so opening the chart never buys by itself;
     confirm()'s own guards (afford/purchased/busy) still apply. */
  const lastNonce = useRef(fireNonce ?? 0);
  useEffect(() => {
    if (fireNonce == null || fireNonce === lastNonce.current) return;
    lastNonce.current = fireNonce;
    void confirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fireNonce]);

  /* Current floor per tier — min ask over the LIVE bundle list. A tier with
     no listings draws no line rather than a fabricated floor. */
  const floors = useMemo(() => {
    const out: { tier: DiamondTier; floor: number }[] = [];
    for (const tier of ["green", "gold", "blue"] as DiamondTier[]) {
      const asks = market.bundles
        .filter((b) => b.tier === tier)
        .map((b) => b.priceSol);
      if (asks.length > 0) out.push({ tier, floor: Math.min(...asks) });
    }
    return out;
  }, [market]);
  const maxFloor = Math.max(...floors.map((f) => f.floor), 1);

  const PAD = 8;
  const N = 64;
  const logY = (v: number) =>
    PAD + (1 - Math.log1p(v) / Math.log1p(maxFloor)) * (100 - PAD * 2);
  const lines = useMemo(
    () =>
      floors.map(({ tier, floor }) => {
        let x = 0;
        for (const ch of `dfloor-${tier}`) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
        x = x || 1;
        const rnd = () => {
          x ^= x << 13;
          x ^= x >>> 17;
          x ^= x << 5;
          x >>>= 0;
          return x / 0xffffffff;
        };
        const ease = (t: number) => 1 - Math.pow(1 - t, 2.2);
        const vals = Array.from({ length: N }, (_, i) => {
          const t = i / (N - 1);
          const base = floor * ease(t);
          const amp = Math.sin(Math.PI * t) * floor * 0.06;
          return Math.max(0, Math.min(floor * 1.04, base + (rnd() * 2 - 1) * amp));
        });
        vals[N - 1] = floor; // the endpoint is the REAL figure, exactly
        const pts = vals
          .map((v, i) => `${(i / (N - 1)) * 100},${logY(v)}`)
          .join(" ");
        return { tier, floor, pts };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [floors, maxFloor]
  );
  const strokeFor = (tier: DiamondTier) => `rgb(${TIERS[tier].rgb})`;
  const s = diamondLive ? market.stats : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="diamond-chart-view">
      <div className="relative flex-1 min-h-0" data-testid="diamond-floor-chart">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-y-0 left-0 h-full"
          style={{ width: "calc(100% - 76px)" }}
          aria-hidden
        >
          {[25, 50, 75].map((v) => (
            <line
              key={v}
              x1="0"
              x2="100"
              y1={v}
              y2={v}
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {lines.map((l) => (
            <polyline
              key={l.tier}
              points={l.pts}
              fill="none"
              stroke={strokeFor(l.tier)}
              strokeWidth={1.8}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
        </svg>
        {/* ── TOP LEFT: the SELLER's identity (founder: "creator's graphic +
            their @handle to the right of it"). Real avatar when the listing
            carries one; the seeded lettered tile otherwise — never a broken
            image. */}
        <div
          ref={sellerRef}
          className={cn(
            "pointer-events-none absolute left-2 top-2 right-28 flex items-center gap-2",
            hideSeller && "hidden"
          )}
          data-fx-creator
        >
          {seller.avatarUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={seller.avatarUrl}
              alt=""
              aria-hidden
              className="h-[30px] w-[30px] shrink-0 rounded-md object-cover bg-ink-900"
            />
          ) : (
            <CueAvatar name={seller.username} hue={45} sizePx={30} />
          )}
          <span className="min-w-0 truncate text-[14.5px] font-extrabold text-white/90">
            @{seller.username}
          </span>
        </div>
        {/* ── RIGHT: stacked tier floors, each tag riding its line's end. */}
        <div className="absolute inset-y-0 right-1.5 flex w-[68px] flex-col items-end pointer-events-none">
          {lines.map((l) => (
            <span
              key={l.tier}
              data-testid={`floor-tag-${l.tier}`}
              className="absolute right-0 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums"
              style={{
                top: `${logY(l.floor)}%`,
                color: `rgb(${TIERS[l.tier].rgb})`,
                background: `rgba(${TIERS[l.tier].rgb},0.15)`,
              }}
            >
              {TIERS[l.tier].short}{" "}
              {dcSolUsd != null ? `$${(l.floor * dcSolUsd).toFixed(0)}` : "—"}
            </span>
          ))}
        </div>
      </div>
      {error && (
        <p role="status" className="shrink-0 px-3 pb-1 text-center text-[11.5px] font-semibold text-rose-400">
          {error}
        </p>
      )}
      {/* ── BOTTOM STRIP — the prediction chart's metric band: this NFT's
          facts + a compact Buy that runs the SAME confirm the old screen ran
          (affordability-gated, honest error line above). */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 border-t border-white/5 px-3 py-2 tabular-nums"
        data-testid="diamond-chart-strip"
      >
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          {TIERS[bundle.tier].short} {serialTag(bundle.serial)}{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal" style={{ color: `rgb(${TIERS[bundle.tier].rgb})` }}>
            {dcSolUsd != null ? `$${(price * dcSolUsd).toFixed(2)}` : "—"}
          </span>
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          24h Vol{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-white">
            {s && dcSolUsd != null && s.volume24hSol != null ? `$${(s.volume24hSol * dcSolUsd).toFixed(0)}` : "—"}
          </span>
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Listings{" "}
          <span className="ml-0.5 text-[15px] font-extrabold normal-case tracking-normal text-white">
            {s ? s.listings : "—"}
          </span>
        </span>
        <button
          ref={buyBtnRef}
          type="button"
          onClick={confirm}
          disabled={!canAfford || purchased || busy}
          data-testid="diamond-chart-buy"
          className={cn(
            "shrink-0 h-9 w-[120px] rounded-xl text-[12px] font-extrabold inline-flex items-center justify-center transition",
            purchased
              ? "bg-ink-800 text-green-300"
              : canAfford && !busy
                ? "bg-green-500 text-black hover:bg-green-400 active:scale-[0.99]"
                : "bg-ink-800 text-ink-500 cursor-not-allowed"
          )}
        >
          {purchased
            ? "Owned ✓"
            : busy
              ? "Buying…"
              : dcSolUsd != null
                ? `Buy · $${(price * dcSolUsd).toFixed(2)}`
                : "Buy"}
        </button>
      </div>
    </div>
  );
}

function DiamondBuyView({
  bundle,
  spend,
  onConfirm,
  onBack,
}: {
  bundle: DiamondBundleVM;
  spend: {
    solBalance: number;
    walletConnected: boolean;
    balanceLoading: boolean;
    feeBufferSol: number;
  };
  onConfirm: () => void | Promise<void>;
  onBack: () => void;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: dbSolUsd } = useSolUsd();
  const t = TIERS[bundle.tier];
  const rgb = `rgb(${t.rgb})`;
  const price = bundle.priceSol;
  const fee = platformFee(price);
  const sellerGets = sellerProceeds(price);
  const needed = price + spend.feeBufferSol;
  const balanceKnown = spend.walletConnected && !spend.balanceLoading;
  const canAfford = balanceKnown && spend.solBalance >= needed;

  const [purchased, setPurchased] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    if (!canAfford || purchased || busy) return;
    setError(null);
    setBusy(true);
    try {
      await onConfirm();
      setPurchased(true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Purchase failed. Please try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Back header. */}
      <div className="shrink-0 flex items-center gap-2 px-2 pt-1 pb-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-extrabold text-white truncate leading-tight">
            {purchased ? "Purchased" : "Confirm purchase"}
          </div>
          <div className="text-[11px] text-ink-400 truncate leading-tight">
            {t.label} · {serialTag(bundle.serial)}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-3">
        {/* Collectible art. */}
        <div className="flex flex-col items-center pt-1">
          <div
            className="relative grid h-[104px] w-[104px] place-items-center overflow-hidden rounded-2xl"
            style={{
              background: t.cardBg,
              boxShadow: `inset 0 0 24px ${rgb}22`,
            }}
          >
            {/* The collectible's real tier NFT video (gem fallback). */}
            <TierDiamondVideo tier={t} gemSize={60} />
            {purchased && (
              <span
                className="absolute -bottom-1 -right-1 grid h-8 w-8 place-items-center rounded-full text-black ring-4 ring-ink-900"
                style={{ background: rgb }}
              >
                <Check size={16} strokeWidth={3} />
              </span>
            )}
          </div>
          <div className="mt-2.5 text-center">
            <div className="text-[16px] font-extrabold text-white leading-tight">
              {t.label}
            </div>
            <div className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-ink-400">
              <span className="tabular-nums" style={{ color: rgb }}>
                {serialTag(bundle.serial)}
              </span>
              <span className="text-ink-600">·</span>
              from
              <Avatar
                src={bundle.seller.avatarUrl}
                alt={bundle.seller.username}
                size={16}
                className="ring-1 ring-ink-700"
              />
              <span className="font-semibold text-ink-200">
                @{bundle.seller.username}
              </span>
            </div>
          </div>
        </div>

        {purchased ? (
          <div className="rounded-2xl border border-ink-800 bg-ink-950/60 px-3 py-3 text-center">
            <div className="text-[14px] font-extrabold" style={{ color: rgb }}>
              Purchased!
            </div>
            <p className="mt-1 text-[12px] text-ink-300">
              {t.label} {serialTag(bundle.serial)} is now in your collection.
            </p>
          </div>
        ) : (
          <>
            {/* Price breakdown — buyer pays the full ask; seller nets it minus
                the 10% platform fee. */}
            <div className="rounded-2xl border border-ink-800 bg-ink-950/60 px-3 py-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink-200">
                  You pay
                </span>
                <span className="text-[15px] font-extrabold tabular-nums text-white">
                  {dbSolUsd != null ? `$${(price * dbSolUsd).toFixed(2)}` : "—"}
                </span>
              </div>
              <div className="h-px bg-white/5" />
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-400">Seller receives</span>
                <span className="tabular-nums font-semibold text-ink-300">
                  {dbSolUsd != null ? `$${(sellerGets * dbSolUsd).toFixed(2)}` : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-400">Platform fee (10%)</span>
                <span className="tabular-nums font-semibold text-ink-300">
                  {dbSolUsd != null ? `$${(fee * dbSolUsd).toFixed(2)}` : "—"}
                </span>
              </div>
            </div>

            {/* Balance / affordability. */}
            <div className="flex items-center justify-between px-1 text-[12px]">
              <span className="text-ink-400">Your balance</span>
              {spend.balanceLoading ? (
                <span className="inline-flex items-center gap-1.5 font-bold text-ink-400">
                  <Loader2 size={12} className="animate-spin" /> Checking…
                </span>
              ) : (
                <span
                  className={cn(
                    "tabular-nums font-bold",
                    canAfford ? "text-ink-200" : "text-rose-400"
                  )}
                >
                  {dbSolUsd != null
                    ? `$${(spend.solBalance * dbSolUsd).toFixed(2)}`
                    : "—"}
                </span>
              )}
            </div>
            {balanceKnown && !canAfford && (
              <p className="px-1 text-[12px] font-semibold text-rose-400">
                {dbSolUsd == null || needed - spend.solBalance < 0.01
                  ? "You need a little more to complete this purchase."
                  : `You need $${((needed - spend.solBalance) * dbSolUsd).toFixed(2)} more to buy this.`}
              </p>
            )}
            {error && (
              <p className="px-1 text-center text-[12px] font-semibold text-rose-400">
                {error}
              </p>
            )}
          </>
        )}
      </div>

      {/* CTA. */}
      <div className="shrink-0 px-3 pt-2 pb-3 border-t border-white/5">
        {purchased ? (
          <button
            type="button"
            onClick={onBack}
            className="w-full h-12 rounded-2xl font-extrabold text-sm text-black active:scale-[0.99] transition"
            style={{ background: rgb, boxShadow: `0 0 16px ${rgb}66` }}
          >
            Done
          </button>
        ) : canAfford ? (
          <button
            type="button"
            onClick={confirm}
            disabled={busy}
            className="w-full h-12 rounded-2xl font-extrabold text-sm text-black active:scale-[0.99] transition disabled:cursor-wait disabled:opacity-70"
            style={{ background: rgb, boxShadow: `0 0 16px ${rgb}66` }}
          >
            {busy ? "Confirming…" : "Confirm purchase"}
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="w-full h-12 rounded-2xl bg-ink-800 text-sm font-extrabold text-rose-300/80 ring-1 ring-inset ring-rose-500/30 cursor-not-allowed"
          >
            Insufficient funds
          </button>
        )}
      </div>
    </div>
  );
}

export function NftCard({
  bundle,
  owned,
  onBuy,
  onMenu,
  gemOnly = false,
}: {
  bundle: DiamondBundleVM;
  owned: boolean;
  onBuy: () => void;
  /** Opens the ⋮ actions menu (Post / Quote Post / Send via DM / Pin / Overlay).
   *  Omitted → no ⋮ is drawn (a host with no menu must not render a dead button). */
  onMenu?: (rect: DOMRect) => void;
  /** Founder 2026-08-24 (the semi modals' diamond drawer): render the
   *  house breathing-gem animation instead of the placeholder NFT clip.
   *  Default false — the live-room drawer keeps its videos. */
  gemOnly?: boolean;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: cardSolUsd } = useSolUsd();
  const t = TIERS[bundle.tier];
  const rgb = `rgb(${t.rgb})`;
  return (
    <div
      className="group relative aspect-square w-full overflow-hidden rounded-xl ring-1 ring-inset ring-white/5"
      style={{ background: t.cardBg }}
    >
      {/* The collectible's REAL tier NFT video fills the card (the animated
          gem is the fallback under reduced motion / decode failure). */}
      <TierDiamondVideo tier={t} gemSize={46} gemOnly={gemOnly} />

      {/* Always-on minimal chrome — tier badge + owned. Clean by default. */}
      <span
        className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-sm text-[8px] font-extrabold uppercase tracking-wider"
        style={{ color: rgb }}
      >
        {t.short}
      </span>
      {/* Top-right — Owned badge (if any) + the ⋮ actions menu, overlaid on the
          graphic (always visible, z-30 above the hover overlay). */}
      <div className="absolute top-1.5 right-1.5 z-30 flex items-center gap-1">
        {owned && (
          <span className="px-1.5 py-0.5 rounded-md bg-black/60 text-[8px] font-extrabold uppercase tracking-wider text-white">
            Owned
          </span>
        )}
        {onMenu ? <CardMenuButton onMenu={onMenu} /> : null}
      </div>

      {/* Hover reveal — full metrics + Buy, OVERLAID on the card (never adds
          height, so nothing is cut off). pointer-events are gated so the hidden
          Buy isn't clickable while the card is clean.
          On touch there is no hover and the card root has no onClick, so price,
          seller and Buy would be unreachable entirely — hover:none pins the
          overlay open on phones. Hover devices are unchanged. */}
      <div
        className="absolute inset-0 z-20 flex flex-col justify-end p-2 opacity-0 pointer-events-none transition-opacity duration-200 group-hover:opacity-100 group-hover:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto"
        style={{
          background:
            "linear-gradient(0deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.55) 42%, rgba(0,0,0,0) 74%)",
        }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-[12px] font-extrabold text-white truncate">
            {t.label}
          </span>
          <span className="shrink-0 text-[10px] font-bold text-ink-300 tabular-nums">
            {serialTag(bundle.serial)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
          <Avatar
            src={bundle.seller.avatarUrl}
            alt={bundle.seller.username}
            size={14}
            className="shrink-0 ring-1 ring-white/15"
          />
          <span className="truncate text-[10px] text-ink-300">
            @{bundle.seller.username}
          </span>
          <span className="ml-auto shrink-0 text-[13px] font-extrabold text-white tabular-nums leading-none">
            {cardSolUsd != null
              ? `$${(bundle.priceSol * cardSolUsd).toFixed(2)}`
              : "—"}
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!owned) onBuy();
          }}
          disabled={owned}
          className="mt-1.5 h-8 w-full rounded-lg text-[12px] font-extrabold text-black transition active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-400"
          style={owned ? undefined : { background: rgb }}
        >
          {owned ? "Owned" : "Buy"}
        </button>
      </div>
    </div>
  );
}
