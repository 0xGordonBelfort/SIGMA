"use client";

// PinnedPredictionOverlay — draggable bubble that shows the most-
// recently pinned PredictionMarket on top of the live-room video /
// audio surface. Mirrors the existing pinned-presale overlay's
// chrome (rounded-2xl, border-2, bg-black/75, dual full/min mode)
// so the family of pinned overlays reads as one component pattern;
// the only theme differentiation is the accent color (green for
// predictions vs. blue for presales).
//
// Drag behavior is shared with every other in-room overlay through
// `useDraggableOverlay` — same persistence (localStorage), same
// pointer-capture-on-threshold semantics, same "just dragged" flag
// to suppress the inner click. The hook is exported from
// MobileLiveLayout where the rest of the overlay zoo lives.
//
// Full vs. minimized:
//   • Full (default) — image strip on the left, question + Yes/No
//     percentages on the right, action row at the bottom (sparkline
//     hint + Minimize + ✕). Reads as a banner overlay sitting at
//     the top of the live area.
//   • Minimized — tiny pill in the top-right corner: just the
//     sparkline + Yes price + a tap target to expand. Tap on the
//     pill restores the full overlay; the ✕ on the full overlay
//     dismisses (unpins).
//
// One-at-a-time policy: the AudioSpaceLayout state holds a list of
// pinned markets so the user's pin order is preserved (front-of-
// list = most recent), but visually we only render index 0. The
// "close" button removes index 0 from the list, which surfaces
// whatever the user had pinned before. This matches how presale's
// `overlayPresale` is a singular slot fed by a multi-item pinned
// list.

import { useMemo, useState } from "react";
import { Minimize2, Maximize2, Pin, TrendingUp, X } from "lucide-react";
import type { LivePredictionCardData } from "./LivePredictionCard";
import { useDraggableOverlay } from "@/components/stream/MobileLiveLayout";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";

export interface PinnedPredictionOverlayProps {
  market: LivePredictionCardData;
  /** Tap on the X — removes this market from the pinned list. */
  onUnpin: (marketId: string) => void;
  /** Optional — tap on the full overlay's body (excluding chrome
   *  buttons) navigates somewhere. Wired to the future detail page
   *  once that ships; for v1 the parent can pass a no-op. */
  onOpen?: (marketId: string) => void;
}

export function PinnedPredictionOverlay({
  market,
  onUnpin,
  onOpen,
}: PinnedPredictionOverlayProps) {
  // Each mode (full + min) gets its own drag offset key so the
  // user's preferred resting place for the pill doesn't carry over
  // to the banner-sized overlay. Same convention as
  // `overlay-presale-full-pos` / `overlay-presale-min-pos`.
  const fullDrag = useDraggableOverlay("overlay-prediction-full-pos");
  const minDrag = useDraggableOverlay("overlay-prediction-min-pos");

  const [minimized, setMinimized] = useState(false);

  const [yes, no] = market.outcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);

  // Same deterministic sparkline as the LivePredictionCard so the
  // overlay reads as the same market across surfaces — with the
  // viewer's demo switch on. Off, the market's REAL price snapshots
  // (first series), or a flat line at the YES price when it has none:
  // never an invented history. Smaller viewBox here since the pill /
  // banner is much shorter than the full card.
  const demo = useDemoMode();
  const chartPath = useMemo(
    () =>
      demo
        ? generateSparkline(market.id, 28, 1000, 80)
        : realSparkline(
            (market.chartSeries?.[0]?.points ?? []).map((p) => Number(p.price)),
            Number(yes?.currentPrice),
            1000,
            80
          ),
    [demo, market.id, market.chartSeries, yes?.currentPrice]
  );

  /* ── Minimized variant — tiny pill, top-right ─────────────── */
  if (minimized) {
    return (
      <div
        // top-11 right-3 clears the chart overlay's close X at
        // top-2 right-2 — same anchor the presale min pill uses.
        // The drag offset translates from this base position.
        className="absolute z-[37] top-11 right-3 pointer-events-auto"
        role="region"
        aria-label="Pinned prediction (minimized) — drag to reposition"
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: `translate(${minDrag.offset.x}px, ${minDrag.offset.y}px)`,
          touchAction: "none",
          cursor: "grab",
        }}
        {...minDrag.pointerHandlers}
      >
        <button
          type="button"
          onClick={(e) => {
            // Bail on click-after-drag — same pattern presale uses.
            if (minDrag.wasJustDragged()) return;
            e.stopPropagation();
            setMinimized(false);
          }}
          aria-label="Expand pinned prediction overlay"
          title="Expand pinned prediction"
          className="relative inline-flex items-center gap-1.5 rounded-full border-2 border-green-400/70 bg-black/75 pl-1.5 pr-2 py-1 transition active:scale-[0.97] touch-manipulation"
          style={{
            boxShadow:
              "0 0 10px rgba(74, 222, 128, 0.30), 0 4px 14px rgba(0, 0, 0, 0.5)",
          }}
        >
          {/* Sparkline — tiny inline SVG matching the full overlay's
              palette. Width set in px so the pill's intrinsic size
              doesn't collapse when there's no image. */}
          <svg
            viewBox="0 0 1000 80"
            preserveAspectRatio="none"
            className="h-3 w-10 shrink-0"
            aria-hidden
          >
            <path
              d={chartPath}
              fill="none"
              stroke="#4ade80"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span className="text-[11px] font-extrabold text-green-200 tabular-nums leading-none">
            Yes {yesPct}%
          </span>
        </button>
      </div>
    );
  }

  /* ── Full variant — top-center banner overlay ─────────────── */
  return (
    <div
      className="absolute z-[37] top-3 inset-x-0 mx-auto w-[80%] pointer-events-auto"
      role="region"
      aria-label="Pinned prediction overlay — drag to reposition"
      onClick={(e) => e.stopPropagation()}
      style={{
        transform: `translate(${fullDrag.offset.x}px, ${fullDrag.offset.y}px)`,
        touchAction: "none",
        cursor: "grab",
      }}
      {...fullDrag.pointerHandlers}
    >
      <div
        className="relative w-full rounded-2xl overflow-hidden border-2 border-green-400/70 bg-black/75 p-3"
        style={{
          boxShadow:
            "0 0 14px rgba(74, 222, 128, 0.30), 0 8px 22px rgba(0, 0, 0, 0.55)",
        }}
      >
        {/* Header strip — same cadence as the pinned-presale chip
            (Pin icon, all-caps tag, separator, normal-case sub-
            description). pr-20 reserves space for the corner
            buttons (Minimize + ✕). */}
        <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-green-300 uppercase tracking-widest font-bold pr-20">
          <Pin size={10} className="text-green-300" />
          Pinned prediction
          <span className="text-ink-600">·</span>
          <span className="text-ink-400 normal-case tracking-normal font-semibold truncate">
            tap to view
          </span>
        </div>

        {/* Body — tappable surface. Stops propagation so the parent
            wrapper's drag/click doesn't fire when the user taps the
            content. */}
        <button
          type="button"
          onClick={(e) => {
            if (fullDrag.wasJustDragged()) return;
            e.stopPropagation();
            onOpen?.(market.id);
          }}
          className="flex items-center gap-2.5 w-full text-left transition active:scale-[0.99] touch-manipulation"
        >
          {/* Image thumbnail — falls back to a green icon tile when
              imageUrl is null so the layout doesn't collapse. */}
          <div className="shrink-0 h-12 w-12 rounded-xl overflow-hidden border border-green-400/40 bg-ink-950 flex items-center justify-center">
            {market.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={market.imageUrl}
                alt=""
                aria-hidden
                className="w-full h-full object-cover"
                draggable={false}
              />
            ) : (
              <TrendingUp size={20} className="text-green-400/55" />
            )}
          </div>

          {/* Question + outcome chips — pr-9 keeps text out from
              under the corner button column. */}
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-extrabold text-white leading-snug line-clamp-2 mb-1 pr-9">
              {market.question}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-md bg-green-500/15 border border-green-500/45 px-1.5 py-0.5 text-green-200">
                Yes {yesPct}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 border border-red-500/45 px-1.5 py-0.5 text-red-200">
                No {noPct}%
              </span>
            </div>
          </div>
        </button>

        {/* Sparkline — a thin strip across the bottom inside the
            overlay's content area. Matches the green palette /
            opacity tier of the full card's chart. */}
        <div className="mt-2" aria-hidden>
          <svg
            viewBox="0 0 1000 80"
            preserveAspectRatio="none"
            className="w-full h-5 opacity-65"
          >
            <defs>
              <linearGradient
                id={`pinned-pred-fill-${market.id}`}
                x1="0"
                x2="0"
                y1="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="#22c55e"
                  stopOpacity="0.45"
                />
                <stop
                  offset="100%"
                  stopColor="#22c55e"
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path
              d={`${chartPath} L 1000 80 L 0 80 Z`}
              fill={`url(#pinned-pred-fill-${market.id})`}
            />
            <path
              d={chartPath}
              fill="none"
              stroke="#4ade80"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>

        {/* Corner buttons — Minimize and Unpin. Sit absolute over
            the top-right corner so they're reachable without
            crowding the header text. stopPropagation on both so
            the parent's drag/tap doesn't capture them. */}
        <div className="absolute top-2 right-2 flex items-center gap-1">
          <CornerButton
            label="Minimize pinned prediction"
            onClick={() => setMinimized(true)}
            icon={<Minimize2 size={11} />}
          />
          <CornerButton
            label="Unpin prediction"
            onClick={() => onUnpin(market.id)}
            icon={<X size={11} />}
            tone="danger"
          />
        </div>
      </div>
    </div>
  );
}

/* ── CornerButton — local helper ───────────────────────────── */

function CornerButton({
  label,
  onClick,
  icon,
  tone = "neutral",
}: {
  label: string;
  onClick: () => void;
  icon: React.ReactNode;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={label}
      title={label}
      className={cn(
        "h-6 w-6 rounded-full inline-flex items-center justify-center border transition",
        tone === "danger"
          ? "bg-red-500/15 border-red-400/50 text-red-200 hover:bg-red-500/30"
          : "bg-black/70 border-white/25 text-white/85 hover:bg-black/90"
      )}
    >
      {icon}
    </button>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function pricePct(price?: string): number {
  if (!price) return 0;
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

/** The real-data sparkline: the snapshot prices (0..1) spread evenly
 *  across the canvas, inside the same 18–82% band the seeded walk keeps
 *  to. Under two points it is a flat line at `current`, and when even
 *  that is unknown, a flat line at mid-height with nothing implied. */
function realSparkline(
  prices: number[],
  current: number,
  width: number,
  height: number
): string {
  const yFor = (p: number) =>
    height * (0.18 + 0.64 * (1 - Math.max(0, Math.min(1, p))));
  const clean = prices.filter((p) => Number.isFinite(p));
  if (clean.length < 2) {
    const y = (Number.isFinite(current) ? yFor(current) : height / 2).toFixed(1);
    return `M 0 ${y} L ${width} ${y}`;
  }
  return clean
    .map((p, i) => {
      const x = (i / (clean.length - 1)) * width;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${yFor(p).toFixed(1)}`;
    })
    .join(" ");
}

/** Same deterministic sparkline shape as LivePredictionCard's, scaled
 *  down for the overlay's smaller canvas. Seeded by market id so the
 *  chart matches across the card and the overlay for any given market. */
function generateSparkline(
  seed: string,
  points: number,
  width: number,
  height: number
): string {
  let s = 0;
  for (let i = 0; i < seed.length; i++) {
    s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  let y = height * 0.6;
  const out: string[] = [];
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * width;
    y += (rand() - 0.48) * (height * 0.08);
    y = Math.max(height * 0.18, Math.min(height * 0.82, y));
    out.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return out.join(" ");
}
