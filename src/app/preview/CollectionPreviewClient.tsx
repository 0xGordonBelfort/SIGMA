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
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS WIRED, WHAT IS FIXTURE-BACKED, AND WHAT REFUSES
// ─────────────────────────────────────────────────────────────────────────────
// This WAS a design mount reading one module-level fixture. It is now wired to
// /api/marketplace through src/lib/marketplace/client.ts — one resource hook,
// no SWR, no second data layer. The page's identity comes from the URL
// (`?view=collection&collection=<id-or-slug>`) and falls back to the first row
// of the real collections feed, so it is real by default.
//
// REAL (source "db" / "derived"), rendered straight through:
//   • the Items grid and the Pro table — real composited art on S3, real
//     rarityRank, real trait assignments;
//   • the Traits board — real counts and percentages;
//   • Explore's "Rarest items" rail;
//   • collection identity, supply, minted, creator, chain, address;
//   • Activity's Mint rows.
//
// REAL CODE OVER EMPTY TABLES (source "empty") — there are ZERO Mint rows and
// ZERO TokenLaunch rows in the live database, so Holders, Activity, Analytics
// and per-item ownership are correct code with nothing to show. Per block,
// those fall back to this file's DEMO_* fixture so the design stays reviewable
// and the block is MARKED with the sample chip — but for the Items grid,
// Traits, Holders, Activity and Explore ONLY under the fixture collection
// itself: a real collection never shows another collection's pieces under
// its header (founder 2026-11-12, see CollectionBody's itemsFixtureMode).
//
// MOCK (source "mock") — every listing/price/floor figure, the offer book and
// the 404 peg are synthesized by the loaders and stamped as such. Rendered,
// and marked.
//
// A FAILED REQUEST IS NEVER A FIXTURE. A block whose read failed shows an
// inline error with a retry that reloads only that block — getCollections
// states the rule ("a DB failure in production must NOT fall through to sample
// rows") and it matters more here because these rows carry prices.
//
// NOTHING SIGNS. The sweep quotes through /api/marketplace/…/buy and renders
// the quote's own `refusal`; the offer sheet posts to the offers route; the
// 404 ticket routes through useTokenTrade when a mint resolves. Each of those
// either does the thing or says, out loud, which capability is missing.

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
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  Info,
  Instagram,
  MessageCircle,
  Minus,
  AlignJustify,
  BarChart3,
  ChevronsLeft,
  Gavel,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  RefreshCw,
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
import { useOpenNftSemi } from "@/components/dock/useOpenNftSemi";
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
  DEFAULT_OFFER_DURATION,
  OFFER_DURATIONS,
  compactMoney,
  money,
  hashPoint,
  traitCards,
  usd,
  type Currency,
  type DemoDepthLevel,
  type DemoNft,
} from "@/lib/marketplace-demo";
import {
  createOffer,
  cancelOffer,
  executeBuy,
  quoteBuy,
  useActivity,
  useAnalytics,
  useBlockers,
  useCollection,
  useCollections,
  useExplore,
  useHolders,
  useItems,
  useMarketMoney,
  useOffers,
  usePeggedToken,
  useTraits,
  type Resource,
} from "@/lib/marketplace/client";
import { count as fmtCount, pct as fmtPct, WITHHELD } from "@/lib/marketplace/money";
import type {
  DataSource,
  MarketActivity,
  MarketActivityEvent,
  MarketAnalytics,
  MarketBuyQuote,
  MarketCollection,
  MarketExplore,
  MarketExploreRail,
  MarketGap,
  MarketHolders,
  MarketIdentity,
  MarketItem,
  MarketItemSort,
  MarketOffers,
  MarketPeggedToken,
  MarketSeries,
  MarketTraitCard,
  MarketTraits,
} from "@/lib/marketplace/types";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { PERSONAS } from "@/lib/mock-content";
import { GAP_OFFERS } from "@/lib/marketplace/gaps";
import { cn } from "@/lib/utils";

/* ════════════════════════════════════════════════════════════════════
   PROVENANCE — the three states every block renders in
   ════════════════════════════════════════════════════════════════════

   REAL ("db" | "chain" | "derived") → render it, no chip.
   NOT REAL ("mock" | "empty" | a fixture standing in) → render it WITH the
   chip, which names why.
   FAILED → an inline, local error with a retry. Never a fixture.

   ⚠️ "Is this sample data" is DERIVED from what was rendered, never tracked
   as a second boolean beside it: a flag and a render path drift apart the
   first time someone adds a branch, and then the page lies about itself. */

function isReal(source: DataSource | null | undefined): boolean {
  return source === "db" || source === "chain" || source === "derived";
}

/** The reason text for one gap field, out of a payload's own gaps. Returns
 *  null when the payload does not claim that gap — a caller must then say
 *  nothing rather than invent a reason. */
function gapReason(gaps: MarketGap[] | undefined, field: string): string | null {
  return gaps?.find((g) => g.field === field)?.reason ?? null;
}

/** THE VIEWER'S DEMO SWITCH, as this page sees it (founder 2026-11-12: the
 *  page now also renders on a production route, /diamonds/collection/[slug],
 *  inside the real app shell — where the app-wide rule holds: with the switch
 *  OFF nothing fake renders). CollectionBody provides it once; every fixture
 *  fallback and every sample chip reads it. /preview passes `demo` explicitly
 *  so the design review there is unchanged.
 *
 *  Its own context, NOT DemoModeProvider: verify-beta-controls pins the (app)
 *  layout as that provider's only mount. Defaults to false — fails closed. */
const CollectionDemoCtx = createContext(false);
function useCollectionDemo(): boolean {
  return useContext(CollectionDemoCtx);
}

/** The sample-data chip. `source` decides whether it renders at all, so it
 *  cannot be left on a block that became real — and with the demo switch
 *  OFF no fixture renders, so no chip does either. */
function SampleChip({
  source,
  gaps,
  note,
  className,
}: {
  source: DataSource | null | undefined;
  gaps?: MarketGap[];
  /** One honest line about THIS block. The gaps carry the long reason. */
  note?: string;
  className?: string;
}) {
  const demo = useCollectionDemo();
  if (!demo || isReal(source)) return null;
  // A real collection's EMPTY block renders as it came — its own empty state,
  // exactly what the switch-off view shows — so there is nothing on screen
  // to mark as sample (it no longer borrows the fixture; founder 2026-11-12).
  if (source === "empty") return null;
  // Viewer copy only: the machine `field` code never reaches the hover, and
  // two gaps sharing a reason show it once.
  const long = gaps?.length ? [...new Set(gaps.map((g) => g.reason))].join("\n\n") : undefined;
  const label = source === "mock" ? "Not real data" : "Sample data";
  return (
    <span
      title={note ? `${note}${long ? `\n\n${long}` : ""}` : long}
      className={cn(
        "inline-flex h-5 shrink-0 cursor-help items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/10 px-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-amber-300",
        className
      )}
    >
      <AlertTriangle size={10} />
      {label}
    </span>
  );
}

/** The per-block failure state. LOCAL: it replaces the block, never the page,
 *  and the retry reloads only that resource. */
function BlockError({
  label,
  error,
  onRetry,
  className,
}: {
  label: string;
  error: string | null;
  onRetry: () => void;
  className?: string;
}) {
  // The CODE is the client contract (not a status number), but it is a
  // machine code, so it is logged rather than rendered: no raw internals on
  // screen.
  useEffect(() => {
    if (error) console.warn(`[collection] ${label} could not be loaded:`, error);
  }, [label, error]);
  return (
    <div
      role="alert"
      data-testid="block-error"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/[0.07] px-4 py-3",
        className
      )}
    >
      <AlertTriangle size={15} className="shrink-0 text-rose-300" />
      <span className="min-w-0 text-[12.5px] text-ink-200">
        <b className="font-extrabold text-white">{label} could not be loaded.</b>{" "}
        {/* Dev: nothing is shown in its place — sample rows on a failed read
            would read as a live market. */}
        <span className="mt-0.5 block text-[11.5px] text-ink-400">
          Nothing is shown in its place. Try again shortly.
        </span>
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
      >
        <RefreshCw size={13} />
        Retry
      </button>
    </div>
  );
}

/** A skeleton built from the REAL row's geometry, not a spinner: this surface
 *  has a shape, and a centred spinner throws it away and then snaps. */
function SkeletonBar({ h = 12, w = "100%", className }: { h?: number; w?: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block animate-pulse rounded-md bg-ink-800", className)}
      style={{ height: h, width: w }}
    />
  );
}

function SkeletonCards({ count, cols }: { count: number; cols: number }) {
  return (
    <div
      aria-hidden
      className="grid gap-3 pb-8"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800">
          <span className="block aspect-square w-full animate-pulse bg-ink-700/60" aria-hidden />
          <div className="flex flex-col gap-2 px-3 py-2.5">
            <SkeletonBar h={11} w="70%" />
            <SkeletonBar h={17} w="52%" />
            <SkeletonBar h={10} w="40%" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SkeletonRows({ count, cols }: { count: number; cols: string }) {
  return (
    <div aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={cn(cols, "border-b border-ink-700/40 py-2.5")}>
          <SkeletonBar h={14} w="60%" />
          <SkeletonBar h={14} w="70%" />
          <SkeletonBar h={14} w="50%" />
          <SkeletonBar h={14} w="40%" />
        </div>
      ))}
    </div>
  );
}

/** One empty state, with the reason it is empty. An empty block that does not
 *  say why reads as a broken block. */
function EmptyState({ title, reason }: { title: string; reason?: string | null }) {
  return (
    <div className="px-4 py-12 text-center">
      <div className="text-[13px] font-bold text-white">{title}</div>
      {reason && (
        <div className="mx-auto mt-1.5 max-w-[520px] text-[11.5px] leading-relaxed text-ink-400">
          {reason}
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   IDENTITY — the navigation contract, rendered
   ════════════════════════════════════════════════════════════════════

   Every profile picture and every @handle navigates when MarketIdentity.href
   is non-null, and renders a truncated address with NO ANCHOR when it is
   null — which is most of a real cap table. Never a link that goes nowhere.

   Badges go through BadgeRow (the single app-wide badge path), never a direct
   BadgeIcon. Avatars are SQUARE: CircleAvatar was deleted in the branding
   pass and `rounded-full` is deliberately absent from the radius scale. */

/** ⚠️ A LOCAL COPY, ON PURPOSE. identity.ts owns `shortWallet` but it is
 *  `import "server-only"` — pulling it into a client component would break
 *  the build. Four-and-four, identical to that implementation. */
function shortWallet(addr: string | null | undefined): string {
  if (!addr) return WITHHELD;
  return addr.length <= 10 ? addr : `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function identityLabel(id: MarketIdentity | null | undefined): string {
  if (!id) return WITHHELD;
  if (id.handle) return `@${id.handle}`;
  return shortWallet(id.wallet);
}

function IdentityAvatar({ id, size = 32 }: { id: MarketIdentity | null; size?: number }) {
  const letter = (id?.handle ?? id?.wallet ?? "?")[0]?.toUpperCase() ?? "?";
  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-ink-700"
      style={{ width: size, height: size }}
    >
      {id?.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={id.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center font-black text-ink-400"
          style={{ fontSize: Math.max(9, Math.round(size * 0.36)) }}
        >
          {letter}
        </span>
      )}
    </span>
  );
}

/** Avatar + name + badges. A button when `href` is non-null, a plain span
 *  when it is not. `stop` is for rows that are themselves clickable. */
function IdentityCell({
  id,
  size = 32,
  mono = false,
  badgeSize = 12,
  className,
}: {
  id: MarketIdentity | null;
  size?: number;
  /** Show the wallet under the name — the cap table wants both. */
  mono?: boolean;
  badgeSize?: number;
  className?: string;
}) {
  const router = useRouter();
  const href = id?.href ?? null;
  const body = (
    <>
      <IdentityAvatar id={id} size={size} />
      <span className="min-w-0 leading-tight">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "truncate font-bold text-white",
              size >= 28 ? "text-[13px]" : "text-[12.5px]"
            )}
          >
            {identityLabel(id)}
          </span>
          {id?.badges && id.badges.length > 0 && (
            <BadgeRow badges={id.badges} size={badgeSize} max={2} />
          )}
        </span>
        {mono && id?.wallet && (
          <span className="mt-0.5 block truncate font-mono text-[10.5px] text-ink-500">
            {shortWallet(id.wallet)}
          </span>
        )}
      </span>
    </>
  );
  if (!href) {
    // No profile to open: an address, not a dead link.
    return (
      <span
        className={cn("flex min-w-0 items-center gap-2.5", className)}
        title={id?.wallet ?? undefined}
      >
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        router.push(href);
      }}
      aria-label={identityLabel(id)}
      className={cn(
        "flex min-w-0 items-center gap-2.5 text-left transition-colors hover:text-white",
        className
      )}
    >
      {body}
    </button>
  );
}

/** Stacked avatars — the offer book's bidders. Each one navigates on its own
 *  when that bidder has a profile. */
function IdentityStack({ ids, count }: { ids: MarketIdentity[]; count: number }) {
  const router = useRouter();
  const shown = ids.slice(0, 4);
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="flex items-center">
        {shown.map((id, k) => {
          const href = id.href;
          const cls = cn(
            "relative block h-6 w-6 shrink-0 overflow-hidden rounded-md ring-2 ring-ink-900",
            k > 0 && "-ml-2",
            href && "transition hover:z-10 hover:ring-green-400"
          );
          const inner = id.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={id.avatarUrl} alt="" aria-hidden className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-ink-800 text-[10px] font-black text-ink-300">
              {(id.handle ?? id.wallet ?? "?")[0]?.toUpperCase()}
            </span>
          );
          if (!href) {
            return (
              <span
                key={`${id.wallet ?? id.handle ?? k}-${k}`}
                className={cls}
                style={{ zIndex: shown.length - k }}
                title={id.wallet ?? undefined}
              >
                {inner}
              </span>
            );
          }
          return (
            <button
              key={`${id.handle ?? k}-${k}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                router.push(href);
              }}
              aria-label={identityLabel(id)}
              title={identityLabel(id)}
              className={cls}
              style={{ zIndex: shown.length - k }}
            >
              {inner}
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

/** The item artwork.
 *
 *  ⚠️ REAL ART FIRST. GeneratedItem.imageUrl carries the composited PNG on S3
 *  once the render worker has run, and the live database HAS them — so when
 *  `imageUrl` is set this draws the picture. The SVG below is the loader's
 *  deterministic stand-in for the rows that have not been composited yet
 *  (generation assigns traits in milliseconds; compositing 10k images is a
 *  batch job), and it is derived from the item's own trait assignment, so the
 *  grid is populated and stable and swaps to real art the moment one lands.
 *
 *  Takes the minimum shape rather than a whole MarketItem: the trait mosaic
 *  and the swap ticket both draw an item they only hold the art for. */
export function NftArt({
  item,
  className,
}: {
  item: { imageUrl: string | null; art: MarketItem["art"] } | null | undefined;
  className?: string;
}) {
  if (item?.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={item.imageUrl}
        alt=""
        aria-hidden
        loading="lazy"
        className={cn("object-cover", className)}
      />
    );
  }
  const art = item?.art;
  return (
    <svg viewBox="0 0 100 100" shapeRendering="crispEdges" className={className} aria-hidden>
      <rect width="100" height="100" fill={art?.bg ?? "#1b1f1b"} />
      {art && (
        /* 24-grid at 2.1x, centred, standing on the lower third. */
        <g transform="translate(24.8,24) scale(2.1)">
          <rect x="6" y="5" width="12" height="3" fill={art.fig.hat} />
          <rect x="6" y="8" width="12" height="11" fill={art.fig.skin} />
          <rect x="8" y="12" width="2" height="2" fill="#15131F" />
          <rect x="14" y="12" width="2" height="2" fill="#15131F" />
          <rect x="9" y="16" width="6" height="1" fill="#7A4B2E" />
          <rect x="5" y="19" width="14" height="5" fill={art.fig.torso} />
          <rect x="11" y="19" width="2" height="5" fill={art.fig.tie} />
        </g>
      )}
    </svg>
  );
}

/** Minutes-ago, or an em dash. */
function ago(mins: number | null | undefined): string {
  if (mins == null) return WITHHELD;
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

/** The rarity chip's tier colour. Rank is the only input, so the same item
 *  wears the same chip on every rail. */
function rarityTone(rank: number | null): string {
  if (rank == null) return "#8B98A5";
  if (rank <= 100) return "#F2B872";
  if (rank <= 1000) return "#B5A8E6";
  return "#7FB4E8";
}

/** Debounce a value that becomes a QUERY PARAMETER. The search box is wired
 *  to the server (the grid pages at 48 over 30k rows), so a request per
 *  keystroke is a request per keystroke. */
function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

/* ────────────────────────────────────────────────────────────────────
   ONE SCALE FACTOR PER BLOCK (app-wide responsive rule)
   ────────────────────────────────────────────────────────────────────

   The same design at a smaller size, never a breakpoint hop: a block whose
   measured box is narrower than its design width zooms by ONE k. CSS `zoom`
   scales the layout box too, so type, gaps, padding, radii and art all go
   to design*k together and nothing spills; an auto-width block fills
   box/k of its own space, so it lays out exactly as it does at the design
   width.

   THE FLOOR IS THE TYPE, NOT A LAYOUT: each block passes the k at which its
   smallest design type reaches 9px (`typeFloorK`). Below that k holds and
   the block's own wrapping / scrolling takes the remainder. Whether a block
   may go under 9px is founder question Q8 — this constant is the one place
   the answer lands. Same pattern as TradeViewV2's useFitZoom (not exported,
   so it is mirrored here rather than imported). */

/** The k at which `smallestPx` reads as 9px, never above 1. */
function typeFloorK(smallestPx: number): number {
  return Math.min(1, 9 / smallestPx);
}

/** Fixed design width: put `ref` on a plain full-width measuring box and
 *  `style` on the block inside it. */
function useDesignFit(designW: number, minK: number) {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const next = w > 0 && w < designW ? Math.max(minK, w / designW) : 1;
      setK((prev) => (Math.abs(prev - next) > 0.004 ? next : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, designW, minK]);
  const style: CSSProperties | undefined = k < 1 ? { zoom: k } : undefined;
  return { ref, style, k };
}

/** Design width MEASURED from a one-line strip's own content (its children's
 *  natural widths + the flex gaps + its padding), for strips whose copy
 *  changes (the sweep bar's note, the footer's rate). Put `ref` on the
 *  measuring box and `rowRef` + `style` on the strip; the strip's children
 *  are shrink-0, so offsetWidth is their natural width, and it reads in the
 *  strip's own (unzoomed) space, so k never feeds back into it. A strip
 *  that cannot fit at `minK` is left at k = 1 (see measure). */
function useContentFit(minK: number) {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [row, rowRef] = useState<HTMLElement | null>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    if (!el || !row) return;
    const measure = () => {
      const kids = Array.from(row.children) as HTMLElement[];
      const cs = getComputedStyle(row);
      const gap = parseFloat(cs.columnGap) || 0;
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const designW = Math.ceil(
        kids.reduce((sum, c) => sum + c.offsetWidth, 0) + gap * Math.max(0, kids.length - 1) + pad
      );
      const w = el.clientWidth;
      // ALL OR NOTHING for a scroll strip: if even the floor k cannot fit
      // the content, a half-shrunk strip still hides its tail behind the
      // scroll and only makes the type smaller, so it stays at the design
      // size and keeps its scroll (held on Q8).
      const fitK = w > 0 && designW > 0 ? w / designW : 1;
      const next = fitK < 1 && fitK >= minK ? fitK : 1;
      setK((prev) => (Math.abs(prev - next) > 0.004 ? next : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const c of Array.from(row.children)) ro.observe(c);
    };
    watch();
    // A child that appears or goes (the sweep note, the sample chip) changes
    // the content width without resizing anything already observed.
    const mo = new MutationObserver(() => {
      watch();
      measure();
    });
    mo.observe(row, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [el, row, minK]);
  const style: CSSProperties | undefined = k < 1 ? { zoom: k } : undefined;
  return { ref, rowRef, style, k };
}

/* ════════════════════════════════════════════════════════════════════
   THE FIXTURES, ADAPTED TO THE WIRE SHAPE
   ════════════════════════════════════════════════════════════════════

   The database has 17 collections and 30,811 items but ZERO mints and ZERO
   token launches, so five blocks are real code over empty tables. Per the
   fixture rule a block the server reports as genuinely `empty` falls back to
   its DEMO_* fixture and is MARKED — and it does so in the WIRE SHAPE, so
   every block has exactly one render path. Two render paths per block is how
   a fixture branch comes to disagree with the real one. */

function fixtureIdentity(personaIdx: number | null, wallet: string | null): MarketIdentity {
  const p = personaIdx != null ? PERSONAS[personaIdx % PERSONAS.length] : null;
  return {
    handle: p?.username ?? null,
    displayName: p?.displayName ?? null,
    avatarUrl: p?.avatarUrl ?? null,
    wallet,
    verified: !!p?.badges.some((b) => b.goldCheck),
    badges: p?.badges ?? [],
    href: p ? `/profile/${p.username}` : null,
  };
}

function fixtureItem(n: DemoNft, index: number): MarketItem {
  return {
    id: n.id,
    index,
    num: n.num,
    name: `${DEMO_COLLECTION.name} #${n.num}`,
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
    minted: true,
    mintedIso: null,
    mintPriceUsd: null,
    chain: DEMO_COLLECTION.chain,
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

const FIXTURE_ITEMS: MarketItem[] = DEMO_COLLECTION.items_.map(fixtureItem);

/** One gap object for every fixture block, so the chip's tooltip says the
 *  same thing the blockers report says. `reason` is VIEWER copy — it shows in
 *  the "Not real data" hover. The developer detail for each fixture lives in
 *  the comment beside its call; what each gap needs is in the gaps registry
 *  (src/lib/marketplace/gaps.ts), which is the single source for that. */
const FIXTURE_GAP = (field: string, reason: string): MarketGap => ({
  field,
  reason,
  mocked: true,
});

const FIXTURE_COLLECTION: MarketCollection = {
  id: `fixture:${DEMO_COLLECTION.slug}`,
  slug: DEMO_COLLECTION.slug,
  name: DEMO_COLLECTION.name,
  symbol: null,
  verified: DEMO_COLLECTION.verified,
  chain: DEMO_COLLECTION.chain,
  standard: DEMO_COLLECTION.standard,
  creator: fixtureIdentity(0, null),
  items: DEMO_COLLECTION.items,
  minted: DEMO_COLLECTION.items,
  supply: DEMO_COLLECTION.items,
  status: "LIVE",
  createdIso: new Date("2026-01-14T00:00:00.000Z").toISOString(),
  clockIso: null,
  royaltyPct: DEMO_COLLECTION.royaltyPct,
  address: DEMO_COLLECTION.address,
  explorer: DEMO_COLLECTION.explorer,
  explorerUrl: `https://solscan.io/token/${DEMO_COLLECTION.address}`,
  website: DEMO_COLLECTION.website,
  x: DEMO_COLLECTION.x,
  about: DEMO_COLLECTION.about,
  avatarUrl: null,
  bannerUrl: null,
  glyph: "N",
  tier: "blue",
  mintPriceUsd: null,
  category: "PFPs",
  floorUsd: DEMO_COLLECTION.floorUsd,
  floor1dPct: DEMO_COLLECTION.floor1dPct,
  topOfferUsd: DEMO_COLLECTION.topOfferUsd,
  vol24hUsd: DEMO_COLLECTION.vol24hUsd,
  volTotalUsd: DEMO_COLLECTION.volTotalUsd,
  listed: DEMO_COLLECTION.listed,
  listedPct: DEMO_COLLECTION.listedPct,
  owners: DEMO_COLLECTION.owners,
  ownersPct: DEMO_COLLECTION.ownersPct,
  art: DEMO_COLLECTION.art,
  traitCategories: DEMO_COLLECTION.traitCategories,
  source: "mock",
  gaps: [
    // Dev: no collection answered — the collections feed returned nothing, so
    // this page shows the design fixture rather than a row from Postgres.
    FIXTURE_GAP(
      "collection",
      "This collection isn't available, so you're looking at a sample."
    ),
  ],
};

const FIXTURE_TRAITS: MarketTraits = {
  cards: traitCards(DEMO_COLLECTION).map((card) => ({
    key: card.key,
    category: card.category,
    value: card.value,
    count: card.count,
    pct: (card.count / DEMO_COLLECTION.items_.length) * 100,
    floorUsd: card.floorUsd,
    topOfferUsd: card.topOfferUsd,
    samples: card.samples.map((ix) => FIXTURE_ITEMS[ix]).filter(Boolean),
  })),
  categories: DEMO_COLLECTION.traitCategories,
  source: "mock",
  gaps: [
    // Dev: this collection has no TraitLayer / TraitValue rows, so the board is
    // the design fixture. A generated collection's trait distribution IS real
    // and renders straight through.
    FIXTURE_GAP(
      "traits",
      "This collection has no traits yet, so these traits are a sample."
    ),
  ],
};

const FIXTURE_HOLDERS: MarketHolders = {
  holders: DEMO_HOLDERS.map((h, i) => ({
    rank: i + 1,
    identity: fixtureIdentity(h.personaIdx, h.wallet),
    owned: h.owned,
    ownedPct: (h.owned / DEMO_COLLECTION.items) * 100,
    items: h.items.map((ix) => FIXTURE_ITEMS[ix]).filter(Boolean),
    portfolioPct: h.portfolioPct,
  })),
  total: DEMO_HOLDERS.length,
  top10Pct:
    (DEMO_HOLDERS.slice(0, 10).reduce((s, h) => s + h.owned, 0) / DEMO_COLLECTION.items) * 100,
  source: "mock",
  gaps: [
    // Dev: there are no Mint rows for this collection, so it has no owners to
    // count. The cap table is the design fixture.
    FIXTURE_GAP(
      "holders",
      "Nobody has minted from this collection yet, so these holders are a sample."
    ),
  ],
};

const FIXTURE_ACTIVITY: MarketActivity = {
  rows: DEMO_COLLECTION_ACTIVITY.map((r) => ({
    id: r.id,
    event: r.event as MarketActivityEvent,
    item: FIXTURE_ITEMS[r.itemIdx] ?? null,
    priceUsd: r.priceUsd,
    qty: r.qty,
    rank: r.rank,
    from: fixtureIdentity(r.fromIdx, r.fromLabel),
    to: fixtureIdentity(r.toIdx, r.toLabel),
    agoMin: r.agoMin,
    atIso: new Date(Date.now() - r.agoMin * 60_000).toISOString(),
    txHash: null,
  })),
  availableEvents: ["Mint"],
  unavailableEvents: [
    "Sale",
    "Transfer",
    "Listing",
    "Item Offer",
    "Collection Offer",
    "Trait Offer",
    "Airdrop",
    "Bid",
    "Auction",
  ],
  nextCursor: null,
  source: "mock",
  gaps: [
    // Dev: the mint feed for this collection is empty, so the tape is the design
    // fixture. Of ten event kinds only Mint has a source at all.
    FIXTURE_GAP(
      "activity",
      "Nothing has happened in this collection yet, so this activity is a sample. Only mints are tracked for now."
    ),
  ],
};

const FIXTURE_OFFERS: MarketOffers = {
  book: DEMO_OFFER_BOOK.map((l) => ({
    priceUsd: l.priceUsd,
    traitKey: l.trait ? `Headwear:${l.trait}` : null,
    traitLabel: l.trait,
    offers: l.offers,
    quantity: l.offers,
    volumeUsd: l.volumeUsd,
    bidders: l.bidders.map((idx) => fixtureIdentity(idx, null)),
  })),
  traitOffers: DEMO_TRAIT_OFFERS.map((t) => ({
    traitKey: `${t.category}:${t.trait}`,
    category: t.category,
    value: t.trait,
    rarityPct: t.rarityPct,
    topOfferUsd: t.topOfferUsd,
    volumeUsd: t.volumeUsd,
    offers: 1,
  })),
  totals: {
    count: DEMO_OFFER_TOTALS.count,
    volumeUsd: DEMO_OFFER_TOTALS.volumeUsd,
    topOfferUsd: DEMO_OFFER_BOOK[0]?.priceUsd ?? null,
  },
  mine: [],
  source: "mock",
  gaps: [
    // Dev: there is no Offer model. The book is the design fixture; a placed
    // offer lives in the route's process memory and does not survive a restart.
    FIXTURE_GAP(
      "offers",
      "Offers are a preview — these are samples, and offers you place aren't binding and may disappear."
    ),
  ],
};

const FIXTURE_TOKEN: MarketPeggedToken = {
  mint: null,
  ticker: DEMO_PEGGED_TOKEN.ticker,
  name: DEMO_PEGGED_TOKEN.name,
  verified: DEMO_PEGGED_TOKEN.verified,
  imageUrl: null,
  priceUsd: DEMO_PEGGED_TOKEN.priceUsd,
  marketCapUsd: DEMO_PEGGED_TOKEN.marketCapUsd,
  fdvUsd: DEMO_PEGGED_TOKEN.fdvUsd,
  holders: DEMO_PEGGED_TOKEN.holders,
  vol1dUsd: DEMO_PEGGED_TOKEN.vol1dUsd,
  vol7dUsd: DEMO_PEGGED_TOKEN.vol7dUsd,
  change1dPct: DEMO_PEGGED_TOKEN.change1dPct,
  change7dPct: DEMO_PEGGED_TOKEN.change7dPct,
  buys7d: DEMO_PEGGED_TOKEN.buys7d,
  sells7d: DEMO_PEGGED_TOKEN.sells7d,
  series: DEMO_PEGGED_TOKEN.series,
  escrowedCount: null,
  source: "mock",
  gaps: [
    // Dev: nothing links a TokenLaunch to a Collection — no column, no join
    // table, no convention — and there are zero TokenLaunch rows. The token is
    // the design fixture.
    FIXTURE_GAP(
      "peggedToken",
      "404 pairing isn't live yet — this token is a sample."
    ),
  ],
};

const FIXTURE_EXPLORE: MarketExplore = {
  rails: [
    {
      key: "best-deals",
      title: "Best Deals",
      // Dev: ranked on synthesized listing prices — no Listing model exists.
      subtitle: "Ranked on sample prices — listings aren't live yet.",
      items: [...FIXTURE_ITEMS]
        .filter((n) => n.listed && n.lastSaleUsd != null)
        .sort(
          (a, b) =>
            (a.priceUsd ?? 0) / (a.lastSaleUsd ?? 1) - (b.priceUsd ?? 0) / (b.lastSaleUsd ?? 1)
        )
        .slice(0, 12),
      source: "mock",
      gaps: [],
    },
    {
      key: "rarest",
      title: "Rarest Items for Sale",
      // Dev: real rarity ranks; the 'for sale' half is synthesized.
      subtitle: "Rarest first. Which pieces are for sale is a sample until listings go live.",
      items: [...FIXTURE_ITEMS]
        .filter((n) => n.listed)
        .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9))
        .slice(0, 12),
      source: "mock",
      gaps: [],
    },
    {
      key: "top-sales-7d",
      title: "Top Sales This Past Week",
      // Dev: no secondary-sale table exists — these are synthesized.
      subtitle: "Sample sales — resales aren't tracked yet.",
      items: [...FIXTURE_ITEMS]
        .filter((n) => n.lastSaleUsd != null)
        .sort((a, b) => (b.lastSaleUsd ?? 0) - (a.lastSaleUsd ?? 0))
        .slice(0, 12),
      source: "mock",
      gaps: [],
    },
    {
      key: "recent-sales",
      title: "Recent Sales",
      // Dev: no secondary-sale table exists — these are synthesized.
      subtitle: "Sample sales — resales and transfers aren't tracked yet.",
      items: [...FIXTURE_ITEMS]
        .filter((n) => n.lastSaleAgoMin != null)
        .sort((a, b) => (a.lastSaleAgoMin ?? 0) - (b.lastSaleAgoMin ?? 0))
        .slice(0, 12),
      source: "mock",
      gaps: [],
    },
  ],
  source: "mock",
  gaps: [
    // Dev: this collection has no items to rank, so the rails are the design fixture.
    FIXTURE_GAP(
      "explore",
      "This collection has no pieces to rank yet, so these are samples."
    ),
  ],
};

const FIXTURE_ANALYTICS: MarketAnalytics = {
  rangeDays: 7,
  series: [
    {
      key: "volume",
      title: "Volume",
      // Dev: primary MINT volume — not secondary sales. Fixture: no mints recorded.
      subtitle: "Sample mint volume — no mints yet. Resale volume isn't tracked yet.",
      unit: "usd",
      points: Array.from({ length: 48 }, (_, i) => ({
        t: new Date(Date.now() - (47 - i) * 3_600_000).toISOString(),
        v: 400 + hashPoint(`vol:fix:${i}`) * 5600,
      })),
      source: "mock",
      gaps: [],
    },
    {
      key: "sales",
      title: "Sales",
      // Dev: a count of primary MINTS, not of secondary sales. Fixture: no mints.
      subtitle: "Sample mint count — no mints yet. Resales aren't tracked yet.",
      unit: "count",
      points: Array.from({ length: 48 }, (_, i) => ({
        t: new Date(Date.now() - (47 - i) * 3_600_000).toISOString(),
        v: Math.round(2 + hashPoint(`sales:fix:${i}`) * 18),
      })),
      source: "mock",
      gaps: [],
    },
    {
      key: "floor",
      title: "Floor price",
      // Dev: no source at all — a floor is the cheapest ACTIVE listing and there
      // is no Listing model.
      subtitle: "This floor is a sample — listings aren't live yet.",
      unit: "usd",
      points: DEMO_FLOOR.map((p, i) => ({
        t: new Date(Date.now() - (DEMO_FLOOR.length - 1 - i) * 3_600_000).toISOString(),
        v: p.priceUsd,
      })),
      source: "mock",
      gaps: [],
    },
    {
      key: "owners",
      title: "Owners",
      // Dev: distinct owning wallets over time. Fixture: no mints recorded.
      subtitle: "Sample owner count — nobody has minted yet.",
      unit: "count",
      points: Array.from({ length: 48 }, (_, i) => ({
        t: new Date(Date.now() - (47 - i) * 3_600_000).toISOString(),
        v: Math.round(900 + i * 6 + hashPoint(`own:fix:${i}`) * 40),
      })),
      source: "mock",
      gaps: [],
    },
  ],
  source: "mock",
  gaps: [
    // Dev: every series here sums Mint rows and this collection has none, so the
    // charts are the design fixture.
    FIXTURE_GAP(
      "analytics",
      "Nobody has minted from this collection yet, so these charts are samples."
    ),
  ],
};

/* ════════════════════════════════════════════════════════════════════
   THE HEADER BLOCK — banner, name, actions, metadata + stats
   ════════════════════════════════════════════════════════════════════ */

/** One action icon. `bubble` is the hover card the founder asked for on the
 *  info control — the others carry a plain title, since a bubble on every
 *  one of seven icons is noise rather than help.
 *
 *  `disabledReason` is the no-dead-controls seam: an icon with nothing behind
 *  it renders DIMMED and says why on hover, instead of looking live and
 *  doing nothing. */
function ActionIcon({
  label,
  bubble,
  href,
  onClick,
  disabledReason,
  children,
}: {
  label: string;
  bubble?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  disabledReason?: string | null;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const cls =
    "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white";
  const offCls =
    "inline-flex h-8 w-8 cursor-not-allowed items-center justify-center rounded-lg border border-ink-800 bg-ink-900 text-ink-600";

  if (disabledReason) {
    return (
      <button
        type="button"
        disabled
        aria-label={`${label} — unavailable`}
        title={`${label} — ${disabledReason}`}
        className={offCls}
      >
        {children}
      </button>
    );
  }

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

function MetaChip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-white/20 bg-white/[0.07] px-2 text-[11.5px] font-bold text-white/90 backdrop-blur-sm"
    >
      {children}
    </span>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
  title,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "up" | "down";
  title?: string;
}) {
  return (
    <div className="shrink-0" title={title}>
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

/** The identity strip's design width — the box it lays out in on a 768
 *  tablet, the narrowest width it was signed off at. Below it the strip
 *  zooms by one k (useDesignFit) instead of re-flowing, and the banner's
 *  BANNER_H becomes a MIN height: the banner grows to the strip's scaled
 *  height plus `HERO_HEADROOM` of art, so the name can never be pushed up
 *  out of the clipped banner (mobile pass 2026-11-18, H3). On every width
 *  where the strip already fit, BANNER_H still wins and nothing moves. */
const HERO_DESIGN_W = 728;
const HERO_HEADROOM = 64;
/** The strip's smallest type is the 10px sample chip. */
const HERO_MIN_K = typeFloorK(10);

/** Month + year, from an ISO string. Null-safe: a collection with no
 *  createdAt prints an em dash rather than "Invalid Date". */
function monthYear(iso: string | null | undefined): string {
  if (!iso) return WITHHELD;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return WITHHELD;
  return d.toLocaleString("en-US", { month: "short", year: "numeric" });
}

function CollectionHeader({
  collection,
  currency,
  collapsed,
  onToggle,
}: {
  collection: MarketCollection;
  currency: Currency;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const c = collection;
  const fixture = !isReal(c.source);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [savePending, setSavePending] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const socialsGap = gapReason(c.gaps, "socials");
  const royaltyGap = gapReason(c.gaps, "royaltyPct");
  const floorGap = gapReason(c.gaps, "floorUsd") ?? gapReason(c.gaps, "listings");
  const fit = useDesignFit(HERO_DESIGN_W, HERO_MIN_K);

  /** THE HEART, optimistically.
   *
   *  The route is real (POST /api/collections/[id]/heart). The seam is
   *  useCollectionHeart's own: flip local state FIRST, bail on a fixture row
   *  BEFORE the fetch, roll back only on an explicit server refusal — a
   *  network throw keeps the optimistic value and self-heals next load. */
  const toggleSave = useCallback(async () => {
    if (savePending) return;
    const next = !saved;
    setSaved(next);
    setSaveNote(null);
    if (fixture) {
      setSaveNote("Sample collection — saved locally only.");
      return;
    }
    if (!next) {
      // The route has no un-heart verb; the local flip stands and the next
      // load is the truth.
      // Dev: un-saving is not wired — the heart route has no delete verb.
      setSaveNote("Un-saving isn't available yet.");
      return;
    }
    setSavePending(true);
    try {
      const res = await fetch(`/api/collections/${encodeURIComponent(c.id)}/heart`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        // An explicit refusal: roll back and say what it was. Unknown codes
        // are logged, not rendered (no raw internals on screen).
        setSaved(false);
        if (res.status !== 429 && body.error !== "OWN_COLLECTION" && body.error !== "UNAUTHORIZED") {
          console.warn("[collection] save refused:", body.error ?? `HTTP_${res.status}`);
        }
        setSaveNote(
          res.status === 429
            ? "1 heart per hour."
            : body.error === "OWN_COLLECTION"
              ? "Can't heart your own collection."
              : body.error === "UNAUTHORIZED"
                ? "Sign in to save a collection."
                : "Couldn't save right now. Try again shortly."
        );
      }
    } catch {
      /* NETWORK: keep the optimistic flip — it self-heals next load. */
    } finally {
      setSavePending(false);
    }
  }, [c.id, fixture, saved, savePending]);

  const share = useCallback(() => {
    const url =
      typeof window === "undefined"
        ? ""
        : window.location.pathname.startsWith("/diamonds/collection/")
          ? // The production route's own URL is already the canonical link.
            `${window.location.origin}/diamonds/collection/${encodeURIComponent(c.slug || c.id)}`
          : `${window.location.origin}${window.location.pathname}?view=collection&collection=${encodeURIComponent(c.slug || c.id)}`;
    void navigator.clipboard
      ?.writeText(url)
      .then(() => setShareNote("Link copied"))
      .catch(() => setShareNote("Clipboard refused — copy from the address bar."));
    window.setTimeout(() => setShareNote(null), 1800);
  }, [c.id, c.slug]);

  const identity = (
    <div className="flex items-end gap-4">
      {c.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={c.avatarUrl}
          alt=""
          aria-hidden
          className={cn(
            "shrink-0 rounded-xl border-2 border-ink-900 object-cover shadow-[0_10px_30px_rgba(0,0,0,.45)]",
            collapsed ? "h-[52px] w-[52px]" : "h-[96px] w-[96px] translate-y-1"
          )}
        />
      ) : (
        <svg
          viewBox="0 0 24 24"
          shapeRendering="crispEdges"
          className={cn(
            "shrink-0 rounded-xl border-2 border-ink-900 shadow-[0_10px_30px_rgba(0,0,0,.45)]",
            collapsed ? "h-[52px] w-[52px]" : "h-[96px] w-[96px] translate-y-1"
          )}
          aria-hidden
        >
          <rect width="24" height="24" fill={c.art.ground} />
          <rect x="6" y="5" width="12" height="3" fill="#0E1B2B" />
          <rect x="6" y="8" width="12" height="11" fill="#E8B88A" />
          <rect x="8" y="12" width="2" height="2" fill="#15131F" />
          <rect x="14" y="12" width="2" height="2" fill="#15131F" />
          <rect x="5" y="19" width="14" height="5" fill="#102033" />
          <rect x="11" y="19" width="2" height="5" fill={c.art.disc} />
        </svg>
      )}

      <div className="min-w-0 flex-1">
        {/* flex-wrap: where the name and the seven icons cannot share a
            line, the icons drop under the name instead of squeezing it to
            one word per line. Where they fit (every desktop width) it is
            the same single row. */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <h1
            className={cn(
              "m-0 flex min-w-0 max-w-full items-center gap-2 font-extrabold tracking-[-0.02em] text-white",
              collapsed ? "text-[22px]" : "text-[34px]"
            )}
            style={collapsed ? undefined : { textShadow: "0 2px 18px rgba(0,0,0,.6)" }}
          >
            {/* The full name, always: where it cannot hold one line it wraps
                (an ellipsis would hide it on touch, where title= never
                shows). On every width where it fits this is one line. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
            {c.verified && <Seal size={collapsed ? 15 : 20} />}
          </h1>
          <SampleChip
            source={c.source}
            gaps={c.gaps}
            // Dev: this collection row did not come from Postgres.
            note="This collection is a sample."
          />
          <div className="flex items-center gap-1.5">
            <ActionIcon
              label={saved ? "Saved" : "Save collection"}
              onClick={() => void toggleSave()}
            >
              <Bookmark size={15} className={saved ? "fill-green-400 text-green-400" : undefined} />
            </ActionIcon>
            <ActionIcon
              label="Collection info"
              bubble={
                <>
                  <b className="mb-1 block text-white">{c.name}</b>
                  {c.about ?? "No description yet."}
                </>
              }
            >
              <Info size={15} />
            </ActionIcon>
            <ActionIcon
              label={
                c.address
                  ? copied
                    ? "Address copied"
                    : `Copy address${c.explorer ? ` · view on ${c.explorer}` : ""}`
                  : "Collection address"
              }
              disabledReason={
                c.address
                  ? null
                  : "this collection has not been deployed, so it has no on-chain address yet"
              }
              bubble={
                <>
                  <b className="mb-1 block text-white">{copied ? "Copied" : "Collection address"}</b>
                  <span className="block break-all font-mono text-[11px] text-ink-300">{c.address}</span>
                  {c.explorer && (
                    <span className="mt-1.5 block text-ink-400">Opens on {c.explorer}.</span>
                  )}
                </>
              }
              onClick={() => {
                if (!c.address) return;
                void navigator.clipboard?.writeText(c.address);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
            >
              <Copy size={15} />
            </ActionIcon>
            <ActionIcon
              label="Website"
              href={c.website ? `https://${c.website}` : undefined}
              disabledReason={
                c.website
                  ? null
                  : socialsGap ??
                    // Dev: Collection has no website column.
                    "This collection has no website link yet"
              }
            >
              <Globe size={15} />
            </ActionIcon>
            <ActionIcon
              label="X"
              href={c.x ? `https://x.com/${c.x}` : undefined}
              disabledReason={
                c.x ? null : socialsGap ?? /* Dev: Collection has no X column. */ "This collection has no X link yet"
              }
            >
              <XLogo size={13} />
            </ActionIcon>
            <ActionIcon label={shareNote ?? "Share · copy link"} onClick={share}>
              <Share2 size={15} />
            </ActionIcon>
            {/* MORE — a real menu. Every row either acts or says why not. */}
            <span className="relative">
              <ActionIcon label="More" onClick={() => setMoreOpen((o) => !o)}>
                <MoreHorizontal size={16} />
              </ActionIcon>
              {moreOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+8px)] z-50 w-[248px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 text-left shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      share();
                      setMoreOpen(false);
                    }}
                    className="flex w-full rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                  >
                    Copy page link
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void navigator.clipboard?.writeText(c.id);
                      setMoreOpen(false);
                    }}
                    className="flex w-full rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                  >
                    Copy collection id
                  </button>
                  {c.explorerUrl ? (
                    <a
                      role="menuitem"
                      href={c.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setMoreOpen(false)}
                      className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      View on {c.explorer ?? "explorer"}
                      <ExternalLink size={11} />
                    </a>
                  ) : (
                    <span className="block rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-600">
                      No explorer link — not deployed
                    </span>
                  )}
                  <span
                    className="block cursor-not-allowed rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-600"
                    title="No moderation endpoint exists for collections — there is nothing to submit a report to."
                  >
                    Report collection — not wired
                  </span>
                </div>
              )}
            </span>
          </div>
        </div>
        {saveNote && (
          <div className="mt-1.5 text-[11.5px] font-bold text-amber-300">{saveNote}</div>
        )}

        {/* CHIPS AND FIGURES SHARE AN EYELINE (founder 2026-10-08) — the
            metrics dropped off the name's line onto this one, so the two
            halves of the strip read as one row instead of two stacked ones. */}
        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <MetaChip title={c.chain ? undefined : "This collection has not chosen a chain yet."}>
              {c.chain ?? "No chain"}
            </MetaChip>
            <MetaChip>
              By <IdentityCell id={c.creator} size={16} badgeSize={11} />
            </MetaChip>
            <MetaChip>{fmtCount(c.items)} items</MetaChip>
            <MetaChip title="Minted / declared supply. Both real.">
              {fmtCount(c.minted)} minted
            </MetaChip>
            <MetaChip>{monthYear(c.createdIso)}</MetaChip>
            <MetaChip
              title={
                c.royaltyPct == null
                  ? royaltyGap ?? /* Dev: Collection has no royalty column. */ "The creator fee isn't available for this collection yet."
                  : undefined
              }
            >
              {c.royaltyPct == null ? WITHHELD : `${c.royaltyPct}%`} creator fee
            </MetaChip>
          </div>
          <div className="flex flex-wrap items-end gap-x-7 gap-y-3 pr-12">
            <Stat
              label="Floor price"
              value={money(c.floorUsd, currency)}
              title={c.floorUsd == null ? floorGap ?? undefined : undefined}
            />
            <Stat
              label="1D floor %"
              value={fmtPct(c.floor1dPct)}
              tone={c.floor1dPct == null ? undefined : c.floor1dPct >= 0 ? "up" : "down"}
            />
            <Stat label="Top offer" value={money(c.topOfferUsd, currency)} />
            <Stat label="24h volume" value={compactMoney(c.vol24hUsd, currency)} />
            <Stat label="Total volume" value={compactMoney(c.volTotalUsd, currency)} />
            <Stat
              label="Listed"
              value={fmtCount(c.listed)}
              // One decimal, not the raw float: listedPct is a computed
              // ratio (22/30), so unformatted it renders
              // "(73.33333333333333%)" and blows the stat box's line.
              sub={c.listedPct == null ? undefined : `(${c.listedPct.toFixed(1)}%)`}
            />
            <Stat
              label="Owners (unique)"
              value={fmtCount(c.owners)}
              // Same rounding as listedPct above — a computed ratio, so it
              // needs formatting at the render, not at the source (the
              // payload keeps full precision on purpose).
              sub={c.ownersPct == null ? undefined : `(${c.ownersPct.toFixed(1)}%)`}
            />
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

  // The hairline stays outside the zoom (1px at every k); everything inside
  // — padding, avatar, type, icons, the toggle — is design*k.
  if (collapsed) {
    return (
      <div className="border-b border-ink-700">
        <div ref={fit.ref}>
          <div className="relative px-5 pb-3 pt-4" style={fit.style}>
            {identity}
            {toggle}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex w-full flex-col justify-end overflow-hidden" style={{ minHeight: BANNER_H }}>
      {c.bannerUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={c.bannerUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
      ) : (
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
      )}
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
      {/* IN FLOW, not absolute: the strip sits on the banner's floor
          (justify-end) and the banner is at least BANNER_H, so where it
          fits this is the old bottom-pinned overlay pixel for pixel; where
          it does not, the banner grows instead of clipping the name. */}
      <div ref={fit.ref} className="relative z-10">
        <div className="relative px-5 pb-4" style={{ paddingTop: HERO_HEADROOM, ...fit.style }}>
          {identity}
          {toggle}
        </div>
      </div>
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
/** ⚠️ NARROWED FROM `string`. The tab drove a chained ternary on a plain
 *  string, so a typo in one branch was a silently unreachable tab. */
type PageTab = (typeof PAGE_TABS)[number];

/** Every option the reference offers — and the ONE map from its label to the
 *  server's sort key.
 *
 *  ⚠️ FOUR OF THESE CANNOT BE SERVED AND TWO MORE ARE REFUSED BY THE ROUTE.
 *  MarketItemSort declares eight keys; this menu declares twelve labels. The
 *  four with no key ('Top offer', 'Highest/Lowest last sale', 'Oldest') have
 *  nothing to order by, and items.ts marks 'recent-sale' and 'recent-transfer'
 *  UNAVAILABLE (no secondary-sale table, no transfer index) — the route
 *  answers a named 400 rather than ignoring them.
 *
 *  So they are DISABLED with the reason on hover. A sort control that appears
 *  to work and does nothing is worse than one that says why it cannot. */
const SORTS = [
  "Price low to high", "Price high to low", "Most rare", "Least rare",
  "Recently listed", "Highest last sale", "Lowest last sale", "Top offer",
  "Recently transferred", "Recently created", "Oldest", "Recently sold",
] as const;
type Sort = (typeof SORTS)[number];

const SORT_KEYS: Record<Sort, MarketItemSort | null> = {
  "Price low to high": "price-asc",
  "Price high to low": "price-desc",
  "Most rare": "rank-asc",
  "Least rare": "rank-desc",
  "Recently listed": "recent-listed",
  "Recently created": "recent-created",
  "Recently sold": "recent-sale",
  "Recently transferred": "recent-transfer",
  // No key at all — nothing in MarketItemSort orders by these.
  "Highest last sale": null,
  "Lowest last sale": null,
  "Top offer": null,
  Oldest: null,
};

/** Which gap field explains a label's refusal, so the tooltip quotes the
 *  PAYLOAD's own reason rather than a sentence invented here. The fallback is
 *  one line, kept here and nowhere else. */
/* Developer notes behind each fallback (the handover detail; viewer copy is
   the `fallback` string):
   - Recently sold: no table records a sale between two users, so 'recently
     sold' has no key. The items route refuses this sort by name.
   - Recently transferred: nothing indexes NFT transfers (Mint.ownerWallet is
     overwritten in place), so there is no transfer clock to sort on.
   - Highest / Lowest last sale: last-sale price has no source —
     Mint.priceMicroUsdAtMint is a PRIMARY mint price.
   - Top offer: there is no Offer model, so no per-item top offer to order by.
   - Oldest: the reverse of a creation order the route does not expose (only
     recent-created), so it cannot be served. */
const SORT_BLOCKED: Partial<Record<Sort, { field: string; fallback: string }>> = {
  "Recently sold": {
    field: "secondarySales",
    fallback: "Sorting by last sale isn't available yet.",
  },
  "Recently transferred": {
    field: "transfers",
    fallback: "Sorting by transfers isn't available yet.",
  },
  "Highest last sale": {
    field: "secondarySales",
    fallback: "Sorting by last sale isn't available yet.",
  },
  "Lowest last sale": {
    field: "secondarySales",
    fallback: "Sorting by last sale isn't available yet.",
  },
  "Top offer": {
    field: "offers",
    fallback: "Sorting by top offer isn't available yet.",
  },
  Oldest: {
    field: "transfers",
    fallback: "Sorting by oldest isn't available yet.",
  },
};

/** Sorts that work for SOME collections and are refused only when the items
 *  payload says so. Rarity: a collection minted with no generated pool has
 *  no rarity ranks, the items route refuses the rank sorts for it, and its
 *  page carries the "rarity" gap — so the controls say why instead of
 *  quietly ordering by mint number. */
const SORT_REFUSED_BY_GAP: Partial<Record<Sort, string>> = {
  "Most rare": "rarity",
  "Least rare": "rarity",
};

function sortRefusal(label: Sort, gaps: MarketGap[] | undefined): string | null {
  const byGap = SORT_REFUSED_BY_GAP[label];
  if (byGap) return gapReason(gaps, byGap);
  const blocked = SORT_BLOCKED[label];
  if (!blocked) return null;
  return gapReason(gaps, blocked.field) ?? blocked.fallback;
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

function SortMenu({
  value,
  onChange,
  gaps,
}: {
  value: Sort;
  onChange: (s: Sort) => void;
  gaps: MarketGap[] | undefined;
}) {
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
        <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[240px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
          {SORTS.map((o) => {
            const refusal = sortRefusal(o, gaps);
            if (refusal) {
              return (
                <span
                  key={o}
                  role="menuitemradio"
                  aria-checked={false}
                  aria-disabled
                  title={refusal}
                  className="flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] font-semibold text-ink-600"
                >
                  {o}
                  <AlertTriangle size={11} className="shrink-0" />
                </span>
              );
            }
            return (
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
            );
          })}
        </div>
      )}
    </div>
  );
}

function CollectionToolbar({ tab, onTab }: { tab: PageTab; onTab: (t: PageTab) => void }) {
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

/** What the display-settings gear actually sets. Every one of these is a
 *  LOCAL render choice, which is the only honest thing a display menu can be
 *  on a surface whose figures are server-owned. */
export interface DisplaySettings {
  showLastSale: boolean;
  showRarity: boolean;
  showBuyOnHover: boolean;
}

const DISPLAY_DEFAULTS: DisplaySettings = {
  showLastSale: true,
  showRarity: true,
  showBuyOnHover: true,
};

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
  sortGaps,
  view,
  onView,
  insights,
  onInsights,
  insightsAvailable = true,
  display,
  onDisplay,
}: {
  value: string;
  onChange: (v: string) => void;
  onCollapse: () => void;
  collapsed: boolean;
  sort: Sort;
  onSort: (s: Sort) => void;
  sortGaps: MarketGap[] | undefined;
  view: ViewId;
  onView: (v: ViewId) => void;
  insights: boolean;
  onInsights: (v: boolean) => void;
  /** False hides the Insights button (its panel is all sample data, so it
   *  is not offered with the demo switch off). */
  insightsAvailable?: boolean;
  display: DisplaySettings;
  onDisplay: (d: DisplaySettings) => void;
}) {
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!gearOpen) return;
    const down = (e: MouseEvent) => {
      if (!gearRef.current?.contains(e.target as Node)) setGearOpen(false);
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [gearOpen]);

  const rows: { key: keyof DisplaySettings; label: string }[] = [
    { key: "showRarity", label: "Rarity rank on cards" },
    { key: "showLastSale", label: "Last sale line" },
    { key: "showBuyOnHover", label: "Buy button on hover" },
  ];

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
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onChange("")}
            className="shrink-0 text-ink-500 transition hover:text-white"
          >
            <X size={12} />
          </button>
        )}
      </label>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <SortMenu value={sort} onChange={onSort} gaps={sortGaps} />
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
        {/* DISPLAY SETTINGS — was dead markup. It is a LOCAL render menu: the
            three things a card can honestly stop drawing. */}
        <div ref={gearRef} className="relative shrink-0">
          <button
            type="button"
            aria-label="Display settings"
            aria-expanded={gearOpen}
            aria-haspopup="menu"
            title="Display settings"
            onClick={() => setGearOpen((o) => !o)}
            className={cn(
              "grid h-8 w-8 place-items-center rounded-lg border transition",
              gearOpen
                ? "border-green-400/50 bg-green-400/10 text-green-300"
                : "border-ink-700 bg-ink-800 text-ink-300 hover:border-white/20 hover:text-white"
            )}
          >
            <Settings size={15} />
          </button>
          {gearOpen && (
            <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[232px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
              <div className="px-1.5 pb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                Card display
              </div>
              {rows.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={display[r.key]}
                  onClick={() => onDisplay({ ...display, [r.key]: !display[r.key] })}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-1.5 py-1.5 text-left text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  {r.label}
                  <span
                    aria-hidden
                    className={cn(
                      "grid h-4 w-4 shrink-0 place-items-center rounded-sm border",
                      display[r.key] ? "border-green-400 bg-green-400 text-ink-950" : "border-ink-600"
                    )}
                  >
                    {display[r.key] && (
                      <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth={4}>
                        <path d="M4 12.5 9.5 18 20 6.5" />
                      </svg>
                    )}
                  </span>
                </button>
              ))}
              <div className="mt-1 border-t border-ink-700 px-1.5 pt-1.5 text-[10.5px] leading-relaxed text-ink-500">
                Currency lives in the footer toggle — one switch for every figure
                on the page.
              </div>
            </div>
          )}
        </div>
        {/* Insights OPENS THE ANALYTICS PANEL — the same one Pro mode shows.
            In the reference this control and that panel are the same feature,
            so wiring it to anything else would invent a second one. */}
        {insightsAvailable && (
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
        )}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE FILTER SIDEBAR
   ════════════════════════════════════════════════════════════════════

   Every accordion here used to open onto NOTHING: `Section` rendered
   `{open && children}` and all six call sites passed no children. They are
   filled now, and each one is filled from the thing that can actually serve
   it — the trait distribution is REAL (TraitLayer / TraitValue, counted over
   GeneratedItem), the price range runs against SYNTHESIZED prices and says
   so, and "Marketplaces" has no venue to aggregate because no Listing model
   exists at all. */

const STATUSES = ["All", "Listed", "Not Listed"] as const;
type Status = (typeof STATUSES)[number];

function Section({
  title,
  count,
  children,
  open: initial = false,
  badge,
}: {
  title: string;
  count?: number;
  children?: React.ReactNode;
  open?: boolean;
  badge?: React.ReactNode;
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
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{title}</span>
          {badge}
        </span>
        <span className="flex items-center gap-2">
          {count != null && <span className="text-[12px] font-semibold tabular-nums text-ink-400">{count}</span>}
          <ChevronDown size={14} className={cn("text-ink-400 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && <div className="pb-3">{children}</div>}
    </div>
  );
}

/** One trait value, as a toggle. The count and the percentage are REAL. */
function TraitToggle({
  card,
  on,
  onToggle,
}: {
  card: MarketTraitCard;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-semibold transition-colors",
        on ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.05] hover:text-white"
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className={cn(
            "grid h-3.5 w-3.5 shrink-0 place-items-center rounded-sm border",
            on ? "border-green-400 bg-green-400 text-ink-950" : "border-ink-600"
          )}
        >
          {on && (
            <svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" strokeWidth={4}>
              <path d="M4 12.5 9.5 18 20 6.5" />
            </svg>
          )}
        </span>
        <span className="truncate">{card.value}</span>
      </span>
      <span className="shrink-0 tabular-nums text-ink-500">
        {fmtCount(card.count)}
        <span className="ml-1 text-ink-600">{card.pct.toFixed(1)}%</span>
      </span>
    </button>
  );
}

function FilterSidebar({
  status,
  onStatus,
  sort,
  onSort,
  traits,
  traitsRes,
  selectedTraits,
  onToggleTrait,
  onClearTraits,
  priceDraft,
  onPriceDraft,
  onApplyPrice,
  priceActive,
  priceNote,
  listingsNote,
  sortGaps,
}: {
  status: Status;
  onStatus: (s: Status) => void;
  sort: Sort;
  onSort: (s: Sort) => void;
  traits: MarketTraits | null;
  traitsRes: Resource<unknown>;
  selectedTraits: string[];
  onToggleTrait: (key: string) => void;
  onClearTraits: () => void;
  priceDraft: { min: string; max: string };
  onPriceDraft: (d: { min: string; max: string }) => void;
  onApplyPrice: () => void;
  priceActive: boolean;
  priceNote: string | null;
  listingsNote: string | null;
  /** The items payload's gaps — the Rarity section is refused by them the
   *  same way the sort menu is (see sortRefusal). */
  sortGaps: MarketGap[] | undefined;
}) {
  const demo = useCollectionDemo();
  const rarityRefusal = sortRefusal("Most rare", sortGaps);
  const byCategory = useMemo(() => {
    const map = new Map<string, MarketTraitCard[]>();
    for (const card of traits?.cards ?? []) {
      const list = map.get(card.category);
      if (list) list.push(card);
      else map.set(card.category, [card]);
    }
    for (const list of map.values()) list.sort((a, b) => a.count - b.count);
    return map;
  }, [traits]);

  const categories = traits?.categories ?? [];

  return (
    // Filters only. The sweep left this column on 2026-10-08 for its own
    // pinned bar above the footer, which is where the reference keeps it and
    // the only place it is genuinely always visible.
    <aside className="flex w-[250px] shrink-0 flex-col self-start pb-6">
      <div>
        <div className="border-b border-ink-700/70 pb-4">
          <div className="flex items-center justify-between py-3">
            <span className="text-[13px] font-bold text-white">Status</span>
            {listingsNote && (
              <SampleChip source="mock" note={listingsNote} />
            )}
          </div>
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

        {/* RARITY — the rank IS real (GeneratedItem.rarityRank), but the items
            query has no rank-RANGE parameter, so what this section can
            honestly offer is the ordering, server-side. */}
        <Section title="Rarity">
          <div className="flex flex-col gap-1.5">
            {(["Most rare", "Least rare"] as const).map((s) => (
              <button
                key={s}
                type="button"
                // Refused when the items payload carries the rarity gap (a
                // collection with no ranks): the route would refuse the sort.
                disabled={rarityRefusal != null}
                title={rarityRefusal ?? undefined}
                onClick={() => onSort(s)}
                aria-pressed={sort === s}
                className={cn(
                  "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition",
                  rarityRefusal != null
                    ? "cursor-not-allowed text-ink-600"
                    : sort === s
                      ? "bg-ink-700 text-white"
                      : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                )}
              >
                {s === "Most rare" ? "Rarest first" : "Most common first"}
              </button>
            ))}
            {/* Dev: a rank RANGE filter needs a `minRank` / `maxRank`
                parameter on the items route, which does not exist — so this
                orders rather than filters. */}
            <p className="m-0 pt-1 text-[10.5px] leading-relaxed text-ink-500">
              {rarityRefusal ??
                "Rarity ranks are real. Filtering by a rank range isn't available yet, so this sorts instead."}
            </p>
          </div>
        </Section>

        {/* PRICE — a real server filter (minPrice / maxPrice) over prices that
            are synthesized. Wired, and marked. */}
        <Section title="Price" badge={<SampleChip source="mock" note={priceNote ?? undefined} />}>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                inputMode="decimal"
                value={priceDraft.min}
                onChange={(e) =>
                  onPriceDraft({ ...priceDraft, min: e.target.value.replace(/[^\d.]/g, "") })
                }
                placeholder="Min"
                aria-label="Minimum price in USD"
                className="h-8 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
              />
              <span className="shrink-0 text-[11px] text-ink-500">to</span>
              <input
                inputMode="decimal"
                value={priceDraft.max}
                onChange={(e) =>
                  onPriceDraft({ ...priceDraft, max: e.target.value.replace(/[^\d.]/g, "") })
                }
                placeholder="Max"
                aria-label="Maximum price in USD"
                className="h-8 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
              />
              <span className="shrink-0 text-[10.5px] font-bold text-ink-500">USD</span>
            </div>
            <button
              type="button"
              onClick={onApplyPrice}
              className="h-8 rounded-lg border border-ink-700 bg-ink-800 text-[12px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
            >
              {priceActive ? "Update range" : "Apply"}
            </button>
            {/* USD always, never the native coin: the input is the unit the
                data is in, and the toggle only changes how it is RENDERED. */}
            <p className="m-0 text-[10.5px] leading-relaxed text-ink-500">
              Entered in USD, which is the unit every figure is stored in.
              {/* Dev: the prices it filters are synthesized fixtures. */}
              {demo && " The prices it filters are samples — see the chip."}
            </p>
          </div>
        </Section>

        {/* MARKETPLACES — there is exactly one venue and it holds no listings.
            An aggregation filter with one disabled row is the honest shape. */}
        <Section title="Marketplaces">
          <div className="flex flex-col gap-2">
            <span className="inline-flex h-7 w-fit items-center gap-2 rounded-lg bg-ink-700 px-3 text-[12px] font-bold text-white">
              <span className="inline-grid h-3.5 w-3.5 place-items-center rounded-sm bg-green-400/15 text-[8px] font-black text-green-300">
                Σ
              </span>
              Sigma
            </span>
            <p className="m-0 text-[10.5px] leading-relaxed text-ink-500">
              {listingsNote ??
                "Sigma is the only venue and nothing aggregates another one, so there is nothing to filter between."}
            </p>
          </div>
        </Section>

        <div className="flex items-center justify-between pt-4">
          <span className="text-[13px] font-bold text-white">Traits</span>
          {selectedTraits.length > 0 && (
            <button
              type="button"
              onClick={onClearTraits}
              className="text-[11.5px] font-bold text-ink-400 transition hover:text-white"
            >
              Clear {selectedTraits.length}
            </button>
          )}
        </div>
        {traitsRes.failed && !traits ? (
          <BlockError
            label="Traits"
            error={traitsRes.error}
            onRetry={traitsRes.reload}
            className="mt-2"
          />
        ) : !traits && traitsRes.loading ? (
          <div className="flex flex-col gap-2 pt-3">
            <SkeletonBar h={30} />
            <SkeletonBar h={30} />
            <SkeletonBar h={30} />
          </div>
        ) : categories.length === 0 ? (
          <p className="m-0 pt-3 text-[11.5px] leading-relaxed text-ink-400">
            This collection has no trait layers, so there is nothing to filter by.
          </p>
        ) : (
          categories.map((t) => {
            const cards = byCategory.get(t.name) ?? [];
            return (
              <Section key={t.name} title={t.name} count={t.count}>
                {cards.length === 0 ? (
                  <p className="m-0 px-2 text-[11px] text-ink-500">
                    No values counted for this layer.
                  </p>
                ) : (
                  <div className="no-scrollbar max-h-[260px] overflow-y-auto" style={{ scrollbarWidth: "none" }}>
                    {cards.map((card) => (
                      <TraitToggle
                        key={card.key}
                        card={card}
                        on={selectedTraits.includes(card.key)}
                        onToggle={() => onToggleTrait(card.key)}
                      />
                    ))}
                  </div>
                )}
              </Section>
            );
          })
        )}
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
 *  but the first. A max-price-per-item narrows the pool before the slice.
 *
 *  ⚠️ IT READS THE SAME LIST THE GRID DOES. It used to read the fixture
 *  (`c.items_`) directly while the grid read the filter pipeline, so the bar
 *  swept items that were not on screen. It now takes the page's one items
 *  array as a prop.
 *
 *  THE GREEN BUTTON IS WIRED: quoteBuy over the swept indexes, then
 *  executeBuy — and it renders the quote's own `refusal`, which is how the
 *  user learns there is no settlement path instead of watching a button do
 *  nothing. */
const SWEEP_MAX = 50;

function SweepBar({
  currency,
  items,
  collectionKey,
  onCollectionOffer,
  sample,
  sampleNote,
}: {
  currency: Currency;
  items: MarketItem[];
  collectionKey: string | null;
  onCollectionOffer: () => void;
  sample: boolean;
  sampleNote: string | null;
}) {
  const [side, setSide] = useState<"Buy" | "Sell">("Buy");
  const [count, setCount] = useState(0);
  const [maxPer, setMaxPer] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // One k for the whole bar, from its own content width; smallest type is
  // the 10px sample chip. Under the floor the strip keeps its scroll.
  const fit = useContentFit(typeFloorK(10));

  const listed = items.filter((n) => n.listed && n.priceUsd != null);
  const ceiling = Number(maxPer) > 0 ? Number(maxPer) : Infinity;
  const pool = listed.filter((n) => (n.priceUsd ?? 0) <= ceiling);
  const cap = Math.min(SWEEP_MAX, pool.length);
  const picked = pool.slice(0, Math.min(count, cap));
  const total = picked.reduce((sum, n) => sum + (n.priceUsd ?? 0), 0);
  const clamp = (n: number) => Math.max(0, Math.min(cap, Math.round(n)));

  /** QUOTE, THEN EXECUTE — the figure the user approves is the figure that
   *  fires, matching /api/mint/quote and /api/intents/quote. A refusal is
   *  rendered, never swallowed. */
  const sweep = useCallback(async () => {
    if (busy) return;
    setNote(null);
    if (!collectionKey) {
      setNote("No collection resolved — nothing to buy.");
      return;
    }
    if (side === "Sell") {
      // Dev: sweep-sell needs a listing you own and an accepted offer to fill.
      // Neither is wired.
      setNote("Sweep-selling isn't live yet.");
      return;
    }
    const indexes = (picked.length > 0 ? picked : pool.slice(0, 1)).map((n) => n.index);
    if (indexes.length === 0) {
      setNote("Nothing listed in range to sweep.");
      return;
    }
    setBusy(true);
    try {
      const quoted = await quoteBuy(collectionKey, indexes);
      if (!quoted.ok) {
        // The machine code is logged, never rendered.
        if (!quoted.message) console.warn("[collection sweep] quote failed:", quoted.error ?? "UNKNOWN");
        setNote(quoted.message ?? "Couldn't price these items right now — try again.");
        return;
      }
      const quotes: MarketBuyQuote[] = quoted.data?.quotes ?? [];
      if (quotes.length === 0) {
        setNote("Couldn't price those items right now — try again.");
        return;
      }
      // ONE refusal is enough to stop the sweep: a partial fill is not a
      // sweep, and the user approved a total.
      const refused = quotes.find((q) => q.refusal);
      if (refused?.refusal) {
        setNote(refused.refusal);
        return;
      }
      const results = await Promise.all(
        quotes.map((q) => executeBuy(collectionKey, q.quoteId))
      );
      const failure = results.find((r) => !r.ok || r.data?.ok === false);
      if (failure) {
        setNote(
          failure.data?.message ??
            failure.message ??
            `Purchase refused (${failure.data?.error ?? failure.error ?? "UNKNOWN"}).`
        );
        return;
      }
      setNote(`Filled ${results.length} ${results.length === 1 ? "item" : "items"}.`);
    } finally {
      setBusy(false);
    }
  }, [busy, collectionKey, picked, pool, side]);

  return (
    // The hairline sits on the measuring box (1px at every k); the strip is
    // 51 so the pair still totals the design's 52.
    <div ref={fit.ref} className="shrink-0 border-t border-ink-700">
    <div
      ref={fit.rowRef}
      className="no-scrollbar flex h-[51px] items-center gap-3 overflow-x-auto px-5"
      style={{ scrollbarWidth: "none", ...fit.style }}
    >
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
        disabled={cap === 0}
        onChange={(e) => setCount(clamp(Number(e.target.value)))}
        className="h-1.5 w-[200px] shrink-0 cursor-pointer appearance-none rounded-full bg-ink-700 disabled:cursor-not-allowed disabled:opacity-40"
        style={{ accentColor: "#4ADE80" }}
      />

      <div className="inline-flex h-8 shrink-0 items-center rounded-lg border border-ink-700">
        <button type="button" aria-label="One fewer" disabled={Math.min(count, cap) <= 0} title={cap === 0 ? "Nothing listed to sweep" : undefined} onClick={() => setCount((n) => clamp(Math.min(n, cap) - 1))} className="grid h-8 w-8 place-items-center text-ink-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-ink-300">
          <Minus size={13} />
        </button>
        <span className="min-w-[34px] text-center text-[13px] font-extrabold tabular-nums text-white">{Math.min(count, cap)}</span>
        <button type="button" aria-label="One more" disabled={count >= cap} title={cap === 0 ? "Nothing listed to sweep" : undefined} onClick={() => setCount((n) => clamp(n + 1))} className="grid h-8 w-8 place-items-center text-ink-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-ink-300">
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
          aria-label="Max price per item in USD"
          className="min-w-0 flex-1 bg-transparent text-[13px] font-bold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
        />
        {/* USD, ALWAYS. The input is the stored unit; the footer toggle is a
            display switch and must not change what a typed number means. */}
        <span className="shrink-0 text-[11px] font-bold text-ink-500">USD</span>
      </div>

      {sample && <SampleChip source="mock" note={sampleNote ?? undefined} />}

      {note && (
        <span
          role="status"
          title={note}
          className="max-w-[360px] shrink-0 truncate text-[11.5px] font-bold text-amber-300"
        >
          {note}
        </span>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onCollectionOffer}
          className="h-9 shrink-0 rounded-lg border border-ink-700 bg-ink-800 px-4 text-[12.5px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          Make collection offer
        </button>
        <button
          type="button"
          onClick={() => void sweep()}
          disabled={busy || (side === "Buy" && pool.length === 0)}
          className="h-9 shrink-0 rounded-lg bg-green-400 px-5 text-[12.5px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy
            ? "Quoting…"
            : count > 0 && cap > 0
              ? `Buy ${Math.min(count, cap)} · ${money(total, currency)}`
              : "Buy floor"}
        </button>
      </div>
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

function ItemCard({
  item,
  onOpen,
  currency,
  display,
}: {
  item: MarketItem;
  onOpen: () => void;
  currency: Currency;
  display: DisplaySettings;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group block overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      {/* The art is never covered — the hover state belongs to the metrics
          strip underneath it (founder 2026-10-08). */}
      <NftArt item={item} className="block aspect-square w-full" />
      <div className="relative">
        <div className="px-3 py-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[12.5px] font-bold text-white">{item.name}</span>
            {/* Still grey — it is a rank, not the price — but a step up from
                ink-500/10.5px, which disappeared against the card. */}
            {display.showRarity && (
              <span className="shrink-0 text-[11.5px] font-semibold tabular-nums text-ink-400">
                {item.rank == null ? WITHHELD : `#${item.rank.toLocaleString()}`}
              </span>
            )}
          </div>
          {/* THE PRICE IS THE CARD. Biggest thing in the strip by a clear
              margin (founder 2026-10-08) — nothing else here competes. */}
          <div className="mt-1.5 text-[19px] font-extrabold leading-none tabular-nums tracking-[-0.015em] text-white">
            {money(item.priceUsd, currency)}
          </div>
          {/* LAST SALE, not a countdown: these are fixed-price listings, not
              auctions. The label is carried as a real uppercase eyebrow so it
              reads as a labelled figure rather than a trailing grey line. */}
          {display.showLastSale && (
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-400">
                Last sale
              </span>
              <span className="truncate text-[12px] font-bold tabular-nums text-ink-200">
                {money(item.lastSaleUsd, currency)}
              </span>
            </div>
          )}
        </div>
        {/* Buy now covers the METRICS only — never the art — and spans the
            card so it reads as the buy button, not a chip. It opens the semi
            modal, which is where a buy is reviewed and refused. */}
        {display.showBuyOnHover && item.listed && (
          <span className="absolute inset-0 grid translate-y-1 place-items-center bg-ink-800 px-3 opacity-0 transition duration-150 group-hover:translate-y-0 group-hover:opacity-100">
            <span className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-green-400 text-[13.5px] font-extrabold text-ink-950">
              Buy now
            </span>
          </span>
        )}
      </div>
    </button>
  );
}

function ItemGrid({
  items,
  total,
  currency,
  colOffset,
  onOpen,
  display,
  loading,
  filtered,
  sample,
  sampleSource,
  sampleGaps,
  onMore,
  canLoadMore,
  moreLabel,
}: {
  items: MarketItem[];
  /** The SERVER's total for the filter, never the loaded page's length — the
   *  grid shows 48 of 30,811 and the header must say so. */
  total: number;
  currency: Currency;
  colOffset: number;
  onOpen: (item: MarketItem) => void;
  display: DisplaySettings;
  loading: boolean;
  /** Any filter, search or non-All status applied — decides the empty copy. */
  filtered: boolean;
  sample: boolean;
  sampleSource: DataSource | null;
  sampleGaps: MarketGap[] | undefined;
  onMore: () => void;
  canLoadMore: boolean;
  /** Says what the control will DO — grow the page, or advance the window
   *  once the route's 200-row ceiling is reached. */
  moreLabel: string;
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

  // The layout buttons shift the measured default rather than replacing it,
  // so "compact" is still responsive — it is two columns denser than whatever
  // the column currently fits, never a fixed number that overflows.
  const effCols = Math.max(2, cols + colOffset);

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between gap-3 pb-3">
        <span className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide text-ink-400">
          {fmtCount(total)} items
          {items.length < total && (
            <span className="font-semibold normal-case tracking-normal text-ink-500">
              · showing {fmtCount(items.length)}
            </span>
          )}
        </span>
        {sample && (
          <SampleChip
            source={sampleSource ?? "mock"}
            gaps={sampleGaps}
            note="Prices, listings and last sales on these cards are samples."
          />
        )}
      </div>
      <div
        ref={ref}
        data-testid="collection-item-grid"
        className="grid gap-3 pb-4"
        style={{ gridTemplateColumns: `repeat(${effCols}, minmax(0, 1fr))` }}
      >
        {items.map((n) => (
          <ItemCard key={n.id} item={n} currency={currency} display={display} onOpen={() => onOpen(n)} />
        ))}
      </div>
      {loading && items.length === 0 && <SkeletonCards count={effCols * 2} cols={effCols} />}
      {!loading && items.length === 0 && (
        filtered ? (
          <EmptyState
            title="No items match this filter."
            reason="Clear a trait, widen the price range, or switch the status back to All."
          />
        ) : (
          <EmptyState title="No items yet" />
        )
      )}
      {canLoadMore && (
        <div className="flex justify-center pb-8 pt-1">
          <button
            type="button"
            onClick={onMore}
            disabled={loading}
            className="h-9 rounded-lg border border-ink-700 bg-ink-800 px-5 text-[12.5px] font-extrabold text-white transition hover:border-white/20 active:scale-[0.98] disabled:opacity-40"
          >
            {loading ? "Loading…" : moreLabel}
          </button>
        </div>
      )}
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

   ⚠️ EACH RAIL CARRIES ITS OWN PROVENANCE AND ITS OWN SUBTITLE, and both are
   RENDERED. Two of the four are real (rarity ranks are a column) and two are
   ranked on prices the schema has no source for, so stamping the tab as a
   whole would take the worst of the four and hide that half of it is real.
   The subtitle is the rail's own sentence — not a caption written here.

   Every rail is the SAME card and the SAME row mechanics; only the ordering
   and the card's sub-line change. Clicking any card opens the semi-expanded
   modal in the dock, exactly as the Items grid does — one way in, from
   everywhere. */

const RAIL_ICON: Record<MarketExploreRail["key"], typeof Tag> = {
  "best-deals": Tag,
  rarest: Gem,
  "top-sales-7d": BarChart3,
  "recent-sales": ShoppingCart,
};

function isSaleRail(key: MarketExploreRail["key"]): boolean {
  return key === "top-sales-7d" || key === "recent-sales";
}

function ExploreCard({
  item,
  sale,
  currency,
  width,
  onOpen,
}: {
  item: MarketItem;
  sale: boolean;
  currency: Currency;
  width: string;
  onOpen: () => void;
}) {
  // Sales rails lead with what it SOLD for; listing rails lead with the ask.
  const lead = sale ? (item.lastSaleUsd ?? item.priceUsd) : item.priceUsd;
  const sub = sale
    ? ago(item.lastSaleAgoMin)
    : item.lastSaleUsd != null
      ? `Last sale ${money(item.lastSaleUsd, currency)}`
      : "No sales yet";
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ width }}
      className="group block shrink-0 snap-start overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      <NftArt item={item} className="block aspect-square w-full" />
      <div className="relative">
        <div className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[12.5px] font-bold text-white">{item.name}</span>
            <span
              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold tabular-nums"
              style={{ color: rarityTone(item.rank) }}
            >
              <svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor" aria-hidden>
                <path d="M12 2 22 12 12 22 2 12z" />
              </svg>
              {item.rank == null ? WITHHELD : `#${item.rank.toLocaleString()}`}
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
        {!sale && item.listed && (
          <span className="absolute inset-x-0 bottom-0 flex h-[38px] translate-y-1 items-center justify-between gap-2 bg-green-400 px-3 opacity-0 transition duration-150 group-hover:translate-y-0 group-hover:opacity-100">
            <span className="text-[12.5px] font-extrabold text-ink-950">Buy now</span>
            <span className="text-[12.5px] font-extrabold tabular-nums text-ink-950">
              {money(item.priceUsd, currency)}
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
/** The rail header's design width: the 768 tablet's rail box. */
const RAIL_HEAD_DESIGN_W = 728;

function ExploreRail({
  rail,
  currency,
  onOpen,
}: {
  rail: MarketExploreRail;
  currency: Currency;
  onOpen: (item: MarketItem) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [perView, setPerView] = useState(6);
  const Icon = RAIL_ICON[rail.key] ?? Tag;
  const sale = isSaleRail(rail.key);
  // The rail's header row is one block on one k (smallest type: the 10px
  // sample chip); the card track already sizes itself off its own box.
  const headFit = useDesignFit(RAIL_HEAD_DESIGN_W, typeFloorK(10));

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
    <section className="pb-7" data-testid={`explore-rail-${rail.key}`}>
      <div ref={headFit.ref} className="mb-3">
      <div className="flex items-center gap-3" style={headFit.style}>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-green-400">
          <Icon size={16} />
        </span>
        <div className="min-w-0">
          {/* The ellipsis lives on an inner span: `truncate` on a flex
              container clips without one. */}
          <h2
            className="m-0 flex min-w-0 items-center gap-2 text-[22px] font-extrabold tracking-[-0.02em] text-white"
            title={rail.title}
          >
            <span className="min-w-0 truncate">{rail.title}</span>
            <SampleChip source={rail.source} gaps={rail.gaps} note={rail.subtitle} />
          </h2>
          {/* THE RAIL'S OWN SENTENCE. Two of these say "ranked on real rarity
              ranks" and two say "ranked on synthesized prices", and the user
              has to be able to tell which rail they are looking at. */}
          <p className="m-0 mt-0.5 truncate text-[11.5px] text-ink-400" title={rail.subtitle}>
            {rail.subtitle}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label={`Scroll ${rail.title} left`}
            onClick={() => page(-1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={16} />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${rail.title} right`}
            onClick={() => page(1)}
            className="grid h-9 w-9 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={16} className="rotate-180" />
          </button>
        </div>
      </div>
      </div>
      {rail.items.length === 0 ? (
        // Viewer copy only (founder 2026-11-12). The rail's gap reason is a
        // note about the server's data model ("There is no Listing model…")
        // and stays in the payload for the sample chip's tooltip, never here.
        <EmptyState
          title={
            rail.key === "best-deals" || rail.key === "rarest" ? "Nothing listed yet" : "No sales yet"
          }
        />
      ) : (
        <div
          ref={trackRef}
          className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain"
          style={{ scrollbarWidth: "none" }}
        >
          {rail.items.map((n) => (
            <ExploreCard
              key={n.id}
              item={n}
              sale={sale}
              currency={currency}
              width={cardWidth}
              onOpen={() => onOpen(n)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ExploreTab({
  collectionKey,
  currency,
  onOpen,
}: {
  collectionKey: string | null;
  currency: Currency;
  onOpen: (item: MarketItem) => void;
}) {
  const res = useExplore(collectionKey, 12);
  const demo = useCollectionDemo();
  // With no collection resolved there is nothing to ask for, so the fixture
  // stands in (demo switch on only) and every rail below is marked by its own
  // source stamp.
  const payload: MarketExplore | null =
    collectionKey == null ? (demo ? FIXTURE_EXPLORE : null) : (res.data?.explore ?? null);

  // A read that FAILED, or a 200 whose body says the read failed, is an error
  // — never a fixture. Prices on these cards would read as a live market.
  if (!payload && (res.failed || res.loaded)) {
    return (
      <div className="min-w-0 flex-1 pt-5">
        <BlockError label="Explore" error={res.error} onRetry={res.reload} />
      </div>
    );
  }
  if (!payload) {
    return (
      <div className="min-w-0 flex-1 pt-5">
        {[0, 1].map((i) => (
          <div key={i} className="pb-7">
            <div className="mb-3 flex items-center gap-3">
              <SkeletonBar h={36} w="36px" />
              <SkeletonBar h={22} w="220px" />
            </div>
            <SkeletonCards count={6} cols={6} />
          </div>
        ))}
      </div>
    );
  }

  // A REAL collection's rails render as they came, an empty rail with its
  // own empty state, whatever the demo switch says. They used to fall back,
  // per rail, to the fixture collection's twin: sample cards of ANOTHER
  // collection under this collection's header, opening (by index, under this
  // collection's key) either nothing or one of this collection's real pieces
  // (founder 2026-11-12, "Sigma Mint Path Test" — SAMPLE PIECES RENDER ONLY
  // UNDER THE FIXTURE COLLECTION, see CollectionBody's itemsFixtureMode).
  const rails = payload.rails;

  return (
    <div className="min-w-0 flex-1 pt-5">
      {rails.map((rail) => (
        <ExploreRail key={rail.key} rail={rail} currency={currency} onOpen={onOpen} />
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

   ⚠️ THE PEG DOES NOT EXIST IN THE DATA MODEL. Nothing links a TokenLaunch to
   a Collection — no column, no join table, no convention — and there are zero
   TokenLaunch rows in the live database. So `how` is rendered beside the
   token: a peg DECLARED by a column and a peg INFERRED from a matching ticker
   are different claims, and the user has to be able to tell them apart.

   The ticket below is USD-first (no settlement asset is named anywhere) and
   routes through useTokenTrade when a mint resolves. When one does not, the
   button says which capability is missing instead of sitting there green. */

const TF = ["15m", "1h", "1d", "7d", "30d", "1y", "All"] as const;

/** The window the peg payload's series actually covers: peg.ts buckets BOTH
 *  real trade tapes over SEVEN DAYS into 48 normalised closes. Every other
 *  pill would be a relabelled copy of this one, which is the mislabelled-
 *  window fabrication the loader refuses elsewhere. */
const TF_SERVED: (typeof TF)[number] = "7d";
/* Dev: the peg payload carries ONE series — 48 normalised closes bucketed over
   a 7-day tape. Another window needs a per-range chart endpoint keyed on a
   resolved mint; showing this series under a different label would be a
   mislabelled window, which is a fabricated figure. */
const TF_REFUSAL = "Only the 7-day chart is available for now.";

function TokenAreaChart({
  series,
  label,
  fill,
}: {
  series: number[];
  label: string;
  fill: boolean;
}) {
  const W = 1000;
  const H = 340;
  if (series.length < 2) {
    return (
      <div className="grid h-full w-full place-items-center rounded-xl border border-ink-700 bg-ink-800/40">
        <span className="px-6 text-center text-[12px] text-ink-400">
          No price series: the token has no trades in the 7-day window.
        </span>
      </div>
    );
  }
  const pts = series.map((v, i) => `${(i / (series.length - 1)) * W},${H - v * (H - 24) - 12}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-full w-full" role="img" aria-label={`${label} price`}>
      <defs>
        <linearGradient id="tok404-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4ADE80" stopOpacity="0.30" />
          <stop offset="100%" stopColor="#4ADE80" stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill="url(#tok404-fill)" />}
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

function TokenMetric({
  label,
  children,
  title,
}: {
  label: string;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <div className="min-w-0" title={title}>
      <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">{label}</div>
      <div className="mt-1.5 truncate text-[15px] font-extrabold tabular-nums text-white">{children}</div>
    </div>
  );
}

const SLIPPAGES = [0.5, 1, 2, 5] as const;

/** The swap ticket.
 *
 *  ⚠️ THE SETTLEMENT-ASSET PICKER IS GONE, DELIBERATELY. This form used to
 *  carry a "SOL" dropdown beside the amount. An earlier pass put wSOL / WETH
 *  on these surfaces reasoning from OpenSea and Magic Eden, and it was
 *  reverted for leaking the settlement leg into the one product whose job is
 *  to hide it: Sigma's front end is denominated in USD, the real asset is
 *  USDC, and whatever the user holds is swapped and bridged in the background
 *  before the instruction fires. The user never holds the intermediate asset
 *  and never sees it named. So the pay field is USD, full stop — and the
 *  on-chain leg is sized from the live oracle rate at submit time.
 *
 *  THE BUTTON IS WIRED to useTokenTrade (curve or AMM, routed by the launch's
 *  phase) and refuses out loud when any link in that chain is missing. */
function TokenSwapPanel({
  token,
  currency,
  nativeRate,
  nativeSymbol,
}: {
  token: MarketPeggedToken;
  currency: Currency;
  /** Live native/USD from useMarketMoney. Null = the oracle has not answered,
   *  and then the USD→chain leg cannot be sized and is REFUSED, not guessed. */
  nativeRate: number | null;
  nativeSymbol: string;
}) {
  const [side, setSide] = useState<"Buy" | "Sell" | "Perpetuals">("Buy");
  const [pay, setPay] = useState("");
  const [slippage, setSlippage] = useState<number>(1);
  const [slipOpen, setSlipOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  /** The launch behind the mint, for its PHASE — useTokenTrade routes to the
   *  bonding curve or the AMM on it, and MarketPeggedToken carries only the
   *  mint. One bare fetch with a closure flag, the house idiom. */
  const [phase, setPhase] = useState<string | null>(null);
  const [phaseError, setPhaseError] = useState<string | null>(null);
  const mint = token.mint;
  useEffect(() => {
    setPhase(null);
    setPhaseError(null);
    if (!mint) return;
    let alive = true;
    void fetch(`/api/launchpad/${encodeURIComponent(mint)}`, {
      headers: { accept: "application/json" },
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | { launch?: { phase?: string }; error?: string }
          | null;
        if (!alive) return;
        if (!res.ok || !body?.launch?.phase) {
          // Dev: the peg resolved a mint but no launch row answered (NOT_FOUND /
          // QUERY_FAILED / HTTP_<status>), so the trade cannot be routed between
          // the curve and the AMM. The code is logged, never rendered.
          console.warn(
            "[collection trade] launch lookup refused:",
            body?.error ?? `HTTP_${res.status}`
          );
          setPhaseError("Trading this token isn't available right now.");
          return;
        }
        setPhase(body.launch.phase);
      })
      .catch((err) => {
        // Dev: the /api/launchpad/[mint] fetch itself failed, so the trade
        // cannot be routed between the curve and the AMM.
        console.warn("[collection trade] launch lookup failed:", err);
        if (alive) setPhaseError("Trading this token isn't available right now.");
      });
    return () => {
      alive = false;
    };
  }, [mint]);

  // Hooks are unconditional: the empty mint is blocked by the chain guard
  // inside useTokenTrade, and nothing below calls buy/sell until `phase` and
  // `mint` are both real.
  const trade = useTokenTrade({
    mint: mint ?? "",
    phase: phase ?? "live",
    ticker: token.ticker,
  });

  const payUsd = Number(pay) || 0;
  const receive = token.priceUsd && token.priceUsd > 0 ? payUsd / token.priceUsd : null;
  const pegGap = gapReason(token.gaps, "peggedToken");

  /** WHY THIS CANNOT FILL, in priority order. Null = it can. */
  const refusal: string | null = (() => {
    if (side === "Perpetuals") {
      return "Perpetuals have no backend of any kind on Sigma — no perp program, no funding, no margin engine. There is nothing to submit.";
    }
    if (!mint) {
      return (
        pegGap ??
        // Dev: the peg link does not exist in the data model.
        "This collection isn't paired with a 404 token yet, so there is nothing to trade."
      );
    }
    if (phaseError) return phaseError;
    if (!phase) return null; // still resolving — the button says "Loading…"
    if (!trade.configured) {
      // Dev: the launchpad program is not configured in this environment —
      // trade.missingEnvKeys names the missing keys. Those are env var names, so
      // they go to the console, never into the viewer's copy.
      if (trade.missingEnvKeys.length > 0) {
        console.warn("[collection trade] launchpad not configured, missing:", trade.missingEnvKeys);
      }
      return "Trading this token isn't available right now.";
    }
    if (nativeRate == null) {
      return `The ${nativeSymbol}/USD oracle has not answered, so a USD amount cannot be sized into an on-chain leg. The figure is withheld rather than guessed.`;
    }
    return null;
  })();

  const submit = useCallback(async () => {
    if (busy) return;
    setNote(null);
    if (refusal) {
      setNote(refusal);
      return;
    }
    if (!phase || !mint || nativeRate == null) {
      setNote("Still resolving the token — try again in a moment.");
      return;
    }
    if (payUsd <= 0) {
      setNote("Enter an amount first.");
      return;
    }
    if (!trade.walletAddress) {
      try {
        await trade.connect();
      } catch (e) {
        setNote(e instanceof Error ? e.message : "Wallet connection refused.");
      }
      return;
    }
    setBusy(true);
    try {
      // USD is the unit the user typed; the chain leg is sized here, once,
      // from the live rate. This is the only place a native amount exists.
      const amountNative = payUsd / nativeRate;
      if (side === "Buy") {
        const res = await trade.buy(amountNative, slippage);
        setNote(`Submitted · ${res.signature.slice(0, 10)}…`);
      } else {
        const raw = await trade.tokensForSol(amountNative);
        const res = await trade.sell(raw, slippage);
        setNote(`Submitted · ${res.signature.slice(0, 10)}…`);
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : "The trade was refused.");
    } finally {
      setBusy(false);
    }
  }, [busy, mint, nativeRate, payUsd, phase, refusal, side, slippage, trade]);

  const cta = busy
    ? "Submitting…"
    : refusal
      ? side === "Perpetuals"
        ? "Perpetuals unavailable"
        : "Unavailable — see below"
      : !phase && mint
        ? "Resolving token…"
        : !trade.walletAddress
          ? "Connect Wallet"
          : side === "Buy"
            ? `Buy ${token.ticker}`
            : `Sell ${token.ticker}`;

  return (
    <aside className="flex w-[400px] shrink-0 flex-col gap-3 self-start">
      <div className="flex items-center gap-2">
        <div className="inline-flex items-center gap-1 rounded-xl border border-ink-700 p-1">
          {(["Buy", "Sell", "Perpetuals"] as const).map((s2) => {
            const dead = s2 === "Perpetuals";
            return (
              <button
                key={s2}
                type="button"
                onClick={() => setSide(s2)}
                aria-pressed={side === s2}
                title={
                  dead
                    ? "Perpetuals have no backend on Sigma: no perp program, no funding, no margin engine."
                    : undefined
                }
                className={cn(
                  "inline-flex h-8 items-center rounded-lg px-3.5 text-[12.5px] font-bold transition-all duration-150 ease-out",
                  dead
                    ? "cursor-not-allowed text-ink-600"
                    : "hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                  side === s2 && !dead
                    ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                    : !dead
                      ? "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                      : side === s2
                        ? "bg-ink-800 text-ink-500"
                        : ""
                )}
              >
                {s2}
              </button>
            );
          })}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-[11.5px] font-bold text-ink-400">
          SLIPPAGE <span className="text-white">{slippage}%</span>
          <span className="relative">
            <button
              type="button"
              aria-label="Swap settings"
              aria-expanded={slipOpen}
              onClick={() => setSlipOpen((o) => !o)}
              className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
            >
              <Settings size={14} />
            </button>
            {slipOpen && (
              <span
                role="menu"
                className="absolute right-0 top-[calc(100%+6px)] z-50 block w-[180px] rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
              >
                <span className="block px-1.5 pb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                  Max slippage
                </span>
                {SLIPPAGES.map((s2) => (
                  <button
                    key={s2}
                    type="button"
                    role="menuitemradio"
                    aria-checked={slippage === s2}
                    onClick={() => {
                      setSlippage(s2);
                      setSlipOpen(false);
                    }}
                    className={cn(
                      "flex w-full rounded-md px-2 py-1.5 text-left text-[12px] font-semibold transition-colors",
                      slippage === s2 ? "bg-white/[0.08] text-white" : "text-ink-300 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {s2}%
                  </button>
                ))}
                <span className="mt-1 block border-t border-ink-700 px-1.5 pt-1.5 text-[10.5px] leading-relaxed text-ink-500">
                  Reaches the chain as the swap&apos;s min-out guard.
                </span>
              </span>
            )}
          </span>
        </span>
      </div>

      <div className="relative flex flex-col gap-1.5">
        {/* PAY WITH — USD. No asset picker: see this component's header. */}
        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="text-[12px] font-bold text-ink-400">
            {side === "Sell" ? "Sell (USD worth)" : "Pay with"}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <span className="shrink-0 text-[30px] font-extrabold leading-none text-ink-500">$</span>
            <input
              inputMode="decimal"
              value={pay}
              onChange={(e) => setPay(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="0"
              aria-label="Amount in USD"
              className="min-w-0 flex-1 bg-transparent text-[30px] font-extrabold tabular-nums text-white placeholder:text-ink-500 focus:outline-none"
            />
            <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[13px] font-bold text-white">
              USD
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums text-ink-400">
            <span className="flex items-center gap-1">
              {money(payUsd, currency)}
              <ArrowUpDown size={11} />
            </span>
            {/* The quick-size row: percentages of nothing would be a lie, so
                these are absolute USD steps. */}
            <span className="flex items-center gap-1.5">
              {[10, 50, 100].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setPay(String(v))}
                  className="rounded-md border border-ink-700 px-1.5 py-0.5 text-[10.5px] font-bold text-ink-300 transition hover:border-white/20 hover:text-white"
                >
                  ${v}
                </button>
              ))}
            </span>
          </div>
        </div>

        {/* The flip control straddling the two cards — a real direction flip. */}
        <button
          type="button"
          aria-label="Flip direction"
          title={side === "Buy" ? "Switch to sell" : "Switch to buy"}
          onClick={() => setSide((s2) => (s2 === "Buy" ? "Sell" : "Buy"))}
          className="absolute left-1/2 top-1/2 z-10 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg border border-ink-700 bg-ink-900 text-ink-300 transition hover:border-white/20 hover:text-white"
        >
          <ArrowDown size={14} />
        </button>

        {/* RECEIVE */}
        <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
          <div className="text-[12px] font-bold text-ink-400">Receive</div>
          <div className="mt-2 flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-[30px] font-extrabold tabular-nums text-ink-500">
              {receive == null
                ? WITHHELD
                : receive.toLocaleString("en-US", { maximumFractionDigits: 0 })}
            </span>
            {/* The TOKEN, which is what you receive — not a settlement asset
                to choose. One token is pegged to a collection, so there is
                nothing to pick between. */}
            <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[13px] font-bold text-white">
              {token.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={token.imageUrl} alt="" aria-hidden className="h-5 w-5 rounded-md object-cover" />
              ) : (
                <span className="grid h-5 w-5 place-items-center rounded-md bg-green-400/20 text-[9px] font-black text-green-300">
                  {token.ticker.slice(0, 1)}
                </span>
              )}
              {token.ticker}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums text-ink-400">
            <span>{money(payUsd, currency)}</span>
            <span>
              {token.priceUsd == null
                ? "No price — the token has no indexed price"
                : `1 ${token.ticker} = ${usd(token.priceUsd)}`}
            </span>
          </div>
        </div>
      </div>

      {/* GREEN, not the reference's blue (founder 2026-10-08). */}
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy || side === "Perpetuals"}
        className={cn(
          "h-12 rounded-xl text-[14px] font-extrabold transition active:scale-[0.99]",
          refusal
            ? "cursor-not-allowed border border-ink-700 bg-ink-800 text-ink-400"
            : "bg-green-400 text-ink-950 hover:bg-green-300"
        )}
      >
        {cta}
      </button>

      {/* THE REASON, not a dead button. */}
      {refusal && (
        <p className="m-0 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3 text-[11.5px] leading-relaxed text-amber-200">
          {refusal}
        </p>
      )}
      {note && (
        <p role="status" className="m-0 rounded-lg border border-ink-700 bg-ink-800/60 p-3 text-[11.5px] leading-relaxed text-ink-200">
          {note}
        </p>
      )}
    </aside>
  );
}

/** How the peg was arrived at, in words. The user must be able to tell a peg
 *  DECLARED by a column from one INFERRED off a matching ticker — they are
 *  different claims and only one of them is evidence. */
function pegHowLabel(
  how: "column" | "symbol-heuristic" | "none" | undefined,
  demo: boolean
): {
  label: string;
  tone: string;
  detail: string;
} {
  if (how === "column") {
    return {
      label: "Declared peg",
      tone: "border-green-400/40 bg-green-400/10 text-green-300",
      // Dev: a column on the collection names this launch as its 404 pair.
      detail: "The creator paired this token with the collection.",
    };
  }
  if (how === "symbol-heuristic") {
    return {
      label: "Inferred from ticker",
      tone: "border-amber-400/40 bg-amber-400/10 text-amber-300",
      // Dev: no peg column exists, so this launch was matched by its TICKER
      // against the collection's symbol.
      detail:
        "Matched by ticker only. Two unrelated creators can pick the same ticker — this is a guess, not a confirmed pairing.",
    };
  }
  return {
    label: "No peg resolved",
    tone: "border-ink-700 bg-ink-800 text-ink-400",
    // Dev: nothing links a TokenLaunch to a Collection, and no launch matched
    // this collection's symbol. With Demo on, the token is the design fixture.
    detail:
      "This collection isn't paired with a 404 token yet." +
      (demo ? " The token below is a sample." : ""),
  };
}

function TokensTab({
  collectionKey,
  currency,
  nativeRate,
  nativeSymbol,
}: {
  collectionKey: string | null;
  currency: Currency;
  nativeRate: number | null;
  nativeSymbol: string;
}) {
  const res = usePeggedToken(collectionKey);
  const demo = useCollectionDemo();
  const [tf, setTf] = useState<(typeof TF)[number]>(TF_SERVED);
  const [areaFill, setAreaFill] = useState(true);
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const served: MarketPeggedToken | null =
    collectionKey == null ? (demo ? FIXTURE_TOKEN : null) : (res.data?.token ?? null);
  const how = collectionKey == null ? "none" : res.data?.how;
  // A failed read is an error. A 200 with no token is also a failed read —
  // the route sets `token: null` ONLY on a degraded read (a collection with
  // no peg still gets a full payload stamped source:"mock").
  if (!served && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-5" data-testid="tokens-404-tab">
        <BlockError label="The pegged token" error={res.error} onRetry={res.reload} />
      </div>
    );
  }
  if (!served) {
    return (
      <div className="flex gap-6 px-5 pb-8 pt-5" data-testid="tokens-404-tab">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <SkeletonBar h={24} w="280px" />
          <SkeletonBar h={40} w="220px" />
          <SkeletonBar h={340} />
        </div>
        <div className="w-[400px] shrink-0">
          <SkeletonBar h={320} />
        </div>
      </div>
    );
  }

  const t = served;
  const hasSeries = t.series.length >= 2;
  const buys = t.buys7d;
  const sells = t.sells7d;
  const buyShare =
    buys != null && sells != null && buys + sells > 0 ? (buys / (buys + sells)) * 100 : null;
  const peg = pegHowLabel(how, demo);
  const escrowGap = gapReason(t.gaps, "escrow404");
  const change7Gap = gapReason(t.gaps, "change7dPct");

  return (
    <div className="flex gap-6 px-5 pb-8 pt-5" data-testid="tokens-404-tab">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Token header. */}
        <div className="flex items-center gap-2.5">
          {t.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={t.imageUrl} alt="" aria-hidden className="h-7 w-7 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-green-400/15 text-[11px] font-black text-green-300">
              {t.ticker.slice(0, 2)}
            </span>
          )}
          <span className="truncate text-[17px] font-extrabold text-white">{t.name}</span>
          <span className="shrink-0 text-[17px] font-extrabold text-ink-400">{t.ticker}</span>
          {t.verified && <Seal size={15} />}
          {/* THE PEG'S PROVENANCE, rendered. */}
          <span
            title={peg.detail}
            className={cn(
              "inline-flex h-5 shrink-0 cursor-help items-center rounded-md border px-1.5 text-[10px] font-bold uppercase tracking-[0.1em]",
              peg.tone
            )}
          >
            {peg.label}
          </span>
          <SampleChip source={t.source} gaps={t.gaps} note={peg.detail} />

          <button
            type="button"
            aria-label={t.mint ? (copied ? "Mint copied" : "Copy token address") : "No token address"}
            title={
              t.mint
                ? copied
                  ? "Copied"
                  : t.mint
                : "No mint resolved, so there is no address to copy."
            }
            disabled={!t.mint}
            onClick={() => {
              if (!t.mint) return;
              void navigator.clipboard?.writeText(t.mint);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
            className={cn(
              "grid h-7 w-7 shrink-0 place-items-center rounded-lg transition",
              t.mint ? "text-ink-400 hover:text-white" : "cursor-not-allowed text-ink-700"
            )}
          >
            <Copy size={14} />
          </button>
          {/* CHART SETTINGS — a real display toggle on the chart beside it. */}
          <button
            type="button"
            aria-label={areaFill ? "Hide area fill" : "Show area fill"}
            aria-pressed={areaFill}
            title={areaFill ? "Chart: hide the area fill" : "Chart: show the area fill"}
            onClick={() => setAreaFill((v) => !v)}
            className={cn(
              "grid h-7 w-7 shrink-0 place-items-center rounded-lg transition",
              areaFill ? "text-green-300" : "text-ink-400 hover:text-white"
            )}
          >
            <AlignJustify size={14} />
          </button>
          <button
            type="button"
            aria-label="Telegram — unavailable"
            disabled
            // Dev: a launch has no telegram / socials columns this payload can
            // read, and MarketPeggedToken carries no links.
            title="This token has no Telegram link yet."
            className="grid h-7 w-7 shrink-0 cursor-not-allowed place-items-center rounded-lg text-ink-700"
          >
            <Send size={14} />
          </button>
          <span className="relative shrink-0">
            <button
              type="button"
              aria-label="More"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((o) => !o)}
              className="grid h-7 w-7 place-items-center rounded-lg text-ink-400 transition hover:text-white"
            >
              <MoreHorizontal size={15} />
            </button>
            {moreOpen && (
              <span
                role="menu"
                className="absolute right-0 top-[calc(100%+6px)] z-50 block w-[240px] rounded-xl border border-ink-700 bg-ink-900 p-1 text-left shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
              >
                {t.mint ? (
                  <>
                    <a
                      role="menuitem"
                      href={`https://solscan.io/token/${t.mint}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      View mint on Solscan
                      <ExternalLink size={11} />
                    </a>
                    <a
                      role="menuitem"
                      href={`/dex?token=${encodeURIComponent(t.mint)}`}
                      className="flex rounded-md px-2.5 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      Open on the DEX
                    </a>
                  </>
                ) : (
                  <span className="block px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink-500">
                    No mint resolved, so there is no explorer page and no DEX ticket to open.
                  </span>
                )}
              </span>
            )}
          </span>
        </div>

        {/* Price + the timeframe strip on its eyeline. */}
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[36px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
              {t.priceUsd == null ? WITHHELD : `$${t.priceUsd.toFixed(6)}`}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-400">
              <span>
                Market cap: <b className="font-bold text-white">{compactMoney(t.marketCapUsd, currency)}</b>
              </span>
              <span title={t.change7dPct == null ? change7Gap ?? undefined : undefined}>
                7d Change:{" "}
                <b
                  className={cn(
                    "font-bold",
                    t.change7dPct == null
                      ? "text-ink-400"
                      : t.change7dPct >= 0
                        ? "text-green-400"
                        : "text-rose-400"
                  )}
                >
                  {fmtPct(t.change7dPct)}
                </b>
              </span>
              <span className="tabular-nums">7-day window · 48 buckets</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-950/60 p-0.5">
              {TF.map((f) => {
                const dead = f !== TF_SERVED;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => !dead && setTf(f)}
                    aria-pressed={tf === f}
                    disabled={dead}
                    title={dead ? TF_REFUSAL : "The window this series covers."}
                    className={cn(
                      "h-7 rounded-md px-2 text-[11px] font-extrabold tabular-nums transition",
                      dead
                        ? "cursor-not-allowed text-ink-700"
                        : tf === f
                          ? "bg-[#242824] text-white"
                          : "text-ink-500 hover:text-white"
                    )}
                  >
                    {f}
                  </button>
                );
              })}
            </div>
            {/* The candle-interval chip. There are no candles.
                Dev: no OHLC series exists — the payload carries normalised
                CLOSES only, so there is no interval to choose. */}
            <button
              type="button"
              disabled
              title="Only a price line is available for now."
              className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-ink-800 bg-ink-900 px-2 text-[11.5px] font-bold text-ink-700"
            >
              1h <ChevronDown size={12} />
            </button>
            {[
              {
                Icon: TrendingUp,
                label: "Line",
                dead: false as boolean,
                why: "The series is a line of normalised closes.",
              },
              {
                Icon: BarChart3,
                label: "Candles",
                dead: true,
                // Dev: no OHLC series exists — the payload carries normalised
                // closes only, so candles cannot be drawn without inventing
                // opens, highs and lows.
                why: "Only a price line is available for now.",
              },
              {
                Icon: Users,
                label: "Holders",
                dead: true,
                // Dev: only a holder COUNT exists for a launch; nothing indexes the
                // holder distribution over time, so there is no chart to draw.
                why: "Holder history isn't available yet.",
              },
            ].map(({ Icon, label, dead, why }) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                title={why}
                disabled={dead}
                className={cn(
                  "grid h-8 w-8 place-items-center rounded-lg border transition",
                  dead
                    ? "cursor-not-allowed border-ink-800 bg-ink-900 text-ink-700"
                    : "border-green-400/50 bg-green-400/10 text-green-300"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-[340px] min-h-0">
          <TokenAreaChart series={t.series} label={t.ticker} fill={areaFill} />
        </div>

        {/* Metrics row. */}
        <div className="mt-5 grid grid-cols-4 gap-x-6 gap-y-5 border-t border-ink-700 pt-4 xl:grid-cols-8">
          <TokenMetric label="Market cap">{compactMoney(t.marketCapUsd, currency)}</TokenMetric>
          <TokenMetric label="FDV" title={gapReason(t.gaps, "fdvUsd") ?? undefined}>
            {compactMoney(t.fdvUsd, currency)}
          </TokenMetric>
          <TokenMetric label="Holders">{fmtCount(t.holders)}</TokenMetric>
          <TokenMetric label="1D volume">{compactMoney(t.vol1dUsd, currency)}</TokenMetric>
          <TokenMetric label="7D volume">{compactMoney(t.vol7dUsd, currency)}</TokenMetric>
          <TokenMetric label="1D / 7D price" title={change7Gap ?? undefined}>
            <span
              className={
                t.change1dPct == null
                  ? "text-ink-400"
                  : t.change1dPct >= 0
                    ? "text-green-400"
                    : "text-rose-400"
              }
            >
              {fmtPct(t.change1dPct)}
            </span>
            <span className="text-ink-600"> / </span>
            <span
              className={
                t.change7dPct == null
                  ? "text-ink-400"
                  : t.change7dPct >= 0
                    ? "text-green-400"
                    : "text-rose-400"
              }
            >
              {fmtPct(t.change7dPct)}
            </span>
          </TokenMetric>
          {/* THE 404 LEG ITSELF — escrow-based, not burn-based.
              Dev: the 404 swap leg is escrow-based — the NFT is escrowed when
              swapped for tokens and released when the tokens come back. No
              escrow program or vault account exists yet. The fallback below is
              GAP_404_ESCROW's viewer copy (FIXTURE_TOKEN carries no escrow404
              gap, so Demo-on with no collection key lands here). */}
          <TokenMetric
            label="NFTs escrowed"
            title={escrowGap ?? "Swapping between this NFT and its token isn't live yet."}
          >
            {fmtCount(t.escrowedCount)}
          </TokenMetric>
          <div className="min-w-0">
            <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
              Buys / sells · 7D
            </div>
            <div className="mt-1.5 truncate text-[15px] font-extrabold tabular-nums">
              <span className="text-green-400">{fmtCount(buys)}</span>
              <span className="text-ink-600"> / </span>
              <span className="text-rose-400">{fmtCount(sells)}</span>
            </div>
            {/* The split bar under the pair — the reference's own device. It
                only draws when both legs are known. */}
            {buyShare != null && (
              <div className="mt-1.5 flex h-[3px] w-full overflow-hidden rounded-full">
                <span className="bg-green-400" style={{ width: `${buyShare}%` }} aria-hidden />
                <span className="flex-1 bg-rose-400" aria-hidden />
              </div>
            )}
          </div>
        </div>

        {!hasSeries && (
          <p className="m-0 pt-4 text-[11.5px] leading-relaxed text-ink-400">
            No price series: nothing traded this mint inside the 7-day window the loader
            scans.
          </p>
        )}
      </div>

      <TokenSwapPanel
        token={t}
        currency={currency}
        nativeRate={nativeRate}
        nativeSymbol={nativeSymbol}
      />
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE OFFERS TAB
   ════════════════════════════════════════════════════════════════════

   The collection's bid side: trait-level bids on the left, the price-level
   book on the right. Every figure renders through money(), so the footer's
   toggle is the only thing that ever names the underlying asset, and the
   swap behind a fill stays silent.

   ⚠️ THERE IS NO OFFER MODEL. The book is synthesized and a placed offer
   lives in the route's PROCESS MEMORY — it is gone on the next restart and it
   escrows nothing. The tab is stamped accordingly, the write path is real
   (POST / DELETE the offers route), and a refusal is rendered rather than
   swallowed. */

function OffersTab({
  collectionKey,
  currency,
  onCollectionOffer,
}: {
  collectionKey: string | null;
  currency: Currency;
  /** Opens the sheet, optionally narrowed to one trait. */
  onCollectionOffer: (traitKey?: string | null) => void;
}) {
  const res = useOffers(collectionKey);
  const demo = useCollectionDemo();
  const [q, setQ] = useState("");
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const served = res.data?.offers ?? null;
  const payload: MarketOffers | null =
    // Samples belong on the demo collection only (founder 2026-11-12): a real
    // collection's empty book is its real empty state, Demo on or off.
    demo && collectionKey == null ? FIXTURE_OFFERS : served;

  const traits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (payload?.traitOffers ?? []).filter(
      (t) =>
        !needle ||
        t.value.toLowerCase().includes(needle) ||
        t.category.toLowerCase().includes(needle)
    );
  }, [payload, q]);

  const cancel = useCallback(
    async (offerId: string) => {
      if (!collectionKey || cancelling) return;
      setCancelling(offerId);
      setNote(null);
      // Optimistic: drop it from the list, then roll back on an explicit
      // refusal. A network throw keeps the optimistic state — the next load
      // is the truth.
      setCancelled((c2) => [...c2, offerId]);
      const out = await cancelOffer(collectionKey, offerId);
      setCancelling(null);
      if (!out.ok && out.error !== "NETWORK") {
        setCancelled((c2) => c2.filter((id) => id !== offerId));
        setNote(out.message ?? `Could not cancel (${out.error ?? "UNKNOWN"}).`);
        return;
      }
      res.reload();
    },
    [collectionKey, cancelling, res]
  );

  if (!payload && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-4" data-testid="offers-tab">
        <BlockError label="The offer book" error={res.error} onRetry={res.reload} />
      </div>
    );
  }
  if (!payload) {
    return (
      <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="offers-tab">
        <div className="w-[290px] shrink-0 space-y-2">
          <SkeletonBar h={36} />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <SkeletonBar key={i} h={40} />
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <SkeletonRows
            count={8}
            cols="grid grid-cols-[minmax(0,88px)_minmax(0,1fr)_minmax(0,150px)_70px_minmax(0,120px)] items-center gap-x-4"
          />
        </div>
      </div>
    );
  }

  const maxVol = Math.max(1, ...payload.book.map((l) => l.volumeUsd));
  const mine = payload.mine.filter((o) => !cancelled.includes(o.id));
  const COLS =
    "grid grid-cols-[minmax(0,88px)_minmax(0,1fr)_minmax(0,150px)_70px_minmax(0,120px)] items-center gap-x-4";

  return (
    <div className="flex gap-6 px-5 pb-8" data-testid="offers-tab">
      {/* ── TRAITS ─────────────────────────────────────────────────── */}
      <aside className="flex w-[290px] shrink-0 flex-col self-start pt-4">
        <div className="flex items-center gap-1.5 pb-3">
          <span className="text-[14px] font-extrabold text-white">Traits</span>
          {/* The tooltip lives on a wrapper, not the icon: lucide's props are
              SVGAttributes, which carry no `title`. */}
          <span
            className="inline-flex cursor-help items-center text-ink-500"
            title="Trait-level demand: the richest standing bid per trait. Click one to open a collection offer narrowed to it."
          >
            <Info size={13} />
          </span>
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
              key={t.traitKey}
              type="button"
              onClick={() => onCollectionOffer(t.traitKey)}
              title={`Make a collection offer on ${t.value}`}
              className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:bg-white/[0.03]"
            >
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-extrabold uppercase text-white">{t.value}</span>
                  {/* The rarity pill — amber, the reference's own cue that
                      this is a scarcity figure and not a price. */}
                  <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-300">
                    {t.rarityPct.toFixed(2)}%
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
          {traits.length === 0 && (
            <EmptyState
              title="No trait offers."
              reason={gapReason(payload.gaps, "offers") ?? "Nothing is bidding on a trait here."}
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => onCollectionOffer(null)}
          className="mt-4 h-11 shrink-0 rounded-xl bg-green-400 text-[13.5px] font-extrabold text-ink-950 transition hover:bg-green-300 active:scale-[0.98]"
        >
          Make collection offer
        </button>
      </aside>

      {/* ── THE BOOK ───────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3">
          <span className="flex items-center gap-2 text-[14px] font-extrabold tabular-nums text-white">
            {fmtCount(payload.totals.count)} offers
            <SampleChip
              source={payload.source}
              gaps={payload.gaps}
              // Dev: there is no Offer model — this book is synthesized and a
              // placed offer lives in process memory.
              note="Offers are a preview — this book is a sample, and offers you place aren't binding."
            />
          </span>
          <span className="text-[12.5px] text-ink-400">
            Top offer{" "}
            <b className="font-extrabold tabular-nums text-white">
              {money(payload.totals.topOfferUsd, currency)}
            </b>
            <span className="px-2 text-ink-600">·</span>
            Total collection offers{" "}
            <b className="font-extrabold tabular-nums text-white">
              {money(payload.totals.volumeUsd, currency)}
            </b>
          </span>
        </div>

        {note && (
          <p role="status" className="m-0 mb-3 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-2.5 text-[11.5px] text-amber-200">
            {note}
          </p>
        )}

        {/* THE VIEWER'S OWN OFFERS — shown and cancellable. */}
        {mine.length > 0 && (
          <div className="mb-4 rounded-xl border border-ink-700 bg-ink-800/50 p-3">
            <div className="pb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-400">
              Your offers
            </div>
            {mine.map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-center gap-3 border-t border-ink-700/60 py-2 first:border-t-0"
              >
                <span className="text-[13px] font-extrabold tabular-nums text-white">
                  {money(o.priceUsd, currency)}
                </span>
                <span className="text-[11.5px] text-ink-400">
                  {o.scope === "collection"
                    ? "Any item"
                    : o.scope === "trait"
                      ? (o.traitKey ?? "One trait")
                      : `Item #${o.itemIndex ?? "?"}`}
                </span>
                <span className="text-[11.5px] tabular-nums text-ink-400">
                  {o.remaining}/{o.quantity} fills left
                </span>
                <span className="text-[11.5px] tabular-nums text-ink-500">
                  expires {monthYear(o.expiresIso)}
                </span>
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em]",
                    o.status === "ACTIVE" ? "bg-green-400/15 text-green-300" : "bg-ink-700 text-ink-300"
                  )}
                >
                  {o.status}
                </span>
                <button
                  type="button"
                  onClick={() => void cancel(o.id)}
                  disabled={cancelling === o.id || o.status !== "ACTIVE"}
                  className="ml-auto h-8 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[12px] font-extrabold text-white transition hover:border-white/20 disabled:opacity-40"
                >
                  {cancelling === o.id ? "Cancelling…" : "Cancel"}
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={cn(COLS, "border-b border-ink-700 pb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500")}>
          <span>Trait</span>
          <span>Offer price</span>
          <span className="text-right">Volume</span>
          <span className="text-right">Offers</span>
          <span className="text-right">Bidders</span>
        </div>

        <div>
          {payload.book.map((l, i) => (
            <div
              key={`${l.priceUsd}-${l.traitKey ?? "any"}-${i}`}
              className={cn(COLS, "border-b border-ink-700/40 py-1.5 transition-colors hover:bg-white/[0.03]")}
            >
              {/* The trait column: a collection offer can be narrowed to one
                  trait, so a level says which — "Any" when it is not. */}
              <span className="truncate text-[11.5px] font-bold uppercase tracking-wide">
                {l.traitLabel ? (
                  <span className="text-amber-300">{l.traitLabel}</span>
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
              <IdentityStack ids={l.bidders} count={l.offers} />
            </div>
          ))}
          {payload.book.length === 0 && (
            <EmptyState
              title="No offers on this collection."
              reason={gapReason(payload.gaps, "offers") ?? undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE HOLDERS TAB
   ════════════════════════════════════════════════════════════════════

   The collection's cap table — counted over Mint.ownerWallet, which makes it
   REAL CODE. ⚠️ AND THERE ARE ZERO MINT ROWS in the live database, so a real
   collection genuinely has no owners and the block falls back to the fixture
   with the reason said out loud. That is not the same as "we could not read
   it", which is the error state below.

   Sigma identity on every row — @handle, square avatar, badges through
   BadgeRow — and a bare wallet prints its address with no anchor. */

const HOLDER_SORTS = ["Most owned", "Least owned", "Highest value", "Largest portfolio %"] as const;
type HolderSort = (typeof HOLDER_SORTS)[number];

function HoldersTab({
  collectionKey,
  collection,
  currency,
  traits,
}: {
  collectionKey: string | null;
  collection: MarketCollection;
  currency: Currency;
  traits: MarketTraits | null;
}) {
  const res = useHolders(collectionKey, 100);
  const demo = useCollectionDemo();
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [applied, setApplied] = useState<{ min: number; max: number } | null>(null);
  const [profilesOnly, setProfilesOnly] = useState(false);
  const [sort, setSort] = useState<HolderSort>("Most owned");
  const [sortOpen, setSortOpen] = useState(false);
  const [dense, setDense] = useState(false);
  const [filtersHidden, setFiltersHidden] = useState(false);

  const served = res.data?.holders ?? null;
  // Sample holders only under the fixture collection: their rows carry the
  // fixture's pieces, and a real collection's empty board is its own empty
  // state (founder 2026-11-12 — see CollectionBody's itemsFixtureMode).
  const payload: MarketHolders | null = demo && collectionKey == null ? FIXTURE_HOLDERS : served;

  const floorUsd = collection.floorUsd;
  const rows = useMemo(() => {
    let r = payload?.holders ?? [];
    if (profilesOnly) r = r.filter((h) => h.identity.handle != null);
    if (applied) r = r.filter((h) => h.owned >= applied.min && h.owned <= applied.max);
    // Est. value needs a floor. There is no floor, so this is null and
    // money() prints an em dash — never owned × 0.
    const valued = r.map((h) => ({
      ...h,
      valueUsd: floorUsd == null ? null : h.owned * floorUsd,
    }));
    switch (sort) {
      case "Least owned":
        return [...valued].sort((a, b) => a.owned - b.owned);
      case "Highest value":
        // With no floor every value is null, so this falls back to the count
        // it would have ordered by anyway rather than shuffling at random.
        return [...valued].sort((a, b) => (b.valueUsd ?? b.owned) - (a.valueUsd ?? a.owned));
      case "Largest portfolio %":
        return [...valued].sort((a, b) => (b.portfolioPct ?? -1) - (a.portfolioPct ?? -1));
      default:
        return [...valued].sort((a, b) => b.owned - a.owned);
    }
  }, [payload, profilesOnly, applied, sort, floorUsd]);

  const COLS =
    "grid grid-cols-[minmax(0,1fr)_78px_84px_minmax(0,186px)_minmax(0,110px)_84px] items-center gap-x-4";

  if (!payload && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-4" data-testid="holders-tab">
        <BlockError label="The cap table" error={res.error} onRetry={res.reload} />
      </div>
    );
  }

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="holders-tab">
      {/* ── FILTERS ────────────────────────────────────────────────── */}
      {!filtersHidden && (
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
          <p className="m-0 pt-2 text-[10.5px] leading-relaxed text-ink-500">
            Filters the top {fmtCount(payload?.holders.length ?? 0)} holders this route
            returns — the holders route takes a `take`, not a quantity range, so a
            deeper cap table is not re-queried.
          </p>

          <div className="mt-6 border-t border-ink-700 pt-4 text-[13.5px] font-extrabold text-white">
            Traits
          </div>
          {/* READ-ONLY on purpose: the holders route has no trait parameter,
              so a toggle here would be a dead control. The counts are real. */}
          {(traits?.categories ?? collection.traitCategories).map((t) => (
            <Section key={t.name} title={t.name} count={t.count}>
              <div className="flex flex-col gap-1">
                {(traits?.cards ?? [])
                  .filter((card) => card.category === t.name)
                  .slice(0, 12)
                  .map((card) => (
                    <span
                      key={card.key}
                      className="flex items-center justify-between gap-2 px-2 text-[12px] text-ink-300"
                    >
                      <span className="truncate">{card.value}</span>
                      <span className="shrink-0 tabular-nums text-ink-500">
                        {fmtCount(card.count)}
                      </span>
                    </span>
                  ))}
                <p className="m-0 px-2 pt-1 text-[10.5px] leading-relaxed text-ink-500">
                  The holders route takes no trait filter, so these are shown rather than
                  offered as a toggle.
                </p>
              </div>
            </Section>
          ))}
        </aside>
      )}

      {/* ── THE TABLE ──────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label={filtersHidden ? "Show filters" : "Hide filters"}
            title={filtersHidden ? "Show filters" : "Hide filters"}
            onClick={() => setFiltersHidden((h) => !h)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={15} className={cn("transition-transform", filtersHidden && "rotate-180")} />
          </button>
          {/* Profiles ⇄ All. A cap table of bare addresses tells you nothing a
              block explorer doesn't — but most real wallets have no account,
              so All is the default and Profiles is the narrowing. */}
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

          <span className="flex items-center gap-2 pl-1 text-[12px] font-bold text-ink-400">
            {fmtCount(payload?.total ?? null)} owners
            {payload?.top10Pct != null && (
              <span className="text-ink-500">
                · top 10 hold {payload.top10Pct.toFixed(1)}%
              </span>
            )}
            {payload && (
              <SampleChip
                source={payload.source}
                gaps={payload.gaps}
                note="No mints are recorded for this collection, so it has no owners to count."
              />
            )}
          </span>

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
                    title={
                      o === "Highest value" && floorUsd == null
                        ? "No floor price exists, so an estimated value cannot be computed — this orders by count instead."
                        : undefined
                    }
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
          {!payload && res.loading && <SkeletonRows count={10} cols={COLS} />}
          {rows.map((h) => (
            <div
              key={`${h.rank}-${h.identity.wallet ?? h.identity.handle ?? h.rank}`}
              className={cn(
                COLS,
                "w-full border-b border-ink-700/40 text-left transition-colors hover:bg-white/[0.03]",
                dense ? "py-1.5" : "py-2.5"
              )}
            >
              {/* The avatar and the handle are the link — not the row, which
                  carries six other things a click could mean. */}
              <IdentityCell id={h.identity} size={32} mono />

              {/* OWNED — the lit box the reference uses, so the count is
                  the row's anchor rather than one number among six. */}
              <span className="inline-flex h-7 w-fit items-center rounded-md bg-green-500/[0.12] px-2.5 text-[12.5px] font-extrabold tabular-nums text-white">
                {h.owned}
              </span>

              <span className="text-[12.5px] font-bold tabular-nums text-ink-200">
                {h.ownedPct.toFixed(2)}%
              </span>

              {/* Four thumbs then the remainder as a count — the strip is
                  a sample of the holding, not the holding. */}
              <span className="flex items-center gap-1.5">
                {h.items.slice(0, 4).map((item) => (
                  <NftArt key={item.id} item={item} className="h-8 w-8 shrink-0 rounded-md" />
                ))}
                {h.owned > 4 && (
                  <span className="shrink-0 text-[11.5px] font-bold tabular-nums text-ink-400">
                    +{h.owned - 4}
                  </span>
                )}
              </span>

              <span
                className="text-right text-[12.5px] font-extrabold tabular-nums text-white"
                title={
                  h.valueUsd == null
                    ? "No floor price exists for this collection, so a holding cannot be valued."
                    : undefined
                }
              >
                {money(h.valueUsd, currency)}
              </span>
              <span
                className="text-right text-[12.5px] font-bold tabular-nums text-ink-200"
                title={gapReason(payload?.gaps, "portfolioBreadth") ?? undefined}
              >
                {fmtPct(h.portfolioPct)}
              </span>
            </div>
          ))}
          {payload && rows.length === 0 && (
            <EmptyState
              title={
                applied || profilesOnly
                  ? "No holders match that filter."
                  : "No owners recorded for this collection."
              }
              reason={
                applied || profilesOnly
                  ? "Widen the quantity range, or switch Profiles back to All — most real wallets have no Sigma account."
                  : (gapReason(payload.gaps, "holders") ??
                    // Dev: there are no Mint rows for this collection.
                    "Nobody has minted from this collection yet, so there are no holders. This is an answer, not a failure.")
              }
            />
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
   floor and top offer, with the carrying count in the corner.

   ⚠️ THIS IS ONE OF THE TWO GENUINELY REAL TABS. The counts, the percentages
   and the sample art are counted over GeneratedItem.traits — the floor and
   the top offer beside them are not, and they print an em dash rather than a
   plausible number.

   Clicking a card hands its `<category>:<value>` key to the ITEMS QUERY as a
   server-side `traits` parameter, so the grid, the header count and the sweep
   all follow it. It used to stuff the trait's VALUE into the free-text search
   box, which filtered only the page already in memory. */

const TRAIT_SORTS = ["Rarest", "Most common", "Highest floor", "Lowest floor", "Top offer"] as const;
type TraitSort = (typeof TRAIT_SORTS)[number];

function TraitCard({
  card,
  currency,
  width,
  onPick,
}: {
  card: MarketTraitCard;
  currency: Currency;
  width: string;
  onPick: () => void;
}) {
  const pad = [...card.samples];
  while (pad.length > 0 && pad.length < 4) pad.push(pad[pad.length - 1]);
  return (
    <button
      type="button"
      onClick={onPick}
      style={{ width }}
      title={`Filter the Items tab to ${card.category}: ${card.value}`}
      className="group block overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-left transition hover:border-white/20"
    >
      <span className="relative block">
        {/* 2×2 mosaic — four of the items that carry it, which says more
            about a trait than one example does. */}
        <span className="grid grid-cols-2">
          {pad.length === 0 ? (
            <span className="col-span-2 block aspect-[2/1] w-full bg-ink-700/40" aria-hidden />
          ) : (
            pad.map((item, k) => (
              <NftArt key={`${item.id}-${k}`} item={item} className="block aspect-square w-full" />
            ))
          )}
        </span>
        {/* How many items carry it, in the corner the reference uses. */}
        <span className="absolute right-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-white backdrop-blur-sm">
          +{fmtCount(card.count)}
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
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">Carried by</span>
          <span className="text-[12.5px] font-extrabold tabular-nums text-white">
            {card.pct.toFixed(2)}%
          </span>
        </span>
        <span className="mt-1 flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">Floor</span>
          <span className="text-[12.5px] font-bold tabular-nums text-ink-300">
            {money(card.floorUsd, currency)}
          </span>
        </span>
        <span className="mt-1 flex items-baseline justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">Top offer</span>
          <span className="text-[12.5px] font-bold tabular-nums text-ink-300">
            {money(card.topOfferUsd, currency)}
          </span>
        </span>
      </span>
    </button>
  );
}

function TraitsTab({
  traits,
  res,
  currency,
  onPickTrait,
}: {
  traits: MarketTraits | null;
  res: Resource<unknown>;
  currency: Currency;
  onPickTrait: (traitKey: string) => void;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<TraitSort>("Rarest");
  const [sortOpen, setSortOpen] = useState(false);
  const [onlyCategories, setOnlyCategories] = useState<string[]>([]);
  const [density, setDensity] = useState<0 | 1 | 2>(1);
  const gridRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(6);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const compute = () => {
      const w = el.getBoundingClientRect().width;
      setMeasured(w >= 1080 ? 6 : w >= 860 ? 5 : w >= 640 ? 4 : 3);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Density shifts the MEASURED column count rather than replacing it, which
  // is the app's responsive rule: one scale factor per block, same design
  // smaller, never a breakpoint hop.
  const cols = Math.max(2, measured + (density === 0 ? -2 : density === 2 ? 2 : 0));

  const cards = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = (traits?.cards ?? []).filter(
      (t) =>
        (onlyCategories.length === 0 || onlyCategories.includes(t.category)) &&
        (!needle ||
          t.value.toLowerCase().includes(needle) ||
          t.category.toLowerCase().includes(needle))
    );
    const hi = (n: number | null) => (n == null ? -1 : n);
    const lo = (n: number | null) => (n == null ? Infinity : n);
    switch (sort) {
      case "Lowest floor":
        return [...all].sort((a, b) => lo(a.floorUsd) - lo(b.floorUsd));
      case "Highest floor":
        return [...all].sort((a, b) => hi(b.floorUsd) - hi(a.floorUsd));
      case "Most common":
        return [...all].sort((a, b) => b.count - a.count);
      case "Top offer":
        return [...all].sort((a, b) => hi(b.topOfferUsd) - hi(a.topOfferUsd));
      default:
        return [...all].sort((a, b) => a.count - b.count);
    }
  }, [traits, q, sort, onlyCategories]);

  const cardWidth = `calc((100% - ${(cols - 1) * 12}px) / ${cols})`;

  if (!traits && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-4" data-testid="traits-tab">
        <BlockError label="The trait board" error={res.error} onRetry={res.reload} />
      </div>
    );
  }

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="traits-tab">
      {/* The category filter — local, because the whole board is one payload. */}
      <aside className="w-[260px] shrink-0 self-start">
        <div className="flex items-center justify-between pb-1">
          <span className="text-[13.5px] font-extrabold text-white">Categories</span>
          {onlyCategories.length > 0 && (
            <button
              type="button"
              onClick={() => setOnlyCategories([])}
              className="text-[11.5px] font-bold text-ink-400 transition hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
        {(traits?.categories ?? []).map((t) => {
          const on = onlyCategories.includes(t.name);
          return (
            <button
              key={t.name}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setOnlyCategories((c2) =>
                  c2.includes(t.name) ? c2.filter((n) => n !== t.name) : [...c2, t.name]
                )
              }
              className={cn(
                "flex w-full items-center justify-between gap-2 border-b border-ink-700/70 py-3 text-left text-[13px] font-bold transition",
                on ? "text-green-300" : "text-white hover:text-green-300"
              )}
            >
              <span className="truncate">{t.name}</span>
              <span className="shrink-0 text-[12px] font-semibold tabular-nums text-ink-400">
                {t.count}
              </span>
            </button>
          );
        })}
        {(traits?.categories ?? []).length === 0 && (
          <p className="m-0 pt-3 text-[11.5px] leading-relaxed text-ink-400">
            No trait layers on this collection.
          </p>
        )}
      </aside>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <label className="flex h-8 w-[340px] shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by trait"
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
              <div role="menu" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[180px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 p-1 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                {TRAIT_SORTS.map((o) => (
                  <button
                    key={o}
                    type="button"
                    role="menuitemradio"
                    aria-checked={o === sort}
                    title={
                      o.includes("floor") || o === "Top offer"
                        ? "Trait floors and top offers aren't available yet, so this ordering has nothing to separate."
                        : undefined
                    }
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
                title={["Large", "Default", "Compact"][i]}
                aria-pressed={density === i}
                onClick={() => setDensity(i as 0 | 1 | 2)}
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-md transition-colors",
                  density === i ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
                )}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 pb-3">
          <span className="text-[12px] font-bold uppercase tracking-wide text-ink-400">
            {fmtCount(cards.length)} traits
          </span>
          {traits && (
            <SampleChip
              source={traits.source}
              gaps={traits.gaps}
              note="Counts and percentages are real; floors and offers aren't available yet."
            />
          )}
        </div>

        <div ref={gridRef} data-testid="traits-grid" className="flex flex-wrap gap-3">
          {!traits && res.loading && <SkeletonCards count={cols * 2} cols={cols} />}
          {cards.map((card) => (
            <TraitCard
              key={card.key}
              card={card}
              currency={currency}
              width={cardWidth}
              onPick={() => onPickTrait(card.key)}
            />
          ))}
          {traits && cards.length === 0 && (
            <div className="w-full">
              <EmptyState
                title={q ? `No traits match “${q}”.` : "No traits on this collection."}
                reason={
                  q
                    ? undefined
                    : (gapReason(traits.gaps, "traits") ??
                      // Dev: this collection has no TraitLayer rows.
                      "This collection has no traits yet, so there is nothing to count.")
                }
              />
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

   The collection's tape, with Sigma identity on the From / To cells and the
   USD display rule throughout.

   ⚠️ OF TEN EVENT KINDS, EXACTLY ONE HAS A SOURCE. Mint rows are real;
   a secondary sale, a transfer, a listing and the three offer kinds are
   events this schema never records. The payload splits availableEvents from
   unavailableEvents precisely so the filter bar can DISABLE what cannot
   appear instead of offering a filter that always returns nothing.

   IT IS A LIVE FEED, so it PAUSES ON HOVER — a tape that reshuffles under the
   cursor makes the row you were reading unclickable. The pause stops the
   POLL, not an animation. */

const EVENT_ICON: Record<MarketActivityEvent, { icon: typeof Tag; tone: string }> = {
  Sale: { icon: ShoppingCart, tone: "text-green-300" },
  Mint: { icon: Sparkles, tone: "text-sky-300" },
  Transfer: { icon: ArrowUpDown, tone: "text-ink-300" },
  Listing: { icon: Tag, tone: "text-amber-300" },
  "Item Offer": { icon: Gem, tone: "text-violet-300" },
  "Collection Offer": { icon: Gem, tone: "text-violet-300" },
  "Trait Offer": { icon: Gem, tone: "text-fuchsia-300" },
  Airdrop: { icon: Send, tone: "text-ink-300" },
  Bid: { icon: TrendingUp, tone: "text-violet-300" },
  Auction: { icon: Gavel, tone: "text-amber-300" },
};

const ACTIVITY_POLL_MS = 20_000;

function ActivityTab({
  collectionKey,
  currency,
  onOpenItem,
}: {
  collectionKey: string | null;
  currency: Currency;
  onOpenItem: (item: MarketItem) => void;
}) {
  const demo = useCollectionDemo();
  const [events, setEvents] = useState<MarketActivityEvent[]>([]);
  const [paused, setPaused] = useState(false);
  const [filtersHidden, setFiltersHidden] = useState(false);
  const [dense, setDense] = useState(false);
  const tapeRef = useRef<HTMLDivElement>(null);

  const res = useActivity(collectionKey, {
    take: 60,
    events,
    // PAUSE STOPS THE POLL. There is no other animation to stop: rows arrive
    // from the server, so holding the cursor has to hold the refresh.
    refreshMs: paused ? 0 : ACTIVITY_POLL_MS,
  });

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

  const served = res.data?.activity ?? null;
  // Sample rows only under the fixture collection: each row names one of the
  // fixture's pieces, and a real collection's empty feed is its own empty
  // state (founder 2026-11-12 — see CollectionBody's itemsFixtureMode).
  const payload: MarketActivity | null = demo && collectionKey == null ? FIXTURE_ACTIVITY : served;

  const toggle = (e: MarketActivityEvent) =>
    setEvents((s) => (s.includes(e) ? s.filter((x) => x !== e) : [...s, e]));

  const COLS =
    "grid grid-cols-[112px_minmax(0,1fr)_minmax(0,110px)_44px_minmax(0,92px)_minmax(0,150px)_minmax(0,150px)_82px] items-center gap-x-4";

  if (!payload && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-4" data-testid="activity-tab">
        <BlockError label="The activity tape" error={res.error} onRetry={res.reload} />
      </div>
    );
  }

  const available = payload?.availableEvents ?? [];
  const unavailable = payload?.unavailableEvents ?? [];
  const unavailableReason =
    gapReason(payload?.gaps, "secondarySales") ??
    "This event isn't tracked yet, so a filter on it would always return nothing.";

  return (
    <div className="flex gap-6 px-5 pb-8 pt-4" data-testid="activity-tab">
      {/* ── FILTERS ────────────────────────────────────────────────── */}
      {!filtersHidden && (
        <aside className="w-[260px] shrink-0 self-start">
          <div className="flex items-center justify-between pb-3">
            <span className="text-[13.5px] font-extrabold text-white">Event</span>
            <ChevronDown size={14} className="rotate-180 text-ink-400" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setEvents([])}
              aria-pressed={events.length === 0}
              className={cn(
                "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition",
                events.length === 0 ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              All
            </button>
            {available.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => toggle(e)}
                aria-pressed={events.includes(e)}
                className={cn(
                  "inline-flex h-7 items-center rounded-lg px-3 text-[12px] font-bold transition",
                  events.includes(e) ? "bg-ink-700 text-white" : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                )}
              >
                {e}
              </button>
            ))}
            {/* The kinds that CANNOT appear, disabled with the reason. */}
            {unavailable.map((e) => (
              <span
                key={e}
                aria-disabled
                title={`${e}: ${unavailableReason}`}
                className="inline-flex h-7 cursor-not-allowed items-center gap-1 rounded-lg px-3 text-[12px] font-bold text-ink-700"
              >
                {e}
                <AlertTriangle size={10} />
              </span>
            ))}
          </div>

          <p className="m-0 pt-4 text-[10.5px] leading-relaxed text-ink-500">
            {available.length} of {available.length + unavailable.length} event kinds are
            tracked so far. The rest are shown disabled rather than offered as a
            filter that returns nothing.
          </p>
        </aside>
      )}

      {/* ── THE TAPE ───────────────────────────────────────────────── */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <button
            type="button"
            aria-label={filtersHidden ? "Show filters" : "Hide filters"}
            title={filtersHidden ? "Show filters" : "Hide filters"}
            onClick={() => setFiltersHidden((h) => !h)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white"
          >
            <ChevronsLeft size={15} className={cn("transition-transform", filtersHidden && "rotate-180")} />
          </button>
          {events.map((e) => (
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
          {events.length > 0 && (
            <button
              type="button"
              onClick={() => setEvents([])}
              className="inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-[12.5px] font-bold text-ink-300 transition hover:text-white"
            >
              Clear
            </button>
          )}
          {payload && (
            <SampleChip
              source={payload.source}
              gaps={payload.gaps}
              note="No mints are recorded for this collection, so its tape is empty."
            />
          )}
          {res.failed && payload && (
            <span
              title={res.error ?? undefined}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-rose-300"
            >
              <AlertTriangle size={10} />
              Refresh failed
            </span>
          )}
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-500">
            {paused ? "Paused" : "Live"}
          </span>
          <div className="ml-auto inline-flex shrink-0 items-center rounded-lg border border-ink-700 p-0.5">
            {[Rows3, AlignJustify].map((Icon, i) => (
              <button
                key={i}
                type="button"
                aria-label={i === 0 ? "Comfortable" : "Dense"}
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
          {!payload && res.loading && <SkeletonRows count={12} cols={COLS} />}
          {(payload?.rows ?? []).map((r) => {
            const E = EVENT_ICON[r.event] ?? EVENT_ICON.Mint;
            const item = r.item;
            return (
              <div
                key={r.id}
                role={item ? "button" : undefined}
                tabIndex={item ? 0 : undefined}
                onClick={() => item && onOpenItem(item)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && item) onOpenItem(item);
                }}
                className={cn(
                  COLS,
                  "border-b border-ink-700/40 transition-colors hover:bg-white/[0.03]",
                  dense ? "py-1" : "py-2",
                  item && "cursor-pointer"
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-md border border-ink-700 bg-ink-800", E.tone)}>
                    <E.icon size={13} />
                  </span>
                  <span className="truncate text-[12.5px] font-bold text-white">{r.event}</span>
                </span>

                <span className="flex min-w-0 items-center gap-2.5">
                  {item ? (
                    <>
                      <NftArt item={item} className="h-8 w-8 shrink-0 rounded-md" />
                      <span className="truncate text-[12.5px] font-bold text-white">{item.name}</span>
                    </>
                  ) : (
                    <span className="truncate text-[12.5px] text-ink-500">
                      Collection-wide event
                    </span>
                  )}
                </span>

                <span className="truncate text-[12.5px] font-extrabold tabular-nums text-white">
                  {money(r.priceUsd, currency)}
                </span>
                <span className="text-[12.5px] tabular-nums text-ink-300">{r.qty}</span>
                <span className="truncate text-[12.5px] font-bold tabular-nums" style={{ color: rarityTone(r.rank) }}>
                  {r.rank == null ? WITHHELD : `#${r.rank.toLocaleString()}`}
                </span>

                <IdentityCell id={r.from} size={28} badgeSize={11} />
                <IdentityCell id={r.to} size={28} badgeSize={11} />

                <span className="flex items-center justify-end gap-1 text-[11.5px] tabular-nums text-ink-400">
                  {ago(r.agoMin)}
                  {r.txHash ? (
                    <a
                      href={`https://solscan.io/tx/${r.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Open the transaction"
                      className="shrink-0 text-ink-500 transition hover:text-white"
                    >
                      <ArrowUpRight size={12} />
                    </a>
                  ) : (
                    <span
                      className="shrink-0 text-ink-700"
                      title="No transaction signature recorded for this row."
                      aria-hidden
                    >
                      <ArrowUpRight size={12} />
                    </span>
                  )}
                </span>
              </div>
            );
          })}
          {payload && payload.rows.length === 0 && (
            <EmptyState
              title={
                events.length > 0 ? "No activity for that filter." : "No activity on this collection."
              }
              reason={
                events.length > 0
                  ? "Clear the filter — only mints are tracked for now."
                  : (gapReason(payload.gaps, "activity") ??
                    "No mints are recorded for this collection, so its tape has nothing in it yet.")
              }
            />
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

   Four series, each carrying its OWN provenance, title and subtitle — and the
   subtitle is rendered, because the distinction it draws is the whole point:

     VOLUME and SALES are PRIMARY MINT figures. Calling a mint count "Sales"
     without saying so is a unit lie — a reader would take it for secondary
     trade count, which this schema cannot produce at all.
     FLOOR has no source whatsoever: a floor is the cheapest ACTIVE listing
     and there is no Listing model.

   Charts stay Sigma green (founder 2026-10-08). A series with no points
   renders its own reason rather than a flat line at zero, because a flat line
   at zero is a claim. */

/** ⚠️ MUST MATCH analytics.ts ANALYTICS_RANGES EXACTLY. The route refuses a
 *  range outside the set with a named 400 rather than clamping it silently —
 *  "a chip that silently resolves to a different window is worse than one
 *  that errors" — and analytics.ts is server-only, so the set is restated
 *  here and nowhere else on the client. */
const ANALYTICS_RANGES = [7, 30, 90, 365] as const;
const RANGE_LABEL: Record<(typeof ANALYTICS_RANGES)[number], string> = {
  7: "7d",
  30: "30d",
  90: "90d",
  365: "1y",
};

/** Whether a series' headline is a SUM over the window or its LAST value.
 *  Volume and mint count accumulate; a floor and an owner count are levels,
 *  and summing a level is meaningless. */
const SERIES_CUMULATIVE: Record<MarketSeries["key"], boolean> = {
  volume: true,
  sales: true,
  floor: false,
  owners: false,
};

function seriesHeadline(s: MarketSeries, currency: Currency): string {
  if (s.points.length === 0) return WITHHELD;
  const v = SERIES_CUMULATIVE[s.key]
    ? s.points.reduce((sum, p) => sum + p.v, 0)
    : s.points[s.points.length - 1].v;
  return s.unit === "usd" ? compactMoney(v, currency) : fmtCount(Math.round(v));
}

/** Change across the window, as a percent — null when the first point is zero
 *  (a division by zero is not an infinite gain) or there is nothing to span. */
function seriesChangePct(s: MarketSeries): number | null {
  if (s.points.length < 2) return null;
  const first = s.points[0].v;
  const last = s.points[s.points.length - 1].v;
  if (first === 0) return null;
  return ((last - first) / first) * 100;
}

function SeriesSpark({ points }: { points: number[] }) {
  if (points.length < 2) {
    return <div className="mt-4 h-[38px]" aria-hidden />;
  }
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

function SeriesCard({ series, currency }: { series: MarketSeries; currency: Currency }) {
  const change = seriesChangePct(series);
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
              {series.title}
            </span>
            <SampleChip source={series.source} gaps={series.gaps} note={series.subtitle} />
          </span>
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="truncate text-[34px] font-extrabold leading-none tabular-nums tracking-[-0.02em] text-white">
          {seriesHeadline(series, currency)}
        </span>
        {change != null && (
          <span
            className={cn(
              "shrink-0 text-[13px] font-extrabold tabular-nums",
              change >= 0 ? "text-green-400" : "text-rose-400"
            )}
          >
            {fmtPct(change)}
          </span>
        )}
      </div>
      {/* THE SERIES' OWN SENTENCE. "Primary mint volume", not "volume". */}
      <p className="m-0 mt-1.5 text-[11px] leading-relaxed text-ink-400">{series.subtitle}</p>
      {series.points.length === 0 ? (
        <p className="m-0 mt-3 rounded-lg border border-ink-700 bg-ink-900/60 p-2.5 text-[11px] leading-relaxed text-ink-400">
          {series.gaps[0]?.reason ?? "No points in this window. This is not zero."}
        </p>
      ) : (
        <SeriesSpark points={series.points.map((p) => p.v)} />
      )}
    </div>
  );
}

/** One series, large. Bars for a cumulative series, a line for a level —
 *  the mark follows the unit rather than the other way round. */
function SeriesChart({ series, currency }: { series: MarketSeries; currency: Currency }) {
  const W = 1000;
  const H = 300;
  const pts = series.points;
  if (pts.length === 0) {
    return (
      <div className="grid h-[300px] place-items-center rounded-lg border border-ink-700 bg-ink-900/40 px-6 text-center">
        <span className="max-w-[560px] text-[12px] leading-relaxed text-ink-400">
          {series.gaps[0]?.reason ??
            `No ${series.title.toLowerCase()} points in this window. Nothing is drawn, because a flat line at zero would be a claim.`}
        </span>
      </div>
    );
  }
  const values = pts.map((p) => p.v);
  const lo = Math.min(...values, 0);
  const hi = Math.max(...values);
  const span = Math.max(1e-6, hi - lo);
  const y = (v: number) => H - 22 - ((v - lo) / span) * (H - 44);
  const ticks = [0, 0.33, 0.66, 1].map((f) => lo + span * f);
  const bars = SERIES_CUMULATIVE[series.key];
  const bw = W / Math.max(1, pts.length);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[300px] w-full" role="img" aria-label={`${series.title} — ${series.subtitle}`}>
        {ticks.map((v, i) => (
          <line key={i} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="#232723" strokeWidth="1" />
        ))}
        {bars ? (
          pts.map((p, i) => {
            const top = y(p.v);
            return (
              <rect
                key={p.t}
                x={i * bw + bw * 0.2}
                y={top}
                width={Math.max(1, bw * 0.6)}
                height={Math.max(0.5, H - 22 - top)}
                fill="#4ADE80"
                opacity=".45"
              />
            );
          })
        ) : (
          <polyline
            points={pts.map((p, i) => `${(i / Math.max(1, pts.length - 1)) * W},${y(p.v)}`).join(" ")}
            fill="none"
            stroke="#4ADE80"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        )}
      </svg>
      {/* Axis labels sit OUTSIDE the stretched svg — a preserveAspectRatio
          of none would squash the type with the drawing. */}
      <div className="pointer-events-none absolute inset-0">
        {ticks.map((v, i) => (
          <span
            key={i}
            className="absolute left-0 -translate-y-1/2 bg-ink-900/70 px-1 text-[10px] tabular-nums text-ink-500"
            style={{ top: `${(y(v) / H) * 100}%` }}
          >
            {series.unit === "usd" ? compactMoney(v, currency) : fmtCount(Math.round(v))}
          </span>
        ))}
      </div>
      <div className="flex justify-between px-1 pt-1 text-[10.5px] tabular-nums text-ink-500">
        <span>{new Date(pts[0].t).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        <span>
          {new Date(pts[pts.length - 1].t).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
          })}
        </span>
      </div>
    </div>
  );
}

function AnalyticsTab({
  collectionKey,
  currency,
}: {
  collectionKey: string | null;
  currency: Currency;
}) {
  const [rangeDays, setRangeDays] = useState<(typeof ANALYTICS_RANGES)[number]>(30);
  const res = useAnalytics(collectionKey, rangeDays);
  const demo = useCollectionDemo();

  const served = res.data?.analytics ?? null;
  const payload: MarketAnalytics | null =
    // Demo collection only — see OffersTab.
    demo && collectionKey == null ? { ...FIXTURE_ANALYTICS, rangeDays } : served;

  if (!payload && (res.failed || res.loaded)) {
    return (
      <div className="px-5 pb-8 pt-4" data-testid="analytics-tab">
        <BlockError label="Analytics" error={res.error} onRetry={res.reload} />
      </div>
    );
  }

  const big = payload?.series.filter((s) => s.key === "volume" || s.key === "floor") ?? [];

  return (
    <div className="px-5 pb-8 pt-4" data-testid="analytics-tab">
      <div className="flex items-center justify-between gap-3 pb-4">
        {payload && (
          <SampleChip
            source={payload.source}
            gaps={payload.gaps}
            // Dev: every series here sums Mint rows, and this collection has none.
            note="Nobody has minted from this collection yet, so these charts are samples."
          />
        )}
        <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-950/60 p-0.5">
          {ANALYTICS_RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setRangeDays(d)}
              aria-pressed={rangeDays === d}
              className={cn(
                "h-7 rounded-md px-2.5 text-[11.5px] font-extrabold tabular-nums transition",
                rangeDays === d ? "bg-[#242824] text-white" : "text-ink-500 hover:text-white"
              )}
            >
              {RANGE_LABEL[d]}
            </button>
          ))}
        </div>
      </div>

      {!payload && res.loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-xl border border-ink-700 bg-ink-800 p-4">
              <SkeletonBar h={11} w="40%" />
              <div className="mt-3">
                <SkeletonBar h={34} w="65%" />
              </div>
              <div className="mt-4">
                <SkeletonBar h={38} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-4">
            {payload?.series.map((s) => (
              <SeriesCard key={s.key} series={s} currency={currency} />
            ))}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            {big.map((s) => (
              <section key={s.key} className="rounded-xl border border-ink-700 bg-ink-800 p-4">
                <div className="flex items-center justify-between gap-2 pb-2">
                  <h3 className="m-0 flex items-center gap-2 text-[14px] font-extrabold text-white">
                    {s.title}
                    <SampleChip source={s.source} gaps={s.gaps} note={s.subtitle} />
                  </h3>
                  <span className="inline-flex h-7 shrink-0 items-center rounded-lg border border-ink-700 px-2 text-[11.5px] font-bold text-ink-300">
                    {RANGE_LABEL[rangeDays]}
                  </span>
                </div>
                <p className="m-0 pb-2 text-[11px] text-ink-400">{s.subtitle}</p>
                <SeriesChart series={s} currency={currency} />
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE ABOUT TAB
   ════════════════════════════════════════════════════════════════════

   Was a "not wired on this mount yet" placeholder. It is built from the real
   MarketCollection now — and it is the one tab where the NULLS are the
   content: there are no website, X or royalty columns on Collection, so this
   says so in words instead of rendering empty chrome that looks like a
   loading state.

   The blockers list at the bottom is GET /api/marketplace/blockers — the
   registry every loader stamps its gaps from, which makes this the one place
   on the page where "what is not real yet" is enumerated rather than
   scattered across nine tabs. */

function AboutRow({
  label,
  children,
  reason,
}: {
  label: string;
  children: React.ReactNode;
  reason?: string | null;
}) {
  return (
    <div className="contents">
      <dt className="border-t border-ink-700/60 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-ink-500">
        {label}
      </dt>
      <dd className="m-0 border-t border-ink-700/60 py-2.5 text-[13px] text-white">
        <span className="flex flex-wrap items-center gap-2">{children}</span>
        {reason && (
          <span className="mt-1 block text-[11px] leading-relaxed text-ink-500">{reason}</span>
        )}
      </dd>
    </div>
  );
}

function AboutTab({
  collection,
  traits,
}: {
  collection: MarketCollection;
  traits: MarketTraits | null;
}) {
  const c = collection;
  const [copied, setCopied] = useState<"address" | "id" | null>(null);
  const blockers = useBlockers();
  const demo = useCollectionDemo();
  const socialsGap = gapReason(c.gaps, "socials");
  const royaltyGap = gapReason(c.gaps, "royaltyPct");
  const categoryGap = gapReason(c.gaps, "category");

  const copy = (what: "address" | "id", value: string | null) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value);
    setCopied(what);
    window.setTimeout(() => setCopied(null), 1600);
  };

  const categories = traits?.categories ?? c.traitCategories;

  return (
    <div className="px-5 pb-10 pt-5" data-testid="about-tab">
      <div className="flex flex-col gap-6 lg:flex-row">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 pb-2">
            <h2 className="m-0 text-[18px] font-extrabold text-white">About {c.name}</h2>
            <SampleChip source={c.source} gaps={c.gaps} />
          </div>
          <p className="m-0 max-w-[720px] text-[13px] leading-relaxed text-ink-200">
            {c.about ?? (
              <span className="text-ink-400">
                No description. Collection has an about column and this row left it empty —
                nothing is being hidden here.
              </span>
            )}
          </p>

          <dl className="m-0 mt-6 grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-x-6">
            <AboutRow label="Creator">
              <IdentityCell id={c.creator} size={28} />
              {c.creator.href == null && (
                <span className="text-[11px] text-ink-500">
                  (no Sigma account resolved for this wallet)
                </span>
              )}
            </AboutRow>
            <AboutRow label="Chain">
              {c.chain ?? <span className="text-ink-400">{WITHHELD}</span>}
              {!c.chain && (
                <span className="text-[11px] text-ink-500">
                  Not deployed yet — a DB-only collection has no chain.
                </span>
              )}
            </AboutRow>
            <AboutRow label="Standard">{c.standard ?? WITHHELD}</AboutRow>
            <AboutRow label="Contract">
              {c.address ? (
                <>
                  <span className="break-all font-mono text-[12px] text-ink-200">{c.address}</span>
                  <button
                    type="button"
                    onClick={() => copy("address", c.address)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2 text-[11.5px] font-bold text-white transition hover:border-white/20"
                  >
                    <Copy size={11} />
                    {copied === "address" ? "Copied" : "Copy"}
                  </button>
                  {c.explorerUrl && (
                    <a
                      href={c.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2 text-[11.5px] font-bold text-white transition hover:border-white/20"
                    >
                      {c.explorer ?? "Explorer"}
                      <ExternalLink size={11} />
                    </a>
                  )}
                </>
              ) : (
                <span className="text-ink-400">{WITHHELD}</span>
              )}
            </AboutRow>
            <AboutRow label="Collection id">
              <span className="break-all font-mono text-[12px] text-ink-200">{c.id}</span>
              <button
                type="button"
                onClick={() => copy("id", c.id)}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2 text-[11.5px] font-bold text-white transition hover:border-white/20"
              >
                <Copy size={11} />
                {copied === "id" ? "Copied" : "Copy"}
              </button>
            </AboutRow>
            <AboutRow label="Created">{monthYear(c.createdIso)}</AboutRow>
            <AboutRow label="Status">{c.status.replace("_", " ")}</AboutRow>
            <AboutRow label="Supply">
              {fmtCount(c.minted)} minted of {fmtCount(c.supply)}
            </AboutRow>
            <AboutRow label="Mint price">
              {c.mintPriceUsd == null ? WITHHELD : usd(c.mintPriceUsd)}
            </AboutRow>
            <AboutRow
              label="Creator fee"
              reason={c.royaltyPct == null ? (royaltyGap ?? undefined) : undefined}
            >
              {c.royaltyPct == null ? WITHHELD : `${c.royaltyPct}%`}
            </AboutRow>
            <AboutRow
              label="Category"
              reason={categoryGap ?? undefined}
            >
              {c.category}
            </AboutRow>
            <AboutRow
              label="Links"
              reason={
                !c.website && !c.x
                  ? (socialsGap ??
                    // Dev: Collection has no website / x / discord columns. The
                    // row is shown rather than hidden, because an absent row
                    // reads as an oversight.
                    "This collection has no links yet.")
                  : undefined
              }
            >
              {c.website ? (
                <a
                  href={`https://${c.website}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-green-300 hover:underline"
                >
                  {c.website}
                  <ExternalLink size={11} />
                </a>
              ) : null}
              {c.x ? (
                <a
                  href={`https://x.com/${c.x}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-green-300 hover:underline"
                >
                  @{c.x}
                  <ExternalLink size={11} />
                </a>
              ) : null}
              {!c.website && !c.x && <span className="text-ink-400">{WITHHELD}</span>}
            </AboutRow>
            <AboutRow label="Trait layers">
              {categories.length === 0 ? (
                <span className="text-ink-400">{WITHHELD}</span>
              ) : (
                categories.map((t) => (
                  <span
                    key={t.name}
                    className="inline-flex h-6 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-2 text-[11.5px] font-bold text-ink-200"
                  >
                    {t.name}
                    <span className="tabular-nums text-ink-500">{t.count}</span>
                  </span>
                ))
              )}
            </AboutRow>
          </dl>
        </div>

        {/* WHAT IS NOT REAL YET, enumerated from the registry rather than
            remembered. If the route is unavailable this block says so instead
            of implying everything is wired. */}
        {/* Demo switch OFF: this is a developer's punch list, not product
            copy, so it goes with the rest of the sample surface. */}
        {demo && (
        <aside className="w-full shrink-0 lg:w-[380px]">
          <div className="rounded-xl border border-ink-700 bg-ink-800 p-4">
            <div className="flex items-center gap-2 pb-1">
              <AlertTriangle size={14} className="shrink-0 text-amber-300" />
              <h3 className="m-0 text-[13.5px] font-extrabold text-white">
                What isn't live yet
              </h3>
            </div>
            {/* Dev: straight from GET /api/marketplace/blockers — the registry
                every loader stamps its gaps from. Each entry is viewer copy
                only; the machine `field` stays a React key and is never shown. */}
            <p className="m-0 pb-3 text-[11px] leading-relaxed text-ink-400">
              These parts of the marketplace are previews.
            </p>
            {blockers.failed && !blockers.data ? (
              <BlockError
                label="This list"
                error={blockers.error}
                onRetry={blockers.reload}
              />
            ) : !blockers.data ? (
              <div className="flex flex-col gap-2">
                <SkeletonBar h={14} />
                <SkeletonBar h={14} w="80%" />
                <SkeletonBar h={14} w="60%" />
              </div>
            ) : (
              <ul className="m-0 list-none space-y-2.5 p-0">
                {blockers.data.blockers.map((g) => (
                  <li key={g.field} className="border-t border-ink-700/60 pt-2.5 first:border-t-0 first:pt-0">
                    {g.mocked && (
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-amber-400/15 px-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-amber-300">
                          sample
                        </span>
                      </div>
                    )}
                    <p className="m-0 mt-1 text-[11px] leading-relaxed text-ink-300">{g.reason}</p>
                  </li>
                ))}
                {blockers.data.blockers.length === 0 && (
                  <li className="text-[12px] text-ink-400">
                    Everything on this page is live.
                  </li>
                )}
              </ul>
            )}
          </div>
        </aside>
        )}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   THE COLLECTION OFFER
   ════════════════════════════════════════════════════════════════════

   A COLLECTION offer is not an offer on an item. It is one bid that ANY
   holder in the collection can fill with ANY qualifying NFT:

     • QUANTITY is how many fills the bid can take, not how many offers are
       sent. Each acceptance consumes one.
     • A TRAIT FILTER narrows which items qualify — and shrinks the eligible
       set, which the sheet prints, because an offer against 4 items is a
       very different bid from one against 2,494.
     • DURATION defaults to 30 days and is capped at 6 months.

   ⚠️ NO SETTLEMENT ASSET IS NAMED, AND NONE MAY BE ADDED. This sheet used to
   say the bid was funded in the chain's WRAPPED token (wSOL / WETH), which is
   true of OpenSea and Magic Eden and wrong about this product: the front end
   is denominated in USD, the real asset is USDC, and the swap behind a fill
   is silent. MarketOffer carries a USD amount and nothing else.

   SIGN OFFER IS WIRED — POST to the offers route. It can succeed, and what it
   writes is PROCESS MEMORY on the server: there is no Offer model and no
   escrow, so nothing is signed on a chain and nothing is reserved. The sheet
   says so where the commitment is agreed to, not after. */

function CollectionOfferSheet({
  collection,
  collectionKey,
  traits,
  currency,
  initialTraitKey,
  offersGaps,
  onClose,
  onPlaced,
}: {
  collection: MarketCollection;
  collectionKey: string | null;
  traits: MarketTraits | null;
  currency: Currency;
  initialTraitKey: string | null;
  offersGaps: MarketGap[] | undefined;
  onClose: () => void;
  onPlaced: () => void;
}) {
  const c = collection;
  const floorUsd = c.floorUsd;
  // Open just under the floor — the only number on screen a bidder is
  // anchoring to. Never AT the floor: that is a buy, not an offer. With no
  // floor there is nothing to anchor to, so the field opens empty.
  const [priceUsd, setPriceUsd] = useState(() =>
    floorUsd == null ? "" : (floorUsd * 0.95).toFixed(2)
  );
  const [qty, setQty] = useState(1);
  const [trait, setTrait] = useState<string>(initialTraitKey ?? "");
  const [duration, setDuration] = useState<string>(DEFAULT_OFFER_DURATION);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [placed, setPlaced] = useState(false);

  const n = Number(priceUsd) || 0;
  const pctOfFloor = floorUsd == null || floorUsd === 0 ? null : ((n - floorUsd) / floorUsd) * 100;
  const traitCard = trait ? (traits?.cards ?? []).find((t) => t.key === trait) ?? null : null;
  const eligible = traitCard ? traitCard.count : c.items;
  const total = n * qty;
  const durationDays = OFFER_DURATIONS.find((d) => d.label === duration)?.days ?? 30;
  // Before the book loads (or if it fails) the sheet falls back to its own
  // line — the sample framing for a demo viewer only, the live copy for
  // everyone else, so Demo off never hears "preview".
  const demo = useCollectionDemo();
  const offersGapReason = gapReason(offersGaps, "offers");

  const sign = useCallback(async () => {
    if (busy) return;
    setNote(null);
    if (!collectionKey) {
      setNote("No collection resolved, so there is nothing to bid on.");
      return;
    }
    setBusy(true);
    const out = await createOffer(collectionKey, {
      scope: trait ? "trait" : "collection",
      traitKey: trait || null,
      priceUsd: n,
      quantity: qty,
      durationDays,
    });
    setBusy(false);
    if (!out.ok) {
      // The route answers a CODE; map the ones that mean something to the
      // user and show the rest verbatim rather than swallowing them.
      setNote(
        out.message ??
          (out.error === "PRICE_TOO_LOW"
            ? "That is below the minimum offer."
            : out.error === "BAD_DURATION"
              ? "Durations run from one hour to six months."
              : out.error === "BAD_QUANTITY"
                ? "A collection offer can be good for 1 to 50 fills."
                : out.error === "UNAUTHORIZED"
                  ? "Sign in to place an offer."
                  : `The offer was refused (${out.error ?? "UNKNOWN"}).`)
      );
      return;
    }
    setPlaced(true);
    onPlaced();
  }, [busy, collectionKey, durationDays, n, onPlaced, qty, trait]);

  return (
    <div className="absolute inset-0 z-[60] grid place-items-center p-4" data-testid="collection-offer-sheet">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div className="relative z-10 flex max-h-full w-[420px] flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-[0_28px_70px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-700 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-extrabold text-white">
              {placed ? "Offer placed" : review ? "Review offer" : "Make collection offer"}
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
          {placed ? (
            <div className="flex flex-col gap-3">
              <p className="m-0 rounded-lg border border-green-400/30 bg-green-400/[0.07] p-3 text-[12.5px] leading-relaxed text-green-200">
                Your offer of <b className="font-extrabold">{money(n, currency)}</b> is on the book
                for {duration}.
              </p>
              <p className="m-0 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3 text-[11.5px] leading-relaxed text-amber-200">
                {/* Dev: held in the server's process memory — no Offer model, no
                    escrow; the book resets when the server restarts. */}
                {offersGapReason ??
                  (demo
                    ? "⚠️ Offers are a preview: nothing was signed, none of your balance is reserved, and the offer may disappear."
                    : GAP_OFFERS(false).reason)}
              </p>
            </div>
          ) : review ? (
            <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-[12.5px]">
              {[
                ["Offer per item", money(n, currency)],
                ["Quantity", `${qty} ${qty === 1 ? "fill" : "fills"}`],
                [
                  "Applies to",
                  traitCard
                    ? `${traitCard.value} · ${fmtCount(eligible)} items`
                    : `All ${fmtCount(c.items)} items`,
                ],
                ["Duration", duration],
                ["Creator fee", c.royaltyPct == null ? WITHHELD : `${c.royaltyPct}%`],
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
              {/* PRICE — in USD, with the floor as the anchor when one exists. */}
              <label className="block">
                <span className="mb-1.5 flex items-baseline justify-between text-[11.5px] font-bold text-ink-400">
                  Offer per item
                  <span className="tabular-nums text-ink-500">
                    Floor {money(floorUsd, currency)}
                  </span>
                </span>
                <span className="flex h-11 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3">
                  <span className="shrink-0 text-[16px] font-extrabold text-ink-500">$</span>
                  <input
                    inputMode="decimal"
                    value={priceUsd}
                    onChange={(e) => setPriceUsd(e.target.value.replace(/[^\d.]/g, ""))}
                    aria-label="Offer per item in USD"
                    className="min-w-0 flex-1 bg-transparent text-[16px] font-extrabold tabular-nums text-white focus:outline-none"
                  />
                </span>
                <span
                  className={cn(
                    "mt-1.5 block text-[11px] font-bold tabular-nums",
                    pctOfFloor == null
                      ? "text-ink-500"
                      : pctOfFloor < 0
                        ? "text-ink-400"
                        : "text-amber-300"
                  )}
                >
                  {pctOfFloor == null
                    ? "No floor price exists for this collection, so there is nothing to compare this bid to."
                    : pctOfFloor < 0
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
                  {/* FIFTY is the ceiling the offer validator enforces, so the
                      stepper cannot ask for a quantity the route will refuse. */}
                  <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(50, q + 1))} className="grid h-10 w-10 place-items-center text-ink-300 transition hover:text-white">
                    <Plus size={14} />
                  </button>
                </span>
              </label>

              {/* TRAIT FILTER — the real trait distribution. */}
              <label className="block">
                <span className="mb-1.5 flex items-baseline justify-between text-[11.5px] font-bold text-ink-400">
                  Trait <span className="text-ink-500">optional</span>
                </span>
                <select
                  value={trait}
                  onChange={(e) => setTrait(e.target.value)}
                  className="h-10 w-full rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12.5px] font-bold text-white focus:outline-none"
                >
                  <option value="">Any trait — all {fmtCount(c.items)} items</option>
                  {(traits?.cards ?? []).map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.category}: {t.value} ({t.count})
                    </option>
                  ))}
                </select>
                {(traits?.cards ?? []).length === 0 && (
                  <span className="mt-1.5 block text-[10.5px] text-ink-500">
                    No trait layers on this collection, so the offer can only be
                    collection-wide.
                  </span>
                )}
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
                  {traitCard ? `${fmtCount(eligible)} qualifying items` : `all ${fmtCount(c.items)} items`}
                </b>
                . Each acceptance fills <b className="font-bold text-white">one NFT</b>
                {qty === 1
                  ? " — and at quantity 1 that expires the offer for the rest of the collection."
                  : ` and consumes one of your ${qty} fills; the offer ends when the last one is taken.`}{" "}
                Funds are committed for {duration}.
              </p>

              {/* WHAT ACTUALLY HAPPENS WHEN YOU SIGN, before you sign. */}
              <p className="m-0 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3 text-[11.5px] leading-relaxed text-amber-200">
                {/* Dev: no Offer model and no escrow — this writes to the
                    server's process memory. */}
                {offersGapReason ??
                  (demo
                    ? "Offers are a preview: this signs nothing on a chain, reserves none of your balance, and the offer may disappear."
                    : GAP_OFFERS(false).reason)}
              </p>
            </div>
          )}

          {note && (
            <p role="status" className="m-0 mt-3 rounded-lg border border-rose-500/40 bg-rose-500/[0.07] p-3 text-[11.5px] leading-relaxed text-rose-200">
              {note}
            </p>
          )}
        </div>

        <div className="flex shrink-0 gap-2.5 border-t border-ink-700 p-4">
          {placed ? (
            <button type="button" onClick={onClose} className="h-10 flex-1 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300">
              Done
            </button>
          ) : review ? (
            <>
              <button type="button" onClick={() => setReview(false)} className="h-10 flex-1 rounded-lg border border-ink-700 bg-ink-800 text-[13px] font-extrabold text-white transition hover:border-white/20">
                Back
              </button>
              <button
                type="button"
                onClick={() => void sign()}
                disabled={busy}
                className="h-10 flex-1 rounded-lg bg-green-400 text-[13px] font-extrabold text-ink-950 transition hover:bg-green-300 disabled:opacity-40"
              >
                {busy ? "Placing…" : "Sign offer"}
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

   The footer's Collector/Pro switch swaps the whole working area:

     COLLECTOR — the 6-across card grid. Browsing.
     PRO       — a dense table beside a live panel. Trading.

   ⚠️ THE THREE CHARTS IN THIS PANEL ARE FIXTURES, ALL THREE, AND THEY ARE
   MARKED. Sales needs a secondary-sale table, Depth needs an offer book AND a
   listing book, Floor needs a listing model — none of which exist. The dense
   TABLE beside them is real: it renders the same server page the grid does.

   Charts are hand-drawn SVG against ONE scale each. No library: three small
   plots do not justify one, and a CDN script is not available to this route. */

const PRO_TABS = ["Sales", "Depth", "Floor"] as const;
type ProTab = (typeof PRO_TABS)[number];

const CHART_W = 380;
const CHART_H = 150;

/* Dev: fixture series. A sale scatter needs a secondary-sale table, depth
   needs a listing and offer book, and a floor line needs a Listing model —
   none of the three exist, so these are the design fixtures rather than a flat
   line at zero. */
const PRO_CHART_NOTE =
  "These charts are samples — resales, listings and offers aren't live yet.";

/** Sales — a scatter of individual fills over a volume histogram, with a
 *  tooltip on every dot. Dots, not a line: these are discrete trades at
 *  discrete moments, and joining them would invent a continuous price that
 *  never existed. */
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
  const item = hover != null ? FIXTURE_ITEMS[hover % FIXTURE_ITEMS.length] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${CHART_W} ${H}`} className="block w-full" role="img" aria-label="Individual sale prices over the last 7 days (sample)">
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
          <NftArt item={item} className="block aspect-square w-full rounded-lg" />
          <div className="mt-2 truncate text-[12px] font-extrabold text-white">{item.name}</div>
          <div className="mt-1 text-[11px] tabular-nums text-ink-300">
            Price: <b className="font-bold text-white">{money(hovered.priceUsd, currency)}</b>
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
function DepthChart({ currency, floorUsd }: { currency: Currency; floorUsd: number }) {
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
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="block w-full" role="img" aria-label="Order depth by price level (sample)">
        <path d={area(DEMO_DEPTH.bids)} fill="#4ADE80" opacity=".22" />
        <polyline points={DEMO_DEPTH.bids.map((l) => `${x(l.priceUsd)},${y(l.depth)}`).join(" ")} fill="none" stroke="#4ADE80" strokeWidth="1.6" />
        <path d={area(DEMO_DEPTH.asks)} fill="#F87171" opacity=".2" />
        <polyline points={DEMO_DEPTH.asks.map((l) => `${x(l.priceUsd)},${y(l.depth)}`).join(" ")} fill="none" stroke="#F87171" strokeWidth="1.6" />
        <line x1={x(floorUsd)} x2={x(floorUsd)} y1="0" y2={CHART_H} stroke="#8B98A5" strokeWidth="1" strokeDasharray="3 3" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-500">
        <span>{money(pLo, currency)}</span>
        <span className="text-ink-300">{money(floorUsd, currency)}</span>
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
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="block w-full" role="img" aria-label="Collection floor price over the last 7 days (sample)">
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
 *  FIXTURE IDENTITIES, deterministically assigned — the feed above them is a
 *  fixture, so these are too. A SIGMA ACCOUNT gets its square avatar and its
 *  FULL handle (a half-read handle is not an identity) and navigates; a wallet
 *  that never signed up falls back to the address, and THAT is what gets
 *  truncated — the thing with no meaning to lose. */
function InsightParty({ seed, fallback }: { seed: number; fallback: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Deterministic: ~65% of counterparties are accounts.
  const onSigma = hashPoint(`party:${seed}`) > 0.35;
  const p = PERSONAS[seed % PERSONAS.length];
  if (!onSigma) {
    return (
      <span className="truncate font-mono text-[10.5px] text-ink-400" title={fallback}>
        {shortWallet(fallback)}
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
  floorUsd,
  expanded = false,
  onExpand,
  onClose,
}: {
  currency: Currency;
  /** The dashed floor marker on the depth chart. Falls back to the fixture's
   *  own floor when the collection has none — the chart IS the fixture, so a
   *  marker outside its axis would be the only wrong thing on it. */
  floorUsd: number;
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
          <SampleChip source="mock" note={PRO_CHART_NOTE} />
          {/* The window chip. The fixtures ARE a 7-day window and there is no
              other to switch to, so it states the window instead of pretending
              to choose one. */}
          <span
            title="These sample charts cover seven days. Other windows arrive once trading is live."
            className="inline-flex h-6 cursor-help items-center gap-1 rounded-md border border-ink-700 px-2 text-[11px] font-bold text-ink-300"
          >
            7d
          </span>
          <button
            type="button"
            aria-label="Panel options — unavailable"
            disabled
            title="Nothing to configure: every chart in this panel is a sample."
            className="grid h-6 w-6 cursor-not-allowed place-items-center rounded-md text-ink-700"
          >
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
        {tab === "Sales" ? (
          <SalesChart currency={currency} tall={expanded} />
        ) : tab === "Depth" ? (
          <DepthChart currency={currency} floorUsd={floorUsd} />
        ) : (
          <FloorChart currency={currency} />
        )}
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
            <NftArt item={FIXTURE_ITEMS[a.itemIndex % FIXTURE_ITEMS.length]} className="h-5 w-5 rounded-[3px]" />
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

/** The Pro items table — the SAME server page the grid renders, at trading
 *  density. Columns are the reference's: item, rarity, price, top offer,
 *  owner, and how long it has been listed.
 *
 *  ⚠️ THE OWNER COLUMN IS A REAL IDENTITY NOW. It used to print one of twelve
 *  hardcoded handle strings cycled by row index — a fabricated cap table on a
 *  table with prices on it. An unminted item has no owner, and that prints as
 *  an em dash.
 *
 *  ⚠️ THE ROW CLICK OPENS THE MODAL. It used to hard-navigate to the item
 *  page, bypassing the semi-expanded view entirely — the grid and the table
 *  are the same list and must have the same way in. */
function ItemTable({
  items,
  total,
  currency,
  onOpen,
  loading,
  filtered,
}: {
  items: MarketItem[];
  total: number;
  currency: Currency;
  onOpen: (item: MarketItem) => void;
  loading: boolean;
  filtered: boolean;
}) {
  const COLS = "grid grid-cols-[minmax(0,1fr)_74px_92px_84px_minmax(0,120px)_58px] items-center gap-x-3";
  return (
    <div className="min-w-0 flex-1">
      <div className={cn(COLS, "border-b border-ink-700 px-2 py-2.5 text-[10px] uppercase tracking-[0.1em] text-ink-500")}>
        <span>{fmtCount(total)} items</span>
        <span className="text-right">Rarity</span>
        <span className="text-right">Price</span>
        <span className="text-right">Top offer</span>
        <span className="truncate">Owner</span>
        <span className="text-right">Listed</span>
      </div>
      <div className="no-scrollbar pb-4" style={{ scrollbarWidth: "none" }}>
        {loading && items.length === 0 && <SkeletonRows count={14} cols={COLS} />}
        {items.map((n) => (
          <div
            key={n.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpen(n)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onOpen(n);
            }}
            className={cn(COLS, "w-full cursor-pointer px-2 py-1.5 text-left transition-colors hover:bg-white/[0.04]")}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <NftArt item={n} className="h-7 w-7 shrink-0 rounded-md" />
              <span className="truncate text-[12.5px] font-bold text-white">{n.name}</span>
            </span>
            <span className="text-right text-[11.5px] tabular-nums text-ink-400">
              {n.rank == null ? WITHHELD : `#${n.rank.toLocaleString()}`}
            </span>
            <span className="text-right text-[12.5px] font-extrabold tabular-nums text-white">{money(n.priceUsd, currency)}</span>
            <span className="text-right text-[11.5px] tabular-nums text-ink-300">{money(n.topOfferUsd, currency)}</span>
            {n.owner ? (
              <IdentityCell id={n.owner} size={20} badgeSize={10} />
            ) : (
              <span
                className="truncate text-[11.5px] text-ink-500"
                title="Not minted yet, so nobody owns it."
              >
                {WITHHELD}
              </span>
            )}
            <span className="text-right text-[11px] tabular-nums text-ink-500">
              {n.listedAgoMin == null
                ? WITHHELD
                : n.listedAgoMin < 60
                  ? `${n.listedAgoMin}m`
                  : `${Math.round(n.listedAgoMin / 60)}h`}
            </span>
          </div>
        ))}
        {!loading && items.length === 0 && (
          filtered ? (
            <EmptyState title="No items match this filter." reason="Clear a trait or widen the range." />
          ) : (
            <EmptyState title="No items yet" />
          )
        )}
      </div>
    </div>
  );
}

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
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-ink-700 p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          aria-pressed={value === o}
          className={cn(
            "rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-bold transition-colors",
            value === o ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
          )}
        >
          {o}
        </button>
      ))}
    </span>
  );
}

/** The marketplace footer. PINNED — it sits outside the scroll region, so it
 *  is on screen the whole time and the banner's height arithmetic already
 *  accounts for the ~36px it takes.
 *
 *  The legal run, the socials and Support have no destinations on this build;
 *  they say so on hover rather than looking like links. The balance figure was
 *  a hardcoded "$2,418.93" — there is no balance reader on this surface, so it
 *  withholds. */
function MarketplaceFooter({
  pro,
  onPro,
  currency,
  onCurrency,
  rate,
  symbol,
}: {
  pro: boolean;
  onPro: (v: boolean) => void;
  currency: Currency;
  onCurrency: (v: Currency) => void;
  rate: number | null;
  symbol: string;
}) {
  // One k from the footer's own content width; its smallest copy is the
  // 10.5px MiniToggle (the 8px balance glyph is a pre-existing badge, not
  // copy).
  const fit = useContentFit(typeFloorK(10.5));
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
    <div ref={fit.ref} className="shrink-0 border-t border-ink-700">
    <footer
      ref={fit.rowRef}
      className="no-scrollbar flex h-[35px] items-center gap-4 overflow-x-auto px-5 text-[11px] text-ink-400"
      style={{ scrollbarWidth: "none", ...fit.style }}
    >
      <span className="flex shrink-0 items-center gap-1.5 font-bold text-white">
        <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
        Live
      </span>
      {/* AGGREGATING is a claim, so it says what is actually aggregated. */}
      <span
        className="flex shrink-0 cursor-help items-center gap-1.5"
        // Dev: nothing aggregates another marketplace — there is no Listing
        // model to aggregate into.
        title="Sigma's own catalog only. Listings from other marketplaces aren't shown."
      >
        <Zap size={12} className="text-green-400" />
        Sigma only
      </span>
      <span
        className="flex shrink-0 cursor-help items-center gap-1.5"
        title={
          rate == null
            ? `The ${symbol}/USD oracle has not answered, so every Crypto-view figure is withheld.`
            : `1 ${symbol} = ${usd(rate)} — the live rate every Crypto-view figure is rendered through.`
        }
      >
        <Radio size={12} />
        {rate == null ? `${symbol} rate —` : `1 ${symbol} ${usd(rate)}`}
      </span>
      {legal.map((l) => (
        <span
          key={l}
          className="shrink-0 cursor-help text-ink-600"
          title="No legal pages are published on this build, so there is nothing to open."
        >
          {l}
        </span>
      ))}
      <span className="ml-auto flex shrink-0 items-center gap-3.5">
        <span className="flex items-center gap-2.5">
          {socials.map((so) => (
            <span
              key={so.label}
              aria-label={so.label}
              title={`No ${so.label} URL is configured for the platform on this build.`}
              className="cursor-help text-ink-600"
            >
              {so.icon}
            </span>
          ))}
        </span>
        <span
          className="flex cursor-help items-center gap-1.5 font-bold tabular-nums text-white"
          // Dev: no balance reader is wired to this surface — the viewer's
          // spendable balance lives behind the wallet session, not the
          // marketplace payloads.
          title="Your balance isn't shown here yet."
        >
          <span className="inline-grid h-3.5 w-3.5 place-items-center rounded-sm bg-green-400/15 text-[8px] font-black text-green-300">Σ</span>
          {WITHHELD}
        </span>
        <span
          className="flex cursor-help items-center gap-1 text-ink-600"
          title="Support isn't available here yet."
        >
          <LifeBuoy size={12} />
          Support
        </span>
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
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────
   THE DOCK-MOUNTED INSIGHTS PANEL, AND WHY IT READS A STORE
   ────────────────────────────────────────────────────────────────────

   ⚠️ THIS FIXES A REAL COLLISION. The Insights effect writes the dock's ONE
   shared override slot, and it used to carry `currency` in its dependency
   array with `return () => setDockOverride(null)` as its cleanup. So flipping
   the currency toggle re-ran the effect, whose cleanup blanked whatever was in
   that slot — including an open NFT modal that had taken it in the meantime.

   Two changes, both needed:

     1. The panel reads the currency from a tiny module store instead of a
        prop, so the toggle updates it WITHOUT re-arming the effect that owns
        the slot. A prop cannot reach it: the panel renders inside the dock
        column, outside this component's tree, so neither props nor context
        get there.
     2. The release is GUARDED on node identity — it clears the slot only when
        the node sitting in it is the one this surface put there. */

const dockCurrencyStore = {
  value: "USD" as Currency,
  subs: new Set<() => void>(),
};

function setDockCurrency(c: Currency) {
  dockCurrencyStore.value = c;
  for (const fn of dockCurrencyStore.subs) fn();
}

function useDockCurrency(): Currency {
  const [v, setV] = useState<Currency>(dockCurrencyStore.value);
  useEffect(() => {
    const fn = () => setV(dockCurrencyStore.value);
    dockCurrencyStore.subs.add(fn);
    // Sync on mount: the toggle may have moved before this subscribed.
    fn();
    return () => {
      dockCurrencyStore.subs.delete(fn);
    };
  }, []);
  return v;
}

function InsightsDockMount({
  onExpand,
  onClose,
}: {
  onExpand: () => void;
  onClose: () => void;
}) {
  const currency = useDockCurrency();
  return (
    <div className="flex h-full min-h-0 flex-col p-1">
      <ProPanel
        currency={currency}
        /* The depth chart's dashed marker belongs to the FIXTURE's own axis —
           see ProPanel's floorUsd note. */
        floorUsd={DEMO_COLLECTION.floorUsd}
        onExpand={onExpand}
        onClose={onClose}
      />
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────
   THE FIXTURE PIPELINE
   ────────────────────────────────────────────────────────────────────

   ⚠️ CLIENT-SIDE FILTERING EXISTS HERE AND ONLY HERE. The real grid filters
   and sorts on the SERVER, because a collection pages at 48 with a 200
   ceiling and a client filter would describe the loaded page while the header
   counted something else. The fixture is sixty items held entirely in memory,
   so filtering it in the client is not that mistake — it is the whole
   collection. */

function sortFixtureItems(items: MarketItem[], sort: Sort): MarketItem[] {
  const out = [...items];
  const asc = (a: number | null, b: number | null) => {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  };
  switch (SORT_KEYS[sort]) {
    case "price-asc":
      return out.sort((a, b) => asc(a.priceUsd, b.priceUsd));
    case "price-desc":
      return out.sort((a, b) => (b.priceUsd ?? -1) - (a.priceUsd ?? -1));
    case "rank-asc":
      return out.sort((a, b) => asc(a.rank, b.rank));
    case "rank-desc":
      return out.sort((a, b) => (b.rank ?? -1) - (a.rank ?? -1));
    case "recent-listed":
      return out.sort((a, b) => asc(a.listedAgoMin, b.listedAgoMin));
    case "recent-created":
      return out.sort((a, b) => asc(a.createdAgoMin, b.createdAgoMin));
    default:
      return out;
  }
}

function filterFixtureItems(opts: {
  status: Status;
  traits: string[];
  minPriceUsd?: number;
  maxPriceUsd?: number;
  q: string;
  sort: Sort;
}): MarketItem[] {
  const needle = opts.q.trim().toLowerCase();
  const base = FIXTURE_ITEMS.filter((n) => {
    if (opts.status === "Listed" && !n.listed) return false;
    if (opts.status === "Not Listed" && n.listed) return false;
    if (opts.minPriceUsd != null && (n.priceUsd ?? 0) < opts.minPriceUsd) return false;
    if (opts.maxPriceUsd != null && (n.priceUsd ?? 0) > opts.maxPriceUsd) return false;
    if (opts.traits.length > 0) {
      const keys = n.traits.map((t) => `${t.label}:${t.value}`);
      if (!opts.traits.every((k) => keys.includes(k))) return false;
    }
    if (!needle) return true;
    // Item OR TRAIT, which is what the field promises.
    return (
      n.name.toLowerCase().includes(needle) ||
      n.traits.some(
        (t) => t.value.toLowerCase().includes(needle) || t.label.toLowerCase().includes(needle)
      )
    );
  });
  return sortFixtureItems(base, opts.sort);
}

/** One page of the items grid, and the ceiling the route enforces. */
const ITEMS_PAGE = 48;
const ITEMS_MAX_TAKE = 200;

/** The collection page's body, shell-less. /preview mounts it inside a
 *  fixture AppShell and reads `?collection=`; the production route
 *  /diamonds/collection/[slug] mounts it inside the real (app) shell and
 *  passes the slug as `collectionKey`, which wins over the query string. */
export function CollectionBody({
  collectionKey: routeKey,
  demo: demoOverride,
}: {
  collectionKey?: string;
  /** Forces the demo switch. /preview passes `true` (a design-review route
   *  always shows its fixtures); the production route passes nothing and
   *  gets the viewer's own switch from the (app) layout. */
  demo?: boolean;
} = {}) {
  const viewerDemo = useDemoMode();
  const demo = demoOverride ?? viewerDemo;
  const { setDockExtended, setDockOverride, dockOverride } = useDockUx();
  const { openNftSemi, portal } = useOpenNftSemi();

  /* ── IDENTITY ──────────────────────────────────────────────────────
     The page is REAL BY DEFAULT: `?collection=<id-or-slug>` names one, and
     with no parameter the first row of the real collections feed stands in.
     The fixture is the last resort and only when the feed ANSWERED and was
     empty — never when it failed. */
  const search = useSearchParams();
  const paramKey = routeKey ?? search.get("collection");
  const feed = useCollections({ take: 1, enabled: !paramKey });
  const collectionKey = paramKey ?? feed.data?.collections?.[0]?.id ?? null;
  const colRes = useCollection(collectionKey);
  const servedCollection = colRes.data?.collection ?? null;
  const feedAnsweredEmpty =
    !paramKey && feed.loaded && (feed.data?.collections.length ?? 0) === 0;
  const collection: MarketCollection | null =
    servedCollection ?? (demo && feedAnsweredEmpty ? FIXTURE_COLLECTION : null);

  /** ⚠️ MOUNTED ONCE, HIGH, AND IT IS LOAD-BEARING. This owns the oracle
   *  subscription and pushes the live native/USD rate into money(), which
   *  every figure on this page formats through. Without it every Crypto-view
   *  figure is an em dash — and it takes the COLLECTION'S OWN CHAIN, because
   *  quoting a Robinhood collection at the SOL rate is a fabricated number,
   *  not an approximation. */
  const { rate, symbol } = useMarketMoney(collection?.chain ?? null);

  const [status, setStatus] = useState<Status>("All");
  // The footer's two switches live here because they drive the page, not the
  // footer: Pro swaps the whole working area, and the currency re-renders
  // every price in both columns. USD is the default (founder 2026-10-08).
  const [pro, setPro] = useState(false);
  const [currency, setCurrency] = useState<Currency>("USD");
  // EXPLORE is the landing (founder 2026-10-08) — the curated rails,
  // not the full grid.
  const [tab, setTab] = useState<PageTab>("Explore");
  const [sort, setSort] = useState<Sort>("Price low to high");
  const [view, setView] = useState<ViewId>("grid");
  const [display, setDisplay] = useState<DisplaySettings>(DISPLAY_DEFAULTS);
  const [insights, setInsights] = useState(false);
  // Expanded = the panel fills the middle column instead of the dock.
  const [insightsExpanded, setInsightsExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [filtersHidden, setFiltersHidden] = useState(false);
  const [bannerCollapsed, setBannerCollapsed] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [offerTrait, setOfferTrait] = useState<string | null>(null);
  const [traitFilter, setTraitFilter] = useState<string[]>([]);
  const [priceDraft, setPriceDraft] = useState({ min: "", max: "" });
  const [price, setPrice] = useState<{ min?: number; max?: number } | null>(null);
  const [skip, setSkip] = useState(0);
  const [take, setTake] = useState(ITEMS_PAGE);

  const debouncedQuery = useDebounced(query, 300);
  const sortKey = SORT_KEYS[sort];

  /* ── THE ONE ITEMS PIPELINE ────────────────────────────────────────
     Filter, sort, search and paging are SERVER query parameters, and this one
     resource feeds the grid, the Pro table, the header count and the sweep
     bar. The client useMemo that used to do this described the loaded page
     while the header counted something else. */
  const itemsRes = useItems(collectionKey, {
    skip,
    take,
    sort: sortKey ?? undefined,
    traits: traitFilter,
    status: status === "Listed" ? "listed" : status === "Not Listed" ? "unlisted" : undefined,
    minPriceUsd: price?.min,
    maxPriceUsd: price?.max,
    q: debouncedQuery.trim() || undefined,
  });

  // A changed filter is a new result set, so the window goes back to the top.
  useEffect(() => {
    setSkip(0);
    setTake(ITEMS_PAGE);
  }, [status, traitFilter, price, sortKey, debouncedQuery]);

  const servedItems = itemsRes.data;
  /** Whether the viewer narrowed the grid — the empty grid then says "no
   *  match"; otherwise the collection simply has no items yet. */
  const itemsFiltered =
    status !== "All" || traitFilter.length > 0 || price != null || debouncedQuery.trim() !== "";
  /** ⚠️ SAMPLE PIECES RENDER ONLY UNDER THE FIXTURE COLLECTION — never under
   *  a real collection's header, whatever the demo switch says (founder
   *  2026-11-12: "Sigma Mint Path Test's card opens another collection's
   *  grid"). The link and the header named the real collection; the grid
   *  read GeneratedItem, which an mpl-core-minted collection never has, so
   *  the items read answered "empty" and the switch put the fixture
   *  collection's pieces under the real header. items.ts now serves such a
   *  collection's Mint rows; this rule is what keeps ANY real-but-empty
   *  block from borrowing pieces again. Renaming the samples for the real
   *  collection was tried and is wrong twice: it dresses borrowed pieces as
   *  the collection's own, and a sample card opens the dock by (real key,
   *  fixture index) — nothing, or one of the collection's REAL pieces. The
   *  same rule holds for Traits, Holders, Activity and Explore below. */
  const itemsFixtureMode =
    demo &&
    collectionKey == null;
  /** Insights and the Pro panel are ALL sample data (DEMO_* series), so they
   *  exist on the demo collection only — never under a real collection, Demo
   *  on or off (founder 2026-11-12: "samples belong on the demo collection
   *  only — otherwise every empty real collection looks fake"). */
  const samplePanels = demo && collectionKey == null;
  const fixtureItems = useMemo(
    () =>
      filterFixtureItems({
        status,
        traits: traitFilter,
        minPriceUsd: price?.min,
        maxPriceUsd: price?.max,
        q: debouncedQuery,
        sort,
      }),
    [status, traitFilter, price, debouncedQuery, sort]
  );
  const items: MarketItem[] = itemsFixtureMode
    ? fixtureItems.slice(0, take)
    : (servedItems?.items ?? []);
  // THE SERVER'S total, never the loaded page's length.
  const itemsTotal = itemsFixtureMode ? fixtureItems.length : (servedItems?.total ?? 0);
  const itemsSource: DataSource | null = itemsFixtureMode
    ? "mock"
    : (servedItems?.source ?? null);
  const itemsGaps = itemsFixtureMode ? FIXTURE_COLLECTION.gaps : servedItems?.gaps;
  const itemsFailed = !itemsFixtureMode && itemsRes.failed && !servedItems;
  // Grow the page up to the route's ceiling, then advance the window — and
  // only while the SERVER says there is a next page, so a window past the end
  // cannot keep incrementing.
  const canLoadMore = itemsFixtureMode
    ? items.length < itemsTotal
    : take < ITEMS_MAX_TAKE
      ? items.length < itemsTotal
      : servedItems?.nextSkip != null;
  const loadMore = useCallback(() => {
    if (take < ITEMS_MAX_TAKE) {
      setTake((t) => Math.min(ITEMS_MAX_TAKE, t + ITEMS_PAGE));
      return;
    }
    // At the route's page ceiling the window ADVANCES rather than growing —
    // 200 is where getMarketItems caps one read.
    setSkip((s) => s + ITEMS_MAX_TAKE);
  }, [take]);
  const moreLabel =
    take < ITEMS_MAX_TAKE
      ? `Load more · ${fmtCount(itemsTotal - items.length)} left`
      : `Next ${ITEMS_MAX_TAKE} · ${fmtCount(itemsTotal - items.length)} left`;

  /* ── TRAITS, shared by three surfaces ──────────────────────────────
     The Items sidebar, the Traits board and the Holders sidebar all read one
     payload (the client caches by URL, so this is one request). */
  const traitsRes = useTraits(collectionKey);
  const servedTraits = traitsRes.data?.traits ?? null;
  // Sample traits only under the fixture collection: each card's samples are
  // the fixture's pieces (see itemsFixtureMode above).
  const traits: MarketTraits | null = demo && collectionKey == null ? FIXTURE_TRAITS : servedTraits;

  // The offer sheet needs the offers payload's own gap text, and only while
  // it is open — a closed sheet must not fetch the book.
  const offersForSheet = useOffers(offerOpen ? collectionKey : null);

  const listingsNote =
    gapReason(itemsGaps, "listings") ??
    // Demo switch OFF: nothing on the page is synthesized, so no note says so.
    (demo && itemsSource != null && !isReal(itemsSource)
      ? // Dev: there is no Listing model, so every price, listing and floor
        // figure on this page is synthesized.
        "Listings aren't live yet — these prices are samples."
      : null);

  /** CLICKING AN ITEM OPENS THE SEMI MODAL IN THE DOCK, not the full page —
   *  the token pattern exactly (founder 2026-10-08): the card click extends
   *  the dock and populates it, and the modal's own expand control is the
   *  second click that lands on the full item view. The opener is shared with
   *  the modal surface (useOpenNftSemi), so the sub-1200px branch and the dock
   *  branch cannot drift apart — and its `portal` is rendered below. */
  const openNft = useCallback(
    (item: MarketItem) => {
      openNftSemi({
        collectionKey: collectionKey ?? collection?.slug ?? "",
        itemIndex: item.index,
        lister: item.owner?.handle ?? item.owner?.wallet ?? null,
        // Every collection on this surface was minted through Sigma, so the
        // full-identity variant is the right one.
        sigmaLaunched: true,
      });
    },
    [openNftSemi, collectionKey, collection?.slug]
  );

  /** `?item=<index>` — the item share link off /preview (DockNftSemiView's
   *  onShare) — reopens that item's semi once the collection resolves. Once
   *  per page load, so closing it does not bring it back. */
  const itemParam = search.get("item");
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openedFromLink.current || !collection || itemParam == null) return;
    const index = Number(itemParam);
    if (!Number.isInteger(index) || index < 0) return;
    openedFromLink.current = true;
    openNftSemi({
      collectionKey: collectionKey ?? collection.slug,
      itemIndex: index,
      sigmaLaunched: true,
    });
  }, [collection, collectionKey, itemParam, openNftSemi]);

  // The two row views hand off to the dense table; Pro does too.
  const asTable = pro || view === "rows" || view === "table";

  /* ── THE DOCK SLOT, GUARDED ────────────────────────────────────────
     See InsightsDockMount's header: the currency reaches the panel through a
     store so this effect does not re-arm on a toggle, and the release only
     ever clears a node THIS surface owns. */
  const myDockNode = useRef<ReactNode | null>(null);
  const dockOverrideRef = useRef(dockOverride);
  dockOverrideRef.current = dockOverride;
  const releaseDockIfMine = useCallback(() => {
    if (myDockNode.current !== null && dockOverrideRef.current === myDockNode.current) {
      myDockNode.current = null;
      setDockOverride(null);
    }
  }, [setDockOverride]);

  useEffect(() => {
    setDockCurrency(currency);
  }, [currency]);

  /** INSIGHTS LIVES IN THE DOCKING STATION (founder 2026-10-08), not as a
   *  floating overlay and not as a third column: it is the dock's content
   *  while it is open, the same way a token's semi modal is. Expanding
   *  hands it to the middle column instead and gives the dock back. */
  useEffect(() => {
    // Every Insights / Pro figure is a DEMO_* fixture, so with the demo
    // switch OFF the panel does not exist (its button is hidden too).
    if (!samplePanels || !insights || insightsExpanded) {
      releaseDockIfMine();
      return;
    }
    setDockExtended(true);
    // The dock renders OUTSIDE this component's tree, so the panel needs its
    // own copy of the demo context to keep its sample chips.
    const node = (
      <CollectionDemoCtx.Provider value={demo}>
        <InsightsDockMount
          onExpand={() => setInsightsExpanded(true)}
          onClose={() => setInsights(false)}
        />
      </CollectionDemoCtx.Provider>
    );
    myDockNode.current = node;
    setDockOverride(node);
    return () => releaseDockIfMine();
  }, [demo, samplePanels, insights, insightsExpanded, releaseDockIfMine, setDockExtended, setDockOverride]);

  const colOffset = VIEWS.find((v) => v.id === view)?.cols ?? 0;

  // RETRACTED ON ARRIVAL, not locked: this runs once, so the orb still works
  // and the viewer can pull the column back out whenever they want.
  useEffect(() => {
    setDockExtended(false);
  }, [setDockExtended]);

  /* ── THE PAGE-LEVEL STATES ─────────────────────────────────────────
     Every hook above runs unconditionally; only the RENDER branches below
     depend on whether a collection resolved. */
  const identityFailed =
    !collection && ((!paramKey && feed.failed) || colRes.failed || !!colRes.error);

  if (!collection) {
    return (
      <CollectionDemoCtx.Provider value={demo}>
      <div className="relative -mx-4 lg:-mt-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
        <BleedColumn className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          <div className="p-5">
            {identityFailed ? (
              <BlockError
                label={paramKey ? `Collection “${paramKey}”` : "The collections feed"}
                error={colRes.error ?? feed.error}
                onRetry={() => {
                  colRes.reload();
                  feed.reload();
                }}
              />
            ) : (
              <div className="flex flex-col gap-4">
                <SkeletonBar h={240} />
                <SkeletonBar h={40} w="60%" />
                <SkeletonCards count={6} cols={6} />
              </div>
            )}
          </div>
        </BleedColumn>
      </div>
      </CollectionDemoCtx.Provider>
    );
  }

  return (
    // `-mt-4` cancels <main>'s own lg:pt-4. Without it the banner started
    // 16px below the shell header and that strip of page background read as a
    // hard line across the top — the founder's "gap between the header and
    // the banner". Taken on the OUTER wrapper, not the banner: a negative
    // margin on the scroll region's first child just gets clipped by its
    // overflow. The 16px comes back at the bottom of the column.
    <CollectionDemoCtx.Provider value={demo}>
    <div className="relative -mx-4 lg:-mt-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      <BleedColumn className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div
          data-testid="collection-scroll-region"
          className="no-scrollbar lg:flex-1 lg:min-h-0 lg:overflow-y-auto"
          style={{ scrollbarWidth: "none" }}
        >
          <CollectionHeader
            collection={collection}
            currency={currency}
            collapsed={bannerCollapsed}
            onToggle={() => setBannerCollapsed((v) => !v)}
          />
          <CollectionToolbar tab={tab} onTab={setTab} />
          {tab === "Explore" ? (
            // The rails take the full column: no filter sidebar and no
            // control row, because neither acts on a curated rail.
            <div className="px-5">
              <ExploreTab collectionKey={collectionKey} currency={currency} onOpen={openNft} />
            </div>
          ) : tab === "404 Tokens" ? (
            <TokensTab
              collectionKey={collectionKey}
              currency={currency}
              nativeRate={rate}
              nativeSymbol={symbol}
            />
          ) : tab === "Analytics" ? (
            <AnalyticsTab collectionKey={collectionKey} currency={currency} />
          ) : tab === "Activity" ? (
            <ActivityTab
              collectionKey={collectionKey}
              currency={currency}
              onOpenItem={openNft}
            />
          ) : tab === "Traits" ? (
            <TraitsTab
              traits={traits}
              res={traitsRes}
              currency={currency}
              onPickTrait={(key) => {
                // SERVER-SIDE: the trait key becomes the items query's
                // `traits` parameter, so the grid, the header count and the
                // sweep all follow it. It used to be stuffed into the
                // free-text search box, which only filtered the loaded page.
                setTraitFilter([key]);
                setQuery("");
                setTab("Items");
              }}
            />
          ) : tab === "Holders" ? (
            <HoldersTab
              collectionKey={collectionKey}
              collection={collection}
              currency={currency}
              traits={traits}
            />
          ) : tab === "Offers" ? (
            <OffersTab
              collectionKey={collectionKey}
              currency={currency}
              onCollectionOffer={(traitKey) => {
                setOfferTrait(traitKey ?? null);
                setOfferOpen(true);
              }}
            />
          ) : tab === "About" ? (
            <AboutTab collection={collection} traits={traits} />
          ) : (
            <div className="flex gap-6 px-5">
              {!filtersHidden && (
                <FilterSidebar
                  status={status}
                  onStatus={setStatus}
                  sort={sort}
                  onSort={setSort}
                  traits={traits}
                  traitsRes={traitsRes}
                  selectedTraits={traitFilter}
                  onToggleTrait={(key) =>
                    setTraitFilter((t) => (t.includes(key) ? t.filter((k) => k !== key) : [...t, key]))
                  }
                  onClearTraits={() => setTraitFilter([])}
                  priceDraft={priceDraft}
                  onPriceDraft={setPriceDraft}
                  onApplyPrice={() =>
                    setPrice(
                      priceDraft.min === "" && priceDraft.max === ""
                        ? null
                        : {
                            min: priceDraft.min === "" ? undefined : Number(priceDraft.min),
                            max: priceDraft.max === "" ? undefined : Number(priceDraft.max),
                          }
                    )
                  }
                  priceActive={price != null}
                  priceNote={listingsNote}
                  listingsNote={listingsNote}
                  sortGaps={itemsGaps}
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <ItemControls
                  value={query}
                  onChange={setQuery}
                  collapsed={filtersHidden}
                  onCollapse={() => setFiltersHidden((h) => !h)}
                  sort={sort}
                  onSort={setSort}
                  sortGaps={itemsGaps}
                  view={view}
                  onView={setView}
                  insights={insights}
                  onInsights={setInsights}
                  insightsAvailable={samplePanels}
                  display={display}
                  onDisplay={setDisplay}
                />
                {samplePanels && insights && insightsExpanded ? (
                  // The expanded state: the panel takes the middle column,
                  // same three tabs, taller charts.
                  <div className="flex min-h-[560px] min-w-0 flex-1 flex-col pb-6">
                    <ProPanel
                      currency={currency}
                      floorUsd={DEMO_COLLECTION.floorUsd}
                      expanded
                      onExpand={() => setInsightsExpanded(false)}
                      onClose={() => {
                        setInsightsExpanded(false);
                        setInsights(false);
                      }}
                    />
                  </div>
                ) : itemsFailed ? (
                  <BlockError
                    label="The items grid"
                    error={itemsRes.error}
                    onRetry={itemsRes.reload}
                  />
                ) : (
                  <div className="flex min-w-0 gap-6">
                    {asTable ? (
                      <ItemTable
                        items={items}
                        total={itemsTotal}
                        currency={currency}
                        onOpen={openNft}
                        loading={itemsRes.loading}
                        filtered={itemsFiltered}
                      />
                    ) : (
                      <ItemGrid
                        items={items}
                        total={itemsTotal}
                        currency={currency}
                        colOffset={colOffset}
                        onOpen={openNft}
                        display={display}
                        loading={itemsRes.loading}
                        filtered={itemsFiltered}
                        sample={demo && !isReal(itemsSource)}
                        sampleSource={itemsSource}
                        sampleGaps={itemsGaps}
                        onMore={loadMore}
                        canLoadMore={canLoadMore}
                        moreLabel={moreLabel}
                      />
                    )}
                    {/* Pro keeps its own inline panel; Insights is in the dock. */}
                    {samplePanels && pro && !insights && (
                      <ProPanel currency={currency} floorUsd={DEMO_COLLECTION.floorUsd} />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        <SweepBar
          currency={currency}
          items={items}
          collectionKey={collectionKey}
          onCollectionOffer={() => {
            setOfferTrait(null);
            setOfferOpen(true);
          }}
          sample={demo && !isReal(itemsSource)}
          sampleNote={listingsNote}
        />
        {offerOpen && (
          <CollectionOfferSheet
            collection={collection}
            collectionKey={collectionKey}
            traits={traits}
            currency={currency}
            initialTraitKey={offerTrait}
            offersGaps={offersForSheet.data?.offers?.gaps ?? (demo ? FIXTURE_OFFERS.gaps : undefined)}
            onClose={() => setOfferOpen(false)}
            onPlaced={() => offersForSheet.reload()}
          />
        )}
        <MarketplaceFooter
          pro={pro}
          onPro={setPro}
          currency={currency}
          onCurrency={setCurrency}
          rate={rate}
          symbol={symbol}
        />
      </BleedColumn>
      {/* The semi-modal's sub-1200px branch mounts here. Without this the
          opener has nowhere to render on a narrow viewport. */}
      {portal}
    </div>
    </CollectionDemoCtx.Provider>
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
        {/* A design-review route: always the fixtures, whatever the build. */}
        <CollectionBody demo />
      </AppShell>
    </TerminalModeProvider>
  );
}
