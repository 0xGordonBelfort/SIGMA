"use client";

// DexScreener — the redesigned DEX tab below the Top Communities carousel:
// a SECOND nav bar (right-aligned to match the top nav, styled identically)
// with an Instant Buy toggle + quick-buy presets on the left, over a
// full-width DexScreener-density screener table.
//
// Each row, left → right:
//   • big Star that doubles as a RANK badge (1,2,3…, grayed/subtle) and the
//     watchlist toggle
//   • square token graphic + ticker + name
//   • a 3×2 ICON GRID (reusing the Create Token modal vocabulary):
//       top row    → graduation status · contract perk · pair type (SOL/USDC)
//       bottom row → X · Telegram · Website
//   • Price (USDC⇄SOL via header dropdown) · MCap (blue) · Age (header sort) ·
//     5m/1h/6h/24h · Volume (window via header dropdown)
//   • the blue teardrop Add-Liquidity button — its OWN fixed column between
//     Volume and Liquidity (Sigma pools only), forming a clean vertical line
//   • Liquidity figure
//   • far-right social cluster, column-aligned: Heart · Diamond · Buy⚡ · 3-dot
// Heart taps flutter a heart + fly a diamond to the global counters.

import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { createPortal } from "react-dom";
import {
  Activity,
  BadgeCheck,
  Check,
  ChevronDown,
  CircleDollarSign,
  Droplet,
  Globe,
  GraduationCap,
  Heart,
  List,
  Lock,
  PictureInPicture2,
  Quote,
  Repeat2,
  Save,
  Send,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  Zap,
  type LucideIcon,
  Loader2,
  RotateCw,
  Target,
} from "lucide-react";
import { ThesisMarketsBoard } from "@/components/thesis/ThesisMarketsBoard";
import { PublicKey } from "@solana/web3.js";
import { cn } from "@/lib/utils";
import { useSigma, type UseSigmaApi } from "@/lib/solana/useSigma";
import { applySlippage } from "@/lib/solana/marketDecode";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useLocalFavorites, type FavoritesApi } from "@/lib/launchpad/useLocalFavorites";
import { useDexBoosts, type DexBoostsApi } from "@/lib/launchpad/useDexBoosts";
import { useTradePresets } from "@/lib/launchpad/tradePresets";
import { useQuickBuy } from "@/lib/quickbuy";
import { ItemActionsMenu } from "./ItemActionsMenu";
import {
  flashItemToast,
  standardItemActions,
} from "./standardItemActions";
import { onCooldown, stamp } from "./CueCardAvatar";
import {
  CreatorPfp,
  CreatorBadges,
  handleHues,
  FeeHoverPopover,
} from "./TerminalTokenRow";
import { getTokenTradeFees, toFeeChain } from "@/lib/launchpad/fees";
import {
  AGENT_GLYPH,
  BADGE_INFO,
  CONTRACT_GLYPHS,
  MARKETING_GLYPH,
  badgeChainFrom,
  badgeInfoFor,
  type TokenContractBadge,
} from "@/lib/launchpad/badges";
import { CHAIN_PILL_CORNER_CLASS } from "./ChainPill";
import { EthereumChainLogo } from "@/components/wallet/ChainLogos";
import { StockPairChip } from "./StockPairChip";
import { useShareDM, type ShareDMPayload } from "./useShareDM";
import { useTokenQuote } from "./useTokenQuote";
import { usePinnedItems, type PinnedItem } from "./pinnedItems";
import { terminalEntryFromLaunch, type TerminalEntry } from "./terminalData";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import { useDexRows } from "./useDexRows";
import {
  byAge,
  rowsForSubTab,
  volumeForWindow,
  txnsForWindow,
  DEX_SUBTABS,
  DEX_WINDOWS,
  dexChainMeta,
  type DexRow,
  type DexSubTab,
  type DexWindow,
} from "./dexScreenerData";


/* ── view state types ── */
/** Global time range driving the Volume column, the default order and the
 *  second-nav Volume/TXNS totals. Selected from the second-nav Time Range
 *  control. 5m · 1h · 6h · 24h (founder 2026-10-23, beta item 16) — every
 *  figure behind a window is MEASURED (DexScreener reports each one), so the
 *  selector is live for every viewer; the old 4h/6h/12h ratios of the 24h
 *  figure, and their demo gate, are gone. */
type VolWindow = DexWindow;
type AgeSort = "default" | "newest" | "oldest";
/** Ordered Time Range options for the second-nav selector. */
const VOL_WINDOWS: VolWindow[] = DEX_WINDOWS;

/* ── shared grid: header + every row use the SAME template so columns align.
   Token | IconGrid | MCap | Price | Age | 5m | 1h | 6h | 24h | Volume |
   LiqIcon | Liquidity | Social. LiqIcon + Social are FIXED px widths so the
   teardrop and every action icon sit on identical vertical lines. ── */
const DEX_GRID =
  "grid grid-cols-[minmax(232px,1.4fr)_90px_minmax(92px,0.7fr)_minmax(88px,0.6fr)_64px_56px_56px_56px_60px_minmax(92px,0.7fr)_88px_minmax(92px,0.7fr)_252px] items-center gap-2";
// Compact variant: single-line Token (with the full name) + a wider Tags column
// (the icon grid flattens to a single row of 8).
const DEX_GRID_COMPACT =
  "grid grid-cols-[minmax(244px,1.3fr)_172px_minmax(92px,0.7fr)_minmax(88px,0.6fr)_64px_56px_56px_56px_60px_minmax(92px,0.7fr)_88px_minmax(92px,0.7fr)_252px] items-center gap-2";
// NARROW variants (13" MacBooks): the full templates' minimums sum to the
// 1440/1520px floors, so any column under that h-scrolls — and compact is
// the DEFAULT view. These trim mins + gap so the whole row fits a ~1330px
// column (1440 viewport − 76px collapsed rail − gutters). Engaged whenever
// the measured table column is under 1520px; ≥1520 columns keep the full
// templates byte-identical.
const DEX_GRID_NARROW =
  "grid grid-cols-[minmax(196px,1.4fr)_80px_minmax(84px,0.7fr)_minmax(80px,0.6fr)_56px_52px_52px_52px_56px_minmax(84px,0.7fr)_80px_minmax(84px,0.7fr)_220px] items-center gap-1.5";
const DEX_GRID_COMPACT_NARROW =
  "grid grid-cols-[minmax(196px,1.3fr)_120px_minmax(84px,0.7fr)_minmax(80px,0.6fr)_56px_52px_52px_52px_56px_minmax(84px,0.7fr)_80px_minmax(84px,0.7fr)_220px] items-center gap-1.5";
/** The one template picker every aligned surface (rows, header, teardrop
 *  overlay) must share — mixing full/narrow between them breaks column x. */
function dexGridClass(compact: boolean, narrow: boolean): string {
  return compact
    ? narrow
      ? DEX_GRID_COMPACT_NARROW
      : DEX_GRID_COMPACT
    : narrow
      ? DEX_GRID_NARROW
      : DEX_GRID;
}
const dexMinWClass = (compact: boolean, narrow: boolean) =>
  compact
    ? narrow
      ? "min-w-[1318px]"
      : "min-w-[1520px]"
    : narrow
      ? "min-w-[1278px]"
      : "min-w-[1440px]";
// The far-right action cluster — a fixed sub-grid so heart/diamond/buy/menu
// line up column-for-column on every row. Right-aligned within the 252px cell.
/** 1-based index of the teardrop (LiqIcon) column in DEX_GRID — the 88px cell
 *  between Liquidity and Volume. The nav-bar overlay places the Liquidity-pools
 *  button in this column so it sits on the same vertical line as every row's
 *  Add-Liquidity teardrop. Change the grid, change this. */
const LIQ_COL_INDEX = 11;

const ACTION_GRID =
  "grid grid-cols-[60px_72px_62px_28px] items-center gap-2 justify-self-end";

/* ── number formatters (file-local) ── */
function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${Math.round(n)}`;
}
function fmtPrice(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(2)}`;
}
/** Price in the selected quote unit — $USDC or ◎SOL. Avoids exponent notation
 *  for tiny SOL values (e.g. ◎0.000000579 rather than ◎5.8e-7). */
function fmtAge(hours: number): { short: string; long: string } {
  const d = Math.floor(hours / 24);
  const h = Math.floor(hours % 24);
  const m = Math.max(1, Math.floor((hours % 1) * 60));
  if (hours < 1) return { short: `${m}m`, long: `${m}m` };
  if (hours < 24) return { short: `${h}h`, long: `${h}h ${m}m` };
  return { short: `${d}d`, long: `${d}d ${h}h` };
}

/** X (Twitter) glyph — small inline copy so we don't import the heavy row module. */
function XGlyph({ size = 11 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/* ── big Star that also shows the row's (grayed-out) rank number, and toggles
   the watchlist ── */
function RankStar({
  starred,
  onActivate,
}: {
  starred: boolean;
  onActivate: (e: React.MouseEvent) => void;
}) {
  // No digit inside the star any more (founder 2026-10-23, beta item 15:
  // "DEX trending rows drop sequential numbers") — the star is the
  // watchlist toggle and nothing else.
  return (
    <button
      type="button"
      onClick={onActivate}
      onMouseDown={(e) => e.stopPropagation()}
      aria-pressed={starred}
      aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
      title={starred ? "In your watchlist" : "Star this token"}
      className="group/star relative inline-flex h-9 w-9 shrink-0 items-center justify-center transition active:scale-90"
    >
      <Star
        size={34}
        strokeWidth={1.5}
        fill={starred ? "currentColor" : "none"}
        className={cn(
          "transition-colors",
          starred
            ? "text-yellow-300 drop-shadow-[0_0_6px_rgba(250,204,21,0.5)]"
            : "text-ink-600 group-hover/star:text-yellow-300/70"
        )}
      />
    </button>
  );
}

/* ── tiny deterministic number (for fake follower / member counts) ── */
function seedNum(seed: string, min: number, max: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 0xffffffff;
  return Math.floor(min + u * (max - min));
}

/** Deterministic, realistic-looking price series biased toward `change`.
 *  Uses correlated shocks (a little momentum carries between steps) so the
 *  line forms real runs + pullbacks instead of flat jitter, with the odd
 *  larger candle for an organic feel. */
function sparkSeries(seed: string, change: number): number[] {
  const n = 28;
  const out: number[] = [];
  // Trend (linear) + two seeded sine waves (a slow swing + a faster candle
  // wiggle) + noise. Guarantees an organic, oscillating line — not a smooth
  // arc or near-straight diagonal — while still ending in the `change`
  // direction. Amplitude scales with the move so big runners stay wiggly.
  const amp = Math.max(8, Math.abs(change) * 0.4);
  const f1 = 1.5 + (seedNum(`${seed}:f1`, 0, 1000) / 1000) * 2; // 1.5–3.5 swings
  const f2 = 4 + (seedNum(`${seed}:f2`, 0, 1000) / 1000) * 4; //   4–8 wiggles
  const ph1 = (seedNum(`${seed}:p1`, 0, 628) / 100);
  const ph2 = (seedNum(`${seed}:p2`, 0, 628) / 100);
  const TAU = Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const trend = change * t;
    const wave =
      amp * (0.62 * Math.sin(t * TAU * f1 + ph1) + 0.38 * Math.sin(t * TAU * f2 + ph2));
    const noise = (seedNum(`${seed}:n${i}`, 0, 1000) / 1000 - 0.5) * amp * 0.45;
    out.push(100 + trend + wave + noise);
  }
  return out;
}

/** Percent change appropriate to the selected time range — interpolates the
 *  4h / 12h windows from the row's 1h / 6h / 24h figures. */
function changeForWindow(row: DexRow, window: VolWindow): number | null {
  // A direct lookup now: every window on offer is one the vendor reports.
  // A MISSING short window stays null (the row prints an em dash) — never
  // 0%, which would read as "flat" when the truth is "unknown".
  switch (window) {
    case "5m":
      return row.change5m;
    case "1h":
      return row.change1h;
    case "6h":
      return row.change6h;
    case "24h":
    default:
      return row.change24h;
  }
}

/** Green sparkline matching the Board cue-card style — the tab renamed
 *  from "Quick Trade" on 2026-10-09 — i.e. an rgb(74,222,128) stroke with a
 *  soft glow and an optional area gradient. */
function Sparkline({
  series,
  w,
  h,
  gid,
  withFill = false,
}: {
  series: number[];
  w: number;
  h: number;
  gid: string;
  withFill?: boolean;
}) {
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = Math.max(0.0001, max - min);
  const stepX = w / (series.length - 1);
  const coords = series.map(
    (p, i) => [i * stepX, h - ((p - min) / range) * h] as const
  );
  const line = coords
    .map(([x, y], i) =>
      i === 0 ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : `L ${x.toFixed(1)} ${y.toFixed(1)}`
    )
    .join(" ");
  const area = `${line} L ${w} ${h} L 0 ${h} Z`;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      width={w}
      height={h}
      className="block"
      aria-hidden
    >
      {withFill && (
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(74,222,128)" stopOpacity="0.42" />
            <stop offset="100%" stopColor="rgb(74,222,128)" stopOpacity="0" />
          </linearGradient>
        </defs>
      )}
      {withFill && <path d={area} fill={`url(#${gid})`} />}
      <path
        d={line}
        fill="none"
        stroke="rgb(74,222,128)"
        strokeWidth={withFill ? 1.6 : 1.4}
        strokeLinejoin="round"
        strokeLinecap="round"
        style={
          withFill
            ? { filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }
            : undefined
        }
      />
    </svg>
  );
}

/* ── hover popover (adapted from TerminalTokenRow.Popover): opens downward
   by default, flips upward on the lower rows when there's no room below.
   Revealed by any of the DEX tag groups it's nested under. ── */
function DexPopover({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const trigger = el?.parentElement;
    if (!el || !trigger) return;
    const evaluate = () => {
      const r = trigger.getBoundingClientRect();
      const h = el.offsetHeight || 0;
      const spaceBelow = window.innerHeight - r.bottom;
      const spaceAbove = r.top;
      setFlip(spaceBelow < h + 16 && spaceAbove > spaceBelow);
    };
    trigger.addEventListener("mouseenter", evaluate);
    return () => trigger.removeEventListener("mouseenter", evaluate);
  }, []);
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
        "pointer-events-none absolute z-50 origin-top scale-95 opacity-0 transition-all duration-150 ease-out",
        // Fully opaque, strong surface so nothing from the rows behind shows
        // through. (The hovered row is also lifted in z so the popover paints
        // above the neighbouring rows.)
        "overflow-hidden rounded-xl border border-ink-600 bg-ink-900 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)]",
        "group-hover/grad:pointer-events-auto group-hover/grad:scale-100 group-hover/grad:opacity-100",
        "group-hover/contract:pointer-events-auto group-hover/contract:scale-100 group-hover/contract:opacity-100",
        "group-hover/pair:pointer-events-auto group-hover/pair:scale-100 group-hover/pair:opacity-100",
        "group-hover/chart:pointer-events-auto group-hover/chart:scale-100 group-hover/chart:opacity-100",
        "group-hover/sigma:pointer-events-auto group-hover/sigma:scale-100 group-hover/sigma:opacity-100",
        "group-hover/boost:pointer-events-auto group-hover/boost:scale-100 group-hover/boost:opacity-100",
        "group-hover/teardrop:pointer-events-auto group-hover/teardrop:scale-100 group-hover/teardrop:opacity-100",
        "group-hover/xsocial:pointer-events-auto group-hover/xsocial:scale-100 group-hover/xsocial:opacity-100",
        "group-hover/tg:pointer-events-auto group-hover/tg:scale-100 group-hover/tg:opacity-100",
        "group-hover/web:pointer-events-auto group-hover/web:scale-100 group-hover/web:opacity-100",
        className
      )}
    >
      {children}
    </div>
  );
}

/** Simple title + subtitle tooltip body. */
function TipText({
  title,
  sub,
  width = "w-48",
}: {
  title: string;
  sub?: string;
  width?: string;
}) {
  return (
    <div className={cn("px-2.5 py-2 text-left", width)}>
      <div className="text-[11.5px] font-extrabold text-white">{title}</div>
      {sub && (
        <div className="mt-0.5 text-[10.5px] leading-snug text-ink-400">{sub}</div>
      )}
    </div>
  );
}

/** Fake X (Twitter) profile preview. */
function XPreview({ launch }: { launch: FakeSigmaLaunch }) {
  const handle = launch.creator || launch.ticker.toLowerCase();
  const followers = seedNum(launch.mint + "xf", 1_800, 540_000);
  const following = seedNum(launch.mint + "xg", 40, 1_400);
  return (
    <div className="w-60 p-3 text-left">
      <div className="flex items-center gap-2.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink-800 text-[20px] leading-none ring-1 ring-inset ring-white/10">
          {launch.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-[13px] font-extrabold text-white">
              {launch.name}
            </span>
            <BadgeCheck size={13} className="shrink-0 text-sky-400" />
          </div>
          <div className="truncate text-[11px] text-ink-400">@{handle}</div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold text-black">
          <XGlyph size={9} />
          Follow
        </span>
      </div>
      <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-ink-300">
        {launch.tagline}
      </p>
      <div className="mt-2 flex items-center gap-3 text-[11px]">
        <span>
          <b className="text-white">{fmtCompact(following)}</b>{" "}
          <span className="text-ink-500">Following</span>
        </span>
        <span>
          <b className="text-white">{fmtCompact(followers)}</b>{" "}
          <span className="text-ink-500">Followers</span>
        </span>
      </div>
    </div>
  );
}

/** Fake Telegram group preview. */
function TgPreview({ launch }: { launch: FakeSigmaLaunch }) {
  const members = seedNum(launch.mint + "tg", 800, 96_000);
  const online = Math.max(8, Math.floor(members * 0.03));
  return (
    <div className="w-56 p-3 text-left">
      <div className="flex items-center gap-2.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-[20px] leading-none ring-1 ring-inset ring-sky-400/30">
          {launch.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-extrabold text-white">
            {launch.name}
          </div>
          <div className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
            <Send size={10} />
            Telegram group
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-3 text-[11px]">
        <span className="inline-flex items-center gap-1 text-ink-300">
          <Users size={11} className="text-ink-400" />
          <b className="text-white">{fmtCompact(members)}</b> members
        </span>
        <span className="inline-flex items-center gap-1 text-green-400">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
          {fmtCompact(online)} online
        </span>
      </div>
    </div>
  );
}

/** Fake website preview (browser-chrome card). */
function WebPreview({ launch }: { launch: FakeSigmaLaunch }) {
  const domain = `${launch.ticker.toLowerCase()}.fun`;
  return (
    <div className="w-60 text-left">
      <div className="flex items-center gap-1.5 border-b border-ink-700 bg-ink-800/80 px-2.5 py-1.5">
        <span className="flex gap-1">
          <span className="h-2 w-2 rounded-full bg-rose-400/70" />
          <span className="h-2 w-2 rounded-full bg-amber-400/70" />
          <span className="h-2 w-2 rounded-full bg-green-400/70" />
        </span>
        <span className="ml-1 inline-flex flex-1 items-center gap-1 truncate rounded-md bg-ink-900 px-2 py-0.5 text-[10px] text-ink-300">
          <Lock size={9} className="shrink-0 text-green-400" />
          {domain}
        </span>
      </div>
      <div className="flex items-center gap-2.5 p-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-800 text-[18px] leading-none ring-1 ring-inset ring-white/10">
          {launch.emoji}
        </span>
        <div className="min-w-0">
          <div className="truncate text-[12px] font-extrabold text-white">
            {launch.name} — Official Site
          </div>
          <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-ink-400">
            {launch.tagline}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Deterministic display name + bio per creator handle — the Sigma profile
 *  popover represents the creator behind the token, not the platform. */
const CREATOR_PROFILES: Record<string, { name: string; bio: string }> = {
  degenmike: { name: "Degen Mike", bio: "Full-time degen, zero chill. Aping since the genesis block." },
  moonfarmer: { name: "Moon Farmer", bio: "Planting seeds, harvesting moons. Community over everything." },
  chartwizard: { name: "Chart Wizard", bio: "Reading candles like tea leaves — TA is my love language." },
  gigabrain: { name: "Giga Brain", bio: "200-IQ plays only. If you know, you know." },
  solsniper: { name: "Sol Sniper", bio: "First in, never last out. Speed is the only alpha." },
  frogfather: { name: "Frog Father", bio: "Ribbit. Building the pondiest community on Solana." },
  vibesonly: { name: "Vibes Only", bio: "Good vibes, green candles, zero FUD allowed." },
  earlybird: { name: "Early Bird", bio: "Catching the worm before it's even a ticker." },
  tapeworm: { name: "Tape Worm", bio: "Living in the order book. The tape never lies." },
  wagmiqueen: { name: "WAGMI Queen", bio: "We're all gonna make it, bestie. Manifesting gains." },
  papa_solana: { name: "Papa Solana", bio: "Raising the next gen of degens. Diamond hands only." },
  nightshade: { name: "Nightshade", bio: "Trading while you sleep — the night is where alpha lives." },
  alphahunter: { name: "Alpha Hunter", bio: "Hunting alpha across the timeline, first to every narrative." },
  exitliquidity: { name: "Exit Liquidity", bio: "Ironically your exit liquidity. Unironically, up only." },
  pumpdetector: { name: "Pump Detector", bio: "Beep beep — detecting the next 100x before it pumps." },
};
/** "papa_solana" → "Papa Solana": the handle's own display form, invented
 *  nothing. */
function displayFromHandle(handle: string): string {
  return handle.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function creatorProfile(handle: string): { name: string; bio: string } {
  return (
    CREATOR_PROFILES[handle] ?? {
      name: displayFromHandle(handle),
      bio: "Building and shipping on Sigma.",
    }
  );
}

/** Sigma Profile card — the creator-profile popover used on the Board
 *  cue cards (gradient banner keyed to the handle, avatar, name + @handle +
 *  badges, bio, followers/following, Follow), adapted for the DEX tags. It is
 *  the TOKEN CREATOR's profile, not the platform. */
function SigmaProfileCard({
  launch,
  holders,
  graduated,
  demo,
}: {
  launch: FakeSigmaLaunch;
  /** Null when the source does not report holder counts — DexScreener does
   *  not. Renders an em dash rather than a 0 that would read as "nobody
   *  holds this" when the truth is "we do not know". */
  holders: number | null;
  graduated: boolean;
  /** Off: no persona name or bio and no invented follower counts — the
   *  handle's own display form, and "—" where a count would be. */
  demo: boolean;
}) {
  const [following, setFollowing] = useState(false);
  const { h1, h2 } = handleHues(launch.creator);
  const profile = demo ? creatorProfile(launch.creator) : { name: displayFromHandle(launch.creator), bio: null };
  const followers = demo ? seedNum(launch.mint + "cf", 2_400, 540_000) : null;
  const followingCount = demo ? seedNum(launch.mint + "cg", 40, 1_400) : null;
  return (
    <div className="w-64 text-left">
      {/* gradient banner keyed to the creator handle (matches the avatar) */}
      <div
        className="relative h-16"
        style={{
          background: `linear-gradient(135deg, hsl(${h1} 70% 42%), hsl(${h2} 72% 26%))`,
        }}
      >
        <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-ink-950/10 to-transparent" />
      </div>
      <div className="px-3.5 pb-3.5">
        {/* avatar + identity (creator name + @handle) */}
        <div className="relative -mt-7 flex items-end gap-2.5">
          <CreatorPfp
            handle={launch.creator}
            size={48}
            rounded="rounded-xl"
            className="ring-2 ring-ink-950"
          />
          <div className="min-w-0 flex-1 pb-0.5">
            <div className="truncate text-[13px] font-extrabold leading-tight text-white">
              {profile.name}
            </div>
            <div className="flex items-center text-[11px] font-bold leading-tight text-sky-400">
              <span className="truncate">@{launch.creator}</span>
              <CreatorBadges handle={launch.creator} size={12} />
            </div>
          </div>
        </div>
        {/* followers / following */}
        <div className="mt-2 flex items-center gap-3 text-[10.5px] leading-none text-ink-400">
          <span className="inline-flex items-baseline gap-1">
            <span className="font-extrabold text-sky-400">
              {followers == null ? "—" : fmtCompact(followers)}
            </span>
            followers
          </span>
          <span className="inline-flex items-baseline gap-1">
            <span className="font-extrabold text-sky-400">
              {followingCount == null ? "—" : fmtCompact(followingCount)}
            </span>
            following
          </span>
        </div>
        {/* bio */}
        {profile.bio && (
          <p className="mt-1.5 line-clamp-2 text-[10.5px] leading-snug text-ink-300">
            {profile.bio}
          </p>
        )}
        {/* the token this creator launched */}
        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <span className="text-[14px] leading-none">{launch.emoji}</span>
          <span className="truncate font-bold text-ink-200">{launch.name}</span>
          <span className="shrink-0 font-bold text-ink-500">${launch.ticker}</span>
        </div>
        {/* Follow */}
        <button
          type="button"
          aria-pressed={following}
          onClick={(e) => {
            e.stopPropagation();
            setFollowing((v) => !v);
          }}
          className={cn(
            "mt-2.5 w-full rounded-lg px-3.5 py-1.5 text-[11px] font-bold transition-all duration-150 active:scale-[0.98]",
            following
              ? "bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/[0.16]"
              : "bg-green-500 text-black shadow-[0_4px_14px_-4px_rgba(74,222,128,0.7)] hover:bg-green-400"
          )}
        >
          {following ? "Following" : "Follow"}
        </button>
        {/* stats */}
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-ink-800 pt-3 text-[10.5px]">
          <div>
            <div className="text-ink-500">Holders</div>
            <div className="font-bold tabular-nums text-white">
              {holders === null ? "—" : fmtCompact(holders)}
            </div>
          </div>
          <div>
            <div className="text-ink-500">Status</div>
            <div
              className={cn(
                "font-bold",
                graduated ? "text-amber-300" : "text-green-300"
              )}
            >
              {graduated ? "Graduated" : "On bonding curve"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── 3×2 icon grid (reuses the Create Token modal icon vocabulary) ──
   top: graduation status · contract perk · pair type
   bottom: X · Telegram · Website — each with a rich hover preview         */
/** The contract square's tile per badge — the badge system's glyph
 *  (src/lib/launchpad/badges.ts) in the grid's ring-tile treatment, and the
 *  badge system's copy. ⚠️ This table used to say Cash back "routes the
 *  creator fee back to traders" (no program ever did) and that a Tokenized
 *  agent means "automated buybacks and burns" (that is Big Red's job). Copy
 *  on a trading row is a money claim; it is now the ONE sentence per badge
 *  the resolver module owns — and for the Split glyph the row's OWN shares
 *  (`badgeInfoFor` at the render site), never the generic sentence here. */
const CONTRACT_META: Record<
  TokenContractBadge,
  { icon: LucideIcon; title: string; desc: string; cls: string }
> = {
  split: {
    icon: CONTRACT_GLYPHS.split.icon,
    title: CONTRACT_GLYPHS.split.label,
    desc: BADGE_INFO.split,
    cls: "bg-amber-400/15 text-amber-300 ring-amber-400/40",
  },
  bigRed: {
    icon: CONTRACT_GLYPHS.bigRed.icon,
    title: CONTRACT_GLYPHS.bigRed.label,
    desc: BADGE_INFO.bigRed,
    cls: "bg-rose-500/15 text-rose-300 ring-rose-400/40",
  },
};


const GRID_BADGE =
  "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[3px] ring-1 ring-inset";
const GRID_LINK =
  "group relative inline-flex h-[18px] w-[18px] items-center justify-center rounded-[3px] bg-white/[0.03] text-ink-400 ring-1 ring-inset ring-white/10 transition hover:bg-white/10 hover:text-white hover:ring-white/25";

function RowIconGrid({
  row,
  compact,
  volWindow,
  demo,
}: {
  row: DexRow;
  compact?: boolean;
  volWindow: VolWindow;
  /** The viewer's demo switch. The X / Telegram / website tiles and the
   *  creator card's bio and follower counts are invented per mint (no token
   *  carries real socials here) — fixtures, shown only with it on. */
  demo: boolean;
}) {
  const { launch } = row;
  const graduated = row.bucket === "graduated";
  const { contract, pairUsdc, marketing, agent, stockPair } = row.features;
  const c = contract ? CONTRACT_META[contract] : null;
  const ContractIcon = c?.icon;
  // The orthogonal badges ride the contract tile's popover — the grid has
  // one contract square by design (clean fixed shape), and these are not a
  // second destination, they are facts ABOUT the launch beside it.
  const extras = [
    ...(marketing ? [MARKETING_GLYPH.label] : []),
    ...(agent ? [AGENT_GLYPH.label] : []),
  ];
  // Chart reflects the selected time range — distinct seed + change per window.
  const winChange = changeForWindow(row, volWindow);
  // The sparkline needs a slope. With no reading for this window, draw the
  // flat line (0) but keep winChange null so the FIGURE beside it still
  // reads "—". The seeded runs + pullbacks are invented per mint, so they
  // draw only behind the viewer's demo switch; otherwise the line is the
  // plain two-point move of the real window change, nothing more.
  const series = demo
    ? sparkSeries(`${launch.mint}:${volWindow}`, winChange ?? 0)
    : [100, 100 + (winChange ?? 0)];
  return (
    <div
      className={cn(
        "grid justify-items-center gap-1",
        // Compact: a single row of 8. Comfortable: 4×2.
        compact ? "grid-cols-8" : "grid-cols-4 grid-rows-2"
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {/* ── top row ── */}
      {/* mini price chart — the FIRST tag. The full chart drops in ONLY when
          the icon itself is hovered (not the whole row) and below the icon, so
          it never covers the Market Cap / Price columns. Reflects the selected
          time range. */}
      <span className="group/chart relative inline-flex">
        <span className="inline-flex h-[18px] w-[18px] items-center justify-center overflow-hidden rounded-[3px] bg-green-500/15 ring-1 ring-inset ring-green-400/40">
          <Sparkline series={series} w={12} h={8} gid={`mini-${launch.mint}-${volWindow}`} />
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute left-0 top-full z-40 h-3 w-56 group-hover/chart:pointer-events-auto"
        />
        <DexPopover className="left-0 top-[calc(100%+8px)] w-56">
          <div className="p-3">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-extrabold text-white">
                ${launch.ticker}{" "}
                <span className="font-bold text-ink-400">· {volWindow}</span>
              </div>
              <span
                className={cn(
                  "text-[12px] font-extrabold tabular-nums",
                  winChange === null
                    ? "text-ink-500"
                    : winChange >= 0
                      ? "text-green-400"
                      : "text-rose-400"
                )}
              >
                {winChange === null
                  ? "—"
                  : `${winChange >= 0 ? "+" : ""}${winChange.toFixed(1)}%`}
              </span>
            </div>
            <div className="mt-2 h-14 w-full">
              <Sparkline
                series={series}
                w={200}
                h={56}
                gid={`chart-${launch.mint}-${volWindow}`}
                withFill
              />
            </div>
          </div>
        </DexPopover>
      </span>
      {/* graduation status — ONLY Sigma-launched tokens show it; external
          (other-DEX, blue-globe) tokens keep a blank placeholder square. */}
      {row.isSigma ? (
        <span className="group/grad relative inline-flex">
          <span
            className={cn(
              GRID_BADGE,
              graduated
                ? "bg-yellow-400/20 text-amber-300 ring-yellow-400/40"
                : "bg-white/[0.05] text-ink-300 ring-white/15"
            )}
          >
            <GraduationCap size={11} />
          </span>
          <DexPopover className="left-0 top-[calc(100%+6px)]">
            <TipText
              title={graduated ? "Graduated" : "Not graduated yet"}
              sub={
                graduated
                  ? "Bonded and trading on the open market."
                  : "Still filling its bonding curve."
              }
            />
          </DexPopover>
        </span>
      ) : (
        <span
          className="h-[18px] w-[18px] rounded-[3px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
          aria-hidden
        />
      )}
      {/* smart contract — the row's badge when it has one (Split, or Big Red
          when armed); light-gray placeholder square on an external pair AND
          on a legacy plain Sigma launch (no split, no Gold, no Big Red → no
          contract glyph) */}
      {c && ContractIcon ? (
        <span className="group/contract relative inline-flex">
          <span className={cn(GRID_BADGE, c.cls)}>
            <ContractIcon size={11} />
          </span>
          <DexPopover className="left-0 top-[calc(100%+6px)]">
            <TipText
              title={extras.length ? `${c.title} · ${extras.join(" · ")}` : c.title}
              // Row-aware: the Split tile prints THIS row's three shares.
              sub={contract ? badgeInfoFor(contract, badgeChainFrom(row.chain), row.features.split) : c.desc}
              width="w-64"
            />
          </DexPopover>
        </span>
      ) : (
        <span
          className="h-[18px] w-[18px] rounded-[3px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
          aria-hidden
        />
      )}
      {/* pair type — STOCK (candlestick) for an equity quote, USDC ($) for
          a stable, SOL (◎) otherwise */}
      <span className="group/pair relative inline-flex">
        <span
          className={cn(
            GRID_BADGE,
            stockPair
              ? "bg-white/[0.08] text-ink-100 ring-white/25"
              : pairUsdc
                ? "bg-blue-500/15 text-blue-300 ring-blue-400/40"
                : "bg-violet-500/15 text-violet-200 ring-violet-400/30"
          )}
        >
          {stockPair ? (
            <StockPairChip variant="glyph" size={11} />
          ) : pairUsdc ? (
            <CircleDollarSign size={11} />
          ) : (
            <span className="text-[10px] font-extrabold leading-none">◎</span>
          )}
        </span>
        <DexPopover className="right-0 top-[calc(100%+6px)]">
          <TipText
            title={stockPair ? "Pairs with a stock" : pairUsdc ? "Pairs with USDC" : "Pairs with SOL"}
            sub={
              stockPair
                ? BADGE_INFO.stockPair
                : pairUsdc
                  ? "Paired with USDC — figures shown in USD."
                  : "Paired with SOL — figures shown in USD."
            }
          />
        </DexPopover>
      </span>
      {/* ── bottom row: social / external links with rich previews ── */}
      {/* Fixture previews (followers, members, a made-up domain): only with
          the demo switch on. Off, each slot keeps its square, empty, the way
          an external token's creator slot does — the grid's shape holds. */}
      {demo ? (
        <>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`${launch.ticker} on X`}
            className={cn(GRID_LINK, "group/xsocial")}
          >
            <XGlyph size={9} />
            <span
              aria-hidden
              className="pointer-events-none absolute left-0 top-full z-40 h-3 w-60 group-hover/xsocial:pointer-events-auto"
            />
            <DexPopover className="left-0 top-[calc(100%+8px)]">
              <XPreview launch={launch} />
            </DexPopover>
          </button>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`${launch.ticker} on Telegram`}
            className={cn(GRID_LINK, "group/tg")}
          >
            <Send size={10} />
            <span
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-full z-40 h-3 w-56 -translate-x-1/2 group-hover/tg:pointer-events-auto"
            />
            <DexPopover className="left-1/2 top-[calc(100%+8px)] -translate-x-1/2">
              <TgPreview launch={launch} />
            </DexPopover>
          </button>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`${launch.ticker} website`}
            className={cn(GRID_LINK, "group/web")}
          >
            <Globe size={10} />
            <span
              aria-hidden
              className="pointer-events-none absolute right-0 top-full z-40 h-3 w-60 group-hover/web:pointer-events-auto"
            />
            <DexPopover className="right-0 top-[calc(100%+8px)]">
              <WebPreview launch={launch} />
            </DexPopover>
          </button>
        </>
      ) : (
        [0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-[18px] w-[18px] rounded-[3px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
            aria-hidden
          />
        ))
      )}
      {/* Creator profile — for tokens created on Sigma this shows the CREATOR's
          avatar + a hover card with their Sigma profile (name, bio, stats),
          like the Board cue cards. External tokens keep a placeholder. */}
      {row.isSigma ? (
        <span
          className="group/sigma relative inline-flex cursor-pointer"
          aria-label={`@${launch.creator} — token creator`}
        >
          <CreatorPfp
            handle={launch.creator}
            size={18}
            rounded="rounded-[3px]"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 top-full z-40 h-3 w-64 group-hover/sigma:pointer-events-auto"
          />
          <DexPopover className="right-0 top-[calc(100%+8px)]">
            <SigmaProfileCard
              launch={launch}
              holders={row.holders}
              graduated={row.bucket === "graduated"}
              demo={demo}
            />
          </DexPopover>
        </span>
      ) : (
        <span
          className="h-[18px] w-[18px] rounded-[3px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
          aria-hidden
        />
      )}
    </div>
  );
}

/** A compact colored % cell (green up / red down), right-aligned. */
function PctCell({ value }: { value: number | null }) {
  // A window the vendor did not report prints an em dash. "+0.0%" would
  // claim the price was FLAT over that window, which is a different fact
  // from "we have no reading" — and on a screener that difference is the
  // whole signal.
  if (value === null) {
    return (
      <span className="text-right text-[14px] font-bold tabular-nums text-ink-500">
        —
      </span>
    );
  }
  const up = value >= 0;
  return (
    <span
      className={cn(
        "text-right text-[14px] font-bold tabular-nums",
        up ? "text-green-400" : "text-rose-400"
      )}
    >
      {up ? "+" : ""}
      {value.toFixed(1)}%
    </span>
  );
}

/** Age cell — compact age + a hover tooltip with a small progress bar
 *  (age over a ~30-day scale). */
function AgeCell({ hours }: { hours: number | null }) {
  // An unindexed pair age prints an em dash. The previous sentinel was
  // Number.POSITIVE_INFINITY, which fmtAge happily rendered as the literal
  // string "Infinity" in the Age column of every such row.
  if (hours === null) {
    return (
      <div className="flex justify-end">
        <span className="text-right text-[14px] font-semibold tabular-nums text-ink-500">
          —
        </span>
      </div>
    );
  }
  const { short, long } = fmtAge(hours);
  const pct = Math.min(100, Math.max(4, (hours / (30 * 24)) * 100));
  return (
    <div className="group/age relative flex justify-end">
      <span className="text-right text-[14px] font-semibold tabular-nums text-ink-300">
        {short}
      </span>
      <div className="pointer-events-none absolute right-0 top-full z-30 mt-1 hidden w-[150px] group-hover/age:block">
        <div className="rounded-lg border border-ink-700 bg-ink-900 p-2 shadow-xl">
          <div className="mb-1 flex items-center justify-between text-[10px] text-ink-400">
            <span>Pair age</span>
            <span className="font-bold text-white">{long}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-700">
            <div
              className="h-full rounded-full bg-green-400"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── small header dropdown (Price unit / Age sort / Volume window) ── */
function HeaderDropdown<T extends string>({
  trigger,
  value,
  options,
  onSelect,
  align = "right",
}: {
  trigger: string;
  value: T;
  options: { value: T; label: string }[];
  onSelect: (v: T) => void;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <div
      ref={ref}
      className={cn(
        "relative flex w-full",
        align === "right" ? "justify-end" : "justify-start"
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={cn(
          "inline-flex items-center gap-0.5 rounded transition hover:text-white",
          open && "text-white"
        )}
      >
        {trigger}
        <ChevronDown
          size={9}
          className={cn("transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          className={cn(
            "absolute top-full z-30 mt-1 min-w-[96px] overflow-hidden rounded-lg border border-ink-700 bg-ink-900 p-1 shadow-xl",
            align === "right" ? "right-0" : "left-0"
          )}
        >
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(o.value);
                setOpen(false);
              }}
              className={cn(
                "block w-full rounded px-2 py-1 text-left text-[11px] font-bold normal-case tracking-normal transition",
                o.value === value
                  ? "bg-green-500/15 text-green-300"
                  : "text-ink-200 hover:bg-ink-800 hover:text-white"
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── second nav button — replicates the top-nav TabButton EXACTLY ── */
function TabButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "px-3 h-8 rounded-lg text-[11px] uppercase font-extrabold tracking-wider inline-flex items-center gap-1.5 transition-all duration-200 ease-out active:scale-[0.96]",
        active
          ? "bg-green-500 text-black -translate-y-[3px] scale-[1.04]"
          : "text-ink-300 hover:-translate-y-0.5 hover:text-white hover:bg-green-500/10"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

const SUBTAB_ICON: Record<DexSubTab, LucideIcon> = {
  watchlist: Star,
  newpairs: Sparkles,
  gainers: TrendingUp,
  movers: Activity,
  allpairs: List,
  thesis: Target,
};

// Round 20: BuyAmountSelector + the second-bar Instant Buy cluster were
// removed — the header ⚡ Trade Settings panel (sigma:quickbuy) is the
// single Quick Buy home; rows read that store.

/* ── FAR-LEFT CHAIN PLATE ─────────────────────────────────────────────
 *
 * The row's leading square: "this pair trades on chain X".
 *
 * ⚠️ THE BUG THIS REPLACES (2026-10-09). Both call sites rendered
 *     `src={dexChainMeta(row.chain).src ?? "/chains/solana.jpg"}`
 * and `public/chains/` only holds base · bnb · robinhood · solana. The
 * registry declares `ethereum` and `hyperevm` with `src: ""`, which
 * dexChainMeta() deliberately converts to null — so that null hit the `??`
 * and every Ethereum and HyperEVM row (LINK and PEPE are seeded on the
 * ethereum sweep) wore SOLANA'S LOGO. That is not a cosmetic miss: a reader
 * picks a chain off this tile and routes a trade with it.
 *
 * The fix is to brand NOTHING when there is no asset, rather than to brand
 * it wrong:
 *   • asset present  → the founder-uploaded plate, exactly as before
 *     (including the 2026-08-24 −7% sizing on the two bright tiles).
 *   • ethereum       → the inline currentColor EthereumChainLogo from
 *     components/wallet/ChainLogos — correct, and no binary asset needed.
 *   • anything else  → a neutral ink tile carrying the chain's INITIAL.
 *     Honest and chain-agnostic; "H" for Hyperliquid claims nothing.
 * There is no ethereum or hyperliquid image under public/chains and binary
 * assets cannot be authored here, so an asset-shaped fix is not available.
 *
 * The row still conveys the chain three other ways — data-chain, the
 * `title`, and the accessible name — so an unbranded tile costs a reader a
 * logo, never the truth.
 *
 * NOTE (standing founder decision, untouched): TokenRow.tsx:43 records "NO
 * CHAIN BADGE, BY FOUNDER DECISION (2026-08-28)" — the For You / Live Tokens
 * card style deliberately hides the chain. This plate is NOT that badge: the
 * screener has always led with a chain square (founder 2026-08-24) and this
 * change only stops it lying. Nothing here argues for a badge on TokenRow.
 */
function DexChainPlate({
  chain,
  compact,
}: {
  chain: string;
  compact?: boolean;
}) {
  const meta = dexChainMeta(chain);
  const title = `Trades on ${meta.label}`;
  // Founder 2026-08-24: the two BRIGHT tiles sit ~7% smaller (their
  // luminance reads larger at equal pixels); dark tiles keep the full slot.
  const bright = chain === "base" || chain === "robinhood";
  const sizeCls = bright
    ? compact
      ? "h-[28px] w-[28px]"
      : "h-[41px] w-[41px]"
    : "h-full w-full";
  // Matches the slot's own corner (compact 32px → md/4px, full 46px → lg/5px).
  const radiusCls = compact ? "rounded-md" : "rounded-lg";
  // Shared with the <img> below so the hover swap to the watchlist star is
  // identical whether the plate is a photo or a drawn mark.
  const baseCls =
    "pointer-events-none absolute inset-0 m-auto ring-1 ring-inset ring-white/10 transition-opacity duration-150 group-hover/chain:opacity-0";

  if (meta.src) {
    return (
      <img
        src={meta.src}
        alt={title}
        title={title}
        data-testid="dex-row-chain"
        data-chain={chain}
        className={cn(baseCls, radiusCls, "object-cover", sizeCls)}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={title}
      title={title}
      data-testid="dex-row-chain"
      data-chain={chain}
      className={cn(
        baseCls,
        radiusCls,
        // Neutral, unbranded: the surface step the rest of the row uses.
        "flex items-center justify-center bg-ink-700 text-ink-200",
        sizeCls
      )}
    >
      {chain === "ethereum" ? (
        // currentColor inline SVG — inherits text-ink-200, no asset.
        <EthereumChainLogo size={compact ? 15 : 22} />
      ) : (
        <span
          className={cn(
            "font-black uppercase leading-none",
            compact ? "text-[13px]" : "text-[17px]"
          )}
          aria-hidden
        >
          {/* meta.label for a KNOWN chain ("Hyperliquid" → H); for a chain
              outside the union dexChainMeta returns the raw key as the
              label, so this still yields a letter rather than a blank. */}
          {(meta.label || chain).slice(0, 1)}
        </span>
      )}
    </span>
  );
}

/* ── square-rounded token image (adapted from LiquiditySection PairAvatars) ── */
/** DEX-row profile graphic with hover overlays — mirrors the carousel cards:
 *  the image expands on hover and reveals a diamond count (bottom-left), a
 *  watchlist star (top-right) and a heart (bottom-right) around it. */
function DexAvatar({
  row,
  compact,
  avatarRef,
}: {
  row: DexRow;
  compact?: boolean;
  avatarRef: React.RefObject<HTMLSpanElement | null>;
}) {
  const { launch } = row;
  const src = launch.logoUrl ?? launch.imageUrl ?? null;
  const banner = launch.bannerUrl ?? null;
  // An MP4 banner needs a <video>; image + GIF ride the <img> path (GIFs
  // animate on their own). Trust the stored media type, fall back to the URL
  // extension so a raw .mp4 URL still resolves to video.
  const bannerIsVideo =
    launch.bannerMediaType === "video" || /\.(mp4|webm|mov)$/i.test(banner ?? "");
  const { h1, h2 } = handleHues(launch.creator);
  // Lazy-mount the (potentially heavy, autoplaying) banner media only while the
  // row is hovered, so the table never eagerly loads/decodes ~50 banners
  // off-screen. The CSS group-hover reveal and this state share the same
  // trigger, so they stay in lock-step.
  const [hovered, setHovered] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  // Open the (tall) preview upward when the row sits near the bottom of the
  // viewport, so it never clips below the fold. Measured once on hover-in.
  const [flipUp, setFlipUp] = useState(false);
  const showBanner = !!banner && !bannerFailed;
  const onEnter = () => {
    setHovered(true);
    const r = avatarRef.current?.getBoundingClientRect();
    if (r) setFlipUp(window.innerHeight - r.bottom < 200);
  };
  return (
    <span
      ref={avatarRef}
      onMouseEnter={onEnter}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        "group/pfp relative shrink-0",
        compact ? "h-[32px] w-[32px]" : "h-[46px] w-[46px]"
      )}
    >
      {/* Pool-pair pill — bottom-right of the token graphic (founder
          2026-10-23, beta item 18): the chain already leads the row on the
          far-left plate, so the corner names the liquidity pool's PAIRED
          asset instead; hover says what it is paired with and on which
          pool. Mounted on the un-clipped wrapper so it overlaps the corner.
          The Σ-E boost marker and the globe keep their jobs beside the
          ticker. */}
      {row.quote && <PairPill quote={row.quote} chain={row.chain} />}
      {/* Row avatar — lifts subtly on hover. */}
      <span
        className={cn(
          "flex h-full w-full items-center justify-center overflow-hidden bg-ink-900 leading-none ring-1 ring-inset ring-white/10 transition-transform duration-200 ease-out group-hover/pfp:scale-110",
          compact ? "rounded-md text-[18px]" : "rounded-lg text-[26px]"
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" aria-hidden loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <span aria-hidden className="leading-none">
            {launch.emoji}
          </span>
        )}
      </span>

      {/* Hover preview — DexScreener-style: ONLY the enlarged profile picture
          on the LEFT with the token banner attached flush to its RIGHT. No
          text, no borders — just the two graphics side-by-side. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute left-0 z-50 w-[512px] scale-95 opacity-0 overflow-hidden rounded-xl bg-ink-950 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)] transition-all duration-150 ease-out group-hover/pfp:scale-100 group-hover/pfp:opacity-100",
          flipUp
            ? "bottom-[calc(100%+8px)] origin-bottom"
            : "top-[calc(100%+8px)] origin-top"
        )}
      >
        {/* Media pair — enlarged pfp + banner, flush against each other. */}
        <span className="flex h-32">
          {/* Enlarged profile picture (left). */}
          <span className="relative h-32 w-32 shrink-0 overflow-hidden bg-ink-900">
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="absolute inset-0 flex items-center justify-center text-[56px] leading-none"
              >
                {launch.emoji}
              </span>
            )}
          </span>

          {/* Banner (right) — attached flush to the pfp. A handle-keyed
              gradient is the always-present base; the real media (MP4 →
              autoplaying muted loop <video>, image/GIF → <img>) mounts on top
              only while hovered and falls back to the gradient on load error. */}
          <span className="relative h-32 min-w-0 flex-1 overflow-hidden bg-ink-900">
            <span
              aria-hidden
              className="absolute inset-0"
              style={{
                background: `linear-gradient(135deg, hsl(${h1} 70% 42%), hsl(${h2} 72% 26%))`,
              }}
            />
            {hovered && showBanner ? (
              bannerIsVideo ? (
                <video
                  src={banner ?? undefined}
                  aria-hidden
                  autoPlay
                  muted
                  loop
                  playsInline
                  onError={() => setBannerFailed(true)}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={banner ?? undefined}
                  alt=""
                  aria-hidden
                  onError={() => setBannerFailed(true)}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )
            ) : null}
          </span>
        </span>
      </span>
    </span>
  );
}

/** A small hover popover for the DEX-row origin-marker icons. Rendered through a
 *  PORTAL to document.body so the token cell's `overflow-hidden` (used for name
 *  truncation) can't clip it; opens below the icon, flips up near the viewport
 *  bottom, and stays open while the cursor travels onto it. */
function IconHoverPopover({
  children,
  content,
  width = 224,
}: {
  children: React.ReactNode;
  content: React.ReactNode;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    placed: boolean;
  } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const openNow = () => {
    cancelClose();
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ left: r.left, top: r.bottom + 8, placed: false });
    setOpen(true);
  };
  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 90);
  };

  // Measure the popover (rendered hidden), then place it: below by default,
  // flipped above when there's no room, clamped into the viewport.
  useEffect(() => {
    if (!open || !pos || pos.placed) return;
    const wrap = wrapRef.current;
    const pop = popRef.current;
    if (!wrap || !pop) return;
    const r = wrap.getBoundingClientRect();
    const h = pop.offsetHeight;
    const w = pop.offsetWidth;
    const margin = 8;
    let top = r.bottom + 8;
    if (top + h > window.innerHeight - margin) top = r.top - 8 - h;
    top = Math.min(
      Math.max(margin, top),
      Math.max(margin, window.innerHeight - margin - h)
    );
    const left = Math.max(
      margin,
      Math.min(r.left, window.innerWidth - margin - w)
    );
    setPos((p) => (p ? { ...p, left, top, placed: true } : p));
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
      className="relative inline-flex shrink-0"
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
    >
      {children}
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.top,
              width,
              zIndex: 2147483647,
              visibility: pos.placed ? "visible" : "hidden",
            }}
            className="rounded-xl border border-ink-700 bg-ink-800 p-2.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)] backdrop-blur-md"
          >
            {content}
          </div>,
          document.body
        )}
    </span>
  );
}

/** Gold "boosted" Sigma-E marker for a DEX row + its hover popover (explains the
 *  token is Dex Boosted and shows the boost level / SOL spent + live 2× window).
 *  SINGLE ring — never wrapped in another bordered box. */
function BoostBadge({
  ticker,
  size,
  boosts,
}: {
  ticker: string;
  size: number;
  boosts: DexBoostsApi;
}) {
  const score = boosts.scoreOf(ticker);
  const sol = boosts.solSpentOf(ticker);
  // Live rate to state the spend in dollars; withheld ("—") while down.
  const { price: solUsdBoost } = useSolUsd();
  // Round 21: 2× Diamonds = Top-10 rank privilege (no countdown).
  const active = boosts.multiplierActive(ticker);
  const rank = boosts.rankOf(ticker);
  return (
    <IconHoverPopover
      width={208}
      content={
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-amber-300">
            <SigmaBadge gold size={14} title="Dex Boost" />
            Dex Boosted
          </div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-ink-300">
            Promoted up the Dex Boost leaderboard via paid boosts.
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="text-ink-400">Boost Score</span>
            <span className="font-extrabold tabular-nums text-amber-300">
              {score.toLocaleString()}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[12px]">
            <span className="text-ink-400">Boost spend</span>
            <span className="font-extrabold tabular-nums text-white">
              {solUsdBoost != null ? `$${(sol * solUsdBoost).toFixed(2)}` : "—"}
            </span>
          </div>
          {active && (
            <div className="mt-2 rounded-md bg-amber-400/10 px-2 py-1 text-center text-[11px] font-bold text-amber-200">
              Top 10{rank ? ` · #${rank}` : ""} — 2× Diamonds on buys
            </div>
          )}
        </div>
      }
    >
      <SigmaBadge gold size={size} title="Dex Boosted" />
    </IconHoverPopover>
  );
}

/** Green Sigma-E marker for a Sigma-launched token + its hover popover. */
function SigmaOriginBadge({ size }: { size: number }) {
  return (
    <IconHoverPopover
      width={232}
      content={
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-green-300">
            <SigmaBadge size={14} title="Sigma Launchpad" />
            Sigma Launchpad
          </div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-ink-300">
            Launched on Sigma Launchpad. Liquidity is locked and burned.
          </div>
        </div>
      }
    >
      <SigmaBadge size={size} title="Launched on Sigma" />
    </IconHoverPopover>
  );
}

/** Blue multi-DEX globe marker (bordered blue tile) + its hover popover. */
/** The liquidity pool's paired asset, as the token graphic's corner pill:
 *  the quote symbol (SOL · USDC · STRCX · …) in a 16px charcoal chip with a
 *  thin green hairline, hover naming the pair and the pool. */
function PairPill({
  quote,
  chain,
}: {
  quote: NonNullable<DexRow["quote"]>;
  chain: DexRow["chain"];
}) {
  const sym = quote.symbol.replace(/^W(SOL|ETH|BNB)$/i, "$1").toUpperCase();
  const pool =
    quote.dexId === "sigma"
      ? "Sigma pool"
      : quote.dexId
        ? `${quote.dexId} pool`
        : `${dexChainMeta(chain).label} pool`;
  return (
    <span className={cn(CHAIN_PILL_CORNER_CLASS, "pointer-events-auto")} data-testid="dex-pair-pill">
      <IconHoverPopover
        width={200}
        content={
          <div>
            <div className="text-[11px] font-black uppercase tracking-wide text-green-300">
              Paired with {sym}
            </div>
            <div className="mt-1.5 text-[11.5px] leading-snug text-ink-300">
              {quote.native ? `The ${sym} liquidity pool on ${pool}.` : `Buyers pay ${sym} — the ${pool}.`}
            </div>
          </div>
        }
      >
        <span
          className="inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] border border-green-400/50 bg-ink-900 px-1 text-[7.5px] font-black leading-none tracking-tight text-green-300"
          aria-label={`Paired with ${sym}`}
        >
          {sym.length > 5 ? sym.slice(0, 5) : sym}
        </span>
      </IconHoverPopover>
    </span>
  );
}

function GlobeBadge({ size }: { size: number }) {
  return (
    <IconHoverPopover
      width={224}
      content={
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-blue-300">
            <Globe size={13} strokeWidth={2.5} />
            Multi-DEX Aggregator
          </div>
          <div className="mt-1.5 text-[11.5px] leading-snug text-ink-300">
            Not launched on Sigma — aggregated from across other DEXs.
          </div>
        </div>
      }
    >
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-[3px] bg-blue-500/10 ring-1 ring-inset ring-blue-400/50"
        style={{ width: size, height: size }}
        aria-label="External / aggregated token"
      >
        <Globe
          size={Math.round(size * 0.62)}
          strokeWidth={2.5}
          className="text-blue-400"
        />
      </span>
    </IconHoverPopover>
  );
}

/** The token's origin marker in a DEX row: a Sigma-launched token shows the Σ
 *  badge (GOLD when boosted, green otherwise); an external / multi-DEX token
 *  shows the bordered blue globe, with a gold Σ marker APPENDED when boosted —
 *  so the gold Sigma-E always means "currently boosted", whatever the origin.
 *  Each marker carries its own hover popover. */
function TokenOriginMarker({
  isSigma,
  ticker,
  size,
  boosts,
}: {
  isSigma: boolean;
  ticker: string;
  size: number;
  boosts: DexBoostsApi;
}) {
  const boosted = boosts.isBoosted(ticker);
  if (isSigma) {
    return boosted ? (
      <BoostBadge ticker={ticker} size={size} boosts={boosts} />
    ) : (
      <SigmaOriginBadge size={size} />
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <GlobeBadge size={size} />
      {boosted && <BoostBadge ticker={ticker} size={size} boosts={boosts} />}
    </span>
  );
}

interface RowHandlers {
  onOpen: (entry: TerminalEntry) => void;
  onAddLiquidity?: (mint: string) => void;
  repost: (launch: FakeSigmaLaunch) => void;
  openQuote: (launch: FakeSigmaLaunch) => void;
  openReact: (launch: FakeSigmaLaunch) => void;
  pin: (item: PinnedItem) => void;
  /** False when no pinned area exists — rows then show the honest
   *  coming-soon toast instead of pinning into the void. */
  pinAvailable: boolean;
  shareViaDM: (payload: ShareDMPayload) => void;
  favorites: FavoritesApi;
  boosts: DexBoostsApi;
  rewards: ReturnType<typeof useDiamondRewards>;
  instantBuy: boolean;
  /** Quick Buy amount in DOLLARS (the shared sigma:quickbuy store). */
  buyAmountUsd: number;
  /** Shared tx layer — one hook instance owned by the table, not per-row. */
  sigma: UseSigmaApi;
  /** Active preset slippage (%) — the instant-buy min_tokens_out guard. */
  slippagePct: number;
  /** Live SOL/USD — null until the oracle answers. Execution sizing
   *  fails closed on null (never a hardcoded fallback on a money path). */
  solUsdLive: number | null;
  volWindow: VolWindow;
  compact: boolean;
  /** Narrow grid variant active (measured column < 1520px). */
  narrow: boolean;
  /** The viewer's demo switch (read once by the table) — the entry a row
   *  opens carries seeded metrics only with it on. */
  demo: boolean;
}

function DexRowItem({
  row,
  h,
}: {
  row: DexRow;
  h: RowHandlers;
}) {
  const { launch, isSigma } = row;
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(row.hearts);
  const [diamondCount, setDiamondCount] = useState(row.diamonds);
  const [pulse, setPulse] = useState(0);
  // ── TWO-TAP QUICK BUY (founder 2026-08-24, the live rooms' bolt
  // discipline): tap 1 ARMS this row — the Buy chip goes yellow with
  // the bolt + the armed glow; tap 2 fires the real buy. Auto-disarms
  // after 5s so a scrolled-past row can never fire by accident. ──
  const [buyArmed, setBuyArmed] = useState(false);
  const buyArmTimer = useRef<number | null>(null);
  const disarmBuy = useCallback(() => {
    setBuyArmed(false);
    if (buyArmTimer.current != null) {
      window.clearTimeout(buyArmTimer.current);
      buyArmTimer.current = null;
    }
  }, []);
  const armBuy = useCallback(() => {
    setBuyArmed(true);
    if (buyArmTimer.current != null) window.clearTimeout(buyArmTimer.current);
    buyArmTimer.current = window.setTimeout(() => {
      setBuyArmed(false);
      buyArmTimer.current = null;
    }, 5000);
  }, []);
  useEffect(
    () => () => {
      if (buyArmTimer.current != null) window.clearTimeout(buyArmTimer.current);
    },
    []
  );
  const starred = h.favorites.has(launch.mint);
  const starKey = `sigma:star:${launch.mint}`;
  // Dex Boost — a boosted project gets a golden glow around its whole row and
  // a gold token name. Keyed by ticker (boosts line up across DEX + rails).
  const boosted = h.boosts.isBoosted(launch.ticker);

  // Lifecycle-aware trading fee — identical model to the Quick-Trade row so the
  // shared fee popover (FeeHoverPopover) shows the exact same breakdown. Keys
  // off the row's own bucket + market cap. The row's locked split (the badge
  // resolver's `split`, joined from the TokenLaunch row) divides the tier's
  // creator leg into team / dev / holders by ratio — see fees.ts; a legacy
  // row (`split` null) prices the whole leg to the creator, and an external
  // pair has no leg at all.
  // ⚠️ isPlatformLaunch IS THE WHOLE POINT ON THIS SCREEN.
  // Every row from /api/market-tokens is an EXTERNAL pair (isSigma:false), and
  // without this flag they all resolved to Sigma's PLATFORM bonding tier: the
  // popover rendered "Trading fee 1.30% · Bonding curve · Sigma 0.50% / Creator
  // 0.50% / Liquidity 0.20% / Referral 0.10%" and "Auto-switches to the DEX fee
  // when $X graduates" — on a Base or Ethereum pair Sigma never launched. There
  // is no curve to be on, no creator to pay, and nothing to graduate.
  const tradeFee = getTokenTradeFees(
    {
      bucket: row.bucket,
      marketCapUsd: row.marketCapUsd,
      chain: toFeeChain(row.chain),
      isPlatformLaunch: row.isSigma,
    },
    { hasReferrer: true, split: row.features.split }
  );

  // Heart → reward (flutters a heart, bursts diamonds, flies +1 to the footer
  // counter). Fired from the Social heart OR the avatar-hover heart; the float
  // originates from whichever element was clicked.
  const fireHeart = (originEl: HTMLElement | null) => {
    if (hearted) return; // one diamond per token (heart stays lit)
    setHearted(true);
    setHeartCount((c) => c + 1);
    setDiamondCount((c) => c + 1);
    setPulse((p) => p + 1);
    const heartRect =
      (originEl ?? heartBtnRef.current)?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = avatarRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      h.rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1, glyph: "heart" });
  };
  const onHeart = (e: React.MouseEvent) => {
    e.stopPropagation();
    fireHeart(e.currentTarget as HTMLElement);
  };

  // Star → toggles the watchlist (always). A diamond reward only fires when
  // ADDING to the watchlist (toggle returns true); removing earns nothing.
  // Still rate-limited to 1h/token so re-adds can't be farmed.
  const fireStar = (originEl: HTMLElement | null) => {
    const added = h.favorites.toggle(launch.mint);
    if (!added) return;
    if (onCooldown(starKey)) return;
    stamp(starKey);
    setDiamondCount((c) => c + 1);
    setPulse((p) => p + 1);
    const heartRect = originEl?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = avatarRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      h.rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1, glyph: "star" });
  };
  const onStar = (e: React.MouseEvent) => {
    e.stopPropagation();
    fireStar(e.currentTarget as HTMLElement);
  };

  const onBuy = (e: React.MouseEvent) => {
    e.stopPropagation();
    {
      // TAP 1 arms; only an ARMED tap spends (the live rooms' bolt
      // contract — founder 2026-08-24). UNCONDITIONAL: the two-tap arm
      // IS the confirmation step, so the header Instant-Buy gate no
      // longer applies to this button (it used to fall through to
      // opening the token view, which read as "the button is broken");
      // opening the token stays on the ROW click.
      if (!buyArmed) {
        armBuy();
        return;
      }
      disarmBuy();
      // Quick buy at the selected preset size. The buy earns Diamonds,
      // DOUBLED while this token's Dex Boost 2× window is live; the
      // reward explodes from the Buy button and flies to the row's ◆
      // chip, the creator, and the footer counter.
      const amount = h.boosts.multiplierActive(launch.ticker) ? 2 : 1;
      const heartRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
      const creatorRect = avatarRef.current?.getBoundingClientRect() ?? null;
      const fireReward = () => {
        h.rewards?.rewardFromHeart({
          heartRect,
          diamondRect,
          creatorRect,
          amount,
          // "none": a PURCHASE — the provider's own contract (a ♥/★
          // over a buy would claim an action the user didn't take).
          glyph: "none",
        });
        // The row's own ◆ figure joins the flight (the star path's
        // exact bump) — the creator's count visibly gains the reward.
        setDiamondCount((c) => c + amount);
        setPulse((p) => p + 1);
        // eslint-disable-next-line no-console
        console.info(
          "[Sigma DEX] Quick buy:",
          launch.ticker,
          `$${h.buyAmountUsd}`,
          `+${amount} diamonds`
        );
      };
      // ── CHAIN FIRST, AND OUT LOUD ──
      // This used the PublicKey parse below as its chain gate: an 0x mint threw,
      // landed in the FIXTURE branch, and fired the purchase reward — animating
      // a buy that never happened. The parse is a base58 parser, not a chain
      // check, so the question is asked before it and by name.
      const chainBlock = solanaTradeBlock(launch.mint, launch.ticker);
      if (chainBlock?.reason === "evm") {
        flashItemToast(chainBlock.message);
        return;
      }
      // Every other block is final too. Screener rows are real market tokens
      // whose mint is `${chain}:${tokenAddress}` (dexScreenerData), so they
      // answer "not-an-address" — they used to fall through to the old fixture
      // branch and fire the purchase reward for a buy that never happened.
      if (chainBlock) {
        flashItemToast(chainBlock.message);
        return;
      }
      // REAL launch + configured program → on-chain buy at the preset
      // amount, with the active preset's slippage passed through as the
      // min_tokens_out guard; the reward fires only after the tx confirms.
      const usdIn = h.buyAmountUsd;
      let mintPk: PublicKey | null = null;
      try {
        mintPk = new PublicKey(launch.mint);
      } catch {
        mintPk = null;
      }
      if (mintPk && h.sigma.configured && Number.isFinite(usdIn) && usdIn > 0) {
        // USD-first: the stored amount is DOLLARS — sizing the on-chain
        // buy needs the LIVE rate. No rate ⇒ no trade, said plainly
        // (never a hardcoded fallback on a money path).
        if (h.solUsdLive == null) {
          flashItemToast("Live price unavailable — try again in a moment.");
          return;
        }
        const solIn = usdIn / h.solUsdLive;
        const mint = mintPk;
        void (async () => {
          // Connect if needed, then CONTINUE into the buy — returning here
          // consumed the click (wallet connected, nothing bought) and the
          // user had to press Buy again with no hint why.
          if (!h.sigma.ready) {
            await h.sigma.connect();
            if (!h.sigma.ready) {
              flashItemToast("Connect your wallet to quick-buy");
              return;
            }
          }
          const quote = await h.sigma.quoteBuy(mint, solIn);
          await h.sigma.buy(mint, solIn, {
            minTokensOut: applySlippage(quote, h.slippagePct),
          });
          fireReward();
        })().catch((err) => {
          console.error("[Sigma DEX] Quick buy failed:", launch.ticker, err);
          // Failures were console-only — the row just sat there. Surface
          // them in the house bottom-center toast like every other row action.
          flashItemToast(
            err instanceof Error && err.message
              ? `Quick buy failed — ${err.message}`
              : `Quick buy failed for $${launch.ticker}`
          );
        });
      } else if (mintPk) {
        // A REAL on-chain mint the quick buy can't actually place — the
        // program env vars are missing, or the preset amount is unusable.
        // Firing the reward here animated a purchase that never happened;
        // say why instead.
        flashItemToast(
          h.sigma.configured
            ? `Set a Quick Buy amount to buy $${launch.ticker}`
            : "Quick buy unavailable — the launchpad isn’t configured here"
        );
      } else {
        // Passed the base58 check but is not a 32-byte key — still not a mint
        // this path can buy. No fixture row reaches this table any more, so
        // there is no demo animation to play; say so instead.
        flashItemToast(`$${launch.ticker} has no tradable mint address — nothing was charged.`);
      }
    }
  };

  // Measured for the selected window; null = the vendor did not report it.
  const volForWindow = volumeForWindow(row, h.volWindow);

  return (
    <div
      role="button"
      tabIndex={0}
      // The row knows its origin (a joined TokenLaunch row); the entry
      // carries it so the ticket never has to guess from the mint's shape.
      onClick={() => h.onOpen({ ...terminalEntryFromLaunch(launch, h.demo, row.bucket), isSigma: row.isSigma })}
      className={cn(
        // Boosted rows are NOT outlined — the boost is signalled by the gold
        // Sigma-E marker + the gold, gently-pulsing token name, not a border.
        "group/row relative cursor-pointer rounded-xl border border-white/[0.06] bg-ink-800 px-3 transition-all duration-200 ease-out hover:z-30 hover:-translate-y-0.5 hover:border-white/15 hover:bg-ink-700/70 hover:shadow-[0_16px_34px_-16px_rgba(0,0,0,0.8),0_0_0_1px_rgba(74,222,128,0.12)]",
        h.compact ? "py-1" : "py-1.5"
      )}
    >
      <div className={dexGridClass(h.compact, h.narrow)}>
        {/* Token cell — comfortable: big rank-star + 2 lines; compact: rank
            number OUTSIDE a small star + small logo + a single line. */}
        {h.compact ? (
          <div className="flex min-w-0 items-center gap-1.5">
            {/* ── FAR-LEFT SQUARE (founder 2026-08-24): chain icon at rest,
                avatar-sized, so the row leads with two squares (chain ·
                token); the watchlist ☆ swaps in on row hover — same
                toggle, same diamond earn.
                The plate itself is DexChainPlate (see its header): chains
                with no uploaded asset render an unbranded mark rather than
                borrowing Solana's logo, which is what used to happen. ── */}
            <span className="group/chain relative h-[32px] w-[32px] shrink-0">
              <DexChainPlate chain={row.chain} compact />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover/chain:pointer-events-auto group-hover/chain:opacity-100">
                <button
                  type="button"
                  onClick={onStar}
                  onMouseDown={(e) => e.stopPropagation()}
                  aria-pressed={starred}
                  aria-label={starred ? "Remove from watchlist" : "Add to watchlist — earns a diamond"}
                  title={starred ? "In your watchlist" : "Star + earn a diamond"}
                  className="shrink-0 transition active:scale-90"
                >
                  <Star
                    size={18}
                    strokeWidth={1.75}
                    fill={starred ? "currentColor" : "none"}
                    className={cn(
                      "transition-colors",
                      starred
                        ? "text-yellow-300"
                        : "text-ink-600 hover:text-yellow-300/70"
                    )}
                  />
                </button>
              </span>
            </span>
            <DexAvatar row={row} compact avatarRef={avatarRef} />
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              {/* When boosted, ALL the identity text (ticker · name · tagline)
                  goes gold + gently pulses; the Sigma-E marker sits between. */}
              <span
                className={cn(
                  "shrink-0 text-[13px] font-extrabold leading-none",
                  boosted ? "text-amber-300 animate-boost-name" : "text-white"
                )}
              >
                {launch.ticker}
              </span>
              <TokenOriginMarker
                isSigma={isSigma}
                ticker={launch.ticker}
                size={18}
                boosts={h.boosts}
              />
              {/* NAME — never truncated */}
              <span
                className={cn(
                  "shrink-0 whitespace-nowrap text-[12px] font-semibold leading-none",
                  boosted ? "text-amber-300 animate-boost-name" : "text-ink-200"
                )}
              >
                {launch.name}
              </span>
              {/* tagline — truncates instead */}
              <span
                className={cn(
                  "min-w-0 truncate text-[11px] leading-none",
                  boosted ? "text-amber-300/80 animate-boost-name" : "text-ink-500"
                )}
              >
                {launch.tagline}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {/* ── FAR-LEFT SQUARE (founder 2026-08-24): at rest the CHAIN
                icon, avatar-sized, so the row leads with two square
                graphics side-by-side (chain · token). Hovering the row
                swaps in the watchlist RankStar — same component, same
                rank digit, same diamond flight — in the same square.
                The plate itself is DexChainPlate (see its header): chains
                with no uploaded asset render an unbranded mark rather than
                borrowing Solana's logo, which is what used to happen. ── */}
            <span className="group/chain relative h-[46px] w-[46px] shrink-0">
              <DexChainPlate chain={row.chain} />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover/chain:pointer-events-auto group-hover/chain:opacity-100">
                <RankStar starred={starred} onActivate={onStar} />
              </span>
            </span>
            <DexAvatar row={row} avatarRef={avatarRef} />
            <div className="min-w-0 overflow-hidden">
              <div className="flex items-center gap-1.5 text-[15px] font-extrabold leading-tight text-white">
                <span
                  className={cn(
                    "shrink-0",
                    boosted && "text-amber-300 animate-boost-name"
                  )}
                >
                  {launch.ticker}
                </span>
                <TokenOriginMarker
                  isSigma={isSigma}
                  ticker={launch.ticker}
                  size={18}
                  boosts={h.boosts}
                />
              </div>
              {/* NAME (never truncated) + tagline (truncates) */}
              <div className="mt-0.5 flex items-baseline gap-1.5 leading-tight">
                <span
                  className={cn(
                    "shrink-0 whitespace-nowrap text-[12px] font-semibold",
                    boosted ? "text-amber-300 animate-boost-name" : "text-ink-200"
                  )}
                >
                  {launch.name}
                </span>
                <span
                  className={cn(
                    "min-w-0 truncate text-[11px]",
                    boosted ? "text-amber-300/80 animate-boost-name" : "text-ink-500"
                  )}
                >
                  {launch.tagline}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* contract + social icon grid (4×2 comfortable / 1 row compact) */}
        <RowIconGrid row={row} compact={h.compact} volWindow={h.volWindow} demo={h.demo} />

        {/* Market Cap — blue, DexScreener-style headline metric (now leads) */}
        <span className="text-right text-[15px] font-bold tabular-nums text-sky-300">
          {fmtUsd(row.marketCapUsd)}
        </span>
        {/* Price — USDC or SOL per the header dropdown */}
        <span className="text-right text-[15px] font-bold tabular-nums text-white">
          {fmtPrice(row.priceUsd)}
        </span>
        {/* Age (hover → progress bar) */}
        <AgeCell hours={row.ageHours} />
        {/* 5m / 1h / 6h / 24h performance */}
        <PctCell value={row.change5m} />
        <PctCell value={row.change1h} />
        <PctCell value={row.change6h} />
        <PctCell value={row.change24h} />
        {/* Liquidity — leads the pair, RIGHT-aligned so the B/M/K line up in a
            clean vertical column. */}
        <span className="text-right text-[15px] font-bold tabular-nums text-ink-100">
          {fmtUsd(row.liquidityUsd)}
        </span>
        {/* Liquidity teardrop — its OWN fixed column (Sigma pools only) so it
            forms a clean vertical line; reserved blank slot on external rows. */}
        {isSigma ? (
          <div className="flex justify-center">
            <span className="group/teardrop relative inline-flex">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  h.onAddLiquidity?.(launch.mint);
                }}
                aria-label="Add Liquidity"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/40 transition hover:bg-sky-500/25 hover:text-sky-200 hover:ring-sky-400/70 active:scale-95"
              >
                <Droplet size={13} fill="currentColor" strokeWidth={1.5} />
              </button>
              {/* hover bridge — lets the cursor cross the gap to the popover so
                  it stays open while hovering the icon OR the card itself. */}
              <span
                aria-hidden
                className="pointer-events-none absolute left-1/2 top-full z-40 h-3 w-56 -translate-x-1/2 group-hover/teardrop:pointer-events-auto"
              />
              <DexPopover className="left-1/2 top-[calc(100%+8px)] w-56 -translate-x-1/2">
                <div className="p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/30">
                      <Droplet size={15} fill="currentColor" strokeWidth={1.5} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] font-extrabold leading-none text-white">
                        Add Liquidity
                      </div>
                      <div className="mt-0.5 text-[10px] leading-none text-ink-400">
                        ${launch.ticker} pool
                      </div>
                    </div>
                  </div>
                  <p className="mt-2.5 text-[10.5px] leading-snug text-ink-300">
                    Provide liquidity to the ${launch.ticker} pool and earn a
                    share of every trade.
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      h.onAddLiquidity?.(launch.mint);
                    }}
                    className="relative z-10 mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-[12px] font-extrabold text-black shadow-[0_4px_14px_-4px_rgba(56,189,248,0.7)] transition-all duration-150 hover:bg-sky-400 active:scale-[0.98]"
                  >
                    <Droplet size={13} fill="currentColor" strokeWidth={1.5} />
                    Add Liquidity
                  </button>
                </div>
              </DexPopover>
            </span>
          </div>
        ) : (
          <span aria-hidden />
        )}
        {/* Volume (selected window) — LEFT-aligned so the teardrop column sits
            centered between the right-aligned Liquidity number and this one. */}
        <span className="text-left text-[15px] font-bold tabular-nums text-ink-100">
          {volForWindow === null ? "—" : fmtUsd(volForWindow)}
        </span>

        {/* Social / Actions — fixed sub-grid, column-aligned across rows.
            Order: heart · diamond · buy⚡ · 3-dot. */}
        <div className={ACTION_GRID} onClick={(e) => e.stopPropagation()}>
          {/* Heart */}
          <button
            type="button"
            ref={heartBtnRef}
            onClick={onHeart}
            aria-pressed={hearted}
            aria-label={`Heart $${launch.ticker}`}
            className={cn(
              "inline-flex w-full items-center justify-center gap-1 text-[13px] font-extrabold tabular-nums transition-all duration-150 active:scale-90",
              hearted ? "text-rose-300" : "text-rose-400 hover:text-rose-300"
            )}
          >
            <Heart
              size={15}
              fill="currentColor"
              strokeWidth={0}
              className={cn("transition-transform", hearted && "scale-110")}
            />
            <span key={heartCount} className="sigma-count-pop">
              {fmtCompact(heartCount)}
            </span>
          </button>

          {/* Diamond count — clean icon + green number (no chip). */}
          <span
            ref={diamondChipRef}
            className="relative flex w-full items-center justify-center gap-1 text-[13px] font-extrabold tabular-nums text-green-300"
            title={`${diamondCount.toLocaleString()} diamond reward points`}
          >
            <DiamondGlyph size={14} glow />
            <span key={diamondCount} className="sigma-count-pop">
              {fmtCompact(diamondCount)}
            </span>
            {pulse > 0 && (
              <span
                key={`pulse-${pulse}`}
                aria-hidden
                className="sigma-bond-reward pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 text-[11px] font-extrabold text-green-300"
                style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
              >
                +1
              </span>
            )}
          </span>

          {/* Buy ⚡ — Instant Buy ON = quick buy; OFF = open token modal.
              Wrapped in the shared FeeHoverPopover so hovering the button
              reveals the exact same lifecycle-aware fee breakdown the
              Quick-Trade Fast-Buy button shows. The wrapper fills the grid
              cell so the button keeps its full width. */}
          <FeeHoverPopover
            ticker={launch.ticker}
            tradeFee={tradeFee}
            className="block w-full"
          >
            <button
              type="button"
              onClick={onBuy}
              aria-pressed={buyArmed}
              data-armed={buyArmed ? "true" : "false"}
              title={
                buyArmed
                  ? `Confirm — the next tap spends $${h.buyAmountUsd} on $${launch.ticker}`
                  : `Quick buy $${h.buyAmountUsd} of $${launch.ticker} — the first tap arms`
              }
              className={cn(
                // Idle: the plain green Buy chip, NO bolt (founder
                // 2026-08-24). Armed: same shape, quick-buy yellow +
                // the live rooms' armed glow, bolt shown.
                "inline-flex w-full items-center justify-center gap-1 rounded-md px-1 py-1 text-[11px] font-extrabold text-black transition active:scale-95",
                buyArmed
                  ? "bg-yellow-400 hover:bg-yellow-300"
                  : "bg-green-500 hover:bg-green-400"
              )}
              style={
                buyArmed
                  ? {
                      // The live-room bolt's exact armed-yellow glow.
                      boxShadow:
                        "0 0 18px rgba(250, 204, 21, 0.95), 0 0 40px rgba(250, 204, 21, 0.6)",
                    }
                  : undefined
              }
            >
              {buyArmed && <Zap size={12} fill="currentColor" strokeWidth={0} />}
              Buy
            </button>
          </FeeHoverPopover>

          {/* Round 24 — THE standard ⋮ (exact six, exact order). Pin to
              Live Room rides the row's REAL pin flow (usePinnedItems);
              Video Overlay stubs until an external overlay launcher
              exists. Old per-surface list (Repost/Quote/React/DM) is
              superseded — Repost→Post, React→React with Video. */}
          <ItemActionsMenu
            label={`$${launch.ticker}`}
            actions={standardItemActions({
              // Sigma rows only: Post / Quote Post write a token Q-card, and
              // POST /api/posts refuses (LAUNCH_NOT_FOUND) any mint without a
              // TokenLaunch row — every /api/market-tokens row is an external
              // pair (isSigma:false) that never has one. Omitted handler =
              // the item is left out, not shown dead.
              onPost: isSigma ? () => h.repost(launch) : undefined,
              onQuotePost: isSigma ? () => h.openQuote(launch) : undefined,
              onSendDM: () =>
                h.shareViaDM({
                  title: `$${launch.ticker}`,
                  subtitle: `${launch.name} · MC ${fmtUsd(row.marketCapUsd)}`,
                  emoji: launch.emoji,
                  message: `Check out $${launch.ticker} on Sigma DEX`,
                }),
              onPinLiveRoom: () =>
                h.pinAvailable
                  ? h.pin({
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
              onReactVideo: () => h.openReact(launch),
            })}
          />
        </div>
      </div>
    </div>
  );
}

/* ── table filters (Market Cap / Volume / Liquidity ranges + Sigma-only) ── */
type DexFilters = {
  mcapMin: string;
  mcapMax: string;
  volMin: string;
  volMax: string;
  liqMin: string;
  liqMax: string;
  sigmaOnly: boolean;
};
const EMPTY_FILTERS: DexFilters = {
  mcapMin: "",
  mcapMax: "",
  volMin: "",
  volMax: "",
  liqMin: "",
  liqMax: "",
  sigmaOnly: false,
};

/**
 * The baseline guard a first-time visitor sees (founder 2026-08-28): a $3K
 * minimum market cap.
 *
 * ⚠️ IT LIVES HERE, IN THE FILTER PANEL, AND NOT IN INGESTION — and that
 * placement is the whole point of the instruction it implements. The ask
 * was for a guard "users can adjust or remove in their own filters". A
 * floor applied during ingestion cannot be adjusted or removed by anyone:
 * a row we never store is not a row a filter can bring back. As a filter
 * default it is visible in the panel, editable to any value, and cleared
 * in one click — which is what was actually described.
 *
 * It excludes nothing today. The smallest cap on the board is wif at
 * $3,029, so this is a floor waiting for the market to fall below it
 * rather than one currently trimming the list. Worth knowing because the
 * rows it will eventually catch are fresh bonds — the same rows the
 * liquidity floor was removed to protect — and here that is recoverable
 * by clearing the filter instead of permanent.
 */
const BASELINE_FILTERS: DexFilters = { ...EMPTY_FILTERS, mcapMin: "3K" };

/* ── saved-filters persistence (localStorage) ── */
const SAVED_FILTERS_KEY = "sigma:dex:savedFilters";
/** Read persisted filters.
 *
 *  NOTHING SAVED and EXPLICITLY CLEARED are different states, and the
 *  distinction is what lets the baseline be both a default and removable:
 *   • no stored key at all  -> a first-time visitor, so apply the baseline
 *   • a stored payload      -> the user has touched the panel; spread it
 *                              over EMPTY so a cleared mcapMin STAYS
 *                              cleared instead of being re-imposed on
 *                              every reload.
 *  Storage unavailable (private mode, blocked) is treated as "unknown",
 *  not as "cleared", so the guard still applies. */
function loadSavedFilters(): DexFilters {
  if (typeof window === "undefined") return BASELINE_FILTERS;
  try {
    const raw = window.localStorage.getItem(SAVED_FILTERS_KEY);
    if (!raw) return BASELINE_FILTERS;
    return { ...EMPTY_FILTERS, ...(JSON.parse(raw) as Partial<DexFilters>) };
  } catch {
    return BASELINE_FILTERS;
  }
}
/** Persist the given filters (no-op on the server / when storage is blocked). */
function persistFilters(f: DexFilters): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SAVED_FILTERS_KEY, JSON.stringify(f));
  } catch {
    /* storage full / disabled — saving is best-effort */
  }
}

/** Parse "1.5m" / "500k" / "2b" / "1000" / "$1,000,000" → number (null if blank/invalid). */
function parseAbbrev(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/[$,\s]/g, "");
  if (!t) return null;
  const m = t.match(/^(\d*\.?\d+)([kmb])?$/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  if (m[2] === "k") v *= 1e3;
  else if (m[2] === "m") v *= 1e6;
  else if (m[2] === "b") v *= 1e9;
  return Number.isFinite(v) ? v : null;
}
function filtersActive(f: DexFilters): boolean {
  return (
    !!f.mcapMin ||
    !!f.mcapMax ||
    !!f.volMin ||
    !!f.volMax ||
    !!f.liqMin ||
    !!f.liqMax ||
    f.sigmaOnly
  );
}
/** Apply the active filters to a row list (the actual filtering logic). */
function applyFilters(rows: DexRow[], f: DexFilters): DexRow[] {
  const mcMin = parseAbbrev(f.mcapMin);
  const mcMax = parseAbbrev(f.mcapMax);
  const vMin = parseAbbrev(f.volMin);
  const vMax = parseAbbrev(f.volMax);
  const lMin = parseAbbrev(f.liqMin);
  const lMax = parseAbbrev(f.liqMax);
  return rows.filter((r) => {
    if (mcMin != null && r.marketCapUsd < mcMin) return false;
    if (mcMax != null && r.marketCapUsd > mcMax) return false;
    if (vMin != null && r.volumeUsd24h < vMin) return false;
    if (vMax != null && r.volumeUsd24h > vMax) return false;
    if (lMin != null && r.liquidityUsd < lMin) return false;
    if (lMax != null && r.liquidityUsd > lMax) return false;
    if (f.sigmaOnly && !r.isSigma) return false;
    return true;
  });
}

/* ── Time Range selector — a segmented control (5m / 1h / 6h / 24h) that
   drives the Volume column + the second-nav Volume/TXNS totals. ── */
function TimeRangeSelector({
  value,
  onChange,
  options,
}: {
  value: VolWindow;
  onChange: (v: VolWindow) => void;
  /** The windows on offer — 5m · 1h · 6h · 24h, all measured. */
  options: VolWindow[];
}) {
  return (
    <div
      role="group"
      aria-label="Time range"
      title="Time range — drives the Volume column and the Volume / TXNS totals"
      className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-xl border border-ink-700 bg-ink-800 p-1"
    >
      {options.map((w) => {
        const active = value === w;
        return (
          <button
            key={w}
            type="button"
            onClick={() => onChange(w)}
            aria-pressed={active}
            className={cn(
              "h-8 rounded-lg px-2.5 text-[12px] font-bold tabular-nums transition",
              active
                ? "bg-green-500 text-black"
                : "text-ink-300 hover:bg-white/5 hover:text-white"
            )}
          >
            {w}
          </button>
        );
      })}
    </div>
  );
}

/* ── second-nav stat bubble (e.g. "6h Volume" / "6h TXNS") — a compact
   rounded pill sized to match the Liquidity / Instant Buy controls (h-10). ── */
function NavStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="inline-flex h-10 w-[150px] shrink-0 flex-col items-center justify-center rounded-xl border border-ink-700 bg-ink-800 leading-none">
      <span className="text-[9px] font-bold uppercase tracking-wider text-ink-500">
        {label}
      </span>
      <span className="mt-0.5 text-[15px] font-extrabold tabular-nums text-white">
        {value}
      </span>
    </div>
  );
}

/* ── comfortable ⇄ compact layout toggle ── */
function LayoutToggle({
  compact,
  onToggle,
}: {
  compact: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={compact}
      aria-label={compact ? "Comfortable rows" : "Compact rows"}
      title={compact ? "Switch to comfortable rows" : "Switch to compact rows"}
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-ink-700 bg-ink-800 text-ink-200 transition hover:-translate-y-0.5 hover:border-white/25 hover:text-white active:scale-[0.96]"
    >
      {/* simple two-line (comfortable) vs one-line (compact) glyph that
          mirrors the current row style and flips on toggle. */}
      <svg width={18} height={18} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        {compact ? (
          <rect x="3" y="10.5" width="18" height="3" rx="1.5" />
        ) : (
          <>
            <rect x="3" y="7" width="18" height="3" rx="1.5" />
            <rect x="3" y="14" width="18" height="3" rx="1.5" />
          </>
        )}
      </svg>
    </button>
  );
}

/* ── filter menu — Market Cap / Volume / Liquidity ranges + Sigma-only ── */
function FilterRangeRow({
  label,
  hint,
  minVal,
  maxVal,
  onMin,
  onMax,
}: {
  label: string;
  hint: string;
  minVal: string;
  maxVal: string;
  onMin: (v: string) => void;
  onMax: (v: string) => void;
}) {
  const inputCls =
    "h-8 w-full min-w-0 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] tabular-nums text-white placeholder:text-ink-500 transition focus:border-green-400/50 focus:outline-none";
  return (
    <div className="mb-2.5">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-ink-300">
          {label}
        </span>
        <span className="text-[9.5px] text-ink-600">{hint}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          value={minVal}
          onChange={(e) => onMin(e.target.value)}
          placeholder="Min"
          inputMode="decimal"
          className={inputCls}
        />
        <span className="text-ink-600">–</span>
        <input
          value={maxVal}
          onChange={(e) => onMax(e.target.value)}
          placeholder="Max"
          inputMode="decimal"
          className={inputCls}
        />
      </div>
    </div>
  );
}

function DexFilterMenu({
  filters,
  onChange,
}: {
  filters: DexFilters;
  onChange: (f: DexFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const [saved, setSaved] = useState(false);
  const active = filtersActive(filters);
  const set = (patch: Partial<DexFilters>) => {
    setSaved(false);
    onChange({ ...filters, ...patch });
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-bold transition active:scale-[0.97]",
          open || active
            ? "border-green-400/55 bg-ink-800 text-white"
            : "border-ink-700 bg-ink-800 text-ink-200 hover:border-white/25 hover:text-white"
        )}
      >
        <span className="relative inline-flex">
          <SlidersHorizontal size={14} />
          {active && (
            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-green-400" />
          )}
        </span>
        Filter
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Filter tokens"
          className="absolute left-0 top-[calc(100%+8px)] z-50 w-[300px] rounded-2xl border border-ink-700 bg-ink-900 p-3.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)]"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[12.5px] font-extrabold text-white">Filters</span>
            {active && (
              <button
                type="button"
                onClick={() => {
                  onChange(EMPTY_FILTERS);
                  // PERSIST THE CLEAR, don't just apply it.
                  //
                  // Clearing used to be session-only — persistence happened
                  // solely through the separate "Save Filters" button. That
                  // was harmless while the default was empty: clearing an
                  // empty default changes nothing on reload.
                  //
                  // It stops being harmless now that a $3K market-cap
                  // baseline ships on first visit. Without this write, a
                  // user who clears the guard gets it back on every reload
                  // unless they also happen to press Save — so the guard
                  // would be effectively unremovable, which is the one
                  // thing it was required not to be.
                  persistFilters(EMPTY_FILTERS);
                }}
                className="text-[11px] font-bold text-ink-400 transition hover:text-white"
              >
                Clear all
              </button>
            )}
          </div>
          <FilterRangeRow
            label="Market Cap"
            hint="e.g. 1M – 500M"
            minVal={filters.mcapMin}
            maxVal={filters.mcapMax}
            onMin={(v) => set({ mcapMin: v })}
            onMax={(v) => set({ mcapMax: v })}
          />
          <FilterRangeRow
            label="Volume (24h)"
            hint="e.g. 100K – 50M"
            minVal={filters.volMin}
            maxVal={filters.volMax}
            onMin={(v) => set({ volMin: v })}
            onMax={(v) => set({ volMax: v })}
          />
          <FilterRangeRow
            label="Liquidity"
            hint="e.g. 50K – 10M"
            minVal={filters.liqMin}
            maxVal={filters.liqMax}
            onMin={(v) => set({ liqMin: v })}
            onMax={(v) => set({ liqMax: v })}
          />
          <button
            type="button"
            onClick={() => set({ sigmaOnly: !filters.sigmaOnly })}
            className="mt-1 flex w-full items-center justify-between rounded-lg px-1 py-1.5 text-left transition hover:bg-white/[0.03]"
          >
            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink-100">
              <SigmaBadge size={13} />
              Sigma launches only
            </span>
            <span
              className={cn(
                "relative h-4 w-7 rounded-full transition",
                filters.sigmaOnly ? "bg-green-500" : "bg-ink-700"
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all",
                  filters.sigmaOnly ? "left-3.5" : "left-0.5"
                )}
              />
            </span>
          </button>
          {/* Save Filters — persists the current filter set to localStorage so
              it survives reloads + restores on the next visit. */}
          <button
            type="button"
            onClick={() => {
              persistFilters(filters);
              setSaved(true);
            }}
            className={cn(
              "mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-bold transition active:scale-[0.98]",
              saved
                ? "border-green-400/55 bg-green-500/15 text-green-300"
                : "border-green-400/40 bg-green-500/10 text-green-300 hover:border-green-400/70 hover:bg-green-500/20"
            )}
          >
            {saved ? (
              <>
                <Check size={14} />
                Filters saved
              </>
            ) : (
              <>
                <Save size={14} />
                Save Filters
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}

export function DexScreener({
  onOpen,
  onAddLiquidity,
  onOpenLiquidity,
  searchQuery = "",
}: {
  onOpen: (entry: TerminalEntry) => void;
  onAddLiquidity?: (mint: string) => void;
  /** Opens the Liquidity Pools view (the second-nav water-drop quick link). */
  onOpenLiquidity?: () => void;
  /** Live query from the context-aware top search bar — filters this table. */
  searchQuery?: string;
}) {
  const [sub, setSub] = useState<DexSubTab>("allpairs");
  const [volWindow, setVolWindow] = useState<VolWindow>("24h");
  const [ageSort, setAgeSort] = useState<AgeSort>("default");
  // Compact (one-line) is the default view when the DEX tab loads; users can
  // switch to the comfortable two-line layout via the toggle.
  const [compact, setCompact] = useState(true);
  // The nav-bar overlay that carries the Liquidity-pools button spans the bar,
  // but the rows it must line up with live inside the table scroller — which is
  // narrower by exactly the vertical scrollbar. With three minmax(_,fr) columns
  // that difference redistributes and pushes the button off the teardrop
  // column (measured -4.45px at a 1920 viewport, 0 at 1680 where the table is
  // at min-width and the columns are fixed px). Scrollbar width is OS- and
  // browser-dependent, so it is measured rather than assumed.
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollbarPx, setScrollbarPx] = useState(0);
  // The overlay sits OUTSIDE the scroller (it has to — the button belongs on
  // the nav row's eye-line, and anything inside the scroller gets clipped
  // there). So when the table scrolls sideways the rows move and the button
  // would not: measured -180px off after a 180px scroll. Mirroring scrollLeft
  // keeps it locked to its column through the scroll.
  const [tableScrollLeft, setTableScrollLeft] = useState(0);
  // Measured column width drives the narrow grid variant — see DEX_GRID_NARROW.
  const [tableW, setTableW] = useState(0);
  useLayoutEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const sync = () => {
      setScrollbarPx(el.offsetWidth - el.clientWidth);
      setTableScrollLeft(el.scrollLeft);
      setTableW(el.clientWidth);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    el.addEventListener("scroll", sync, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", sync);
    };
  }, []);
  // Narrow templates whenever the measured column can't hold the full
  // 1520px compact floor (13" MacBooks, dock-open Terminals). tableW===0
  // (pre-measure) keeps the full template to avoid a narrow flash at 1920.
  const narrow = tableW > 0 && tableW < 1520;
  // Teardrop-overlay guard: the overlay button tracks its table column via
  // translateX, so with the table scrolled it can slide LEFT into the nav
  // row's own controls (the 13" report: "the liquidity icon overlays the
  // navigation"). Hide it whenever its measured x would cross the sub-tab
  // strip; it reappears as the column scrolls back under the empty band.
  const liqBtnRef = useRef<HTMLButtonElement | null>(null);
  const subTabsRef = useRef<HTMLDivElement | null>(null);
  const [liqHidden, setLiqHidden] = useState(false);
  useLayoutEffect(() => {
    const btn = liqBtnRef.current;
    const tabs = subTabsRef.current;
    if (!btn || !tabs) return;
    const b = btn.getBoundingClientRect();
    const t = tabs.getBoundingClientRect();
    setLiqHidden(b.width > 0 && b.left < t.right + 8);
  }, [tableScrollLeft, tableW, narrow, compact]);
  const [filters, setFilters] = useState<DexFilters>(EMPTY_FILTERS);
  // Restore persisted filters after mount (kept out of the initial state to
  // avoid an SSR/client hydration mismatch).
  useEffect(() => {
    const saved = loadSavedFilters();
    if (filtersActive(saved)) setFilters(saved);
  }, []);
  // Real multi-chain market data (Solana / Base / BNB / Ethereum /
  // Hyperliquid / Robinhood), replacing the 50 hash-seeded fixture rows.
  // One shared, refcounted fetch behind this and the four other consumers.
  const {
    rows: allRows,
    loading: rowsLoading,
    failed: rowsFailed,
    loaded: rowsLoaded,
    stale: rowsStale,
    reload: reloadRows,
  } = useDexRows();
  // The window drives the default order too (beta item 16: volume for the
  // window desc, wallets / txns tie-break, the liquidity floor in front).
  const sorted = useMemo(() => rowsForSubTab(allRows, sub, volWindow), [allRows, sub, volWindow]);

  const favorites = useLocalFavorites();
  const boosts = useDexBoosts();
  const rewards = useDiamondRewards();
  const demo = useDemoMode();
  // Every window is a measured vendor figure now, for every viewer.
  const windowShown: VolWindow = volWindow;
  const presetsState = useTradePresets();
  // Round 20: the shared Quick Buy store (header ⚡ Trade Settings).
  const quickBuy = useQuickBuy();
  // Real swap path for Instant Buy (one hook instance shared by every row)
  // + the live SOL/USD oracle for the SOL-denominated price column.
  const sigma = useSigma();
  const { price: liveSolUsd } = useSolUsd();
  const { openQuote, repost, openReact, composer } = useTokenQuote();
  const { pin, available: pinAvailable } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();

  const query = searchQuery.trim().toLowerCase();
  const rows = useMemo(() => {
    let base =
      sub === "watchlist"
        ? sorted.filter((r) => favorites.has(r.launch.mint))
        : sorted;
    // Context-aware search: filter by ticker / name / mint / creator.
    if (query) {
      base = base.filter((r) => {
        const l = r.launch;
        return (
          l.ticker.toLowerCase().includes(query) ||
          l.name.toLowerCase().includes(query) ||
          l.mint.toLowerCase().includes(query) ||
          (l.creator ?? "").toLowerCase().includes(query)
        );
      });
    }
    // Metric filters (Market Cap / Volume / Liquidity ranges + Sigma-only).
    if (filtersActive(filters)) base = applyFilters(base, filters);
    if (ageSort === "newest") return [...base].sort(byAge("newest"));
    if (ageSort === "oldest") return [...base].sort(byAge("oldest"));
    return base;
  }, [sub, sorted, favorites, ageSort, query, filters]);

  // Aggregate Volume + TXNS across the currently-shown rows for the selected
  // Time Range — the rows' MEASURED window figures summed (an unreported
  // window contributes nothing). Drives the second-nav summary stats.
  const { totalVolume, totalTxns } = useMemo(() => {
    let v = 0;
    let t = 0;
    for (const r of rows) {
      v += volumeForWindow(r, windowShown) ?? 0;
      t += txnsForWindow(r, windowShown) ?? 0;
    }
    return { totalVolume: v, totalTxns: t };
  }, [rows, windowShown]);

  const handlers: RowHandlers = {
    onOpen,
    onAddLiquidity,
    repost,
    openQuote,
    openReact,
    pin,
    pinAvailable,
    shareViaDM,
    favorites,
    boosts,
    rewards,
    // Round 20: rows read the SHARED sigma:quickbuy store (the header ⚡
    // Trade Settings panel is the single Quick Buy home) — the removed
    // second-bar cluster's tradePresets.instantBuy + local amount are
    // gone from this surface.
    instantBuy: quickBuy.on,
    buyAmountUsd: quickBuy.amountUsd,
    sigma,
    slippagePct: presetsState.presets[presetsState.active].slippagePct,
    solUsdLive: liveSolUsd,
    volWindow: windowShown,
    compact,
    narrow,
    demo,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-8">
      {/* Second nav row — layout toggle + Filter pinned to the FAR LEFT
          (absolutely positioned so they don't shift the rest); the Time Range
          selector sits under the top-nav DEX tab and the sub-tabs flow right
          from it; the Liquidity quick-link follows; the right cluster holds the
          Instant Buy controls + the Volume / TXNS totals (which track the
          selected Time Range and sit at the table's right edge). */}
      {/* max-lg:flex-wrap — even with the reduced ml below, the far-left
          cluster (170px, absolute) + the Time Range selector (175px) use the
          whole 375px line, leaving the sub-tab strip ~10px and pushing the
          document into horizontal scroll. Wrapping drops the strip onto its
          own full-width line (where its existing overflow-x-auto pans it)
          instead of squeezing it into an untappable sliver. The absolute
          cluster is h-10 and line 1 is h-10, so it can't reach line 2. */}
      <div className="relative flex shrink-0 items-center gap-3 pb-3 max-lg:flex-wrap">
        {/* FAR LEFT — Liquidity teardrop → layout toggle → Filter. Absolute so
            the Time Range lines up under the top-nav "DEX" tab (the ~221px
            logo + gap offset). Round 27: the Liquidity Pools quick-link moved
            here from the right cluster — the LEFT end of the bar, on the same
            vertical line as the screener rows below (left-0 = the table's
            left edge). Behavior unchanged. */}
        <div className="absolute left-0 top-0 inline-flex h-10 items-center gap-1.5">
          {/* Reserved 40px slot. The Liquidity teardrop is no longer the first
              item here — it renders from the grid overlay below, out at the
              teardrop column — but the toggle and filter keep the x positions
              they have always had rather than sliding 46px left.

              The slot doubles as the KEYBOARD/AT entry to Liquidity pools:
              the overlay teardrop is aria-hidden + tabIndex={-1} (its clip
              box could hide a focused button entirely), so this button is
              the real one for non-mouse users. pointer-events-none keeps
              mouse clicks on the "empty" slot from doing anything invisible;
              it stays transparent until focus lands on it, then shows the
              teardrop in place. */}
          <button
            type="button"
            onClick={() => onOpenLiquidity?.()}
            aria-label="Liquidity pools"
            title="Liquidity pools"
            // Two modes: while the ALIGNED overlay teardrop is hidden
            // (narrow columns / scrolled tables — see liqHidden), this slot
            // button is the visible Liquidity entry for everyone, restoring
            // the teardrop's pre-round-27 home. Otherwise it stays the
            // invisible keyboard/AT-only affordance.
            className={cn(
              "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition focus-visible:outline-none",
              liqHidden
                ? "border border-sky-400/40 bg-sky-500/15 text-sky-300 hover:-translate-y-0.5 hover:border-sky-400/70 hover:bg-sky-500/25 hover:text-sky-200 active:scale-[0.96] focus-visible:border-sky-400/70"
                : "pointer-events-none border border-transparent text-sky-300 opacity-0 focus-visible:border-sky-400/70 focus-visible:bg-sky-500/15 focus-visible:text-sky-200 focus-visible:opacity-100"
            )}
          >
            <Droplet size={17} fill="currentColor" strokeWidth={1.5} />
          </button>
          <LayoutToggle compact={compact} onToggle={() => setCompact((c) => !c)} />
          <DexFilterMenu filters={filters} onChange={setFilters} />
        </div>

        {/* ── Liquidity-pools button, sitting in the TEARDROP COLUMN ──
            It has to live up here, on the nav row's eye-line, but its x must
            match the Add-Liquidity teardrops in the rows below. Those rows are
            inside an `overflow-y/x-auto` scroller, so the button cannot simply
            be lifted out of the table — the scroller would clip it.

            So this overlay re-creates the table's geometry instead of guessing
            an offset: the SAME grid template, the same `px-3`, the same
            1px border box and the same min-width the scroller uses. Column 11
            therefore resolves to the same x the rows resolve it to, and tracks
            the minmax(_,fr) columns as the window resizes rather than drifting
            (they measure 92px at 1680 and 108px at 1920).

            pointer-events-none on the grid so the empty cells never swallow a
            click meant for the bar; re-enabled on the button alone. */}
        {/* Clip box: the min-w grid below is WIDER than the nav row on
            laptop viewports (<~1740px) and used to ride over the right
            cluster. Clipping here makes the teardrop pan and disappear
            in lockstep with its table column — the same behavior the
            scroller gives the column itself. */}
        <div
          aria-hidden
          // overflow-x-clip (not hidden): clip is not a scroll container, so
          // keyboard focus on the teardrop can't secretly scroll this box,
          // and y stays visible so the button's 2px hover lift isn't cut.
          className="pointer-events-none absolute inset-x-0 top-0 h-10 overflow-x-clip"
        >
        <div
          className={cn(
            "pointer-events-none h-10 w-full",
            dexMinWClass(compact, narrow)
          )}
          // paddingRight reserves the scrollbar the table gives up, so this
          // grid resolves its fr columns over the exact width the rows do;
          // translateX mirrors the table's horizontal scroll.
          style={{
            paddingRight: scrollbarPx,
            transform: `translateX(${-tableScrollLeft}px)`,
          }}
        >
          <div
            className={cn(
              dexGridClass(compact, narrow),
              // border-X only. The rows' 1px border shifts their grid box in
              // horizontally, which this must reproduce to land on the column
              // — but a top border would also push the button 1px BELOW the
              // nav row's eye-line. Only the left/right insets affect x.
              "h-10 border-x border-transparent px-3"
            )}
          >
            {Array.from({ length: LIQ_COL_INDEX - 1 }).map((_, i) => (
              <span key={i} aria-hidden />
            ))}
            <div className="pointer-events-auto flex justify-center">
              <button
                ref={liqBtnRef}
                type="button"
                onClick={() => onOpenLiquidity?.()}
                aria-label="Liquidity pools"
                title="Liquidity pools"
                // Mouse affordance only (consistent with the aria-hidden
                // alignment wrapper): the clip box is overflow-x-clip, so
                // keyboard focus could land on a fully clipped button with
                // no way to reveal it. Keyboard/AT users get the focusable
                // button in the far-left cluster's reserved 40px slot.
                tabIndex={-1}
                style={liqHidden ? { visibility: "hidden" } : undefined}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-400/40 bg-sky-500/15 text-sky-300 transition hover:-translate-y-0.5 hover:border-sky-400/70 hover:bg-sky-500/25 hover:text-sky-200 active:scale-[0.96]"
              >
                <Droplet size={17} fill="currentColor" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>
        </div>

        {/* Time Range — sits directly under the top-nav "DEX" tab (where the
            sub-tabs used to start) and controls the whole table. ml-[221px]
            also CLEARS the absolute far-left cluster (40px slot + toggle +
            Filter ≈ 218px), so it cannot shrink — narrow widths compress the
            flowing content to its right instead. */}
        {/* MOBILE: 221px of hard margin + a ~166px shrink-0 selector in a
            plain flex row (nothing up the chain has overflow-x) pushed the
            whole page into horizontal scroll at 375. The margin only exists
            to clear the far-left absolute cluster (40px slot + toggle +
            Filter ≈ 170px) — it does NOT need the top-nav "DEX" tab
            alignment below lg, where that nav isn't on screen. 176px still
            clears the cluster; ml-0 would put the selector straight on top
            of the Filter button. */}
        <div className="ml-[176px] shrink-0 lg:ml-[221px]">
          <TimeRangeSelector
            value={windowShown}
            onChange={setVolWindow}
            options={VOL_WINDOWS}
          />
        </div>

        {/* sub-tab pill — flows right from the Time Range selector.
            min-w-0 + overflow-x-auto: on laptop widths the strip compresses
            and pans instead of shoving the right cluster off-screen. */}
        <div
          ref={subTabsRef}
          role="tablist"
          aria-label="DEX views"
          className="no-scrollbar [scrollbar-width:none] inline-flex min-w-0 gap-1 overflow-x-auto rounded-xl border border-ink-700 bg-ink-800 p-1"
        >
          {DEX_SUBTABS.map((t) => {
            const Icon = SUBTAB_ICON[t.key];
            return (
              <TabButton
                key={t.key}
                label={t.label}
                icon={<Icon size={13} />}
                active={sub === t.key}
                onClick={() => setSub(t.key)}
              />
            );
          })}
        </div>

        {/* RIGHT cluster — evenly spaced (gap-3): Volume → TXNS. (Round 27:
            the Liquidity teardrop moved to the FAR-LEFT group.) The bubbles
            update with the selected Time Range. */}
        <div className="ml-auto inline-flex shrink-0 items-center gap-3">
          {/* Volume + TXNS bubbles — aggregate across the shown rows, scaled
              to the selected Time Range. Informational, so they yield first:
              hidden below 1440px where the row runs out of width. */}
          <span className="hidden items-center gap-3 min-[1440px]:inline-flex">
            <NavStat label={`${windowShown} Volume`} value={fmtUsd(totalVolume)} />
            <NavStat label={`${windowShown} TXNS`} value={fmtCompact(totalTxns)} />
          </span>

          {/* Round 20: the Instant Buy toggle + amount cluster is GONE —
              the header ⚡ Trade Settings panel is the single Quick Buy
              home; rows read the shared sigma:quickbuy store below. */}
        </div>
      </div>

      {/* Full-width screener table — sticky header, vertical scroll. */}
      <div
        ref={tableScrollRef}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-auto"
      >
        <div className={dexMinWClass(compact, narrow)}>
          {/* Sticky header — Price + Age carry dropdowns; Volume reflects the
              second-nav Time Range. */}
          <div
            className={cn(
              dexGridClass(compact, narrow),
              // border-transparent is LOAD-BEARING, not decoration. Every data
              // row below is `border ... px-3`, so its grid box starts 1px
              // further in and is 2px narrower than this header's was. Because
              // three columns are minmax(_,fr), that 2px redistributed and put
              // the header's cells ~0.5px off the rows' — visible as a hair of
              // drift on the teardrop that now shares this grid. Matching the
              // border makes both boxes identical, so every header cell sits
              // exactly on its column.
              "sticky top-0 z-10 border border-transparent bg-ink-900/95 px-3 pb-2 pt-1 text-[9.5px] font-bold uppercase tracking-wider text-ink-500 backdrop-blur"
            )}
          >
            <span>Token</span>
            <span className="text-center text-[8.5px] tracking-normal text-ink-600">
              Tags
            </span>
            <span className="text-right text-sky-300/90">MCap</span>
            <span className="text-right">Price USD</span>
            <HeaderDropdown
              trigger="Age"
              value={ageSort}
              options={[
                { value: "default", label: "Default" },
                { value: "newest", label: "Newest first" },
                { value: "oldest", label: "Oldest first" },
              ]}
              onSelect={setAgeSort}
            />
            <span className="text-right">5m</span>
            <span className="text-right">1h</span>
            <span className="text-right">6h</span>
            <span className="text-right">24h</span>
            {/* Liquidity leads the pair (right-aligned so B/M/K line up). */}
            <span className="text-right">Liquidity</span>
            {/* Teardrop column — the button that owns it renders from the
                nav bar above (see LIQ_COL_INDEX there); this slot stays blank
                so the header row keeps the rows' exact column count. */}
            <span aria-hidden />
            {/* Volume reflects the Time Range selected in the second nav. */}
            <span className="text-left">{`Vol ${windowShown}`}</span>
            <span className="text-right">Social / Actions</span>
          </div>

          {/* ── ASYNC STATES ──────────────────────────────────────────────
              These rows are fetched now, not generated, so "nothing on
              screen" has four different causes and they must not share one
              message. Telling a user "No tokens match" while the market feed
              is still loading — or while it is DOWN — sends them to widen
              filters that were never the problem. */}
          {sub === "thesis" ? (
            // Thesis markets across every token (founder correction
            // 2026-10-23) — the shared cards, not pair rows.
            <ThesisMarketsBoard testIdPrefix="dex-thesis" />
          ) : !rowsLoaded && rowsLoading ? (
            <div
              className="mt-6 flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 py-12 text-[13px] text-ink-500"
              data-testid="dex-rows-loading"
            >
              <Loader2 size={14} className="animate-spin" />
              Loading the market…
            </div>
          ) : rowsFailed && allRows.length === 0 ? (
            <div
              className="mt-6 flex flex-col items-center gap-3 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-500"
              data-testid="dex-rows-failed"
            >
              <span>Couldn&rsquo;t load the market feed.</span>
              <button
                type="button"
                onClick={reloadRows}
                className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-3 py-1.5 text-[12px] font-bold text-white transition hover:border-green-400/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <RotateCw size={12} />
                Retry
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-500">
              {query
                ? `No tokens match “${searchQuery.trim()}”.`
                : filtersActive(filters)
                  ? "No tokens match your filters — try widening the ranges."
                  : sub === "watchlist"
                    ? "Star tokens (☆) to add them to your watchlist."
                    : "No tokens match."}
            </div>
          ) : (
            <div className="space-y-1.5 pb-4">
              {/* Rows are real but the sweep has gone quiet, or the last poll
                  failed on a populated table. Say so ABOVE the data rather
                  than replacing it — stale real prices beat an empty board,
                  but presenting them as current would not. */}
              {(rowsStale || rowsFailed) && (
                <div
                  className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-ink-700/70 bg-ink-900 px-3 py-2 text-[12px] text-ink-400"
                  data-testid="dex-rows-stale"
                >
                  <span>
                    {rowsFailed
                      ? "Couldn’t refresh — showing the last good prices."
                      : "Prices may be delayed."}
                  </span>
                  <button
                    type="button"
                    onClick={reloadRows}
                    className="inline-flex shrink-0 items-center gap-1 font-bold text-ink-200 transition hover:text-white focus:outline-none focus-visible:underline"
                  >
                    <RotateCw size={11} />
                    Retry
                  </button>
                </div>
              )}
              {rows.map((row) => (
                <DexRowItem
                  key={row.launch.mint}
                  row={row}
                  h={handlers}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Hook modals — rendered once. */}
      {composer}
      {dmModal}
    </div>
  );
}
