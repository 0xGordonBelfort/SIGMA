"use client";

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";

// PinnedItemsBar — the modal's pinned area, rendered as a single-item
// horizontal CAROUSEL: only one slide is visible at a time and the user
// swipes / drags left-right to reach the others. A centered dot indicator
// (below the strip) shows position + count and is tappable.
//
// In the live Trading View this lives INSIDE the pinned-token drawer: the
// caller passes the token ticker card as `anchorSlide` so the creator's
// token stays in the area as the trailing default, while the most
// recently pinned item leads the carousel (newest pins first).
// Elsewhere (non-live) it renders standalone with no anchor slide.
//
// Each user-pinned slide is a compact bubble (≈ the live-room Super Chat
// card): PFP on the left when relevant, kind + label + sublabel in the
// middle, a ⋯ menu on the right (Unpin / Send via DM). The PFP is derived
// from the item's data payload (token image/emoji, else a seeded avatar
// from the handle/wallet).
//
// Scrolling model: touch + trackpad use native CSS scroll-snap; mouse adds
// click-drag (mouse can't natively drag a scroll container). On release we
// snap to the nearest slide.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bot, Layers, PinOff, Send, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { ItemActionsMenu, type ItemAction } from "./ItemActionsMenu";
import { usePinnedItems, type PinnedItem } from "./pinnedItems";
import { useShareDM, type ShareDMPayload } from "./useShareDM";
import { useOverlayDrag, type OverlayPos } from "./useOverlayDrag";
import { useDemoMode } from "@/components/beta/DemoModeContext";

// Shared height for EVERY pinned slide (leading ticker, token bubbles,
// and non-token bubbles) so the carousel reads as one consistent strip
// regardless of the per-type internal design.
const PINNED_SLIDE_H = "h-16";

const KIND_LABEL: Record<PinnedItem["kind"], string> = {
  token: "Token",
  trade: "Trade",
  holder: "Holder",
  callout: "Call",
  post: "Post",
  superChat: "Super Chat",
  maxAi: "Maxx AI",
  presale: PRESALES_SURFACED ? "Presale" : "Launch",
  predictionMarket: "Market",
  comment: "Comment",
  agent: "Agent",
};

export function PinnedItemsBar({
  className,
  leadingSlide,
  anchorSlide,
  emptyFallback,
  onOverlayItem,
  onActivateItem,
}: {
  className?: string;
  /** Optional slide pinned at the FRONT, before any user-pinned items.
   *  The creator-only Tokenized Agent bubble rides here so it's always
   *  the first thing the creator sees in the pinned area, without
   *  polluting the user-controlled pinned-items state. */
  leadingSlide?: ReactNode;
  /** Optional anchor slide shown at the END, AFTER the user-pinned
   *  items. The live Trading View passes its token ticker card here: the
   *  creator's token stays in the pinned area as the trailing default,
   *  while the most recently pinned item sits at the FRONT (newest pins
   *  lead the carousel). */
  anchorSlide?: ReactNode;
  /** Rendered when there are no slides at all (no anchor slide and no
   *  pinned items) — lets the host show its own empty state. */
  emptyFallback?: ReactNode;
  /** When provided, each pinned bubble's ⋯ menu gets an "Overlay" action
   *  that calls this with the item, so the host (the pinned-token drawer)
   *  can float it over the video. */
  onOverlayItem?: (item: PinnedItem) => void;
  /** When provided, clicking a bubble's body (not its ⋯ menu) calls this
   *  with the item — the modal routes tokens to the DEX swap and Max AI
   *  answers to their threaded modal. */
  onActivateItem?: (item: PinnedItem) => void;
}) {
  const { items, unpin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();
  const demo = useDemoMode();
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Mouse-only drag bookkeeping. `active` here means "a real drag began"
  // (past the threshold) — so a plain click on the ⋯ button or a card's
  // own controls never starts a drag.
  const dragRef = useRef<{
    startX: number;
    startLeft: number;
    active: boolean;
    id: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [active, setActive] = useState(0);

  // Slide list: user-pinned items first (newest → oldest, since pin()
  // prepends), then the optional anchor slide (the creator's token) at
  // the END. So the most recently pinned item leads the carousel. Each
  // slide fills the viewport so exactly one shows at a time.
  const slides: { key: string; node: ReactNode }[] = [
    ...(leadingSlide ? [{ key: "__leading__", node: leadingSlide }] : []),
    ...items.map((item) => ({
      key: item.id,
      node: (
        <PinnedBubble
          item={item}
          onUnpin={() => unpin(item.id)}
          onOverlay={onOverlayItem ? () => onOverlayItem(item) : undefined}
          onSendDM={() => shareViaDM(payloadForItem(item, demo))}
          onActivate={onActivateItem ? () => onActivateItem(item) : undefined}
        />
      ),
    })),
    ...(anchorSlide ? [{ key: "__anchor__", node: anchorSlide }] : []),
  ];

  const activeIdx = slides.length ? Math.min(active, slides.length - 1) : 0;

  // Mouse-wheel / trackpad scrolling. A vertical wheel doesn't pan a
  // horizontal overflow container on its own, and React's onWheel is
  // passive (can't preventDefault), so we bind a native non-passive
  // listener and translate each wheel tick into one-slide navigation
  // (cooldown keeps a fast trackpad flick from skipping several). Refs
  // carry the live index/count so we can bind cheaply; the slides.length
  // dep re-binds once the scroller actually mounts.
  const activeRef = useRef(0);
  activeRef.current = activeIdx;
  const countRef = useRef(0);
  countRef.current = slides.length;
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let cooldown = false;
    function onWheel(e: WheelEvent) {
      if (countRef.current <= 1) return;
      const delta =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      e.preventDefault();
      if (cooldown) return;
      const cur = activeRef.current;
      const next = Math.min(
        countRef.current - 1,
        Math.max(0, cur + (delta > 0 ? 1 : -1))
      );
      if (next === cur) return;
      cooldown = true;
      el!.scrollTo({ left: next * el!.clientWidth, behavior: "smooth" });
      activeRef.current = next;
      setActive(next);
      window.setTimeout(() => {
        cooldown = false;
      }, 280);
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [slides.length]);

  // When a NEW item is pinned (count grows), jump to the front so the
  // freshly pinned item — now slide 0 — is what's shown. (Unpins don't
  // move the view.)
  const prevItemCount = useRef(items.length);
  useEffect(() => {
    if (items.length > prevItemCount.current) {
      scrollerRef.current?.scrollTo({ left: 0, behavior: "smooth" });
      setActive(0);
    }
    prevItemCount.current = items.length;
  }, [items.length]);

  if (slides.length === 0) return <>{emptyFallback ?? null}</>;

  function snapIndex(): number {
    const el = scrollerRef.current;
    if (!el || el.clientWidth === 0) return 0;
    return Math.round(el.scrollLeft / el.clientWidth);
  }

  function onScroll() {
    // While mouse-dragging we drive scrollLeft ourselves and snap on
    // release, so skip the live update to avoid jitter.
    if (dragging) return;
    setActive(snapIndex());
  }

  function goTo(i: number) {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
    setActive(i);
  }

  function onPointerDown(e: React.PointerEvent) {
    // Touch / pen scroll natively (scroll-snap handles the swipe).
    if (e.pointerType !== "mouse") return;
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    const el = scrollerRef.current;
    if (!el) return;
    dragRef.current = {
      startX: e.clientX,
      startLeft: el.scrollLeft,
      active: false,
      id: e.pointerId,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const el = scrollerRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.startX;
    if (!d.active) {
      if (Math.abs(dx) < 4) return; // threshold — preserves clicks
      d.active = true;
      setDragging(true);
      try {
        el.setPointerCapture(d.id);
      } catch {
        /* capture is best-effort */
      }
    }
    el.scrollLeft = d.startLeft - dx;
  }

  function endDrag() {
    const d = dragRef.current;
    const el = scrollerRef.current;
    dragRef.current = null;
    if (!d?.active || !el) {
      if (d?.active) setDragging(false);
      return;
    }
    setDragging(false);
    const idx = snapIndex();
    el.scrollTo({ left: idx * el.clientWidth, behavior: "smooth" });
    setActive(idx);
  }

  return (
    <div className={cn("relative", className)}>
      <div
        ref={scrollerRef}
        className={cn(
          "flex items-center overflow-x-auto no-scrollbar",
          dragging ? "cursor-grabbing select-none" : "cursor-grab"
        )}
        style={{
          scrollSnapType: dragging ? "none" : "x mandatory",
          scrollbarWidth: "none",
        }}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
        aria-label="Pinned items"
      >
        {slides.map((slide) => (
          // Block wrapper so the child (ticker card / bubble) fills the
          // slide width; the scroller's items-center handles vertical
          // centering of shorter slides against a taller ticker card.
          <div
            key={slide.key}
            className="shrink-0 w-full"
            style={{ scrollSnapAlign: "center" }}
          >
            {slide.node}
          </div>
        ))}
      </div>

      {slides.length > 1 && (
        <div className="mt-1.5 flex items-center justify-center gap-1.5">
          {slides.map((slide, i) => (
            <button
              key={slide.key}
              type="button"
              aria-label={`Show pinned item ${i + 1} of ${slides.length}`}
              aria-current={i === activeIdx}
              onClick={() => goTo(i)}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === activeIdx
                  ? "w-4 bg-green-400"
                  : "w-1.5 bg-ink-600 hover:bg-ink-500"
              )}
            />
          ))}
        </div>
      )}
      {dmModal}
    </div>
  );
}

/* ── One pinned bubble (Super-Chat-sized) ───────────────────── */

// Loose view of the per-kind data payloads so we can derive a face
// without coupling to each source type.
type PinnedData = {
  imageUrl?: string | null;
  emoji?: string;
  username?: string | null;
  /** The person's REAL avatar when the pinned row carried one (a caller,
   *  a chat author, a holder). */
  avatarUrl?: string | null;
  wallet?: string;
  author?: { username?: string | null; avatarUrl?: string | null };
  // Token (FakeSigmaLaunch) fields — used to render a token's pinned
  // bubble like the main ticker card (image · ticker+name · MC · 24h
  // + sparkline). `trendingRank` drives the "#N Trending" fine print.
  ticker?: string;
  name?: string;
  marketCapUsd?: number;
  change24h?: number;
  chartSeries?: number[];
  trendingRank?: number;
};

function formatCompactUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

/** Normalize a price series into a 0..100 × 0..30 SVG path (y inverted
 *  so higher prices sit higher). Flat fallback when the series is
 *  missing/too short. Mirrors the modal's sparklineFromSeries — kept
 *  local to avoid a circular import with LaunchDetailModal. */
function sparklinePath(series?: number[]): string {
  if (!series || series.length < 2) return "M 0 15 L 100 15";
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  const n = series.length;
  return series
    .map((v, i) => {
      const x = (100 * i) / (n - 1);
      const y = 28 - ((v - min) / range) * 26;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

/* ── Rich token card (default ticker + pinned Trending tokens) ── */

/** The shared rich token treatment used for BOTH the carousel's leading
 *  ticker (the modal's own token) and any pinned Trending tokens, so
 *  they're visually identical: tinted border + glow, faint area-chart
 *  background, token graphic, $ticker + name, market cap + 24h change,
 *  and optional fine-print footnote ("#N Trending"). The ⋯ actions are
 *  supplied by the caller (overlay/remove for the ticker; overlay/unpin/
 *  DM for pinned tokens). Fixed PINNED_SLIDE_H keeps it level with every
 *  other slide. */
export function PinnedTokenCard({
  imageUrl,
  emoji,
  ticker,
  name,
  marketCapUsd,
  change24h,
  chartSeries,
  footnote,
  menuLabel,
  actions,
  onActivate,
}: {
  imageUrl?: string | null;
  emoji?: string;
  ticker: string;
  name: string;
  marketCapUsd: number;
  change24h: number;
  chartSeries?: number[];
  footnote?: string;
  menuLabel: string;
  actions: ItemAction[];
  /** Clicking the card body (not the ⋯ menu) routes to the DEX swap. */
  onActivate?: () => void;
}) {
  const up = change24h >= 0;
  const path = sparklinePath(chartSeries);
  const gradId = useId();
  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-xl border-2 bg-black/80 backdrop-blur-md flex items-center gap-2.5 px-3",
        PINNED_SLIDE_H,
        onActivate && "cursor-pointer",
        up ? "border-green-500/40" : "border-rose-500/40"
      )}
      // The ⋯ menu trigger stops propagation, so this body click only
      // fires for taps on the card itself (ticker / name / metrics).
      onClick={onActivate}
      role={onActivate ? "button" : undefined}
      style={{
        boxShadow: up
          ? "0 0 14px rgba(74, 222, 128, 0.18), inset 0 0 0 1px rgba(74, 222, 128, 0.08)"
          : "0 0 14px rgba(248, 113, 113, 0.18), inset 0 0 0 1px rgba(248, 113, 113, 0.08)",
      }}
    >
      {/* Faint area-chart background. */}
      <svg
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[55%] w-full pointer-events-none"
        viewBox="0 0 100 30"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop
              offset="0%"
              stopColor={up ? "rgba(74,222,128,0.32)" : "rgba(248,113,113,0.32)"}
            />
            <stop
              offset="100%"
              stopColor={up ? "rgba(74,222,128,0)" : "rgba(248,113,113,0)"}
            />
          </linearGradient>
        </defs>
        <path d={`${path} L 100 30 L 0 30 Z`} fill={`url(#${gradId})`} />
        <path
          d={path}
          fill="none"
          stroke={up ? "rgba(74,222,128,0.7)" : "rgba(248,113,113,0.7)"}
          strokeWidth={1.2}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {imageUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={imageUrl}
          alt=""
          aria-hidden
          className="relative shrink-0 rounded-lg object-cover bg-ink-900"
          style={{ width: 36, height: 36 }}
        />
      ) : (
        <div
          className="relative shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[19px]"
          style={{ width: 36, height: 36 }}
          aria-hidden
        >
          {emoji ?? "🪙"}
        </div>
      )}

      <div className="relative min-w-0 flex-1 flex flex-col leading-tight">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="shrink-0 text-[13px] font-extrabold text-white leading-none">
            ${ticker}
          </span>
          {footnote && (
            <span className="min-w-0 truncate text-[8.5px] uppercase tracking-wider font-bold text-ink-500">
              {footnote}
            </span>
          )}
        </div>
        <span className="truncate text-[11px] text-ink-400 mt-1">{name}</span>
      </div>

      <div className="relative shrink-0 text-right leading-tight">
        <div className="text-[13px] font-extrabold tabular-nums text-white leading-none">
          ${formatCompactUsd(marketCapUsd)}
        </div>
        <div
          className={cn(
            "text-[11px] font-extrabold tabular-nums mt-1",
            up ? "text-green-300" : "text-rose-300"
          )}
        >
          {up ? "+" : ""}
          {change24h.toFixed(1)}%
        </div>
      </div>

      {/* data-no-drag keeps a menu click from starting a carousel drag. */}
      <span data-no-drag className="relative shrink-0">
        <ItemActionsMenu label={menuLabel} actions={actions} />
      </span>
    </div>
  );
}

/* ── Tokenized Agent bubble (creator-only) ──────────────────── */

/** The distinct, attention-grabbing pinned bubble for a launch's
 *  Tokenized Agent. Rendered ONLY for the creator (gating lives in the
 *  modal) and styled to stand apart from every other slide: a violet→
 *  fuchsia gradient skin, animated bot glyph, "AGENT" tag, and a status
 *  dot. Sits at the front of the carousel via PinnedItemsBar's
 *  leadingSlide. Clicking it opens the agent dashboard. */
export function AgentPinnedBubble({
  ticker,
  status = "active",
  creator,
  onClick,
}: {
  /** The token's ticker (no $) — shown as "$TICKER". */
  ticker: string;
  /** Drives the status dot + label. */
  status?: "active" | "paused";
  /** Handle of the account that created the agent (no leading @). */
  creator?: string;
  onClick?: () => void;
}) {
  const active = status === "active";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Open ${ticker} Tokenized Agent dashboard`}
      className={cn(
        "group relative w-full overflow-hidden rounded-xl border-2 border-emerald-500/70 flex items-center gap-2.5 px-3 text-left transition",
        PINNED_SLIDE_H
      )}
      style={{
        background:
          "linear-gradient(110deg, rgba(6,78,59,0.55), rgba(0,0,0,0.88) 62%)",
        boxShadow:
          "0 0 16px rgba(16, 185, 129, 0.25), inset 0 0 0 1px rgba(16,185,129,0.14)",
      }}
    >
      <span
        className="relative shrink-0 grid place-items-center rounded-lg bg-black/50 text-emerald-300"
        style={{ width: 36, height: 36 }}
        aria-hidden
      >
        <Bot size={20} className="drop-shadow-[0_0_6px_rgba(16,185,129,0.8)]" />
      </span>

      <div className="relative min-w-0 flex-1 flex flex-col leading-tight">
        <span className="min-w-0 truncate text-[12.5px] font-extrabold text-white">
          ${ticker}
        </span>
        {creator ? (
          <span className="min-w-0 truncate text-[10.5px] font-semibold text-blue-400 mt-0.5">
            @{creator}
          </span>
        ) : null}
      </div>

      <span className="relative shrink-0 inline-flex items-center gap-1.5 pr-0.5">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            active ? "bg-green-400 animate-pulse" : "bg-amber-400"
          )}
          aria-hidden
        />
        <span
          className={cn(
            "text-[9px] uppercase font-extrabold tracking-wider",
            active ? "text-green-300" : "text-amber-300"
          )}
        >
          {active ? "Live" : "Paused"}
        </span>
      </span>
    </button>
  );
}

/** A pinned item's face. People: their REAL avatar when the row carried
 *  one; else a stock face only with the viewer's demo switch on (`demo`),
 *  otherwise their monogram (rendered in the emoji slot). */
function resolveFace(
  kind: PinnedItem["kind"],
  d: PinnedData,
  label: string,
  demo: boolean
): { img?: string; emoji?: string } {
  if (kind === "token") {
    if (d.imageUrl) return { img: d.imageUrl };
    return { emoji: d.emoji ?? "🪙" };
  }
  const real = d.avatarUrl ?? d.author?.avatarUrl;
  if (real) return { img: real };
  const handle =
    d.username ?? d.author?.username ?? d.wallet ?? label.replace(/^[@$]/, "");
  if (demo) return { img: pravatarFor(handle, 68) };
  return { emoji: (handle.charAt(0) || "?").toUpperCase() };
}

/** Derive a Share-via-DM payload from a pinned item — tokens get the
 *  rich "$ticker · MC · 24h" framing, everything else falls back to its
 *  label + sublabel. */
function payloadForItem(item: PinnedItem, demo: boolean): ShareDMPayload {
  const d = (item.data ?? {}) as PinnedData;
  const face = resolveFace(item.kind, d, item.label, demo);
  if (item.kind === "token") {
    const ticker = d.ticker ?? item.label.replace(/^\$/, "");
    const name = d.name ?? item.sublabel ?? "";
    const mc = d.marketCapUsd ?? 0;
    const ch = d.change24h ?? 0;
    return {
      title: item.label,
      subtitle: `${name}${name ? " · " : ""}MC $${formatCompactUsd(mc)}`,
      avatarUrl: face.img,
      emoji: face.emoji,
      message: `Check out $${ticker}${name ? ` (${name})` : ""} — MC $${formatCompactUsd(
        mc
      )}, ${ch >= 0 ? "+" : ""}${ch.toFixed(1)}% 24h`,
    };
  }
  return {
    title: item.label,
    subtitle: item.sublabel,
    avatarUrl: face.img,
    emoji: face.emoji,
    message: `${item.label}${item.sublabel ? ` — ${item.sublabel}` : ""}`,
  };
}

function PinnedBubble({
  item,
  onUnpin,
  onOverlay,
  onSendDM,
  onActivate,
}: {
  item: PinnedItem;
  onUnpin: () => void;
  /** When provided, adds an "Overlay" action that floats this item over
   *  the video (host-supplied). */
  onOverlay?: () => void;
  /** Opens the Share-via-DM modal pre-loaded with this item. */
  onSendDM: () => void;
  /** Clicking the bubble body (not its ⋯ menu) routes the item — tokens
   *  to the DEX swap, Max AI answers to their threaded modal. */
  onActivate?: () => void;
}) {
  const d = (item.data ?? {}) as PinnedData;
  const demo = useDemoMode();
  const face = resolveFace(item.kind, d, item.label, demo);

  // Overlay / Unpin / Send-via-DM — the same action set the panel rows
  // use, reused for both token cards and generic bubbles.
  const actions: ItemAction[] = [
    ...(onOverlay ? [{ label: "Overlay", icon: Layers, onClick: onOverlay }] : []),
    { label: "Unpin", icon: PinOff, onClick: onUnpin },
    { label: "Send via DM", icon: Send, onClick: onSendDM },
  ];

  // Token bubble — the SHARED rich token card (image · $ticker + name ·
  // MC · 24h · sparkline), identical to the leading pinned ticker. Only
  // trending tokens reach here, so they always carry the fine print.
  if (item.kind === "token") {
    return (
      <PinnedTokenCard
        imageUrl={d.imageUrl}
        emoji={d.emoji}
        ticker={d.ticker ?? item.label.replace(/^\$/, "")}
        name={d.name ?? item.sublabel ?? ""}
        marketCapUsd={d.marketCapUsd ?? 0}
        change24h={d.change24h ?? 0}
        chartSeries={d.chartSeries}
        footnote={d.trendingRank ? `#${d.trendingRank} Trending` : "Trending"}
        menuLabel={item.label}
        actions={actions}
        onActivate={onActivate}
      />
    );
  }

  // data-no-drag keeps a click on the menu from starting a carousel drag
  // (mouse-drag handler bails when the target is inside it).
  const menu = (
    <span data-no-drag className="shrink-0">
      <ItemActionsMenu label={item.label} actions={actions} />
    </span>
  );

  // Generic bubble (non-token) — kind tag + label + sublabel, at the
  // shared slide height so it sits level with the token cards.
  return (
    <div
      className={cn(
        "w-full flex items-center gap-2.5 rounded-xl bg-ink-900/80 backdrop-blur border border-ink-700 px-3",
        PINNED_SLIDE_H,
        onActivate && "cursor-pointer"
      )}
      // The ⋯ menu trigger stops propagation, so this only fires on
      // taps on the bubble body (e.g. a Max AI answer → open its thread).
      onClick={onActivate}
      role={onActivate ? "button" : undefined}
    >
      {face.img ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={face.img}
          alt=""
          aria-hidden
          className="shrink-0 rounded-lg object-cover bg-ink-900"
          style={{ width: 36, height: 36 }}
        />
      ) : (
        <div
          className="shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[19px]"
          style={{ width: 36, height: 36 }}
          aria-hidden
        >
          {face.emoji ?? "📌"}
        </div>
      )}
      <div className="min-w-0 flex-1 flex flex-col leading-tight">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="shrink-0 text-[8px] uppercase font-extrabold tracking-wider text-ink-500 px-1.5 py-0.5 rounded bg-white/5 border border-ink-700">
            {KIND_LABEL[item.kind]}
          </span>
          <span className="min-w-0 truncate text-[12.5px] font-extrabold text-white">
            {item.label}
          </span>
        </div>
        {item.sublabel && (
          <span className="truncate text-[11px] text-ink-400 mt-0.5">
            {item.sublabel}
          </span>
        )}
      </div>
      {menu}
    </div>
  );
}

/* ── Overlay chip (floated over the video) ──────────────────── */

/** A pinned item floated over the live video — the result of the
 *  bubble's "Overlay" action. Compact + dismissible, mirroring the
 *  token ticker's VideoOverlayBubble so any pinned item reads as a
 *  glanceable chip over the feed. The host positions it (the `style`
 *  bottom offset) so multiple overlays stack. */
export function PinnedOverlayBubble({
  item,
  style,
  onClose,
  onActivate,
  draggable = false,
  position = null,
  onDragMove,
}: {
  item: PinnedItem;
  style?: React.CSSProperties;
  onClose: () => void;
  /** Clicking the chip body (not its X) routes the item — tokens to the
   *  DEX swap, Max AI answers to their threaded modal. */
  onActivate?: () => void;
  /** Host-only — enables pointer-drag repositioning. */
  draggable?: boolean;
  /** Explicit dragged position (px from the video frame's top-left), or
   *  null to use the default bottom-right stacking from `style`. */
  position?: OverlayPos | null;
  onDragMove?: (pos: OverlayPos) => void;
}) {
  const d = (item.data ?? {}) as PinnedData;
  const demo = useDemoMode();
  const face = resolveFace(item.kind, d, item.label, demo);
  const { handlers, dragStyle, consumeClick } = useOverlayDrag({
    enabled: draggable,
    position,
    onDragMove: onDragMove ?? (() => {}),
  });
  return (
    <div
      className={cn(
        "absolute right-3 z-20 max-w-[190px] rounded-xl border border-green-500/45 bg-black/85 backdrop-blur-md pl-2 pr-7 py-1.5 flex items-center gap-1.5",
        onActivate && !draggable && "cursor-pointer"
      )}
      onClick={(e) => {
        // A drag-release lands a click too — swallow it so dropping the
        // bubble doesn't also route to the DEX/thread.
        if (consumeClick()) {
          e.preventDefault();
          return;
        }
        onActivate?.();
      }}
      role={onActivate ? "button" : undefined}
      {...handlers}
      style={{
        boxShadow:
          "0 0 14px rgba(74, 222, 128, 0.2), 0 8px 22px rgba(0,0,0,0.55)",
        ...style,
        ...dragStyle,
      }}
    >
      <button
        type="button"
        data-no-drag
        onClick={(e) => {
          // Don't let the dismiss bubble up into the body's activate.
          e.stopPropagation();
          onClose();
        }}
        aria-label="Remove overlay"
        className="absolute top-1 right-1 h-5 w-5 inline-flex items-center justify-center rounded-full text-ink-300 hover:text-white hover:bg-white/10 transition"
      >
        <X size={11} />
      </button>
      {face.img ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={face.img}
          alt=""
          aria-hidden
          className="shrink-0 rounded-lg object-cover bg-ink-900"
          style={{ width: 22, height: 22 }}
        />
      ) : (
        <div
          className="shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[13px]"
          style={{ width: 22, height: 22 }}
          aria-hidden
        >
          {face.emoji ?? "📌"}
        </div>
      )}
      <div className="min-w-0 flex flex-col leading-tight">
        <span className="min-w-0 truncate text-[11px] font-extrabold text-white">
          {item.label}
        </span>
        {item.sublabel && (
          <span className="min-w-0 truncate text-[9.5px] text-ink-300 mt-0.5">
            {item.sublabel}
          </span>
        )}
      </div>
    </div>
  );
}
