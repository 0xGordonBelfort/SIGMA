"use client";

// ─────────────────────────────────────────────────────────────────────────────
// TradeViewV2 — high-fidelity recreation of the Pump.fun coin page
// ("The Perfect Slice · $Bread") built from two reference screenshots.
//
// PURPOSE: a design bake-off candidate to compare side-by-side against our
// current TokenTradingView (/token-trade-full). Additive + mostly self-contained
// (hardcoded mock data), but it REUSES real app components rather than re-mocking
// them (per "reuse live components, don't simplify"): CreatorBadges/BadgeRow,
// BondingCurveBar, the DiamondRewards heart/diamond bus, the chart-callout system
// (generateChartCallouts + CalloutPopover), etc. The page renders inside the real
// <AppShell/> (our LeftSidebar nav), so this component supplies only the
// Pump-style top bar + content.
//
// Served at /trade-view-v2 (src/app/trade-view-v2/page.tsx).
//
// Sections (top → bottom, matching the screenshots):
//   Frame:  <SigmaTopBar/> (the platform-standard header kit; the two-tone
//           palette arrives from the shell-level TwoToneTheme — round 27)
//   Main:   <TokenHeader/> · chart card (<MarketCapBlock/> + <ChartControls/>
//           + <ChartPanel/> + <ChartFooter/>) · <AboutCard/> · <HoldersPanel/>
//   Right:  <TradePanel/> · <StatsCard/> · <AuditCard/> · <CalloutsCard/>
// ─────────────────────────────────────────────────────────────────────────────

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { MAX_AI_EMBED } from "@/features/max-ai/flags";
import { BondingBar } from "./BondingBar";
import { HeaderActionRow } from "./HeaderActionRow";
import { SigmaTopBar } from "@/components/chrome/SigmaTopBar";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import { buildLiveSpaces } from "@/components/launchpad/liveSpaces";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import Tv2AdPanel from "./Tv2AdPanel";
import { CreatorBadges } from "@/components/launchpad/TerminalTokenRow";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { useSigmaSessionWallet } from "@/lib/privy/PrivyAppProvider";
import { useSolUsd, useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useEvmTrade } from "@/lib/evm/useEvmTrade";
import { venueRefusal } from "@/lib/evm/evmTradeCore";
import type { StockToken } from "@/lib/stocks/spotEquities";
import { STOCK_LEDGER_MOVED, useStockBuy, type StockPreview } from "@/lib/stocks/useStockBuy";
import {
  STOCK_ARM_MS,
  armSentence,
  maxStockNotionalUsdFor,
  microMoney,
  stockDemoRefusal,
  stockFilledSentence,
  stockLateFillSentence,
  stockPendingSentence,
  stockSellRefusal,
  stockUnconfirmedSentence,
  ticketRefusal,
} from "@/lib/stocks/stockBuyCopy";
import { microUsdToDisplay, useLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { MarketQuoteComposer } from "@/components/prediction-markets/MarketQuoteComposer";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { formatCalloutCooldown } from "@/lib/launchpad/callouts";
import { useCalloutCooldownRemaining } from "@/lib/launchpad/useCalloutCooldown";
import { postCallout } from "@/lib/launchpad/postCallout";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { useHostFollow } from "@/components/liveroom/host/useHostFollow";
import { useReferralLink } from "@/lib/referrals/useReferralLink";
import { useTokenQuote } from "@/components/launchpad/useTokenQuote";
import {
  useShareDM,
  type ShareDMPayload,
} from "@/components/launchpad/useShareDM";
import { PriorityFeeModal } from "@/components/launchpad/PriorityFeeModal";
import { terminalLinks } from "@/lib/terminal/source";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { getConnection } from "@/lib/solanaConfig";
import { associatedTokenAddressFor } from "@/lib/solana/quickSell";
import { PublicKey } from "@solana/web3.js";
import {
  generateChartCallouts,
  type ChartCallout,
} from "@/lib/launchpad/chartCallouts";
import { tv2SeriesFrom, type Candle, type Series } from "./tv2ChartMath";
import {
  useTv2Display,
  useTv2Launch,
  type Tv2Display,
  type Tv2TokenData,
} from "./tokenContext";
import { useTv2Series } from "./useTv2Series";
import { GoldRewardsBlock } from "@/components/gold/GoldRewardsBlock";
import { PaperBadge, PaperExplainerLine } from "@/components/prediction-markets/PaperBadge";
import { EvmGoldRewardsBlock } from "@/components/gold/EvmGoldRewardsBlock";
import { splitFromFeatures } from "@/lib/launchpad/badges";
import {
  useTv2Holders,
  useTv2Trades,
  useTv2Callouts,
  tv2Compact,
  type Tv2HolderRow,
  type Tv2CalloutRow,
} from "./useTv2Tables";
import {
  CalloutPopover,
  type SelectedCallout,
} from "@/components/launchpad/CalloutDetailModal";
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Clapperboard,
  Copy,
  Crosshair,
  Heart,
  Info,
  Loader2,
  Megaphone,
  MonitorPlay,
  MoreVertical,
  PenSquare,
  Pin,
  Quote,
  Send,
  Settings,
  Share,
  Sparkles,
  Repeat,
  TrendingUp,
  X,
} from "lucide-react";
import { useWalletMe } from "@/components/wallet/WalletIdentityHeader";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { ThesisMarketList } from "@/components/thesis/ThesisMarketsBoard";
import { thesisMarketsEndpoint, useThesisMarkets } from "@/components/thesis/useThesisMarkets";

/* ── tiny local class combiner (kept local so the file has zero app imports) ── */
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ── palette (matched to the screenshots; arbitrary values, NOT app tokens) ──
   page bg   #0e100e     card bg  #151815    tile bg  #1e221e
   border    #232723     muted    #8b938b    faint    #646c64
   green     #4ade80     mint     #86efac    rose     #fb7185                */
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

/** Image with an honest fallback. Real launches frequently have no artwork and
 *  no banner (the mock always did), so a bare <img src={null}> would render a
 *  broken-image glyph. Falls back to the seed's initial on a deterministic
 *  gradient — the same treatment the cue cards use. */
function Tv2Img({
  src,
  alt,
  seed,
  className,
  hidden,
}: {
  src: string | null | undefined;
  alt: string;
  seed: string;
  className?: string;
  hidden?: boolean;
}) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} aria-hidden={hidden} className={className} />;
  }
  const h = tv2Hash(seed || "sigma");
  const a = h % 360;
  return (
    <div
      aria-hidden
      className={cx(
        className,
        "flex items-center justify-center font-bold uppercase text-white/80"
      )}
      style={{
        background: `linear-gradient(135deg, hsl(${a} 42% 26%), hsl(${(a + 48) % 360} 38% 14%))`,
      }}
    >
      {(seed || "?").replace(/^[$@]/, "").slice(0, 1)}
    </div>
  );
}

/* ── demo fixture ─────────────────────────────────────────────────────────────
   The ONLY consumer is /trade-view-v2 (no mint) — the design-preview route.
   Real mints resolve server-side at /trade-view-v2/[mint] and never touch this.
   Shaped as Tv2TokenData so both routes drive the SAME context + components. */
export const TV2_DEMO_TOKEN: Tv2TokenData = {
  isSigma: true,
  launch: {
    mint: "7Bread1sTheBestTokenXXXXXXXXXXXXXXXXXXXXXXXX",
    ticker: "Bread",
    name: "The Perfect Slice",
    emoji: "🍞",
    imageUrl:
      "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=600&h=600&fit=crop&crop=faces&auto=format&q=80",
    bannerUrl:
      "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=1200&h=400&fit=crop&auto=format&q=80",
    tagline: "One slice at a time.",
    creator: "Bz3f7hK9pQvXw2mSigmaCreatorWa11etXXXXXXXXXXX",
    kind: "fair",
    phase: "live",
    priceUsd: 0.0000172,
    change24h: 92.09,
    marketCapUsd: 17200,
    volumeUsd24h: 60500,
    athUsd: null,
    diamondReward: null,
    heartCount: null,
    holders: 1284,
    raisedSol: 42.6,
    graduationSol: 85, // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure
    chartSeries: [],
    launchedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    socials: { twitter: "Vibez__Crypto", website: "instagram.com" },
    degen: false,
    degenUntil: null,
    presaleEndsAt: null,
  chain: "solana",
    // Design-preview fixture: no fee split, pair or Big Red was ever chosen,
    // so all false / absent (a legacy PLAIN row — no contract glyph, T4) and
    // honest nulls.
    features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false },
    quoteAssetKey: null,
    bigRedBuybackBps: null,
    goldHourUtc: null,
  },
  creator: {
    wallet: "Bz3f7hK9pQvXw2mSigmaCreatorWa11etXXXXXXXXXXX",
    handle: "vibezcrypto",
    displayName: "Vibez",
    avatarUrl:
      "https://images.unsplash.com/photo-1488161628813-04466f872be2?w=64&h=64&fit=crop&crop=faces&auto=format&q=80",
    bannerUrl:
      "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=1200&h=400&fit=crop&auto=format&q=80",
    followers: 12840,
    following: 312,
  },
  communityMembers: 2418,
  raisedRaw: "42600000000", // 42.6 SOL in lamports — the demo token is Solana
  description:
    "Wired profiled a German creator who uses digital calipers to measure bread thickness at multiple points per slice and logs every cut in a document he calls a 'breadsheet'. Yes, he prefers round sourdough specifically because it's harder.",
};

/** Founder ad media has NO backing store yet (no column, no upload pipeline),
 *  so the top-right panel runs this fixture on every route until one exists —
 *  the one place the view knowingly shows non-token-specific content. The live
 *  creator override above it is real (LiveKit via useLiveRooms). */
export const TV2_DEMO_ADS = [
  {
    type: "video" as const,
    src: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    poster:
      "https://images.unsplash.com/photo-1518770660439-4636190af475?w=1200&h=675&fit=crop&auto=format&q=80",
    title: "Trade smarter with Sigma Pro",
    sponsor: "sigma.xyz",
  },
  {
    type: "image" as const,
    src: "https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=1200&h=675&fit=crop&auto=format&q=80",
    title: "Creator merch drops — this week",
    sponsor: "sigma.xyz",
  },
  {
    type: "video" as const,
    src: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
    poster:
      "https://images.unsplash.com/photo-1526401485004-46910ecc8e51?w=1200&h=675&fit=crop&auto=format&q=80",
    title: "Go live with your holders",
    sponsor: "sigma.xyz",
  },
];

// Real Sigma badge presets (rendered via <BadgeRow/> from the org badge system):
// gold founder check, amber Δ team badge, hollow matrix-green seal, org tile.
// These are the sample/fallback badges shown on the mock rows; real badges are
// hydrated by @handle from the backend (useHandleBadges → /api/badges/by-handle)
// and override these when a handle resolves to a real user with badges (#4).
const NO_BADGES: UserBadge[] = [];


export function tv2Hash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface Tv2Profile {
  name: string;
  handle: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  followers: number | null;
  following: number | null;
  /** Account engagement metrics shown in the profile-card header stat row
   *  (diamond points earned + hearts received). Omit on surfaces without them. */
  diamonds?: number | null;
  hearts?: number | null;
  wallet: string;
  badges?: UserBadge[];
  /** False when `handle` is a WALLET FALLBACK rather than a real Sigma
   *  username — the holder modal and the token-page creator popover both
   *  fall back that way. The header links @handle to /profile/<handle>, and
   *  /profile/[username] calls notFound() on anything that isn't a user, so
   *  an unresolved handle used to ship a guaranteed 404 on a prominent blue
   *  link (worse on holder rows, whose fallback is the TRUNCATED
   *  "Bz3f…Sigma" form, ellipsis and all). Defaults to linked — surfaces
   *  that only ever pass a real handle need not opt in. */
  handleIsResolved?: boolean;
}

// (tv2ProfileOf removed — it fabricated pravatar avatars, a random banner and
// seeded follower counts for holder rows. Holder profiles are now built from the
// real resolved identity, with "—" where nothing backs a value.)

/** The follow state a host surface hands FollowToggle when it drives the
 *  button itself (the Quick Trade board rows, the DEX screener card).
 *  `following` null = the server has not answered yet. */
export type Tv2FollowControl = {
  following: boolean | null;
  busy?: boolean;
  onToggle: (e: React.MouseEvent) => void;
};

/** Green Follow / Following toggle (matches the app pill).
 *
 *  ⚠️ NO LOCAL FLIP (D10, founder 2026-12-11: "wire everything now"). With no
 *  `follow` prop this used to be `useState(false)`: a tap showed "Following"
 *  and nobody was followed — on the token page's creator card, its holder
 *  modal and every cue-card creator bubble. It now follows for real through
 *  useHostFollow (the room's Host Info hook): the viewer's edge is read when
 *  the button mounts, a tap POSTs / DELETEs /api/users/<handle>/follow, and
 *  only the server's answer moves it; a refusal is said in a toast.
 *  `handle` must be a REAL Sigma username. No handle, the viewer's own card,
 *  or a handle that is no account → no button (nothing to follow). `fixture`
 *  (demo personas only) keeps the hook's local flip — a fixture handle may
 *  belong to a real stranger, so it never reaches the network. A host surface
 *  with its own follow state passes `follow` to drive the button. */
function FollowToggle({
  className,
  follow,
  handle,
  fixture = false,
}: {
  className?: string;
  /** Host-driven state; `null` = the host has nothing to follow (render no
   *  button, and read nothing). */
  follow?: Tv2FollowControl | null;
  handle?: string | null;
  fixture?: boolean;
}) {
  const own = useHostFollow({
    handle: follow !== undefined ? null : handle ?? null,
    active: true,
    demo: fixture,
  });
  // A refusal (blocked, private, rate-limited, signed out) or a network
  // failure — said once, in the app's toast, never as a caption.
  useEffect(() => {
    if (own.error) flashItemToast(own.error);
  }, [own.error]);
  const control: Tv2FollowControl | null = follow
    ? follow
    : own.toggle
      ? {
          following: own.following,
          busy: own.busy,
          onToggle: (e) => {
            e.stopPropagation();
            own.toggle?.();
          },
        }
      : null;
  if (!control) return null;
  if (control.following === null) {
    // Until the server says whether the viewer already follows: a disabled
    // spinner, never a guessed "Follow" (HostInfoModal's loading state).
    return (
      <button
        type="button"
        disabled
        aria-busy
        aria-label="Loading follow status"
        className={cx(
          "inline-flex h-9 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b]",
          className
        )}
      >
        <Loader2 size={14} className="animate-spin" />
      </button>
    );
  }
  const following = control.following;
  return (
    <button
      type="button"
      aria-pressed={following}
      aria-busy={control.busy || undefined}
      disabled={control.busy}
      onClick={(e) => control.onToggle(e)}
      className={cx(
        "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-bold transition disabled:opacity-70",
        following
          ? "border border-[#232723] bg-[#161916] text-white hover:border-white/20"
          : "bg-green-500 text-black hover:bg-green-400",
        className
      )}
    >
      {control.busy && <Loader2 size={13} className="animate-spin" />}
      {following ? "Following" : "Follow"}
    </button>
  );
}

/** The referral link as the chip shows it: no protocol (the chip truncates
 *  the rest; the title and the copy carry the whole link). */
function referralChipText(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/** X-style profile header — banner, square-rounded framed avatar, name + BLUE
 *  @handle + badges, follower/following counts, the wallet address and — for a
 *  user who has one — their referral address. Shared by the creator hover
 *  popover (#2) and the holder modal (#4). */
function ProfileCardHeader({
  p,
  referralUrl,
}: {
  p: Tv2Profile;
  /** The user's REFERRAL ADDRESS (D10, founder 2026-12-11: "Referral address
   *  must appear in the profile hover card") — their referral link, the same
   *  `/signup?ref=<code>` the nav and the wallet panel's referral pill hand
   *  out (useReferralLink). Shown only when the user has one: the link is
   *  issued to Matrix / Δ holders alone, because only they are paid on it. */
  referralUrl?: string | null;
}) {
  // Copies the FULL wallet (the chip only displays the truncated form). A
  // base58 pubkey is 32–44 chars; anything shorter here is the "—" placeholder
  // or an already-truncated address, neither of which is worth copying.
  const walletCopyable = p.wallet.length > 13;
  const [walletCopied, setWalletCopied] = useState(false);
  const [referralCopied, setReferralCopied] = useState(false);
  async function copyReferral() {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setReferralCopied(true);
      window.setTimeout(() => setReferralCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  async function copyWallet() {
    try {
      await navigator.clipboard.writeText(p.wallet);
      setWalletCopied(true);
      window.setTimeout(() => setWalletCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div>
      <div className="relative h-[74px] w-full overflow-hidden bg-[#1e221e]">
        <Tv2Img
          src={p.bannerUrl}
          alt=""
          hidden
          seed={p.handle}
          className="h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#151815] via-[#151815]/25 to-transparent" />
      </div>
      <div className="relative px-4 pb-1">
        {/* relative z-10 so the framed avatar sits ON TOP of the banner — the
            banner is position:relative (paints above static siblings otherwise),
            which made the pfp render under it (#3). */}
        {/* The graphic links to the profile on the SAME gate as the handle
            below (beta item 7): a wallet with no Sigma account behind it has
            nowhere to go, so it stays a plain image. */}
        {p.handleIsResolved === false ? (
          <Tv2Img
            src={p.avatarUrl}
            alt=""
            seed={p.handle}
            className="relative z-10 -mt-9 h-16 w-16 rounded-xl object-cover text-[22px] ring-2 ring-[#151815]"
          />
        ) : (
          <a
            href={`/profile/${p.handle}`}
            aria-label={`@${p.handle}'s profile`}
            data-testid="avatar-profile-link"
            className="relative z-10 -mt-9 block h-16 w-16 rounded-xl ring-2 ring-[#151815] transition hover:ring-green-400/60"
          >
            <Tv2Img
              src={p.avatarUrl}
              alt=""
              seed={p.handle}
              className="h-16 w-16 rounded-xl object-cover text-[22px]"
            />
          </a>
        )}
        <div className="mt-2 flex items-center gap-1.5">
          <span className="truncate text-[15px] font-bold text-white">{p.name}</span>
          {p.badges && p.badges.length > 0 && <BadgeRow badges={p.badges} size={13} />}
        </div>
        {p.handleIsResolved === false ? (
          // No Sigma account behind this wallet — nothing to link to. The
          // wallet's real destination (Solscan) is already the "View wallet"
          // action on the holder modal, so this stays plain text.
          <span className="text-[13px] font-semibold text-[#8b938b]">
            {p.handle}
          </span>
        ) : (
          <a
            href={`/profile/${p.handle}`}
            className="text-[13px] font-semibold text-[#4d9fff] transition hover:underline"
          >
            @{p.handle}
          </a>
        )}
        <div className="mt-2 flex items-center gap-4 text-[12.5px]">
          <span>
            <span className="font-bold tabular-nums text-white">
              {p.following != null ? fmtCount(p.following) : "—"}
            </span>{" "}
            <span className="text-[#8b938b]">Following</span>
          </span>
          <span>
            <span className="font-bold tabular-nums text-white">
              {p.followers != null ? fmtCount(p.followers) : "—"}
            </span>{" "}
            <span className="text-[#8b938b]">Followers</span>
          </span>
          {p.diamonds != null && (
            <span className="inline-flex items-center gap-1" title="Diamond Points">
              <DiamondGlyph size={12} className="text-green-300" />
              <span className="font-bold tabular-nums text-white">
                {fmtCount(p.diamonds)}
              </span>
            </span>
          )}
          {p.hearts != null && (
            <span className="inline-flex items-center gap-1" title="Hearts">
              <Heart size={12} className="fill-rose-500 text-rose-500" />
              <span className="font-bold tabular-nums text-white">
                {fmtCount(p.hearts)}
              </span>
            </span>
          )}
        </div>
        {/* Wallet chip — a REAL copy button. It carried a <Copy> glyph inside a
            plain <div> with no handler, so the one affordance on the card that
            looks copyable was the only one that wasn't (the token header's
            address chip 400 lines below has done the real thing all along).
            Same transient "copied" confirmation as that chip.
            The button (and the glyph) appear only when we hold a FULL address:
            callers pass "—" when no wallet resolved, and the holder modal falls
            back to the already-truncated form — copying either would hand the
            user a string they can't paste anywhere. */}
        {/* Wallet chip (left) and the referral address (right) on ONE line —
            the wallet panel's pairing (PortfolioPanel: "wallet address (left)
            on the SAME horizontal line as the referral link (right)"), in
            this card's own chip style. */}
        <div className="mt-2.5 flex min-w-0 items-center gap-1.5">
        {walletCopyable ? (
          <button
            type="button"
            title={`Copy ${p.wallet}`}
            onClick={() => void copyWallet()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#8b938b] transition hover:border-white/20 hover:text-white"
          >
            {`${p.wallet.slice(0, 4)}…${p.wallet.slice(-4)}`}{" "}
            <Copy size={11} className="text-[#5f665f]" />
            {walletCopied ? <span className="text-green-300">copied</span> : null}
          </button>
        ) : (
          <div className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#8b938b]">
            {p.wallet}
          </div>
        )}
        {referralUrl ? (
          <button
            type="button"
            title={`Copy ${referralUrl}`}
            aria-label="Copy referral link"
            data-testid="profile-referral-link"
            onClick={(e) => {
              e.stopPropagation();
              void copyReferral();
            }}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#8b938b] transition hover:border-white/20 hover:text-white"
          >
            <span className="min-w-0 truncate">{referralChipText(referralUrl)}</span>
            <Copy size={11} className="shrink-0 text-[#5f665f]" />
            {referralCopied ? <span className="shrink-0 text-green-300">copied</span> : null}
          </button>
        ) : null}
        </div>
      </div>
    </div>
  );
}

/** Round 26 — THE V2 X-style profile hover CARD, exported for reuse by other
 *  surfaces' own hover triggers (the Quick Trade board rows swap their old
 *  dev popover content for this exact component). Pure presentation: banner
 *  header + framed avatar + name/@handle/badges + counts + wallet chip +
 *  Follow. `follow` lets the host drive the toggle with its own state;
 *  without it the card follows `p.handle` for real (FollowToggle) whenever
 *  the handle is a resolved Sigma username. */
export function Tv2ProfileHoverCard({
  p,
  follow,
  followFixture = false,
  referralActive = true,
  diamonds,
  className,
}: {
  p: Tv2Profile;
  /** Read the user's referral address now. A host whose card is always
   *  mounted (a board row's CSS-hover popover) passes its open state, so
   *  a board of rows reads nothing until one is opened. */
  referralActive?: boolean;
  /** Host-driven follow state; `null` = no Follow on this card. */
  follow?: Tv2FollowControl | null;
  /** The profile is demo furniture (a fixture persona): Follow flips locally
   *  and never reaches the network. */
  followFixture?: boolean;
  /** Optional Diamond Points row (◆ N) shown above the Follow button. Omitted
   *  on the token-page creator hover; the cue-card creator hover passes it. */
  diamonds?: number;
  className?: string;
}) {
  // A demo persona is not an account, so it has no referral address.
  const referralUrl = useReferralLink(
    followFixture || p.handleIsResolved === false ? null : p.handle,
    referralActive
  );
  return (
    <div
      data-testid="tv2-profile-card"
      className={cx(
        "w-[300px] overflow-hidden rounded-2xl border border-[#232723] bg-[#151815] shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]",
        className
      )}
    >
      <ProfileCardHeader p={p} referralUrl={referralUrl} />
      <div className="space-y-2 px-3 pb-3 pt-1.5">
        {diamonds != null && (
          <div className="flex items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 text-[12.5px]">
            <DiamondGlyph size={13} className="text-green-300" />
            <span className="font-bold tabular-nums text-white">
              {fmtCount(diamonds)}
            </span>
            <span className="text-[#8b938b]">Diamond Points</span>
          </div>
        )}
        <FollowToggle
          className="w-full"
          follow={follow}
          handle={p.handleIsResolved === false ? null : p.handle}
          fixture={followFixture}
        />
      </div>
    </div>
  );
}

/** Creator profile hover popover (#2) — wraps the creator avatar + BLUE @handle;
 *  on hover reveals the X-style profile card. */
function CreatorProfileHover({
  triggerRef,
}: {
  triggerRef: RefObject<HTMLSpanElement | null>;
}) {
  const TOKEN = useTv2Display();
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const openNow = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setOpen(true);
  };
  const scheduleClose = () => {
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };
  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    []
  );
  // REAL badges for the creator (gold check / Δ), fetched by handle. An
  // unresolved creator wallet simply has none — previously this was a hardcoded
  // [FOUNDER, DELTA] pair shown on every token regardless of who launched it.
  const creatorBadgeMap = useHandleBadges(
    TOKEN.creatorIsResolved ? [TOKEN.creator] : []
  );
  const creatorBadges = creatorBadgeMap[TOKEN.creator.toLowerCase()] ?? NO_BADGES;
  const p: Tv2Profile = {
    name: TOKEN.creatorName,
    handle: TOKEN.creator,
    // tokenContext: `creator` is "@handle when known, else short wallet" —
    // the same 404-shaped fallback the holder modal has.
    handleIsResolved: TOKEN.creatorIsResolved,
    avatarUrl: TOKEN.creatorAvatarUrl,
    bannerUrl: TOKEN.creatorBannerUrl,
    // Only real when a Sigma user owns the creator wallet.
    followers: TOKEN.creatorIsResolved ? TOKEN.creatorFollowers : null,
    following: TOKEN.creatorIsResolved ? TOKEN.creatorFollowing : null,
    wallet: TOKEN.creatorWallet,
    badges: creatorBadges,
  };
  return (
    <span className="relative" onMouseEnter={openNow} onMouseLeave={scheduleClose}>
      <span
        ref={triggerRef}
        className="flex cursor-pointer items-center gap-1.5 font-semibold text-[#c9d1c9]"
      >
        <Tv2Img
          src={TOKEN.creatorAvatarUrl}
          alt=""
          hidden
          seed={TOKEN.creator}
          className="h-8 w-8 shrink-0 rounded-md object-cover text-[13px] ring-1 ring-inset ring-white/10"
        />
        <span className="text-[#4d9fff] transition hover:underline">@{TOKEN.creator}</span>
        <BadgeRow badges={creatorBadges} size={14} />
      </span>
      {open && (
        <div
          role="dialog"
          aria-label={`@${TOKEN.creator} profile`}
          onMouseEnter={openNow}
          onMouseLeave={scheduleClose}
          className="absolute left-0 top-[calc(100%+8px)] z-50"
        >
          {/* Round 26: the card body is the shared/exported component. */}
          <Tv2ProfileHoverCard p={p} />
        </div>
      )}
    </span>
  );
}

/* ═══════════════════════════ MAIN COLUMN ════════════════════════════════ */

/** Token identity header — image, name/ticker, chips, share/address/star.
 *  CHANGE #2: wrapped in a rounded bubble/card. */
/** The tight header row's design width: its nowrap floors (≈612px) fit
 *  here, so below it the row scales by w / HEADER_DESIGN_W instead of
 *  re-flowing. */
const HEADER_DESIGN_W = 640;
// FOUNDER DECISION (open, e2e 2026-11-17): at 360–390px viewports this k
// lands ≈0.41–0.46, under the app's 0.5 legibility floor. Left as-is on
// purpose — clamping would bring back the overflow above, re-flowing would
// break the one-scale-factor rule; which to give up is the founder's call.

function TokenHeader() {
  const TOKEN = useTv2Display();
  const launch = useTv2Launch();
  const creatorRef = useRef<HTMLSpanElement>(null);
  // COMPACT header (founder 2026-08-10: on 13" screens — especially with the
  // nav rail pinned expanded — the fixed 163px pfp + 354px CommunityCard
  // overflowed the row and the Join button wrapped below the art). Measured
  // on the card itself (a ResizeObserver, NOT a container query — the header
  // hosts fixed-position dropdowns that inline-size containment would trap):
  // under 880px of card width the pfp drops to 120px and the CommunityCard
  // becomes flexible, so the whole header stays ONE compact row down to
  // ~640px of card width; beneath that the same row scales (headerK).
  const headerRef = useRef<HTMLDivElement>(null);
  // 0 = full (>=880px card), 1 = compact (<880), 2 = tight (<700).
  // Below HEADER_DESIGN_W the tight row is NOT re-laid out: it renders at
  // its design width and scales by ONE factor k (CSS zoom, which scales
  // the layout box too) — the same header smaller, per the app-wide
  // responsive rule. Tier 2's nowrap floors (pfp 96 + identity 236 +
  // community 248 + gaps ≈ 612px) used to spill the community card out of
  // the card — past the viewport on phones (scrollWidth 661 at 390) and
  // under the ad panel at 1024.
  const [headerTier, setHeaderTier] = useState(0);
  const [headerK, setHeaderK] = useState(1);
  useLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setHeaderTier(w < 700 ? 2 : w < 880 ? 1 : 0);
      setHeaderK(w > 0 && w < HEADER_DESIGN_W ? w / HEADER_DESIGN_W : 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const headerCompact = headerTier >= 1;
  // 📣 Call — the quote-first flow (same composer + rules as the cue-card
  // engagement strip): composer first, the call records on submit only.
  const [callOpen, setCallOpen] = useState(false);
  const cooldownRemaining = useCalloutCooldownRemaining();
  const callMarket = useMemo(() => launchToPredictionShape(launch), [launch]);
  function handleCallClick() {
    if (cooldownRemaining > 0) {
      flashItemToast(
        `On cooldown — you can call again in ${formatCalloutCooldown(cooldownRemaining)}.`
      );
      return;
    }
    setCallOpen(true);
  }
  async function submitCall(quote: string) {
    // Shared submit — owns the 429 handling and the shared-countdown sync.
    // Throws on real failures so the composer keeps the thesis on screen.
    const result = await postCallout({
      subjectKind: "TOKEN",
      subjectId: launch.mint,
      subjectName: TOKEN.name,
      quote,
    });
    if (!result.ok) {
      flashItemToast(
        `On cooldown — you can call again in ${formatCalloutCooldown(
          result.remainingMs
        )}.`
      );
      return;
    }
    flashItemToast(
      `📣 Called! +${result.reward} Diamond Points — now climb, baby, climb 🚀`
    );
  }
  // Share — native sheet where available, clipboard fallback (the
  // engagement strip's handleShareNative grammar), targeting the
  // canonical ?v2= deep link.
  function handleShare() {
    const url = `${window.location.origin}/launchpad?tab=dex&v2=${launch.mint}`;
    if (navigator.share) {
      navigator
        .share({ title: TOKEN.name, text: `$${launch.ticker} on Sigma`, url })
        .catch(() => {});
    } else {
      navigator.clipboard?.writeText(url).catch(() => {});
      flashItemToast("Link copied");
    }
  }
  // Address chip → copies the FULL mint (the chip only displays the
  // truncated form). Same transient "copied" affordance as the header
  // wallet dropdown's address chip (SigmaTopBar WalletDropdown).
  const [copied, setCopied] = useState(false);
  async function copyMint() {
    try {
      await navigator.clipboard.writeText(TOKEN.mint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div className={cx(CARD, "p-4")}>
      {/* ONE compact row at all desktop widths: headerCompact (measured,
          <880px card) shrinks the pfp and frees the CommunityCard to flex,
          so nothing wraps on 13" screens in either rail state. Below
          ~640px of card width the tight row scales by one factor (zoom). */}
      {/* Measuring box: the row below may be zoomed, so the width is read
          here, outside it. */}
      <div ref={headerRef}>
      <div
        className={cx(
          "flex items-start gap-4",
          // NOWRAP on compact tiers — flex-wrap places items by CONTENT
          // size before shrinking, so the community card wrapped even when
          // the shrink floors fit. Wrap survives only at the full tier,
          // where it never actually fires.
          headerCompact ? "flex-nowrap" : "flex-wrap"
        )}
        style={
          headerK < 1 ? { width: HEADER_DESIGN_W, zoom: headerK } : undefined
        }
      >
        {/* Profile picture — larger so it fills the header height (with the p-4
            card padding giving consistent 16px top/bottom spacing). Retains the
            Sigma Terminal DEX hover-preview (ported from DexAvatar) — on hover a
            512px panel scales in showing the enlarged pfp + banner to its right. */}
        <div
          className={cx(
            "group/pfp relative shrink-0",
            headerTier === 2
              ? "h-[96px] w-[96px]"
              : headerCompact
                ? "h-[120px] w-[120px]"
                : "h-[163px] w-[163px]"
          )}
        >
          <div className="h-full w-full overflow-hidden rounded-2xl bg-[#151815] ring-1 ring-inset ring-white/10 transition-transform duration-200 ease-out group-hover/pfp:scale-[1.04]">
            <Tv2Img
              src={TOKEN.imageUrl}
              alt={TOKEN.name}
              seed={TOKEN.ticker}
              className="h-full w-full object-cover text-[56px]"
            />
          </div>
          <div
            aria-hidden
            // max-lg:hidden — this hover preview is always in the DOM (opacity-0,
            // not display:none), so its hard 512px width sat in the layout and
            // pushed the DOCUMENT to ~548px of scrollWidth at 375 even though
            // nothing was visible. It is a pointer-only affordance (aria-hidden,
            // pointer-events-none, group-hover) with no touch equivalent, so
            // there is nothing to lose by not rendering it below lg.
            className="pointer-events-none absolute left-0 top-[calc(100%+8px)] z-50 w-[512px] origin-top scale-95 overflow-hidden rounded-xl bg-[#0e100e] opacity-0 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)] transition-all duration-150 ease-out max-lg:hidden group-hover/pfp:scale-100 group-hover/pfp:opacity-100"
          >
            <div className="flex h-32">
              {/* enlarged profile picture (left) */}
              <div className="relative h-32 w-32 shrink-0 overflow-hidden bg-[#151815]">
                <Tv2Img
                  src={TOKEN.imageUrl}
                  alt=""
                  hidden
                  seed={TOKEN.ticker}
                  className="absolute inset-0 h-full w-full object-cover text-[40px]"
                />
              </div>
              {/* banner (right) — gradient base + media */}
              <div className="relative h-32 min-w-0 flex-1 overflow-hidden bg-[#151815]">
                <div
                  aria-hidden
                  className="absolute inset-0"
                  style={{ background: "linear-gradient(135deg, #2f8f57, #16241a)" }}
                />
                {TOKEN.bannerUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={TOKEN.bannerUrl}
                    alt=""
                    aria-hidden
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Identity — CHANGE #1: compact; the title, creator line, icon row and
            actions all fit within the pfp height (spread via justify-between). */}
        <div
          className={cx(
            "flex flex-1 flex-col justify-between self-stretch py-0.5",
            headerTier === 2 ? "min-w-[236px]" : "min-w-[260px]"
          )}
        >
          {/* Line 1 — title + ticker + Solana badge (CHANGE #2: Solana moved here) */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[24px] font-bold leading-none text-white">{TOKEN.name}</h1>
            <span className="text-[24px] font-semibold leading-none text-[#8b938b]">{TOKEN.ticker}</span>
            <span className="rounded-md bg-[#1e221e] px-2 py-1 text-[14.4px] font-semibold text-[#c9d1c9]">
              {TOKEN.chain}
            </span>
          </div>

          {/* Line 2 — creator: mini square pfp + @handle + the real gold check /
              delta badges (CreatorBadges) + green age. CHANGE #2: emoji removed,
              mini avatar added, correct gold-check style. */}
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            {/* Creator: mini pfp + BLUE @handle + badges, hoverable → X-style
                profile popover (#2). Badge seed shows the gold check + Delta. */}
            <CreatorProfileHover triggerRef={creatorRef} />
            {/* Relative time is derived from Date.now(); the server and the
                client hydrate a second or two apart, which React would report
                as a text mismatch on a freshly launched token. */}
            <span
              suppressHydrationWarning
              className="flex items-center gap-1 font-semibold text-[#4ade80]"
            >
              <Sparkles size={11} /> {TOKEN.age}
            </span>
          </div>

          {/* Line 3 — social / action icon row (back inside the identity). */}
          <HeaderActionRow
            mint={TOKEN.mint}
            xHandle={TOKEN.xHandle}
            xHref={
              TOKEN.xHandle
                ? `https://x.com/${TOKEN.xHandle.replace(/^@/, "")}`
                : null
            }
            website={TOKEN.website}
            webHref={
              TOKEN.website
                ? /^https?:\/\//i.test(TOKEN.website)
                  ? TOKEN.website
                  : `https://${TOKEN.website}`
                : null
            }
            telegram={TOKEN.telegram}
            creatorRef={creatorRef}
          />

          {/* Line 4 — Share (hollow) · Call · address. */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="flex h-8 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-3.5 text-[13px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
            >
              <Share size={14} /> Share
            </button>
            <button
              type="button"
              aria-label="Call"
              onClick={handleCallClick}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
            >
              <Megaphone size={15} />
            </button>
            <button
              type="button"
              title={`Copy ${TOKEN.mint}`}
              onClick={() => void copyMint()}
              className="flex h-8 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12.5px] font-semibold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
            >
              <Copy size={13} className="text-[#8b938b]" /> {TOKEN.address}
              {copied ? <span className="text-green-300">copied</span> : null}
            </button>
          </div>
        </div>

        {/* Community — 20% wider (295→354px) and shifted 30px left (mr-[30px]);
            vertically centered. */}
        <div
          className={cx(
            "flex max-w-full flex-col justify-center self-stretch",
            headerTier === 2
              ? "min-w-[248px] flex-1 shrink"
              : headerCompact
                ? // Flexible on compact: shares the row with the identity
                  // column instead of forcing a wrap; floor keeps the Join
                  // CTA usable.
                  "min-w-[264px] flex-1 shrink"
                : "mr-[30px] w-[354px] shrink-0"
          )}
        >
          <CommunityCard />
        </div>
      </div>
      </div>

      {/* 📣 Call composer — quote-first; the call records on submit. The
          composer reads `callMarket.tokenSubject` (set by
          launchToPredictionShape off THIS launch) and shows the token's art,
          ticker and market cap — the same TOKEN.marketCapUsd the header
          above renders — instead of the YES/NO row it used to fabricate. */}
      <MarketQuoteComposer
        open={callOpen}
        onClose={() => setCallOpen(false)}
        market={callMarket}
        onSubmit={submitCall}
        calloutMode
        title="Make your call"
        ctaLabel="📣 Call it"
        ctaBusyLabel="Calling…"
        placeholder="Add your thesis (optional)…"
        dialogLabel="Make your call"
        icon={<Megaphone size={14} className="text-green-300" />}
      />
    </div>
  );
}

/** Market cap headline + green climb + ATH progress (top of the chart card). */
function MarketCapBlock() {
  const TOKEN = useTv2Display();
  // USD-first, and at THIS LAUNCH'S OWN chain's rate: SOL/USD on Solana,
  // ETH/USD on Robinhood. BondingBar used to do this multiply itself against
  // useSolUsd(), which priced a Robinhood market's wei raise in SOL.
  const { price: nativeUsd } = useNativeUsd(TOKEN.feeChain);
  // null when the launch reports no raise ("Curve progress unavailable");
  // { usd: null } when the raise is known but the rate is withheld ("—").
  const bondingRaised =
    TOKEN.raisedNative == null
      ? null
      : { usd: nativeUsd != null ? TOKEN.raisedNative * nativeUsd : null };
  const bondingRemaining =
    TOKEN.raisedNative == null || TOKEN.graduationNative == null
      ? null
      : {
          usd:
            nativeUsd != null
              ? Math.max(0, TOKEN.graduationNative - TOKEN.raisedNative) * nativeUsd
              : null,
        };
  return (
    // flex-wrap: the fixed 400px BondingBar drops to its own line when the
    // squeezed left column can't hold it beside the ~215px headline.
    <div className="flex flex-wrap items-start justify-between gap-6">
      <div>
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#8b938b]">
          Market cap. <ArrowLeftRight size={12} />
        </div>
        <div className="mt-0.5 flex items-baseline gap-2.5">
          <span className="text-[34px] font-bold leading-none tracking-tight text-white">
            {TOKEN.marketCap}
          </span>
          <span
            className={cx(
              "text-[14px] font-semibold",
              TOKEN.marketCapUsd <= 0
                ? "text-[#8b938b]"
                : TOKEN.change24h >= 0
                  ? "text-[#4ade80]"
                  : "text-[#f87171]"
            )}
          >
            {TOKEN.change} <span className="text-[#8b938b]">24hr</span>
          </span>
        </div>
      </div>
      {/* CHANGE #5/#6: the bonding curve is now a Pump-style card (label + bar +
          % + graduate metrics). It supports mode="ath" to flip to ATH state. The
          real BondingCurveBar keeps its milestone diamond animations. */}
      {/* CHANGE #5: bonding section shifted 20px left. */}
      {/* max-w-full: when flex-wrap drops the bar to its own line inside a
          squeezed column (<~1204px viewports), the fixed 400px must clamp
          to the card instead of overflowing it. */}
      <div className="mr-5 w-[400px] max-w-full shrink-0">
        {/* Bonding while the curve is live; once the token has graduated to the
            DEX the same bar flips to its ATH treatment (gold fill, full). */}
        <BondingBar
          seed={TOKEN.mint}
          // Bonded means graduated (beta item 22): a graduated launch and
          // every external pair (bonded by definition) show the ATH bar only.
          mode={TOKEN.phase === "graduated" || !TOKEN.isSigma ? "ath" : "bonding"}
          athValue={TOKEN.ath ?? undefined}
          raised={bondingRaised}
          remaining={bondingRemaining}
          progress={TOKEN.bondingPct}
        />
      </div>
    </div>
  );
}

/* ── Chart tools state (crosshair · indicators · settings) ───────────────────
   Lifted to ChartSection and threaded to ChartControls (settings dropdown on the
   chart-type button), ChartFooter (crosshair + indicators tools), and ChartPanel
   (renders the overlays). */
export type ChartType = "candles" | "line";
export type IndicatorKey = "ema9" | "ema21" | "sma50" | "sma200" | "rsi14";
export const INDICATORS: { key: IndicatorKey; label: string; color: string; n: number }[] = [
  { key: "ema9", label: "EMA 9", color: "#eab308", n: 9 },
  { key: "ema21", label: "EMA 21", color: "#38bdf8", n: 21 },
  { key: "sma50", label: "SMA 50", color: "#a78bfa", n: 50 },
  { key: "sma200", label: "SMA 200", color: "#f97316", n: 200 },
  { key: "rsi14", label: "RSI 14", color: "#2dd4bf", n: 14 },
];
export interface ChartUi {
  chartType: ChartType;
  setChartType: (t: ChartType) => void;
  showGrid: boolean;
  setShowGrid: (v: boolean) => void;
  showVolume: boolean;
  setShowVolume: (v: boolean) => void;
  crosshair: boolean;
  setCrosshair: (v: boolean) => void;
  indicators: IndicatorKey[];
  toggleIndicator: (k: IndicatorKey) => void;
  /** Show the on-chart callout/creator bubbles ("Bubbles" toggle). */
  showBubbles: boolean;
  setShowBubbles: (v: boolean) => void;
  /** true → price axis; false → market-cap axis ("Price/MCap" toggle). */
  priceMode: boolean;
  setPriceMode: (v: boolean) => void;
  /** Price-scale mode — the footer's %/log/auto trio. "auto" = normal
   *  autoscaled axis, "percent"/"log" map onto lightweight-charts'
   *  Percentage / Logarithmic price-scale modes. */
  scaleMode: ScaleMode;
  setScaleMode: (m: ScaleMode) => void;
  /** The ACTIVE timeframe (1D/5D/1M/3M/1Y) — the control row used to print a
   *  static "12h" that contradicted the range actually being fetched. */
  rangeLabel: string;
}
export type ScaleMode = "auto" | "percent" | "log";
export function tv2Sma(closes: number[], n: number): (number | null)[] {
  return closes.map((_, i) =>
    i < n - 1
      ? null
      : closes.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n
  );
}
export function tv2Ema(closes: number[], n: number): (number | null)[] {
  const k = 2 / (n + 1);
  const out: (number | null)[] = [];
  let prev = 0;
  closes.forEach((c, i) => {
    if (i < n - 1) out.push(null);
    else if (i === n - 1) {
      prev = closes.slice(0, n).reduce((a, b) => a + b, 0) / n;
      out.push(prev);
    } else {
      prev = c * k + prev * (1 - k);
      out.push(prev);
    }
  });
  return out;
}
export function tv2Rsi(closes: number[], n: number): (number | null)[] {
  const out: (number | null)[] = closes.map(() => null);
  if (closes.length <= n) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= n; i++) {
    const ch = closes[i] - closes[i - 1];
    avgGain += Math.max(0, ch);
    avgLoss += Math.max(0, -ch);
  }
  avgGain /= n;
  avgLoss /= n;
  out[n] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = n + 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    avgGain = (avgGain * (n - 1) + Math.max(0, ch)) / n;
    avgLoss = (avgLoss * (n - 1) + Math.max(0, -ch)) / n;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/** Escape closes a click-outside popover (Chart settings / Indicators): their
 *  transparent fixed backdrop otherwise ate the next click on the page. Same
 *  document keydown grammar as the holder popover below. */
function useEscapeToClose(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);
}

/** ONE scale factor for a fixed-design row (app-wide responsive rule: the
 *  same design smaller, never a re-flow). Put `ref` on a plain measuring
 *  box and `style` on the row inside it: under `designW` of available
 *  width the row keeps its design width and zooms by k = w / designW (CSS
 *  zoom scales the layout box too, so nothing spills). */
function useFitZoom(designW: number) {
  // Callback ref (held in state): the box may mount later than the hook
  // (e.g. behind a tab), and the observer must follow it.
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setK(w > 0 && w < designW ? w / designW : 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, designW]);
  const style: CSSProperties | undefined =
    k < 1 ? { width: designW, zoom: k } : undefined;
  return { ref, style };
}

/** Row of chart display controls above the plot (12h · settings · toggles).
 *  The chart-type button now opens the working Chart-settings dropdown. */
function ChartControls({ ui }: { ui: ChartUi }) {
  const [open, setOpen] = useState(false);
  useEscapeToClose(open, () => setOpen(false));
  const CHART_TYPES: { key: ChartType; label: string }[] = [
    { key: "candles", label: "Candles" },
    { key: "line", label: "Line" },
  ];
  return (
    // No z-index/background here so the callout bubbles rising above the chart
    // paint ON TOP of this header row (the chart-settings dropdown still lifts
    // itself with its own z-50).
    <div className="flex items-center gap-5 text-[13px] font-semibold">
      {/* Active timeframe — mirrors the footer selector's choice. A <span>,
          not a <button>: it was drawn as an interactive control that did
          nothing (the footer range row is where the timeframe changes). */}
      <span className="text-white">{ui.rangeLabel}</span>
      {/* Chart settings — the chart-type button now opens a working dropdown. */}
      <div className="relative">
        <button
          type="button"
          aria-label="Chart settings"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={cx("transition", open ? "text-white" : "text-[#8b938b] hover:text-white")}
        >
          {/* two-candle glyph */}
          <svg width="15" height="12" viewBox="0 0 15 12" fill="none" stroke="currentColor" strokeWidth="1.4">
            <line x1="4" y1="0.5" x2="4" y2="11.5" />
            <rect x="2" y="2.5" width="4" height="5.5" fill="currentColor" stroke="none" />
            <line x1="11" y1="0.5" x2="11" y2="11.5" />
            <rect x="9" y="4.5" width="4" height="4.5" fill="currentColor" stroke="none" />
          </svg>
        </button>
        {open && (
          <>
            <button
              type="button"
              aria-hidden
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 cursor-default"
            />
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[220px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
              <div className="px-2 pb-1.5 pt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#8b938b]">
                Chart type
              </div>
              <div className="grid grid-cols-2 gap-1">
                {CHART_TYPES.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => ui.setChartType(t.key)}
                    className={cx(
                      "h-8 rounded-lg text-[12.5px] font-bold transition",
                      ui.chartType === t.key
                        ? "bg-[#122016] text-white ring-1 ring-inset ring-[#4ade80]/70"
                        : "bg-[#1e221e] text-[#8b938b] hover:text-white"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 border-t border-[#232723] pt-1.5">
                {(
                  [
                    ["Grid", ui.showGrid, () => ui.setShowGrid(!ui.showGrid)],
                    ["Volume", ui.showVolume, () => ui.setShowVolume(!ui.showVolume)],
                  ] as const
                ).map(([label, on, toggle]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={toggle}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-[#c9d1c9] transition hover:bg-white/[0.05]"
                  >
                    {label}
                    <span
                      className={cx(
                        "flex h-4 w-7 items-center rounded-full p-0.5 transition",
                        on ? "justify-end bg-[#4ade80]" : "justify-start bg-[#2a2e2a]"
                      )}
                    >
                      <span className="h-3 w-3 rounded-full bg-white" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      {/* ("Trade Display" removed — it had no behavior behind it. Reinstate
          only alongside a real trade-marker overlay.) */}
      {/* Bubbles — toggles the on-chart callout bubbles (check when on, grayed off). */}
      <button
        type="button"
        aria-pressed={ui.showBubbles}
        onClick={() => ui.setShowBubbles(!ui.showBubbles)}
        className={cx(
          "flex items-center gap-1 transition",
          ui.showBubbles ? "text-white" : "text-[#5b635b] hover:text-[#8b938b]"
        )}
      >
        Bubbles
        {ui.showBubbles && <Check size={13} className="text-[#4ade80]" />}
      </button>
      {/* Price / MCap — switches the chart's y-axis between price and market cap. */}
      <button
        type="button"
        aria-label="Toggle price or market cap axis"
        onClick={() => ui.setPriceMode(!ui.priceMode)}
        className="text-[#8b938b] transition hover:text-white"
      >
        <span className={ui.priceMode ? "text-white" : ""}>Price</span>/
        <span className={ui.priceMode ? "" : "text-white"}>MCap</span>
      </button>
    </div>
  );
}

/* ── Realistic mock market data (seeded → deterministic + SSR-safe) ───────────
   The chart is driven by a per-timeframe candle series. Each series is a
   multiplicative random walk that hugs a shaped trend (log-linear anchors), with
   volatility clustering, natural wicks, and volume that tracks each candle's
   move — so it reads like real market data, not a placeholder. The bottom range
   selector (1D/5D/1M/3M/1Y) swaps between these series live. */
function tv2Rand(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Box–Muller: a standard-normal draw from the uniform PRNG → natural returns.
function tv2Gauss(rng: () => number) {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Candle/Series/tv2Levels now live in ./tv2ChartMath so the real-data hook can
// share them without a circular import. Re-exported here for existing consumers.
export type { Candle, Series } from "./tv2ChartMath";

// Per-timeframe shape: candle count, seed, base volatility, and log-price anchors
// [progress 0..1, price] the trend is interpolated through. Every series ends at
// the live price (17.2K) — same "now", different history + zoom.
const TV2_TF: {
  key: string;
  n: number;
  seed: number;
  vol0: number;
  anchors: [number, number][];
}[] = [
  { key: "1D", n: 80, seed: 71011, vol0: 0.010, anchors: [[0, 16350], [0.3, 16050], [0.55, 18300], [0.78, 16850], [1, 17200]] },
  { key: "5D", n: 92, seed: 52022, vol0: 0.018, anchors: [[0, 12900], [0.32, 15200], [0.55, 12400], [0.82, 18600], [1, 17200]] },
  { key: "1M", n: 112, seed: 30303, vol0: 0.026, anchors: [[0, 6400], [0.4, 8600], [0.64, 19000], [0.85, 15400], [1, 17200]] },
  { key: "3M", n: 100, seed: 40404, vol0: 0.034, anchors: [[0, 2600], [0.46, 3900], [0.7, 15200], [0.86, 19000], [1, 17200]] },
  { key: "1Y", n: 132, seed: 50505, vol0: 0.042, anchors: [[0, 1150], [0.36, 2100], [0.6, 4200], [0.8, 19000], [1, 17200]] },
];

// Interpolate the trend price at t∈[0,1] (log-linear between anchors).
function tv2Trend(anchors: [number, number][], t: number) {
  for (let k = 1; k < anchors.length; k++) {
    if (t <= anchors[k][0]) {
      const [t0, p0] = anchors[k - 1];
      const [t1, p1] = anchors[k];
      const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return Math.exp(Math.log(p0) + (Math.log(p1) - Math.log(p0)) * f);
    }
  }
  return anchors[anchors.length - 1][1];
}

function tv2MakeCandles(tf: (typeof TV2_TF)[number]): Candle[] {
  const { n, seed, vol0, anchors } = tf;
  const rng = tv2Rand(seed);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const rows: Candle[] = [];
  let price = anchors[0][1];
  let sigma = vol0;
  for (let i = 0; i < n; i++) {
    const open = price;
    if (rng() < 0.08) sigma = vol0 * (1.5 + rng() * 1.4); // volatility shock…
    sigma = vol0 + (sigma - vol0) * 0.86; // …decaying back to base (clustering)
    const trendNow = tv2Trend(anchors, i / (n - 1));
    const trendNext = tv2Trend(anchors, (i + 1) / (n - 1));
    const drift = Math.log(trendNext / trendNow); // follow the trend…
    const revert = Math.log(trendNow / open) * 0.15; // …pulled back toward it
    const g = clamp(tv2Gauss(rng), -2.2, 2.2); // clip fat tails → no wild spikes
    const ret = drift + revert + g * sigma;
    // Keep candles hugging a realistic band around the trend so a single
    // outlier can't blow out the price scale.
    const close = clamp(open * Math.exp(ret), trendNow * 0.8, trendNow * 1.16);
    const hi0 = Math.max(open, close);
    const lo0 = Math.min(open, close);
    const move = hi0 - lo0;
    const wick = hi0 * sigma;
    const highCap = Math.max(hi0, trendNow * 1.18); // cap up-wicks near the trend
    const high = Math.min(highCap, hi0 + rng() * (move * 0.5 + wick));
    const low = Math.max(1, lo0 - rng() * (move * 0.5 + wick));
    const intensity = sigma > 0 ? Math.abs(ret) / sigma : 0; // big move → big vol
    // Round OHLC to whole units. Every rendered coordinate then derives from
    // integers via plain arithmetic (bit-identical on the Node SSR pass and the
    // browser), so the transcendental math above can't cause a hydration
    // mismatch — and whole-dollar OHLC reads cleaner too.
    const oR = Math.round(open);
    const cR = Math.round(close);
    rows.push({
      open: oR,
      close: cR,
      high: Math.round(high),
      low: Math.round(low),
      up: cR >= oR,
      vol: 0.28 + rng() * 0.35 + Math.min(1.5, intensity) * 0.5,
    });
    price = close;
  }
  const last = rows[n - 1]; // pin the final close to the live price (17.2K)
  last.close = Math.round(anchors[anchors.length - 1][1]);
  last.up = last.close >= last.open;
  last.high = Math.max(last.high, last.close);
  last.low = Math.min(last.low, last.close);
  // Normalize volume to 0..1, rounded to 3dp for the same SSR-stable reason.
  const vmax = rows.reduce((m, r) => Math.max(m, r.vol), 1e-4);
  for (const r of rows) r.vol = Math.round((r.vol / vmax) * 1000) / 1000;
  return rows;
}

// "Nice" round gridline values across [min,max] (TradingView-style price scale).
/* Chart callout markers. On a REAL mint these come from the Callout table via
   useTv2Callouts → useTv2Series, positioned by their actual call timestamp.
   generateChartCallouts(mint, demo) below is the PROCEDURAL FIXTURE and is
   reached only by the demo series builder. */

/** Procedural series — the DEMO fixture only (/trade-view-v2 with no mint).
 *  Real mints never reach this: they render from useTv2Series(). */
function tv2BuildSeries(
  tf: (typeof TV2_TF)[number],
  mint: string,
  demo: boolean
): Series {
  const candles = tv2MakeCandles(tf);
  const seen: Record<number, number> = {};
  const callouts = generateChartCallouts(mint, demo).map((co) => {
    const i = Math.round(co.at * (candles.length - 1));
    const stack = seen[i] ?? 0;
    seen[i] = stack + 1;
    return { i, co, stack };
  });
  return tv2SeriesFrom(candles, callouts);
}

/** Memoized per-mint demo series (built lazily, only for the fixture).
 *  Exported since round 36: the dock's semi-expanded chart uses it as the
 *  fallback when the indexer has no trades for a (mock/preview) mint.
 *  FIXTURE: `demo` is REQUIRED — the viewer's demo switch for the dock, or
 *  "this token IS the design fixture" here — and with it false the answer is
 *  empty (no range has a series), so the caller renders its empty chart. The
 *  memo only ever holds the demo build (viewer-independent fixture data). */
const TV2_DEMO_SERIES_CACHE = new Map<string, Record<string, Series>>();
const TV2_NO_DEMO_SERIES: Record<string, Series> = {};
export function tv2DemoSeries(
  mint: string,
  demo: boolean
): Record<string, Series> {
  if (!demo) return TV2_NO_DEMO_SERIES;
  let hit = TV2_DEMO_SERIES_CACHE.get(mint);
  if (!hit) {
    hit = Object.fromEntries(
      TV2_TF.map((tf) => [tf.key, tv2BuildSeries(tf, mint, true)])
    );
    TV2_DEMO_SERIES_CACHE.set(mint, hit);
  }
  return hit;
}
const TV2_RANGES = TV2_TF.map((t) => t.key);

// K-formatted price for the scale + OHLC readout (17200 → "17.2K", 2170 → "2.17K").
export function tv2FmtK(v: number) {
  return (v / 1000).toFixed(v >= 10000 ? 1 : 2) + "K";
}

// Token supply used to convert market cap → price for the Price/MCap toggle (a
// pump.fun-style 1B supply, matching CLOSE / 1_000_000_000 used for the popover).
/** DEPRECATED fixture supply. The real divisor for market-cap→price is the
 *  indexer's own circulating supply (marketCapUsd / priceUsd) — a bonding-curve
 *  token mid-climb has far fewer than 1e9 tokens circulating, so dividing by
 *  this constant reported a price off by 1e9/circulating. Kept only as the
 *  fallback when the launch has no USD price at all. */
export const TV2_SUPPLY = 1_000_000_000;
// Price formatter for the toggle's Price mode — market caps of ~15–18K map to
// sub-cent prices, so show 3 significant figures (e.g. 17.2K MC → 0.0000172).
export function tv2FmtPrice(v: number) {
  if (v >= 1) return v.toFixed(2);
  if (v <= 0) return "0";
  return v.toPrecision(3);
}

// The real TradingView chart (lightweight-charts v4), dynamic-imported ssr:false
// so the charting library never runs on the server — the same guard the app's
// live token chart uses. It draws the candles + volume + the coordinate-mapped
// callout overlay; ChartPanel just overlays the OHLC readout on top.
const MaxAiTv2Embed = dynamic(
  () => import("@/features/max-ai/sigma/MaxAiTv2Embed").then((m) => m.MaxAiTv2Embed),
  { ssr: false }
);
const Tv2Chart = dynamic(() => import("./Tv2Chart"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center gap-1.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-2 w-2 animate-pulse rounded-full bg-[#4ade80]/70"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  ),
});

/** The chart — the real lightweight-charts candlestick + volume view (Tv2Chart),
 *  with the OHLC readout + active-indicator legend overlaid on top. The chart
 *  area stays a fixed 430px tall (unchanged). */
function ChartPanel({
  series,
  ui,
  pair,
  rangeLabel,
  supply,
  scaled,
}: {
  series: Series;
  ui: ChartUi;
  pair: string;
  rangeLabel: string;
  /** Real circulating supply (marketCapUsd / priceUsd). */
  supply: number;
  /** False when the series is in RAW price units (no USD scale available) —
   *  the axis must not then claim to be a market cap. */
  scaled: boolean;
}) {
  const { ohlc } = series;
  // OHLC readout follows the Price/MCap toggle (same values, different units).
  const fmt = (v: number) =>
    !scaled ? v.toPrecision(4) : ui.priceMode ? tv2FmtPrice(v / supply) : tv2FmtK(v);
  return (
    <div className="relative h-[430px] select-none">
      {/* OHLC readout — top-left, above the chart canvas */}
      <div className="absolute left-1 top-1 z-10 text-[12px]">
        <div className="flex flex-wrap items-center gap-x-2 text-[#c9d1c9]">
          <span>
            {pair}{" "}
            {!scaled
              ? "Relative price (no USD feed)"
              : ui.priceMode
                ? "Price (USD)"
                : "Market Cap (USD)"}{" "}
            · {rangeLabel} · Sigma
          </span>
          <span className="text-[#8b938b]">
            O<span className="text-[#4ade80]">{fmt(ohlc.o)}</span> H
            <span className="text-[#4ade80]">{fmt(ohlc.h)}</span> L
            <span className="text-[#4ade80]">{fmt(ohlc.l)}</span> C
            <span className="text-[#4ade80]">{fmt(ohlc.c)}</span>
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 text-[#8b938b]">
          Volume
          <span className="flex h-4 w-5 items-center justify-center rounded border border-[#2a2e2a] text-[9px]">
            ^
          </span>
        </div>
        {/* Active-indicator legend */}
        {ui.indicators.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {INDICATORS.filter((ind) => ui.indicators.includes(ind.key)).map((ind) => (
              <span
                key={ind.key}
                className="flex items-center gap-1 text-[10px] font-semibold"
                style={{ color: ind.color }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: ind.color }}
                />
                {ind.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Real TradingView chart + coordinate-mapped callout bubbles.
          wheelScrollsPage: this is the one mount that lives inside a
          SCROLLING document — the 430px chart pane covers the whole lower
          half of the fold at 1440×790, and while the chart handled the wheel
          it preventDefault()ed every tick there, so About / Holders / Audit /
          Recent callouts were unreachable by scrolling. Drag-to-pan, pinch,
          axis-drag and double-click-reset are unchanged. */}
      {MAX_AI_EMBED ? (
        // Flagged (NEXT_PUBLIC_MAX_AI_EMBED): the same chart, with the Max AI
        // widget laid over it. Flag off → the line below, byte for byte.
        <MaxAiTv2Embed series={series} ui={ui} Chart={Tv2Chart} />
      ) : (
        <Tv2Chart series={series} ui={ui} wheelScrollsPage />
      )}
    </div>
  );
}

/** Bottom chart footer — TV-style range row + clock + scale modes. The range
 *  row is now live: clicking a range swaps the chart series (state lives in the
 *  parent ChartSection). */
/** Chart footer row's one-line design width (measured: ~462px). */
const CHART_FOOTER_DESIGN_W = 470;

function ChartFooter({
  range,
  onRange,
  ui,
}: {
  range: string;
  onRange: (r: string) => void;
  ui: ChartUi;
}) {
  const [indOpen, setIndOpen] = useState(false);
  useEscapeToClose(indOpen, () => setIndOpen(false));
  // The range+tools and clock/scale groups need ~462px on one line; at
  // phone widths that pushed the page to 482px at 390. Below the design
  // width the row scales as one (useFitZoom) instead of spilling.
  const fit = useFitZoom(CHART_FOOTER_DESIGN_W);
  return (
    <div ref={fit.ref} className="border-t border-white/[0.05] pt-2">
    <div
      className="flex items-center justify-between text-[12.5px]"
      style={fit.style}
    >
      <div className="flex items-center gap-1">
        {TV2_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => onRange(r)}
            className={cx(
              "rounded px-2 py-0.5 font-semibold transition",
              range === r ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
            )}
          >
            {r}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/[0.08]" />
        {/* ("Go to date" calendar removed — there was no date-jump behavior
            behind it; the range buttons are the real navigation.) */}

        {/* Chart tools — same line as the range buttons. Icons use the
            chart UI palette (muted → white/green). */}
        <div className="ml-5 flex items-center gap-2.5">
          {/* Crosshair tool */}
          <button
            type="button"
            aria-label="Crosshair"
            aria-pressed={ui.crosshair}
            title="Crosshair"
            onClick={() => ui.setCrosshair(!ui.crosshair)}
            className={cx(
              "transition",
              ui.crosshair ? "text-[#4ade80]" : "text-[#8b938b] hover:text-white"
            )}
          >
            <Crosshair size={15} />
          </button>
          {/* RSI / EMA indicators dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-label="Indicators"
              aria-expanded={indOpen}
              title="Indicators (RSI / EMA / SMA)"
              onClick={() => setIndOpen((o) => !o)}
              className={cx(
                "flex items-center gap-0.5 transition",
                ui.indicators.length > 0
                  ? "text-[#4ade80]"
                  : "text-[#8b938b] hover:text-white"
              )}
            >
              <Activity size={15} />
              <ChevronDown size={11} className={cx("transition", indOpen && "rotate-180")} />
            </button>
            {indOpen && (
              <>
                <button
                  type="button"
                  aria-hidden
                  tabIndex={-1}
                  onClick={() => setIndOpen(false)}
                  className="fixed inset-0 z-40 cursor-default"
                />
                <div className="absolute bottom-[calc(100%+8px)] left-0 z-50 w-[184px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                  <div className="px-2 pb-1 pt-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#8b938b]">
                    Moving averages
                  </div>
                  {INDICATORS.map((ind) => {
                    const on = ui.indicators.includes(ind.key);
                    return (
                      <button
                        key={ind.key}
                        type="button"
                        onClick={() => ui.toggleIndicator(ind.key)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] font-semibold transition hover:bg-white/[0.05]"
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: ind.color }}
                          />
                          <span className={on ? "text-white" : "text-[#c9d1c9]"}>
                            {ind.label}
                          </span>
                        </span>
                        {on && <Check size={14} className="text-[#4ade80]" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 tabular-nums text-[#8b938b]">
        <span>{useUtcClock()}</span>
        <span className="h-4 w-px bg-white/[0.08]" />
        {/* Price-scale modes — now live. % = percentage axis, log =
            logarithmic axis, auto = normal autoscale. Active mode adopts
            the green the static "auto" always wore. */}
        <button
          type="button"
          aria-pressed={ui.scaleMode === "percent"}
          onClick={() =>
            ui.setScaleMode(ui.scaleMode === "percent" ? "auto" : "percent")
          }
          className={ui.scaleMode === "percent" ? "font-semibold text-[#4ade80]" : "hover:text-white"}
        >
          %
        </button>
        <button
          type="button"
          aria-pressed={ui.scaleMode === "log"}
          onClick={() =>
            ui.setScaleMode(ui.scaleMode === "log" ? "auto" : "log")
          }
          className={ui.scaleMode === "log" ? "font-semibold text-[#4ade80]" : "hover:text-white"}
        >
          log
        </button>
        <button
          type="button"
          aria-pressed={ui.scaleMode === "auto"}
          onClick={() => ui.setScaleMode("auto")}
          className={ui.scaleMode === "auto" ? "font-semibold text-[#4ade80]" : "hover:text-white"}
        >
          auto
        </button>
      </div>
    </div>
    </div>
  );
}

/** Chart card body — owns the active timeframe so the bottom range selector
 *  (1D/5D/1M/3M/1Y) swaps the candle series + price scale live. */
function ChartSection() {
  const [range, setRange] = useState("1D");
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [showGrid, setShowGrid] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [crosshair, setCrosshair] = useState(false);
  const [indicators, setIndicators] = useState<IndicatorKey[]>([]);
  const [showBubbles, setShowBubbles] = useState(true);
  const [priceMode, setPriceMode] = useState(false); // default: market cap
  const [scaleMode, setScaleMode] = useState<ScaleMode>("auto");
  const ui: ChartUi = {
    chartType,
    setChartType,
    showGrid,
    setShowGrid,
    showVolume,
    setShowVolume,
    crosshair,
    setCrosshair,
    indicators,
    toggleIndicator: (k) =>
      setIndicators((cur) =>
        cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]
      ),
    showBubbles,
    setShowBubbles,
    priceMode,
    setPriceMode,
    scaleMode,
    setScaleMode,
    rangeLabel: range,
  };
  const TOKEN = useTv2Display();
  // Express the chart in MARKET CAP so its y-axis matches the header readout.
  // The ratio is the indexer's own (marketCap / price), not one we invent; null
  // when the SOL oracle left USD prices empty, in which case the chart plots the
  // raw traded price instead of pretending to know a cap.
  const mcapScale =
    TOKEN.priceUsd > 0 && TOKEN.marketCapUsd > 0 ? TOKEN.marketCapUsd : null;
  // Real callers for this mint — placed on the candle covering their actual
  // call time. `rows` is memoized by the hook, so this identity is stable and
  // doesn't re-fire the series fetch every render.
  const { rows: calloutRows } = useTv2Callouts(TOKEN.mint);
  const real = useTv2Series(TOKEN.mint, range, mcapScale, calloutRows);
  // The demo fixture has no trades to chart; only it falls back to the
  // procedural series. Real mints show a loading/empty/error state instead.
  const isDemo = TOKEN.mint === TV2_DEMO_TOKEN.launch.mint;
  // Real circulating supply, from the indexer's own cap/price pair. Falls back
  // to the fixture constant only when there is no USD price to divide by.
  const supply =
    TOKEN.priceUsd > 0 && TOKEN.marketCapUsd > 0
      ? TOKEN.marketCapUsd / TOKEN.priceUsd
      : TV2_SUPPLY;
  const series =
    real.series ??
    (isDemo
      ? tv2DemoSeries(TOKEN.mint, isDemo)[range] ??
        tv2DemoSeries(TOKEN.mint, isDemo)["1D"]
      : null);
  return (
    <>
      <MarketCapBlock />
      <ChartControls ui={ui} />
      {series ? (
        <ChartPanel
          series={series}
          ui={ui}
          pair={`${TOKEN.ticker.replace(/^\$/, "")}/USD`}
          rangeLabel={range}
          supply={supply}
          scaled={mcapScale != null}
        />
      ) : (
        <ChartEmpty state={real} ticker={TOKEN.ticker} />
      )}
      <ChartFooter range={range} onRange={setRange} ui={ui} />
    </>
  );
}

/** Live UTC clock for the chart footer. Starts empty so the server-rendered
 *  HTML and the first client render agree, then ticks every second. */
function useUtcClock(): string {
  const [now, setNow] = useState("");
  useEffect(() => {
    const tick = () =>
      setNow(new Date().toISOString().slice(11, 19) + " UTC");
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Honest stand-in when there's no real series to draw. A token with no trades
 *  gets "no trades yet" — never a procedurally generated chart that would read
 *  as real price history. Height matches ChartPanel so the layout doesn't jump. */
function ChartEmpty({
  state,
  ticker,
}: {
  state: { loading: boolean; empty: boolean; error: string | null };
  ticker: string;
}) {
  const [title, sub] = state.loading
    ? ["Loading chart…", "Fetching trade history"]
    : state.error
      ? ["Chart unavailable", state.error]
      : [`No trades yet`, `${ticker} hasn't traded in this window`];
  return (
    <div className="flex h-[420px] flex-col items-center justify-center gap-1.5 rounded-xl border border-[#232723] bg-[#101310]">
      <Activity size={20} className={cx("text-[#4d564d]", state.loading && "animate-pulse")} />
      <div className="text-[14px] font-semibold text-[#8b938b]">{title}</div>
      <div className="text-[12px] text-[#646c64]">{sub}</div>
    </div>
  );
}

/** About card — green left accent + sparkle chip + description. */
/* ── Token metadata (CHANGE #5) — the About copy is TokenLaunch.description.
   It now arrives with the rest of the token from the server component that
   resolved the mint (see /trade-view-v2/[mint]), so there's no client fetch and
   no loading flicker; /api/launchpad/metadata is the equivalent client route. */
// "Xs/Xm/Xh/Xd ago" — derived from liveAt ?? createdAt (matches serializeForCard).
function relativeAge(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Rewards to holders — the Gold holder's Enroll / Claim, which used to live
 *  only on the legacy TokenTradingView that no surface routes to any more.
 *  Solana: GoldRewardsBlock (renders nothing unless the chain holds a
 *  GoldConfig for the mint). Robinhood: EvmGoldRewardsBlock, only when the
 *  locked split carries a holders share (the curve deploys a SigmaGoldToken
 *  then and only then). Never for an external pair — no Sigma mint, no vault. */
function GoldRewardsCard() {
  const TOKEN = useTv2Display();
  const launch = useTv2Launch();
  if (!TOKEN.isSigma) return null;
  const split = splitFromFeatures(launch.features);
  if (launch.chain === "robinhood") {
    return <EvmGoldRewardsBlock token={launch.mint} ticker={launch.ticker} split={split} />;
  }
  // Only a row that says it reflects (a holders share, or a pre-pivot Gold /
  // Golden Hour row) — so a plain token's page never carries the block's
  // "program id not set" line or a wasted chain read.
  const goldish = (split?.holdersBps ?? 0) > 0 || launch.features.gold || launch.features.goldenHour;
  if (!goldish) return null;
  return <GoldRewardsBlock mint={launch.mint} ticker={launch.ticker} chain={launch.chain} split={split} />;
}

/** About card — the description is now dynamically populated from the token's
 *  backend metadata (fetched on mount, not hardcoded in the JSX). */
function AboutCard() {
  const TOKEN = useTv2Display();
  const age = TOKEN.age;
  return (
    // min-h matches the Audit card's height (201px) so the two sit level.
    <div className={cx(CARD, "relative min-h-[201px] overflow-hidden p-4")}>
      <span className="absolute inset-y-0 left-0 w-[3px] bg-[#4ade80]" />
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[14.5px] font-bold text-white">
          About {TOKEN.ticker}
          <span className="flex h-[18px] w-[18px] items-center justify-center rounded bg-[#12281a] text-[#4ade80]">
            <Sparkles size={11} />
          </span>
        </div>
        <span suppressHydrationWarning className="text-[12px] text-[#8b938b]">
          {age}
        </span>
      </div>
      <p className="mt-2 max-w-[720px] text-[13.5px] leading-relaxed text-[#c9d1c9]">
        {TOKEN.about ?? "No description provided."}
      </p>
    </div>
  );
}

/** Holders/Trades tabs + the holders table card (or the trades list). */
/* ── Shared row-actions menu (⋮) ─────────────────────────────────────────────
   The three-dot menu on every Holders row, Trades row, and Recent-callout item.
   Portalled + fixed-positioned so it never clips inside a card's overflow; closes
   on outside-click / Escape / scroll. Actions are wired through the SAME flows
   the terminal board rows use (useTokenQuote repost/quote/react + useShareDM,
   with the board's "coming soon" toasts for the two unwired live-room items) —
   see useRowMenuActions below; each host panel mounts the composer/DM modal
   OUTSIDE this menu so closing it never unmounts an open launcher. */
const ROW_MENU_ITEMS = [
  { icon: PenSquare, label: "Post" },
  { icon: Quote, label: "Quote Post" },
  { icon: Send, label: "Send via DM" },
  { icon: Clapperboard, label: "Reaction Video" },
  { icon: Pin, label: "Pin to Live Room" },
  { icon: MonitorPlay, label: "Video Overlay" },
] as const;

type RowMenuItem<L extends string> = { icon: typeof PenSquare; label: L };
/** Every row of a menu has an action — a label with none fails tsc, not
 *  the click (review 2026-10-23). */
type RowMenuActions<L extends string> = Record<L, () => void>;
type StandardMenuLabel = (typeof ROW_MENU_ITEMS)[number]["label"];
type HolderMenuLabel = (typeof HOLDER_MENU_ITEMS)[number]["label"];

/** The holder row's own ⋮ (founder 2026-10-23, beta item 28): share to
 *  feed, repost, quote post, and the reaction-video option already built. */
const HOLDER_MENU_ITEMS = [
  { icon: Share, label: "Share to feed" },
  { icon: Repeat, label: "Repost" },
  { icon: Quote, label: "Quote Post" },
  { icon: Clapperboard, label: "Reaction Video" },
] as const;

/** Per-panel wiring for RowMenu — mounted once by HoldersPanel / CalloutsCard
 *  (mirrors HoldersList: one useTokenQuote + useShareDM per list, handlers per
 *  row). Post / Quote Post / Reaction Video act on the token (the board rows'
 *  grammar — repost(launch) etc.); Send via DM carries the row's own payload. */
function useRowMenuActions() {
  const launch = useTv2Launch();
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { shareViaDM, dmModal } = useShareDM();
  /** Holder rows (beta item 28). "Share to feed" posts the holder's thesis
   *  (or their position) as the text over the token's Q-card; the other
   *  three are the token actions the board rows use. */
  const buildHolder = (dm: ShareDMPayload, thesis: string | null): RowMenuActions<HolderMenuLabel> => ({
    "Share to feed": () =>
      void repost(
        launch,
        thesis ? `${dm.title}'s thesis on $${launch.ticker}: “${thesis}”` : dm.message
      ),
    Repost: () => void repost(launch),
    "Quote Post": () => openQuote(launch),
    "Reaction Video": () => openReact(launch),
  });
  const build = (dm: ShareDMPayload): RowMenuActions<StandardMenuLabel> => ({
    Post: () => void repost(launch),
    "Quote Post": () => openQuote(launch),
    "Send via DM": () => shareViaDM(dm),
    "Reaction Video": () => openReact(launch),
    // Same stub copy as the board rows' standard ⋮ (TerminalTokenRow).
    "Pin to Live Room": () =>
      flashItemToast(`Pin to Live Room — coming soon for $${launch.ticker}`),
    "Video Overlay": () =>
      flashItemToast("Video Overlay — coming to Live Rooms"),
  });
  return { build, buildHolder, composer, dmModal };
}

function RowMenu<L extends string>({
  label = "Row actions",
  actions,
  items,
}: {
  label?: string;
  actions: RowMenuActions<L>;
  /** The menu's rows — the standard six, or a surface's own set. */
  items: readonly RowMenuItem<L>[];
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Right-aligned to the trigger, opening downward — flips upward near the
      // viewport bottom so the full menu always stays on screen.
      const MENU_H = 248;
      const below = r.bottom + 6;
      const top =
        below + MENU_H > window.innerHeight - 8 && r.top - 6 - MENU_H > 8
          ? r.top - 6 - MENU_H
          : below;
      setPos({ top, right: window.innerWidth - r.right });
    };
    place();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onScroll = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  // Move keyboard focus into the menu once it's mounted (role="menu" contract).
  useEffect(() => {
    if (open && pos) {
      menuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
        ?.focus();
    }
  }, [open, pos]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8b938b] transition hover:bg-white/[0.06] hover:text-white",
          open && "bg-white/[0.06] text-white"
        )}
      >
        <MoreVertical size={16} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: pos.top, right: pos.right }}
            className="fixed z-[350] w-[198px] overflow-hidden rounded-xl border border-[#2a2f2a] bg-[#151815] p-1 shadow-[0_18px_44px_-12px_rgba(0,0,0,0.85)]"
          >
            {items.map(({ icon: Icon, label: item }) => (
              <button
                key={item}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  btnRef.current?.focus();
                  actions[item]();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#c9d1c9] transition hover:bg-white/[0.06] hover:text-white"
              >
                <Icon size={15} className="shrink-0 text-[#8b938b]" />
                {item}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}

const HEART_COOLDOWN_MS = 60 * 60 * 1000;
const fmtCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/* ── Row heart + diamond (CHANGE #4) ─────────────────────────────────────────
   Reuses the app's live DiamondRewards bus (AppShell provides it on this route):
   tapping the heart flutters a heart UP, explodes a diamond burst at the diamond
   chip, and flies a diamond DOWN-AND-LEFT to the footer PTS counter. Null-safe
   (no-ops without the provider); one heart per asset per hour (localStorage) so
   diamonds can't be farmed. Stops its own click/keypress so it never triggers a
   parent row's click (modal). */
function RowHeartDiamond({
  id,
  hearts,
  diamonds,
  className,
  spread = false,
  wide = false,
  split = false,
}: {
  id: string;
  hearts: number;
  diamonds: number;
  className?: string;
  /** When true, push ◆ to the far LEFT and ♥ to the far RIGHT (callout cards). */
  spread?: boolean;
  /** Roomier gap between ◆ and ♥ so the metrics don't feel cramped (table rows). */
  wide?: boolean;
  /** Emit ◆ and ♥ as two independent grid cells (display:contents) so a parent
   *  grid distributes them evenly across the row (Holders/Trades tables, #3). */
  split?: boolean;
}) {
  const rewards = useDiamondRewards();
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [h, setH] = useState(hearts);
  const [d, setD] = useState(diamonds);

  useEffect(() => {
    try {
      const t = Number(window.localStorage.getItem(`sigma:heart:${id}`));
      if (Number.isFinite(t) && Date.now() - t < HEART_COOLDOWN_MS) setHearted(true);
    } catch {}
  }, [id]);

  return (
    <span
      className={cx(
        split
          ? "contents"
          : spread
            ? "flex w-full items-center justify-between"
            : wide
              ? "inline-flex items-center gap-6"
              : "inline-flex items-center gap-2.5",
        className
      )}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span
        ref={diamondChipRef}
        className={cx(
          "inline-flex items-center gap-1 text-[12px] font-bold tabular-nums text-[#4ade80]",
          split && "justify-self-center"
        )}
      >
        <DiamondGlyph size={13} className="shrink-0" />
        <span key={d} className="sigma-count-pop">
          {fmtCount(d)}
        </span>
      </span>
      <button
        type="button"
        aria-pressed={hearted}
        aria-label="Heart to earn a diamond"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (hearted) return;
          setHearted(true);
          setH((n) => n + 1);
          setD((n) => n + 1);
          try {
            window.localStorage.setItem(`sigma:heart:${id}`, String(Date.now()));
          } catch {}
          rewards?.rewardFromHeart({
            heartRect: e.currentTarget.getBoundingClientRect(),
            diamondRect: diamondChipRef.current?.getBoundingClientRect() ?? null,
            amount: 1,
          });
        }}
        className={cx(
          "inline-flex items-center gap-1 rounded p-0.5 text-[12px] font-bold tabular-nums transition-transform duration-150 hover:scale-110 active:scale-90",
          split && "justify-self-center",
          hearted ? "text-rose-300" : "text-[#fb7185] hover:text-rose-200"
        )}
      >
        <Heart
          size={12}
          fill="currentColor"
          strokeWidth={0}
          className={cx("shrink-0", hearted && "scale-110")}
        />
        <span key={h} className="sigma-count-pop">
          {fmtCount(h)}
        </span>
      </button>
    </span>
  );
}

/* ── Badge hydration (#4) ─────────────────────────────────────────────────────
   Resolves real gold-check / delta badges for the @handles the table renders via
   the batched /api/badges/by-handle route (which wraps the app's real
   getBadgesForUsers). Handles that map to a real user with badges override the
   sample badges on the mock rows; everything else falls back to the row's own
   `badges`. Keyed on the joined handle list so it fetches once; null-safe (a
   failed request just keeps the fallback badges). */
function useHandleBadges(handles: string[]): Record<string, UserBadge[]> {
  const [map, setMap] = useState<Record<string, UserBadge[]>>({});
  const key = handles.join(",");
  useEffect(() => {
    const list = key ? key.split(",") : [];
    if (list.length === 0) return;
    let alive = true;
    fetch("/api/badges/by-handle", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handles: list }),
    })
      .then((r) => (r.ok ? r.json() : { badges: {} }))
      .then((d) => {
        if (alive && d && typeof d.badges === "object" && d.badges) setMap(d.badges);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  return map;
}

/** Holders tab header (tabs · Top 10 · Bubble map) one-line design width
 *  (measured: ~273px with a 2-dp Top 10 figure). */
const HOLDERS_HEAD_DESIGN_W = 290;

function HoldersPanel() {
  const TOKEN = useTv2Display();
  const [tab, setTab] = useState<"holders" | "trades">("holders");
  // "Trades" reads "Swaps" (founder 2026-10-23, beta item 25).
  const TAB_LABEL: Record<"holders" | "trades", string> = { holders: "Holders", trades: "Swaps" };
  const [holderIdx, setHolderIdx] = useState<number | null>(null);
  const holders = useTv2Holders(TOKEN.mint);
  const holdersHeadFit = useFitZoom(HOLDERS_HEAD_DESIGN_W);
  // THESES (founder 2026-10-23, beta item 27): a holder's written
  // conviction, inline on their row — the latest callout quote the holder
  // posted on this token, with its heart count. Liked theses float up:
  // rows with a thesis sort by hearts first, the rest keep their rank.
  // Only holders can post one (the thesis route checks the holding).
  const thesisCallouts = useTv2Callouts(TOKEN.mint);
  const [heartBumps, setHeartBumps] = useState<Record<string, number>>({});
  // A re-read (after a post) carries the server's counts, hearts included:
  // the optimistic bumps fold into it rather than stacking on top.
  useEffect(() => {
    setHeartBumps({});
  }, [thesisCallouts.rows]);
  const thesisByHandle = useMemo(() => {
    const m = new Map<string, { id: string; text: string; hearts: number; time: string }>();
    // rows arrive newest first — the first with a note per handle is the latest
    for (const c of thesisCallouts.rows) {
      if (!c.note || !c.handle) continue;
      const key = c.handle.toLowerCase();
      if (!m.has(key)) m.set(key, { id: c.key, text: c.note, hearts: (c.hearts ?? 0) + (heartBumps[c.key] ?? 0), time: c.time });
    }
    return m;
  }, [thesisCallouts.rows, heartBumps]);
  const thesisFor = (handle: string | null) => (handle ? thesisByHandle.get(handle.toLowerCase()) ?? null : null);
  const rankedHolders = useMemo(() => {
    const withThesis = holders.rows.filter((h) => thesisFor(h.handle));
    const without = holders.rows.filter((h) => !thesisFor(h.handle));
    withThesis.sort((a, b) => (thesisFor(b.handle)?.hearts ?? 0) - (thesisFor(a.handle)?.hearts ?? 0) || a.rank - b.rank);
    return [...withThesis, ...without];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holders.rows, thesisByHandle]);
  const me = useWalletMe(true);
  // The composer is offered on the thesis route's own answer (GET: the same
  // live holding read its POST makes), so EVERY holder sees it — not only
  // the top-N sample's linked wallets (review 2026-10-23). The sample is the
  // fallback while that read is in flight or for a token without a launch.
  const [viewerHolder, setViewerHolder] = useState<boolean | null>(null);
  useEffect(() => {
    setViewerHolder(null);
    if (!me?.username) return;
    let cancelled = false;
    fetch(`/api/launchpad/${encodeURIComponent(TOKEN.mint)}/thesis`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { holder?: boolean } | null) => {
        if (!cancelled && d && typeof d.holder === "boolean") setViewerHolder(d.holder);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [TOKEN.mint, me?.username]);
  const sampleSaysHolder = !!me?.username && holders.rows.some((h) => h.handle?.toLowerCase() === me.username?.toLowerCase());
  const viewerIsHolder = viewerHolder ?? sampleSaysHolder;
  const [thesisDraft, setThesisDraft] = useState("");
  const [thesisBusy, setThesisBusy] = useState(false);
  const [thesisNote, setThesisNote] = useState<string | null>(null);
  const [thesisOpen, setThesisOpen] = useState(false);
  async function postThesis() {
    const quote = thesisDraft.trim();
    if (!quote || thesisBusy) return;
    setThesisBusy(true);
    setThesisNote(null);
    try {
      const res = await fetch(`/api/launchpad/${encodeURIComponent(TOKEN.mint)}/thesis`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quote }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setThesisNote(
          res.status === 401
            ? "Sign in to post a thesis."
            : data.error === "NOT_A_HOLDER"
              ? `Only holders can post a thesis on ${TOKEN.ticker}.`
              : data.error === "NO_WALLET"
                ? "Connect a wallet that holds the token first."
                : res.status === 429
                  ? "Slow down — try again in a moment."
                  : "Couldn't post the thesis. Try again."
        );
        return;
      }
      setThesisDraft("");
      setThesisOpen(false);
      setThesisNote("Thesis posted.");
      thesisCallouts.reload?.();
    } catch {
      setThesisNote("Couldn't reach Sigma. Try again.");
    } finally {
      setThesisBusy(false);
    }
  }
  async function heartThesis(id: string) {
    setHeartBumps((b) => ({ ...b, [id]: (b[id] ?? 0) + 1 }));
    try {
      const res = await fetch(`/api/callouts/${id}/heart`, { method: "POST" });
      if (!res.ok) {
        setHeartBumps((b) => ({ ...b, [id]: (b[id] ?? 0) - 1 }));
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setThesisNote(
          data.error === "OWN_CALLOUT" ? "You can't heart your own thesis." : res.status === 401 ? "Sign in to heart a thesis." : "Couldn't heart that thesis right now."
        );
      }
    } catch {
      setHeartBumps((b) => ({ ...b, [id]: (b[id] ?? 0) - 1 }));
    }
  }
  // Paginated holders (founder 2026-08-10: the list scrolled endlessly on
  // 13" screens). Client-side pages over the fetched top set; absolute
  // indices are preserved so ranks and the profile-modal hook stay honest.
  const HOLDERS_PAGE = 20;
  const [holderPage, setHolderPage] = useState(0);
  const holderPageCount = Math.max(
    1,
    Math.ceil(holders.rows.length / HOLDERS_PAGE)
  );
  useEffect(() => {
    setHolderPage(0);
  }, [TOKEN.mint]);
  // Clamp when the row set SHRINKS under the current page (the demo→real
  // holder swap goes 24 rows → ≤20): an out-of-range page rendered an empty
  // table with the pager gone — no way back.
  useEffect(() => {
    setHolderPage((p) => Math.min(p, holderPageCount - 1));
  }, [holderPageCount]);
  const pagedHolders = rankedHolders.slice(
    holderPage * HOLDERS_PAGE,
    (holderPage + 1) * HOLDERS_PAGE
  );
  // 200 = the trades route's MAX_LIMIT — paged locally below (the tab used
  // to render its 50-row default as one unpaginated scroll).
  const trades = useTv2Trades(TOKEN.mint, "all", 200);
  const TRADES_PAGE = 20;
  const [tradePage, setTradePage] = useState(0);
  const tradePageCount = Math.max(
    1,
    Math.ceil(trades.rows.length / TRADES_PAGE)
  );
  // Same shrink clamp as holders: the demo→real swap can drop the row set
  // under the current page.
  useEffect(() => {
    setTradePage((p) => Math.min(p, tradePageCount - 1));
  }, [tradePageCount]);
  const pagedTrades = trades.rows.slice(
    tradePage * TRADES_PAGE,
    (tradePage + 1) * TRADES_PAGE
  );
  // Row ⋮ actions — one composer/DM-modal mount for the whole panel
  // (HoldersList's pattern), handlers built per row.
  const rowMenu = useRowMenuActions();
  // Real badges keyed by lowercased @handle — only wallets that actually resolve
  // to a Sigma user have one, so unlinked wallets simply get no badge row.
  const realBadges = useHandleBadges([
    ...holders.rows.map((h) => h.handle).filter((h): h is string => !!h),
    ...trades.rows.map((t) => t.handle).filter((h): h is string => !!h),
  ]);
  const badgesFor = (handle: string | null) =>
    handle ? realBadges[handle.toLowerCase()] ?? NO_BADGES : NO_BADGES;

  // Segmented Trades/Holders switch — sits at the TOP-LEFT of the card header
  // (Trades first, then Holders); shared by both tabs.
  const tabSwitch = (
    <div className="flex shrink-0 items-center gap-1 rounded-lg border border-[#232723] bg-[#161916] p-1">
      {(["trades", "holders"] as const).map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => setTab(t)}
          className={cx(
            "h-7 rounded-md px-3 text-[12.5px] font-bold capitalize transition",
            tab === t
              ? "bg-[#122016] text-white ring-1 ring-inset ring-[#4ade80]/70"
              : "text-[#8b938b] hover:text-white"
          )}
        >
          {TAB_LABEL[t]}
        </button>
      ))}
    </div>
  );

  return (
    <div className={cx(CARD, "p-4")}>
      {tab === "holders" ? (
          <>
            {/* Tabs · Top 10 · Bubble map stay one row; under the design
                width the row scales as one (useFitZoom) rather than running
                past the viewport on a phone. */}
            <div ref={holdersHeadFit.ref}>
            <div
              className="flex items-center justify-between gap-3"
              style={holdersHeadFit.style}
            >
              {tabSwitch}
              <div className="flex shrink-0 items-center gap-2">
                <span
                  title="Share of circulating supply (the bonding-curve vault is excluded)"
                  className="text-[12.5px] font-semibold text-[#8b938b]"
                >
                  {/* Same 2-dp precision as the rows and the Audit tile. The
                      route's denominator is circulating supply (curve vault
                      excluded) — the column header and the hover say so. */}
                  {holders.top10Pct != null
                    ? `Top 10 hold ${holders.top10Pct.toFixed(2)}%`
                    : ""}
                </span>
                {/* No holder bubble-map surface exists yet (BubbleMapPanel is
                    the multi-token universe map, not a per-holder view), so
                    this says so honestly — the house toast the board's
                    unwired ⋮ actions use — instead of doing nothing. */}
                <button
                  type="button"
                  onClick={() => flashItemToast("Bubble map — coming soon")}
                  className="h-9 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[13px] font-semibold text-[#c9d1c9] transition hover:text-white"
                >
                  Bubble map
                </button>
              </div>
            </div>
            </div>

            {/* Table */}
            {/* overflow-x-auto + a 520px floor: the seven-track grid's label
                min-content (~490px) spilled out of the squeezed left column
                below ~1310px viewports with no scroll. Header and rows share
                the min-w so the sticky column alignment can't drift. */}
            <div className="mt-4 overflow-x-auto">
              <div className="min-w-[520px]">
              <div className="grid grid-cols-[minmax(150px,1.3fr)_1fr_1fr_1fr_1fr_1fr_32px] items-center border-b border-[#1e211e] pb-2 text-[12.5px] font-medium text-[#8b938b]">
                <span>Holder</span>
                <span className="text-center">% circulating</span>
                <span className="flex items-center justify-center gap-1">
                  Entry mcap <Info size={12} />
                </span>
                <span className="text-center">PnL</span>
                <span className="text-center">Diamonds</span>
                <span className="text-center">Hearts</span>
                <span />
              </div>
              {/* Post a thesis — holders only (beta item 27). The route
                  re-checks the holding on a live read; this only decides
                  whether to offer the composer. */}
              {viewerIsHolder && (
                <div className="border-b border-[#191c19] py-2" data-testid="tv2-thesis-composer">
                  {thesisOpen ? (
                    <div className="space-y-1.5">
                      <textarea
                        value={thesisDraft}
                        onChange={(e) => setThesisDraft(e.target.value)}
                        maxLength={280}
                        rows={2}
                        placeholder={`Your thesis on ${TOKEN.ticker} — why you hold`}
                        className="w-full resize-none rounded-lg border border-[#232723] bg-[#0f120f] px-3 py-2 text-[13px] text-white placeholder:text-[#5b635b] focus:border-[#4ade80]/50 focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button type="button" onClick={() => setThesisOpen(false)} className="h-8 rounded-lg px-3 text-[12px] font-bold text-[#8b938b] transition hover:text-white">
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={postThesis}
                          disabled={thesisBusy || thesisDraft.trim().length < 3}
                          className="h-8 rounded-lg bg-[#4ade80] px-3.5 text-[12px] font-bold text-[#052e16] transition hover:bg-[#86efac] disabled:opacity-50"
                        >
                          {thesisBusy ? "Posting…" : "Post thesis"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setThesisOpen(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2b4a36] bg-[#12281a] px-3 text-[12px] font-bold text-[#4ade80] transition hover:bg-[#16331f]"
                    >
                      <PenSquare size={13} /> Post your thesis
                    </button>
                  )}
                </div>
              )}
              {thesisNote && (
                <p role="status" className="py-1.5 text-[12px] text-[#c9d1c9]">
                  {thesisNote}
                </p>
              )}
              {holders.loading ? (
                <TableState text="Reading holders from chain…" pulse />
              ) : holders.error ? (
                <TableState text="Holder data unavailable — chain read failed." />
              ) : holders.rows.length === 0 ? (
                <TableState text={`No holders found for ${TOKEN.ticker} yet.`} />
              ) : (
                pagedHolders.map((h, pageIdx) => {
                const hi = holderPage * HOLDERS_PAGE + pageIdx;
                return (
                // Clicking a holder opens their profile modal (#4).
                <div
                  key={h.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setHolderIdx(hi)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setHolderIdx(hi);
                    }
                  }}
                  className="grid cursor-pointer grid-cols-[minmax(150px,1.3fr)_1fr_1fr_1fr_1fr_1fr_32px] items-center border-b border-[#191c19] py-3.5 transition last:border-0 hover:bg-white/[0.03]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Tv2Img
                      src={h.avatarUrl}
                      alt=""
                      hidden
                      seed={h.fullWallet ?? h.key}
                      className="h-9 w-9 shrink-0 rounded-lg object-cover text-[15px]"
                    />
                    {/* Identity (beta item 25): on a Sigma launch a resolved
                        holder leads with @handle + affiliate badges and the
                        wallet drops to the subline; an unresolved wallet, and
                        every row on an external pair, keeps the address with
                        the Dev tag. */}
                    {TOKEN.isSigma && h.handle ? (
                      <span className="min-w-0" data-testid="tv2-holder-identity-handle">
                        <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold text-white">
                          <span className="truncate">@{h.handle}</span>
                          <BadgeRow badges={badgesFor(h.handle)} size={12} />
                          {h.isDev && (
                            <span className="rounded bg-[#2a2015] px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase tracking-wide text-[#eab308]">
                              Dev
                            </span>
                          )}
                        </span>
                        <span className="block truncate font-mono text-[11.5px] font-medium text-[#8b938b]">
                          {h.wallet}
                        </span>
                        {thesisFor(h.handle) && (
                          <span className="mt-1 block max-w-[320px] text-[12px] leading-snug text-[#c9d1c9]" data-testid="tv2-holder-thesis">
                            “{thesisFor(h.handle)!.text}”
                            <span className="ml-1.5 text-[11px] text-[#8b938b]">· holds {h.balance} ({h.supply}) · PnL —</span>
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="min-w-0" data-testid="tv2-holder-identity-wallet">
                        <span className="block truncate font-mono text-[13.5px] font-semibold text-white">
                          {h.wallet}
                          {h.isDev && (
                            <span className="ml-1.5 rounded bg-[#2a2015] px-1.5 py-0.5 font-sans text-[10px] font-bold uppercase tracking-wide text-[#eab308]">
                              Dev
                            </span>
                          )}
                        </span>
                        <span className="flex min-w-0 items-center text-[12px] font-medium text-[#8b938b]">
                          <span className="truncate">
                            {h.handle ? `@${h.handle}` : `${h.balance} ${TOKEN.ticker}`}
                          </span>
                          {h.handle && <BadgeRow badges={badgesFor(h.handle)} size={12} />}
                        </span>
                      </span>
                    )}
                  </span>
                  <span className="text-center text-[13.5px] font-semibold tabular-nums text-[#e6eae6]">
                    {h.supply}
                  </span>
                  {/* Entry mcap / PnL / Diamonds have no backing store — see
                      /api/launchpad/[mint]/holders. Shown as "—", never derived.
                      Hearts: the row's THESIS hearts (beta item 27). */}
                  <span className="text-center text-[13.5px] font-semibold tabular-nums text-[#4d564d]">
                    —
                  </span>
                  <span className="text-center text-[13.5px] font-semibold tabular-nums text-[#4d564d]" title="No position snapshots exist yet — PnL is not derived">
                    —
                  </span>
                  <span className="text-center text-[13.5px] font-semibold tabular-nums text-[#4d564d]">
                    —
                  </span>
                  <span className="flex justify-center" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    {(() => {
                      const th = thesisFor(h.handle);
                      return th ? (
                        <button
                          type="button"
                          onClick={() => void heartThesis(th.id)}
                          aria-label={`Heart this thesis (${th.hearts})`}
                          data-testid="tv2-thesis-heart"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12.5px] font-bold tabular-nums text-[#fb7185] transition hover:bg-white/[0.06]"
                        >
                          <Heart size={13} fill="currentColor" /> {th.hearts}
                        </button>
                      ) : (
                        <span className="text-[13.5px] font-semibold tabular-nums text-[#4d564d]">—</span>
                      );
                    })()}
                  </span>
                  <span
                    className="flex justify-end"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <RowMenu
                      label={`Actions for ${h.handle ? "@" + h.handle : h.wallet}`}
                      items={HOLDER_MENU_ITEMS}
                      actions={rowMenu.buildHolder(
                        {
                          // DM payload — HoldersList's holder-share grammar.
                          title: h.handle ? `@${h.handle}` : h.wallet,
                          subtitle: `${h.supply} of ${TOKEN.ticker}`,
                          avatarUrl: h.avatarUrl ?? undefined,
                          message: `${h.handle ? `@${h.handle}` : h.wallet} holds ${h.supply} of ${TOKEN.ticker}`,
                        },
                        thesisFor(h.handle)?.text ?? null
                      )}
                    />
                  </span>
                </div>
              );
              })
              )}
              {holderPageCount > 1 && (
                <div className="mt-3 flex items-center justify-between">
                  <button
                    type="button"
                    disabled={holderPage === 0}
                    onClick={() => setHolderPage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-[#232723] bg-[#161916] px-3 py-1.5 text-[12px] font-semibold text-[#c9d1c9] transition enabled:hover:border-white/20 enabled:hover:text-white disabled:opacity-40"
                  >
                    ← Prev
                  </button>
                  <span className="text-[11.5px] tabular-nums text-[#8b938b]">
                    {holderPage * HOLDERS_PAGE + 1}–
                    {Math.min((holderPage + 1) * HOLDERS_PAGE, holders.rows.length)} of{" "}
                    {holders.rows.length}
                  </span>
                  <button
                    type="button"
                    disabled={holderPage >= holderPageCount - 1}
                    onClick={() =>
                      setHolderPage((p) => Math.min(holderPageCount - 1, p + 1))
                    }
                    className="rounded-lg border border-[#232723] bg-[#161916] px-3 py-1.5 text-[12px] font-semibold text-[#c9d1c9] transition enabled:hover:border-white/20 enabled:hover:text-white disabled:opacity-40"
                  >
                    Next →
                  </button>
                </div>
              )}
              {holders.rows.length > 0 && (
                <p className="mt-3 text-[11.5px] leading-relaxed text-[#5f665f]">
                  {/* Never label a demo stand-in as an on-chain read — these
                      wallets are fixtures, and saying otherwise presents a
                      fabricated address as a real one. Keyed off the rows'
                      own provenance (useTv2Holders' `sample`), never a flag:
                      real chain rows read "Live from chain" whatever the
                      switch says. */}
                  {holders.sample
                    ? `Demo holder set, top ${holders.rows.length} by balance. Entry mcap, PnL, diamonds and hearts aren't indexed per-holder yet.`
                    : `Live from chain, top ${holders.rows.length} by balance (curve vault excluded). Entry mcap, PnL, diamonds and hearts aren't indexed per-holder yet.`}
                </p>
              )}
              </div>
            </div>
          </>
        ) : (
          /* Trades tab — recent buys/sells; tab switch at the top-left. */
          <>
            <div className="flex items-center gap-3">{tabSwitch}</div>
            <div className="mt-3">
              {trades.loading ? (
                <TableState text="Loading trades…" pulse />
              ) : trades.error ? (
                <TableState text="Trade feed unavailable." />
              ) : trades.rows.length === 0 ? (
                <TableState text={`No trades recorded for ${TOKEN.ticker} yet.`} />
              ) : (
                pagedTrades.map((t) => (
                <div
                  key={t.key}
                  className="grid grid-cols-[36px_minmax(0,1.6fr)_1fr_1fr_auto_auto] items-center gap-x-2.5 border-b border-[#191c19] py-3 last:border-0"
                >
                  <Tv2Img
                    src={t.avatarUrl}
                    alt=""
                    hidden
                    seed={t.fullWallet}
                    className="h-9 w-9 shrink-0 rounded-lg object-cover text-[15px]"
                  />
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {/* Same identity rule as the holders (beta item 25). */}
                      {TOKEN.isSigma && t.handle ? (
                        <>
                          <span className="truncate text-[13.5px] font-semibold text-white">@{t.handle}</span>
                          <BadgeRow badges={badgesFor(t.handle)} size={12} />
                          <span className="hidden truncate font-mono text-[11px] font-medium text-[#8b938b] sm:inline">
                            {t.wallet}
                          </span>
                        </>
                      ) : (
                        <span className="truncate font-mono text-[13.5px] font-semibold text-white">
                          {t.wallet}
                        </span>
                      )}
                      {t.isDev && (
                        <span className="shrink-0 rounded bg-[#2a2015] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#eab308]">
                          Dev
                        </span>
                      )}
                      {!TOKEN.isSigma && t.handle && (
                        <span className="flex shrink-0 items-center text-[12px] font-medium text-[#8b938b]">
                          <span>@{t.handle}</span>
                          <BadgeRow badges={badgesFor(t.handle)} size={12} />
                        </span>
                      )}
                      {t.venue === "amm" && (
                        <span className="shrink-0 rounded bg-[#1a2230] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#7dd3fc]">
                          DEX
                        </span>
                      )}
                    </span>
                    <span
                      className={cx(
                        "text-[12px] font-bold",
                        t.side === "BUY" ? "text-[#4ade80]" : "text-[#fb7185]"
                      )}
                    >
                      {t.side}{" "}
                      <span className="font-semibold text-[#c9d1c9]">
                        {t.amount}{" "}
                        {/* null usd = SOL/USD oracle down; SOL is still exact. */}
                        {t.usd && <span className="text-[#8b938b]">({t.usd})</span>}
                      </span>
                    </span>
                  </span>
                  {/* No per-trade engagement store exists. */}
                  <span className="text-center text-[13px] font-semibold text-[#4d564d]">—</span>
                  <span className="whitespace-nowrap text-[12px] text-[#8b938b]">{t.time}</span>
                  <RowMenu
                    label={`Actions for ${t.handle ? "@" + t.handle : t.wallet}`}
                    items={ROW_MENU_ITEMS}
                    actions={rowMenu.build({
                      // DM payload — TradingDataPanel's trade-share grammar.
                      title: t.handle ? `@${t.handle}` : t.wallet,
                      subtitle: `${t.side === "BUY" ? "Buy" : "Sell"} ${t.amount}${t.usd ? ` · ${t.usd}` : ""}`,
                      avatarUrl: t.avatarUrl ?? undefined,
                      message: `${t.handle ? `@${t.handle}` : t.wallet} ${t.side === "BUY" ? "bought" : "sold"} ${t.amount}${t.usd ? ` (${t.usd})` : ""} of ${TOKEN.ticker}`,
                    })}
                  />
                </div>
              ))
              )}
              {tradePageCount > 1 && (
                <div className="mt-3 flex items-center justify-between">
                  <button
                    type="button"
                    disabled={tradePage === 0}
                    onClick={() => setTradePage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-[#232723] bg-[#161916] px-3 py-1.5 text-[12px] font-semibold text-[#c9d1c9] transition enabled:hover:border-white/20 enabled:hover:text-white disabled:opacity-40"
                  >
                    ← Prev
                  </button>
                  <span className="text-[11.5px] tabular-nums text-[#8b938b]">
                    {tradePage * TRADES_PAGE + 1}–
                    {Math.min((tradePage + 1) * TRADES_PAGE, trades.rows.length)} of{" "}
                    {trades.rows.length}
                  </span>
                  <button
                    type="button"
                    disabled={tradePage >= tradePageCount - 1}
                    onClick={() =>
                      setTradePage((p) => Math.min(tradePageCount - 1, p + 1))
                    }
                    className="rounded-lg border border-[#232723] bg-[#161916] px-3 py-1.5 text-[12px] font-semibold text-[#c9d1c9] transition enabled:hover:border-white/20 enabled:hover:text-white disabled:opacity-40"
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      {holderIdx !== null && rankedHolders[holderIdx] && (
        <HolderModal
          holder={rankedHolders[holderIdx]}
          onClose={() => setHolderIdx(null)}
        />
      )}
      {/* Quote composer + share-via-DM modal — body portals (null when
          closed), mounted at the PANEL level (never inside the ⋮ portal,
          which unmounts on outside-click). */}
      {rowMenu.composer}
      {rowMenu.dmModal}
    </div>
  );
}

/** Shared empty/loading/error row for the holders + trades tables. */
function TableState({ text, pulse }: { text: string; pulse?: boolean }) {
  return (
    <div className="flex h-[220px] flex-col items-center justify-center gap-2 text-center">
      <Activity size={18} className={cx("text-[#4d564d]", pulse && "animate-pulse")} />
      <span className="text-[13px] font-medium text-[#8b938b]">{text}</span>
    </div>
  );
}

/** Holder profile modal — opened by clicking a Holders-tab row (#4). Shows the
 *  holder's avatar, token balance, and their position details (mock preview). */
function HolderModal({
  holder,
  onClose,
}: {
  holder: Tv2HolderRow;
  onClose: () => void;
}) {
  const TOKEN = useTv2Display();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Balance and share of supply are read from chain; entry mcap and PnL have no
  // backing store (no position model, no balance history) — shown as "—".
  const stats: { label: string; value: string; tone?: "up" | "down" }[] = [
    { label: "Token balance", value: `${holder.balance} ${TOKEN.ticker}` },
    { label: "% circulating", value: holder.supply },
    { label: "Entry mcap", value: "—" },
    { label: "Unrealized PnL", value: "—" },
  ];
  // Same X-style profile card as the creator popover (#4: "same logic applies"),
  // but populated from the REAL resolved identity. An unlinked wallet has no
  // handle, avatar, banner or follower counts — all render empty/"—" rather than
  // the seeded pravatar + invented follower numbers the fixture used.
  // The holder's referral address, when they have a Sigma account and a link.
  const holderReferralUrl = useReferralLink(holder.handle, true);
  const p: Tv2Profile = {
    name: holder.displayName ?? holder.handle ?? holder.wallet,
    handle: holder.handle ?? holder.wallet,
    // In DEMO_MODE every holder row is a raw wallet, so without this every
    // holder modal shipped a /profile/<truncated-wallet> link that 404s.
    handleIsResolved: holder.handle != null,
    avatarUrl: holder.avatarUrl,
    bannerUrl: null,
    followers: null,
    following: null,
    wallet: holder.fullWallet ?? holder.wallet,
    badges: undefined,
  };
  return createPortal(
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-label={`Holder ${holder.handle ? "@" + holder.handle : holder.wallet}`}
        className="relative w-full max-w-[400px] overflow-hidden rounded-2xl border border-[#232723] bg-[#151815] shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]"
      >
        {/* Close — floats over the banner */}
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute right-2.5 top-2.5 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/45 text-white/90 backdrop-blur-sm transition hover:bg-black/65"
        >
          <X size={16} />
        </button>

        {/* Banner + square-rounded pfp + BLUE @handle + followers/following +
            wallet address + referral address (shared X-style header) */}
        <ProfileCardHeader p={p} referralUrl={holderReferralUrl} />

        {/* Token position stats */}
        <div className="space-y-1 px-3 pb-1 pt-2">
          {stats.map((s) => (
            <div
              key={s.label}
              className="flex items-center justify-between rounded-lg bg-[#1e221e] px-3 py-2.5"
            >
              <span className="text-[12.5px] text-[#8b938b]">{s.label}</span>
              <span
                className={cx(
                  "text-[13.5px] font-bold tabular-nums",
                  s.tone === "up"
                    ? "text-[#4ade80]"
                    : s.tone === "down"
                      ? "text-[#f87171]"
                      : "text-white"
                )}
              >
                {s.value}
              </span>
            </div>
          ))}
        </div>

        {/* Actions — View wallet + Follow. View wallet opens the holder's
            Solscan account page (terminalLinks.solscanAccount — the same
            canonical builder TokenTradingView's DA row uses). When the
            owner wallet couldn't be resolved from chain there's nothing to
            link, so the button renders disabled instead of dead. */}
        <div className="grid grid-cols-2 gap-1.5 border-t border-[#232723] p-2">
          {holder.fullWallet ? (
            <a
              href={terminalLinks.solscanAccount(holder.fullWallet)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-9 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[12.5px] font-bold text-[#c9d1c9] transition hover:text-white"
            >
              View wallet
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="Wallet address unavailable"
              className="h-9 cursor-not-allowed rounded-lg border border-[#232723] bg-[#161916] text-[12.5px] font-bold text-[#c9d1c9] opacity-50"
            >
              View wallet
            </button>
          )}
          {/* A holder with a Sigma account is followed for real; a bare
              wallet has nobody to follow, so no button. */}
          <FollowToggle handle={holder.handle} />
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ═══════════════════════════ RIGHT COLUMN ═══════════════════════════════ */

/** Ask the server whether `wallet` may buy on `mint`'s bonding curve
 *  (Whitelist-Only Bonding Curve gate). Local mirror of the module-
 *  private helper in SimpleSwapPanel / MobileLiveLayout — fails OPEN on
 *  any network/parse error so a transient outage never blocks normal
 *  trading; the on-chain program remains the final arbiter either way. */
async function checkCurveWhitelist(
  mint: string,
  walletAddr: string
): Promise<{ allowed: boolean; reason: string }> {
  try {
    const res = await fetch(
      `/api/launchpad/whitelist/check?mint=${encodeURIComponent(
        mint
      )}&wallet=${encodeURIComponent(walletAddr)}`
    );
    if (!res.ok) return { allowed: true, reason: "" };
    const body = (await res.json()) as { allowed?: boolean; reason?: string };
    return { allowed: body.allowed !== false, reason: body.reason ?? "" };
  } catch {
    return { allowed: true, reason: "" };
  }
}

/** Typed dollars → wei at the live ETH/USD rate, gwei-granular (float math
 *  stays exact well inside 2^53). null while the rate is unknown — the
 *  Robinhood ticket fails closed rather than sizing at a guessed price. */
function usdToWei(usd: number, ethUsd: number | null): bigint | null {
  if (!ethUsd || ethUsd <= 0 || !Number.isFinite(ethUsd)) return null;
  if (!Number.isFinite(usd) || usd <= 0) return 0n;
  return BigInt(Math.floor((usd / ethUsd) * 1e9)) * 1_000_000_000n;
}

/** ETH held back by the Robinhood MAX button for network fees. A client-side
 *  estimate only (gas policy never lives in a contract); the trade core
 *  re-checks balance + its own gas reserve before anything is signed. */
const EVM_MAX_GAS_RESERVE_ETH = 0.001;

/** Buy/Sell trade panel — the big $0, balance, Add SOL, preset chips.
 *  Round 29 (ws3): exported — the Terminal's Creators/Pre-Sales right
 *  rail mounts it (inside a Tv2TokenProvider) as its swap panel. */
export function TradePanel({
  /** Optional slot rendered immediately ABOVE the balance row.
   *
   *  The dock's semi-view used to state the active slippage on a "TRADE"
   *  band above the whole ticket. The founder moved that indicator to sit
   *  above the balance section instead, which is inside this component —
   *  hence a slot rather than something the dock can wrap. Omitted (the V2
   *  page, every other caller) renders exactly as before. */
  aboveBalance,
  populate,
  hidePresets = false,
  controlsSize = "md",
  onOpenTradeSettings,
  stock,
}: {
  aboveBalance?: React.ReactNode;
  /** ADDITIVE external fill (the dock trade drawer's quick-populate row).
   *  Each press hands a fresh {add, key} object in DOLLARS; the effect
   *  below keys on its identity and ADDS the figure to the current amount
   *  — founder: 500 once → \$500, again → \$1000. Omitted (every other
   *  caller) the ticket behaves exactly as before — an input seam, the
   *  trade-submission path is untouched. */
  populate?: { add: number; key: number } | null;
  /** Suppress the ticket's own $50/$100/$250/$500 row. The dock trade
   *  drawer renders its own quick-populate row (same four figures, same
   *  face, driven through `populate`) under the ticket, so with both the
   *  drawer showed TWO preset rows (e2e sweep 2026-11-17, finding 50).
   *  ONE row per surface: the V2 page keeps this one, the drawer keeps its
   *  own. Omitted (every other mount): the row renders as before. */
  hidePresets?: boolean;
  /** Control sizing (dock trade drawer, founder 2026-08-20): "lg" lifts
   *  the Buy/Sell toggles and the CTA ~12% and bumps the balance row's
   *  legibility. Default "md" keeps every other mount byte-identical. */
  controlsSize?: "md" | "lg";
  /** When provided, the settings gear calls THIS instead of opening the
   *  PriorityFeeModal — the dock trade drawer slides its settings in as a
   *  sub-drawer. Omitted (every other mount): the modal, unchanged. */
  onOpenTradeSettings?: () => void;
  /** DOCK-ONLY (founder 2026-11-25: "Buy lives inside the dock"): the
   *  registry stock this ticket buys. Only the docking station passes it,
   *  and only for a token stockTokenFor() resolves. A tokenized stock has
   *  no Sigma curve or AMM, so its buy goes to the intent rail instead —
   *  useStockBuy, USD balance in, the stock out, into the user's own
   *  wallet — with its own balance, MAX and CTA labels. Omitted (the V2
   *  page's own mount, every other caller) the ticket behaves
   *  byte-identically. */
  stock?: StockToken | null;
} = {}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState(0);
  const [pctPreset, setPctPreset] = useState<string | null>(null);
  // USD-FIRST (founder 2026-08-23): the ticket is dollars, full stop —
  // the old USD⇄SOL display toggle is gone platform-wide. SOL exists
  // only past the submit boundary (amountSol below).
  // Direct typing on the big figure (founder 2026-08-20): a string DRAFT
  // while the field is being edited (so "1." survives mid-keystroke),
  // committed to `amount` on every change and cleared on blur / external
  // fills — display then follows `amount` again.
  const [amountText, setAmountText] = useState<string | null>(null);
  // What the big figure shows (a % chip's dollar slice included), as of
  // the last commit — read by the populate seam so the drawer's row adds
  // exactly like the ticket's own preset row below. Synced in an effect
  // declared after displayAmount.
  const displayAmountRef = useRef(0);
  useEffect(() => {
    if (!populate) return;
    // Same rule as the ticket's own preset row: add to what the field
    // shows, cap at the slider's $15,000, hand sizing back to dollars.
    const shown = Math.round(displayAmountRef.current * 100) / 100;
    setAmount(Math.min(15000, shown + populate.add));
    setPctPreset(null);
    setAmountText(null);
    // Deliberately keyed on the populate object alone (one shot per press).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [populate]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Trade-settings gear → the app's real Transaction Priority Fee modal
  // (same surface LaunchpadPageLayout's Gauge button opens; the saved
  // config rides every Sigma on-chain tx via a ComputeBudget ix).
  const [feeModalOpen, setFeeModalOpen] = useState(false);
  // Real embedded-wallet balance (Privy) — the provider is mounted app-wide, so
  // this is safe on the preview; it returns null while loading / when signed out.
  const wallet = useSigmaWallet();
  // Signed-out vs still-provisioning, for the walletless Buy CTA below.
  const session = useSigmaSessionWallet();
  const TOKEN = useTv2Display();
  const router = useRouter();
  const { price: solUsd } = useSolUsd();
  // Real token + venue routing — same stack as every live swap surface:
  // useTokenTrade routes curve ↔ AMM by launch.phase and owns quote/min-out.
  const launch = useTv2Launch();
  const trade = useTokenTrade(launch);
  // Robinhood (EVM) phase 1 — decided by the row's stamped chain, never by
  // parsing the mint. Called unconditionally (hooks rule); `enabled: false`
  // keeps it inert on Solana launches, whose path below is untouched.
  // A registry stock is never this branch, whatever its chain: Robinhood's
  // own stock tokens (CRCL, BB) are not Sigma curve markets — the venue read
  // would refuse them and block the CTA — and the stock branch below owns
  // their ticket, so the curve hook stays inert for them too.
  const isEvm = launch.chain === "robinhood" && !stock;
  const evm = useEvmTrade({ mint: launch.mint, ticker: launch.ticker, enabled: isEvm });
  // Keyed on the chain so a Solana ticket shares the SOL cache useSolUsd
  // already polls instead of starting an ETH/USD poll it never reads.
  const { price: ethUsd } = useNativeUsd(isEvm ? "robinhood" : "solana");
  // Robinhood success → explorer link (Solana keeps its signature line).
  const [successUrl, setSuccessUrl] = useState<string | null>(null);
  const referrer = useReferrerWallet();
  const isPresale = launch.kind === "max" && launch.phase === "presale";

  // ── Registry stock (the docking station only) ──
  // The same engine the dock's bolt uses: the first tap prices the order (a
  // dry run, nothing locked) and arms the ticket at that exact amount, the
  // all-in total on the CTA's face; a second tap inside STOCK_ARM_MS spends.
  // Every hook here is called unconditionally (hooks rule) and is inert
  // without a stock: the engine acts only when called, and the USD-balance
  // read is `enabled: false`, so every other mount pays nothing for it.
  const isStock = !!stock;
  const stockKey = stock ? `${stock.chain}:${stock.address}` : "";
  const stockEngine = useStockBuy();
  const stockLedger = useLedgerBalance({ enabled: isStock });
  // The bolt buys through the same engine while this ticket stays mounted in
  // its drawer: re-read the USD balance whenever an order moves it, so
  // Balance and MAX never show the pre-buy figure.
  const refreshStockLedger = stockLedger.refresh;
  useEffect(() => {
    if (!isStock) return;
    const onMoved = () => void refreshStockLedger();
    window.addEventListener(STOCK_LEDGER_MOVED, onMoved);
    return () => window.removeEventListener(STOCK_LEDGER_MOVED, onMoved);
  }, [isStock, refreshStockLedger]);
  // Never a real buy beside a sample price: the viewer's own demo switch.
  const demo = useDemoMode();
  const [previewing, setPreviewing] = useState(false);
  const [stockArm, setStockArm] = useState<{
    key: string;
    amount: number;
    totalMicro: bigint;
  } | null>(null);
  // Armed is DERIVED: only at the exact amount, and for the exact stock, that
  // was priced — a different figure, or another stock in the same ticket,
  // is never spent on a total nobody was shown.
  const armedTotalMicro: bigint | null =
    stockArm !== null && stockArm.key === stockKey && stockArm.amount === amount
      ? stockArm.totalMicro
      : null;
  const stockArmed = armedTotalMicro !== null;
  // An arm lapses after STOCK_ARM_MS; the cleanup also clears the timer on
  // unmount and whenever the arm is replaced or dropped.
  useEffect(() => {
    if (!stockArm) return;
    const t = setTimeout(() => setStockArm(null), STOCK_ARM_MS);
    return () => clearTimeout(t);
  }, [stockArm]);
  // Any change of amount (or of stock) disarms outright, so going back to the
  // priced figure does not quietly re-arm a stale total.
  useEffect(() => {
    setStockArm(null);
  }, [amount, stockKey]);
  // What the ticket shows right now, for the pricing tap to compare against
  // once its dry run answers: if the amount, side or stock moved meanwhile
  // (or the ticket unmounted), that answer is about an order nobody is
  // looking at any more and is dropped — the next tap prices what is shown.
  const stockTicketRef = useRef("");
  useEffect(() => {
    stockTicketRef.current = `${stockKey}|${side}|${amount}`;
    return () => {
      stockTicketRef.current = "";
    };
  }, [stockKey, side, amount]);

  // Wallet's SPL position in this mint (ATA read on the shared connection,
  // same pattern as MobileLiveLayout's BuySellButton) — null while loading
  // or after a failed read; raw 0 when the wallet holds none (no ATA).
  // Drives the sell % presets and the Sell Balance line.
  const [position, setPosition] = useState<{ raw: bigint; decimals: number } | null>(null);
  const [positionVersion, setPositionVersion] = useState(0);
  const solBalance = wallet.solBalance; // whole SOL (e.g. 0.0123) | null
  const hasSol = (solBalance ?? 0) > 0;

  useEffect(() => {
    let cancelled = false;
    setPosition(null);
    // Robinhood positions come from useEvmTrade (tokenBalanceRaw), not an ATA.
    if (isEvm) return;
    // A registry stock has no Sell from Sigma, and this read runs on the
    // app's devnet-default cluster: it would print a false "0 NVDAX".
    if (isStock) return;
    if (!wallet.address || !launch.mint) return;
    (async () => {
      try {
        // Token-2022 aware: every post-pivot launch mint is Token-2022,
        // whose ATA differs from the legacy SPL-Token one.
        const ata = await associatedTokenAddressFor(
          getConnection(),
          new PublicKey(launch.mint),
          new PublicKey(wallet.address as string)
        );
        // No ATA = never held: a real ZERO, not an outstanding read — the
        // Sell ticket's Balance says "0 TICKER" instead of "—" forever.
        const info = await getConnection().getAccountInfo(ata, "confirmed");
        if (cancelled) return;
        if (!info) {
          setPosition({ raw: 0n, decimals: 0 });
          return;
        }
        const bal = await getConnection().getTokenAccountBalance(ata, "confirmed");
        if (cancelled) return;
        setPosition({
          raw: BigInt(bal.value.amount),
          decimals: bal.value.decimals,
        });
      } catch {
        // Transient RPC failure → no position (read outstanding).
        if (!cancelled) setPosition(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wallet.address, launch.mint, positionVersion, isEvm, isStock]);

  // Typed dollars → SOL for the on-chain calls. Divides by the live
  // oracle rate; fails closed (null) while the oracle hasn't loaded.
  const amountSol = solUsd && solUsd > 0 ? amount / solUsd : null;

  // ── Robinhood ticket state ──
  // Why the ticket can't trade right now, in honest copy (null = it can, or
  // the market is still loading — see evmLoading). Sells survive a buy pause:
  // the curve's pause stops buys only, so a holder can always exit.
  const evmNotice: string | null = !isEvm
    ? null
    : !evm.configured
      ? "Robinhood trading isn't available in this environment."
      : !evm.walletAddress
        ? evm.walletStatus === "unavailable"
          ? "Robinhood trading needs your Sigma wallet, which couldn't load — refresh the page."
          : evm.walletStatus === "signed-out"
            ? "Sign in to trade — Robinhood trades are signed by your Sigma wallet."
            : "Your Sigma wallet is still being set up — Robinhood trades are signed by it. Try again in a moment."
        : evm.venue === null
          ? null
          : evm.venue.kind === "curve"
            ? side === "buy" && evm.venue.buysPaused
              ? "Buys are paused right now. Selling still works."
              : null
            : evm.venue.kind === "graduating"
              ? "Pool opening — trading resumes when it's live."
              : evm.venue.kind === "pool"
                ? // Phase 2: a seeded native-ETH pool trades (null); anything
                  // the core refuses — an ERC-20-quoted or unseeded pool —
                  // shows the core's own sentence, the same one buy/sell
                  // would throw, so the panel and the trade never disagree.
                  (venueRefusal(evm.venue, side)?.message ?? null)
                : evm.venue.reason;
  const evmLoading =
    isEvm && evm.configured && evm.walletAddress !== null && evm.venue === null;
  const evmBlocked = isEvm && (evmNotice !== null || evmLoading);

  // ── Robinhood pool state (phase 2) ──
  // Shown whenever the venue is a pool the core will trade, so the ticket
  // says plainly where the trade goes. The price is the pool's own reserves
  // (reserveQuote / reserveToken, integers) × the live ETH/USD — "—" when the
  // reserves didn't read, the pool is empty, or the rate is down. Never a
  // cached, indexed or guessed figure.
  const evmOnPool =
    isEvm && evm.venue?.kind === "pool" && venueRefusal(evm.venue, side) === null;
  const evmPoolPriceUsd: number | null = (() => {
    const ps = evm.poolState;
    if (!evmOnPool || !ps || !ps.seeded) return null;
    if (ps.reserveQuoteWei <= 0n || ps.reserveTokenRaw <= 0n) return null;
    if (!ethUsd || ethUsd <= 0 || !Number.isFinite(ethUsd)) return null;
    // wei per base unit × 1e18 (SigmaPool's _spotPriceX18), then to ETH per
    // WHOLE token at the token's read decimals.
    const priceX18 = (ps.reserveQuoteWei * 10n ** 18n) / ps.reserveTokenRaw;
    const ethPerToken = (Number(priceX18) / 1e18) * 10 ** (evm.tokenDecimals - 18);
    const usd = ethPerToken * ethUsd;
    return Number.isFinite(usd) && usd > 0 ? usd : null;
  })();
  const evmPoolEthUsd: number | null =
    evmOnPool && evm.poolState && ethUsd && ethUsd > 0 && Number.isFinite(ethUsd)
      ? (Number(evm.poolState.reserveQuoteWei) / 1e18) * ethUsd
      : null;

  async function handleEvmSubmit() {
    if (evmNotice) {
      setError(evmNotice);
      return;
    }
    if (evmLoading) {
      setError("Still loading this market — try again in a moment.");
      return;
    }
    const pct = pctPreset ? parseInt(pctPreset, 10) : null;
    if (side === "buy" && amount <= 0) {
      setError("Set an amount first — drag the slider.");
      return;
    }
    if (side === "sell" && amount <= 0 && !pct) {
      setError("Pick a % of your position or drag the slider.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    setSuccessUrl(null);
    try {
      const slippagePct = getActivePreset().slippagePct;
      let hash: `0x${string}`;
      if (side === "buy") {
        // Dollars → ETH happens here, past the submit boundary only.
        const wei = usdToWei(amount, ethUsd);
        if (wei === null) {
          setError("Live price unavailable — try again in a moment.");
          return;
        }
        if (wei <= 0n) {
          setError("That amount is too small to trade.");
          return;
        }
        ({ hash } = await evm.buy(wei, slippagePct));
      } else {
        // Sell: a % preset sells that fraction of the REAL on-chain balance;
        // otherwise the slider dollars are sized at the venue's spot price
        // (the curve's, or the pool's reserves once it has migrated).
        let tokensRaw: bigint;
        if (pct) {
          const held = evm.tokenBalanceRaw;
          if (held === null) {
            setError("Still loading your balance — try again in a moment.");
            return;
          }
          if (held <= 0n) {
            setError(`You don't hold any ${launch.ticker} in your Sigma wallet.`);
            return;
          }
          tokensRaw = (held * BigInt(pct)) / 100n;
        } else {
          const wei = usdToWei(amount, ethUsd);
          if (wei === null) {
            setError("Live price unavailable — try again in a moment.");
            return;
          }
          tokensRaw = wei > 0n ? await evm.tokensForWei(wei) : 0n;
        }
        if (tokensRaw <= 0n) {
          setError("That amount is too small to sell.");
          return;
        }
        ({ hash } = await evm.sell(tokensRaw, slippagePct));
      }
      // buy/sell resolve only after the receipt lands, so this is confirmed.
      setSuccess(hash);
      setSuccessUrl(evm.explorerTxUrl(hash));
      setAmount(0);
      setPctPreset(null);
    } catch (e) {
      // useEvmTrade decodes every failure (EvmTradeError) into a sentence.
      setError(e instanceof Error && e.message ? e.message : "Trade failed.");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Registry stock: the intent rail, two taps ──
  // Runs ahead of every other branch of handleSubmit, so none of the Solana
  // ticket's gates apply to a stock: its buy spends the USD balance, not SOL
  // (no "Add Solana"), and it never reaches useTokenTrade, a wallet connect
  // or the curve whitelist. Every refusal names the stock and lands in the
  // ticket's own error banner; the all-in total rides the arm toast and the
  // CTA's face.
  async function handleStockSubmit(s: StockToken) {
    const symbol = s.symbol;
    setError(null);
    setSuccess(null);
    setSuccessUrl(null);
    // The rail has no stock sell — refused by name before anything else, so
    // a Sell tap never answers with a sign-in or sample-data sentence.
    if (side === "sell") {
      setError(stockSellRefusal(symbol));
      return;
    }
    // Signed out: the same door the Solana ticket's "Sign in to trade" opens.
    if (session.status === "no-session") {
      router.push(
        `/login?next=${encodeURIComponent(
          `${window.location.pathname}${window.location.search}`
        )}`
      );
      return;
    }
    if (demo) {
      setError(stockDemoRefusal(symbol));
      return;
    }
    if (amount <= 0) {
      setError("Set an amount first — drag the slider.");
      return;
    }
    const slippagePct = getActivePreset().slippagePct;
    if (!stockArmed) {
      // First tap: price it. A dry run locks nothing, so every refusal here
      // is before any charge.
      const at = `${stockKey}|${side}|${amount}`;
      let p: StockPreview;
      setPreviewing(true);
      try {
        p = await stockEngine.preview(s, amount, slippagePct);
      } catch {
        // preview() answers every failure itself; this only keeps an
        // unexpected throw from leaving the tap silent.
        p = { ok: false, code: "PREVIEW_FAILED", detail: "" };
      } finally {
        setPreviewing(false);
      }
      if (stockTicketRef.current !== at) return;
      if (!p.ok) {
        setError(ticketRefusal(symbol, p.detail));
        return;
      }
      setStockArm({
        key: stockKey,
        amount,
        totalMicro: p.notionalMicroUsd + p.sigmaFeeMicroUsd,
      });
      flashItemToast(armSentence(symbol, amount, p));
      return;
    }
    // Second tap, armed at this exact amount: the real order.
    // The total this tap confirmed: a real quote above it is never signed.
    const confirmedTotal = armedTotalMicro ?? undefined;
    setStockArm(null);
    setSubmitting(true);
    try {
      const r = await stockEngine.buy(s, amount, slippagePct, {
        onLate: (late) =>
          flashItemToast(late.ok ? stockLateFillSentence(symbol, amount) : late.detail),
        expectTotalMicroUsd: confirmedTotal,
      });
      if (r.ok) {
        if (r.state === "filled") {
          setSuccess(r.txId);
          flashItemToast(stockFilledSentence(symbol, amount));
        } else {
          flashItemToast(stockPendingSentence(symbol, amount));
        }
        setAmount(0);
      } else {
        // "Nothing was charged" is said only where it is true: before the lock.
        setError(r.prelock ? ticketRefusal(symbol, r.detail) : r.detail);
      }
    } catch {
      // buy() answers every outcome itself. If it ever throws, whether the
      // order went out is unknown — say only that, and never invite a blind
      // second buy.
      setError(stockUnconfirmedSentence(symbol));
    } finally {
      setSubmitting(false);
      void stockLedger.refresh();
    }
  }

  async function handleSubmit() {
    if (stock) {
      await handleStockSubmit(stock);
      return;
    }
    if (isEvm) {
      await handleEvmSubmit();
      return;
    }
    if (signInToTrade) {
      router.push(
        `/login?next=${encodeURIComponent(
          `${window.location.pathname}${window.location.search}`
        )}`
      );
      return;
    }
    if (side === "buy" && !hasSol) {
      openFundingSheet();
      return;
    }
    if (!trade.ready) {
      try {
        await trade.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    if (!trade.configured) {
      setError(`Launchpad not configured (${trade.missingEnvKeys.join(", ")}).`);
      return;
    }
    const pct = pctPreset ? parseInt(pctPreset, 10) : null;
    if (side === "buy" && amount <= 0) {
      setError("Set an amount first — drag the slider.");
      return;
    }
    if (side === "sell" && amount <= 0 && !pct) {
      setError("Pick a % of your position or drag the slider.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const slippagePct = getActivePreset().slippagePct;
      let result;
      if (side === "buy") {
        // Whitelist-Only Bonding Curve gate — curve-only (graduated tokens
        // aren't whitelist-gated). No-op for non-gated launches.
        if (!trade.isAmm && trade.walletAddress) {
          const gate = await checkCurveWhitelist(launch.mint, trade.walletAddress);
          if (!gate.allowed) {
            setError(gate.reason || "This coin's bonding curve is whitelist-only.");
            return;
          }
        }
        if (amountSol === null) {
          setError("Live price unavailable — try again in a moment.");
          return;
        }
        // A PRESALE_FIXED contribution has no tokens-out leg → no slippage guard.
        result = await trade.buy(
          amountSol,
          slippagePct,
          isPresale ? { minTokensOut: 0n } : { referrer }
        );
      } else {
        // Sell: a % preset sells that fraction of the REAL position;
        // otherwise the slider amount is sold as SOL-worth at the active
        // venue's spot price (pool reserves when graduated, curve otherwise).
        let tokensRaw: bigint;
        if (pct) {
          if (!position || position.raw <= 0n) {
            setError(`You don't hold any ${launch.ticker} in this wallet.`);
            return;
          }
          tokensRaw = (position.raw * BigInt(pct)) / 100n;
        } else {
          if (amountSol === null) {
            setError("Live price unavailable — try again in a moment.");
            return;
          }
          tokensRaw = await trade.tokensForSol(amountSol);
        }
        if (tokensRaw <= 0n) {
          setError("No live market for this token yet, or the amount is too small.");
          return;
        }
        result = await trade.sell(tokensRaw, slippagePct, { referrer });
      }
      setSuccess(result.signature);
      setAmount(0);
      setPctPreset(null);
      setPositionVersion((v) => v + 1);
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Trade failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Spendable balance in dollars. Withheld ("—") until the oracle
  // answers — never valued at a guessed rate, never a false $0.00.
  // Robinhood: the Sigma wallet's native ETH, valued at the live ETH/USD.
  const ethBalance =
    evm.nativeBalanceWei == null ? null : Number(evm.nativeBalanceWei) / 1e18;
  const usdLabel = isEvm
    ? ethBalance == null || ethUsd == null
      ? "—"
      : `$${(ethBalance * ethUsd).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
    : solBalance == null || solUsd == null
      ? "—"
      : `$${(solBalance * solUsd).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
  // SELL side: the balance is the POSITION being sold, not the SOL/ETH
  // wallet (which read as "$1,432.69" next to "Sell E2EB" even for a token
  // the wallet doesn't hold). Whole tokens from the same reads the submit
  // sizes against — the ATA on Solana, useEvmTrade on Robinhood — valued at
  // the venue price when there is one. "—" while the read is outstanding.
  const heldTokens: number | null = isEvm
    ? evm.tokenBalanceRaw == null
      ? null
      : Number(evm.tokenBalanceRaw) / 10 ** evm.tokenDecimals
    : position
      ? Number(position.raw) / 10 ** position.decimals
      : null;
  const tokenUsd =
    isEvm && evmPoolPriceUsd != null
      ? evmPoolPriceUsd
      : TOKEN.priceUsd > 0 && Number.isFinite(TOKEN.priceUsd)
        ? TOKEN.priceUsd
        : null;
  const sellBalanceLabel =
    heldTokens == null
      ? "—"
      : heldTokens === 0
        ? // Never held (no ATA) or sold out: a plain zero, not "0.00 X · $0.00".
          `0 ${launch.ticker}`
        : `${tv2Compact(heldTokens)} ${launch.ticker}${
          tokenUsd != null
            ? ` · $${(heldTokens * tokenUsd).toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}`
            : ""
        }`;
  // A registry stock spends the USD balance (the ledger), never SOL or ETH:
  // its available dollars — "—" while the read is outstanding, after a failed
  // read, or signed out, never a confident $0.00 for an unknown. There is no
  // Sell from Sigma for a stock, so no position read: the Sell side is "—".
  const stockBalanceLabel =
    side === "sell" ||
    session.status === "no-session" ||
    stockLedger.loading ||
    stockLedger.error !== null ||
    stockLedger.balance === null
      ? "—"
      : `$${microUsdToDisplay(stockLedger.balance.available).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
  // ONE sizing on screen: while a % chip governs the sell, the big figure
  // shows that slice of the position in dollars (blank when unpriced) —
  // never a stale typed amount the submit would ignore. Typing clears the
  // chip (onChange below), so the two can't both be live.
  const pctNum = side === "sell" && pctPreset ? parseInt(pctPreset, 10) : null;
  const displayAmount =
    pctNum != null
      ? heldTokens != null && tokenUsd != null
        ? Math.round(((heldTokens * pctNum) / 100) * tokenUsd * 100) / 100
        : 0
      : amount;
  useEffect(() => {
    displayAmountRef.current = displayAmount;
  }, [displayAmount]);
  // Buy with no SOL and no wallet address: fundWallet() has no destination
  // and silently does nothing, so the CTA says why instead of "Add Solana".
  const solWalletless = !isEvm && side === "buy" && !hasSol && !wallet.address;
  // Signed out: the CTA reads "Sign in to trade" and DOES that — it opens
  // the app's /login with ?next= back to this page (the (app) layout's own
  // redirect grammar). The other walletless states stay disabled.
  const signInToTrade = solWalletless && session.status === "no-session";

  // A finished trade's banner (success link or error) belongs to the side it
  // was placed on. Switching sides clears it, so a buy's "Confirmed" link is
  // never shown above the Sell ticket as if it described a sale.
  function clearOutcome() {
    setSuccess(null);
    setSuccessUrl(null);
    setError(null);
    // …and a priced stock buy is not carried across to the other side.
    setStockArm(null);
  }

  return (
    <div className={cx(CARD, "p-4")}>
      {/* Buy / Sell tabs */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            if (side !== "buy") clearOutcome();
            setSide("buy");
            // The % chips are a SELL control and unmount below; leaving one
            // armed would carry a "100%" chosen on Sell back into the next
            // Sell submit invisibly.
            setPctPreset(null);
          }}
          className={cx(
            controlsSize === "lg" ? "h-[50px]" : "h-11",
            "rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition",
            side === "buy"
              ? "bg-[#4ade80] text-[#052e16]"
              : "border border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
          )}
        >
          Buy
        </button>
        <button
          type="button"
          onClick={() => {
            if (side !== "sell") clearOutcome();
            setSide("sell");
            setPctPreset(null);
          }}
          className={cx(
            controlsSize === "lg" ? "h-[50px]" : "h-11",
            "rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition",
            side === "sell"
              ? "bg-[#fb7185] text-[#450a12]"
              : "border border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
          )}
        >
          Sell
        </button>
      </div>

      {/* Amount */}
      <div className="relative flex items-center justify-center py-8">
        <div className="flex items-start gap-1">
          <span className="pt-2 text-[28px] font-semibold text-[#646c64]">
            $
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Amount in USD"
            value={
              amountText ??
              (displayAmount === 0 ? "" : displayAmount.toLocaleString())
            }
            placeholder="0"
            onFocus={() =>
              setAmountText(displayAmount === 0 ? "" : String(displayAmount))
            }
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9.]/g, "");
              const firstDot = raw.indexOf(".");
              const clean =
                firstDot === -1
                  ? raw
                  : raw.slice(0, firstDot + 1) +
                    raw.slice(firstDot + 1).replace(/\./g, "");
              const cap = 15000;
              const n = Math.min(cap, parseFloat(clean) || 0);
              setAmountText(clean);
              setAmount(n);
              setPctPreset(null);
            }}
            onBlur={() => setAmountText(null)}
            size={1}
            style={{
              width: `${Math.max(
                1,
                (
                  amountText ??
                  (displayAmount === 0 ? "0" : displayAmount.toLocaleString())
                ).length
              )}ch`,
            }}
            className={cx(
              "bg-transparent text-[64px] font-semibold leading-none tabular-nums caret-[#4ade80] focus:outline-none",
              displayAmount === 0 && amountText == null
                ? "text-[#646c64] placeholder-[#646c64]"
                : "text-white"
            )}
          />
        </div>
      </div>

      {aboveBalance}

      {/* Balance row */}
      <div
        className={cx(
          "flex items-center justify-between",
          controlsSize === "lg" ? "text-[14px]" : "text-[12.5px]"
        )}
      >
        <span
          className={
            controlsSize === "lg" ? "text-[#a8b2a8]" : "text-[#8b938b]"
          }
        >
          Balance{" "}
          <span
            className={cx(
              "font-semibold",
              controlsSize === "lg" ? "text-white" : "text-[#c9d1c9]"
            )}
          >
            {isStock ? stockBalanceLabel : side === "sell" ? sellBalanceLabel : usdLabel}
          </span>
        </span>
        <span className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              // MAX means a different quantity per side, and this used to
              // compute the BUY one on both: on Sell the slider is SOL-WORTH
              // OF TOKENS TO SELL, so spending-balance-minus-fees produced a
              // number with no relation to the position being sold.
              if (side === "sell") {
                // The whole position — expressed the one way handleSubmit can
                // size exactly (position.raw × pct), rather than a SOL figure
                // re-quoted through tokensForSol.
                setAmount(0);
                setAmountText(null);
                setPctPreset("100%");
                return;
              }
              if (stock) {
                // A registry stock: the USD balance less Sigma's fee, which
                // is charged ON TOP of the notional. Only a suggestion — the
                // dry run on the next tap still decides.
                const bal = stockLedger.balance;
                if (bal === null) return;
                // Chain-aware: a Solana stock pays 0.70% on top, a Base /
                // Robinhood stock token the cross-chain bands.
                setAmount(maxStockNotionalUsdFor(stock.chain, bal.available));
                return;
              }
              if (isEvm) {
                // Robinhood: the ETH balance less a small client-side fee
                // reserve, in dollars, clamped to the slider range.
                if (ethBalance == null || !ethUsd || ethUsd <= 0) return;
                const spendableEth = Math.max(0, ethBalance - EVM_MAX_GAS_RESERVE_ETH);
                setAmount(Math.min(15000, Math.floor(spendableEth * ethUsd)));
                return;
              }
              // Full spendable balance in the active unit, clamped to the
              // slider range. 0.01 SOL stays behind for fees.
              if (solBalance == null) return;
              const spendable = Math.max(0, solBalance - 0.01);
              if (solUsd && solUsd > 0) {
                setAmount(Math.min(15000, Math.floor(spendable * solUsd)));
              }
            }}
            className={cx(
              "font-bold text-[#c9d1c9] transition hover:text-white",
              controlsSize === "lg" && "text-[16px]"
            )}
          >
            MAX
          </button>
          {/* Robinhood: the priority-fee modal is Solana-only, so the gear
              shows only where a host supplies its own settings sheet (the
              dock's, which labels its Solana-only rows). */}
          {(!isEvm || onOpenTradeSettings) && (
          <button
            type="button"
            aria-label="Trade settings"
            title={isEvm ? "Trade settings" : "Transaction priority fee"}
            onClick={() =>
              onOpenTradeSettings ? onOpenTradeSettings() : setFeeModalOpen(true)
            }
            className="text-[#8b938b] hover:text-white"
          >
            <Settings size={controlsSize === "lg" ? 19 : 14} />
          </button>
          )}
        </span>
      </div>

      {/* CTA — real trade execution (curve ↔ AMM via useTokenTrade). Buy with
          0 SOL still routes to the Privy on-ramp; the sell side goes rose to
          match the Sell tab + every sibling swap surface. A registry stock
          (dock only) buys from the USD balance, so the SOL-walletless disable
          never applies to it; its pricing tap wears the in-flight tone. */}
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={
          submitting ||
          previewing ||
          evmBlocked ||
          (!isStock && solWalletless && !signInToTrade)
        }
        className={cx(
          controlsSize === "lg" ? "h-[54px]" : "h-12",
          "mt-3 w-full rounded-xl text-[15px] font-bold transition",
          submitting || previewing
            ? "cursor-wait bg-[#232723] text-[#8b938b]"
            : evmBlocked || (!isStock && solWalletless && !signInToTrade)
              ? "cursor-not-allowed bg-[#232723] text-[#8b938b]"
              : side === "sell"
                ? "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
                : "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
        )}
      >
        {submitting
          ? "Sending tx…"
          : isStock
            ? previewing
              ? "Checking…"
              : side === "sell"
                ? `Sell ${launch.ticker}`
                : session.status === "no-session"
                  ? "Sign in to trade"
                  : armedTotalMicro !== null
                    ? `Confirm ${microMoney(armedTotalMicro)}`
                    : "Buy"
          : isEvm
            ? !evm.configured
              ? "Not available here"
              : !evm.walletAddress
                ? evm.walletStatus === "unavailable"
                  ? "Wallet unavailable"
                  : evm.walletStatus === "signed-out"
                    ? "Sign in to trade"
                    : "Setting up your wallet…"
                : evmLoading
                  ? "Loading market…"
                  : side === "sell"
                    ? `Sell ${launch.ticker}`
                    : "Buy"
          : side === "sell"
            ? `Sell ${launch.ticker}`
            : !hasSol
              ? solWalletless
                ? session.status === "no-session"
                  ? "Sign in to trade"
                  : // Settled with no address (/api/me failed, or the
                    // profile has none and Privy produced none): say so
                    // rather than "setting up" forever.
                    wallet.ready || session.status === "error"
                    ? "Wallet not connected"
                    : "Setting up your wallet…"
                : "Add Solana"
              : !trade.ready
                ? "Connect wallet to trade"
                : isPresale
                  ? "Contribute"
                  : "Buy"}
      </button>

      {/* Robinhood pool state — the ticket trades on the pool, said plainly. */}
      {evmOnPool && (
        <div
          data-testid="tv2-evm-pool-state"
          className="mt-2 rounded-lg border border-[#2c312c] bg-[#161916] px-2.5 py-1.5 text-[10px] font-bold text-[#c9d1c9]"
        >
          <div>On its pool — this token graduated, so trades swap against its Sigma pool, not the curve.</div>
          <div className="mt-0.5 flex items-center justify-between tabular-nums text-[#8b938b]">
            <span data-testid="tv2-evm-pool-price">
              Pool price {evmPoolPriceUsd == null ? "—" : `$${tv2FmtPrice(evmPoolPriceUsd)}`}
            </span>
            <span data-testid="tv2-evm-pool-eth">
              ETH in pool{" "}
              {evmPoolEthUsd == null
                ? "—"
                : `$${evmPoolEthUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
            </span>
          </div>
        </div>
      )}

      {/* Robinhood venue / wallet state — why the CTA is idle, honestly. */}
      {evmNotice && (
        <div
          data-testid="tv2-evm-notice"
          className="mt-2 rounded-lg border border-[#2c312c] bg-[#161916] px-2.5 py-1.5 text-[10px] font-bold text-[#c9d1c9]"
        >
          {evmNotice}
        </div>
      )}

      {/* Inline status banners — same grammar as SimpleSwapPanel. */}
      {error && (
        <div className="mt-2 rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-bold text-rose-200">
          {error}
        </div>
      )}
      {success &&
        (isEvm && successUrl ? (
          <a
            href={successUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="tv2-evm-success"
            className="mt-2 block break-all rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 font-mono text-[10px] font-bold text-green-200 hover:text-white"
          >
            Confirmed on Robinhood · view tx {success.slice(0, 10)}…{success.slice(-6)} ↗
          </a>
        ) : (
          <div className="mt-2 break-all rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 font-mono text-[10px] font-bold text-green-200">
            tx: {success.slice(0, 24)}…
          </div>
        ))}

      {/* Buy amount — draggable green slider, $0–$15,000 (replaces the $ preset
          chips, #2). The track fills green up to the thumb; dragging drives the
          big $ amount above. */}
      <div className="mt-4">
        <input
          type="range"
          min={0}
          max={15000}
          step={25}
          // Mirrors the big figure (displayAmount): with a % chip armed the
          // thumb sits on the chip's dollar slice, and dragging it hands
          // sizing back to dollars — the chip clears, so the screen never
          // shows one sizing while submit uses another.
          value={Math.min(15000, displayAmount)}
          onChange={(e) => {
            setAmount(Number(e.target.value));
            setPctPreset(null);
            setAmountText(null);
          }}
          aria-label="Amount in USD"
          className="h-2 w-full cursor-pointer appearance-none rounded-full outline-none [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[#052e16] [&::-moz-range-thumb]:bg-[#4ade80] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[#052e16] [&::-webkit-slider-thumb]:bg-[#4ade80] [&::-webkit-slider-thumb]:shadow-[0_0_0_4px_rgba(74,222,128,0.25)] [&::-webkit-slider-thumb]:transition"
          style={{
            background: `linear-gradient(to right, #4ade80 ${(Math.min(15000, displayAmount) / 15000) * 100}%, #232723 ${(Math.min(15000, displayAmount) / 15000) * 100}%)`,
          }}
        />
        <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold tabular-nums text-[#8b938b]">
          <span>$0</span>
          <span>$15,000</span>
        </div>
        {/* Quick-select presets (founder 2026-10-23, beta item 23) — the
            semi-expanded ticket's quick-populate row, same four figures,
            same placement under the amount, same face. Additive, like the
            dock's: 500 once → $500, again → $1,000, capped at the slider. */}
        {!hidePresets && (
        <div className="flex shrink-0 items-center gap-1.5 pt-2" data-testid="tv2-trade-presets">
          {[50, 100, 250, 500].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                // Adds to what the field shows (a chip's slice included) and
                // returns sizing to dollars — the chip clears with it. The
                // first set seeds the figure on screen; the updater adds to it
                // (React applies both in order, one render).
                setAmount(Math.round(displayAmount * 100) / 100);
                setAmount((a) => Math.min(15000, a + v));
                setPctPreset(null);
                setAmountText(null);
              }}
              data-testid={`tv2-trade-fill-${v}`}
              title={`Add $${v}`}
              className="h-9 min-w-0 flex-1 rounded-lg bg-green-500/[0.16] text-[13px] font-extrabold tabular-nums text-green-300 transition hover:bg-green-500/[0.24] hover:text-green-200 active:scale-[0.97]"
            >
              ${v}
            </button>
          ))}
        </div>
        )}
      </div>

      {/* Sell % presets — SELL TAB ONLY. `pctPreset` is read exclusively
          inside handleSubmit's sell branch, so on Buy these chips lit up and
          then did nothing at all. (The tab handlers above also clear the
          preset, so a 100% picked on Sell can't stay armed behind the Buy
          tab and then fire on the next Sell.) */}
      {side === "sell" && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {["25%", "50%", "100%"].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                // The chip now governs the submit; drop the typed dollars so
                // the field shows the chip's slice (displayAmount), not both.
                setPctPreset(p);
                setAmount(0);
                setAmountText(null);
              }}
              className={cx(
                "h-8 rounded-lg border text-[13px] font-bold tabular-nums transition",
                pctPreset === p
                  ? "border-[#fb7185] bg-[#2a1216] text-[#fda4af]"
                  : "border-[#5c2c34] bg-[#1e1013] text-[#fb7185] hover:border-[#fb7185]"
              )}
            >
              {p}
            </button>
          ))}
        </div>
      )}

      {/* Transaction Priority Fee settings — the shared modal (portals to
          <body>), opened by the gear next to MAX. */}
      <PriorityFeeModal open={feeModalOpen} onClose={() => setFeeModalOpen(false)} />
    </div>
  );
}

/** One green-vs-rose split row inside the Stats card. */
/** Exported (dock semi round 31): the Docking Station's semi-expanded
 *  modal folds the Stats card's three rows into its 151px Audit tab — the
 *  SAME meter, `compact` density (smaller type, thinner pill). Default =
 *  the shipped card. */
export function SplitRow({
  leftVal,
  leftLabel,
  rightVal,
  rightLabel,
  leftPct,
  unknown = false,
  compact = false,
}: {
  leftVal: string;
  leftLabel: string;
  rightVal: string;
  rightLabel: string;
  leftPct: number; // 0-100 → green share
  /** No measurement available — render an inert track instead of a split. */
  unknown?: boolean;
  /** Dense variant for short hosts (dock semi Audit tab). */
  compact?: boolean;
}) {
  return (
    <div>
      <div
        className={cx(
          "flex items-center justify-between",
          compact ? "text-[11.5px] leading-[15px]" : "text-[12.5px]"
        )}
      >
        <span>
          <span className="font-bold text-[#4ade80]">{leftVal}</span>{" "}
          <span className="text-[#8b938b]">{leftLabel}</span>
        </span>
        <span>
          <span className="font-bold text-[#fb7185]">{rightVal}</span>{" "}
          <span className="text-[#8b938b]">{rightLabel}</span>
        </span>
      </div>
      {/* Premium split meter — glossy pills with a top highlight + soft color
          glow, using the chart's vibrant green & red (#5: no longer muted). */}
      <div
        className={cx(
          "flex items-stretch gap-1",
          compact ? "mt-1 h-[5px]" : "mt-2 h-2.5"
        )}
      >
        {unknown ? (
          <span className="flex-1 rounded-full bg-[#242824]" />
        ) : (
          <>
        <span
          className="relative overflow-hidden rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_1px_6px_-1px_rgba(74,222,128,0.55)]"
          style={{
            width: `${leftPct}%`,
            background: "linear-gradient(180deg,#6ef29d 0%,#22c55e 100%)",
          }}
        >
          <span className="absolute inset-x-0 top-0 h-1/2 bg-white/20" />
        </span>
        <span
          className="relative flex-1 overflow-hidden rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_1px_6px_-1px_rgba(251,113,133,0.55)]"
          style={{ background: "linear-gradient(180deg,#fda4b0 0%,#f2415d 100%)" }}
        >
          <span className="absolute inset-x-0 top-0 h-1/2 bg-white/[0.16]" />
        </span>
          </>
        )}
      </div>
    </div>
  );
}

/** Stats card — timeframe selector + price change/volume + 3 split rows.
 *  Round 29 (ws3): exported — the Terminal's Creators/Pre-Sales right
 *  rail mounts it (inside a Tv2TokenProvider) as its stats bubble. */
export function StatsCard() {
  const TOKEN = useTv2Display();
  // The timeframe selector was previously a dead control — it set state nothing
  // read, so every window rendered identical numbers. It now drives the query.
  const [tfm, setTfm] = useState("24h");
  const { stats, loading } = useTv2Trades(TOKEN.mint, tfm, 1);
  const totalTrades = stats ? stats.buys + stats.sells : 0;
  const buysPct = stats && totalTrades > 0 ? (stats.buys / totalTrades) * 100 : null;
  const totalActors = stats ? stats.buyers + stats.sellers : 0;
  const buyersPct =
    stats && totalActors > 0 ? (stats.buyers / totalActors) * 100 : null;
  // 24h change is the only real change aggregate (indexer-written). Any other
  // window has no computed change, so it reads "—" rather than a scaled guess.
  const change = tfm === "24h" && TOKEN.marketCapUsd > 0 ? TOKEN.change : null;
  const empty = !loading && totalTrades === 0;

  return (
    <div className={cx(CARD, "p-4")}>
      <div className="flex items-center justify-between">
        <span className="text-[15px] font-bold text-white">Stats</span>
        <span className="flex items-center gap-1 text-[12px] font-semibold">
          {["5m", "1h", "6h", "24h"].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTfm(t)}
              className={cx(
                "rounded-md px-2 py-1 transition",
                tfm === t ? "bg-[#242824] text-white" : "text-[#8b938b] hover:text-white"
              )}
            >
              {t}
            </button>
          ))}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between text-[12.5px]">
        <span className="text-[#8b938b]">
          Price change{" "}
          <span
            className={cx(
              "font-bold",
              change == null
                ? "text-[#4d564d]"
                : TOKEN.change24h >= 0
                  ? "text-[#4ade80]"
                  : "text-[#f87171]"
            )}
          >
            {change ?? "—"}
          </span>
        </span>
        <span className="text-[#8b938b]">
          Volume <span className="font-bold text-white">{stats?.volume ?? "—"}</span>
        </span>
      </div>

      {empty ? (
        <div className="mt-4 rounded-lg bg-[#191c19] px-3 py-4 text-center text-[12.5px] text-[#8b938b]">
          No trades in the last {tfm}.
        </div>
      ) : (
        <div className="mt-3 space-y-3.5">
          {/* `unknown` blanks the meter — a 50/50 bar next to "—" would read as
              a measured even split rather than "not loaded yet". */}
          <SplitRow
            leftVal={stats ? String(stats.buys) : "—"}
            leftLabel="buys"
            rightVal={stats ? String(stats.sells) : "—"}
            rightLabel="sells"
            leftPct={buysPct ?? 0}
            unknown={buysPct == null}
          />
          <SplitRow
            leftVal={stats?.buyVol ?? "—"}
            leftLabel="buy vol"
            rightVal={stats?.sellVol ?? "—"}
            rightLabel="sell vol"
            leftPct={stats?.buyVolPct ?? 0}
            unknown={stats?.buyVolPct == null}
          />
          <SplitRow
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

/** Audit card — real token-safety tiles.
 *
 *  This card previously rendered a module-level const, so EVERY token showed the
 *  same six numbers — including a reassuring "Dev 0.0%" and "Snipers 0.4%" that
 *  had nothing to do with the token being viewed. That is the most dangerous
 *  kind of fake data on this page, so the tiles are now split by provenance:
 *
 *    REAL   Holders  — TokenLaunch.holderCount, counted on-chain by the indexer
 *                      janitor (distinct non-zero token accounts, 5-min cadence)
 *           Top 10   — on-chain concentration, curve vault excluded
 *           Dev      — the creator wallet's own share, from the same read
 *    ABSENT Snipers / Bundlers — no indexer, no column, no API anywhere in the
 *                      repo (the real board route hardcodes 0). HIDDEN.
 *           Total fees — no per-token fee aggregate exists. HIDDEN.
 *
 *  Mint-authority / freeze-authority / LP-burned are NOT shown either: they hold
 *  only as on-chain program invariants with zero runtime verification here, and
 *  a green "revoked" badge nobody checked is worse than no badge. */
function AuditCard() {
  const TOKEN = useTv2Display();
  const { rows, top10Pct, loading, error, sample } = useTv2Holders(TOKEN.mint);
  const dev = rows.find((r) => r.isDev);

  const tiles: { label: string; value: string; hint?: string }[] = [
    {
      label: "Holders",
      // The indexer count lags (0 until the janitor's next pass); when it
      // has nothing yet, fall back to the on-chain list on this same page
      // so the tile never reads "—" above a populated Holders tab. The
      // route returns the top 20 only, so a full page reads "20+".
      value:
        TOKEN.holders > 0
          ? fmtCount(TOKEN.holders)
          : !sample && rows.length > 0
            ? rows.length >= 20
              ? `${rows.length}+`
              : String(rows.length)
            : loading
              ? "…"
              : "—",
      hint: "Distinct wallets holding a non-zero balance, counted on-chain.",
    },
    {
      label: "Top 10",
      // 2 dp — the Holders tab and its rows use the same precision, so the
      // two readouts of one number can't disagree (99.99 ≠ "100.0").
      value: top10Pct != null ? `${top10Pct.toFixed(2)}%` : loading ? "…" : "—",
      hint: "Share of circulating supply held by the 10 largest wallets (the bonding-curve vault is excluded).",
    },
    {
      label: "Dev",
      // The holders read only covers the top 20 accounts, and two success paths
      // return an empty list with no error. If the creator wallet was not
      // POSITIVELY OBSERVED we say so — rendering "0.0%" would turn missing
      // evidence into a reassuring claim that the dev holds nothing.
      value: dev ? `${dev.supplyPct.toFixed(2)}%` : loading ? "…" : "—",
      hint: dev
        ? "Share of circulating supply held by the creator wallet."
        : "The creator wallet wasn't in the top 20 holders, so its share is unknown — not necessarily zero.",
    },
  ];

  return (
    <div className={cx(CARD, "p-4")}>
      <div className="text-[15px] font-bold text-white">Audit</div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {tiles.map((a) => (
          <div
            key={a.label}
            title={a.hint}
            className="rounded-lg bg-[#1e221e] px-2 py-2.5 text-center"
          >
            <div className="flex items-center justify-center gap-1 text-[11.5px] font-medium text-[#8b938b]">
              {a.label} <Info size={10} />
            </div>
            <div className="mt-1 text-[14px] font-bold tabular-nums text-white">
              {a.value}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-[#5f665f]">
        {/* Provenance, not a flag: the demo stand-in rows say so, chain
            reads say so. */}
        {sample
          ? "Demo figures. Sniper, bundler and fee analysis isn't indexed yet — those tiles are hidden rather than shown as zero."
          : "Read from chain. Sniper, bundler and fee analysis isn't indexed yet — those tiles are hidden rather than shown as zero."}
      </p>
    </div>
  );
}

/** "Create community" for a non-Sigma token (beta item 21): POSTs the
 *  ungated create route and lands in the room. Idempotent server-side, so a
 *  second press simply opens the room that exists. */
function CreateCommunityButton({
  mint,
  ticker,
  size = "md",
}: {
  mint: string;
  ticker: string;
  /** "lg" = the card's main CTA face; "md" = the hover bubble's. */
  size?: "md" | "lg";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function create() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(mint)}/create`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { href?: string; error?: string };
      if (!res.ok || !data.href) {
        setError(
          res.status === 401
            ? "Sign in to create a community."
            : res.status === 404
              ? "This token isn't on the board yet."
              : res.status === 429
                ? "Slow down — try again in a moment."
                : "Couldn't create the community. Try again."
        );
        return;
      }
      router.push(data.href);
    } catch {
      setError("Couldn't reach Sigma. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={create}
        disabled={busy}
        data-testid="tv2-create-community"
        data-origin="external"
        className={cx(
          "mt-3 flex w-full items-center justify-center rounded-lg bg-[#4ade80] font-bold text-[#052e16] transition hover:bg-[#86efac] disabled:opacity-60",
          size === "lg" ? "h-10 gap-2 text-[13.5px]" : "h-9 gap-1.5 text-[12.5px]"
        )}
      >
        {busy ? "Creating…" : `Create ${ticker} community`} <ArrowRight size={size === "lg" ? 15 : 14} />
      </button>
      {error && (
        <p role="alert" className="mt-2 text-[11.5px] leading-snug text-rose-300">
          {error}
        </p>
      )}
    </>
  );
}

function CommunityCard() {
  const TOKEN = useTv2Display();
  // Hover mechanics for the community bubble (#3) — same open/close pattern as the
  // creator popover.
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const openNow = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setOpen(true);
  };
  const scheduleClose = () => {
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };
  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    []
  );
  return (
    <div className={cx(CARD, "p-4")}>
      {/* Community bubble — pfp + name + BLUE @handle, hoverable → community
          popover (banner, pfp, @handle, members, Join) (#3). */}
      <div className="relative" onMouseEnter={openNow} onMouseLeave={scheduleClose}>
        <div className="flex cursor-pointer items-center gap-2.5">
          <Tv2Img
            src={TOKEN.communityImageUrl}
            alt=""
            seed={TOKEN.communityHandle}
            className="h-9 w-9 shrink-0 rounded-lg object-cover text-[14px] ring-1 ring-inset ring-white/10"
          />
          <div className="min-w-0">
            <div className="text-[14px] font-bold text-white">{TOKEN.ticker} community</div>
            <div className="truncate text-[12px]">
              <span className="font-semibold text-[#4d9fff]">@{TOKEN.communityHandle}</span>
              {TOKEN.communityMembers != null && (
                <span className="text-[#8b938b]">
                  {" "}
                  · {fmtCount(TOKEN.communityMembers)} members
                </span>
              )}
            </div>
          </div>
        </div>
        {open && (
          <div
            role="dialog"
            aria-label={`@${TOKEN.communityHandle} community`}
            onMouseEnter={openNow}
            onMouseLeave={scheduleClose}
            className="absolute left-0 top-[calc(100%+8px)] z-50 w-[300px] overflow-hidden rounded-2xl border border-[#232723] bg-[#151815] shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]"
          >
            <div className="relative h-[74px] w-full overflow-hidden bg-[#1e221e]">
              <Tv2Img
                src={TOKEN.communityBannerUrl}
                alt=""
                hidden
                seed={TOKEN.communityHandle}
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#151815] via-[#151815]/25 to-transparent" />
            </div>
            <div className="relative px-4 pb-3">
              <Tv2Img
                src={TOKEN.communityImageUrl}
                alt=""
                seed={TOKEN.communityHandle}
                className="relative z-10 -mt-9 h-16 w-16 rounded-xl object-cover text-[22px] ring-4 ring-[#151815]"
              />
              <div
              className="mt-2 text-[15px] font-bold text-white"
              data-testid="tv2-community-label"
              data-origin={TOKEN.isSigma ? "sigma" : "external"}
            >
              {TOKEN.ticker} community
            </div>
              <div className="text-[13px] font-semibold text-[#4d9fff]">
                @{TOKEN.communityHandle}
              </div>
              <div className="mt-2 text-[12.5px]">
                <span className="font-bold tabular-nums text-white">
                  {TOKEN.communityMembers != null ? fmtCount(TOKEN.communityMembers) : "—"}
                </span>{" "}
                <span className="text-[#8b938b]">Members</span>
              </div>
              {/* Chat off (the creator's choice, 2026-10-17): the page is
                  still the community's public entry, but there is no room to
                  join — so the button names the page, not a join. */}
              {TOKEN.isSigma ? (
                <a
                  href={TOKEN.communityHref}
                  className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#4ade80] text-[12.5px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
                >
                  {TOKEN.communityChat ? "Join community" : "Community page"} <ArrowRight size={14} />
                </a>
              ) : (
                // A token Sigma did not launch has no community until someone
                // makes one (founder 2026-10-23, beta item 21): ungated —
                // anyone creates it, and lands in its open room.
                <CreateCommunityButton mint={TOKEN.mint} ticker={TOKEN.ticker} />
              )}
              {TOKEN.isSigma && !TOKEN.communityChat && (
                <p className="mt-2 text-[11.5px] leading-snug text-[#8b938b]">
                  The creator launched {TOKEN.ticker} without a community chat.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
      {/* Main CTA — navigates to the token's community page (#3). With the
          chat off it is the page, not a join (see the bubble above). On a
          token Sigma did not launch it CREATES the community (beta item 21). */}
      {TOKEN.isSigma ? (
        <a
          href={TOKEN.communityHref}
          className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#4ade80] text-[13.5px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
        >
          {TOKEN.communityChat ? "Join community" : "Community page"} <ArrowRight size={15} />
        </a>
      ) : (
        <CreateCommunityButton mint={TOKEN.mint} ticker={TOKEN.ticker} size="lg" />
      )}
    </div>
  );
}

// Map a REAL callout row → the shared CalloutPopover's SelectedCallout shape.
// The row carries the REAL call time + at-call market cap (useTv2Callouts), so
// the popover reports those — it used to pass atSec=now and the CURRENT cap,
// making every popover read "Called just now · Since call +0.0%" while the row
// under it showed the true age/at-call figures.
function calloutToSelected(c: Tv2CalloutRow, fallbackMc: number): SelectedCallout {
  const calledMs = Date.parse(c.calledAtIso);
  return {
    id: c.key,
    name: c.name,
    handle: c.handle,
    // Real rows from /api/callouts/by-mint — profile links are safe.
    isReal: true,
    // Empty string => CalloutPopover renders the initial-letter fallback.
    avatarUrl: c.avatarUrl ?? "",
    at: 0.5,
    // No Position/Holding model exists and a Callout stores a userId (not a
    // wallet), so the caller's position can't be derived. Report "no position"
    // instead of the fixture's invented $800 × multiple.
    hasPosition: false,
    positionUsd: 0,
    pnlUsd: 0,
    pnlPct: 0,
    diamonds: c.diamonds,
    // Legacy quote-less calls may lack the recorded cap — the current cap is
    // the honest fallback ("since call" then reads flat rather than invented).
    calledAtMc: c.calledAtMcUsd ?? fallbackMc,
    atSec: Number.isFinite(calledMs)
      ? Math.floor(calledMs / 1000)
      : Math.floor(Date.now() / 1000),
    anchorX: 0,
    anchorY: 0,
  };
}

/* ── Thesis markets (founder 2026-10-23, beta item 26) ────────────────────────
   Below Recent callouts. A regular thesis is text; a thesis MARKET is a
   binary yes/no conviction bet: the poster seeds the pool with an opening
   position, others buy yes or no. Each card: the question, the poster's
   opening side and size, the current odds, the pool depth. Hovering Yes or
   No preps the buy (the Quick Buy amount at the live price); with
   quick-trade ON a tap fires it, OFF a tap opens the compact confirm. */
function ThesisMarketsCard() {
  const TOKEN = useTv2Display();
  // The prediction market's OWN card and bet flow, rebranded (founder
  // correction 2026-10-23) — the same card the DEX tab, the live-room deck
  // and the timeline's discovery slots draw.
  const { markets, error, setMarkets } = useThesisMarkets(TOKEN.mint);
  const [note, setNote] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [side, setSide] = useState<"YES" | "NO">("YES");
  const [stake, setStake] = useState(25);
  const [posting, setPosting] = useState(false);
  const endpoint = thesisMarketsEndpoint(TOKEN.mint);
  const say = (msg: string) => setNote(msg);

  async function post() {
    if (posting || question.trim().length < 15) return;
    setPosting(true);
    setNote(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: question.trim(), side, stakeUsdc: stake }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string; markets?: LivePredictionCardData[] };
      if (!res.ok) {
        say(res.status === 401 ? "Sign in to post a thesis market." : res.status === 429 ? "Slow down — try again in a moment." : j.error === "VALIDATION" ? "A question needs 15–200 characters and a stake of $1–$10,000." : j.error === "TOKEN_NOT_FOUND" ? "Sigma doesn't know this token yet." : "Couldn't open the market. Try again.");
        return;
      }
      if (j.markets) setMarkets(j.markets);
      setQuestion("");
      setComposerOpen(false);
      say(`Market open — you seeded ${side} with $${stake} in paper (play money). It leads the timeline's discovery cards now.`);
    } catch {
      say("Couldn't reach Sigma. Try again.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className={cx(CARD, "flex flex-col p-4")} data-testid="tv2-thesis-markets">
      <div className="flex items-center gap-2 text-[15px] font-bold text-white">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#2b4a36] bg-[#12281a] text-[#4ade80]">
          <TrendingUp size={13} />
        </span>
        Thesis markets
        <span className="rounded bg-[#242824] px-1.5 py-px text-[11px] font-bold text-[#c9d1c9]">
          {markets?.length ?? 0}
        </span>
        {/* Thesis markets run on the PAPER ledger — every $ here is play
            money, said on a real-money trading surface where it matters. */}
        <PaperBadge />
        <button
          type="button"
          onClick={() => setComposerOpen((v) => !v)}
          className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#2b4a36] bg-[#12281a] px-2.5 text-[11.5px] font-bold text-[#4ade80] transition hover:bg-[#16331f]"
          data-testid="tv2-thesis-market-new"
        >
          <PenSquare size={12} /> Post a thesis market
        </button>
      </div>
      <p className="mt-1 text-[11.5px] text-[#8b938b]">
        Yes / no conviction bets on {TOKEN.ticker}. The poster seeds the pool; everyone else buys a side. A new market leads the timeline.
      </p>

      {composerOpen && (
        <div className="mt-3 space-y-2 rounded-xl border border-[#232723] bg-[#0f120f] p-3" data-testid="tv2-thesis-market-composer">
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={200}
            rows={2}
            placeholder={`Will ${TOKEN.ticker} …? (a yes / no question, 15–200 characters)`}
            className="w-full resize-none rounded-lg border border-[#232723] bg-[#151815] px-3 py-2 text-[13px] text-white placeholder:text-[#5b635b] focus:border-[#4ade80]/50 focus:outline-none"
          />
          <PaperExplainerLine />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#8b938b]">Your side</span>
            {(["YES", "NO"] as const).map((sd) => (
              <button
                key={sd}
                type="button"
                onClick={() => setSide(sd)}
                className={cx(
                  "h-8 rounded-lg px-3 text-[12px] font-extrabold transition",
                  side === sd
                    ? sd === "YES"
                      ? "bg-[#4ade80] text-[#052e16]"
                      : "bg-[#fb7185] text-[#4c0519]"
                    : "border border-[#2a2f2a] text-[#c9d1c9] hover:bg-white/[0.06]"
                )}
              >
                {sd}
              </button>
            ))}
            <span className="ml-2 text-[11.5px] font-bold uppercase tracking-wide text-[#8b938b]">Opening stake</span>
            <div className="flex items-center gap-1">
              {[10, 25, 100, 500].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setStake(v)}
                  className={cx(
                    "h-8 rounded-lg px-2.5 text-[12px] font-extrabold tabular-nums transition",
                    stake === v ? "bg-green-500/[0.24] text-green-200" : "bg-green-500/[0.10] text-green-300 hover:bg-green-500/[0.18]"
                  )}
                >
                  ${v}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={post}
              disabled={posting || question.trim().length < 15}
              className="ml-auto h-8 rounded-lg bg-[#4ade80] px-3.5 text-[12px] font-bold text-[#052e16] transition hover:bg-[#86efac] disabled:opacity-50"
              data-testid="tv2-thesis-market-post"
            >
              {posting ? "Opening…" : `Open market · seed ${side} $${stake} paper`}
            </button>
          </div>
        </div>
      )}

      {note && (
        <p role="status" className="mt-2 text-[12px] text-[#c9d1c9]">
          {note}
        </p>
      )}

      <div className="mt-3 space-y-2">
        {markets === null ? (
          <TableState text="Loading thesis markets…" pulse />
        ) : error && markets.length === 0 ? (
          <TableState text="Thesis markets unavailable." />
        ) : markets.length === 0 ? (
          <TableState text={`No thesis markets on ${TOKEN.ticker} yet — post the first.`} />
        ) : (
          <ThesisMarketList markets={markets} testIdPrefix="tv2-thesis" />
        )}
      </div>
    </div>
  );
}

/** Recent callouts card — matches the Holders/Trades card height (≈522px, the
 *  6-row holders table beside it in the main column) and lists each callout with
 *  its own ⋮ menu. */
function CalloutsCard() {
  const TOKEN = useTv2Display();
  const [selected, setSelected] = useState<SelectedCallout | null>(null);
  const marketCapUsd = TOKEN.marketCapUsd;
  const { rows, loading, error } = useTv2Callouts(TOKEN.mint);
  // Row ⋮ actions — one composer/DM-modal mount for the card.
  const rowMenu = useRowMenuActions();
  const open = (c: Tv2CalloutRow) =>
    setSelected(calloutToSelected(c, marketCapUsd));

  return (
    <div className={cx(CARD, "flex h-[522px] flex-col p-4")}>
      <div className="flex items-center gap-2 text-[15px] font-bold text-white">
        {/* square rounded-corner bordered megaphone icon */}
        <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#2b4a36] bg-[#12281a] text-[#4ade80]">
          <Megaphone size={13} />
        </span>
        Recent callouts
        <span className="rounded bg-[#242824] px-1.5 py-px text-[11px] font-bold text-[#c9d1c9]">
          {rows.length}
        </span>
      </div>
      <div className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
        {loading ? (
          <TableState text="Loading callouts…" pulse />
        ) : error ? (
          <TableState text="Callouts unavailable." />
        ) : rows.length === 0 ? (
          <TableState text={`Nobody has called ${TOKEN.ticker} yet.`} />
        ) : (
          rows.map((c) => (
          // Whole item opens the REAL CalloutPopover for that caller.
          <div
            key={c.key}
            role="button"
            tabIndex={0}
            onClick={() => open(c)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                open(c);
              }
            }}
            // Quote-first thesis surfaces as a hover tooltip (zero layout
            // change — an in-row quote line needs a design pass, flagged).
            title={c.note ?? undefined}
            className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1.5 py-2.5 transition hover:bg-white/[0.04]"
          >
            <Tv2Img
              src={c.avatarUrl}
              alt=""
              hidden
              seed={c.handle}
              className="h-9 w-9 shrink-0 rounded-lg object-cover text-[15px]"
            />
            <div className="min-w-0 flex-1">
              {/* @handle + real Sigma badges */}
              <div className="flex min-w-0 items-center gap-0.5 text-[13px]">
                <span className="truncate font-bold text-white">@{c.handle}</span>
                <CreatorBadges handle={c.handle} size={13} />
              </div>
              {/* prominent timestamp (green), pulled to the left away from the ⋮ */}
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px]">
                <span className="font-bold text-[#4ade80]">{c.time}</span>
                {c.price && (
                  <>
                    <span className="text-[#5b635b]">·</span>
                    <span className="text-[#8b938b]">
                      called at{" "}
                      <span className="font-semibold text-[#c9d1c9]">{c.price}</span>
                    </span>
                  </>
                )}
                {c.mult && (
                  <>
                    <span className="text-[#5b635b]">·</span>
                    <span className="font-bold text-[#4ade80]">{c.mult}</span>
                  </>
                )}
              </div>
              {/* The Callout table has no note/comment column — nothing to show. */}
            </div>
            {/* ⋮ menu — far right; its click/keypress must not open the detail
                view (guard both pointer AND keyboard activation). */}
            <span
              className="shrink-0"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <RowMenu
                label={`Actions for @${c.handle}'s callout`}
                items={ROW_MENU_ITEMS}
                actions={rowMenu.build({
                  // DM payload — CalloutsList's callout-share grammar.
                  title: `@${c.handle}`,
                  subtitle: c.price
                    ? `Called at ${c.price} MC${c.mult ? ` · ${c.mult}` : ""}`
                    : `Called ${c.time}`,
                  avatarUrl: c.avatarUrl ?? undefined,
                  message: `@${c.handle} called ${TOKEN.ticker} ${c.time}${c.price ? ` at ${c.price} MC` : ""}${c.mult ? ` — now ${c.mult}` : ""}`,
                })}
              />
            </span>
          </div>
        ))
        )}
      </div>
      {selected && (
        <CalloutPopover
          callout={selected}
          token={{
            ticker: TOKEN.ticker.replace(/^\$/, ""),
            priceUsd: TOKEN.priceUsd,
            marketCapUsd,
          }}
          onClose={() => setSelected(null)}
        />
      )}
      {/* Quote composer + share-via-DM modal — body portals (null when
          closed), mounted at the CARD level (never inside the ⋮ portal). */}
      {rowMenu.composer}
      {rowMenu.dmModal}
    </div>
  );
}

export function TradeViewV2() {
  const router = useRouter();
  const TOKEN = useTv2Display();
  // Round 36 (item 4): this EXPANDED view's Live Spaces cluster is REAL
  // and SCOPED to its own token (the header-global drawer lists all
  // spaces; expanded views list theirs). Same data path as the Terminal
  // header used pre-r36: live rooms endpoint first, per-mint demo rooms
  // as the labeled fallback.
  const [spacesOpen, setSpacesOpen] = useState(false);
  const spacesBtnRef = useRef<HTMLButtonElement>(null);
  const liveRooms = useLiveRooms(TOKEN.mint, TOKEN.creator);
  // The viewer's demo switch gates the per-mint demo fallback (an empty
  // token with demo content off lists nothing rather than invented rooms).
  const demo = useDemoMode();
  const spaces = useMemo(
    () =>
      buildLiveSpaces(
        {
          mint: TOKEN.mint,
          creator: TOKEN.creator.replace(/^@/, ""),
          imageUrl: TOKEN.imageUrl,
        },
        liveRooms,
        demo
      ),
    [TOKEN.mint, TOKEN.creator, TOKEN.imageUrl, liveRooms, demo]
  );
  const { openRoom } = useLiveRoom();
  const bareTicker = TOKEN.ticker.replace(/^\$/, "");
  return (
    // CHANGE #1: the Pump sidebar is gone — this page now renders inside our
    // app's <AppShell> (the real LeftSidebar). Full-bleed here cancels <main>'s
    // px-4/pt-4 so the Pump content sits edge-to-edge beside the real nav.
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      {/* Platform-standard header kit. Round 27: the TwoToneTheme mount moved
          to the SHELL (AppShell + the preview clients' own trees) — every
          render path of this view already sits under one, so the local mount
          was redundant. The SigmaTopBar wrapper's -mx-4/lg:-mt-4 cancels
          <main>'s px-4/lg:pt-4 so the bar sits flush edge-to-edge at the top.
          Sticky: the app shell's bar is sticky top-0 z-50 — this page's copy
          scrolled away with the content (search/wallet/Go Live gone the
          moment you looked at holders), the only surface in the app where
          the header didn't pin. */}
      <div className="sticky top-0 z-50 -mx-4 lg:-mt-4">
        {/* DIVERGENCE from origin/main (trenches-preview round 15): the bar's
            back square is wired so the in-Terminal mount (DEX-tab click →
            this view) can exit back to the board; upstream mounts it unwired.
            Round 36: the Live Spaces cluster is wired too — SCOPED to this
            token (see the drawer mount below). */}
        <SigmaTopBar
          onBack={() => window.history.back()}
          liveSpacesCount={spaces.totalListeners}
          onLiveSpaces={() => setSpacesOpen((v) => !v)}
          liveSpacesButtonRef={spacesBtnRef}
        />
      </div>

      {/* Scoped Live Spaces drawer — THIS token's rooms only (the round-36
          global listing lives on the header-global open outside expanded
          views). Joining opens the v2 live room modal over this view. */}
      <LiveSpacesDrawer
        open={spacesOpen}
        onClose={() => setSpacesOpen(false)}
        ticker={bareTicker}
        spaces={spaces}
        anchorRef={spacesBtnRef}
        onJoin={(room) => {
          setSpacesOpen(false);
          openRoom(room.streamId ?? `space-${room.handle}`, {
            surface: "modal",
            meta: {
              title: `@${room.handle}'s space`,
              hostName: room.displayName ?? room.handle,
              hostUsername: room.handle,
              // Real rows carry the host's account id: without it the token's
              // creator opening their own space here joined as audience.
              hostUserId: room.hostUserId ?? undefined,
              hostAvatarUrl: room.avatarUrl ?? null,
              listenerCount: room.listeners,
            },
          });
        }}
        onCreate={() => {
          setSpacesOpen(false);
          // SPA navigation carrying this view's token, matching every other
          // Live Spaces surface (CommunitiesTopBar / LaunchpadPageLayout).
          // The hard document navigation here dropped the app shell, the
          // scroll position and all in-memory state on a full reload.
          router.push(
            `/streams/new?${new URLSearchParams({
              tagMint: TOKEN.mint,
              tagHandle: TOKEN.creator.replace(/^@/, ""),
              tagTicker: TOKEN.ticker.replace(/^\$/, ""),
            }).toString()}`
          );
        }}
      />

      {/* px-4 below lg so the stacked columns keep 343px of content at 375
          — and so the Suspense skeleton (trade-view-v2/[mint]/loading.tsx)
          stays geometrically identical and nothing jumps on swap. */}
      <div className="mx-auto w-full max-w-[1720px] px-4 py-5 lg:px-6">
        {/* TOP ROW (CHANGE #4): token header (chart-column width) + ad slot.
            Same 2-col template as the content grid below; items-stretch makes the
            ad card match the header's height. Header stays chart-width because it
            occupies the same left column as the chart. */}
        {/* The HEADER is the row-height driver (founder 2026-08-10: the ad
            was stretching the header on 13" screens). The ad cell has ZERO
            natural height — relative shell + absolute fill — so the row is
            exactly as tall as the compact header and the ad crops to match,
            never the other way around. */}
        {/* MOBILE: single column below lg. The two-track template has a
            420px minimum (minmax(0,1fr) floors at 0, but the 400px rail +
            gap-5 do not), so inside the 327px content box at 375 it forced
            ~93px of document-level horizontal scroll AND collapsed the
            left column to 0. Every non-wide-desktop token click lands
            here (LaunchpadPageLayout onOpenLaunch), so this is THE mobile
            trade surface. lg: restores the authored desktop template. */}
        <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <TokenHeader />
          {/* Top-right: rotating founder-ad carousel, overridden by the creator's
              live video feed when they're live on camera (#1). */}
          <div className="relative min-h-0">
            {/* max-lg:static — the desktop trick here is a ZERO-height cell with
                an absolute fill, so the header alone drives the row height. Once
                the grid stacks to one column that cell is its own row, so it
                really was 0px tall and the ad painted straight over the bonding
                bar / chart below it. Static below lg lets the panel flow at its
                own height (Tv2AdPanel's roots carry min-h-[130px]); the h-full
                then resolves to auto instead of 100% of nothing. */}
            <div className="absolute inset-0 [&>*]:h-full max-lg:static">
              <Tv2AdPanel
                mint={TOKEN.mint}
                creator={TOKEN.creator}
                creatorWallet={TOKEN.creatorWallet}
                ticker={TOKEN.ticker.replace(/^\$/, "")}
                // Ads have no backing store. The fixture is shown ONLY on the demo
                // route; a real token renders the panel's empty state rather than a
                // carousel labelled "Sponsored · sigma.xyz" for products that don't
                // exist. (Tv2AdPanel still shows a real creator's live feed here.)
                adMedia={TOKEN.mint === TV2_DEMO_TOKEN.launch.mint ? TV2_DEMO_ADS : []}
              />
            </div>
          </div>
        </div>

        {/* CONTENT ROW — chart (left) and trade panel (right) share a top edge. */}
        {/* MOBILE: same 420px-minimum overflow as the row above — chart and
            trade rail stack below lg instead of scrolling the document. */}
        <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          {/* MAIN column */}
          <div className="min-w-0 space-y-5">
            <div className={cx(CARD, "space-y-3 p-4")}>
              <ChartSection />
            </div>
            <AboutCard />
            <GoldRewardsCard />
            <HoldersPanel />
          </div>

          {/* RIGHT rail — trade panel + info cards. */}
          <div className="space-y-3.5">
            <TradePanel />
            <StatsCard />
            <AuditCard />
            <CalloutsCard />
            <ThesisMarketsCard />
          </div>
        </div>
      </div>
    </div>
  );
}
