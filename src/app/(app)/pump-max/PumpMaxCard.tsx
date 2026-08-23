"use client";

// One full-bleed Pump.Max launch card. Designed to fill its parent's
// height inside a scroll-snap container, so a swipe-up jumps to the
// next launch like TikTok / Reels.
//
// State logic — driven by `launch.phase`:
//   • "presale" → only the meme art shows (no chart, no LIVE pill).
//                 The CTA is a BLUE "Contribute" button. A large blue
//                 percent pill (e.g. "71%") sits on the right edge of
//                 the title line so buyers see fill progress at a
//                 glance without needing the chart.
//   • "live"    → full-bleed candlestick chart overlays the meme art,
//                 LIVE pill renders top-left, and the CTA is a GREEN
//                 "Buy" button. The card now reads as an active
//                 trading surface.
//
// Visual stack (top → bottom, layer order):
//   1. Background <img> of the meme SVG (full-bleed, object-cover).
//   2. Dark gradient overlay so text always stays legible.
//   3. LIVE pill (top-left)  — only when phase === "live".
//   4. Per-card Rocket FAB (top-right) → opens Create.
//   5. Candlestick chart overlay (full-bleed, ~50% opacity) — only
//      when phase === "live".
//   6. Token title (with inline blue/green ticker, plus a percent
//      pill on the right edge for presale cards) + creator + desc.
//   7. Progress bar with "X / 60 SOL" + Contribute/Buy button.
//
// Tapping the bottom CTA opens `PumpMaxActionModal`. Modal state is
// local to the card so multiple cards in the snap-feed don't have
// to coordinate.

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pin, Rocket, TrendingUp, Users, Video } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { PUMP_MAX, type PumpMaxFeedEntry } from "@/lib/pump-max";
import { PumpMaxActionModal } from "./PumpMaxActionModal";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

interface Props {
  launch: PumpMaxFeedEntry;
  /** Host-only Pin toggle — when provided, the card renders a small
   *  Pin button in the top-right cluster (alongside the Rocket FAB).
   *  Undefined hides the button entirely (matches the existing
   *  "setX undefined → no host UI" contract used for tickers and
   *  collections). When `isPinned` is true the button shows the
   *  active style + "Pinned" label so the host can tap to unpin. */
  onTogglePin?: () => void;
  isPinned?: boolean;
  /** Host-only Overlay toggle — same shape as `onTogglePin`. When
   *  provided, the card renders a small Overlay button next to the
   *  Pin button. Active state shows "On video" so it reads as a
   *  toggle, not a one-shot. */
  onToggleOverlay?: () => void;
  isOverlaid?: boolean;
  /** Override for the Rocket FAB's tap behavior. When provided, the
   *  Rocket FAB calls this callback instead of navigating to
   *  `/pump-max?tab=create` — used by the live-room Presale drawer
   *  to open `CreatePresaleModal` over the room rather than nav
   *  the user out of the live session. The main `/pump-max` feed
   *  doesn't pass this, so its Rocket FAB still navigates as before. */
  onCreatePresale?: () => void;
  /** Internal context — when `true`, hides the Rocket FAB entirely.
   *  Kept as an optional escape hatch for surfaces that want neither
   *  the navigation NOR the modal flow. Defaults to `false` so the
   *  main feed AND the live-room drawer (which now passes
   *  `onCreatePresale`) both render the FAB. */
  hideRocketCta?: boolean;
}

export function PumpMaxCard({
  launch,
  onTogglePin,
  isPinned,
  onToggleOverlay,
  isOverlaid,
  onCreatePresale,
  hideRocketCta,
}: Props) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: cardSolUsd } = useSolUsd();
  const isLive = launch.phase === "live";
  // Real DB-backed launches carry their on-chain raise target
  // (PUMP_MAX graduates at 1000 SOL); fixtures fall back to the
  // demo economics constant.
  const maxRaiseSol = launch.graduationSol ?? PUMP_MAX.MAX_RAISE_SOL;
  const pct = Math.min(100, (launch.raisedSol / maxRaiseSol) * 100);
  // Bonding curve has filled — happens ahead of the data-layer
  // phase flip from "presale" → "live" (server-side flip lags the
  // last contribution by a few seconds). When this is true on a
  // presale-phase card, the CTA copy switches from "Contribute"
  // to "Trade" and a small "Bonding curve filled" ribbon banners
  // across the bottom block so buyers know the raise closed before
  // they tap through.
  const isFull = pct >= 100;
  // CTA copy resolution — three-state, matching what the user
  // sees in the live-feed life cycle:
  //   • presale + not full       → Contribute  (blue)
  //   • presale + full (transient → Trade       (still blue chrome
  //     state before phase flip)    so the visual lineage from the
  //                                 presale view is preserved)
  //   • live                     → Buy         (green)
  const ctaLabel = isLive ? "Buy" : isFull ? "Trade" : "Contribute";

  const [modalOpen, setModalOpen] = useState(false);

  // Procedurally generate a deterministic green line-chart path per
  // launch id so the shape stays stable across re-renders. Only used
  // in "live" phase — presale cards don't render the chart at all.
  const chartPath = useMemo(
    () => generateChartPath(launch.id, 56, 1000, 240),
    [launch.id]
  );

  return (
    <>
      <article
        // `snap-start` snaps each card to the top of the scroll
        // container; `snap-always` makes scrolling feel decisive.
        className="snap-start snap-always relative h-full w-full overflow-hidden bg-black"
      >
        {/* ─── Hero meme graphic — full-bleed ──────────────────────
            Real <img> (not a CSS background-image) so the inline SVG
            data URL renders predictably across browsers. The SVG is
            vector so it stays crisp at any resolution; object-cover
            keeps the focal point centered no matter the card height. */}
        <img
          src={launch.backgroundUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover"
          draggable={false}
        />

        {/* ─── Dark gradient overlays ──────────────────────────────
            Two stacked gradients so the meme art stays visible at
            the top while the text block at the bottom gets a
            dependable dark anchor for legibility:
              1. Soft top tint — barely there, just enough to keep
                 the LIVE pill + Rocket FAB readable on bright meme
                 art.
              2. Bottom darkness — anchored to the lower 55% of the
                 card so it starts right around the PFP / @handle
                 row and ramps aggressively to ~90% black by the
                 bottom edge. Rescues title + description + progress
                 legibility on saturated meme art. */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-transparent pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-[55%] bg-gradient-to-b from-transparent via-black/70 to-black/90 pointer-events-none" />

        {/* ─── Live line chart overlay (live phase only) ──────────
            Full-bleed — no horizontal padding, the chart spans
            edge to edge. Centered vertically so it overlays the
            middle band of the meme art without colliding with the
            LIVE / stats pills at the top or the title block at the
            bottom. preserveAspectRatio="none" lets the line stretch
            with the container, matching how a real chart widget
            scales as the card resizes. Green stroke + green area
            fill ties it to the green Buy CTA. */}
        {isLive && (
          <div
            className="absolute inset-x-0 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden
          >
            <svg
              viewBox="0 0 1000 240"
              preserveAspectRatio="none"
              className="w-full h-56 lg:h-72 opacity-55"
            >
              <defs>
                <linearGradient
                  id={`chart-fill-${launch.id}`}
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#22c55e" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#22c55e" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Soft area fill under the line for depth */}
              <path
                d={`${chartPath} L 1000 240 L 0 240 Z`}
                fill={`url(#chart-fill-${launch.id})`}
              />
              {/* Crisp green line on top */}
              <path
                d={chartPath}
                fill="none"
                stroke="#4ade80"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        )}

        {/* ─── Top-left chrome stack — live cards only ────────────
            LIVE pill, then directly below it the market-stats pill
            (current cap + ATH + 24h % change). One absolute wrapper
            so the two pills always stay aligned to the same left
            edge regardless of the stats pill's content width. */}
        {isLive && (
          <div className="absolute z-10 top-3 left-3 lg:top-4 lg:left-4 flex flex-col items-start gap-2 max-w-[calc(100%-5.5rem)]">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-[11px] font-bold tracking-wider"
              title="Live launch"
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                style={{
                  boxShadow:
                    "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                }}
              />
              LIVE
            </span>

            {launch.liveStats && (
              <LiveStatsPill stats={launch.liveStats} />
            )}
          </div>
        )}

        {/* (Percent pill removed entirely — the user noted it
            was redundant since the same percentage shows up in
            the bottom block's progress bar caption. Removing it
            also eliminates the last visible <span> from the
            top-right area of the card, making absolutely sure
            it can't intercept Pin/Overlay clicks.) */}

        {/* ─── Top-right action cluster ───────────────────────────
            One absolute wrapper holding all three top-right
            controls in a single vertical-centered row:
              1. Pin toggle    (host-only — inactive when no
                                handler is wired)
              2. Overlay toggle (host-only — same gating)
              3. Rocket FAB    (everyone — opens Create Presale
                                via callback OR navigates)
            Pin / Overlay sit to the LEFT of the Rocket so the
            heavy 56px green FAB anchors the cluster on the right
            edge while the lighter 28px host pills float alongside
            it. `items-center` keeps the height delta from looking
            misaligned (the Rocket dominates vertically and the
            pills register as adjacent labels rather than a
            stacked toolbar). `gap-2` separates them just enough
            to read as three distinct controls.
            Pin / Overlay rendering only when the parent has wired
            a handler — matches the existing "setX undefined →
            no host UI" contract. Rocket rendering gated on
            `hideRocketCta` so the optional escape hatch still
            works for surfaces that want neither a navigation
            target nor a modal callback. */}
        <div
          className="absolute z-20 top-3 right-3 lg:top-4 lg:right-4 flex items-center gap-2"
          style={{ marginRight: "env(safe-area-inset-right)" }}
        >
          {/* Pin / Overlay — icon-only square buttons. Compact
              footprint (h-9 w-9 each) so the cluster doesn't
              overhang on narrow drawer cards. Strong color
              identity per button (blue = Pin, purple = Overlay)
              keeps them readable without text labels; native
              `title` tooltips provide hover discoverability on
              desktop. Both states use SOLID backgrounds (no
              translucent layering) so the buttons stay sharply
              visible against bright meme art. Active states
              (`isPinned` / `isOverlaid`) flip from outlined to
              filled with a soft outer glow so the toggle state
              reads at a glance. */}
          {/* Pin / Overlay — rounded rectangles matching the
              live-room's yellow tab buttons (h-9 + rounded-xl +
              border-2 border-black + bold tracking + colored
              translucent fill). Same silhouette family as the
              drawer tabs so the cluster reads as part of the
              shipped UI rather than a separate gadget. Pin is
              blue, Overlay is purple. Active state ramps the fill
              opacity from 30 → 70 so the toggle is obvious.
              Icon + label format keeps the action self-explanatory
              even without hover tooltips. */}
          {/* Icon-ONLY square buttons. h-10 w-10 with the icon
              centered; NO text node, NO span, NO inner children
              that could intercept the hit test. The previous
              `h-9 px-3 + icon + text` shape had a flex layout
              with multiple children that the user reported as
              swallowing taps. With a single SVG child, every
              pixel of the button's bounding box is a click
              target on the button itself.
              `e.preventDefault()` added (Rocket button has it
              and Rocket works — matching the working pattern). */}
          {onTogglePin && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onTogglePin();
              }}
              aria-label={isPinned ? "Unpin from live room" : "Pin to live room"}
              aria-pressed={isPinned}
              title={isPinned ? "Unpin" : "Pin to live room"}
              className={
                "shrink-0 h-10 w-10 rounded-full border-2 inline-flex items-center justify-center transition active:scale-95 touch-manipulation " +
                (isPinned
                  ? "bg-blue-500 border-blue-200 text-white"
                  : "bg-blue-400/30 border-blue-200 text-blue-50 hover:bg-blue-400/55 active:bg-blue-400/70")
              }
              style={{
                boxShadow: isPinned
                  ? "0 0 14px rgba(59, 130, 246, 0.7), 0 0 28px rgba(59, 130, 246, 0.4)"
                  : "0 0 8px rgba(59, 130, 246, 0.45)",
              }}
            >
              <Pin size={16} strokeWidth={2.5} aria-hidden />
            </button>
          )}
          {onToggleOverlay && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleOverlay();
              }}
              aria-label={
                isOverlaid ? "Remove from video overlay" : "Show on video overlay"
              }
              aria-pressed={isOverlaid}
              title={isOverlaid ? "Remove from overlay" : "Show on video"}
              className={
                "shrink-0 h-10 w-10 rounded-full border-2 inline-flex items-center justify-center transition active:scale-95 touch-manipulation " +
                (isOverlaid
                  ? "bg-purple-500 border-purple-200 text-white"
                  : "bg-purple-400/30 border-purple-200 text-purple-50 hover:bg-purple-400/55 active:bg-purple-400/70")
              }
              style={{
                boxShadow: isOverlaid
                  ? "0 0 14px rgba(168, 85, 247, 0.7), 0 0 28px rgba(168, 85, 247, 0.4)"
                  : "0 0 8px rgba(168, 85, 247, 0.45)",
              }}
            >
              <Video size={16} strokeWidth={2.5} aria-hidden />
            </button>
          )}
          {/* (Percent pill USED to live here, in the cluster
              between Overlay and Rocket. Moved OUT — it was a
              flex sibling that intercepted taps meant for the
              Pin/Overlay buttons. `pointer-events-none` should
              have fixed it but the user's build kept reporting
              the SPAN as the click target, suggesting a Tailwind
              class extraction edge case. Moving the pill to a
              separate absolute-positioned slot at top-LEFT
              eliminates the conflict entirely — Pin/Overlay are
              now the only flex siblings in the cluster row.) */}

          {/* Rocket FAB — same chrome and sizing as the original
              top-right placement (h-14 w-14 rounded-2xl green).
              Branches on whether the parent passed a callback:
                • `onCreatePresale` provided (live-room Presale
                  drawer) → render a <button> that fires the
                  callback. Stops propagation so the card body's
                  onClick (when wrapped) doesn't also fire.
                • No callback (main /pump-max feed) → render a
                  <Link> to /pump-max?tab=create, preserving the
                  legacy navigation behavior so nothing on the
                  main feed regresses.
              `hideRocketCta` short-circuits both paths for any
              surface that wants the FAB suppressed entirely. */}
          {!hideRocketCta &&
            (onCreatePresale ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onCreatePresale();
                }}
                aria-label="Create a Pump.Max launch"
                className="h-14 w-14 rounded-2xl bg-green-500 hover:bg-green-400 active:bg-green-600 text-white inline-flex items-center justify-center transition"
                style={{
                  boxShadow:
                    "0 0 20px rgba(34, 197, 94, 0.6), 0 0 40px rgba(34, 197, 94, 0.28)",
                }}
              >
                <Rocket size={26} strokeWidth={2.5} aria-hidden />
              </button>
            ) : (
              <Link
                href="/pump-max?tab=create"
                aria-label="Create a Pump.Max launch"
                className="h-14 w-14 rounded-2xl bg-green-500 hover:bg-green-400 active:bg-green-600 text-white inline-flex items-center justify-center transition"
                style={{
                  boxShadow:
                    "0 0 20px rgba(34, 197, 94, 0.6), 0 0 40px rgba(34, 197, 94, 0.28)",
                }}
              >
                <Rocket size={26} strokeWidth={2.5} aria-hidden />
              </Link>
            ))}
        </div>

        {/* ─── Bottom block — title, creator, progress, CTA ──────── */}
        <div className="absolute inset-x-0 bottom-0 z-10 p-4 lg:p-5 space-y-3">
          {/* Creator chip */}
          <div className="flex items-center gap-2">
            <Avatar
              src={launch.creator.avatarUrl}
              alt={launch.creator.username}
              size={28}
              className="ring-2 ring-black"
            />
            <span className="text-xs font-semibold text-white drop-shadow">
              @{launch.creator.username}
            </span>
          </div>

          {/* Title row — full width to the title now that the
              percent pill has moved to its own top-LEFT slot
              (see absolute pill outside this block). `min-w-0`
              keeps long names truncating gracefully instead of
              pushing past the card edge. */}
          <div className="flex items-center gap-3">
            <h2 className="min-w-0 text-2xl lg:text-3xl font-extrabold text-white leading-tight drop-shadow">
              {launch.name}{" "}
              <span
                className={
                  "tracking-wide " +
                  (isLive ? "text-green-300" : "text-blue-300")
                }
              >
                ${launch.ticker.toUpperCase()}
              </span>
            </h2>
          </div>

          {/* Description */}
          <p className="text-sm text-ink-100/90 mt-1 line-clamp-2 max-w-prose drop-shadow">
            {launch.description}
          </p>

          {/* Raise progress */}
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-white mb-1.5">
              <span className="tabular-nums">
                {cardSolUsd != null
                  ? `$${Math.round(launch.raisedSol * cardSolUsd).toLocaleString()} / $${Math.round(maxRaiseSol * cardSolUsd).toLocaleString()}`
                  : "— / —"}
              </span>
              <span className="inline-flex items-center gap-1 text-ink-200">
                <Users size={11} />
                <span className="tabular-nums">
                  {launch.buyers.toLocaleString()}
                </span>
                <span className="text-ink-300">buyers</span>
              </span>
            </div>
            <div className="h-2 rounded-full bg-white/15 overflow-hidden">
              <div
                className={
                  "h-full rounded-full transition-[width] duration-500 " +
                  (isLive
                    ? "bg-gradient-to-r from-green-400 to-green-500"
                    : "bg-gradient-to-r from-blue-400 to-blue-500")
                }
                style={{
                  width: `${pct}%`,
                  boxShadow: isLive
                    ? "0 0 8px rgba(34, 197, 94, 0.6), 0 0 14px rgba(34, 197, 94, 0.3)"
                    : "0 0 8px rgba(59, 130, 246, 0.6), 0 0 14px rgba(59, 130, 246, 0.3)",
                }}
              />
            </div>
            <div className="flex items-center justify-between mt-1.5 text-[10px] uppercase tracking-wider text-ink-300 font-bold">
              <span>{pct.toFixed(1)}% filled</span>
              <span className="inline-flex items-center gap-1">
                <TrendingUp
                  size={11}
                  className={isLive ? "text-green-300" : "text-blue-300"}
                />
                {cardSolUsd != null
                  ? `$${Math.round((maxRaiseSol - launch.raisedSol) * cardSolUsd).toLocaleString()}`
                  : "—"}{" "}
                left
              </span>
            </div>
          </div>

          {/* Bonding-curve-filled ribbon — only renders when a
              presale-phase card has hit 100% raise but the data
              layer hasn't yet flipped the phase to "live". Sits
              just above the CTA so the audience knows the raise
              closed before they tap "Trade". Kept compact (h-7)
              so the rest of the bottom block doesn't reflow. */}
          {!isLive && isFull && (
            <div
              className="rounded-full bg-blue-500/25 border border-blue-300/60 inline-flex items-center justify-center gap-1.5 h-7 px-3 text-[10px] uppercase tracking-widest font-extrabold text-blue-100 self-start"
              style={{
                boxShadow:
                  "0 0 10px rgba(59, 130, 246, 0.45), inset 0 0 8px rgba(96, 165, 250, 0.18)",
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-blue-300" aria-hidden />
              Bonding curve filled
            </div>
          )}

          {/* Phase + fill-aware CTA — opens the action modal.
              Three visual states share the same h-14 silhouette:
                • presale + not full → blue, label "Contribute"
                • presale + full     → blue, label "Trade"
                  (lineage from presale; the phase-flip to live
                  happens server-side a few seconds later)
                • live               → green, label "Buy" */}
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className={
              "w-full h-14 rounded-2xl text-white font-extrabold text-base tracking-wide transition flex items-center justify-center gap-2 " +
              (isLive
                ? "bg-green-500 hover:bg-green-400 active:bg-green-600"
                : "bg-blue-500 hover:bg-blue-400 active:bg-blue-600")
            }
            style={{
              boxShadow: isLive
                ? "0 0 20px rgba(34, 197, 94, 0.55), 0 0 40px rgba(34, 197, 94, 0.25)"
                : "0 0 20px rgba(59, 130, 246, 0.55), 0 0 40px rgba(59, 130, 246, 0.25)",
            }}
          >
            {ctaLabel}
          </button>
          <div className="text-center text-[11px] text-ink-300 font-semibold">
            {isLive
              ? "Tap to open the buy panel"
              : isFull
                ? "Curve filled — tap to trade"
                : cardSolUsd != null
                  ? `Max $${Math.round(PUMP_MAX.MAX_BUY_PER_USER_SOL * cardSolUsd).toLocaleString()} per wallet`
                  : "Per-wallet cap applies"}
          </div>
        </div>
      </article>

      <PumpMaxActionModal
        launch={launch}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
      />
    </>
  );
}

/* ── Live stats pill ───────────────────────────────────────────────
   Single rounded-rectangle pill rendered just below the LIVE chip on
   live cards. Two columns:
     • Left (stacked): big green Market Cap on top, smaller "ATH $X"
       line directly underneath.
     • Right: 24h % change, green if positive / red if negative,
       prefixed with the appropriate sign. */
function LiveStatsPill({
  stats,
}: {
  stats: NonNullable<PumpMaxFeedEntry["liveStats"]>;
}) {
  const up = stats.change24hPct >= 0;
  return (
    <div
      className="
        inline-flex items-center gap-3
        rounded-2xl
        bg-black/60 backdrop-blur-md
        border border-white/15
        pl-3 pr-3.5 py-2
        max-w-full
      "
      style={{
        boxShadow: "0 4px 14px rgba(0, 0, 0, 0.35)",
      }}
      title="Market stats"
    >
      <div className="flex flex-col leading-tight">
        <span
          className="text-base lg:text-lg font-extrabold text-green-400 tabular-nums tracking-tight"
          style={{ textShadow: "0 0 8px rgba(74, 222, 128, 0.35)" }}
        >
          {formatUsdCompact(stats.marketCapUsd)}
        </span>
        <span className="text-[10px] font-semibold text-ink-300 tabular-nums uppercase tracking-wider mt-0.5">
          ATH {formatUsdCompact(stats.athUsd)}
        </span>
      </div>
      <span
        className={
          "shrink-0 text-sm lg:text-base font-extrabold tabular-nums tracking-tight " +
          (up ? "text-green-400" : "text-red-400")
        }
        style={{
          textShadow: up
            ? "0 0 6px rgba(74, 222, 128, 0.35)"
            : "0 0 6px rgba(248, 113, 113, 0.35)",
        }}
      >
        {up ? "+" : ""}
        {stats.change24hPct.toFixed(1)}%
      </span>
    </div>
  );
}

/**
 * Format a USD number into a compact "$2.84M" / "$412K" style string.
 * Two significant decimals at the M/B boundary; one at K. Matches the
 * pump.fun / dexscreener convention.
 */
function formatUsdCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    return `$${(n / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `$${(n / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `$${(n / 1_000).toFixed(1)}K`;
  }
  return `$${n.toFixed(0)}`;
}

/* ── Procedural chart path generator ──────────────────────────────
   Deterministic hash → smooth-ish polyline that trends up-and-to-the-
   right with controlled noise. Pure presentational placeholder — when
   we wire real OHLC data we'll swap this for a recharts/light-weight
   line chart fed by the launchpad indexer. */
function generateChartPath(
  seed: string,
  points: number,
  width: number,
  height: number
): string {
  // Tiny seedable PRNG (xorshift32-ish). Stable per launch id so the
  // chart shape doesn't reshuffle on every render.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0xffffffff;
  };

  const margin = 14;
  const usable = height - margin * 2;
  let y = height * 0.78; // start low so the line has room to climb
  const trendStep = (usable * 0.6) / points; // total upward drift across the card
  let path = `M 0 ${y.toFixed(1)}`;

  for (let i = 1; i <= points; i++) {
    const x = (i / points) * width;
    // Negative because SVG y grows downward — "up" on a chart = smaller y.
    const trend = -trendStep;
    const noise = (rand() - 0.5) * (usable * 0.2);
    y = clamp(y + trend + noise, margin, height - margin);
    path += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

function clamp(n: number, min: number, max: number) {
  return n < min ? min : n > max ? max : n;
}
