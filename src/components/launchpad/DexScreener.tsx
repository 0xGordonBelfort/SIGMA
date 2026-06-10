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

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlarmClock,
  BadgeCheck,
  Bot,
  ChevronDown,
  CircleDollarSign,
  Droplet,
  Globe,
  GraduationCap,
  HandCoins,
  Heart,
  List,
  Lock,
  Quote,
  Repeat2,
  Send,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useLocalFavorites, type FavoritesApi } from "@/lib/launchpad/useLocalFavorites";
import { setInstantBuy, useTradePresets } from "@/lib/launchpad/tradePresets";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { useShareDM, type ShareDMPayload } from "./useShareDM";
import { useTokenQuote } from "./useTokenQuote";
import { usePinnedItems, type PinnedItem } from "./pinnedItems";
import { terminalEntryFromLaunch, type TerminalEntry } from "./terminalData";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import {
  buildDexRows,
  rowsForSubTab,
  DEX_SUBTABS,
  type DexRow,
  type DexSubTab,
} from "./dexScreenerData";

/* ── view state types ── */
type PriceUnit = "usdc" | "sol";
type VolWindow = "5m" | "1h" | "6h" | "24h";
type AgeSort = "default" | "newest" | "oldest";

/** Display rate used to convert the USD price into a SOL-denominated price. */
const SOL_USD = 152;
/** Fraction of 24h volume attributable to each shorter window. */
const VOL_FACTOR: Record<VolWindow, number> = {
  "5m": 0.0035,
  "1h": 0.045,
  "6h": 0.26,
  "24h": 1,
};

/* ── shared grid: header + every row use the SAME template so columns align.
   Token | IconGrid | Price | MCap | Age | 5m | 1h | 6h | 24h | Volume |
   LiqIcon | Liquidity | Social. LiqIcon + Social are FIXED px widths so the
   teardrop and every action icon sit on identical vertical lines. ── */
const DEX_GRID =
  "grid grid-cols-[minmax(196px,1.3fr)_90px_minmax(88px,0.6fr)_minmax(92px,0.7fr)_64px_56px_56px_56px_60px_minmax(92px,0.7fr)_88px_minmax(92px,0.7fr)_252px] items-center gap-2";
// The far-right action cluster — a fixed sub-grid so heart/diamond/buy/menu
// line up column-for-column on every row. Right-aligned within the 252px cell.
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
function fmtPriceUnit(priceUsd: number, unit: PriceUnit): string {
  if (unit === "usdc") return fmtPrice(priceUsd);
  const sol = priceUsd / SOL_USD;
  const body =
    sol >= 1
      ? sol.toFixed(3)
      : sol.toFixed(9).replace(/0+$/, "").replace(/\.$/, "");
  return `◎${body}`;
}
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
  rank,
  starred,
  onToggle,
}: {
  rank: number;
  starred: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={starred}
      aria-label={
        starred
          ? `Rank ${rank} — remove from watchlist`
          : `Rank ${rank} — add to watchlist`
      }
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
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span
          className={cn(
            "-translate-y-[0.5px] text-[10px] font-black leading-none tabular-nums",
            // Grayed/subtle — visible but not bright, in both states.
            starred ? "text-black/40" : "text-ink-500"
          )}
        >
          {rank}
        </span>
      </span>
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

/** Deterministic ~20-point price series biased toward the 24h change. */
function sparkSeries(seed: string, change: number): number[] {
  const n = 22;
  const out: number[] = [];
  let v = 100;
  const driftPerStep = change / n;
  for (let i = 0; i < n; i++) {
    const noise = (seedNum(`${seed}:s${i}`, 0, 1000) / 1000 - 0.5) * 6;
    v = v + driftPerStep + noise;
    out.push(v);
  }
  return out;
}

/** Green sparkline matching the Quick Trade cue-card style (rgb(74,222,128)
 *  stroke + soft glow, optional area gradient). */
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

/* ── 3×2 icon grid (reuses the Create Token modal icon vocabulary) ──
   top: graduation status · contract perk · pair type
   bottom: X · Telegram · Website — each with a rich hover preview         */
const CONTRACT_META: Record<
  NonNullable<DexRow["features"]["contract"]>,
  { icon: LucideIcon; title: string; desc: string; cls: string }
> = {
  goldenHour: {
    icon: AlarmClock,
    title: "Golden Hour",
    desc: "One hour each day with creator rewards set to zero.",
    cls: "bg-yellow-400/15 text-yellow-300 ring-yellow-400/40",
  },
  cashback: {
    icon: HandCoins,
    title: "Cash back",
    desc: "The creator fee is routed back to traders.",
    cls: "bg-green-500/15 text-green-300 ring-green-400/40",
  },
  agent: {
    icon: Bot,
    title: "Tokenized agent",
    desc: "Automated on-chain buybacks and burns.",
    cls: "bg-green-500/15 text-green-300 ring-green-400/40",
  },
};

const GRID_BADGE =
  "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[5px] ring-1 ring-inset";
const GRID_LINK =
  "group relative inline-flex h-[18px] w-[18px] items-center justify-center rounded-[5px] bg-white/[0.03] text-ink-400 ring-1 ring-inset ring-white/10 transition hover:bg-white/10 hover:text-white hover:ring-white/25";

function RowIconGrid({ row }: { row: DexRow }) {
  const { launch } = row;
  const graduated = row.bucket === "graduated";
  const { contract, pairUsdc } = row.features;
  const c = contract ? CONTRACT_META[contract] : null;
  const ContractIcon = c?.icon;
  const up = row.change24h >= 0;
  const series = sparkSeries(launch.mint, row.change24h);
  return (
    <div
      className="grid grid-cols-4 grid-rows-2 justify-items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      {/* ── top row ── */}
      {/* graduation status (bright when graduated, dim otherwise) */}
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
      {/* smart-contract perk (light-gray placeholder square when none) */}
      {c && ContractIcon ? (
        <span className="group/contract relative inline-flex">
          <span className={cn(GRID_BADGE, c.cls)}>
            <ContractIcon size={11} />
          </span>
          <DexPopover className="left-0 top-[calc(100%+6px)]">
            <TipText title={c.title} sub={c.desc} width="w-52" />
          </DexPopover>
        </span>
      ) : (
        <span
          className="h-[18px] w-[18px] rounded-[5px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
          aria-hidden
        />
      )}
      {/* pair type — USDC ($) or SOL (◎) */}
      <span className="group/pair relative inline-flex">
        <span
          className={cn(
            GRID_BADGE,
            pairUsdc
              ? "bg-blue-500/15 text-blue-300 ring-blue-400/40"
              : "bg-violet-500/15 text-violet-200 ring-violet-400/30"
          )}
        >
          {pairUsdc ? (
            <CircleDollarSign size={11} />
          ) : (
            <span className="text-[10px] font-extrabold leading-none">◎</span>
          )}
        </span>
        <DexPopover className="right-0 top-[calc(100%+6px)]">
          <TipText
            title={pairUsdc ? "Pairs with USDC" : "Pairs with SOL"}
            sub={
              pairUsdc
                ? "Liquidity is quoted in USDC."
                : "Liquidity is quoted in SOL (◎)."
            }
          />
        </DexPopover>
      </span>
      {/* mini price chart — green sparkline icon + a hover popover with the
          token's chart and 24h % change (same style as the cue cards). */}
      <span className="group/chart relative inline-flex">
        <span className="inline-flex h-[18px] w-[18px] items-center justify-center overflow-hidden rounded-[5px] bg-green-500/15 ring-1 ring-inset ring-green-400/40">
          <Sparkline series={series} w={12} h={8} gid={`mini-${launch.mint}`} />
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute right-0 top-full z-40 h-3 w-56 group-hover/chart:pointer-events-auto"
        />
        <DexPopover className="right-0 top-[calc(100%+8px)] w-56">
          <div className="p-3">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-extrabold text-white">
                ${launch.ticker}{" "}
                <span className="font-bold text-ink-400">· 24h</span>
              </div>
              <span
                className={cn(
                  "text-[12px] font-extrabold tabular-nums",
                  up ? "text-green-400" : "text-rose-400"
                )}
              >
                {up ? "+" : ""}
                {row.change24h.toFixed(1)}%
              </span>
            </div>
            <div className="mt-2 h-14 w-full">
              <Sparkline
                series={series}
                w={200}
                h={56}
                gid={`pop-${launch.mint}`}
                withFill
              />
            </div>
          </div>
        </DexPopover>
      </span>

      {/* ── bottom row: social / external links with rich previews ── */}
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
      {/* blank placeholder — keeps the grid a consistent rectangle. */}
      <span
        className="h-[18px] w-[18px] rounded-[5px] bg-white/[0.05] ring-1 ring-inset ring-white/10"
        aria-hidden
      />
    </div>
  );
}

/** A compact colored % cell (green up / red down), right-aligned. */
function PctCell({ value }: { value: number }) {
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
function AgeCell({ hours }: { hours: number }) {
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
};

const BUY_PRESETS = [0.1, 0.2, 0.5, 1];

/* ── compact buy-amount selector — shows the current quick-buy size and
   expands to a dropdown of presets + a custom input. Drives the Instant Buy
   quick-buy amount. ── */
function BuyAmountSelector({
  amount,
  onChange,
}: {
  amount: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  const commitCustom = () => {
    const v = parseFloat(custom);
    if (Number.isFinite(v) && v > 0) {
      onChange(String(v));
      setOpen(false);
      setCustom("");
    }
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Quick-buy amount"
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink-900 px-2.5 text-[12px] font-bold tabular-nums text-white ring-1 ring-inset ring-ink-700 transition hover:ring-white/25"
      >
        <span className="text-ink-400">◎</span>
        {amount}
        <ChevronDown
          size={11}
          className={cn("text-ink-400 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1.5 w-[184px] rounded-xl border border-ink-700 bg-ink-900 p-2 shadow-xl">
          <div className="mb-1.5 px-0.5 text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
            Quick buy · SOL
          </div>
          <div className="mb-2 grid grid-cols-4 gap-1">
            {BUY_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  onChange(String(p));
                  setOpen(false);
                }}
                className={cn(
                  "h-7 rounded-md text-[12px] font-bold tabular-nums transition",
                  amount === String(p)
                    ? "bg-green-500 text-black"
                    : "bg-ink-800 text-ink-200 hover:bg-ink-700 hover:text-white"
                )}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 rounded-md bg-ink-800 px-2 ring-1 ring-inset ring-ink-700 focus-within:ring-green-400/50">
            <span className="text-[12px] text-ink-400">◎</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.1"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitCustom();
              }}
              placeholder="Custom amount"
              className="h-8 w-full min-w-0 bg-transparent text-[12px] font-bold text-white outline-none placeholder:font-medium placeholder:text-ink-500"
            />
            <button
              type="button"
              onClick={commitCustom}
              disabled={!custom}
              className="shrink-0 text-[11px] font-bold text-green-400 transition disabled:cursor-not-allowed disabled:text-ink-600"
            >
              Set
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── square-rounded token image (adapted from LiquiditySection PairAvatars) ── */
function TokenAvatar({ row }: { row: DexRow }) {
  const src = row.launch.logoUrl ?? row.launch.imageUrl ?? null;
  return (
    <span className="flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-900 text-[26px] leading-none ring-1 ring-inset ring-white/10">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover/row:scale-[1.12]"
        />
      ) : (
        <span
          aria-hidden
          className="leading-none transition-transform duration-300 ease-out group-hover/row:scale-[1.12]"
        >
          {row.launch.emoji}
        </span>
      )}
    </span>
  );
}

interface RowHandlers {
  onOpen: (entry: TerminalEntry) => void;
  onAddLiquidity?: (mint: string) => void;
  repost: (launch: FakeSigmaLaunch) => void;
  openQuote: (launch: FakeSigmaLaunch) => void;
  pin: (item: PinnedItem) => void;
  shareViaDM: (payload: ShareDMPayload) => void;
  favorites: FavoritesApi;
  rewards: ReturnType<typeof useDiamondRewards>;
  instantBuy: boolean;
  buyAmount: string;
  priceUnit: PriceUnit;
  volWindow: VolWindow;
}

function DexRowItem({
  row,
  rank,
  h,
}: {
  row: DexRow;
  rank: number;
  h: RowHandlers;
}) {
  const { launch, isSigma } = row;
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(row.hearts);
  const [diamondCount, setDiamondCount] = useState(row.diamonds);
  const [pulse, setPulse] = useState(0);
  const starred = h.favorites.has(launch.mint);

  const onHeart = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (hearted) return; // one diamond per token (heart stays lit)
    setHearted(true);
    setHeartCount((c) => c + 1);
    setDiamondCount((c) => c + 1);
    setPulse((p) => p + 1);
    // Fire the global rewards bus: flutters a heart up, bursts diamonds, and
    // flies a +1 to the diamond counter(s) (top nav + bottom-left).
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      h.rewards?.rewardFromHeart({
        heartRect,
        diamondRect,
        creatorRect: null,
        amount: 1,
      });
  };

  const onBuy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (h.instantBuy) {
      // Instant Buy ON → quick buy at the selected preset size.
      // eslint-disable-next-line no-console
      console.info("[Sigma DEX] Quick buy:", launch.ticker, h.buyAmount || "—");
    } else {
      // OFF → open the expanded token modal to trade from there.
      h.onOpen(terminalEntryFromLaunch(launch, row.bucket));
    }
  };

  const volForWindow = row.volumeUsd24h * VOL_FACTOR[h.volWindow];

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => h.onOpen(terminalEntryFromLaunch(launch, row.bucket))}
      className="group/row relative cursor-pointer rounded-xl border border-white/[0.06] bg-ink-800 px-3 py-1.5 transition-all duration-200 ease-out hover:z-30 hover:-translate-y-0.5 hover:border-white/15 hover:bg-ink-700/70 hover:shadow-[0_16px_34px_-16px_rgba(0,0,0,0.8),0_0_0_1px_rgba(74,222,128,0.12)]"
    >
      <div className={DEX_GRID}>
        {/* Token — rank Star (first) + square avatar + ticker / name */}
        <div className="flex min-w-0 items-center gap-2">
          <RankStar
            rank={rank}
            starred={starred}
            onToggle={() => h.favorites.toggle(launch.mint)}
          />
          <TokenAvatar row={row} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[15px] font-extrabold leading-tight text-white">
              <span className="truncate">{launch.ticker}</span>
              {isSigma ? (
                <SigmaMark
                  size={16}
                  title="Sigma launch"
                  fill="#0c2f1a"
                  stroke="#22c55e"
                  glyphFill="#86efac"
                  className="shrink-0"
                />
              ) : (
                <Globe
                  size={16}
                  strokeWidth={2.5}
                  className="shrink-0 text-blue-400"
                  aria-label="External / aggregated token"
                />
              )}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] leading-tight text-ink-400">
              {launch.name}
            </div>
          </div>
        </div>

        {/* 3×2 icon grid — contract vocabulary + social links */}
        <RowIconGrid row={row} />

        {/* Price — USDC or SOL per the header dropdown */}
        <span className="text-right text-[15px] font-bold tabular-nums text-white">
          {fmtPriceUnit(row.priceUsd, h.priceUnit)}
        </span>
        {/* Market Cap — blue, DexScreener-style headline metric */}
        <span className="text-right text-[15px] font-bold tabular-nums text-sky-300">
          {fmtUsd(row.marketCapUsd)}
        </span>
        {/* Age (hover → progress bar) */}
        <AgeCell hours={row.ageHours} />
        {/* 5m / 1h / 6h / 24h performance */}
        <PctCell value={row.change5m} />
        <PctCell value={row.change1h} />
        <PctCell value={row.change6h} />
        <PctCell value={row.change24h} />
        {/* Volume — for the selected window */}
        <span className="text-right text-[15px] font-bold tabular-nums text-ink-100">
          {fmtUsd(volForWindow)}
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
        {/* Liquidity figure — LEFT-aligned so the teardrop column above sits
            perfectly centered between the (right-aligned) Volume number and
            this (left-aligned) Liquidity number. */}
        <span className="text-left text-[15px] font-bold tabular-nums text-ink-100">
          {fmtUsd(row.liquidityUsd)}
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
              "inline-flex w-full items-center justify-center gap-1 rounded-md px-1 py-1 text-[11px] font-extrabold tabular-nums ring-1 ring-inset transition-all duration-150 active:scale-90",
              hearted
                ? "bg-rose-500/25 text-rose-200 ring-rose-400/40 shadow-[0_0_12px_-2px_rgba(244,63,94,0.7)]"
                : "bg-rose-500/15 text-rose-300 ring-rose-400/20 hover:bg-rose-500/25 hover:text-rose-200 hover:ring-rose-400/40"
            )}
          >
            <Heart
              size={11}
              fill="currentColor"
              strokeWidth={0}
              className={cn("transition-transform", hearted && "scale-110")}
            />
            <span key={heartCount} className="sigma-count-pop">
              {fmtCompact(heartCount)}
            </span>
          </button>

          {/* Diamond count */}
          <span
            ref={diamondChipRef}
            className="relative flex w-full items-center justify-center gap-1 rounded-md bg-green-500/15 px-1 py-1 text-[11px] font-extrabold tabular-nums text-green-300 ring-1 ring-inset ring-green-400/20"
            title={`${diamondCount.toLocaleString()} diamond reward points`}
          >
            <DiamondGlyph size={11} glow />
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

          {/* Buy ⚡ — Instant Buy ON = quick buy; OFF = open token modal. */}
          <button
            type="button"
            onClick={onBuy}
            title={
              h.instantBuy
                ? `Quick buy ${h.buyAmount || ""} $${launch.ticker}`.trim()
                : `Open $${launch.ticker}`
            }
            className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-green-500 px-1 py-1 text-[11px] font-extrabold text-black transition hover:bg-green-400 active:scale-95"
          >
            <Zap size={12} fill="currentColor" strokeWidth={0} />
            Buy
          </button>

          {/* Three-dot menu: Repost / Quote Post / DM */}
          <ItemActionsMenu
            label={`$${launch.ticker}`}
            actions={[
              { label: "Repost", icon: Repeat2, onClick: () => h.repost(launch) },
              { label: "Quote Post", icon: Quote, onClick: () => h.openQuote(launch) },
              {
                label: "Send via DM",
                icon: Send,
                onClick: () =>
                  h.shareViaDM({
                    title: `$${launch.ticker}`,
                    subtitle: `${launch.name} · MC ${fmtUsd(row.marketCapUsd)}`,
                    emoji: launch.emoji,
                    message: `Check out $${launch.ticker} on Sigma DEX`,
                  }),
              },
            ]}
          />
        </div>
      </div>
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
  const [buyAmount, setBuyAmount] = useState<string>("0.5");
  const [priceUnit, setPriceUnit] = useState<PriceUnit>("usdc");
  const [volWindow, setVolWindow] = useState<VolWindow>("24h");
  const [ageSort, setAgeSort] = useState<AgeSort>("default");
  const allRows = useMemo(() => buildDexRows(), []);
  const sorted = useMemo(() => rowsForSubTab(allRows, sub), [allRows, sub]);

  const favorites = useLocalFavorites();
  const rewards = useDiamondRewards();
  const presetsState = useTradePresets();
  const { openQuote, repost, composer } = useTokenQuote();
  const { pin } = usePinnedItems();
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
    if (ageSort === "newest")
      return [...base].sort((a, b) => a.ageHours - b.ageHours);
    if (ageSort === "oldest")
      return [...base].sort((a, b) => b.ageHours - a.ageHours);
    return base;
  }, [sub, sorted, favorites, ageSort, query]);

  const handlers: RowHandlers = {
    onOpen,
    onAddLiquidity,
    repost,
    openQuote,
    pin,
    shareViaDM,
    favorites,
    rewards,
    instantBuy: presetsState.instantBuy,
    buyAmount,
    priceUnit,
    volWindow,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-16">
      {/* Second nav row — ONE continuous bar: sub-tab navigation on the left,
          Instant Buy controls on the far right. The pt-16 gives a comfortable
          gap from the Top Communities rail — in the band between the 56px that
          read too tight and the 80px that read too big. The tab pill is
          left-offset so its
          first tab ("All Pairs") lines up directly under the top-nav "DEX"
          tab — the top-nav tab pill starts ~221px in (logo width + ml-3),
          and both bars share the same content-left edge. */}
      <div className="flex shrink-0 items-center gap-3 pb-3">
        {/* LEFT: sub-tab pill, aligned under the top-nav DEX tab */}
        <div
          role="tablist"
          aria-label="DEX views"
          className="ml-[221px] inline-flex gap-1 rounded-xl border border-ink-700 bg-ink-800 p-1"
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

        {/* Liquidity Pools quick-link — the blue water drop sits next to the
            Watchlist tab so users can jump to pools straight from the DEX. */}
        <button
          type="button"
          onClick={() => onOpenLiquidity?.()}
          aria-label="Liquidity pools"
          title="Liquidity pools"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-ink-700 bg-ink-800 text-sky-300 transition hover:-translate-y-0.5 hover:border-sky-400/50 hover:bg-sky-500/15 hover:text-sky-200 active:scale-[0.96]"
        >
          <Droplet size={17} fill="currentColor" strokeWidth={1.5} />
        </button>

        {/* RIGHT: Instant Buy controls — lightning toggle + an expanding
            buy-amount selector, pushed to the same right edge as the top nav. */}
        <div className="ml-auto inline-flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-800 p-1">
          <button
            type="button"
            onClick={() => setInstantBuy(!presetsState.instantBuy)}
            aria-pressed={presetsState.instantBuy}
            aria-label="Instant Buy"
            title="Instant Buy — when on, Buy does a one-tap quick buy at the amount on the right; when off, Buy opens the token."
            className="inline-flex h-8 items-center gap-2 rounded-lg px-2.5 transition hover:bg-white/5"
          >
            <Zap
              size={15}
              className={presetsState.instantBuy ? "text-green-400" : "text-ink-500"}
              fill={presetsState.instantBuy ? "currentColor" : "none"}
            />
            <span
              className={cn(
                "relative h-4 w-7 rounded-full transition",
                presetsState.instantBuy ? "bg-green-500" : "bg-ink-700"
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all",
                  presetsState.instantBuy ? "left-3.5" : "left-0.5"
                )}
              />
            </span>
          </button>

          <span className="mx-0.5 h-5 w-px bg-ink-700" aria-hidden />

          <BuyAmountSelector amount={buyAmount} onChange={setBuyAmount} />
        </div>
      </div>

      {/* Full-width screener table — sticky header, vertical scroll. */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-auto">
        <div className="min-w-[1400px]">
          {/* Sticky header — Price / Age / Volume carry dropdowns. */}
          <div
            className={cn(
              DEX_GRID,
              "sticky top-0 z-10 bg-ink-900/95 px-3 pb-2 pt-1 text-[9.5px] font-bold uppercase tracking-wider text-ink-500 backdrop-blur"
            )}
          >
            <span>Token</span>
            <span className="text-center text-[8.5px] tracking-normal text-ink-600">
              Tags
            </span>
            <HeaderDropdown
              trigger={`Price ${priceUnit === "sol" ? "SOL" : "USDC"}`}
              value={priceUnit}
              options={[
                { value: "usdc", label: "USDC" },
                { value: "sol", label: "SOL" },
              ]}
              onSelect={setPriceUnit}
            />
            <span className="text-right">MCap</span>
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
            <HeaderDropdown
              trigger={`Vol ${volWindow}`}
              value={volWindow}
              options={[
                { value: "5m", label: "5m" },
                { value: "1h", label: "1h" },
                { value: "6h", label: "6h" },
                { value: "24h", label: "24h" },
              ]}
              onSelect={setVolWindow}
            />
            <span aria-hidden />
            <span className="text-left">Liquidity</span>
            <span className="text-right">Social / Actions</span>
          </div>

          {rows.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-500">
              {query
                ? `No tokens match “${searchQuery.trim()}”.`
                : sub === "watchlist"
                  ? "Star tokens (☆) to add them to your watchlist."
                  : "No tokens match."}
            </div>
          ) : (
            <div className="space-y-1.5 pb-4">
              {rows.map((row, i) => (
                <DexRowItem
                  key={row.launch.mint}
                  row={row}
                  rank={i + 1}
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
