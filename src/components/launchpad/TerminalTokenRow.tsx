"use client";

// TerminalTokenRow — the dense, Pump.fun/Padre-style rectangular card
// used ONLY on the Sigma Terminal's Trending / DEX / Multi-DEX tabs. The
// Sigma Creator + Sigma Pre-Sale tabs keep their existing Q-cards
// (CreatorTokenCard) untouched.
//
// Short-and-WIDE, information-dense. A square token image on the left
// (full card height) with the truncated contract overlaid along its
// bottom edge; everything else lives in a four-row stack on the right
// that sets the card's height, so enlarging the art never makes the
// card taller:
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │ ┌──────┐ Name $TICKER                      V $12   MC $2.3K   │
//   │ │ IMG  │ 11s · 👥1.2K 👁24K ❤1.2K 💎340  +45%  ⚡🎯           │
//   │ │3c7…gm│ @creator · ⭐42 · 👥1.4K · 31 flwing            𝕏    │
//   │ └──────┘ [T10 38%][Dev hold][🎯8][Ins6%][Bndl4%]   [Σ 0 SOL] │
//   └──────────────────────────────────────────────────────────────┘
//
// Interactions:
//   • Click Fast Buy → quick buy (stubbed for mock mints).
//   • Click anywhere else → onOpen(entry), which always opens the expanded
//     token view (TokenTradingView) — never the live room directly, even when
//     the creator is broadcasting. The live room is reached from inside that
//     view via the pulsating "Creator is Live" pill. Every token-open surface
//     (board rows, Q-cards, trending rails) routes through the same handler.
//   • Hyperactive hovers: image (full art), @handle (dev profile +
//     wallet + followers), 𝕏 (social/contract links), T10 pill (holder
//     breakdown). Smaller stats expose a title tooltip.

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  CircleDollarSign,
  Copy,
  Droplet,
  ExternalLink,
  Gauge,
  Globe,
  Heart,
  Lock,
  Megaphone,
  MessageCircle,
  MoreVertical,
  PictureInPicture2,
  Quote,
  Repeat2,
  Send,
  Shield,
  Unlock,
  Star,
  Users,
  UserX,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaMark } from "@/components/ui/SigmaMark";
import {
  AGENT_GLYPH,
  BADGE_INFO,
  CONTRACT_GLYPHS,
  HANDED_OVER_FEE_ROW_LABEL,
  HANDED_OVER_WAIVED_NOTE,
  MARKETING_GLYPH,
  badgeChainFrom,
  badgeInfoFor,
  chainPillFor,
  handedOverBadgeInfo,
  handoverUnknownBadgeInfo,
  resolveTokenBadges,
  splitFromFeatures,
  type BadgeGlyph,
} from "@/lib/launchpad/badges";
import { ChainPill } from "./ChainPill";
import { StockPairChip } from "./StockPairChip";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeIcon, type UserBadge } from "@/components/org/BadgeIcon";
import { useCreatorBadgesProbe } from "@/components/org/HandleBadges";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { isLiveTerminal, terminalLinks } from "@/lib/terminal/source";
import { useHandover } from "@/lib/feeSharing/useHandedOver";
import { useLaunchGoldHour } from "@/lib/gold/useLaunchGoldHour";
import {
  computeTradeFeesForTier,
  getTokenTradeFees,
  toFeeChain,
  feeLabel,
  type TradeFeeBreakdown,
  type FeeStage,
  feeChainOfTier,
} from "@/lib/launchpad/fees";
import { toggleFavoriteMint } from "@/lib/launchpad/useLocalFavorites";
import { useTokenQuote } from "./useTokenQuote";
import { useShareDM } from "./useShareDM";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { usePinnedItems } from "./pinnedItems";
import {
  flashItemToast,
  standardItemActions,
} from "./standardItemActions";
import { getTerminalEntryByMint, type TerminalEntry } from "./terminalData";
// Round 26: the @handle hover popover renders the TradeView V2 profile
// card (the exact component the V2 header's creator hover uses) instead
// of the old bespoke dev card. Benign import cycle: TradeViewV2 already
// imports CreatorBadges from this file; both bindings are render-time
// function references, never touched at module-eval time.
import { Tv2ProfileHoverCard, type Tv2FollowControl } from "./tradeViewV2/TradeViewV2";
import { useHostFollow } from "@/components/liveroom/host/useHostFollow";
import { CueAgeStamp } from "@/components/cuecards/CueAgeStamp";
import {
  useCommunityMembership,
  useTopHolders,
  useViewerLpPosition,
} from "./terminalRowReads";

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

function fmtUsd(n: number): string {
  return `$${fmtCompact(n)}`;
}

function fmtAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function fmtAgeLong(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.floor(s)} seconds ago`;
  if (s < 3600) return `${Math.floor(s / 60)} minutes ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hours ago`;
  return `${Math.floor(s / 86400)} days ago`;
}

function fmtAgoMin(min: number): string {
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / 1440)}d`;
}

/** Short countdown for the heart cooldown — "59m", "12m", or "<1m". */
function fmtCooldown(ms: number): string {
  const m = Math.ceil(ms / 60000);
  return m <= 1 ? "<1m" : `${m}m`;
}

/** Human duration WITHOUT a trailing "ago" — used for the dev hold time
 *  ("Dev holding for 20 minutes"). */
function fmtHeldFor(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "a while";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.floor(s)} seconds`;
  if (s < 3600) return `${Math.floor(s / 60)} minutes`;
  if (s < 86400) return `${Math.floor(s / 3600)} hours`;
  return `${Math.floor(s / 86400)} days`;
}

// Base58 alphabet (Solana addresses, Bitcoin-style — no 0, O, I, l). The
// five characters of "sigma" are all valid base58, so a generated address
// can legitimately END with the Sigma brand suffix.
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Deterministically derive a realistic, Solana-style base58 contract
 *  address that always ends with "sigma", seeded from the token's canonical
 *  mint. The raw mock mints embed the ticker (e.g. "GRUMPY…"), which looks
 *  fake when truncated; this maps each mint 1:1 to a believable 44-char
 *  on-chain address while preserving the Sigma brand tail. Same mint →
 *  identical address every render, so the displayed + copied value is
 *  stable and consistent across the card and its hover popover. */
function contractAddress(mint: string): string {
  // FNV-1a hash → 32-bit seed for a small deterministic PRNG (mulberry32).
  let h = 2166136261 >>> 0;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const rand = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let out = "";
  for (let i = 0; i < 39; i++) out += BASE58[Math.floor(rand() * 58)];
  return `${out}sigma`; // 44 chars total — realistic Solana mint length
}

/** Truncate a contract address for the card chip, always revealing the
 *  trailing "sigma" suffix (e.g. "7kP9…sigma"). */
function truncMint(addr: string): string {
  if (addr.length <= 9) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-5)}`;
}

/* ── Creator badges ──────────────────────────────────────────────────
 * The SAME two fixtures the rest of the app uses next to @handles: the
 * gold founder verification check and the "Delta Labs" org tile (rendered
 * through the shared BadgeRow / BadgeIcon). DEMO CONTENT: the hashed spread
 * below renders only with the viewer's demo switch on — verification is
 * subscription-gated, so a real creator wears only their REAL badges
 * (useCreatorBadges). */
const CREATOR_FOUNDER_BADGE: UserBadge = {
  kind: "FOUNDER",
  orgSlug: "founder",
  orgName: "Sigma Founder",
  badgeUrl: null,
  goldCheck: true,
};
const CREATOR_DELTA_BADGE: UserBadge = {
  kind: "ORG",
  orgSlug: "delta-labs",
  orgName: "Delta Labs",
  badgeUrl: null,
  goldCheck: false,
};

/** Deterministic per-creator badge set so the Q-card grid shows a realistic
 *  spread across cards — some handles get the gold founder check, some the
 *  Delta badge, some both, some none. Same handle → same badges every time. */
function creatorBadges(handle: string): UserBadge[] {
  let h = 2166136261;
  for (let i = 0; i < handle.length; i++) {
    h ^= handle.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  switch ((h >>> 0) % 4) {
    case 0:
      return [CREATOR_FOUNDER_BADGE];
    case 1:
      return [CREATOR_DELTA_BADGE];
    case 2:
      return [CREATOR_FOUNDER_BADGE, CREATOR_DELTA_BADGE];
    default:
      return [];
  }
}

const NO_CREATOR_BADGES: UserBadge[] = [];

/** A creator's badges as THIS viewer sees them. Demo switch on: the seeded
 *  fixture spread above (today's demo board). Off: the REAL badges from the
 *  shared per-handle probe (/api/users/[handle]/badges, cached and deduped
 *  in HandleBadges) — none for a handle that has none or no User row. */
export function useCreatorBadges(handle: string): UserBadge[] {
  const demo = useDemoMode();
  const probe = useCreatorBadgesProbe(demo ? null : handle);
  if (demo) return creatorBadges(handle);
  return probe?.badges ?? NO_CREATOR_BADGES;
}

/** Renders a creator's badges beside their @handle. Scoped to the Q cards
 *  (doesn't touch the global BadgeRow) so we can balance the pair: a touch
 *  more breathing room between them, and the gold check bumped up 2px so its
 *  scalloped shield reads at the same visual height as the solid Delta tile
 *  — they sit as a matched set, neither feeling taller or smaller. */
export function CreatorBadges({ handle, size = 13 }: { handle: string; size?: number }) {
  const badges = useCreatorBadges(handle);
  if (badges.length === 0) return null;
  return (
    <span className="ml-1 inline-flex items-center gap-1.5 align-middle">
      {badges.map((b) => (
        <BadgeIcon
          key={`${b.kind ?? "ORG"}:${b.orgSlug}`}
          badge={b}
          // Gold check (a scalloped shield with negative space at the edges)
          // looks ~2px smaller than the solid tile at the same box size, so
          // nudge it up to visually match.
          size={b.goldCheck && !b.badgeUrl ? size + 2 : size}
        />
      ))}
    </span>
  );
}

/** Deterministic creator profile picture — a seeded two-stop gradient
 *  square stamped with the handle's initial. This stands in for the
 *  creator's actual Sigma avatar (the mock specs carry no avatar field)
 *  WITHOUT ever reusing the token graphic, so the @handle reads as a
 *  person/account rather than the coin. Same handle → same colors. */
/** Deterministic twin-hue derivation from a handle — same handle always
 *  yields the same gradient. Shared by CreatorPfp AND the creator hover
 *  card banner so the avatar + banner read as one cohesive identity. */
export function handleHues(handle: string): { h1: number; h2: number } {
  let hash = 0;
  for (let i = 0; i < handle.length; i++) {
    hash = (hash * 31 + handle.charCodeAt(i)) >>> 0;
  }
  const h1 = hash % 360;
  const h2 = (h1 + 40 + (hash % 80)) % 360;
  return { h1, h2 };
}

export function CreatorPfp({
  handle,
  size = 15,
  className,
  rounded = "rounded-[3px]",
}: {
  handle: string;
  size?: number;
  className?: string;
  rounded?: string;
}) {
  const { h1, h2 } = handleHues(handle);
  const initial = (handle.replace(/[^a-z0-9]/gi, "")[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "shrink-0 inline-flex items-center justify-center font-black text-white/95 ring-1 ring-sky-400/40",
        rounded,
        className
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.56),
        lineHeight: 1,
        background: `linear-gradient(135deg, hsl(${h1} 70% 45%), hsl(${h2} 72% 38%))`,
      }}
    >
      {initial}
    </span>
  );
}

/** Bonding-curve progress ring drawn AROUND the square token graphic.
 *
 *  A green line traces the perimeter and fills proportionally to the
 *  token's bonding-curve percentage. The trace begins at the
 *  bottom-LEFT corner (where the Sigma mark sits) and runs:
 *    • bottom edge, left→right    …  0–25%
 *    • right edge,  bottom→top    … 25–50%
 *    • top edge,    right→left    … 50–75%
 *    • left edge,   top→bottom    … 75–100% → full circuit = ready to graduate
 *
 *  ⚠️ THE ORIGIN MOVED (2026-10-03). The trace used to start bottom-RIGHT,
 *  but that corner now belongs to the chain pill on every token graphic
 *  (docs/TOKEN_CONTRACTS_SPEC.md §6.1 — the same spot PumpFun uses, so it
 *  has to be the same spot on every surface). The Sigma mark keeps its job
 *  as the trace's start/finish point; it just moved one corner over.
 *
 *  Implementation: a rounded <rect> mirrored vertically so its native
 *  clockwise-from-top-left stroke becomes the bottom-left-origin,
 *  right→up→left→down path above. `pathLength="100"` normalizes the
 *  perimeter to 100 units, so stroke-dashoffset maps 1:1 to percentage
 *  and a CSS transition animates the fill smoothly as the value updates. */
function BondingCurveFrame({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const complete = clamped >= 99.5;

  return (
    <>
      <svg
        viewBox="0 0 100 100"
        fill="none"
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* faint groove showing the full circuit still to fill */}
        <rect
          x="2"
          y="2"
          width="96"
          height="96"
          rx="8"
          className="stroke-white/10"
          strokeWidth="0.9"
        />
        {/* green progress trace — hairline ~1.2px stroke */}
        <rect
          x="2"
          y="2"
          width="96"
          height="96"
          rx="8"
          pathLength={100}
          transform="scale(1 -1) translate(0 -100)"
          strokeLinecap="round"
          strokeDasharray="100"
          className={cn(
            "drop-shadow-[0_0_1.5px_rgba(34,197,94,0.5)]",
            complete ? "stroke-green-300" : "stroke-green-400"
          )}
          strokeWidth="1.3"
          style={{
            strokeDashoffset: 100 - clamped,
            transition: "stroke-dashoffset 0.7s cubic-bezier(0.22,1,0.36,1)",
          }}
        />
      </svg>
      {/* Sigma mark anchored to the bottom-LEFT corner — the trace's
          start/finish point. Glows green once fully bonded. (Bottom-right
          is the chain pill's; see the docblock.) */}
      <span
        className="pointer-events-none absolute -bottom-1 -left-1 inline-flex rounded-md ring-1 ring-black/60"
        title={`${clamped.toFixed(0)}% bonded`}
      >
        <SigmaMark
          size={20}
          fill="#0a0a0a"
          stroke={complete ? "#86efac" : "#22c55e"}
          glyphFill={complete ? "#86efac" : "#22c55e"}
        />
      </span>
    </>
  );
}

// Memo boundary (perf, 2026-07-26): the board re-renders on every search
// keystroke / quick-buy edit at the column level; without this, all ~29
// mounted rows re-render per keypress. Props are stable by construction —
// BoardColumn pins its callbacks (see TerminalBoard) and `entry` identity
// only changes when the feed refreshes — so memo turns typing into a
// filter-only re-render. Named function inside memo keeps devtools names.
export const TerminalTokenRow = memo(function TerminalTokenRow({
  entry,
  onOpen,
  onFastBuy,
  quickBuyUsd = 0,
  dense = false,
}: {
  entry: TerminalEntry;
  onOpen: (entry: TerminalEntry) => void;
  onFastBuy: (entry: TerminalEntry) => void;
  /** Active quick-buy amount (SOL) from the column toolbar — shown on the
   *  Fast Buy button and spent by the parent's onFastBuy handler. */
  /** Column quick-buy amount, DOLLARS (USD-first 2026-08-23). */
  quickBuyUsd?: number;
  /** Round 35 (item 2): dock-context density. The dock's ~456px rows are
   *  narrower than the board's columns, so `dense` (a) drops the r26
   *  right-edge CueAgeStamp — the tier-2 creator line already carries the
   *  green age, so the stamp read as a SECOND "days live" on the right —
   *  and (b) compacts the Fast Buy pill so it stops crunching the card.
   *  The board never passes this; its rendering is byte-identical. */
  dense?: boolean;
}) {
  const { launch, features } = entry;
  const up = launch.change24h >= 0;
  // A real launch with nothing indexed behind it (terminalEntryFromLaunch with
  // the switch off), or a live-board row whose holder / risk / dev fields the
  // board API does not measure (riskUnmeasured): those metrics are
  // placeholders, shown as "—" — never a "safe" 0 (founder 2026-11-15).
  const unmeasured = entry.unindexed === true || entry.riskUnmeasured === true;
  // The viewer's demo switch — the follow toggle's local-only mock leg and
  // the creator hover's badges follow it.
  const demo = useDemoMode();
  const hoverBadges = useCreatorBadges(launch.creator);

  // ── Lifecycle-aware trading fee ─────────────────────────────────────
  // The fee a trade pays depends on where the token is in its lifecycle, and
  // switches AUTOMATICALLY as the token graduates / grows (see the master
  // revenue model in src/lib/launchpad/fees.ts):
  // ⚠️ AND ON WHICH CHAIN — THIS BLOCK LISTED ONLY SOLANA'S SCHEDULE.
  // The call two lines below passes `chain: toFeeChain(launch.chain)` and
  // routinely returns the Robinhood tiers, which this enumeration did not
  // mention at all. A reader checking the popover against these numbers would
  // find them disagreeing on every Robinhood row and conclude the UI was wrong.
  // (It also once described a trader-rebate redirect; that kind is gone — the
  // creator leg is DIVIDED by the row's locked split instead, see the FEE
  // SPLIT block in fees.ts. The bullets below state the GROSS creator leg each
  // tier pays; the split divides that leg by ratio.)
  //   • Bonding curve ("new"/"mid"), SOLANA → 1.30%  (0.50 creator ·
  //     0.20 LP · 0.60 house; the 0.10 referral is a SLICE OF the creator's
  //     0.50, so the three legs are what sum to 1.30).
  //   • Bonding curve, ROBINHOOD → 1.30%  (0.70 creator · 0.20 LP ·
  //     0.40 house; no fixed referral slice on EVM — the team share is the
  //     launch's split).
  //   • Graduated, ROBINHOOD → DEX 1.30%  (0.70 creator · 0.20 LP ·
  //     0.40 house; no fixed referral slice on EVM either) — same split as
  //     its curve, no MC tiering.
  //   • Graduated, $69K–$15M MC → DEX 1.30%  (0.50 creator · 0.20 LP ·
  //     0.60 house; the 0.10 referral is a slice of the creator's 0.50).
  //   • Graduated, $15M+ MC → DEX 0.30%  (0.05 creator · 0.05 house ·
  //     0.20 LP; the referral leg is 0 at this tier).
  // Detection keys off the same `bucket` + market cap the board already
  // assigns, so a token flipping to "graduated" (or crossing $15M) re-prices
  // its quick-trade fee with no other change. `hasReferrer: true` shows the
  // canonical split including the referral slice. That slice is CARVED OUT of
  // the CREATOR's leg, never Sigma's and never added on top — this block said
  // "carved out of house" through the migration that inverted it.
  //
  // TWO DIFFERENT MECHANISMS SHARE THE WORD "REFERRAL", and the bullets above
  // mix them. On the BONDING tiers it is the launch referral (§1.6): a partner
  // the creator names ONCE, per market, paid on chain on every curve trade out
  // of the creator's own leg. Name nobody — the common case — and the creator
  // keeps the whole leg; the slice cannot land anywhere else. On the DEX tiers
  // it is still the per-trade referrer (D8) — the creator's team wallet, passed
  // by the client — and it folds back into the CREATOR's leg when the trade
  // carries none, exactly as on the bonding tiers. Two mechanisms, one
  // destination for an unpayable slice. It used to fold to house, which is what
  // made Sigma's realised leg depend on whether a caller typed an address.
  //
  // ⚠️ SIGMA'S LEG IS NOT PART OF EITHER FOLD ON THE CURVE. House is 0.60% on
  // Solana and 0.40% on Robinhood whether or not a launch named a partner, and
  // the trader pays the same 1.30% either way. This block used to say the
  // Solana slice was HELD IN TREASURY until attribution shipped — that was the
  // old four-leg model, where Sigma took 60 under two names. §1.6 retired it:
  // the 10 bps now has a real destination and it comes out of the creator.
  //
  // ⚠️ THESE BULLETS ARE A PARAPHRASE OF fees.ts AND HAVE DRIFTED THREE TIMES
  // — once listing only Solana, once carrying the previous migration's EVM
  // numbers, and once (the two DEX rows above) stating the creator leg NET of
  // the slice with the slice beside it as a fourth addend, while the two
  // bonding rows beside them stated it GROSS. All four tiers carry
  // `referralInsideCreator`, so all four describe ONE model, and the two
  // shapes disagreed about who keeps the 10 bps on the common path. Every row
  // now states the GROSS creator leg with the slice declared inside it.
  //
  // verify-usd-surfaces §8b reads this block RAW and pins it to the tier
  // table, because §7/§7b strip comments and cannot see it. It used to do that
  // with four `rowRaw.includes("<figure>")` presence checks, which had NO
  // TEETH: the figures repeat across bullets, so changing one bullet's
  // "0.40 house" to "0.50 house" left the other bullet's "0.40 house" to
  // satisfy the same `includes` and the gate stayed green. §8b now parses each
  // bullet, binds it to its tier, and rejects ANY fee figure in the block that
  // is not one of that bullet's own tier's legs — so a wrong figure fails even
  // when the right figure survives next door.
  // The row's locked split divides the tier's creator leg (fee-split pivot,
  // 2026-10-11): team / dev / holders by ratio, read off the SAME features the
  // badge resolver reads (`splitFromFeatures`), so the popover's rows and the
  // Split glyph's shares cannot disagree. A legacy row (no split) takes the
  // legacy path — the whole leg to the creator, the fixed slice beside it.
  const tradeFee: TradeFeeBreakdown = getTokenTradeFees(
    { bucket: entry.bucket, marketCapUsd: launch.marketCapUsd, chain: toFeeChain(launch.chain) },
    { hasReferrer: true, split: splitFromFeatures(features) }
  );
  // Mock entries only: true when the row comes from the deterministic dev
  // dataset (mock source mode + present in the generated pool). Live-sourced
  // rows and real DB-backed launches must never read as mock.
  const isMockEntry =
    !isLiveTerminal && getTerminalEntryByMint(launch.mint) !== null;
  // Contract address for the chip, copy action, and hover popover. Real
  // (live / DB-backed) launches surface their REAL mint — the canonical
  // token identifier the Solscan links already use (see terminalLinks in
  // lib/terminal/source.ts). Only mock entries keep the synthetic,
  // hash-derived cosmetic address (their raw mints embed the ticker and
  // look fake when truncated).
  const contractAddr = isMockEntry
    ? contractAddress(launch.mint)
    : launch.mint;
  const [menuOpen, setMenuOpen] = useState(false);
  // The creator card's open state: its Follow reads the viewer's edge only
  // once the card is opened (a board mounts ~30 always-mounted cards).
  const [devCardOpen, setDevCardOpen] = useState(false);
  const router = useRouter();
  // A REAL row came through the live board mapper (riskUnmeasured) or the
  // real-launch entry builder with the switch off (unindexed). Anything else
  // is a fixture — the demo board, or a real launch dressed in the demo
  // switch's seeded metrics — and keeps its fixture behaviour; every real row
  // reads the backend below.
  const fixtureRow = !(entry.riskUnmeasured === true || entry.unindexed === true);

  // ── Liquidity (D10) ────────────────────────────────────────────────
  // The droplet's card used to invent a $250 position on a tap ("Presentational
  // only — simulate opening a position"), on every row, with no demo gate.
  // Now: the position is the viewer's REAL stake in this pool (one shared
  // /api/portfolio/lp read, made the first time any droplet opens), and the
  // button opens the app's real Add Liquidity flow — the same
  // ?liquidityPool=<mint> deep link the DEX screener's teardrop and the token
  // view use, which opens the Liquidity view and its Add modal (useSigmaDex's
  // addLiquidity), or says why it cannot: a coin still on its curve, a
  // Robinhood token (the Sigma DEX is Solana-only).
  const [liquidityOpen, setLiquidityOpen] = useState(false);
  const lp = useViewerLpPosition(fixtureRow ? null : launch.mint, liquidityOpen);
  const liquidityUsd: number | null = fixtureRow
    ? entry.userLiquidityUsd
    : lp.status === "position"
      ? lp.valueUsd
      : 0;
  const hasLiquidity = fixtureRow
    ? entry.userLiquidityUsd > 0
    : lp.status === "position";
  // Real rows only say "you have none" once the read has said so.
  const liquidityKnownNone = fixtureRow
    ? entry.userLiquidityUsd <= 0
    : lp.status === "none";
  const openAddLiquidity = (e: React.MouseEvent) => {
    e.stopPropagation();
    // On /launchpad keep the viewer's tab; anywhere else (a dock row) go to
    // the launchpad, whose ?liquidityPool= effect opens the Add modal.
    const here =
      typeof window !== "undefined" && window.location.pathname === "/launchpad"
        ? new URL(window.location.href)
        : null;
    if (here) {
      here.searchParams.set("liquidityPool", launch.mint);
      router.push(`${here.pathname}${here.search}`, { scroll: false });
    } else {
      router.push(`/launchpad?liquidityPool=${encodeURIComponent(launch.mint)}`);
    }
  };

  // ── Safety pill (D10) ─────────────────────────────────────────────
  // Top-10 concentration is MEASURABLE: /api/terminal/holders reads the
  // chain (largest accounts against supply, the curve vault left out). Read
  // when the popover opens; until it answers, and for every metric nothing
  // measures (snipers, insiders, bundles, pro traders, views, dev timing),
  // the row prints "—".
  const [holdersOpen, setHoldersOpen] = useState(false);
  // Every REAL Solana row — the live board's and the dock's (a real launch
  // built with the switch off) — can be measured; a Robinhood contract is
  // not a Solana mint.
  const measuredHolders = useTopHolders(
    !fixtureRow && toFeeChain(launch.chain) === "solana" ? launch.mint : null,
    holdersOpen
  );
  const top10Pct: number | null = measuredHolders
    ? measuredHolders.top10Pct
    : unmeasured
      ? null
      : entry.top10Pct;
  const topHolders = measuredHolders ? measuredHolders.breakdown : unmeasured ? [] : entry.topHolders;

  // ── Community membership (D10) ────────────────────────────────────
  // "Join Community" used to flip a local boolean to "Joined" under a card
  // that states the token gate. It now posts the real join (the server
  // re-runs the gate against the viewer's wallet), and only the server's
  // answer moves the button; membership is read when the card opens.
  const [communityOpen, setCommunityOpen] = useState(false);
  const membership = useCommunityMembership(
    !fixtureRow && entry.hasCommunity ? launch.mint : null,
    launch.ticker,
    communityOpen
  );

  // ── 3-dot menu backends ──────────────────────────────────────────
  // Watchlist shares the SAME localStorage favorites the DEX star uses;
  // Repost / Quote Post go through the shared token-quote pipeline (real
  // POST /api/posts Q-cards); Message reuses the share-via-DM modal.
  // NOT useLocalFavorites(): that subscribes, so every star anywhere
  // re-rendered all ~29 memoized board rows. This row only WRITES (it
  // doesn't render star state), so it uses the non-subscribing helper.
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { shareViaDM, dmModal } = useShareDM();
  // Pin target (only present inside a pinned area, e.g. the token modal).
  const pinned = usePinnedItems();

  // ── Heart → Diamond reward interaction ──────────────────────────
  // Tapping the heart "likes" the token and instantly earns the user a
  // diamond: the card's own diamond bubble ticks up, a diamond flies from
  // the heart into that bubble AND down to the footer PTS counter (via the
  // shared DiamondRewards bus), and the footer balance pops "+1". Tapping
  // again un-likes (heart count only) without minting another diamond, so
  // the reward can't be farmed by spamming the button.
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(entry.hearts);
  const [diamondCount, setDiamondCount] = useState(entry.diamonds);
  // Bumped on each heart tap to re-trigger the green "+1" pop over the
  // card's diamond chip (keyed remount → replays the sigma-bond-reward fly).
  const [rewardPulse, setRewardPulse] = useState(0);
  // Coin-community "Join" — fixture rows keep a local toggle (the demo
  // board's communities are fixtures); real rows use `membership` above.
  const [demoJoinedCommunity, setDemoJoinedCommunity] = useState(false);
  const joinedCommunity = fixtureRow ? demoJoinedCommunity : membership.joined === true;

  // ── Heart rate limiting ─────────────────────────────────────────────
  // A user may heart a given token at most ONCE PER HOUR. The timestamp of
  // the last heart is persisted per-mint in localStorage so the cooldown
  // survives reloads / navigation. After 1h the heart re-arms and another
  // tap earns another diamond (for both the user AND the creator).
  const HEART_COOLDOWN_MS = 60 * 60 * 1000;
  const heartKey = `sigma:heart:${launch.mint}`;
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Hydrate the persisted last-heart time on mount (and show the heart as
  // already filled if the user hearted this token within the cooldown).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) {
        setLastHeartAt(t);
        if (Date.now() - t < HEART_COOLDOWN_MS) setHearted(true);
      }
    } catch {
      /* localStorage unavailable — fall back to in-memory only */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heartKey]);

  const cooldownLeft = lastHeartAt
    ? Math.max(0, HEART_COOLDOWN_MS - (now - lastHeartAt))
    : 0;
  const onCooldown = cooldownLeft > 0;

  // While a cooldown is active, tick the clock so the countdown label
  // refreshes and the heart re-arms on its own the moment 1h elapses.
  useEffect(() => {
    if (!onCooldown) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [onCooldown]);

  const onHeartTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Rate limited: ignore taps inside the 1-hour window (no diamond farmed).
    if (lastHeartAt && Date.now() - lastHeartAt < HEART_COOLDOWN_MS) return;

    const t = Date.now();
    setLastHeartAt(t);
    setNow(t);
    try {
      window.localStorage.setItem(heartKey, String(t));
    } catch {
      /* ignore persistence failure */
    }

    setHearted(true);
    setHeartCount((c) => c + 1);
    // Both sides earn a diamond on a like:
    //  • the CREATOR / token — its diamond bubble on the card ticks up.
    //  • the USER — the footer PTS counter is credited via the rewards bus.
    setDiamondCount((c) => c + 1);
    setRewardPulse((n) => n + 1);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = creatorRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1 });
  };

  const open = () => onOpen(entry);

  // ── 3-dot menu actions ───────────────────────────────────────────
  // Every action closes the menu first; the work itself is fire-and-
  // forget (failures log only — the menu owns no error UI). Bookmark
  // and Blacklist Creator have no backend yet and keep close-only.
  // (The round-24 standard ⋮ menu intentionally dropped "Call Out"; the
  // orphaned handler that used to live here was deleted — it POSTed
  // /api/callouts directly, bypassing the quote-first call composer, the
  // shared 6h cooldown store and all user-facing feedback. The Call action
  // lives on the engagement strip. Whether board rows should ALSO offer
  // Call is a product call — flagged, not invented.)
  const onRepost = () => {
    setMenuOpen(false);
    void repost(launch);
  };
  const onQuotePost = () => {
    setMenuOpen(false);
    openQuote(launch);
  };
  const onReact = () => {
    setMenuOpen(false);
    openReact(launch);
  };
  const onMessage = () => {
    setMenuOpen(false);
    shareViaDM({
      title: `$${launch.ticker}`,
      subtitle: `${launch.name} · MC ${fmtUsd(launch.marketCapUsd)}`,
      avatarUrl: launch.imageUrl ?? undefined,
      emoji: launch.emoji,
      message: `Check out $${launch.ticker} on Sigma Terminal`,
    });
  };
  const onWatchlist = () => {
    setMenuOpen(false);
    toggleFavoriteMint(launch.mint);
  };

  // ── Creator Follow (D10) ─────────────────────────────────────────
  // The real follow API through useHostFollow — the hook the room's Host
  // Info and every profile card now share. It used to be an optimistic flip:
  // the card always opened at "Follow" (even over an existing follow), and a
  // refused write reverted with no word (launchpad-board-14). Now the edge is
  // read when the card opens, a tap moves the button only on the server's
  // answer, and a refusal is said in a toast.
  // Followable = a real username: the board sends the creator's username,
  // else their wallet (devWalletAddress), else "unknown" — neither fallback
  // is an account, and a user who happens to be NAMED "unknown" is a
  // stranger. Fixture rows (the mock source, served only to a switch-on
  // viewer) keep the hook's local flip and never reach the network.
  const followFixture = (!isLiveTerminal && demo) || isMockEntry;
  const followHandle =
    launch.creator &&
    launch.creator !== "unknown" &&
    launch.creator !== entry.devWalletAddress
      ? launch.creator
      : null;
  const creatorFollow = useHostFollow({
    handle: followHandle,
    active: devCardOpen,
    demo: followFixture,
  });
  useEffect(() => {
    if (creatorFollow.error) flashItemToast(creatorFollow.error);
  }, [creatorFollow.error]);
  const creatorFollowControl: Tv2FollowControl | null = creatorFollow.toggle
    ? {
        following: creatorFollow.following,
        busy: creatorFollow.busy,
        onToggle: (e) => {
          e.stopPropagation();
          creatorFollow.toggle?.();
        },
      }
    : null;

  // Round 16 (user): the corner shows ONE launch-contract icon — which
  // smart contract the token launched on — instead of the old every-flag
  // row. The ONE is now the resolver's `contract` (docs/TOKEN_CONTRACTS_SPEC.md
  // §6.1, T4): Big Red when armed, else the Split glyph when the row carries
  // its locked split (a legacy Gold row reads as the whole leg to holders),
  // else none — a legacy plain launch wears NO contract glyph, because its
  // creator keeps the leg and a glyph would promise a division the chain never
  // pays. So a row wears at most one contract glyph; nothing is derived from a
  // precedence ladder here. The Marketing megaphone and the Agent bot are
  // ORTHOGONAL to the contract (a Marketing allocation rides the same composite
  // hook as the split's holders share; Robinhood has no Marketing, §1.4), so
  // they render beside it rather than hiding behind it as the old ladder made
  // the agent do. The pair
  // marker (STOCK chip for an equity quote, USDC for a stable) stays a PAIR
  // marker, not a launch type.
  const badges = resolveTokenBadges({
    ...features,
    chain: badgeChainFrom(launch.chain),
  });
  const contractGlyph: BadgeGlyph | null = badges.contract
    ? CONTRACT_GLYPHS[badges.contract]
    : null;
  const sideGlyphs: BadgeGlyph[] = [
    ...(badges.marketing ? [MARKETING_GLYPH] : []),
    ...(badges.agent ? [AGENT_GLYPH] : []),
  ];

  // Round 37 (item 2) / round 38 (item 3, amended): the badges render in
  // DIFFERENT spots per density — board: teardrop+communities in the
  // tier-1 cluster; dock (dense): the tier-2 right slot under the ⋮. The
  // contract chip sits under the art in BOTH densities (the r38
  // amendment reverted r37's dense re-seat), and dense tier-3's right
  // edge hosts the launch-contract icon instead. Extracted once so both
  // placements share the exact same markup + popovers.
  const contractChip = (
    <>
          {/* truncated contract — Pump.fun style: legible mono + copy icon,
              click to copy, hover reveals the full address. */}
          <span className="group/mint relative">
            <button
              type="button"
              title={`Copy ${contractAddr}`}
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard?.writeText(contractAddr);
              }}
              className="inline-flex max-w-[90px] items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-mono font-extrabold tracking-tight text-ink-200 hover:text-white hover:bg-white/[0.08] transition"
            >
              <span className="truncate">{truncMint(contractAddr)}</span>
              <Copy size={10} className="shrink-0 text-ink-400" />
            </button>
            <Popover className="left-0 top-[calc(100%+6px)] w-max max-w-[220px] p-2">
              <div className="mb-1 text-[8px] font-bold uppercase tracking-wide text-ink-500">Contract address · click to copy</div>
              <div className="break-all font-mono text-[10px] font-semibold text-white">{contractAddr}</div>
            </Popover>
          </span>
    </>
  );
  const liquidityBadge = (
    <>
              {/* Liquidity — a water-droplet badge styled like the Community
                  badge (green rounded square, blue border). Hovering reveals
                  the viewer's REAL LP position (read on first open), and the
                  CTA opens the app's real Add Liquidity flow. */}
              <span
                className="group/liquidity relative"
                onMouseEnter={() => setLiquidityOpen(true)}
                onFocus={() => setLiquidityOpen(true)}
              >
                <span
                  aria-label={`${launch.ticker} liquidity`}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex cursor-default items-center justify-center rounded-md bg-green-500/15 px-1.5 py-1 text-sky-300 ring-1 ring-inset ring-sky-400/40 transition hover:bg-green-500/25 hover:text-sky-200"
                >
                  <Droplet size={13} fill="currentColor" strokeWidth={1.5} />
                </span>
                {/* hover bridge so the cursor can reach the card */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute right-0 top-full z-40 h-3 w-60 group-hover/liquidity:pointer-events-auto"
                />
                <Popover className="right-0 top-[calc(100%+8px)] w-60 p-4">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/30">
                      <Droplet size={15} fill="currentColor" strokeWidth={1.5} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] font-extrabold text-white leading-none">
                        Your liquidity
                      </div>
                      <div className="mt-0.5 text-[10px] text-ink-400 leading-none">
                        ${launch.ticker} pool
                      </div>
                    </div>
                  </div>

                  {hasLiquidity ? (
                    <>
                      {/* Existing LP position */}
                      <div className="mt-3 rounded-lg border border-ink-800 bg-white/[0.03] px-3 py-2.5">
                        <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
                          Position
                        </div>
                        <div className="mt-0.5 text-[18px] font-extrabold tabular-nums text-sky-300 leading-none">
                          {liquidityUsd == null ? "—" : fmtUsd(liquidityUsd)}
                        </div>
                        <div className="mt-1 text-[10px] text-ink-400">
                          Providing liquidity to the ${launch.ticker} pool.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={openAddLiquidity}
                        className="relative z-10 mt-3 w-full rounded-lg bg-sky-500 px-3.5 py-1.5 text-[11px] font-bold text-black transition-all duration-150 hover:bg-sky-400 active:scale-[0.98] shadow-[0_4px_14px_-4px_rgba(56,189,248,0.7)]"
                      >
                        Add More Liquidity
                      </button>
                    </>
                  ) : (
                    <>
                      {/* No position — said only once the read has said so;
                          while it is unknown the card offers the button alone. */}
                      {liquidityKnownNone && (
                        <div className="mt-3 text-[10.5px] leading-snug text-ink-300">
                          You haven’t added any liquidity to ${launch.ticker} yet.
                          Provide liquidity to earn a share of trading fees.
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={openAddLiquidity}
                        className="relative z-10 mt-3 w-full rounded-lg bg-sky-500 px-3.5 py-2 text-[12px] font-extrabold text-black transition-all duration-150 hover:bg-sky-400 active:scale-[0.98] shadow-[0_4px_14px_-4px_rgba(56,189,248,0.7)]"
                      >
                        Add Liquidity
                      </button>
                    </>
                  )}
                </Popover>
              </span>
    </>
  );
  // CHAT OFF → THE COMMUNITY PAGE, NOT A JOIN (founder 2026-10-17: "The
  // backend chat is a separate toggle, default on, with opt-out"; review fix
  // the same day). The token still has its communities entry — /c/[mint] is
  // public whatever the chat (§3.10 #19) — so the chip stays and links there,
  // but its card offers what TradeViewV2's community bubble offers for the
  // same token: "Community page" and one line saying the creator launched
  // without a chat. No gate box (the gate guards a chat there is none of) and
  // no Join toggle into a room the rooms API refuses (409 CHAT_DISABLED).
  // `=== false`: only the explicit opt-out; sample rows and older payloads
  // read as on — the column's own default.
  const chatOff = entry.communityChatEnabled === false;
  const communitiesBadge = (
    <>
              {/* Communities — links to THIS token's community page, keyed
                  by mint so it always resolves to the right token. Styled to
                  match the diamond bubble (green rounded square). Hovering
                  reveals a coin-community card (members + token gating). */}
              <span
                className="group/community relative"
                onMouseEnter={() => setCommunityOpen(true)}
                onFocus={() => setCommunityOpen(true)}
              >
                {entry.hasCommunity ? (
                  <Link
                    href={terminalLinks.community(launch.mint)}
                    aria-label={`${launch.name} community`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center justify-center rounded-md bg-green-500/15 px-1.5 py-1 text-green-300 ring-1 ring-inset ring-green-400/20 transition hover:bg-green-500/25 hover:text-green-200"
                  >
                    <Users size={13} />
                  </Link>
                ) : (
                  // No community yet — still show the icon (muted), and the
                  // hover card explains it. Not a link: nothing to open.
                  <span
                    aria-label={`${launch.name} — no community yet`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center justify-center rounded-md bg-white/[0.04] px-1.5 py-1 text-ink-400 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.08] hover:text-ink-300"
                  >
                    <Users size={13} />
                  </span>
                )}
                {/* Invisible hover bridge spanning the gap between the icon
                    and the popover, so moving the cursor onto the card
                    doesn't drop :hover and close it mid-reach. */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute right-0 top-full z-40 h-3 w-64 group-hover/community:pointer-events-auto"
                />
                <Popover className="right-0 top-[calc(100%+8px)] w-64 p-4">
                 {entry.hasCommunity ? (
                  <>
                  {/* X-style banner — the token graphic blurred behind the
                      community identity, with a gradient fallback. Links to
                      the token's community page. */}
                  <Link
                    href={terminalLinks.community(launch.mint)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`${launch.name} community`}
                    className="relative z-0 block -mx-4 -mt-4 h-16 overflow-hidden"
                  >
                    {launch.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={launch.imageUrl}
                        alt=""
                        aria-hidden
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full scale-125 object-cover blur-md"
                      />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-green-500/40 via-emerald-600/25 to-emerald-800/20" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-ink-950/20 to-transparent" />
                  </Link>
                  <div className="relative z-10 -mt-7 flex items-end gap-3">
                    <Link
                      href={terminalLinks.community(launch.mint)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`${launch.name} community`}
                      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ink-900 text-[24px] ring-2 ring-ink-950 transition hover:opacity-90"
                    >
                      {launch.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={launch.imageUrl} alt="" aria-hidden loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      ) : (
                        <span aria-hidden>{launch.emoji}</span>
                      )}
                    </Link>
                    <div className="min-w-0 flex-1 pb-0.5">
                      <div className="truncate text-[13px] font-extrabold text-white">${launch.ticker} Community</div>
                      <div className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-400">
                        <Users size={11} className="text-green-300" />
                        <span className="font-extrabold text-green-300">{fmtCompact(entry.communityMembers)}</span>
                        members
                      </div>
                    </div>
                  </div>
                  {chatOff ? (
                  <>
                  <Link
                    href={terminalLinks.community(launch.mint)}
                    onClick={(e) => e.stopPropagation()}
                    className="relative z-10 mt-3 flex w-full items-center justify-center rounded-lg bg-green-500 px-3.5 py-1.5 text-[11px] font-bold text-black shadow-[0_4px_14px_-4px_rgba(74,222,128,0.7)] transition-all duration-150 hover:bg-green-400 active:scale-[0.98]"
                  >
                    Community page
                  </Link>
                  <p className="relative z-10 mt-2 text-[10px] leading-snug text-ink-400">
                    The creator launched ${launch.ticker} without a community chat.
                  </p>
                  </>
                  ) : (
                  <>
                  {/* Token-gating — Pump.fun "Coin Communities" style */}
                  <div className="relative z-10 mt-3 rounded-lg border border-ink-800 bg-white/[0.03] px-2.5 py-2">
                    {/* Three states, matching the creator's three gate
                        choices. "Open" (and the open padlock) belongs to the
                        explicit "No gate" (Community.gated = false) alone —
                        an any-holder community still requires a holding, so
                        it wears a lock and says "Holders only" (it read
                        "Open to holders" under an open padlock). */}
                    <div className="flex items-center gap-1.5 text-[10px] font-bold">
                      {entry.communityGated === false ? (
                        <>
                          <Unlock size={11} className="text-green-300" />
                          <span className="text-green-300">Open</span>
                        </>
                      ) : entry.communityMinHold > 0 ? (
                        <>
                          <Lock size={11} className="text-yellow-300" />
                          <span className="text-yellow-300">Token-gated</span>
                        </>
                      ) : (
                        <>
                          <Lock size={11} className="text-green-300" />
                          <span className="text-green-300">Holders only</span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] leading-snug text-ink-300">
                      {entry.communityGated === false
                        ? `No token gate — anyone signed in can join the chat.`
                        : entry.communityMinHold > 0
                          ? `Hold ≥ ${fmtCompact(entry.communityMinHold)} $${launch.ticker} to join the chat.`
                          : `Hold any amount of $${launch.ticker} to join the chat.`}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-pressed={joinedCommunity}
                    aria-busy={membership.busy || undefined}
                    // Unknown membership (still reading, or the read failed)
                    // still offers Join: the POST is idempotent and its
                    // answer, not a guess, says whether the viewer is in.
                    disabled={!fixtureRow && membership.busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (fixtureRow) {
                        setDemoJoinedCommunity((v) => !v);
                        return;
                      }
                      void membership.toggle().then((r) => {
                        if (!r.ok) flashItemToast(r.message);
                      });
                    }}
                    className={cn(
                      "relative z-10 mt-3 w-full rounded-lg px-3.5 py-1.5 text-[11px] font-bold transition-all duration-150 active:scale-[0.98]",
                      joinedCommunity
                        ? "bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/[0.16]"
                        : "bg-green-500 text-black hover:bg-green-400 shadow-[0_4px_14px_-4px_rgba(74,222,128,0.7)]"
                    )}
                  >
                    {joinedCommunity ? "Joined" : "Join Community"}
                  </button>
                  </>
                  )}
                  </>
                 ) : (
                  <>
                  {/* Empty state — blank banner + blank avatar area, with a
                      clear "no community yet" message. */}
                  <div className="relative z-0 -mx-4 -mt-4 h-16 overflow-hidden bg-ink-900">
                    <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-ink-950/20 to-transparent" />
                  </div>
                  <div className="relative z-10 -mt-7 flex items-end gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-ink-900 text-ink-600 ring-2 ring-ink-950">
                      <Users size={20} />
                    </div>
                    <div className="min-w-0 flex-1 pb-0.5">
                      <div className="truncate text-[13px] font-extrabold text-ink-300">${launch.ticker}</div>
                      <div className="mt-0.5 text-[10px] text-ink-500">Community</div>
                    </div>
                  </div>
                  <div className="relative z-10 mt-3 rounded-lg border border-ink-800 bg-white/[0.03] px-2.5 py-3 text-center">
                    <div className="text-[11px] font-bold text-ink-300">
                      No community page created yet
                    </div>
                    <div className="mt-0.5 text-[10px] leading-snug text-ink-500">
                      This token’s creator hasn’t set up a community.
                    </div>
                  </div>
                  </>
                 )}
                </Popover>
              </span>
    </>
  );

  return (
    <>
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      className="group/card relative w-full text-left rounded-2xl border border-white/[0.07] bg-ink-800 p-2 cursor-pointer transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-white/15 hover:bg-ink-700/70 hover:shadow-[0_16px_36px_-16px_rgba(0,0,0,0.78),0_0_0_1px_rgba(74,222,128,0.10)] hover:z-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60"
    >
      {/* ── Body: square graphic + contract on the LEFT, a clean breathing
          stack on the RIGHT. The card keeps its short-and-wide footprint;
          a tidy gap + p-2.5 give every element room. ── */}
      <div className="flex items-stretch gap-3">
        {/* Left: prominent square graphic with the bonding ring, and the
            truncated contract sitting BELOW it (hover reveals the full
            address). Explicit h/w so the graphic box can never collapse. */}
        <div className="shrink-0 self-start flex w-[90px] flex-col items-center gap-1">
          <div className="group/img relative h-[90px] w-[90px]">
            <div className="relative h-full w-full overflow-hidden rounded-xl bg-ink-900 ring-1 ring-inset ring-white/10">
              {launch.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={launch.imageUrl}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <span
                  className="absolute inset-0 flex items-center justify-center text-[50px] leading-none"
                  aria-hidden
                >
                  {launch.emoji}
                </span>
              )}
            </div>

            {/* Bonding-curve progress — a green line tracing the graphic's
                perimeter with a Sigma mark pinned to the bottom-LEFT.
                GRADUATED cards have no curve, so they skip it. */}
            {entry.bucket !== "graduated" && (
              <BondingCurveFrame pct={entry.bondingPct ?? 0} />
            )}
            {/* Chain pill — bottom-right of the token graphic on EVERY
                surface (spec §6.1), the same spot PumpFun uses. */}
            <ChainPill chain={chainPillFor(launch.chain)} />

            {/* full-art popover */}
            <Popover className="left-0 top-[calc(100%+6px)] w-44">
              <div className="h-44 w-full overflow-hidden rounded-lg bg-ink-900 ring-1 ring-inset ring-white/10 relative">
                {launch.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={launch.imageUrl} alt="" aria-hidden loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-[80px]" aria-hidden>
                    {launch.emoji}
                  </span>
                )}
              </div>
              <div className="mt-2 text-[11px] font-extrabold text-white">{launch.name}</div>
              <div className="text-[10px] text-ink-400">${launch.ticker}</div>
            </Popover>
          </div>

          {/* Round 38 (item 3, amended): the contract chip lives HERE —
              under the art — in BOTH densities. r37 had re-seated it to
              the dense right-edge cluster; the amendment restores the
              board placement so dock rows match the board exactly. */}
          {contractChip}
        </div>

        {/* Right: a clean four-tier stack — identity, creator, headline
            stats, and an action footer. */}
        <div className="min-w-0 flex-1 flex flex-col justify-between gap-1 py-0.5">
          {/* Tier 1 — big bold name + ticker on the LEFT; a tight cluster
              on the RIGHT holding the engagement stats (Diamonds then
              Hearts) immediately followed by the vertical ⋮ menu. */}
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="min-w-0 truncate text-[16px] font-black tracking-tight leading-tight text-white">
              {launch.name}
            </h3>
            <span className="shrink-0 rounded-md bg-white/[0.06] px-1.5 py-[3px] text-[10px] font-bold tracking-wide text-ink-300 ring-1 ring-inset ring-white/10">
              ${launch.ticker}
            </span>

            {/* right cluster — Liquidity, Communities, Diamonds, Hearts, menu */}
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {/* Round 37 (item 2): the teardrop + communities badges
                  move to tier 2's right edge in dock density (directly
                  under this tier's ⋮) — see liquidityBadge /
                  communitiesBadge above. Board keeps them here. */}
              {!dense && liquidityBadge}
              {!dense && communitiesBadge}
              <span
                ref={diamondChipRef}
                // Round 16 (user): borderless — the old bg + ring chip plate
                // is gone; just the glowing ◆ + count.
                className="relative inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-extrabold tabular-nums text-green-300"
                title={`${diamondCount.toLocaleString()} diamond reward points`}
              >
                <DiamondGlyph size={11} glow />
                {/* Re-key on change so the value pops each time a diamond
                    lands in the bubble (shared sigma-count-pop keyframe). */}
                <span key={diamondCount} className="sigma-count-pop">
                  {fmtCompact(diamondCount)}
                </span>
                {/* Green "+1" that floats up off the chip on each like —
                    keyed on rewardPulse so it replays every tap. */}
                {rewardPulse > 0 && (
                  <span
                    key={`pulse-${rewardPulse}`}
                    aria-hidden
                    className="sigma-bond-reward pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 text-[11px] font-extrabold text-green-300"
                    style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
                  >
                    +1
                  </span>
                )}
              </span>
              {/* Heart — interactive. Tap to like + earn a diamond (see
                  onHeartTap). Filled/glowing once liked; springs on press. */}
              <button
                type="button"
                ref={heartBtnRef}
                onClick={onHeartTap}
                aria-pressed={hearted}
                aria-label={
                  onCooldown
                    ? `Heart cooling down — earn another diamond in ${fmtCooldown(cooldownLeft)}`
                    : "Heart this token to earn a diamond"
                }
                title={
                  onCooldown
                    ? `Hearted · come back in ${fmtCooldown(cooldownLeft)} to earn another diamond`
                    : `${heartCount.toLocaleString()} hearts · tap to earn ${hearted ? "another " : "a "}diamond`
                }
                // The heart ALWAYS stays red — it never grays out or reads as
                // disabled, even while the 1-hour cooldown is active. The
                // rate-limit still applies (onHeartTap no-ops inside the
                // window so a diamond can't be farmed), but visually the
                // button keeps its red fill + press feedback (active:scale-90)
                // at all times. Once tapped it shows the brighter "liked"
                // red; before that it's the resting red.
                // Round 16 (user): borderless — bg/ring/shadow plate gone;
                // the red heart + count keep their liked/hover color states
                // and the press spring.
                className={cn(
                  "inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
                  hearted
                    ? "text-rose-200"
                    : "text-rose-300 hover:text-rose-200"
                )}
              >
                <Heart
                  size={11}
                  fill="currentColor"
                  strokeWidth={0}
                  className={cn(
                    "transition-transform duration-150",
                    hearted && "scale-110"
                  )}
                />
                <span key={heartCount} className="sigma-count-pop">
                  {fmtCompact(heartCount)}
                </span>
              </button>

              {/* Round 24 — THE standard ⋮ (exact six, exact order) on the
                  shared portal menu (viewport clamp/flip). Superseded
                  per-surface options — Call Out, Bookmark, Message
                  (≡ Send via DM), Add to Watchlist (the ★ surfaces own
                  it since r19), Blacklist Creator — are DROPPED (flagged
                  in the rollout report for selective restore). */}
              <ItemActionsMenu
                label={`$${launch.ticker}`}
                triggerClassName="h-6 w-6 inline-flex items-center justify-center text-green-400 transition hover:text-green-300"
                triggerIconSize={16}
                actions={standardItemActions({
                  onPost: onRepost,
                  onQuotePost: onQuotePost,
                  onSendDM: onMessage,
                  // Same behavior as the DEX screener rows' identical menu
                  // item (the round-24 contract): the REAL pin flow where a
                  // pinned area exists, the honest message where it doesn't
                  // — never a silent no-op.
                  onPinLiveRoom: () =>
                    pinned.available
                      ? pinned.pin({
                          id: `token:${launch.mint}`,
                          kind: "token",
                          label: `$${launch.ticker}`,
                          sublabel: launch.name,
                          data: launch,
                        })
                      : flashItemToast(
                          `Pin to Live Room — coming soon for $${launch.ticker}`
                        ),
                  onVideoOverlay: () =>
                    flashItemToast("Video Overlay — coming to Live Rooms"),
                  onReactVideo: onReact,
                })}
              />
            </div>
          </div>

          {/* Tier 2 — creator + age + 24h move + feature glyphs */}
          <div className="flex items-center gap-1.5 text-[11px] leading-none">
            <span
              className="group/dev relative shrink-0 inline-flex items-center gap-1.5"
              onMouseEnter={() => setDevCardOpen(true)}
              onFocus={() => setDevCardOpen(true)}
            >
              <span ref={creatorRef} className="inline-flex">
                <CreatorPfp handle={launch.creator} size={16} />
              </span>
              {/* Click navigates to the creator's Sigma profile — the same
                  destination the profile hover card's @handle and the
                  CalloutPopover use app-wide (this used to be a
                  stopPropagation-only dead end). Link-in-card grammar
                  matches the community badge below. */}
              <Link
                href={terminalLinks.profile(launch.creator)}
                onClick={(e) => e.stopPropagation()}
                className="truncate text-[12px] font-bold tracking-tight text-sky-400 hover:text-sky-300 transition"
              >
                @{launch.creator}
              </Link>
              {/* Creator badges — gold founder check / Delta org tile,
                  balanced as a matched pair (see CreatorBadges). */}
              <CreatorBadges handle={launch.creator} size={13} />
              {/* Invisible hover bridge spanning the gap between the trigger
                  and the popover, so moving the cursor onto the card doesn't
                  drop :hover and close it mid-reach. */}
              <span
                aria-hidden
                className="pointer-events-none absolute left-0 top-full z-40 h-3 w-[300px] group-hover/dev:pointer-events-auto"
              />
              {/* Round 26 (user-authorized hover swap): the popover CONTENT
                  is now the TradeView V2 profile card — the EXACT
                  Tv2ProfileHoverCard the V2 header's creator hover renders
                  (X-style banner header, framed avatar, blue @handle +
                  badges, Following/Followers, wallet chip, Follow). The
                  row KEEPS its own trigger/timing/anchoring: group/dev
                  hover reveal + this Popover shell's viewport-safe
                  vertical flip. Shell skin stripped (p-0/border-0/
                  bg-transparent/shadow-none) — the V2 card carries its
                  own. Data comes from the row: useCreatorBadges (the
                  same set beside the @handle — seeded only in demo, the
                  creator's real badges otherwise), real entry follower
                  counts, the truncated dev wallet; no display name or
                  avatar/banner exists in the row's data, so the handle
                  doubles as the name and the V2 card's own seeded
                  Tv2Img fallbacks paint the avatar + banner. The old
                  card's Dev status/position diagnostic rows retire with
                  it (they live on in the T10 safety popover's KV grid). */}
              <Popover className="left-0 top-[calc(100%+8px)] w-[300px] rounded-2xl border-0 bg-transparent p-0 shadow-none backdrop-blur-none">
                <Tv2ProfileHoverCard
                  p={{
                    name: launch.creator,
                    handle: launch.creator,
                    avatarUrl: null,
                    bannerUrl: null,
                    // An unindexed entry has no follower counts → "—".
                    followers: entry.unindexed ? null : entry.creatorFollowers,
                    following: entry.unindexed ? null : entry.creatorFollowing,
                    wallet: entry.devWallet,
                    badges: hoverBadges,
                  }}
                  follow={creatorFollowControl}
                  // A fixture row's persona is not an account: no referral
                  // address is read for it.
                  followFixture={followFixture}
                  // This popover is always mounted: read the referral
                  // address only once the card is opened.
                  referralActive={devCardOpen}
                />
              </Popover>
            </span>
            <span className="text-ink-700">·</span>
            <span
              title={fmtAgeLong(launch.launchedAt)}
              className="shrink-0 tabular-nums font-bold text-green-400"
              style={{ textShadow: "0 0 8px rgba(74,222,128,0.55)" }}
            >
              {fmtAge(launch.launchedAt)}
            </span>
            <span className="text-ink-700">·</span>
            <span
              className={cn(
                "shrink-0 tabular-nums font-bold",
                up ? "text-green-400" : "text-rose-400"
              )}
            >
              {up ? "+" : ""}
              {launch.change24h.toFixed(0)}%
            </span>
            {/* Round 26 (user-authorized): the cue cards' standard creation
                age stamp rides the RIGHT edge of this line — the bottom-
                right corner column, directly ABOVE the tier-3 launch-
                contract icons (which sit above the Fast Buy pill). Green
                <1h / gray after, same component + data (launchedAt) as the
                cue-card grids. The r16 icon stack + Fast Buy untouched.
                Round 35 (item 2): SKIPPED in dock density — the creator
                line's green age two spans left already says it, so the
                dock rows showed the age twice.
                Round 37 (item 2): in dock density this right slot hosts
                the teardrop + communities badges instead — the middle of
                the right-edge vertical cluster (⋮ above in tier 1, the
                contract below in tier 3). */}
            {dense ? (
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {liquidityBadge}
                {communitiesBadge}
              </span>
            ) : (
              <span className="ml-auto shrink-0">
                <CueAgeStamp createdAt={launch.launchedAt} />
              </span>
            )}
          </div>

          {/* Tier 3 — headline market stats; feature glyphs ride the right
              edge so opted-in perks read at a glance without clutter. */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-4 min-w-0">
              <Stat label="MC" value={fmtUsd(launch.marketCapUsd)} glow />
              <Stat label="Vol" value={fmtUsd(launch.volumeUsd24h)} />
              <Stat
                label="Holders"
                // A count nothing measures (a Robinhood row: no holder
                // indexer yet) prints "—", not the column's default 0.
                value={entry.holdersUnmeasured ? "—" : fmtCompact(launch.holders)}
                title={
                  entry.holdersUnmeasured
                    ? undefined
                    : `${launch.holders.toLocaleString()} holders`
                }
              />
            </div>
            {/* Round 38 (item 3b): in dock density this is the launch-
                contract icon's slot in the right-edge vertical stack —
                ⋮ (tier 1) → teardrop → communities (tier 2) → THIS icon
                (tier 3) → Fast Buy (tier 4). flex-row-reverse pins the
                launch icon to the right EDGE in dense (the pair marker
                rides inboard of it); the board's order + markup are
                untouched. The contract icon renders only when the row
                names a kind — a plain launch (all-false → plain) has
                none, and the side glyphs / pair marker take the slot. */}
            <span
              className={cn(
                "flex shrink-0 items-center gap-1",
                dense && "flex-row-reverse"
              )}
            >
              {contractGlyph && badges.contract ? (
                <FeatureIcon
                  tone={contractGlyph.tone}
                  label={contractGlyph.label}
                  icon={<contractGlyph.icon size={18} />}
                  // Row-aware: the Split popover prints THIS row's three
                  // shares (badgeInfoFor), never the generic sentence —
                  // priced at the row's own tier (the one its Fast Buy
                  // quotes), not the bonding stage.
                  desc={badgeInfoFor(badges.contract, badges.chain, badges.split, tradeFee.tier)}
                  // A handed-over coin's split no longer pays. The board asks
                  // for every row's flag in one batched read on mount (or
                  // takes it off the row, when the feed carried it), the
                  // hover re-asks the chain, and until either answers the
                  // popover says neither story (handoverUnknownBadgeInfo).
                  // No tier is passed: the row's tier is an estimate from
                  // market cap, so the handed-over sentence prints no total.
                  // Solana only — a Robinhood row has no handover.
                  handedOver={
                    badges.chain === "solana"
                      ? {
                          mint: launch.mint,
                          initial: handedOverOfFeatures(features),
                          desc: handedOverBadgeInfo(badges.contract),
                          unknownDesc: handoverUnknownBadgeInfo(badges.contract),
                        }
                      : undefined
                  }
                />
              ) : null}
              {sideGlyphs.map((g) => (
                <FeatureIcon
                  key={g.label}
                  tone={g.tone}
                  label={g.label}
                  icon={<g.icon size={18} />}
                />
              ))}
              {badges.stockPair ? (
                <FeatureIcon
                  tone="neutral"
                  label="Stock pair"
                  icon={<StockPairChip variant="glyph" size={18} />}
                />
              ) : features.pairUsdc ? (
                <FeatureIcon
                  tone="blue"
                  label="USDC pair"
                  icon={<CircleDollarSign size={18} />}
                />
              ) : null}
            </span>
          </div>

          {/* Tier 4 — action footer: a slim safety cluster + clean social
              icon row on the left, the prominent Buy button on the right.
              The safety pill consolidates the old crowd of circular stats
              (snipers, insider, bundle, dev-hold, pro traders, views) into
              ONE hover popover so the surface stays light. */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className="group/holders relative"
                onMouseEnter={() => setHoldersOpen(true)}
                onFocus={() => setHoldersOpen(true)}
              >
                {/* Unmeasured holder / risk metrics → "—" in a neutral tone,
                    never a "safe" 0. Top-10 is the one the chain can answer:
                    it is read when this popover first opens. */}
                <Pill
                  icon={<Shield size={11} />}
                  value={top10Pct == null ? "—" : `${top10Pct}%`}
                  tone={top10Pct == null ? "neutral" : top10Pct > 55 ? "amber" : top10Pct < 35 ? "green" : "blue"}
                  title={
                    top10Pct == null
                      ? "Top 10 holders: not indexed yet"
                      : `Top 10 holders: ${top10Pct}% — hover for the full breakdown`
                  }
                />
                <Popover className="left-0 top-[calc(100%+6px)] w-60">
                  <div className="mb-1.5 text-[9px] font-bold uppercase tracking-wide text-ink-500">
                    Top 10 holders · {top10Pct == null ? "—" : `${top10Pct}%`}
                  </div>
                  <div className="space-y-1">
                    {top10Pct == null && (
                      <div className="text-[10px] text-ink-500">Holder data not indexed yet</div>
                    )}
                    {top10Pct != null && topHolders.map((h) => (
                      <div key={h.label} className="flex items-center gap-2">
                        <span className="w-9 shrink-0 text-[10px] text-ink-400">{h.label}</span>
                        <div className="h-1 flex-1 rounded-full bg-ink-800 overflow-hidden">
                          <div
                            className={cn("h-full rounded-full", h.label === "Dev" ? "bg-rose-400/80" : "bg-sky-400/80")}
                            style={{ width: `${Math.min(100, (h.pct / Math.max(0.001, topHolders[0]?.pct ?? 0)) * 100)}%` }}
                          />
                        </div>
                        <span className="w-9 shrink-0 text-right text-[10px] tabular-nums text-ink-300">{h.pct}%</span>
                      </div>
                    ))}
                  </div>
                  {/* Consolidated risk + liveness metrics — the small stats
                      that used to crowd the card's bottom row now live here. */}
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-ink-800 pt-2 text-[10.5px]">
                    <KV k="Dev" v={entry.devMigrated ? "Migrated" : unmeasured ? "—" : entry.devSoldAgoMin != null ? `Sold ${fmtAgoMin(entry.devSoldAgoMin)} ago` : `Holding ${fmtHeldFor(launch.launchedAt)}`} warn={!unmeasured && entry.devSoldAgoMin != null} />
                    <KV k="Snipers" v={unmeasured ? "—" : `${entry.snipers}`} warn={!unmeasured && entry.snipers > 12} />
                    <KV k="Insiders" v={unmeasured ? "—" : `${entry.insiderPct}%`} warn={!unmeasured && entry.insiderPct > 10} />
                    <KV k="Bundled" v={unmeasured ? "—" : `${entry.bundlePct}%`} warn={!unmeasured && entry.bundlePct > 12} />
                    <KV k="Pro traders" v={unmeasured ? "—" : fmtCompact(entry.proHolders)} />
                    <KV k="Views" v={unmeasured ? "—" : fmtCompact(entry.views)} />
                  </div>
                </Popover>
              </span>
              {entry.bucket !== "graduated" && (
                <span className="group/curve relative">
                  <Pill
                    icon={<Gauge size={11} />}
                    value={entry.bondingPct === null ? "—" : `${Math.round(entry.bondingPct)}%`}
                    tone="green"
                    title={
                      entry.bondingPct === null
                        ? "Bonding curve: not indexed yet"
                        : `Bonding curve: ${Math.round(entry.bondingPct)}%`
                    }
                  />
                  <Popover className="left-0 top-[calc(100%+8px)] w-56 p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
                        Price · 24h
                      </span>
                      <span
                        className={cn(
                          "text-[10px] font-extrabold tabular-nums",
                          launch.change24h >= 0 ? "text-green-400" : "text-rose-400"
                        )}
                      >
                        {launch.change24h >= 0 ? "+" : ""}
                        {launch.change24h.toFixed(1)}%
                      </span>
                    </div>
                    <Sparkline points={entry.priceSeries} up={launch.change24h >= 0} />
                    <div className="mt-2 flex items-center justify-between border-t border-ink-800 pt-1.5 text-[9.5px] tabular-nums text-ink-400">
                      <span>
                        MC <span className="font-bold text-ink-200">${fmtCompact(launch.marketCapUsd)}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Gauge size={10} className="text-green-300" />
                        <span className="font-bold text-green-300">
                          {entry.bondingPct === null ? "—" : `${Math.round(entry.bondingPct)}%`}
                        </span>{" "}
                        to grad
                      </span>
                    </div>
                  </Popover>
                </span>
              )}

              {/* divider */}
              <span className="mx-0.5 h-4 w-px shrink-0 bg-white/10" />

              {/* Social icons — clean, Pump.fun-style row. STORED links
                  only (launchpad-board-13): X and Telegram used to be built
                  from the creator's handle — their Sigma username, wallet or
                  "unknown" — so a stranger holding that name received the
                  board's traffic. An unset link shows no icon. */}
              {entry.twitterUrl && (
                <SocialIcon
                  icon={<XLogo size={11} />}
                  label="X / Twitter"
                  href={entry.twitterUrl}
                />
              )}
              {/* Website — the project's actual site (launch.socials.website,
                  protocol-normalized like TradeViewV2's webHref). This used to
                  send every row to pump.fun/<mint>: semantically wrong for
                  Sigma launches and a guaranteed 404 for board mints. Hidden
                  when no website was ever set — no fabricated destination. */}
              {launch.socials?.website && (
                <SocialIcon
                  icon={<Globe size={12} />}
                  label="Website"
                  href={
                    /^https?:\/\//i.test(launch.socials.website)
                      ? launch.socials.website
                      : `https://${launch.socials.website}`
                  }
                />
              )}
              {launch.socials?.telegram && (
                <SocialIcon
                  icon={<Send size={12} />}
                  label="Telegram"
                  // The token page's rule (HeaderActionRow): a stored URL as
                  // is, a stored @handle as that Telegram handle's link.
                  href={
                    /^https?:\/\//i.test(launch.socials.telegram)
                      ? launch.socials.telegram
                      : `https://t.me/${launch.socials.telegram.replace(/^@/, "")}`
                  }
                />
              )}
              {/* The token on ITS chain's explorer — Solscan for a Solana
                  mint, the Robinhood Chain explorer for an 0x contract (a
                  Solscan link for a Robinhood token cannot exist). */}
              <SocialIcon
                icon={<ExternalLink size={12} />}
                label={toFeeChain(launch.chain) === "robinhood" ? "Explorer" : "Solscan"}
                href={terminalLinks.explorerToken(
                  launch.mint,
                  toFeeChain(launch.chain) === "robinhood" ? "robinhood" : "solana"
                )}
              />
            </div>

            {/* Fast Buy — the quick-trade action. Its hover popover shows
                the LIFECYCLE-AWARE fee (auto-switches 1.30% bonding ↔ the
                DEX fee on graduation). That DEX fee is market-cap tiered on
                SOLANA ONLY — 1.30% under $15M, 0.30% above. Robinhood has no
                cliff: SigmaPool declares one flat SWAP_FEE_BPS and charges
                1.30% at every size. The button shows the column toolbar's active
                quick-buy amount; the parent's onFastBuy decides whether the
                buy is real (configured + DB-backed) or the demo stub. */}
            <FastBuyButton
              ticker={launch.ticker}
              tradeFee={tradeFee}
              mint={launch.mint}
              amountUsd={quickBuyUsd}
              compact={dense}
              onBuy={(e) => {
                e.stopPropagation();
                onFastBuy(entry);
              }}
            />
          </div>
        </div>
      </div>
    </div>
    {/* Quote-post composer + share-via-DM modal — body portals (null when
        closed), mounted OUTSIDE the clickable card so their events never
        bubble into the row's onOpen. */}
    {composer}
    {dmModal}
    </>
  );
});

/* ── Reusable bits ───────────────────────────────────────────── */

/** Fast Buy (Quick Trade) button + its lifecycle-aware fee hover modal.
 *
 *  The fee popover is rendered in a PORTAL to <body> with fixed positioning
 *  and a very high z-index, so it ALWAYS stays on top — escaping the board
 *  column's `overflow-hidden` / `overflow-y-auto` clipping (which used to cut
 *  the upward-opening popover off on the top row) and every sibling stacking
 *  context (sticky header, trending rails, hovered card). Position is measured
 *  from the button on hover so the modal floats just above it, right-aligned.
 *  A short close delay + shared hover handlers on the button AND the portal
 *  let the cursor bridge the gap without the modal flickering shut. */
/**
 * FeeHoverPopover — wraps an arbitrary trigger (a Buy button, etc.) and shows
 * the canonical, lifecycle-aware fee breakdown in a portal on hover. This is
 * the single source of truth for the "high-quality" Quick-Trade fee popover:
 * it carries the open/close timing, the measure-then-flip placement (prefer
 * above, flip below on the top row, clamp into the viewport), the max-z portal,
 * and the invisible hover bridges. Both the Quick-Trade Fast-Buy button and the
 * DEX-table Buy button render through it so the two stay pixel-identical.
 *
 * `className` is merged onto the wrapper span so a caller can make it fill a
 * grid cell (e.g. the DEX Buy column) without forking the component.
 */
export function FeeHoverPopover({
  ticker,
  tradeFee: rowTradeFee,
  mint,
  className,
  children,
}: {
  ticker: string;
  tradeFee: TradeFeeBreakdown;
  /** The row's mint. When given, the popover asks — only while open — whether
   *  the creator leg was handed to a fee sharing list, and if so shows the
   *  leg as ONE row instead of the split the row was created with. Inside
   *  that coin's creator's hour (when it has one) the chain waives the whole
   *  leg, and the quote says so: the row reads 0 and the total drops by it. */
  mint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const handover = useHandover(open ? mint : null);
  // NOT handed over, with a holders share: inside the creator's hour the chain
  // waives that share and the trader keeps it. The hour is the chain's, asked
  // — like the handover — only while the popover is open, so a board of rows
  // costs no reads. Outside the hour, with no hour, or before the read
  // answers, the row's ordinary breakdown stands (never a discount the chain
  // will not give).
  const rowSplit = rowTradeFee.split;
  const splitHour = useLaunchGoldHour(
    open ? mint : null,
    feeChainOfTier(rowTradeFee.tier),
    open && !handover.handedOver && !!rowSplit && rowSplit.holdersBps > 0
  );
  const tradeFee = handover.handedOver
    ? computeTradeFeesForTier(rowTradeFee.tier, { handedOver: true, goldHour: handover.inHour })
    : splitHour.inHour && rowSplit
      ? computeTradeFeesForTier(rowTradeFee.tier, { hasReferrer: rowTradeFee.hasReferrer, split: rowSplit, goldHour: true })
      : rowTradeFee;
  // `placed` gates visibility: the modal renders hidden first so we can
  // measure its real height, then we position it (flipping below the button
  // when there isn't room above) and reveal it. This avoids the top row's
  // upward-opening modal running off the top of the viewport.
  const [pos, setPos] = useState<{
    right: number;
    top: number;
    placed: boolean;
  } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const openNow = () => {
    cancelClose();
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Provisional: right-aligned to the button, not yet vertically placed.
    setPos({
      right: Math.max(8, window.innerWidth - r.right),
      top: 0,
      placed: false,
    });
    setOpen(true);
  };
  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 90);
  };

  // Measure the modal once it has rendered (hidden), then place it: prefer
  // ABOVE the button; if there's not enough room (top row), flip BELOW; and
  // finally clamp into the viewport so it can never be cut off — regardless
  // of which row the card sits in.
  useEffect(() => {
    if (!open || !pos || pos.placed) return;
    const btn = wrapRef.current;
    const modal = modalRef.current;
    if (!btn || !modal) return;
    const r = btn.getBoundingClientRect();
    const h = modal.offsetHeight;
    const gap = 8;
    const margin = 8;
    let top = r.top - gap - h; // prefer above
    if (top < margin) top = r.bottom + gap; // not enough room above → below
    // Clamp within the viewport (handles both very top and very bottom rows).
    top = Math.min(
      Math.max(margin, top),
      Math.max(margin, window.innerHeight - margin - h)
    );
    setPos((p) => (p ? { ...p, top, placed: true } : p));
  }, [open, pos]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    []
  );

  return (
    <span
      ref={wrapRef}
      className={cn("relative shrink-0", className)}
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
    >
      {children}

      {open &&
        pos &&
        createPortal(
          <div
            ref={modalRef}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: pos.top,
              right: pos.right,
              // Max z-index so the modal is ALWAYS above every other element
              // (sticky header, search bar, trending rails, cards, etc.).
              zIndex: 2147483647,
              // Hidden until measured + placed so it never flashes in the
              // wrong spot or off-screen.
              visibility: pos.placed ? "visible" : "hidden",
            }}
            className="w-56 rounded-xl border border-ink-700 bg-ink-800 p-3 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)] backdrop-blur-md"
          >
            {/* Invisible bridges (above + below) so the 8px gap between the
                button and the modal — in either flip direction — doesn't
                drop the hover. */}
            <span
              aria-hidden
              className="absolute inset-x-0 top-full h-2"
            />
            <span
              aria-hidden
              className="absolute inset-x-0 bottom-full h-2"
            />
            <FeeBreakdown fee={tradeFee} ticker={ticker} />
          </div>,
          document.body
        )}
    </span>
  );
}

function FastBuyButton({
  ticker,
  tradeFee,
  mint,
  amountUsd,
  compact = false,
  onBuy,
}: {
  ticker: string;
  tradeFee: TradeFeeBreakdown;
  /** The row's mint — lets the fee popover learn of a handover on hover. */
  mint?: string;
  /** Quick-buy amount (DOLLARS) threaded from the column toolbar. */
  amountUsd: number;
  /** Round 35 (item 2): dock-density variant — tighter paddings, smaller
   *  type + bolt, so the pill stops crunching the dock's ~456px rows.
   *  Board rows never pass it. */
  compact?: boolean;
  onBuy: (e: React.MouseEvent) => void;
}) {
  return (
    <FeeHoverPopover ticker={ticker} tradeFee={tradeFee} mint={mint}>
      <button
        type="button"
        // No rate in the label or the title: the button is drawn for every
        // row without asking whether the coin is handed over or in its
        // creator's hour, so a figure here could be the wrong one. The live
        // rate is the popover's, which does ask.
        aria-label={`Fast buy ${ticker} · ${tradeFee.stage === "dex" ? "DEX" : "bonding-curve"} fee applies`}
        title={`Fast buy ${ticker} · trading fee applies (${tradeFee.tier.label})`}
        onClick={onBuy}
        className={cn(
          "inline-flex items-center rounded-xl bg-gradient-to-b from-green-400 to-green-500 text-black font-extrabold tabular-nums transition-all duration-150 ease-out hover:-translate-y-px hover:from-green-300 hover:to-green-400 active:scale-95",
          compact
            ? "h-7 pl-1.5 pr-2 gap-1 text-[12px]"
            : "h-8 pl-2.5 pr-3.5 gap-1.5 text-[14px]"
        )}
      >
        <Zap size={compact ? 13 : 16} className="text-black" fill="currentColor" />
        ${amountUsd}
      </button>
    </FeeHoverPopover>
  );
}

/** The CSS zoom in force on `el` (its own `zoom` times every ancestor's), so
 *  an offset/client layout value times this is in getBoundingClientRect's
 *  viewport px. `currentCSSZoom` where the engine has it; otherwise read off
 *  an untransformed box (layout width vs painted width); 1 when unknowable. */
function cssZoomOf(el: HTMLElement): number {
  const native = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof native === "number" && native > 0) return native;
  if (el.offsetWidth > 0 && !el.style.transform && getComputedStyle(el).transform === "none") {
    const k = el.getBoundingClientRect().width / el.offsetWidth;
    if (k > 0) return k;
  }
  return 1;
}

/** Hover-revealed popover. The parent wrapper carries the named group
 *  (group/img, group/dev, group/x, group/holders); the popover reacts to
 *  whichever of those it's nested under (the others are inert). */
export function Popover({
  className,
  children,
  clampOnMount = false,
}: {
  className?: string;
  children: React.ReactNode;
  /** Run the placement clamp ONCE ON MOUNT as well as on hover.
   *
   *  ── 2026-08-06, and it fixes a real, measured scrollbar ──────────────
   *  These cards are `absolute` but they are NOT display:none while hidden
   *  — they are opacity-0, so they occupy a box and they COUNT TOWARD AN
   *  ANCESTOR'S scrollWidth even when nobody is hovering. Inside the
   *  Docking Station that box lands past the shell's content edge:
   *  measured on the dock's creator-token icon row at 1680×1000, exactly
   *  one element exceeded the shell's content-right (1652) — a resting
   *  popover at 1661.8. The shell is `overflow-y-auto` (which makes BOTH
   *  axes scrollable), so it grew a horizontal scrollbar; the scrollbar
   *  took 6px off its clientHeight; and the semi view, which is sized to
   *  that box, then overflowed VERTICALLY by exactly those 6px. A hover
   *  card nobody was hovering was making the dock scroll.
   *
   *  The clamp that fixes it is the one already written below — it finds
   *  the innermost clipping ancestor and translates the card inside it,
   *  handling BOTH edges (a card near the left edge is pushed right). All
   *  that was missing is running it before the first hover.
   *
   *  OPT-IN, deliberately. Every popover doing this on mount would mean a
   *  read/write layout pass per card, and the DEX screener renders
   *  hundreds. Only HeaderGridIcon passes it — the ~10-tile rows on the
   *  expanded trading header and in the dock, which are the rows that sit
   *  against a container edge in the first place. */
  clampOnMount?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Smart vertical placement: popovers open DOWNWARD by default (the caller's
  // `top-[calc(100%+…)]` class). On the lower rows that would run off the
  // bottom of the viewport, so on hover we measure the trigger and, when
  // there isn't room below (and there's more room above), flip the popover
  // UPWARD. The flip is applied via inline style so it overrides the caller's
  // `top` class while leaving the horizontal (left-0 / right-0) alignment
  // untouched. Round 42 adds a horizontal viewport CLAMP alongside it —
  // see the long note inside `evaluate`.
  const [flip, setFlip] = useState(false);
  // `evaluate` is hoisted out of the listener effect (2026-08-06) so the
  // mount/render clamp below can call the SAME function the hover path
  // calls. Stable identity — it reads only the ref and the window, so the
  // listener effect still attaches exactly once.
  const evaluate = useCallback(() => {
    const el = ref.current;
    const trigger = el?.parentElement;
    if (!el || !trigger) return;
    {
      const r = trigger.getBoundingClientRect();
      // CSS ZOOM (2026-11-17): the Terminal's columns render their rows at
      // one scale factor via `zoom` (TerminalBoard's useRowScale). Under
      // zoom, getBoundingClientRect is in VIEWPORT px while offset*/client*
      // are the element's own UNZOOMED px — measured in Chromium at zoom 0.6
      // a 208px card reads offsetWidth 208 but paints 125px wide. Every
      // layout value below is scaled by the zoom in force on its element
      // before it meets a rect, and the final translate (which the zoom
      // multiplies again) is divided back out. z = 1 everywhere else. Read
      // off the trigger: the card itself sits at scale-95 (a transform).
      const z = cssZoomOf(trigger);
      const h = (el.offsetHeight || 0) * z;
      const spaceBelow = window.innerHeight - r.bottom;
      const spaceAbove = r.top;
      setFlip(spaceBelow < h + 14 && spaceAbove > spaceBelow);

      // ── Round 42: the HORIZONTAL twin of the flip above. ────────────
      // Every caller aligns the card to one edge of its trigger (left-0
      // or right-0) and fixes a width (w-52 = 208px). That is fine in the
      // middle of a page, but the Docking Station put these rows 500px
      // from the RIGHT EDGE of the window: measured on the dock's market
      // icon row at a 1680px viewport, the last tile's card spanned
      // x 1528→1736 against a dock that stops clipping at 1659, so ~77px
      // of a 208px card — well over a third of every line of its copy —
      // was simply not painted, with no horizontal scroll to reach it.
      // The founder asked for "proper hover states"; a card whose text is
      // cut off by the edge of its own container is not one.
      //
      // The fix is a pure DELTA, so it composes with whatever alignment
      // the caller already set (every call site uses left-0 or right-0).
      // It uses the standalone `translate` property rather than
      // `transform`, because `transform` is what carries the scale-95 →
      // scale-100 reveal animation and writing it inline would kill that
      // animation dead.
      //
      // ⚠️ The delta is computed from LAYOUT (offsetParent + offsetLeft +
      // offsetWidth), never from getBoundingClientRect. Two reasons, both
      // of which produced a WRONG clamp when this was rect-based:
      //   • the card sits at scale-95 until it is revealed, so its rect is
      //     5% narrow and would under-report the overflow;
      //   • `transition-all` animates `translate` itself, so clearing the
      //     shift and re-measuring in the same tick returns the STILL-
      //     ANIMATING old position — measured live, that made the second
      //     hover of a clamped tile compute a 0 delta and snap the card
      //     back off-screen, alternating on every hover.
      // offsetLeft/offsetWidth are untransformed layout values, so this
      // reads the same natural position on every hover and is idempotent.
      const w = el.offsetWidth * z;
      const op = el.offsetParent as HTMLElement | null;
      if (w > 0) {
        const natLeft =
          (op ? op.getBoundingClientRect().left + op.clientLeft * cssZoomOf(op) : 0) +
          el.offsetLeft * z;
        const natRight = natLeft + w;

        // The bound is NOT the window — it is the innermost box that
        // actually clips this card, intersected all the way up. Measured
        // in the dock: the window ends at 1680 but the dock's own scroll
        // container (overflow-y:auto, which clips BOTH axes) ends at 1659,
        // and a card clamped only to the window still had its last 8px
        // eaten. Any ancestor with a non-visible overflow is a scissor;
        // the viewport is just the outermost one.
        let boundL = 0;
        let boundR = window.innerWidth;
        // Explicitly nullable: with the guard now in the SAME scope as this
        // loop (the body used to sit in a nested closure), TS narrows
        // `el.parentElement` to non-null from the `!trigger` check above and
        // would then reject the walk up to <html>, whose parentElement IS
        // null. The annotation restates the DOM's own type.
        for (let a: HTMLElement | null = el.parentElement; a; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
            const ab = a.getBoundingClientRect();
            // clientLeft/clientWidth = the PADDING box minus any scrollbar,
            // which is exactly what the clip rectangle is (scaled to
            // viewport px by the zoom in force on that ancestor).
            const za = cssZoomOf(a);
            const l = ab.left + a.clientLeft * za;
            boundL = Math.max(boundL, l);
            boundR = Math.min(boundR, l + a.clientWidth * za);
          }
        }

        const M = 8; // breathing room against whichever edge wins
        let dx = 0;
        if (natRight > boundR - M) dx = boundR - M - natRight;
        // A card wider than its clip box can't satisfy both edges; pin the
        // LEFT one so the copy starts where it can be read.
        if (natLeft + dx < boundL + M) dx = boundL + M - natLeft;
        // dx is in viewport px; the card's own zoom scales its translate.
        el.style.translate = dx ? `${Math.round(dx / z)}px` : "";
      }
    }
  }, []);
  useEffect(() => {
    const trigger = ref.current?.parentElement;
    if (!trigger) return;
    trigger.addEventListener("mouseenter", evaluate);
    return () => trigger.removeEventListener("mouseenter", evaluate);
  }, [evaluate]);
  // The resting clamp (opt-in — see the prop). NO DEPENDENCY ARRAY, and
  // that is the point: it has to re-run on every render, not just on mount.
  //
  // Measured: the dock keeps ONE icon row mounted and swaps the docked
  // asset's data through it, so these popovers are re-rendered in new
  // positions without ever unmounting. A mount-only clamp left a stale
  // `translate` behind — on the Creators tab, card 6 ("Goatseus Maximus")
  // held a persistent 10px horizontal overflow on the shell, and a pre-sale
  // held 4px, because each had been clamped for the PREVIOUS asset's tile
  // layout. Re-running after every render costs one read/write pass on ~10
  // popovers and cannot loop: `setFlip` is called with the same value on a
  // settled layout and React bails out of an identical state write, while
  // the translate write is a DOM mutation that produces no re-render.
  //
  // Synchronous inside the effect rather than behind a rAF: effects run
  // after the DOM is committed so the geometry is already real, and a rAF
  // would never fire while the tab is backgrounded — which is exactly when
  // a stale resting position would leave the scrollbar in place.
  useEffect(() => {
    if (clampOnMount) evaluate();
  });
  return (
    <div
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      style={
        flip
          ? { top: "auto", bottom: "calc(100% + 8px)", transformOrigin: "bottom" }
          : undefined
      }
      className={cn(
        "pointer-events-none absolute z-50 origin-top scale-95 opacity-0 transition-all duration-150",
        "overflow-hidden rounded-xl border border-ink-700 bg-ink-800 backdrop-blur-md p-3 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]",
        "group-hover/img:pointer-events-auto group-hover/img:scale-100 group-hover/img:opacity-100",
        "group-hover/dev:pointer-events-auto group-hover/dev:scale-100 group-hover/dev:opacity-100",
        "group-hover/x:pointer-events-auto group-hover/x:scale-100 group-hover/x:opacity-100",
        "group-hover/holders:pointer-events-auto group-hover/holders:scale-100 group-hover/holders:opacity-100",
        "group-hover/mint:pointer-events-auto group-hover/mint:scale-100 group-hover/mint:opacity-100",
        "group-hover/community:pointer-events-auto group-hover/community:scale-100 group-hover/community:opacity-100",
        "group-hover/liquidity:pointer-events-auto group-hover/liquidity:scale-100 group-hover/liquidity:opacity-100",
        "group-hover/curve:pointer-events-auto group-hover/curve:scale-100 group-hover/curve:opacity-100",
        "group-hover/feat:pointer-events-auto group-hover/feat:scale-100 group-hover/feat:opacity-100",
        "group-hover/buy:pointer-events-auto group-hover/buy:scale-100 group-hover/buy:opacity-100",
        className
      )}
    >
      {children}
    </div>
  );
}

/** A headline market stat — a small uppercase label stacked over a bold
 *  value. The MC variant glows green so it reads as the hero number. */
function Stat({
  label,
  value,
  glow = false,
  title,
}: {
  label: string;
  value: string;
  glow?: boolean;
  title?: string;
}) {
  return (
    <span className="flex shrink-0 flex-col gap-0.5 leading-none" title={title}>
      <span className="text-[8.5px] font-bold uppercase tracking-wider text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "text-[16px] font-extrabold tabular-nums",
          glow ? "text-green-300" : "text-white"
        )}
        style={glow ? { textShadow: "0 0 10px rgba(74,222,128,0.55)" } : undefined}
      >
        {value}
      </span>
    </span>
  );
}

// The X brand logo moved to components/icons/XLogo so the profile header can
// use the SAME mark without importing this 1900-line module. Re-exported
// here: every call site that imported it from this file still works.
export { XLogo } from "@/components/icons/XLogo";
import { XLogo } from "@/components/icons/XLogo";

/** Compact bonding-curve mini price chart for the hover popover. Takes
 *  normalized 0–1 points (oldest→newest) and renders a glowing sparkline
 *  with a soft gradient area fill + a pulsing endpoint dot. Green when the
 *  24h move is up, rose when down — so it matches the % on the card. */
function Sparkline({ points, up }: { points: number[]; up: boolean }) {
  const W = 192;
  const H = 56;
  const n = points.length;
  const stroke = up ? "#4ade80" : "#fb7185";
  const gid = up ? "spk-up" : "spk-dn";
  const coords = points.map((p, i) => {
    const x = n > 1 ? (i / (n - 1)) * W : 0;
    const y = (1 - p) * (H - 8) + 4;
    return [x, y] as const;
  });
  const line = coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${W},${H} L0,${H} Z`;
  const [lx, ly] = coords[coords.length - 1] ?? [0, 0];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="block h-14 w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        style={{ filter: `drop-shadow(0 0 4px ${stroke}aa)` }}
      />
      <circle
        cx={lx}
        cy={ly}
        r={2.8}
        fill={stroke}
        style={{ filter: `drop-shadow(0 0 5px ${stroke})` }}
      />
    </svg>
  );
}

/** A single clean social-link icon button (X / website / Telegram /
 *  explorer) — Pump.fun-style. Opens in a new tab; stops card click. */
export function SocialIcon({
  icon,
  label,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  href: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.03] text-ink-400 ring-1 ring-inset ring-white/10 transition hover:bg-white/10 hover:text-white hover:ring-white/25"
    >
      {icon}
    </a>
  );
}

/** A compact metric pill for the bottom row. */
function Pill({
  label,
  icon,
  value,
  tone = "neutral",
  title,
}: {
  label?: string;
  icon?: React.ReactNode;
  value: string;
  tone?: "green" | "amber" | "rose" | "blue" | "neutral";
  title?: string;
}) {
  const map = {
    green: "bg-green-500/15 text-green-300 ring-green-400/20",
    amber: "bg-amber-500/15 text-amber-300 ring-amber-400/20",
    rose: "bg-rose-500/15 text-rose-300 ring-rose-400/20",
    blue: "bg-sky-500/15 text-sky-300 ring-sky-400/20",
    neutral: "bg-white/[0.05] text-ink-300 ring-white/10",
  }[tone];
  return (
    <span
      title={title}
      className={cn(
        // h-6 matches the social-icon buttons so the holders / bonding
        // bubbles sit on the same eyeline at the same height; px-1.5 keeps
        // their width unchanged.
        "inline-flex h-6 items-center gap-1 px-1.5 rounded-md text-[11px] font-extrabold leading-none tabular-nums ring-1 ring-inset",
        map
      )}
    >
      {icon}
      {label && <span className="opacity-70">{label}</span>}
      {value}
    </span>
  );
}

/**
 * The one-line explanation under the fee split, per STAGE.
 *
 * ⚠️ THIS WAS A TWO-WAY BRANCH ON `stage === "dex"`, so every stage that is not
 * "dex" got the bonding-curve sentence. When the non-platform tiers were added,
 * that meant the popover printed "On the bonding curve. Auto-switches to the DEX
 * fee when $WETH graduates." over an external Base pair Sigma never launched and
 * that will never graduate onto Sigma's DEX — telling a trader the opposite of
 * the fact the tier exists to state. `cross_chain` had the same problem.
 *
 * Written as an exhaustive record rather than a chain of ternaries: a new
 * FeeStage is a TYPE ERROR here, not a silent fall-through into someone else's
 * sentence. That is the whole defect, expressed so it cannot recur.
 *
 * The non-platform copy names no Sigma venue and no Sigma rate mechanics: Sigma
 * is routing someone else's pool, and the tier carries no creator and no LP leg
 * for exactly that reason.
 */
function stageNote(stage: FeeStage, ticker: string): string {
  const NOTES: Record<FeeStage, string> = {
    bonding: `On the bonding curve. Auto-switches to the DEX fee when $${ticker} graduates.`,
    dex: `$${ticker} has graduated — trades route through the DEX at this split.`,
    nonplatform: `$${ticker} isn't a Sigma launch — this is Sigma's routing fee for trading it. No creator or liquidity share, and the rate doesn't change.`,
    cross_chain: `Routed across chains. This covers the bridge and swap legs; the destination venue sets its own price.`,
  };
  return NOTES[stage];
}

/** Lifecycle-aware trading-fee breakdown shown in the Fast Buy hover
 *  popover. Reads the computed `TradeFeeBreakdown` and renders the total
 *  plus a per-recipient split (zero shares hidden). The copy makes the
 *  stage explicit so it's obvious the fee re-prices on graduation. */
function FeeBreakdown({
  fee,
  ticker,
}: {
  fee: TradeFeeBreakdown;
  ticker: string;
}) {
  const r = fee.recipients;
  const stageLabel = fee.tier.label;
  // The creator leg's rows read the SPLIT's names — team / dev / holders —
  // whether or not this row has one (fee-split pivot, 2026-10-11): on a split
  // launch they are the three locked shares divided from this tier's leg by
  // ratio; on a legacy row `dev` is the creator's leg and `team` the fixed
  // slice, so the same rows describe both. "Dev" is the creator's own share
  // (or the Big Red pot when armed); "Holders" reflects through Gold and is
  // the share the hour waives (the note says so when it is).
  const rows = (
    [
      { key: "house", label: "Sigma", bps: r.house, tone: "text-green-300" },
      { key: "dev", label: "Dev", bps: r.dev, tone: "text-sky-300" },
      {
        key: "lp",
        label: "Liquidity",
        bps: r.lp,
        tone: "text-emerald-300",
      },
      {
        key: "holders",
        label: "Holders",
        note: r.waived > 0 ? "→ waived this hour" : undefined,
        bps: r.holders,
        tone: "text-amber-300",
      },
      {
        key: "team",
        // THE LABEL READS THE FLAG: on every tier WITH a creator leg (both
        // bonding tiers, both AMMs — `referralInsideCreator`) the share is the
        // creator's TEAM WALLET: the partner the creator named at creation, at
        // the rate the split locked (a legacy row: the fixed slice). "Team
        // wallet" is the founder's user-visible name for it (2026-10-03) and
        // what the create form calls the field, so a creator reads one word
        // for one share of their own leg on every venue — curve and AMM,
        // Solana and Robinhood.
        //
        // THE ELSE BRANCH IS STILL REACHABLE AND STILL CORRECT: `nonplatform_*`
        // has no creator leg (`creator: 0`), so its slice really is a third
        // party's per-trade attribution on a pair Sigma did not launch, and it
        // really does fold to house unattributed. "Team wallet" there would
        // name a creator who does not exist. Hence the flag rather than a
        // hardcoded string.
        // A SPLIT's team share is the creator's team wallet on EVERY tier —
        // including the large pool, whose tier does not carry the flag — so
        // the split decides first.
        label: fee.split || fee.tier.referralInsideCreator ? "Team wallet" : "Referral",
        bps: r.team,
        tone: "text-fuchsia-300",
      },
    ] as { key: string; label: string; note?: string; bps: number; tone: string }[]
  )
    .filter((row) => row.bps > 0)
    // A handed-over coin: the breakdown carries the whole creator leg in the
    // one `dev` row (no team, no holders), and it is paid to the locked fee
    // sharing list — so the row is named for that, not "Dev".
    .map((row) => (fee.handedOver && row.key === "dev" ? { ...row, label: HANDED_OVER_FEE_ROW_LABEL } : row));
  // Inside a handed-over coin's creator's hour the chain waives that whole
  // leg: the row above is gone (its bps is 0 and a zero leg is never printed
  // as a figure), the total is already the lower one, and this line says
  // which fee the trader is not paying — the leg's figure, struck through.
  const waivedLegBps = fee.handedOver ? (fee.creatorLegWaivedBps ?? 0) : 0;
  // What the trade costs right now. A split coin's waived holders share is
  // still inside `totalBps` (`recipients.waived`), so it comes off here; a
  // handed-over coin's waived leg is already out of it.
  const liveTotalBps = fee.totalBps - r.waived;
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-extrabold text-white">Trading fee</span>
        <span
          className="text-[13px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
        >
          {feeLabel(liveTotalBps)}
        </span>
      </div>
      <div className="mt-0.5 text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {stageLabel}
        {r.waived > 0 ? " · creator's hour" : ""}
      </div>
      <div className="mt-2 space-y-1 border-t border-ink-700 pt-2">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex items-center justify-between gap-2 text-[11px]"
          >
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn("h-1.5 w-1.5 rounded-full bg-current", row.tone)}
              />
              <span className="text-ink-300">
                {row.label}
                {row.note && <span className="text-ink-500"> {row.note}</span>}
              </span>
            </span>
            {/* The waived holders share is not charged: its figure is struck
                through so the rows above it still add up to the total. */}
            <span className={cn("font-extrabold tabular-nums", row.tone, row.key === "holders" && r.waived > 0 && "line-through opacity-60")}>
              {feeLabel(row.bps)}
            </span>
          </div>
        ))}
        {waivedLegBps > 0 ? (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-current text-ink-500" />
              <span className="text-ink-300">
                {HANDED_OVER_FEE_ROW_LABEL}
                <span className="text-ink-500"> {HANDED_OVER_WAIVED_NOTE}</span>
              </span>
            </span>
            <span className="font-extrabold tabular-nums text-ink-500 line-through">{feeLabel(waivedLegBps)}</span>
          </div>
        ) : null}
      </div>
      <p className="mt-2 text-[9.5px] leading-snug text-ink-500">
        {stageNote(fee.stage, ticker)}
      </p>
    </div>
  );
}

/** Plain-language explanation for each contract / perk glyph, surfaced in
 *  the hover popover so a trader always knows what an icon means. Keyed by
 *  the same `label` the glyph set emits (src/lib/launchpad/badges.ts).
 *
 *  ⚠️ MONEY CLAIMS. A popover on a trading row is where a trader decides what
 *  a trade costs them, so each contract line says where the creator leg GOES
 *  and that the total never changes — never "on top" (spec §0.1). The
 *  sentences are BADGE_INFO's, one source for every surface, with every
 *  percentage derived from fees.ts (verify-usd-surfaces §8a: no typed rate on
 *  a fee surface). "Split" here is the GENERIC sentence; a row that has its
 *  split in hand passes `badgeInfoFor(...)` as the icon's `desc` so the
 *  popover prints that row's three shares (fee-split pivot, 2026-10-11).
 *  The rebate kind and Gold left this table with their kinds. */
export const FEATURE_INFO: Record<string, string> = {
  Split: BADGE_INFO.split,
  "Big Red": BADGE_INFO.bigRed,
  // Keyed by the glyph's label for the same reason as Marketing below: the
  // bare-glyph popover falls back to the label alone when no sentence is here.
  [CONTRACT_GLYPHS.zeroCap.label]: BADGE_INFO.zeroCap,
  // Keyed by the glyph's own label, never a literal: the founder's
  // 2026-10-17 retitle ("Pre-launch marketing") moved the label, and a literal
  // key would have left the popover with no sentence (verify-badges §6).
  [MARKETING_GLYPH.label]: BADGE_INFO.marketing,
  "Tokenized Agent": BADGE_INFO.agent,
  "Stock pair": BADGE_INFO.stockPair,
  "USDC pair":
    "Liquidity is paired against USDC instead of SOL, so the price is quoted directly in dollars.",
};

/* ── The board's handover flags ──────────────────────────────────────────
 * One batched question per page of rows — /api/launchpad/live?handover=…,
 * the launchpad's ["creator_handoff", mint] records read with
 * getMultipleAccountsInfo on the server — so a Split popover knows a
 * handed-over coin BEFORE anyone hovers it, instead of printing the creation
 * split (team / dev / holders, the holders share's hour) that no longer pays.
 *
 * true is kept for good (a handover is permanent). false is re-asked after
 * HANDOVER_FALSE_TTL_MS, and still shown meanwhile. An unanswered mint (the
 * RPC failed or timed out: the route says null) stays unknown and is asked
 * again on the next mount or hover (which also asks the chain through the Big
 * Red read route); until then the popover shows neutral copy.
 */
const HANDOVER_FALSE_TTL_MS = 60_000;
const HANDOVER_BATCH_MAX = 100;
const HANDOVER_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const handoverFlags = new Map<string, { at: number; handedOver: boolean }>();
const handoverQueued = new Set<string>();
const handoverInflight = new Set<string>();
const handoverListeners = new Set<() => void>();
let handoverTimer: ReturnType<typeof setTimeout> | null = null;

function rememberHandover(mint: string, handedOver: boolean) {
  const prev = handoverFlags.get(mint);
  // Never take a true back.
  if (prev?.handedOver && !handedOver) return;
  handoverFlags.set(mint, { at: Date.now(), handedOver });
  if (prev?.handedOver !== handedOver) handoverListeners.forEach((l) => l());
}

function flushHandoverQueue() {
  handoverTimer = null;
  const mints = [...handoverQueued].slice(0, HANDOVER_BATCH_MAX);
  mints.forEach((m) => {
    handoverQueued.delete(m);
    handoverInflight.add(m);
  });
  if (handoverQueued.size > 0) handoverTimer = setTimeout(flushHandoverQueue, 0);
  if (mints.length === 0) return;
  fetch(`/api/launchpad/live?handover=${mints.join(",")}`, { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((payload: { handedOver?: Record<string, unknown> } | null) => {
      const flags = payload?.handedOver ?? {};
      for (const m of mints) {
        const v = flags[m];
        if (typeof v === "boolean") rememberHandover(m, v);
      }
    })
    .catch(() => {})
    .finally(() => mints.forEach((m) => handoverInflight.delete(m)));
}

function askHandover(mint: string) {
  const hit = handoverFlags.get(mint);
  if (hit && (hit.handedOver || Date.now() - hit.at < HANDOVER_FALSE_TTL_MS)) return;
  if (handoverInflight.has(mint) || handoverQueued.has(mint)) return;
  handoverQueued.add(mint);
  // Rows mounting in the same tick share one request.
  if (!handoverTimer) handoverTimer = setTimeout(flushHandoverQueue, 30);
}

/* The hover refresh: the Big Red read route's `view.state.handedOver` (the
 * chain's BigRedState, the same source useHandedOver asks), written into the
 * board cache above. Unlike useHandedOver it tells "no" apart from "not yet
 * answered", so an unknown can settle to false (the creation split) as well
 * as true, and a true it finds stays after the pointer leaves. An answer
 * with no state (unconfigured cluster, failed RPC) changes nothing. */
const handoverChainInflight = new Set<string>();

function refreshHandoverFromChain(mint: string) {
  const hit = handoverFlags.get(mint);
  if (hit && (hit.handedOver || Date.now() - hit.at < HANDOVER_FALSE_TTL_MS)) return;
  if (handoverChainInflight.has(mint)) return;
  handoverChainInflight.add(mint);
  fetch(`/api/launchpad/${mint}/bigred`, { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((payload: { view?: { state?: { handedOver?: unknown } } } | null) => {
      const state = payload?.view?.state;
      if (state) rememberHandover(mint, state.handedOver === true);
    })
    .catch(() => {})
    .finally(() => handoverChainInflight.delete(mint));
}

function subscribeHandover(cb: () => void) {
  handoverListeners.add(cb);
  return () => {
    handoverListeners.delete(cb);
  };
}

/** The handover flag a row's feed carried: boolean, or null/undefined when
 *  the feed did not say (or could not read it). */
function handedOverOfFeatures(features: object): boolean | null {
  const v = (features as { handedOver?: unknown }).handedOver;
  return typeof v === "boolean" ? v : null;
}

/** This mint's handover as the board knows it: true / false, or null while
 *  unknown. A non-Solana identity (or none) is false: nothing to hand over. */
function useBoardHandover(mint: string | null | undefined, initial: boolean | null | undefined, hoverCount: number): boolean | null {
  const key = mint && HANDOVER_MINT.test(mint) ? mint : null;
  if (key && typeof initial === "boolean" && !handoverFlags.has(key)) {
    // Seeded from the feed during render: a cache write, no subscriber fires.
    handoverFlags.set(key, { at: Date.now(), handedOver: initial });
  }
  useEffect(() => {
    if (!key) return;
    askHandover(key);
    if (hoverCount > 0) refreshHandoverFromChain(key);
  }, [key, hoverCount]);
  return useSyncExternalStore(
    subscribeHandover,
    () => (key ? (handoverFlags.get(key)?.handedOver ?? null) : false),
    () => (key ? (typeof initial === "boolean" ? initial : null) : false)
  );
}

export function FeatureIcon({
  icon,
  label,
  tone,
  desc: descOverride,
  handedOver: handedOverCopy,
}: {
  icon: React.ReactNode;
  label: string;
  tone: "green" | "rose" | "yellow" | "gold" | "blue" | "neutral";
  /** Row-aware popover copy (the Split glyph's three shares). Falls back to
   *  FEATURE_INFO[label] — the generic sentence — when absent. */
  desc?: string;
  /** The row's mint and the copy to show INSTEAD when that coin's creator leg
   *  was handed to a fee sharing list (`desc`), or while that is not yet
   *  known (`unknownDesc`). `initial` is the flag the row's feed carried, if
   *  any; otherwise the board's batched read answers it on mount, and the
   *  first hover re-asks the chain. */
  handedOver?: { mint: string; desc: string; unknownDesc: string; initial?: boolean | null };
}) {
  // Counts hovers, so each one re-asks (both askers skip a fresh answer).
  const [hoverCount, setHoverCount] = useState(0);
  // true / false / null ("not known yet"). The batched read answers it on
  // mount; hovering re-asks (the batch and the chain) for an unknown or stale
  // answer, and whatever either finds is kept for every row of that mint.
  const boardFlag = useBoardHandover(handedOverCopy?.mint, handedOverCopy?.initial, hoverCount);
  const handover: boolean | null = !handedOverCopy ? false : boardFlag;
  const map = {
    green: { fg: "text-green-300", glow: "rgba(74,222,128,0.55)" },
    rose: { fg: "text-rose-300", glow: "rgba(248,113,113,0.55)" },
    yellow: { fg: "text-yellow-300", glow: "rgba(250,204,21,0.55)" },
    // Gold-toned (amber) — the badge system's Gold, distinct from the
    // legacy yellow so a Gold token never reads as the old Golden Hour.
    gold: { fg: "text-amber-300", glow: "rgba(251,191,36,0.55)" },
    blue: { fg: "text-sky-300", glow: "rgba(56,189,248,0.55)" },
    neutral: { fg: "text-ink-100", glow: "rgba(255,255,255,0.35)" },
  }[tone];
  const desc =
    (handover === true ? handedOverCopy?.desc : handover === null ? handedOverCopy?.unknownDesc : undefined) ??
    descOverride ??
    FEATURE_INFO[label] ??
    label;
  // No bordered tile — the glyphs sit bare with just their colored glow.
  // (The boxed ring/border was removed per design; size + color + glow
  // are unchanged so the icons read exactly as before, minus the outline.)
  // Wrapped in a group so each contract icon gets an informative popover.
  return (
    <span className="group/feat relative inline-flex" onMouseEnter={handedOverCopy ? () => setHoverCount((n) => n + 1) : undefined}>
      <span
        aria-label={label}
        className={cn(
          "inline-flex h-[28px] w-[28px] items-center justify-center",
          map.fg
        )}
        style={{ filter: `drop-shadow(0 0 6px ${map.glow})` }}
      >
        {icon}
      </span>
      <Popover className="right-0 top-[calc(100%+8px)] w-52 p-3">
        <div className="flex items-center gap-2">
          <span className={map.fg} style={{ filter: `drop-shadow(0 0 6px ${map.glow})` }}>
            {icon}
          </span>
          <span className="text-[12px] font-extrabold text-white">{label}</span>
        </div>
        <p className="mt-1.5 text-[10.5px] leading-snug text-ink-300">{desc}</p>
      </Popover>
    </span>
  );
}

function KV({
  k,
  v,
  mono = false,
  warn = false,
  accentKey = false,
}: {
  k: string;
  v: string;
  mono?: boolean;
  warn?: boolean;
  /** Renders the key (label) in prominent blue — used for the creator
   *  popover's Dev wallet / status / position rows so they stand out. */
  accentKey?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={cn(accentKey ? "font-bold text-sky-400" : "text-ink-500")}>{k}</span>
      <span className={cn("font-bold tabular-nums", mono && "font-mono text-[10px]", warn ? "text-amber-300" : "text-ink-100")}>
        {v}
      </span>
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11.5px] font-medium transition",
        danger
          ? "text-rose-300 hover:bg-rose-500/10"
          : "text-ink-200 hover:bg-white/[0.06] hover:text-white"
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
