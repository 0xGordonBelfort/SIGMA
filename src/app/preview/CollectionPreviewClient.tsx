"use client";

// LAYER ONE of the marketplace — the COLLECTION page, on the dev-only
// /preview route. Reached by clicking a collection in the docking station.
//
// Ported one-to-one from OpenSea's collection page (founder 2026-10-08),
// with Sigma's design language winning every conflict: our ink palette and
// corner scale, Sigma green instead of their blue, our pill grammar from the
// marketplace nav bar, our responsive rule.
//
// WHAT IS DIFFERENT FROM THE MARKETPLACE VIEW, deliberately:
//   • The DOCK IS RETRACTED on arrival. The orb stays in the header and the
//     viewer can pull the column back out whenever they want — this only
//     sets the opening state, it does not lock it.
//   • The marketplace nav bar (Diamonds · Collections · Swap · Auctions ·
//     The Vault) is GONE. You are inside a collection now, not choosing one.
//   • The shell header stays exactly as it is, back button included — that
//     button already exists (SigmaTopBar), so nothing is added for it.
//
// DESIGN MOUNT. Nothing is wired: no listing index, no offers, no buy path.
// The figures and the art are fixtures (lib/marketplace-demo.ts).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  ChevronDown,
  Copy,
  Globe,
  Info,
  Instagram,
  MessageCircle,
  Minus,
  AlignJustify,
  BarChart3,
  ChevronsLeft,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  Rows3,
  Search,
  Settings,
  TrendingUp,
  Radio,
  Send,
  LifeBuoy,
  Share2,
  ArrowDown,
  ArrowUpDown,
  ArrowUpRight,
  Sparkles,
  Gem,
  ShoppingCart,
  UserRound,
  Users,
  Tag,
  X,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { useDockUx } from "@/components/dock/DockUxContext";
import { DockNftSemiView } from "@/components/dock/DockNftSemiView";
import { XLogo } from "@/components/icons/XLogo";
import {
  DEMO_ACTIVITY,
  DEMO_COLLECTION,
  DEMO_COLLECTION_ACTIVITY,
  DEMO_DEPTH,
  DEMO_FLOOR,
  DEMO_HOLDERS,
  DEMO_OFFER_BOOK,
  DEMO_OFFER_TOTALS,
  DEMO_PEGGED_TOKEN,
  DEMO_SALES,
  DEMO_TRAIT_OFFERS,
  SOL_USD,
  DEFAULT_OFFER_DURATION,
  OFFER_DURATIONS,
  compactMoney,
  money,
  hashPoint,
  traitCards,
  traitOptions,
  type ActivityEvent,
  type DemoTraitCard,
  usd,
  type Currency,
  type DemoDepthLevel,
  type DemoNft,
} from "@/lib/marketplace-demo";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { PERSONAS } from "@/lib/mock-content";
import { cn } from "@/lib/utils";

/* ════════════════════════════════════════════════════════════════════
   SHARED BITS
   ════════════════════════════════════════════════════════════════════ */

export function Seal({ size = 14 }: { size?: number }) {
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-[#3B82F6]"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" style={{ width: size * 0.56, height: size * 0.56 }}>
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
    </span>
  );
}

/** Measures `main` and bleeds to it — /preview caps the column at 680px and
 *  this page is a full-width surface. Same mechanism the marketplace view
 *  uses; it is the flex column itself so the scroll region inside it can
 *  take a bounded height on this fixed-pane route. */
export function BleedColumn({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [bleed, setBleed] = useState<{ w: number; ml: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    const host = el?.parentElement;
    if (!el || !main || !host) return;
    const compute = () => {
      const mr = main.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      setBleed({ w: Math.round(mr.width), ml: Math.round(mr.left - hr.left) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(main);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={className} style={bleed ? { width: bleed.w, marginLeft: bleed.ml } : undefined}>
      {children}
    </div>
  );
}

/** The item artwork — a flat colour ground with the character sitting ON it,
 *  which is the reference's whole look: the background is a trait in its own
 *  right, so the figure is INSET rather than bled to the tile's edges. The
 *  character is the app's own 24-grid pixel grammar, the same one the hero
 *  items and the artist cards use, scaled into the middle. */
export function NftArt({ nft, className }: { nft: DemoNft; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" shapeRendering="crispEdges" className={className} aria-hidden>
      <rect width="100" height="100" fill={nft.bg} />
      {/* 24-grid at 2.1x, centred, standing on the lower third. */}
      <g transform="translate(24.8,24) scale(2.1)">
        <rect x="6" y="5" width="12" height="3" fill={nft.fig.hat} />
        <rect x="6" y="8" width="12" height="11" fill={nft.fig.skin} />
        <rect x="8" y="12" width="2" height="2" fill="#15131F" />
        <rect x="14" y="12" width="2" height="2" fill="#15131F" />
        <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
        <rect x="5" y="19" width="14" height="5" fill={nft.fig.torso} />
        <rect x="11" y="19" width="2" height="5" fill={nft.fig.tie} />
      </g>
    </svg>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE HEADER BLOCK — banner, name, actions, metadata + stats
   ════════════════════════════════════════════════════════════════════ */

const c = DEMO_COLLECTION;

/** One action icon. `bubble` is the hover card the founder asked for on the
 *  info control — the others carry a plain title, since a bubble on every
 *  one of seven icons is noise rather than help. */
function ActionIcon({
  label,
  bubble,
  href,
  onClick,
  children,
}: {
  label: string;
  bubble?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const cls =
    "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white";
  const inner = href ? (
    <a href={href} target="_blank" rel="noreferrer" aria-label={label} title={bubble ? undefined : label} className={cls}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={onClick} aria-label={label} title={bubble ? undefined : label} className={cls}>
      {children}
    </button>
  );
  if (!bubble) return inner;
  return (
    <span
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={() => setOpen(false)}
    >
      {inner}
      {open && (
        <span className="absolute left-1/2 top-[calc(100%+8px)] z-50 w-[260px] -translate-x-1/2 rounded-xl border border-ink-700 bg-ink-800 p-3 text-[12px] leading-relaxed text-ink-200 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
          {bubble}
        </span>
      )}
    </span>
  );
}

function MetaChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-white/20 bg-white/[0.07] px-2 text-[11.5px] font-bold text-white/90 backdrop-blur-sm">
      {children}
    </span>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="shrink-0">
      {/* 11.5px, up from 9.5 (founder 2026-10-08): BIGGER, not bolder — the
          weight is untouched and only the size moved, so the labels read
          without starting to compete with the figures under them. */}
      <div className="whitespace-nowrap text-[11.5px] uppercase tracking-[0.12em] text-white/65" style={{ textShadow: "0 1px 6px rgba(0,0,0,.6)" }}>{label}</div>
      <div
        className={cn(
          "mt-1 whitespace-nowrap text-[15px] font-extrabold tabular-nums",
          tone === "up" ? "text-green-400" : tone === "down" ? "text-rose-400" : "text-white"
        )}
        style={{ textShadow: "0 1px 10px rgba(0,0,0,.65)" }}
      >
        {value}
        {sub && <em className="ml-1 not-italic text-[11.5px] font-semibold text-white/70">{sub}</em>}
      </div>
    </div>
  );
}

/** The banner's height, and it is load-bearing: tall enough to DOMINATE the
 *  top of the page the way the reference does, and sized so exactly ONE row
 *  of items clears it with the next row cut off as the scroll signal.
 *
 *  The arithmetic, at the widths this is reviewed at: the viewport loses 60px
 *  of shell header, ~16 of pad, ~52 of sweep bar and ~36 of footer, so the
 *  banner now starts AT the shell header (the column eats main's top pad), so
 *  the usable run is `100vh - 204` and below the banner sit the toolbar, the
 *  control row and the item count — 134 measured — then the first card.
 *
 *  THE CUT IS DELIBERATE AND IT IS NOT THE CARD, IT IS THE METRICS: at six
 *  across a card's art measures ~173 and its figures ~90, so `100vh - 500`
 *  lands the fold between them — measured, not estimated; the first guess
 *  sized the art at 240 and let the whole card through. Every NFT in row one shows its full graphic and the prices under
 *  them are clipped, which is the founder's brief and doubles as the scroll
 *  signal — a half-read row is a stronger "keep going" than a whole one.
 *  720 is the ceiling so it cannot swallow the grid on a tall monitor, 280
 *  the floor so the overlay still has somewhere to live. Every row added
 *  below the banner comes out of this number — it is the one place that
 *  arithmetic lives. */
const BANNER_H = "clamp(280px, calc(100vh - 500px), 720px)";

function CollectionHeader({
  currency,
  collapsed,
  onToggle,
}: {
  currency: Currency;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  const identity = (
    <div className="flex items-end gap-4">
      <svg
        viewBox="0 0 24 24"
        shapeRendering="crispEdges"
        className={cn(
          "shrink-0 rounded-xl border-2 border-ink-900 shadow-[0_10px_30px_rgba(0,0,0,.45)]",
          collapsed ? "h-[52px] w-[52px]" : "h-[96px] w-[96px] translate-y-1"
        )}
        aria-hidden
      >
        <rect width="24" height="24" fill="#1C2A4A" />
        <rect x="6" y="5" width="12" height="3" fill="#0E1B2B" />
        <rect x="6" y="8" width="12" height="11" fill="#E8B88A" />
        <rect x="8" y="12" width="2" height="2" fill="#15131F" />
        <rect x="14" y="12" width="2" height="2" fill="#15131F" />
        <rect x="5" y="19" width="14" height="5" fill="#102033" />
        <rect x="11" y="19" width="2" height="5" fill="#38BDF8" />
      </svg>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2.5">
          <h1
            className={cn(
              "m-0 flex items-center gap-2 font-extrabold tracking-[-0.02em] text-white",
              collapsed ? "text-[22px]" : "text-[34px]"
            )}
            style={collapsed ? undefined : { textShadow: "0 2px 18px rgba(0,0,0,.6)" }}
          >
            {c.name}
            {c.verified && <Seal size={collapsed ? 15 : 20} />}
          </h1>
          <div className="flex items-center gap-1.5">
            <ActionIcon label={saved ? "Saved" : "Save collection"} onClick={() => setSaved((v) => !v)}>
              <Bookmark size={15} className={saved ? "fill-green-400 text-green-400" : undefined} />
            </ActionIcon>
            <ActionIcon label="Collection info" bubble={<><b className="mb-1 block text-white">{c.name}</b>{c.about}</>}>
              <Info size={15} />
            </ActionIcon>
            <ActionIcon
              label={copied ? "Address copied" : `Copy address · view on ${c.explorer}`}
              bubble={
                <>
                  <b className="mb-1 block text-white">{copied ? "Copied" : "Collection address"}</b>
                  <span className="block break-all font-mono text-[11px] text-ink-300">{c.address}</span>
                  <span className="mt-1.5 block text-ink-400">Opens on {c.explorer}.</span>
                </>
              }
              onClick={() => {
                void navigator.clipboard?.writeText(c.address);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
            >
              <Copy size={15} />
            </ActionIcon>
            <ActionIcon label="Website" href={`https://${c.website}`}><Globe size={15} /></ActionIcon>
            <ActionIcon label="X" href={`https://x.com/${c.x}`}><XLogo size={13} /></ActionIcon>
            <ActionIcon label="Share"><Share2 size={15} /></ActionIcon>
            <ActionIcon label="More"><MoreHorizontal size={16} /></ActionIcon>
          </div>
        </div>

        {/* CHIPS AND FIGURES SHARE AN EYELINE (founder 2026-10-08) — the
            metrics dropped off the name's line onto this one, so the two
            halves of the strip read as one row instead of two stacked ones. */}
        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <MetaChip>{c.chain}</MetaChip>
            <MetaChip>
              By <b className="font-extrabold text-white">@{c.creator}</b>
              {c.creatorVerified && <Seal size={11} />}
            </MetaChip>
            <MetaChip>{c.items.toLocaleString()} items</MetaChip>
            <MetaChip>{c.created}</MetaChip>
            <MetaChip>{c.royaltyPct}% creator fee</MetaChip>
          </div>
          <div className="flex flex-wrap items-end gap-x-7 gap-y-3 pr-12">
            <Stat label="Floor price" value={money(c.floorUsd, currency)} />
            <Stat label="1D floor %" value={`${c.floor1dPct > 0 ? "+" : ""}${c.floor1dPct.toFixed(1)}%`} tone={c.floor1dPct >= 0 ? "up" : "down"} />
            <Stat label="Top offer" value={money(c.topOfferUsd, currency)} />
            <Stat label="24h volume" value={compactMoney(c.vol24hUsd, currency)} />
            <Stat label="Total volume" value={compactMoney(c.volTotalUsd, currency)} />
            <Stat label="Listed" value={c.listed.toLocaleString()} sub={`(${c.listedPct}%)`} />
            <Stat label="Owners (unique)" value={c.owners.toLocaleString()} sub={`(${c.ownersPct}%)`} />
          </div>
        </div>
      </div>
    </div>
  );

  /** COMPRESS — bottom-right of the banner, square with the app's corner
   *  radius. Collapsing drops the artwork entirely and leaves the identity
   *  strip at the top, so the grid takes the height the banner was using.
   *  The banner's own `BANNER_H` arithmetic is bypassed while collapsed —
   *  there is no art to size. */
  const toggle = (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={collapsed}
      aria-label={collapsed ? "Expand banner" : "Collapse banner"}
      title={collapsed ? "Expand banner" : "Collapse banner"}
      className={cn(
        "absolute z-20 grid h-8 w-8 place-items-center rounded-lg border transition",
        collapsed
          ? "bottom-3 right-5 border-ink-700 bg-ink-800 text-ink-300 hover:border-white/20 hover:text-white"
          : "bottom-4 right-5 border-white/25 bg-black/35 text-white backdrop-blur-sm hover:border-white/50"
      )}
    >
      {collapsed ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
    </button>
  );

  if (collapsed) {
    return (
      <div className="relative border-b border-ink-700 px-5 pb-3 pt-4">
        {identity}
        {toggle}
      </div>
    );
  }

  return (
    <div className="relative w-full overflow-hidden" style={{ height: BANNER_H }}>
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" role="img" aria-label={`${c.name} banner`}>
        <rect width="1200" height="600" fill={c.art.ground} />
        <circle cx="980" cy="110" r="300" fill={c.art.wash[0]} />
        <circle cx="1046" cy="70" r="178" fill={c.art.wash[1]} />
        <circle cx="1086" cy="46" r="90" fill={c.art.disc} opacity=".9" />
        <circle cx="170" cy="520" r="230" fill={c.art.wash[0]} />
        <circle cx="132" cy="560" r="130" fill={c.art.wash[1]} />
        <circle cx="108" cy="582" r="62" fill={c.art.disc} opacity=".8" />
        <rect x="0" y="372" width="1200" height="3" fill={c.art.disc} opacity=".35" />
        <g fill={c.art.disc} opacity=".45">
          <circle cx="520" cy="92" r="4" /><circle cx="612" cy="188" r="4" />
          <circle cx="700" cy="74" r="4" /><circle cx="432" cy="240" r="4" />
          <circle cx="784" cy="222" r="4" /><circle cx="338" cy="128" r="4" />
          <circle cx="880" cy="320" r="4" /><circle cx="250" cy="300" r="4" />
        </g>
        <g stroke="#CDE4FF" strokeWidth="4" opacity=".5">
          <path d="M300 180h34M317 163v34" /><path d="M836 110h28M850 96v28" />
          <path d="M640 430h28M654 416v28" />
        </g>
      </svg>
      {/* The scrim now lands on the PAGE GROUND exactly (#0e100e, what
          TwoToneTheme paints ink-950/900/850), so the banner dissolves into
          the tab bar instead of ending on an edge. Stopping at .88 left a
          visible seam — close to the background is not the background. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg,rgba(14,16,14,0) 30%,rgba(14,16,14,.30) 56%,rgba(14,16,14,.72) 78%,rgba(14,16,14,.95) 92%,#0e100e 100%)",
        }}
      />
      <div className="absolute inset-x-0 bottom-0 z-10 px-5 pb-4">{identity}</div>
      {toggle}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE TOOLBAR
   ════════════════════════════════════════════════════════════════════ */

/** "404 Tokens", not "Tokens" (founder 2026-10-08). The tab holds the ONE
 *  token pegged to this collection — the 404 hybrid — and naming it plainly
 *  is what stops someone arriving here expecting the DEX's token search. */
const PAGE_TABS = [
  "Explore", "Items", "404 Tokens", "Offers", "Holders", "Traits", "Activity",
  "Analytics", "About",
] as const;

/** Every option the reference offers, and every one of them SORTS. A menu
 *  entry that leaves the grid untouched is worse than no menu — the fixtures
 *  carry a listed/sold/transferred/created clock each so these are all real
 *  orderings rather than labels. */
const SORTS = [
  "Price low to high", "Price high to low", "Most rare", "Least rare",
  "Recently listed", "Highest last sale", "Lowest last sale", "Top offer",
  "Recently transferred", "Recently created", "Oldest", "Recently sold",
] as const;
type Sort = (typeof SORTS)[number];

/** Nulls sort last on every "recently X" — an item that has never been X'd
 *  is not the most recent one. */
function agoAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function sortItems(items: DemoNft[], sort: Sort): DemoNft[] {
  const out = [...items];
  switch (sort) {
    case "Price low to high": return out.sort((a, b) => a.priceUsd - b.priceUsd);
    case "Price high to low": return out.sort((a, b) => b.priceUsd - a.priceUsd);
    case "Most rare": return out.sort((a, b) => a.rank - b.rank);
    case "Least rare": return out.sort((a, b) => b.rank - a.rank);
    case "Recently listed": return out.sort((a, b) => agoAsc(a.listedAgoMin, b.listedAgoMin));
    case "Highest last sale": return out.sort((a, b) => (b.lastSaleUsd ?? -1) - (a.lastSaleUsd ?? -1));
    case "Lowest last sale": return out.sort((a, b) => (a.lastSaleUsd ?? Infinity) - (b.lastSaleUsd ?? Infinity));
    case "Top offer": return out.sort((a, b) => b.topOfferUsd - a.topOfferUsd);
    case "Recently transferred": return out.sort((a, b) => a.transferredAgoMin - b.transferredAgoMin);
    case "Recently created": return out.sort((a, b) => a.createdAgoMin - b.createdAgoMin);
    case "Oldest": return out.sort((a, b) => b.createdAgoMin - a.createdAgoMin);
    case "Recently sold": return out.sort((a, b) => agoAsc(a.lastSaleAgoMin, b.lastSaleAgoMin));
  }
}

/** The five layout buttons. They are a DENSITY, not decoration: the three
 *  card views shift the grid's column count off its measured default, and the
 *  two row views hand off to the dense table. */
const VIEWS = [
  { id: "large", label: "Large cards", icon: Grid2x2, cols: -2 },
  { id: "grid", label: "Cards", icon: LayoutGrid, cols: 0 },
  { id: "compact", label: "Compact cards", icon: Grid3x3, cols: 2 },
  { id: "rows", label: "Rows", icon: Rows3, cols: 0 },
  { id: "table", label: "Table", icon: AlignJustify, cols: 0 },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

function SortMenu({ value, onChange }: { value: Sort; onChange: (s: Sort) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12.5px] font-bold text-white transition hover:border-white/20"
      >
        {value}
        <ChevronDown size={13} className="text-ink-400" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[210px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
          {SORTS.map((o) => (
            <button
              key={o}
              type="button"
              role="menuitemradio"
              aria-checked={o === value}
              onClick={() => {
                onChange(o);
                setOpen(false);
              }}
              className={cn(
                "flex w-full rounded-md px-2.5 py-1.5 text-left text-[12px] font-semibold transition-colors",
                o === value ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
              )}
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CollectionToolbar({ tab, onTab }: { tab: string; onTab: (t: string) => void }) {
  return (
    <div className="no-scrollbar flex items-center gap-5 overflow-x-auto border-b border-ink-700 px-5" style={{ scrollbarWidth: "none" }}>
      {PAGE_TABS.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={tab === t}
          onClick={() => onTab(t)}
          className={cn(
            "-mb-px shrink-0 border-b-2 py-3 text-[13.5px] font-bold transition",
            tab === t ? "border-green-400 text-white" : "border-transparent text-ink-400 hover:text-white"
          )}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

/** THE CONTROL ROW — search on the left at a NORMAL width, every control on
 *  the same eyeline to its right (founder 2026-10-08). The sort, the layout
 *  buttons, the settings wheel and Insights came down off the tab strip to
 *  live here; the tabs are the page's sections and these act on the grid
 *  under them, so one eyeline for the lot is the honest grouping.
 *
 *  The field is 340px, not full width — it is a search box, and a text input
 *  stretched across a 1100px column reads as a form, not a filter. */
function ItemControls({
  value,
  onChange,
  onCollapse,
  collapsed,
  sort,
  onSort,
  view,
  onView,
  insights,
  onInsights,
}: {
  value: string;
  onChange: (v: string) => void;
  onCollapse: () => void;
  collapsed: boolean;
  sort: Sort;
  onSort: (s: Sort) => void;
  view: ViewId;
  onView: (v: ViewId) => void;
  insights: boolean;
  onInsights: (v: boolean) => void;
}) {
  return (
    <div className="no-scrollbar flex items-center gap-2 overflow-x-auto py-3" style={{ scrollbarWidth: "none" }}>
      <button
        type="button"
        aria-label={collapsed ? "Show filters" : "Hide filters"}
        title={collapsed ? "Show filters" : "Hide filters"}
        onClick={onCollapse}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
      >
        <ChevronsLeft size={15} className={cn("transition-transform", collapsed && "rotate-180")} />
      </button>
      <label className="flex h-8 w-[340px] shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
        <Search size={14} className="shrink-0 text-ink-500" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Search by item or trait"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
        />
      </label>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <SortMenu value={sort} onChange={onSort} />
        <div className="inline-flex items-center rounded-lg border border-ink-700 p-0.5">
          {VIEWS.map((v) => {
            const Icon = v.icon;
            return (
              <button
                key={v.id}
                type="button"
                aria-label={v.label}
                title={v.label}
                aria-pressed={view === v.id}
                onClick={() => onView(v.id)}
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-md transition-colors",
                  view === v.id ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="Display settings"
          title="Display settings"
          className="grid h-8 w-8 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
        >
          <Settings size={15} />
        </button>
        {/* Insights OPENS THE ANALYTICS PANEL — the same one Pro mode shows.
            In the reference this control and that panel are the same feature,
            so wiring it to anything else would invent a second one. */}
        <button
          type="button"
          aria-pressed={insights}
          onClick={() => onInsights(!insights)}
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-bold transition",
            insights
              ? "border-green-400/50 bg-green-400/10 text-green-300"
              : "border-ink-700 bg-ink-800 text-ink-300 hover:border-white/20 hover:text-white"
          )}
        >
          <TrendingUp size={14} />
          Insights
        </button>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE FILTER SIDEBAR
   ════════════════════════════════════════════════════════════════════ */

const STATUSES = ["All", "Listed", "Not Listed"] as const;
type Status = (typeof STATUSES)[number];

function Section({
  title,
  count,
  children,
  open: initial = false,
}: {
  title: string;
  count?: number;
  children?: React.ReactNode;
  open?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="border-b border-ink-700/70">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between py-3 text-left text-[13px] font-bold text-white transition hover:text-green-300"
      >
        {title}
        <span className="flex items-center gap-2">
          {count != null && <span className="text-[12px] font-semibold tabular-nums text-ink-400">{count}</span>}
          <ChevronDown size={14} className={cn("text-ink-400 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && children && <div className="pb-3">{children}</div>}
    </div>
  );
}

function FilterSidebar({
  status,
  onStatus,
}: {
  status: Status;
  onStatus: (s: Status) => void;
}) {
  return (
    // Filters only. The sweep left this column on 2026-10-08 for its own
    // pinned bar above the footer, which is where the reference keeps it and
    // the only place it is genuinely always visible.
    <aside className="flex w-[250px] shrink-0 flex-col self-start pb-6">
      <div>
        <div className="border-b border-ink-700/70 pb-4">
          <div className="py-3 text-[13px] font-bold text-white">Status</div>
          <div className="flex flex-wrap gap-1.5">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onStatus(s)}
                aria-pressed={status === s}
                className={cn(
                  "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition-all duration-150 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                  status === s
                    ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                    : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                )}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <Section title="Rarity" />
        <Section title="Price" />
        <Section title="Marketplaces" />

        <div className="pt-4 text-[13px] font-bold text-white">Traits</div>
        {c.traitCategories.map((t) => (
          <Section key={t.name} title={t.name} count={t.count} />
        ))}
      </div>


    </aside>
  );
}

/** THE SWEEP BAR — pinned across the top of the footer (founder 2026-10-08),
 *  out of the left column where it used to live. It is the reference's own
 *  placement, and the only one where the control is genuinely always visible:
 *  outside the scroll region, so nothing can push it off.
 *
 *  A sweep is "buy the N cheapest listings in one go", so the slider and the
 *  stepper are TWO HANDLES ON ONE NUMBER and stay in lockstep. Fifty is the
 *  ceiling. The running total is the sum of the N cheapest listings actually
 *  in the grid, not N x floor — those diverge the moment the second-cheapest
 *  listing is above floor, and N x floor understates the spend on every sweep
 *  but the first. A max-price-per-item narrows the pool before the slice. */
const SWEEP_MAX = 50;

function SweepBar({ currency, onCollectionOffer }: { currency: Currency; onCollectionOffer: () => void }) {
  const [side, setSide] = useState<"Buy" | "Sell">("Buy");
  const [count, setCount] = useState(0);
  const [maxPer, setMaxPer] = useState("");

  const listed = c.items_.filter((n) => n.listed);
  const ceiling = Number(maxPer) > 0 ? Number(maxPer) : Infinity;
  const pool = listed.filter((n) => n.priceUsd <= ceiling);
  const cap = Math.min(SWEEP_MAX, pool.length);
  const picked = pool.slice(0, Math.min(count, cap));
  const total = picked.reduce((sum, n) => sum + n.priceUsd, 0);
  const clamp = (n: number) => Math.max(0, Math.min(cap, Math.round(n)));

  return (
    <div className="no-scrollbar flex h-[52px] shrink-0 items-center gap-3 overflow-x-auto border-t border-ink-700 px-5" style={{ scrollbarWidth: "none" }}>
      <div className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-ink-700 p-1">
        {(["Buy", "Sell"] as const).map((sd) => (
          <button
            key={sd}
            type="button"
            onClick={() => setSide(sd)}
            aria-pressed={side === sd}
            className={cn(
              "inline-flex h-7 items-center rounded-lg px-3.5 text-[12px] font-bold transition-all duration-150 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
              side === sd ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
            )}
          >
            {sd}
          </button>
        ))}
      </div>

      <label className="sr-only" htmlFor="sweep-range">Sweep up to {SWEEP_MAX} items</label>
      <input
        id="sweep-range"
        type="range"
        min={0}
        max={cap}
        value={Math.min(count, cap)}
        onChange={(e) => setCount(clamp(Number(e.target.value)))}
        className="h-1.5 w-[200px] shrink-0 cursor-pointer appearance-none rounded-full bg-ink-700"
        style={{ accentColor: "#4ADE80" }}
      />

      <div className="inline-flex h-8 shrink-0 items-center rounded-lg border border-ink-700">
        <button type="button" aria-label="One fewer" onClick={() => setCount((n) => clamp(n - 1))} className="grid h-8 w-8 place-items-center text-ink-300 transition hover:text-white">
          <Minus size={13} />
        </button>
        <span className="min-w-[34px] text-center text-[13px] font-extrabold tabular-nums text-white">{Math.min(count, cap)}</span>
        <button type="button" aria-label="One more" onClick={() => setCount((n) => clamp(n + 1))} className="grid h-8 w-8 place-items-center text-ink-300 transition hover:text-white">
          <Plus size={13} />
        </button>
      </div>

      <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold text-ink-400">
        Max price per item
        <Info size={12} className="text-ink-500" />
      </span>
      <div className="flex h-8 w-[130px] shrink-0 items-center rounded-lg border border-ink-700 bg-ink-800 px-2.5">
        <input
          inputMode="decimal"
          value={maxPer}
          onChange={(e) => setMaxPer(e.target.value.replace(/[^\d.]/g, ""))}
          placeholder="0"
          aria-label={`Max price per item in ${currency === "USD" ? "USD" : "SOL"}`}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
        />
        <span className="shrink-0 text-[11px] font-bold text-ink-500">{currency === "USD" ? "USD" : "SOL"}</span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onCollectionOffer}
          className="h-9 shrink-0 rounded-lg border border-ink-700 bg-ink-800 px-4 text-[12.5px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          Make collection offer
        </button>
        <button type="button" className="h-9 shrink-0 rounded-lg bg-green-400 px-5 text-[12.5px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98]">
          {count > 0 && cap > 0 ? `Buy ${Math.min(count, cap)} · ${money(total, currency)}` : "Buy floor"}
        </button>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE ITEM GRID
   ════════════════════════════════════════════════════════════════════ */

/** SIX across by default, four then three as the column narrows (founder
 *  2026-10-08). Measured off the grid's own box rather than a viewport media
 *  query, because the dock can take 518px of it at any viewport width. */
function columnsFor(width: number): number {
  // 1000, not 1100: with the dock retracted at 1680 the grid measures 1098,
  // and a threshold two pixels above that silently served four columns on the
  // exact screen this was designed for.
  if (width >= 1000) return 6;
  if (width >= 700) return 4;
  return 3;
}

function ItemCard({ nft, onOpen, currency }: { nft: DemoNft; onOpen: () => void; currency: Currency }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group block overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      {/* The art is never covered — the hover state belongs to the metrics
          strip underneath it (founder 2026-10-08). */}
      <NftArt nft={nft} className="block aspect-square w-full" />
      <div className="relative">
        <div className="px-3 py-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[12.5px] font-bold text-white">
              {c.name} #{nft.num}
            </span>
            {/* Still grey — it is a rank, not the price — but a step up from
                ink-500/10.5px, which disappeared against the card. */}
            <span className="shrink-0 text-[11.5px] font-semibold tabular-nums text-ink-400">
              #{nft.rank.toLocaleString()}
            </span>
          </div>
          {/* THE PRICE IS THE CARD. Biggest thing in the strip by a clear
              margin (founder 2026-10-08) — nothing else here competes. */}
          <div className="mt-1.5 text-[19px] font-extrabold leading-none tabular-nums tracking-[-0.015em] text-white">
            {money(nft.priceUsd, currency)}
          </div>
          {/* LAST SALE, not a countdown: these are fixed-price listings, not
              auctions. The label is carried as a real uppercase eyebrow so it
              reads as a labelled figure rather than a trailing grey line. */}
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-400">
              Last sale
            </span>
            <span className="truncate text-[12px] font-bold tabular-nums text-ink-200">
              {nft.lastSaleUsd ? money(nft.lastSaleUsd, currency) : "—"}
            </span>
          </div>
        </div>
        {/* Buy now covers the METRICS only — never the art — and spans the
            card so it reads as the buy button, not a chip. */}
        <span className="absolute inset-0 grid translate-y-1 place-items-center bg-ink-800 px-3 opacity-0 transition duration-150 group-hover:translate-y-0 group-hover:opacity-100">
          <span className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-green-400 text-[13.5px] font-extrabold text-ink-950">
            Buy now
          </span>
        </span>
      </div>
    </button>
  );
}

function ItemGrid({
  items,
  currency,
  colOffset,
  onOpen,
}: {
  items: DemoNft[];
  currency: Currency;
  colOffset: number;
  onOpen: (n: DemoNft) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => setCols(columnsFor(el.getBoundingClientRect().width));
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = items;
  // The layout buttons shift the measured default rather than replacing it,
  // so "compact" is still responsive — it is two columns denser than whatever
  // the column currently fits, never a fixed number that overflows.
  const effCols = Math.max(2, cols + colOffset);

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between pb-3">
        <span className="text-[12px] font-bold uppercase tracking-wide text-ink-400">
          {shown.length.toLocaleString()} items
        </span>
      </div>
      <div
        ref={ref}
        data-testid="collection-item-grid"
        className="grid gap-3 pb-8"
        style={{ gridTemplateColumns: `repeat(${effCols}, minmax(0, 1fr))` }}
      >
        {shown.map((n) => (
          <ItemCard key={n.id} nft={n} currency={currency} onOpen={() => onOpen(n)} />
        ))}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE EXPLORE TAB
   ════════════════════════════════════════════════════════════════════

   The collection's landing: four curated rails instead of the full grid,
   each answering one question a buyer actually arrives with — what is
   underpriced, what is rare and available, what has been selling big, and
   what just traded.

   Every rail is the SAME card and the SAME row mechanics; only the ordering
   and the card's sub-line change, because that is the only thing that
   differs between them. Clicking any card opens the semi-expanded modal in
   the dock, exactly as the Items grid does — one way in, from everywhere. */

type RailKind = "deals" | "rare" | "top" | "recent";

const RAILS: { kind: RailKind; title: string; icon: typeof Tag; hint?: string }[] = [
  { kind: "deals", title: "Best Deals", icon: Tag, hint: "Listed furthest below the collection floor." },
  { kind: "rare", title: "Rarest Items for Sale", icon: Gem },
  { kind: "top", title: "Top Sales This Past Week", icon: BarChart3 },
  { kind: "recent", title: "Recent Sales", icon: ShoppingCart },
];

/** The rarity chip's tier colour. Rank is the only input, so the same item
 *  wears the same chip on every rail. */
function rarityTone(rank: number): string {
  if (rank <= 100) return "#F2B872";
  if (rank <= 1000) return "#B5A8E6";
  return "#7FB4E8";
}

function railItems(kind: RailKind): DemoNft[] {
  const listed = c.items_.filter((n) => n.listed);
  switch (kind) {
    case "deals":
      // Furthest under floor, which is what a "deal" is — not simply the
      // cheapest, since the cheapest item is often the floor itself.
      return [...listed]
        .filter((n) => n.lastSaleUsd != null)
        .sort((a, b) => a.priceUsd / (a.lastSaleUsd ?? 1) - b.priceUsd / (b.lastSaleUsd ?? 1))
        .slice(0, 12);
    case "rare":
      return [...listed].sort((a, b) => a.rank - b.rank).slice(0, 12);
    case "top":
      return [...c.items_]
        .filter((n) => n.lastSaleUsd != null)
        .sort((a, b) => (b.lastSaleUsd ?? 0) - (a.lastSaleUsd ?? 0))
        .slice(0, 12);
    case "recent":
      return [...c.items_]
        .filter((n) => n.lastSaleAgoMin != null)
        .sort((a, b) => (a.lastSaleAgoMin ?? 0) - (b.lastSaleAgoMin ?? 0))
        .slice(0, 12);
  }
}

function ago(mins: number | null): string {
  if (mins == null) return "—";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

function ExploreCard({
  nft,
  kind,
  currency,
  width,
  onOpen,
}: {
  nft: DemoNft;
  kind: RailKind;
  currency: Currency;
  width: string;
  onOpen: () => void;
}) {
  // Sales rails lead with what it SOLD for; listing rails lead with the ask.
  const sale = kind === "top" || kind === "recent";
  const lead = sale ? (nft.lastSaleUsd ?? nft.priceUsd) : nft.priceUsd;
  const sub = sale
    ? ago(nft.lastSaleAgoMin)
    : nft.lastSaleUsd
      ? `Last sale ${money(nft.lastSaleUsd, currency)}`
      : "No sales yet";
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ width }}
      className="group block shrink-0 snap-start overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      <NftArt nft={nft} className="block aspect-square w-full" />
      <div className="relative">
        <div className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[12.5px] font-bold text-white">
              {c.name} #{nft.num}
            </span>
            <span
              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold tabular-nums"
              style={{ color: rarityTone(nft.rank) }}
            >
              <svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor" aria-hidden>
                <path d="M12 2 22 12 12 22 2 12z" />
              </svg>
              #{nft.rank.toLocaleString()}
            </span>
          </div>
          <div className="mt-1.5 text-[15px] font-extrabold leading-none tabular-nums text-white">
            {money(lead, currency)}
          </div>
          <div className="mt-1.5 truncate text-[11px] text-ink-400">{sub}</div>
        </div>
        {/* Buy now fills the metrics strip on hover, never the art — the
            same rule the Items grid card follows. Sales rails have nothing
            to buy, so they do not get one. */}
        {!sale && (
          <span className="absolute inset-x-0 bottom-0 flex h-[38px] translate-y-1 items-center justify-between gap-2 bg-green-400 px-3 opacity-0 transition duration-150 group-hover:translate-y-0 group-hover:opacity-100">
            <span className="text-[12.5px] font-extrabold text-ink-950">Buy now</span>
            <span className="text-[12.5px] font-extrabold tabular-nums text-ink-950">
              {money(nft.priceUsd, currency)}
            </span>
          </span>
        )}
      </div>
    </button>
  );
}

/** FIVE TO SIX ACROSS, measured (founder 2026-10-08). The rail reads its own
 *  box, so retracting the dock or collapsing the left nav widens the cards
 *  rather than only revealing more of them. */
function ExploreRail({
  kind,
  title,
  icon: Icon,
  hint,
  currency,
  onOpen,
}: {
  kind: RailKind;
  title: string;
  icon: typeof Tag;
  hint?: string;
  currency: Currency;
  onOpen: (n: DemoNft) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [perView, setPerView] = useState(6);
  const items = useMemo(() => railItems(kind), [kind]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const compute = () => {
      const w = el.getBoundingClientRect().width;
      setPerView(w >= 1000 ? 6 : w >= 760 ? 5 : w >= 560 ? 4 : 3);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const page = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: "smooth" });
  };

  const cardWidth = `calc((100% - ${(perView - 1) * 12}px) / ${perView})`;

  return (
    <section className="pb-7">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-green-400">
          <Icon size={16} />
        </span>
        <h2 className="m-0 truncate text-[22px] font-extrabold tracking-[-0.02em] text-white">
          {title}
        </h2>
        {hint && (
          <span className="shrink-0 text-ink-500" title={hint}>
            <Info size={14} />
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label={`Scroll ${title} left`}
            onClick={() => page(-1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={16} />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${title} right`}
            onClick={() => page(1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={16} className="rotate-180" />
          </button>
        </div>
      </div>
      <div
        ref={trackRef}
        data-testid={`explore-rail-${kind}`}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain"
        style={{ scrollbarWidth: "none" }}
      >
        {items.map((n) => (
          <ExploreCard
            key={n.id}
            nft={n}
            kind={kind}
            currency={currency}
            width={cardWidth}
            onOpen={() => onOpen(n)}
          />
        ))}
      </div>
    </section>
  );
}

function ExploreTab({
  currency,
  onOpen,
}: {
  currency: Currency;
  onOpen: (n: DemoNft) => void;
}) {
  return (
    <div className="min-w-0 flex-1 pt-5">
      {RAILS.map((r) => (
        <ExploreRail key={r.kind} {...r} currency={currency} onOpen={onOpen} />
      ))}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE 404 TOKENS TAB
   ════════════════════════════════════════════════════════════════════

   NOT a token search — that is the DEX's job. This tab is the ONE token
   pegged to this collection, which is what a 404 hybrid is, and the label
   says "404 Tokens" so nobody arrives here looking for the screener.

   Ported from the reference one-to-one: token header, price with its market
   cap line, timeframe pills, the area chart, the swap panel on the right,
   and the metrics row beneath. Two colour changes the founder called —
   the chart and the Connect Wallet button are Sigma green, not blue — plus
   our palette and corner scale wherever the two disagree. */

const TF = ["15m", "1h", "1d", "7d", "30d", "1y", "All"] as const;

function TokenAreaChart({ series }: { series: number[] }) {
  const W = 1000;
  const H = 340;
  const pts = series.map((v, i) => `${(i / (series.length - 1)) * W},${H - v * (H - 24) - 12}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-full w-full" role="img" aria-label={`${DEMO_PEGGED_TOKEN.ticker} price`}>
      <defs>
        <linearGradient id="tok404-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4ADE80" stopOpacity="0.30" />
          <stop offset="100%" stopColor="#4ADE80" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill="url(#tok404-fill)" />
      <polyline points={pts.join(" ")} fill="none" stroke="#4ADE80" strokeWidth="2" strokeLinejoin="round" />
      <circle
        cx={W}
        cy={H - series[series.length - 1] * (H - 24) - 12}
        r="4"
        fill="#4ADE80"
        stroke="#0e100e"
        strokeWidth="2"
      />
    </svg>
  );
}

function TokenMetric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">{label}</div>
      <div className="mt-1.5 truncate text-[15px] font-extrabold tabular-nums text-white">{children}</div>
    </div>
  );
}

/** The swap ticket. Asset PICKERS name the asset (that is what you hold);
 *  every VALUE beside them is USD through money(), so the currency toggle
 *  still governs the figures. */
function TokenSwapPanel({ currency }: { currency: Currency }) {
  const t = DEMO_PEGGED_TOKEN;
  const [side, setSide] = useState<"Buy" | "Sell" | "Perpetuals">("Buy");
  const [pay, setPay] = useState("");
  const payUsd = Number(pay) * SOL_USD || 0;

  return (
    <aside className="flex w-[400px] shrink-0 flex-col gap-3 self-start">
      <div className="flex items-center gap-2">
        <div className="inline-flex items-center gap-1 rounded-xl border border-ink-700 p-1">
          {(["Buy", "Sell", "Perpetuals"] as const).map((s2) => (
            <button
              key={s2}
              type="button"
              onClick={() => setSide(s2)}
              aria-pressed={side === s2}
              className={cn(
                "inline-flex h-8 items-center rounded-lg px-3.5 text-[12.5px] font-bold transition-all duration-150 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                side === s2 ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {s2}
            </button>
          ))}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-[11.5px] font-bold text-ink-400">
          AUTO <span className="text-white">1%</span>
          <button type="button" aria-label="Swap settings" className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white">
            <Settings size={14} />
          </button>
        </span>
      </div>

      <div className="relative flex flex-col gap-1.5">
        {/* PAY WITH */}
        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="text-[12px] font-bold text-ink-400">Pay with</div>
          <div className="mt-2 flex items-center gap-3">
            <input
              inputMode="decimal"
              value={pay}
              onChange={(e) => setPay(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="0"
              aria-label="Amount to pay"
              className="min-w-0 flex-1 bg-transparent text-[30px] font-extrabold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
            />
            <button type="button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[13px] font-bold text-white transition hover:border-white/20">
              <span className="grid h-5 w-5 place-items-center rounded-full bg-green-400/20 text-[9px] font-black text-green-300">S</span>
              SOL
              <ChevronDown size={13} className="text-ink-400" />
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums text-ink-400">
            <span className="flex items-center gap-1">
              {money(payUsd, currency)}
              <ArrowUpDown size={11} />
            </span>
            <span>{(Number(pay) || 0).toFixed(2)} SOL</span>
          </div>
        </div>

        {/* The flip control straddling the two cards. */}
        <button
          type="button"
          aria-label="Flip direction"
          className="absolute left-1/2 top-1/2 z-10 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg border border-ink-700 bg-ink-900 text-ink-300 transition hover:border-white/20 hover:text-white"
        >
          <ArrowDown size={14} />
        </button>

        {/* RECEIVE */}
        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="text-[12px] font-bold text-ink-400">Receive</div>
          <div className="mt-2 flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-[30px] font-extrabold tabular-nums text-ink-500">
              {payUsd > 0 ? (payUsd / t.priceUsd).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—"}
            </span>
            <button type="button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[13px] font-bold text-white transition hover:border-white/20">
              <NftArt nft={c.items_[0]} className="h-5 w-5 rounded-full" />
              {t.ticker}
              <ChevronDown size={13} className="text-ink-400" />
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums text-ink-400">
            <span>{money(payUsd, currency)}</span>
            <span>
              {payUsd > 0 ? (payUsd / t.priceUsd).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "0.00"} {t.ticker}
            </span>
          </div>
        </div>
      </div>

      {/* GREEN, not the reference's blue (founder 2026-10-08). */}
      <button
        type="button"
        className="h-12 rounded-xl bg-green-400 text-[14px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.99]"
      >
        Connect Wallet
      </button>
    </aside>
  );
}

function TokensTab({ currency }: { currency: Currency }) {
  const t = DEMO_PEGGED_TOKEN;
  const [tf, setTf] = useState<(typeof TF)[number]>("7d");
  const buyShare = (t.buys7d / (t.buys7d + t.sells7d)) * 100;

  return (
    <div className="flex gap-6 px-5 pb-8 pt-5" data-testid="tokens-404-tab">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Token header. */}
        <div className="flex items-center gap-2.5">
          <NftArt nft={c.items_[0]} className="h-7 w-7 shrink-0 rounded-full" />
          <span className="truncate text-[17px] font-extrabold text-white">{t.name}</span>
          <span className="shrink-0 text-[17px] font-extrabold text-ink-400">{t.ticker}</span>
          {t.verified && <Seal size={15} />}
          <button type="button" aria-label="Copy token address" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:text-white">
            <Copy size={14} />
          </button>
          <button type="button" aria-label="Chart settings" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:text-white">
            <AlignJustify size={14} />
          </button>
          <button type="button" aria-label="Telegram" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:text-white">
            <Send size={14} />
          </button>
          <button type="button" aria-label="More" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:text-white">
            <MoreHorizontal size={15} />
          </button>
        </div>

        {/* Price + the timeframe strip on its eyeline. */}
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[36px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
              ${t.priceUsd.toFixed(6)}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-400">
              <span>
                Market cap: <b className="font-bold text-white">{compactMoney(t.marketCapUsd, currency)}</b>
              </span>
              <span>
                7d Change:{" "}
                <b className={cn("font-bold", t.change7dPct >= 0 ? "text-green-400" : "text-rose-400")}>
                  {t.change7dPct > 0 ? "+" : ""}
                  {t.change7dPct}%
                </b>
              </span>
              <span className="tabular-nums">Oct 8, 2026, 10:21 PM</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-950/60 p-0.5">
              {TF.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTf(f)}
                  aria-pressed={tf === f}
                  className={cn(
                    "h-7 rounded-md px-2 text-[11px] font-extrabold tabular-nums transition",
                    tf === f ? "bg-[#242824] text-white" : "text-ink-500 hover:text-white"
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
            <span className="inline-flex h-8 items-center gap-1 rounded-lg border border-ink-700 bg-ink-800 px-2 text-[11.5px] font-bold text-ink-200">
              1h <ChevronDown size={12} />
            </span>
            {[TrendingUp, BarChart3, Users].map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={["Line", "Candles", "Holders"][i]}
                title={["Line", "Candles", "Holders"][i]}
                className={cn(
                  "grid h-8 w-8 place-items-center rounded-lg border transition",
                  i === 0
                    ? "border-green-400/50 bg-green-400/10 text-green-300"
                    : "border-ink-700 bg-ink-800 text-ink-400 hover:border-white/20 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-[340px] min-h-0">
          <TokenAreaChart series={t.series} />
        </div>

        {/* Metrics row. */}
        <div className="mt-5 grid grid-cols-4 gap-x-6 gap-y-5 border-t border-ink-700 pt-4 xl:grid-cols-8">
          <TokenMetric label="Market cap">{compactMoney(t.marketCapUsd, currency)}</TokenMetric>
          <TokenMetric label="FDV">{compactMoney(t.fdvUsd, currency)}</TokenMetric>
          <TokenMetric label="Holders">{t.holders.toLocaleString()}</TokenMetric>
          <TokenMetric label="1D volume">{compactMoney(t.vol1dUsd, currency)}</TokenMetric>
          <TokenMetric label="7D volume">{compactMoney(t.vol7dUsd, currency)}</TokenMetric>
          <TokenMetric label="1D / 7D price">
            <span className={t.change1dPct >= 0 ? "text-green-400" : "text-rose-400"}>{t.change1dPct}%</span>
            <span className="text-ink-600"> / </span>
            <span className={t.change7dPct >= 0 ? "text-green-400" : "text-rose-400"}>{t.change7dPct}%</span>
          </TokenMetric>
          <TokenMetric label="7D change">
            <span className={t.change7dPct >= 0 ? "text-green-400" : "text-rose-400"}>{t.change7dPct}%</span>
          </TokenMetric>
          <div className="min-w-0">
            <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
              Buys / sells · 7D
            </div>
            <div className="mt-1.5 truncate text-[15px] font-extrabold tabular-nums">
              <span className="text-green-400">{t.buys7d.toLocaleString()}</span>
              <span className="text-ink-600"> / </span>
              <span className="text-rose-400">{t.sells7d.toLocaleString()}</span>
            </div>
            {/* The split bar under the pair — the reference's own device. */}
            <div className="mt-1.5 flex h-[3px] w-full overflow-hidden rounded-full">
              <span className="bg-green-400" style={{ width: `${buyShare}%` }} aria-hidden />
              <span className="flex-1 bg-rose-400" aria-hidden />
            </div>
          </div>
        </div>
      </div>

      <TokenSwapPanel currency={currency} />
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE OFFERS TAB
   ════════════════════════════════════════════════════════════════════

   The collection's bid side: trait-level bids on the left, the price-level
   book on the right. Ported from the reference, with our palette and the
   USD display rule — every figure here renders through money(), so the
   footer's toggle is the only thing that ever names the underlying asset.
   The swap behind a fill is silent and never surfaced. */

/** Stacked bidder avatars. SQUARE rounded corners, not the reference's
 *  circles — Sigma has no circular avatar anywhere (the branding pass
 *  deleted CircleAvatar outright). Each one is its own link: a bidder is a
 *  Sigma account, so the face goes to their profile rather than being
 *  decoration on a row. */
function BidderStack({ idx, count }: { idx: number[]; count: number }) {
  const router = useRouter();
  const shown = idx.slice(0, 4);
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="flex items-center">
        {shown.map((i, k) => {
          const p = PERSONAS[i % PERSONAS.length];
          return (
            <button
              key={`${p.username}-${k}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/profile/${p.username}`);
              }}
              aria-label={`@${p.username}`}
              title={`@${p.username}`}
              className={cn(
                "relative block h-6 w-6 shrink-0 overflow-hidden rounded-md ring-2 ring-ink-900 transition hover:z-10 hover:ring-green-400",
                k > 0 && "-ml-2"
              )}
              style={{ zIndex: shown.length - k }}
            >
              {p.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center bg-ink-800 text-[10px] font-black text-ink-300">
                  {p.username[0]?.toUpperCase()}
                </span>
              )}
            </button>
          );
        })}
      </span>
      <span className="w-4 shrink-0 text-right text-[12.5px] font-bold tabular-nums text-ink-300">
        {count}
      </span>
    </span>
  );
}

function OffersTab({
  currency,
  onCollectionOffer,
}: {
  currency: Currency;
  onCollectionOffer: () => void;
}) {
  const [q, setQ] = useState("");
  const traits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return DEMO_TRAIT_OFFERS.filter(
      (t) =>
        !needle ||
        t.trait.toLowerCase().includes(needle) ||
        t.category.toLowerCase().includes(needle)
    );
  }, [q]);

  const maxVol = Math.max(...DEMO_OFFER_BOOK.map((l) => l.volumeUsd));
  const COLS = "grid grid-cols-[minmax(0,88px)_minmax(0,1fr)_minmax(0,150px)_70px_minmax(0,120px)] items-center gap-x-4";

  return (
    <div className="flex gap-6 px-5 pb-8" data-testid="offers-tab">
      {/* ── TRAITS ─────────────────────────────────────────────────── */}
      <aside className="flex w-[290px] shrink-0 flex-col self-start pt-4">
        <div className="flex items-center gap-1.5 pb-3">
          <span className="text-[14px] font-extrabold text-white">Traits</span>
          <Info size={13} className="text-ink-500" />
        </div>
        <label className="flex h-9 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
          <Search size={14} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search for trait"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </label>

        <div className="mt-4 flex items-baseline justify-between border-b border-ink-700 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
          <span>Trait</span>
          <span>Top offer</span>
        </div>
        <div className="no-scrollbar max-h-[520px] min-h-0 overflow-y-auto" style={{ scrollbarWidth: "none" }}>
          {traits.map((t) => (
            <button
              key={`${t.category}:${t.trait}`}
              type="button"
              className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:bg-white/[0.03]"
            >
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-extrabold uppercase text-white">{t.trait}</span>
                  {/* The rarity pill — amber, the reference's own cue that
                      this is a scarcity figure and not a price. */}
                  <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-300">
                    {t.rarityPct}%
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
                  {t.category}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[12.5px] font-extrabold tabular-nums text-white">
                  {money(t.topOfferUsd, currency)}
                </span>
                <span className="mt-0.5 block text-[10.5px] font-bold tabular-nums text-ink-500">
                  VOL: {money(t.volumeUsd, currency)}
                </span>
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onCollectionOffer}
          className="mt-4 h-11 shrink-0 rounded-xl bg-green-400 text-[13.5px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98]"
        >
          Make collection offer
        </button>
      </aside>

      {/* ── THE BOOK ───────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3">
          <span className="text-[14px] font-extrabold tabular-nums text-white">
            {DEMO_OFFER_TOTALS.count} offers
          </span>
          <span className="text-[12.5px] text-ink-400">
            Total collection offers{" "}
            <b className="font-extrabold tabular-nums text-white">
              {money(DEMO_OFFER_TOTALS.volumeUsd, currency)}
            </b>
          </span>
        </div>

        <div className={cn(COLS, "border-b border-ink-700 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500")}>
          <span>Trait</span>
          <span>Offer price</span>
          <span className="text-right">Volume</span>
          <span className="text-right">Offers</span>
          <span className="text-right">Bidders</span>
        </div>

        <div>
          {DEMO_OFFER_BOOK.map((l, i) => (
            <div
              key={i}
              className={cn(COLS, "border-b border-ink-700/40 py-1.5 transition-colors hover:bg-white/[0.03]")}
            >
              {/* The trait column: a collection offer can be narrowed to one
                  trait, so a level says which — "Any" when it is not. */}
              <span className="truncate text-[11.5px] font-bold uppercase tracking-wide">
                {l.trait ? (
                  <span className="text-amber-300">{l.trait}</span>
                ) : (
                  <span className="text-ink-500">Any</span>
                )}
              </span>

              {/* OFFER PRICE — the depth bar IS the cell background, which
                  is how the reference reads the book at a glance: the wider
                  the green, the more size resting at that price. */}
              <span className="relative block h-9">
                <span
                  className="absolute inset-y-0 left-0 rounded-md bg-green-500/[0.14]"
                  style={{ width: `${Math.max(8, (l.volumeUsd / maxVol) * 100)}%` }}
                  aria-hidden
                />
                <span className="relative flex h-full items-center pl-2.5 text-[13px] font-extrabold tabular-nums text-white">
                  {money(l.priceUsd, currency)}
                </span>
              </span>

              <span className="text-right text-[12.5px] font-bold tabular-nums text-ink-200">
                {money(l.volumeUsd, currency)}
              </span>
              <span className="text-right text-[12.5px] font-bold tabular-nums text-ink-300">
                {l.offers}
              </span>
              <BidderStack idx={l.bidders} count={l.offers} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE HOLDERS TAB
   ════════════════════════════════════════════════════════════════════

   The collection's cap table. Ported from the reference, with two things it
   does not have: Sigma identity on the rows (a holder with an account gets
   their @handle, square avatar and badges; a bare wallet honestly prints
   its address) and the USD display rule, so every figure runs through
   money() and the footer toggle is the only thing that names the
   underlying. */

const HOLDER_SORTS = ["Most owned", "Least owned", "Highest value", "Largest portfolio %"] as const;
type HolderSort = (typeof HOLDER_SORTS)[number];

function HoldersTab({ currency }: { currency: Currency }) {
  const router = useRouter();
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [applied, setApplied] = useState<{ min: number; max: number } | null>(null);
  const [profilesOnly, setProfilesOnly] = useState(true);
  const [sort, setSort] = useState<HolderSort>("Most owned");
  const [sortOpen, setSortOpen] = useState(false);
  const [dense, setDense] = useState(false);

  const supply = c.items;
  const rows = useMemo(() => {
    let r = DEMO_HOLDERS.filter((h) => (profilesOnly ? h.personaIdx !== null : true));
    if (applied) r = r.filter((h) => h.owned >= applied.min && h.owned <= applied.max);
    const valued = r.map((h) => ({ ...h, valueUsd: h.owned * c.floorUsd }));
    switch (sort) {
      case "Least owned": return valued.sort((a, b) => a.owned - b.owned);
      case "Highest value": return valued.sort((a, b) => b.valueUsd - a.valueUsd);
      case "Largest portfolio %": return valued.sort((a, b) => b.portfolioPct - a.portfolioPct);
      default: return valued.sort((a, b) => b.owned - a.owned);
    }
  }, [profilesOnly, applied, sort]);

  const COLS =
    "grid grid-cols-[minmax(0,1fr)_78px_84px_minmax(0,186px)_minmax(0,110px)_84px] items-center gap-x-4";

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="holders-tab">
      {/* ── FILTERS ────────────────────────────────────────────────── */}
      <aside className="w-[260px] shrink-0 self-start">
        <div className="flex items-center justify-between pb-3">
          <span className="text-[13.5px] font-extrabold text-white">Quantity owned</span>
          <ChevronDown size={14} className="rotate-180 text-ink-400" />
        </div>
        <div className="flex items-center gap-2">
          <input
            inputMode="numeric"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/\D/g, ""))}
            placeholder="Min"
            aria-label="Minimum owned"
            className="h-9 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
          />
          <span className="shrink-0 text-[12px] text-ink-500">to</span>
          <input
            inputMode="numeric"
            value={max}
            onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))}
            placeholder="Max"
            aria-label="Maximum owned"
            className="h-9 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() =>
            setApplied(
              min === "" && max === ""
                ? null
                : { min: Number(min) || 0, max: Number(max) || Infinity }
            )
          }
          className="mt-3 h-9 w-full rounded-lg border border-ink-700 bg-ink-800 text-[12.5px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          Apply
        </button>

        <div className="mt-6 border-t border-ink-700 pt-4 text-[13.5px] font-extrabold text-white">
          Traits
        </div>
        {c.traitCategories.map((t) => (
          <Section key={t.name} title={t.name} count={t.count} />
        ))}
      </aside>

      {/* ── THE TABLE ──────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label="Hide filters"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={15} />
          </button>
          {/* Profiles ⇄ All. Profiles is the default: a cap table of bare
              addresses tells you nothing a block explorer doesn't. */}
          <button
            type="button"
            onClick={() => setProfilesOnly(true)}
            aria-pressed={profilesOnly}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition",
              profilesOnly ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
            )}
          >
            <UserRound size={14} />
            Profiles
          </button>
          <button
            type="button"
            onClick={() => setProfilesOnly(false)}
            aria-pressed={!profilesOnly}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition",
              !profilesOnly ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
            )}
          >
            <AlignJustify size={14} />
            All
          </button>

          <div className="relative ml-auto shrink-0">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={sortOpen}
              onClick={() => setSortOpen((o) => !o)}
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12.5px] font-bold text-white transition hover:border-white/20"
            >
              {sort}
              <ChevronDown size={13} className="text-ink-400" />
            </button>
            {sortOpen && (
              <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[190px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                {HOLDER_SORTS.map((o) => (
                  <button
                    key={o}
                    type="button"
                    role="menuitemradio"
                    aria-checked={o === sort}
                    onClick={() => {
                      setSort(o);
                      setSortOpen(false);
                    }}
                    className={cn(
                      "flex w-full rounded-md px-2.5 py-1.5 text-left text-[12px] font-semibold transition-colors",
                      o === sort ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {o}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="inline-flex shrink-0 items-center rounded-lg border border-ink-700 p-0.5">
            {[Rows3, AlignJustify].map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={i === 0 ? "Comfortable rows" : "Dense rows"}
                aria-pressed={dense === (i === 1)}
                onClick={() => setDense(i === 1)}
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-md transition-colors",
                  dense === (i === 1) ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className={cn(COLS, "border-b border-ink-700 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500")}>
          <span>Profile</span>
          <span>Owned</span>
          <span>% Owned</span>
          <span>Items</span>
          <span className="text-right">Est. value</span>
          <span className="text-right">Est. portfolio %</span>
        </div>

        <div>
          {rows.map((h) => {
            const p = h.personaIdx != null ? PERSONAS[h.personaIdx] : null;
            const pct = (h.owned / supply) * 100;
            return (
              <button
                key={h.handle}
                type="button"
                onClick={() => p && router.push(`/profile/${p.username}`)}
                className={cn(
                  COLS,
                  "w-full border-b border-ink-700/40 text-left transition-colors hover:bg-white/[0.03]",
                  dense ? "py-1.5" : "py-2.5"
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {/* Square rounded avatar — the house shape. */}
                  <span className="relative block h-8 w-8 shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-ink-700">
                    {p?.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[11px] font-black text-ink-400">
                        {h.handle[0]?.toUpperCase()}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 leading-tight">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[13px] font-bold text-white">
                        {p ? `@${p.username}` : h.handle}
                      </span>
                      {p && p.badges.length > 0 && <BadgeRow badges={p.badges} size={12} max={2} />}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-500">
                      {h.wallet}
                    </span>
                  </span>
                </span>

                {/* OWNED — the lit box the reference uses, so the count is
                    the row's anchor rather than one number among six. */}
                <span className="inline-flex h-7 w-fit items-center rounded-md bg-green-500/[0.12] px-2.5 text-[12.5px] font-extrabold tabular-nums text-white">
                  {h.owned}
                </span>

                <span className="text-[12.5px] font-bold tabular-nums text-ink-200">
                  {pct.toFixed(2)}%
                </span>

                {/* Four thumbs then the remainder as a count — the strip is
                    a sample of the holding, not the holding. */}
                <span className="flex items-center gap-1.5">
                  {h.items.map((ix, k) => (
                    <NftArt key={k} nft={c.items_[ix]} className="h-8 w-8 shrink-0 rounded-md" />
                  ))}
                  {h.owned > 4 && (
                    <span className="shrink-0 text-[11.5px] font-bold tabular-nums text-ink-400">
                      +{h.owned - 4}
                    </span>
                  )}
                </span>

                <span className="text-right text-[12.5px] font-extrabold tabular-nums text-white">
                  {money(h.valueUsd, currency)}
                </span>
                <span className="text-right text-[12.5px] font-bold tabular-nums text-ink-200">
                  {h.portfolioPct}%
                </span>
              </button>
            );
          })}
          {rows.length === 0 && (
            <div className="px-4 py-12 text-center text-[12.5px] text-ink-400">
              No holders in that range.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE TRAITS TAB
   ════════════════════════════════════════════════════════════════════

   A board of every trait in the collection — thumbnail mosaic, name, type,
   floor and top offer, with the carrying count in the corner. Built from
   traitCards(), which reads the collection's OWN items, so the number of
   cards and the groupings follow whatever that collection happens to have
   rather than any hand-kept list.

   Clicking a card hands its trait to the Items tab's search, which already
   matches on traits — one filter path, not a second one. */

const TRAIT_SORTS = ["Highest floor", "Lowest floor", "Rarest", "Most common", "Top offer"] as const;
type TraitSort = (typeof TRAIT_SORTS)[number];

function TraitCard({
  card,
  currency,
  width,
  onPick,
}: {
  card: DemoTraitCard;
  currency: Currency;
  width: string;
  onPick: () => void;
}) {
  const pad = [...card.samples];
  while (pad.length < 4) pad.push(pad[pad.length - 1] ?? 0);
  return (
    <button
      type="button"
      onClick={onPick}
      style={{ width }}
      title={`Show ${card.value} items`}
      className="group block overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      <span className="relative block">
        {/* 2×2 mosaic — four of the items that carry it, which says more
            about a trait than one example does. */}
        <span className="grid grid-cols-2">
          {pad.map((ix, k) => (
            <NftArt key={k} nft={c.items_[ix]} className="block aspect-square w-full" />
          ))}
        </span>
        {/* How many items carry it, in the corner the reference uses. */}
        <span className="absolute right-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-white backdrop-blur-sm">
          +{card.count}
        </span>
      </span>
      <span className="block px-3 py-2.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
            {card.category}
          </span>
          <span className="truncate text-[13px] font-extrabold text-white">{card.value}</span>
        </span>
        <span className="mt-2 flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">Floor</span>
          <span className="text-[12.5px] font-extrabold tabular-nums text-white">
            {card.floorUsd == null ? "—" : money(card.floorUsd, currency)}
          </span>
        </span>
        <span className="mt-1 flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">Top offer</span>
          <span className="text-[12.5px] font-bold tabular-nums text-ink-300">
            {card.topOfferUsd == null ? "—" : money(card.topOfferUsd, currency)}
          </span>
        </span>
      </span>
    </button>
  );
}

function TraitsTab({
  currency,
  onPickTrait,
}: {
  currency: Currency;
  onPickTrait: (value: string) => void;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<TraitSort>("Highest floor");
  const [sortOpen, setSortOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(6);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const compute = () => {
      const w = el.getBoundingClientRect().width;
      setCols(w >= 1080 ? 6 : w >= 860 ? 5 : w >= 640 ? 4 : 3);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cards = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = traitCards(c).filter(
      (t) =>
        !needle ||
        t.value.toLowerCase().includes(needle) ||
        t.category.toLowerCase().includes(needle)
    );
    const hi = (n: number | null) => (n == null ? -1 : n);
    const lo = (n: number | null) => (n == null ? Infinity : n);
    switch (sort) {
      case "Lowest floor": return all.sort((a, b) => lo(a.floorUsd) - lo(b.floorUsd));
      case "Rarest": return all.sort((a, b) => a.count - b.count);
      case "Most common": return all.sort((a, b) => b.count - a.count);
      case "Top offer": return all.sort((a, b) => hi(b.topOfferUsd) - hi(a.topOfferUsd));
      default: return all.sort((a, b) => hi(b.floorUsd) - hi(a.floorUsd));
    }
  }, [q, sort]);

  const cardWidth = `calc((100% - ${(cols - 1) * 12}px) / ${cols})`;

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="traits-tab">
      {/* The Holders tab's own filter panel. */}
      <aside className="w-[260px] shrink-0 self-start">
        <div className="pb-1 text-[13.5px] font-extrabold text-white">Traits</div>
        {c.traitCategories.map((t) => (
          <Section key={t.name} title={t.name} count={t.count} />
        ))}
      </aside>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label="Hide filters"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={15} />
          </button>
          <label className="flex h-8 w-[340px] shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by item or trait"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
            />
          </label>

          <div className="relative ml-auto shrink-0">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={sortOpen}
              onClick={() => setSortOpen((o) => !o)}
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12.5px] font-bold text-white transition hover:border-white/20"
            >
              {sort}
              <ChevronDown size={13} className="text-ink-400" />
            </button>
            {sortOpen && (
              <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[170px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                {TRAIT_SORTS.map((o) => (
                  <button
                    key={o}
                    type="button"
                    role="menuitemradio"
                    aria-checked={o === sort}
                    onClick={() => {
                      setSort(o);
                      setSortOpen(false);
                    }}
                    className={cn(
                      "flex w-full rounded-md px-2.5 py-1.5 text-left text-[12px] font-semibold transition-colors",
                      o === sort ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {o}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="inline-flex shrink-0 items-center rounded-lg border border-ink-700 p-0.5">
            {[Grid2x2, LayoutGrid, Grid3x3].map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={["Large", "Default", "Compact"][i]}
                aria-pressed={i === 1}
                onClick={() => setCols(i === 0 ? 4 : i === 1 ? 6 : 8)}
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-md transition-colors",
                  i === 1 ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className="pb-3 text-[12px] font-bold uppercase tracking-wide text-ink-400">
          {cards.length.toLocaleString()} traits
        </div>

        <div ref={gridRef} data-testid="traits-grid" className="flex flex-wrap gap-3">
          {cards.map((card) => (
            <TraitCard
              key={card.key}
              card={card}
              currency={currency}
              width={cardWidth}
              onPick={() => onPickTrait(card.value)}
            />
          ))}
          {cards.length === 0 && (
            <div className="w-full px-4 py-12 text-center text-[12.5px] text-ink-400">
              No traits match “{q}”.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE ACTIVITY TAB
   ════════════════════════════════════════════════════════════════════

   The collection's tape. Ported from the reference, with Sigma identity on
   the From / To cells — square avatar, real @handle, badges — and the USD
   display rule throughout.

   IT IS A LIVE FEED, so it PAUSES ON HOVER: rows arrive on an interval, and
   a feed that reshuffles under the cursor makes the row you were reading
   unclickable. The banner says so while it is held, which is the
   reference's own device. */

const EVENT_FILTERS = ["Sale", "Mint", "Transfer"] as const;
const SUB_FILTERS = ["Listing", "Item Offer", "Collection Offer", "Trait Offer", "Airdrop"] as const;

const EVENT_ICON: Record<ActivityEvent, { icon: typeof Tag; tone: string }> = {
  Sale: { icon: ShoppingCart, tone: "text-green-300" },
  Mint: { icon: Sparkles, tone: "text-sky-300" },
  Transfer: { icon: ArrowUpDown, tone: "text-ink-300" },
  Listing: { icon: Tag, tone: "text-amber-300" },
  "Item Offer": { icon: Gem, tone: "text-violet-300" },
  "Collection Offer": { icon: Gem, tone: "text-violet-300" },
  "Trait Offer": { icon: Gem, tone: "text-fuchsia-300" },
  Airdrop: { icon: Send, tone: "text-ink-300" },
};

function ActivityParty({ idx, label }: { idx: number | null; label: string }) {
  const router = useRouter();
  const p = idx != null ? PERSONAS[idx % PERSONAS.length] : null;
  const go = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (p) router.push(`/profile/${p.username}`);
  };
  return (
    <button
      type="button"
      onClick={go}
      disabled={!p}
      aria-label={p ? `@${p.username}` : label}
      className={cn(
        "flex min-w-0 items-center gap-2 text-left",
        p ? "transition-colors hover:text-white" : "cursor-default"
      )}
    >
      <span className="relative block h-7 w-7 shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-ink-700">
        {p?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-[10px] font-black text-ink-400">
            {label[0]?.toUpperCase()}
          </span>
        )}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-[12.5px] font-bold text-ink-200">
          {p ? `@${p.username}` : label}
        </span>
        {p && p.badges.length > 0 && <BadgeRow badges={p.badges} size={11} max={2} />}
      </span>
    </button>
  );
}

function ActivityTab({ currency }: { currency: Currency }) {
  const router = useRouter();
  const [events, setEvents] = useState<Set<string>>(new Set(["Sale", "Mint"]));
  const [paused, setPaused] = useState(false);
  const [feed, setFeed] = useState(DEMO_COLLECTION_ACTIVITY);
  const tapeRef = useRef<HTMLDivElement>(null);

  /** NATIVE mouseenter/mouseleave, not React's onMouseEnter. React
   *  synthesises those two from delegated mouseover/mouseout at the root and
   *  decides with a relatedTarget check — which is correct for a real
   *  pointer and silently does nothing for a dispatched event, so the pause
   *  looked wired and was not. The native pair fires either way. */
  useEffect(() => {
    const el = tapeRef.current;
    if (!el) return;
    const on = () => setPaused(true);
    const off = () => setPaused(false);
    el.addEventListener("mouseenter", on);
    el.addEventListener("mouseleave", off);
    return () => {
      el.removeEventListener("mouseenter", on);
      el.removeEventListener("mouseleave", off);
    };
  }, []);

  const toggle = (e: string) =>
    setEvents((s) => {
      const next = new Set(s);
      if (next.has(e)) next.delete(e);
      else next.add(e);
      return next;
    });

  /** The tape moves. Held while the cursor is over it — see the note up
   *  top; this is the whole reason the banner exists. */
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      setFeed((f) => {
        const next = [...f];
        const row = next.pop();
        if (!row) return f;
        return [{ ...row, id: `${row.id}-${Date.now()}`, agoMin: 1 }, ...next];
      });
    }, 3200);
    return () => window.clearInterval(id);
  }, [paused]);

  const rows = useMemo(
    () => (events.size === 0 ? feed : feed.filter((r) => events.has(r.event))),
    [feed, events]
  );

  const COLS =
    "grid grid-cols-[112px_minmax(0,1fr)_minmax(0,110px)_44px_minmax(0,92px)_minmax(0,150px)_minmax(0,150px)_82px] items-center gap-x-4";

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="activity-tab">
      {/* ── FILTERS ────────────────────────────────────────────────── */}
      <aside className="w-[260px] shrink-0 self-start">
        <div className="flex items-center justify-between pb-3">
          <span className="text-[13.5px] font-extrabold text-white">Status</span>
          <ChevronDown size={14} className="rotate-180 text-ink-400" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setEvents(new Set())}
            aria-pressed={events.size === 0}
            className={cn(
              "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition",
              events.size === 0 ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
            )}
          >
            All
          </button>
          {[...EVENT_FILTERS, ...SUB_FILTERS].map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => toggle(e)}
              aria-pressed={events.has(e)}
              className={cn(
                "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition",
                events.has(e) ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {e}
            </button>
          ))}
        </div>

        <div className="mt-5">
          <Section title="Marketplaces" />
        </div>

        <div className="mt-4 pt-1 text-[13.5px] font-extrabold text-white">Traits</div>
        {c.traitCategories.map((t) => (
          <Section key={t.name} title={t.name} count={t.count} />
        ))}
      </aside>

      {/* ── THE TAPE ───────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label="Hide filters"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={15} />
          </button>
          {[...events].map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => toggle(e)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12.5px] font-bold text-white transition hover:border-white/20"
            >
              {e}
              <X size={12} className="text-ink-400" />
            </button>
          ))}
          {events.size > 0 && (
            <button
              type="button"
              onClick={() => setEvents(new Set())}
              className="inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-[12.5px] font-bold text-ink-300 transition hover:text-white"
            >
              Clear
            </button>
          )}
          <div className="ml-auto inline-flex shrink-0 items-center rounded-lg border border-ink-700 p-0.5">
            {[Rows3, AlignJustify].map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={i === 0 ? "Comfortable" : "Dense"}
                aria-pressed={i === 0}
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-md transition-colors",
                  i === 0 ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className={cn(COLS, "border-b border-ink-700 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500")}>
          <span>Event</span>
          <span>Item</span>
          <span>Price</span>
          <span>Qty</span>
          <span>Rarity</span>
          <span>From</span>
          <span>To</span>
          <span className="text-right">Time</span>
        </div>

        <div
          ref={tapeRef}
          className="relative"
          data-testid="activity-tape"
          data-paused={paused ? "true" : "false"}
        >
          {rows.map((r) => {
            const E = EVENT_ICON[r.event];
            const item = c.items_[r.itemIdx];
            return (
              <div
                key={r.id}
                role="button"
                tabIndex={0}
                onClick={() => router.push(`/preview?view=nft&id=${item.id}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") router.push(`/preview?view=nft&id=${item.id}`);
                }}
                className={cn(COLS, "cursor-pointer border-b border-ink-700/40 py-2 transition-colors hover:bg-white/[0.03]")}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-md border border-ink-700 bg-ink-800", E.tone)}>
                    <E.icon size={13} />
                  </span>
                  <span className="truncate text-[12.5px] font-bold text-white">{r.event}</span>
                </span>

                <span className="flex min-w-0 items-center gap-2.5">
                  <NftArt nft={item} className="h-8 w-8 shrink-0 rounded-md" />
                  <span className="truncate text-[12.5px] font-bold text-white">
                    {c.name} #{item.num}
                  </span>
                </span>

                <span className="truncate text-[12.5px] font-extrabold tabular-nums text-white">
                  {r.priceUsd == null ? "—" : money(r.priceUsd, currency)}
                </span>
                <span className="text-[12.5px] tabular-nums text-ink-300">{r.qty}</span>
                <span className="truncate text-[12.5px] font-bold tabular-nums" style={{ color: rarityTone(r.rank) }}>
                  #{r.rank.toLocaleString()}
                </span>

                <ActivityParty idx={r.fromIdx} label={r.fromLabel} />
                <ActivityParty idx={r.toIdx} label={r.toLabel} />

                <span className="flex items-center justify-end gap-1 text-[11.5px] tabular-nums text-ink-400">
                  {ago(r.agoMin)}
                  <ArrowUpRight size={12} className="shrink-0 text-ink-600" />
                </span>
              </div>
            );
          })}
          {rows.length === 0 && (
            <div className="px-4 py-12 text-center text-[12.5px] text-ink-400">
              No activity for that filter.
            </div>
          )}

          {/* The reference's own banner — it appears only while held, so it
              explains the stillness rather than sitting there claiming it. */}
          {paused && (
            <div className="pointer-events-none sticky bottom-0 z-10 bg-gradient-to-t from-ink-900 to-transparent py-2 text-center text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
              Paused on hover
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE ANALYTICS TAB
   ════════════════════════════════════════════════════════════════════

   Three headline cards over two charts, ported from the reference. The one
   colour change the founder called: the series are Sigma green, not blue.

   Everything is derived from the SAME fixtures the rest of the page reads —
   DEMO_FLOOR for the floor line, DEMO_SALES for the scatter — so the
   Analytics tab cannot tell a different story from the header strip or the
   Pro panel. A dashboard that disagrees with the page it is on is the first
   thing a reader catches. */

const ANALYTICS_TF = ["1h", "1d", "7d", "30d", "1y", "All"] as const;
type AnalyticsTf = (typeof ANALYTICS_TF)[number];

/** How many samples a window takes off the fixtures. Shorter windows show
 *  fewer points rather than the same curve relabelled — the alternative is
 *  a "1h" chart that is secretly a week. */
const TF_POINTS: Record<AnalyticsTf, number> = {
  "1h": 12, "1d": 28, "7d": 80, "30d": 120, "1y": 160, All: 180,
};

function TfPills({ value, onChange }: { value: AnalyticsTf; onChange: (t: AnalyticsTf) => void }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-950/60 p-0.5">
      {ANALYTICS_TF.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onChange(t)}
          aria-pressed={value === t}
          className={cn(
            "h-7 rounded-md px-2.5 text-[11.5px] font-extrabold tabular-nums transition",
            value === t ? "bg-[#242824] text-white" : "text-ink-500 hover:text-white"
          )}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

function CardWindow({ value }: { value: AnalyticsTf }) {
  return (
    <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-ink-700 px-2 text-[11.5px] font-bold text-ink-300">
      {value}
      <ChevronDown size={12} />
    </span>
  );
}

function StatSpark({ points }: { points: number[] }) {
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const d = points
    .map((p, i) => `${(i / (points.length - 1)) * 300},${34 - ((p - lo) / Math.max(1e-6, hi - lo)) * 28 - 3}`)
    .join(" ");
  return (
    <svg viewBox="0 0 300 34" preserveAspectRatio="none" className="mt-4 block h-[38px] w-full" aria-hidden>
      <polyline points={d} fill="none" stroke="#4ADE80" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/** Volume & Price — the price line over a volume histogram, one time axis
 *  shared by both so a spike in bars lines up with the move above it. */
function VolumePriceChart({ prices, vols, currency }: { prices: number[]; vols: number[]; currency: Currency }) {
  const W = 1000;
  const H = 300;
  const VOL_H = 70;
  const LINE_H = H - VOL_H - 22;
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const vMax = Math.max(...vols);
  const y = (p: number) => LINE_H - ((p - lo) / Math.max(1e-6, hi - lo)) * (LINE_H - 16) - 8;
  const ticks = [0, 0.33, 0.66, 1].map((f) => lo + (hi - lo) * f);
  const bw = W / vols.length;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[300px] w-full" role="img" aria-label="Volume and price">
        {ticks.map((p, i) => (
          <line key={i} x1="0" x2={W} y1={y(p)} y2={y(p)} stroke="#232723" strokeWidth="1" />
        ))}
        <polyline
          points={prices.map((p, i) => `${(i / (prices.length - 1)) * W},${y(p)}`).join(" ")}
          fill="none"
          stroke="#4ADE80"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {vols.map((v, i) => {
          const h = (v / vMax) * (VOL_H - 8);
          return (
            <rect
              key={i}
              x={i * bw + bw * 0.2}
              y={H - 22 - h}
              width={Math.max(1, bw * 0.6)}
              height={Math.max(0.5, h)}
              fill="#4ADE80"
              opacity=".3"
            />
          );
        })}
      </svg>
      {/* Axis labels sit OUTSIDE the stretched svg — a preserveAspectRatio
          of none would squash the type with the drawing. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 flex w-full flex-col justify-start">
        {ticks
          .slice()
          .reverse()
          .map((p, i) => (
            <span
              key={i}
              className="absolute left-0 -translate-y-1/2 bg-ink-900/70 px-1 text-[10px] tabular-nums text-ink-500"
              style={{ top: `${(y(p) / H) * 100}%` }}
            >
              {money(p, currency)}
            </span>
          ))}
      </div>
    </div>
  );
}

/** Sales & Floor Price — every fill as a dot, with the floor drawn through
 *  them. Dots, not a line: these are discrete trades. */
function SalesFloorChart({ floor, currency }: { floor: number[]; currency: Currency }) {
  const W = 1000;
  const H = 300;
  const sales = DEMO_SALES;
  const all = [...sales.map((s) => s.priceUsd), ...floor];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const y = (p: number) => H - 22 - ((p - lo) / Math.max(1e-6, hi - lo)) * (H - 54);
  const ticks = [0, 0.33, 0.66, 1].map((f) => lo + (hi - lo) * f);
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[300px] w-full" role="img" aria-label="Sales and floor price">
        {ticks.map((p, i) => (
          <line key={i} x1="0" x2={W} y1={y(p)} y2={y(p)} stroke="#232723" strokeWidth="1" />
        ))}
        {sales.map((s, i) => (
          <circle key={i} cx={6 + s.t * (W - 12)} cy={y(s.priceUsd)} r="2.6" fill="none" stroke="#4ADE80" strokeWidth="1.1" opacity=".7" />
        ))}
        <polyline
          points={floor.map((p, i) => `${(i / (floor.length - 1)) * W},${y(p)}`).join(" ")}
          fill="none"
          stroke="#86EFAC"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
      <div className="pointer-events-none absolute inset-0">
        {ticks.map((p, i) => (
          <span
            key={i}
            className="absolute left-0 -translate-y-1/2 bg-ink-900/70 px-1 text-[10px] tabular-nums text-ink-500"
            style={{ top: `${(y(p) / H) * 100}%` }}
          >
            {money(p, currency)}
          </span>
        ))}
      </div>
    </div>
  );
}

function AnalyticsTab({ currency }: { currency: Currency }) {
  const [tf, setTf] = useState<AnalyticsTf>("7d");
  const n = TF_POINTS[tf];

  const floor = useMemo(() => {
    const src = DEMO_FLOOR.map((p) => p.priceUsd);
    const step = src.length / n;
    return Array.from({ length: n }, (_, i) => src[Math.min(src.length - 1, Math.floor(i * step))]);
  }, [n]);

  const vols = useMemo(
    () => Array.from({ length: n }, (_, i) => 400 + hashPoint(`vol:${tf}:${i}`) * 5600),
    [n, tf]
  );

  const totalVolume = vols.reduce((s, v) => s + v, 0);
  const salesCount = Math.round(84 + n * 6.35);
  const floorNow = floor[floor.length - 1];
  const floorChange = ((floorNow - floor[0]) / floor[0]) * 100;

  const dates = ["Oct 3", "Oct 4", "Oct 5", "Oct 6", "Oct 7", "Oct 8"];

  return (
    <div className="px-5 pb-8 pt-4" data-testid="analytics-tab">
      <div className="flex justify-end pb-4">
        <TfPills value={tf} onChange={setTf} />
      </div>

      {/* Three headline cards. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">Volume</span>
            <CardWindow value={tf} />
          </div>
          <div className="mt-2 truncate text-[34px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
            {compactMoney(totalVolume, currency)}
          </div>
          <StatSpark points={vols} />
        </div>

        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">Sales</span>
            <CardWindow value={tf} />
          </div>
          <div className="mt-2 truncate text-[34px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
            {salesCount.toLocaleString()}
          </div>
          {/* No sparkline here — the reference leaves this card as the bare
              count, and a second curve would imply a series it is not. */}
        </div>

        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">Floor price</span>
            <CardWindow value={tf} />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="truncate text-[34px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
              {money(floorNow, currency)}
            </span>
            <span className={cn("shrink-0 text-[13px] font-extrabold tabular-nums", floorChange >= 0 ? "text-green-400" : "text-rose-400")}>
              {floorChange >= 0 ? "+" : ""}
              {floorChange.toFixed(1)}%
            </span>
          </div>
          <StatSpark points={floor} />
        </div>
      </div>

      {/* The two large charts. */}
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="flex items-center justify-between gap-2 pb-2">
            <h3 className="m-0 text-[14px] font-extrabold text-white">Volume &amp; Price</h3>
            <CardWindow value={tf} />
          </div>
          <VolumePriceChart prices={floor} vols={vols} currency={currency} />
          <div className="flex justify-between px-1 pt-1 text-[10.5px] tabular-nums text-ink-500">
            {dates.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="flex items-center justify-between gap-2 pb-2">
            <h3 className="m-0 text-[14px] font-extrabold text-white">Sales &amp; Floor Price</h3>
            <CardWindow value={tf} />
          </div>
          <SalesFloorChart floor={floor} currency={currency} />
          <div className="flex justify-between px-1 pt-1 text-[10.5px] tabular-nums text-ink-500">
            {dates.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE COLLECTION OFFER
   ════════════════════════════════════════════════════════════════════

   A COLLECTION offer is not an offer on an item. It is one bid that ANY
   holder in the collection can fill with ANY qualifying NFT — the mechanic
   both references share, and the reason this sheet looks nothing like the
   item ticket:

     • It is funded in the chain's WRAPPED token (wSOL / WETH), because the
       seller accepts it later and a native coin cannot sit behind an
       allowance. The form says so rather than printing "SOL".
     • QUANTITY is how many fills the bid can take, not how many offers are
       sent. Each acceptance consumes one.
     • A TRAIT FILTER narrows which items qualify — and shrinks the eligible
       set, which the sheet prints, because an offer against 4 items is a
       very different bid from one against 2,494.
     • DURATION defaults to 30 days and is capped at 6 months.

   DESIGN MOUNT: nothing is signed. */

function CollectionOfferSheet({
  currency,
  onClose,
}: {
  currency: Currency;
  onClose: () => void;
}) {
  const traits = useMemo(() => traitOptions(c), []);
  // Open just under the floor — the only number on screen a bidder is
  // anchoring to. Never AT the floor: that is a buy, not an offer.
  const [priceUsd, setPriceUsd] = useState(() => (c.floorUsd * 0.95).toFixed(2));
  const [qty, setQty] = useState(1);
  const [trait, setTrait] = useState<string>("");
  const [duration, setDuration] = useState<string>(DEFAULT_OFFER_DURATION);
  const [review, setReview] = useState(false);

  const n = Number(priceUsd) || 0;
  const pctOfFloor = ((n - c.floorUsd) / c.floorUsd) * 100;
  const eligible = trait
    ? c.items_.filter((it) => it.traits.some((t) => `${t.label}:${t.value}` === trait)).length
    : c.items;
  const total = n * qty;

  return (
    <div className="absolute inset-0 z-[60] grid place-items-center p-4" data-testid="collection-offer-sheet">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div className="relative z-10 flex max-h-full w-[420px] flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-[0_28px_70px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-700 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-extrabold text-white">
              {review ? "Review offer" : "Make collection offer"}
            </div>
            <div className="truncate text-[11.5px] text-ink-400">
              {c.name} · any holder can accept
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white">
            <X size={14} />
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-4" style={{ scrollbarWidth: "none" }}>
          {review ? (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-[12.5px]">
              {[
                ["Offer per item", money(n, currency)],
                ["Quantity", `${qty} ${qty === 1 ? "fill" : "fills"}`],
                ["Applies to", trait ? `${trait.split(":")[1]} · ${eligible.toLocaleString()} items` : `All ${c.items.toLocaleString()} items`],
                ["Duration", duration],
                ["Creator fee", `${c.royaltyPct}%`],
                ["Total committed", money(total, currency)],
              ].map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-500">{k}</dt>
                  <dd className="m-0 text-right font-bold text-white">{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="flex flex-col gap-4">
              {/* PRICE — in the wrapped token, with the floor as the anchor. */}
              <label className="block">
                <span className="mb-1.5 flex items-baseline justify-between text-[11.5px] font-bold text-ink-400">
                  Offer per item
                  <span className="tabular-nums text-ink-500">
                    Floor {money(c.floorUsd, currency)}
                  </span>
                </span>
                <span className="flex h-11 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
                  <input
                    inputMode="decimal"
                    value={priceUsd}
                    onChange={(e) => setPriceUsd(e.target.value.replace(/[^\d.]/g, ""))}
                    aria-label="Offer per item"
                    className="min-w-0 flex-1 bg-transparent text-[16px] font-extrabold tabular-nums text-white focus:outline-none"
                  />
                </span>
                <span
                  className={cn(
                    "mt-1.5 block text-[11px] font-bold tabular-nums",
                    pctOfFloor < 0 ? "text-ink-400" : "text-amber-300"
                  )}
                >
                  {pctOfFloor < 0
                    ? `${Math.abs(pctOfFloor).toFixed(1)}% below floor`
                    : `${pctOfFloor.toFixed(1)}% above floor — this bids over the cheapest listing`}
                </span>
              </label>

              {/* QUANTITY. */}
              <label className="block">
                <span className="mb-1.5 block text-[11.5px] font-bold text-ink-400">Quantity</span>
                <span className="flex h-10 w-fit items-center rounded-lg border border-ink-700">
                  <button type="button" aria-label="One fewer" onClick={() => setQty((q) => Math.max(1, q - 1))} className="grid h-10 w-10 place-items-center text-ink-300 transition hover:text-white">
                    <Minus size={14} />
                  </button>
                  <span className="min-w-[44px] text-center text-[14px] font-extrabold tabular-nums text-white">{qty}</span>
                  <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(50, q + 1))} className="grid h-10 w-10 place-items-center text-ink-300 transition hover:text-white">
                    <Plus size={14} />
                  </button>
                </span>
              </label>

              {/* TRAIT FILTER. */}
              <label className="block">
                <span className="mb-1.5 flex items-baseline justify-between text-[11.5px] font-bold text-ink-400">
                  Trait <span className="text-ink-500">optional</span>
                </span>
                <select
                  value={trait}
                  onChange={(e) => setTrait(e.target.value)}
                  className="h-10 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold text-white focus:outline-none"
                >
                  <option value="">Any trait — all {c.items.toLocaleString()} items</option>
                  {traits.map((t) => (
                    <option key={`${t.label}:${t.value}`} value={`${t.label}:${t.value}`}>
                      {t.label}: {t.value} ({t.count})
                    </option>
                  ))}
                </select>
              </label>

              {/* DURATION. */}
              <label className="block">
                <span className="mb-1.5 block text-[11.5px] font-bold text-ink-400">Duration</span>
                <select
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="h-10 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold text-white focus:outline-none"
                >
                  {OFFER_DURATIONS.map((d) => (
                    <option key={d.label} value={d.label}>{d.label}</option>
                  ))}
                </select>
              </label>

              {/* THE RULE, stated where it is agreed to rather than after. */}
              <p className="m-0 rounded-lg border border-ink-700 bg-ink-800/60 p-3 text-[11.5px] leading-relaxed text-ink-300">
                One offer across{" "}
                <b className="font-bold text-white">
                  {trait ? `${eligible.toLocaleString()} qualifying items` : `all ${c.items.toLocaleString()} items`}
                </b>
                . Each acceptance fills <b className="font-bold text-white">one NFT</b>
                {qty === 1
                  ? " — and at quantity 1 that expires the offer for the rest of the collection."
                  : ` and consumes one of your ${qty} fills; the offer ends when the last one is taken.`}{" "}
Funds are committed for {duration}.
              </p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 gap-2.5 border-t border-ink-700 p-4">
          {review ? (
            <>
              <button type="button" onClick={() => setReview(false)} className="h-10 flex-1 rounded-lg border border-ink-700 bg-ink-800 text-[13px] font-extrabold text-white transition hover:border-white/20">
                Back
              </button>
              <button type="button" className="h-10 flex-1 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300">
                Sign offer
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={n <= 0}
              onClick={() => setReview(true)}
              className="h-10 flex-1 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 disabled:opacity-40"
            >
              Review · {money(total, currency)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   PRO MODE
   ════════════════════════════════════════════════════════════════════

   The footer's Collector/Pro switch swaps the whole working area, which is
   what the reference does and what "Pro" has to mean to be worth a toggle:

     COLLECTOR — the 6-across card grid. Browsing.
     PRO       — a dense table beside a live panel. Trading.

   The panel is Sales / Depth / Floor over an activity feed, and the Crypto /
   USD switch moves every price in BOTH columns at once (default USD, founder
   2026-10-08) — one `money()` call site per figure, so the two can never
   drift apart.

   Charts are hand-drawn SVG against ONE scale each, with the axis labels
   naming values the chart actually reaches. No library: three small plots do
   not justify one, and a CDN script is not available to this route anyway. */

const PRO_TABS = ["Sales", "Depth", "Floor"] as const;
type ProTab = (typeof PRO_TABS)[number];

const CHART_W = 380;
const CHART_H = 150;

/** Sales — a scatter of individual fills over a volume histogram, with a
 *  tooltip on every dot. Dots, not a line: these are discrete trades at
 *  discrete moments, and joining them would invent a continuous price that
 *  never existed. The histogram shares the same time axis, so a cluster of
 *  fills sits above the bar that counted them. */
function SalesChart({ currency, tall = false }: { currency: Currency; tall?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const lo = Math.min(...DEMO_SALES.map((s) => s.priceUsd));
  const hi = Math.max(...DEMO_SALES.map((s) => s.priceUsd));
  const H = tall ? 420 : CHART_H;
  const VOL_H = tall ? 70 : 34;
  const PLOT = H - VOL_H;
  const y = (p: number) => PLOT - ((p - lo) / (hi - lo)) * (PLOT - 14) - 7;

  // Fills bucketed onto the same axis the dots use.
  const BUCKETS = tall ? 72 : 40;
  const vols = useMemo(() => {
    const b = new Array(BUCKETS).fill(0);
    for (const s of DEMO_SALES) b[Math.min(BUCKETS - 1, Math.floor(s.t * BUCKETS))] += s.priceUsd;
    return b;
  }, [BUCKETS]);
  const vMax = Math.max(...vols, 1);
  const bw = CHART_W / BUCKETS;

  const hovered = hover == null ? null : DEMO_SALES[hover];
  const item = hover != null ? c.items_[hover % c.items_.length] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${CHART_W} ${H}`} className="block w-full" role="img" aria-label="Individual sale prices over the last 7 days">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={CHART_W} y1={PLOT * f} y2={PLOT * f} stroke="#232723" strokeWidth="1" />
        ))}
        {vols.map((v, i) => {
          const h = (v / vMax) * (VOL_H - 6);
          return (
            <rect
              key={`v${i}`}
              x={i * bw + bw * 0.15}
              y={H - h}
              width={Math.max(1, bw * 0.7)}
              height={Math.max(0.5, h)}
              fill="#4ADE80"
              opacity=".28"
            />
          );
        })}
        {DEMO_SALES.map((s, i) => (
          <circle
            key={i}
            cx={6 + s.t * (CHART_W - 12)}
            cy={y(s.priceUsd)}
            r={hover === i ? 4 : 2.6}
            fill={hover === i ? "#4ADE80" : "none"}
            stroke="#4ADE80"
            strokeWidth="1.2"
            opacity={hover == null || hover === i ? 0.95 : 0.4}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            style={{ cursor: "pointer" }}
          />
        ))}
      </svg>

      {/* The dot's own card: thumbnail, name, price, volume, timestamp. */}
      {hovered && item && (
        <div
          className="pointer-events-none absolute z-30 w-[164px] rounded-xl border border-ink-700 bg-ink-900 p-2.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
          style={{
            left: `calc(${(hovered.t * 100).toFixed(2)}% - 82px)`,
            top: `${((y(hovered.priceUsd) - 8) / H) * 100}%`,
            transform: "translateY(-100%)",
          }}
        >
          <NftArt nft={item} className="block aspect-square w-full rounded-lg" />
          <div className="mt-2 truncate text-[12px] font-extrabold text-white">
            {c.name} #{item.num}
          </div>
          <div className="mt-1 text-[11px] tabular-nums text-ink-300">
            Price: <b className="font-bold text-white">{money(hovered.priceUsd, currency)}</b>
          </div>
          <div className="text-[11px] tabular-nums text-ink-300">
            Vol: <b className="font-bold text-white">{money(hovered.priceUsd, currency)}</b>
          </div>
          <div className="mt-1 text-[10.5px] tabular-nums text-ink-500">
            {new Date(Date.now() - (1 - hovered.t) * 7 * 864e5).toLocaleString("en-US", {
              month: "numeric", day: "numeric", year: "numeric",
              hour: "numeric", minute: "2-digit",
            })}
          </div>
        </div>
      )}

      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-500">
        <span>{money(lo, currency)}</span>
        <span>{money(hi, currency)}</span>
      </div>
    </div>
  );
}

/** Depth — bid depth accumulating to the left of the floor in green, ask
 *  depth to the right in red, both against one price axis. */
function DepthChart({ currency }: { currency: Currency }) {
  const all = [...DEMO_DEPTH.bids, ...DEMO_DEPTH.asks];
  const pLo = Math.min(...all.map((d) => d.priceUsd));
  const pHi = Math.max(...all.map((d) => d.priceUsd));
  const dMax = Math.max(...all.map((d) => d.depth));
  const x = (p: number) => ((p - pLo) / (pHi - pLo)) * CHART_W;
  const y = (d: number) => CHART_H - (d / dMax) * (CHART_H - 12);
  const area = (levels: DemoDepthLevel[]) =>
    `M ${x(levels[0].priceUsd)} ${CHART_H} ` +
    levels.map((l) => `L ${x(l.priceUsd)} ${y(l.depth)}`).join(" ") +
    ` L ${x(levels[levels.length - 1].priceUsd)} ${CHART_H} Z`;
  return (
    <div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="block w-full" role="img" aria-label="Order depth by price level">
        <path d={area(DEMO_DEPTH.bids)} fill="#4ADE80" opacity=".22" />
        <polyline points={DEMO_DEPTH.bids.map((l) => `${x(l.priceUsd)},${y(l.depth)}`).join(" ")} fill="none" stroke="#4ADE80" strokeWidth="1.6" />
        <path d={area(DEMO_DEPTH.asks)} fill="#F87171" opacity=".2" />
        <polyline points={DEMO_DEPTH.asks.map((l) => `${x(l.priceUsd)},${y(l.depth)}`).join(" ")} fill="none" stroke="#F87171" strokeWidth="1.6" />
        <line x1={x(c.floorUsd)} x2={x(c.floorUsd)} y1="0" y2={CHART_H} stroke="#8B98A5" strokeWidth="1" strokeDasharray="3 3" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-500">
        <span>{money(pLo, currency)}</span>
        <span className="text-ink-300">{money(c.floorUsd, currency)}</span>
        <span>{money(pHi, currency)}</span>
      </div>
    </div>
  );
}

/** Floor over the window — one continuous line, because the floor IS
 *  continuous (there is a lowest ask at every instant). */
function FloorChart({ currency }: { currency: Currency }) {
  const lo = Math.min(...DEMO_FLOOR.map((s) => s.priceUsd));
  const hi = Math.max(...DEMO_FLOOR.map((s) => s.priceUsd));
  const y = (p: number) => CHART_H - ((p - lo) / (hi - lo)) * (CHART_H - 16) - 8;
  const pts = DEMO_FLOOR.map((s) => `${s.t * CHART_W},${y(s.priceUsd)}`).join(" ");
  return (
    <div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="block w-full" role="img" aria-label="Collection floor price over the last 7 days">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={CHART_W} y1={CHART_H * f} y2={CHART_H * f} stroke="#232723" strokeWidth="1" />
        ))}
        <polygon points={`0,${CHART_H} ${pts} ${CHART_W},${CHART_H}`} fill="#4ADE80" opacity=".12" />
        <polyline points={pts} fill="none" stroke="#4ADE80" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-500">
        <span>{money(lo, currency)}</span>
        <span>{money(hi, currency)}</span>
      </div>
    </div>
  );
}

const ACTIVITY_FILTERS = ["Sale, Mint", "Sale", "Mint"] as const;

/** A counterparty in the insights feed.
 *
 *  A SIGMA ACCOUNT gets its square avatar and its FULL handle — no
 *  truncation, which is the founder's point: a half-read handle is not an
 *  identity. Hover reveals the card with the graphic. A wallet that has
 *  never signed up has no identity to show, so it falls back to the
 *  address, and THAT is what gets truncated — the thing with no meaning to
 *  lose. */
function InsightParty({ seed, fallback }: { seed: number; fallback: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Deterministic: ~65% of counterparties are accounts.
  const onSigma = hashPoint(`party:${seed}`) > 0.35;
  const p = PERSONAS[seed % PERSONAS.length];
  if (!onSigma) {
    return (
      <span className="truncate font-mono text-[10.5px] text-ink-400" title={fallback}>
        {fallback.slice(0, 6)}…
      </span>
    );
  }
  return (
    <span
      className="relative flex min-w-0 items-center gap-1.5"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => router.push(`/profile/${p.username}`)}
        aria-label={`@${p.username}`}
        className="flex min-w-0 items-center gap-1.5 text-left transition-colors hover:text-white"
      >
        <span className="relative block h-[18px] w-[18px] shrink-0 overflow-hidden rounded-[4px] bg-ink-800 ring-1 ring-ink-700">
          {p.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
          ) : null}
        </span>
        <span className="whitespace-nowrap text-ink-200">@{p.username}</span>
      </button>
      {open && (
        <span className="pointer-events-none absolute bottom-[calc(100%+6px)] left-0 z-40 w-[150px] rounded-xl border border-ink-700 bg-ink-900 p-2.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
          <span className="relative mb-2 block h-[88px] w-full overflow-hidden rounded-lg bg-ink-800">
            {p.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : null}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[12px] font-extrabold text-white">@{p.username}</span>
            {p.badges.length > 0 && <BadgeRow badges={p.badges} size={11} max={2} />}
          </span>
          <span className="mt-0.5 block text-[10.5px] tabular-nums text-ink-400">
            {p.followers.toLocaleString()} followers
          </span>
        </span>
      )}
    </span>
  );
}

function ProPanel({
  currency,
  expanded = false,
  onExpand,
  onClose,
}: {
  currency: Currency;
  /** Filling the middle column rather than sitting in the dock — the
   *  charts get the height, the activity feed gets the width. */
  expanded?: boolean;
  onExpand?: () => void;
  onClose?: () => void;
}) {
  const [tab, setTab] = useState<ProTab>("Sales");
  const [filter, setFilter] = useState<(typeof ACTIVITY_FILTERS)[number]>("Sale, Mint");
  const [menu, setMenu] = useState(false);
  const rows = DEMO_ACTIVITY.filter((a) =>
    filter === "Sale, Mint" ? true : a.kind === filter
  );
  return (
    <section
      data-testid="insights-panel"
      className={cn(
        "flex flex-col rounded-xl border border-ink-700 bg-ink-800",
        expanded ? "min-h-0 w-full flex-1" : "w-[400px] shrink-0 self-start"
      )}
    >
      <div className="flex items-center gap-4 border-b border-ink-700 px-4">
        {PRO_TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "-mb-px border-b-2 py-3 text-[13px] font-bold transition",
              tab === t ? "border-green-400 text-white" : "border-transparent text-ink-400 hover:text-white"
            )}
          >
            {t}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          <span className="inline-flex h-6 items-center gap-1 rounded-md border border-ink-700 px-2 text-[11px] font-bold text-ink-300">
            7d
            <ChevronDown size={11} />
          </span>
          <button type="button" aria-label="More" className="grid h-6 w-6 place-items-center rounded-md text-ink-400 transition hover:text-white">
            <MoreHorizontal size={14} />
          </button>
          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              aria-label={expanded ? "Collapse insights" : "Expand insights"}
              title={expanded ? "Collapse insights" : "Expand insights"}
              className="grid h-6 w-6 place-items-center rounded-md text-ink-400 transition hover:text-white"
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close insights" className="grid h-6 w-6 place-items-center rounded-md text-ink-400 transition hover:text-white">
              <X size={14} />
            </button>
          )}
        </span>
      </div>

      <div className="px-4 pb-3 pt-4">
        {tab === "Sales" ? <SalesChart currency={currency} tall={expanded} /> : tab === "Depth" ? <DepthChart currency={currency} /> : <FloorChart currency={currency} />}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-ink-700 px-4 py-2.5">
        <span className="text-[13px] font-extrabold text-white">Activity</span>
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 px-2.5 text-[11.5px] font-bold text-ink-200 transition hover:border-white/20 hover:text-white"
          >
            {filter}
            <ChevronDown size={11} />
          </button>
          {menu && (
            <div role="menu" className="absolute right-0 top-[calc(100%+4px)] z-50 w-[128px] overflow-hidden rounded-lg border border-ink-700 bg-ink-900 p-1 shadow-[0_18px_44px_-16px_rgba(0,0,0,0.9)]">
              {ACTIVITY_FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setMenu(false);
                  }}
                  className={cn(
                    "flex w-full rounded-md px-2 py-1.5 text-left text-[11.5px] font-semibold transition-colors",
                    filter === f ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[28px_minmax(0,86px)_52px_minmax(0,1fr)_minmax(0,1fr)_34px] gap-x-2 border-b border-ink-700/70 px-4 pb-1.5 text-[9.5px] uppercase tracking-[0.1em] text-ink-500">
        <span>Item</span>
        <span>Price</span>
        <span>Rarity</span>
        <span>From</span>
        <span>To</span>
        <span className="text-right">Time</span>
      </div>
      <div className={cn("no-scrollbar overflow-y-auto", expanded ? "min-h-0 flex-1" : "max-h-[330px]")} style={{ scrollbarWidth: "none" }}>
        {rows.map((a, i) => (
          <div key={a.id} className="grid grid-cols-[28px_minmax(0,86px)_52px_minmax(0,1fr)_minmax(0,1fr)_34px] items-center gap-x-2 px-4 py-1.5 text-[11px] transition-colors hover:bg-white/[0.03]">
            <NftArt nft={c.items_[a.itemIndex]} className="h-5 w-5 rounded-[3px]" />
            <span className={cn("truncate font-bold tabular-nums", a.up ? "text-green-400" : "text-rose-400")}>
              {money(a.priceUsd, currency)}
            </span>
            <span className="tabular-nums text-ink-400">#{a.rank.toLocaleString()}</span>
            <InsightParty seed={i * 2} fallback={a.from} />
            <InsightParty seed={i * 2 + 1} fallback={a.to} />
            <span className="text-right tabular-nums text-ink-500">{a.ago}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The Pro items table — the same listings as the grid, at trading density.
 *  Columns are the reference's: item, rarity, price, top offer, owner, and
 *  how long it has been listed. */
function ItemTable({ items, currency, onOpen }: { items: DemoNft[]; currency: Currency; onOpen: (n: DemoNft) => void }) {
  const shown = items;
  const COLS = "grid grid-cols-[minmax(0,1fr)_74px_92px_84px_minmax(0,88px)_58px] items-center gap-x-3";
  return (
    <div className="min-w-0 flex-1">
      <div className={cn(COLS, "border-b border-ink-700 px-2 py-2.5 text-[10px] uppercase tracking-[0.1em] text-ink-500")}>
        <span>{shown.length.toLocaleString()} items</span>
        <span className="text-right">Rarity</span>
        <span className="text-right">Price</span>
        <span className="text-right">Top offer</span>
        <span className="truncate">Owner</span>
        <span className="text-right">Listed</span>
      </div>
      <div className="no-scrollbar pb-4" style={{ scrollbarWidth: "none" }}>
        {shown.map((n, i) => (
          <button
            key={n.id}
            type="button"
            onClick={() => onOpen(n)}
            className={cn(COLS, "w-full px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]")}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <NftArt nft={n} className="h-7 w-7 shrink-0 rounded-md" />
              <span className="truncate text-[12.5px] font-bold text-white">
                {c.name} #{n.num}
              </span>
            </span>
            <span className="text-right text-[11.5px] tabular-nums text-ink-400">#{n.rank.toLocaleString()}</span>
            <span className="text-right text-[12.5px] font-extrabold tabular-nums text-white">{money(n.priceUsd, currency)}</span>
            <span className="text-right text-[11.5px] tabular-nums text-ink-300">{money(n.topOfferUsd, currency)}</span>
            <span className="truncate text-[11.5px] text-ink-300">{HANDLE_FOR[i % HANDLE_FOR.length]}</span>
            <span className="text-right text-[11px] tabular-nums text-ink-500">
              {n.listedAgoMin === null
                ? "—"
                : n.listedAgoMin < 60
                  ? `${n.listedAgoMin}m`
                  : `${Math.round(n.listedAgoMin / 60)}h`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const HANDLE_FOR = [
  "SmartFlipDe…", "42702", "294693", "BidsHub_org…", "Cloverlord", "dd12341",
  "cryptomistery", "eac0fb", "Thevido99", "kulbic", "exceptme2", "b02ec2",
];

/* ════════════════════════════════════════════════════════════════════
   THE VIEW
   ════════════════════════════════════════════════════════════════════ */

/** The footer's two-state switches — Collector/Pro and Crypto/USD. CONTROLLED
 *  (founder 2026-10-08): these are not decoration, they drive the page. Same
 *  lit treatment the rest of the page uses, at footer scale. */
function MiniToggle({
  options,
  value,
  onChange,
}: {
  options: readonly [string, string];
  value: string;
  onChange: (v: string) => void;
}) {
  const on = value;
  const setOn = onChange;
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-ink-700 p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => setOn(o)}
          aria-pressed={on === o}
          className={cn(
            "rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-bold transition-colors",
            on === o ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
          )}
        >
          {o}
        </button>
      ))}
    </span>
  );
}

/** The marketplace footer, ported from the reference: live/aggregation state
 *  on the left, the legal run, the socials, and the viewer's balance on the
 *  right. PINNED — it sits outside the scroll region, so it is on screen the
 *  whole time the way the reference's is, and the banner's height arithmetic
 *  already accounts for the ~36px it takes. */
function MarketplaceFooter({
  pro,
  onPro,
  currency,
  onCurrency,
}: {
  pro: boolean;
  onPro: (v: boolean) => void;
  currency: Currency;
  onCurrency: (v: Currency) => void;
}) {
  const legal = [
    "Platform Terms",
    "Wallet & Onramp Terms",
    "Privacy Policy",
    "Your Privacy Choices",
  ];
  const socials: { label: string; icon: React.ReactNode }[] = [
    { label: "Discord", icon: <MessageCircle size={13} /> },
    { label: "Telegram", icon: <Send size={13} /> },
    { label: "X", icon: <XLogo size={11} /> },
    { label: "Instagram", icon: <Instagram size={13} /> },
  ];
  return (
    <footer className="no-scrollbar flex h-9 shrink-0 items-center gap-4 overflow-x-auto border-t border-ink-700 px-5 text-[11px] text-ink-400" style={{ scrollbarWidth: "none" }}>
      <span className="flex shrink-0 items-center gap-1.5 font-bold text-white">
        <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
        Live
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Zap size={12} className="text-green-400" />
        Aggregating
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Radio size={12} />
        Networks
      </span>
      {legal.map((l) => (
        <button key={l} type="button" className="shrink-0 transition hover:text-white">
          {l}
        </button>
      ))}
      <span className="ml-auto flex shrink-0 items-center gap-3.5">
        <span className="flex items-center gap-2.5">
          {socials.map((so) => (
            <button key={so.label} type="button" aria-label={so.label} title={so.label} className="transition hover:text-white">
              {so.icon}
            </button>
          ))}
        </span>
        <span className="flex items-center gap-1.5 font-bold tabular-nums text-white">
          <span className="inline-grid h-3.5 w-3.5 place-items-center rounded-sm bg-green-400/15 text-[8px] font-black text-green-300">Σ</span>
          $2,418.93
        </span>
        <button type="button" className="flex items-center gap-1 transition hover:text-white">
          <LifeBuoy size={12} />
          Support
        </button>
        {/* The reference's bottom-right pair, both real toggles. */}
        <MiniToggle
          options={["Collector", "Pro"] as const}
          value={pro ? "Pro" : "Collector"}
          onChange={(v) => onPro(v === "Pro")}
        />
        <MiniToggle
          options={["Crypto", "USD"] as const}
          value={currency === "Crypto" ? "Crypto" : "USD"}
          onChange={(v) => onCurrency(v === "Crypto" ? "Crypto" : "USD")}
        />
      </span>
    </footer>
  );
}

function CollectionBody() {
  const router = useRouter();
  const { setDockExtended, setDockOverride } = useDockUx();

  /** CLICKING AN ITEM OPENS THE SEMI MODAL IN THE DOCK, not the full page —
   *  the token pattern exactly (founder 2026-10-08): the card click extends
   *  the dock and populates it, and the modal's own expand control is the
   *  second click that lands on the full item view. */
  const openNft = useCallback(
    (n: DemoNft) => {
      setDockExtended(true);
      setDockOverride(
        <DockNftSemiView
          key={n.id}
          nft={n}
          // Netizens launched on Sigma, so this is the full-identity variant.
          // Pass false to see the aggregated one — no banner, no stagger, no
          // Follow, because an aggregated listing's seller is an address.
          sigmaLaunched
          onExpand={() => {
            setDockOverride(null);
            router.push(`/preview?view=nft&id=${n.id}`);
          }}
          onClose={() => setDockOverride(null)}
        />
      );
    },
    [router, setDockExtended, setDockOverride]
  );
  const [status, setStatus] = useState<Status>("All");
  // The footer's two switches live here because they drive the page, not the
  // footer: Pro swaps the whole working area, and the currency re-renders
  // every price in both columns. USD is the default (founder 2026-10-08).
  const [pro, setPro] = useState(false);
  const [currency, setCurrency] = useState<Currency>("USD");
  // EXPLORE is the landing (founder 2026-10-08) — the curated rails,
  // not the full grid.
  const [tab, setTab] = useState<string>("Explore");
  const [sort, setSort] = useState<Sort>("Price low to high");
  const [view, setView] = useState<ViewId>("grid");
  const [insights, setInsights] = useState(false);
  // Expanded = the panel fills the middle column instead of the dock.
  const [insightsExpanded, setInsightsExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [filtersHidden, setFiltersHidden] = useState(false);
  const [bannerCollapsed, setBannerCollapsed] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);

  // ONE pipeline — status, then the search, then the sort — so the count in
  // the header, the grid, the table and the sweep all read the same list.
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = c.items_.filter((n) => {
      if (status === "Listed" && !n.listed) return false;
      if (status === "Not Listed" && n.listed) return false;
      if (!q) return true;
      // Item OR TRAIT, which is what the field promises.
      return (
        `${c.name} #${n.num}`.toLowerCase().includes(q) ||
        n.traits.some(
          (t) =>
            t.value.toLowerCase().includes(q) || t.label.toLowerCase().includes(q)
        )
      );
    });
    return sortItems(base, sort);
  }, [status, query, sort]);

  // The two row views hand off to the dense table; Pro does too.
  const asTable = pro || view === "rows" || view === "table";

  /** INSIGHTS LIVES IN THE DOCKING STATION (founder 2026-10-08), not as a
   *  floating overlay and not as a third column: it is the dock's content
   *  while it is open, the same way a token's semi modal is. Expanding
   *  hands it to the middle column instead and gives the dock back. */
  useEffect(() => {
    if (!insights || insightsExpanded) {
      setDockOverride(null);
      return;
    }
    setDockExtended(true);
    setDockOverride(
      <div className="flex h-full min-h-0 flex-col p-1">
        <ProPanel
          currency={currency}
          onExpand={() => setInsightsExpanded(true)}
          onClose={() => setInsights(false)}
        />
      </div>
    );
    return () => setDockOverride(null);
  }, [insights, insightsExpanded, currency, setDockExtended, setDockOverride]);
  const colOffset = VIEWS.find((v) => v.id === view)?.cols ?? 0;

  // RETRACTED ON ARRIVAL, not locked: this runs once, so the orb still works
  // and the viewer can pull the column back out whenever they want.
  useEffect(() => {
    setDockExtended(false);
  }, [setDockExtended]);

  return (
    // `-mt-4` cancels <main>'s own lg:pt-4. Without it the banner started
    // 16px below the shell header and that strip of page background read as a
    // hard line across the top — the founder's "gap between the header and
    // the banner". Taken on the OUTER wrapper, not the banner: a negative
    // margin on the scroll region's first child just gets clipped by its
    // overflow. The 16px comes back at the bottom of the column.
    <div className="relative -mx-4 lg:-mt-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      <BleedColumn className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div
          data-testid="collection-scroll-region"
          className="no-scrollbar lg:flex-1 lg:min-h-0 lg:overflow-y-auto"
          style={{ scrollbarWidth: "none" }}
        >
          <CollectionHeader
            currency={currency}
            collapsed={bannerCollapsed}
            onToggle={() => setBannerCollapsed((v) => !v)}
          />
          <CollectionToolbar tab={tab} onTab={setTab} />
          {tab === "Explore" ? (
            // The rails take the full column: no filter sidebar and no
            // control row, because neither acts on a curated rail.
            <div className="px-5">
              <ExploreTab currency={currency} onOpen={openNft} />
            </div>
          ) : tab === "404 Tokens" ? (
            <TokensTab currency={currency} />
          ) : tab === "Analytics" ? (
            <AnalyticsTab currency={currency} />
          ) : tab === "Activity" ? (
            <ActivityTab currency={currency} />
          ) : tab === "Traits" ? (
            <TraitsTab
              currency={currency}
              onPickTrait={(v) => {
                // Hand it to the Items tab's own search, which already
                // matches traits — one filter path, not a parallel one.
                setQuery(v);
                setTab("Items");
              }}
            />
          ) : tab === "Holders" ? (
            <HoldersTab currency={currency} />
          ) : tab === "Offers" ? (
            <OffersTab currency={currency} onCollectionOffer={() => setOfferOpen(true)} />
          ) : tab !== "Items" ? (
            <div className="px-5 py-16 text-center text-[13px] text-ink-400">
              {tab} is not wired on this mount yet.
            </div>
          ) : (
          <div className="flex gap-6 px-5">
            {!filtersHidden && <FilterSidebar status={status} onStatus={setStatus} />}
            <div className="flex min-w-0 flex-1 flex-col">
              <ItemControls
                value={query}
                onChange={setQuery}
                collapsed={filtersHidden}
                onCollapse={() => setFiltersHidden((h) => !h)}
                sort={sort}
                onSort={setSort}
                view={view}
                onView={setView}
                insights={insights}
                onInsights={setInsights}
              />
              {insights && insightsExpanded ? (
                // The expanded state from the second screenshot: the panel
                // takes the middle column, same three tabs, taller charts.
                <div className="flex min-h-[560px] min-w-0 flex-1 flex-col pb-6">
                  <ProPanel
                    currency={currency}
                    expanded
                    onExpand={() => setInsightsExpanded(false)}
                    onClose={() => {
                      setInsightsExpanded(false);
                      setInsights(false);
                    }}
                  />
                </div>
              ) : (
                <div className="flex min-w-0 gap-6">
                  {asTable ? (
                    <ItemTable items={items} currency={currency} onOpen={openNft} />
                  ) : (
                    <ItemGrid items={items} currency={currency} colOffset={colOffset} onOpen={openNft} />
                  )}
                  {/* Pro keeps its own inline panel; Insights is in the dock. */}
                  {pro && !insights && <ProPanel currency={currency} />}
                </div>
              )}
            </div>
          </div>
          )}
        </div>
        <SweepBar currency={currency} onCollectionOffer={() => setOfferOpen(true)} />
        {offerOpen && <CollectionOfferSheet currency={currency} onClose={() => setOfferOpen(false)} />}
        <MarketplaceFooter
          pro={pro}
          onPro={setPro}
          currency={currency}
          onCurrency={setCurrency}
        />
      </BleedColumn>
    </div>
  );
}

export function CollectionPreviewClient() {
  return (
    <TerminalModeProvider>
      <AppShell
        username="degen"
        userId="preview-user"
        displayName="Degen"
        avatarUrl={null}
        points={12480}
        viewerBadges={[]}
        linkedAccounts={[]}
      >
        <CollectionBody />
      </AppShell>
    </TerminalModeProvider>
  );
}
