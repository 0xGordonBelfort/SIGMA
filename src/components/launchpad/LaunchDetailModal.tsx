"use client";

// LaunchDetailModal — full launch detail in the same unified
// modal shell ExpandedMarketModal + LaunchCreateModal +
// DesktopLiveRoomModal share. Opened by clicking the Maximize2
// button in the right rail's pinned-launch header.
//
// Container chrome mirrors DesktopLiveRoomModal (per the canonical
// pattern adopted across the app):
//   - rounded-3xl, border-ink-600, bg-black, overflow-hidden
//   - transform + contain + isolation containment so future
//     fixed-positioned descendants stay scoped to the frame
//   - z-[120] backdrop, z-[140] floating close button
//   - sigma-green ring boxShadow
//
// Width cap matches LaunchCreateModal (920px on lg+) — the
// expanded view is a creation-cousin of the modal that opens
// from the page chrome, and a phone-shaped 520px container felt
// cramped for the full chart + chat stack.
//
// Layout inside the frame (vertical):
//   1. Header — emoji + name + ticker + Unpin/close + the same
//      financial summary the right-rail pinned section shows
//      (price + 24h chip OR curve fill bar for presales).
//   2. Big chart — LaunchMiniChart at ~240px (vs 90px in the rail).
//   3. ActionPanel (Trade / Contribute) — bigger version with
//      same SOL input + quick picks the right rail uses.
//   4. MarketChatNewsPanel — anchored at the bottom in its own
//      scroll region so the compose input stays in reach.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Eye, Flame, Mic, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { MarketChatNewsPanel } from "@/components/prediction-markets/MarketChatNewsPanel";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { useSigma } from "@/lib/solana/useSigma";
import { LaunchMiniChart } from "./LaunchMiniChart";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchDetailModalProps {
  open: boolean;
  onClose: () => void;
  launch: FakeSigmaLaunch | null;
}

export function LaunchDetailModal({
  open,
  onClose,
  launch,
}: LaunchDetailModalProps) {
  // ESC-to-close + body scroll-lock — same lifecycle every
  // modal in this codebase uses.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  // Portal mount (same rationale as LaunchCreateModal) — escapes
  // the launchpad page's sticky-header stacking context so the
  // modal always lands above page chrome.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Studio-bridge state.
  // - `goLiveMenuOpen`: when the creator (and no active live)
  //   taps the video button in the header, a small dropdown
  //   appears asking whether to Start Live Video / Audio.
  const [goLiveMenuOpen, setGoLiveMenuOpen] = useState(false);
  // Auto-close the dropdown when the modal closes.
  useEffect(() => {
    if (!open) setGoLiveMenuOpen(false);
  }, [open]);
  const router = useRouter();
  const sigma = useSigma();

  if (!open || !launch || !mounted) return null;

  // Creator-detection — only the wallet that minted the token
  // gets the Start-Live-Video / Audio dropdown. Falsy when the
  // viewer isn't signed in, when the token has no recorded
  // creatorWallet, or when the addresses don't match.
  const isCreator = Boolean(
    sigma.walletAddress &&
      launch.creatorWallet &&
      sigma.walletAddress === launch.creatorWallet
  );

  // Studio-bridge navigation — the live studio reads these
  // query params on mount to pre-pin the linked token without
  // any extra user action:
  //
  //   pinToken=<mint>     → drives setPinnedTickers /
  //                         setOverlayTicker in the live room
  //   mode=video|audio    → drives the initial viewMode
  //                         (omitted = the existing space's
  //                          current mode wins; only set when
  //                          the creator is STARTING a new space
  //                          from the dropdown below)
  //
  // The live studio's URL-param reader is the missing wire that
  // completes the bridge; see /streams page integration for the
  // counterpart (out of scope for this modal).
  function openLiveStudio(mode?: "video" | "audio") {
    if (!launch) return;
    const params = new URLSearchParams();
    params.set("pinToken", launch.mint);
    if (mode) params.set("mode", mode);
    router.push(`/streams?${params.toString()}`);
    onClose();
  }

  function handleVideoButtonClick() {
    if (!launch) return;
    if (launch.isLive) {
      // Anyone tapping a live token's video button jumps
      // straight into the existing space.
      openLiveStudio();
    } else if (isCreator) {
      // Creator with no active session → show the start menu.
      setGoLiveMenuOpen((v) => !v);
    }
    // Non-creator, non-live: button renders disabled and is
    // a no-op (button's `disabled` attribute prevents this
    // handler from firing anyway).
  }

  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;
  const chatMarket = launchToPredictionShape(launch);

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="launch-detail-title"
    >
      {/* Backdrop — exact same chrome as LaunchCreateModal +
          DesktopLiveRoomModal. */}
      <button
        type="button"
        aria-label="Close launch detail"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Pair wrapper — centers the MAIN modal + the COMPANION
          side panel together as a side-by-side pair. The two
          frames are siblings (not nested) so they read as two
          separate floating UI elements with a gap between them.
          On screens below lg the companion is hidden and the
          main modal centers on its own. */}
      <div className="relative flex items-stretch justify-center gap-3 max-w-full">

      {/* Frame — matches the live audio space modal envelope:
          520px wide × 920px tall phone-shape. Keeps the
          expanded token view visually consistent with the
          DesktopLiveRoomModal so every primary modal in the
          app reads as one system. */}
      <div
        className="relative shrink-0 rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
        style={{
          // Explicit width so the flex parent can't squeeze it.
          // ~2× the 320px right-column companion = 640px.
          // Height matches the companion exactly so the pair
          // sits flush top + bottom.
          width: 640,
          height: "min(920px, 96vh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Top-right controls — Studio-bridge video button on
            the LEFT, X close on the RIGHT. The video button:
              • Renders for every viewer on a live token, with a
                subtle green pulsating ring (same `max-status-
                pulse` keyframe the Max AI status dot uses).
              • Renders for the token's creator when there's no
                active live session — clicking pops a small
                dropdown with Start Live Video / Audio.
              • Renders disabled for non-creator, non-live so
                the chrome stays consistent across surfaces.
            All three states keep the X close button identical. */}
        <div className="absolute top-3 right-3 z-[140] flex items-center gap-2">
          <StudioBridgeButton
            isLive={!!launch.isLive}
            isCreator={isCreator}
            menuOpen={goLiveMenuOpen}
            onMenuToggle={handleVideoButtonClick}
            onMenuClose={() => setGoLiveMenuOpen(false)}
            onStartVideo={() => {
              setGoLiveMenuOpen(false);
              openLiveStudio("video");
            }}
            onStartAudio={() => {
              setGoLiveMenuOpen(false);
              openLiveStudio("audio");
            }}
          />
          <button
            type="button"
            aria-label="Close launch detail"
            onClick={onClose}
            className="h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Header — compact two-row, three-column layout:
              Row 1: [avatar] [name $TICKER]        [BIG MC]   [ATH chip]
              Row 2:          [by @creator]         [%·hold]   [progress bar]
            BIG MC sits on the same eyeline as the avatar +
            name; percentage + holders drop to row 2 under MC;
            ATH chip + progress bar stay anchored to the right.
            Header collapses to ~60-70px (vs the prior ~120px
            two-block layout) so the video / chart / trade
            panel / engagement footer all fit below without
            anything getting cut off. */}
        <CompactDetailHeader launch={launch} isPresale={isPresale} up={up} />

        {/* Main content stack — metric strip (MC · holders · Δ%)
            directly above the video → video (if live) → ATH bar
            → chart. Swap + engagement footer moved out to the
            companion side panel beside this modal. */}
        {!isPresale && (
          <div className="shrink-0 px-4 pt-2">
            <MetricStrip launch={launch} up={up} />
          </div>
        )}
        {launch.isLive && (
          <div className="shrink-0 px-4 pt-2 pb-1">
            <LiveVideoPreview
              imageUrl={launch.imageUrl}
              ticker={launch.ticker}
              creator={launch.creator}
            />
          </div>
        )}
        {/* ATH bar — compact single-line row between video and
            chart. Only renders for live (non-presale) tokens. */}
        {!isPresale && (
          <div className="shrink-0 px-4 pt-1 pb-1">
            <AthBar launch={launch} />
          </div>
        )}
        <div className="shrink-0 px-4 pt-1 pb-2">
          {/* Chart wrapper — `relative` so the MC + Volume
              overlay can sit absolutely at the top-left of the
              chart canvas. The overlay reads as a chart label
              (Birdeye / TradingView pattern) and is
              `pointer-events-none` so it never blocks tooltip
              or zoom interactions on the chart underneath. */}
          <div className="relative">
            <LaunchMiniChart
              mint={launch.mint}
              height={280}
              showTimeframeTabs
            />
            <ChartMetricsOverlay launch={launch} />
          </div>
        </div>
      </div>

      {/* COMPANION SIDE PANEL — a separate, skinnier floating
          panel that pops up next to the main modal. Two stacked
          "bubbles" inside:
            • Top (60%): MarketChatNewsPanel — live chat
            • Bottom (40%): LaunchActionPanel — swap/buy
          Each bubble is its own rounded-3xl frame with the same
          green-ringed shadow as the main modal so they read as
          two separate floating UI elements paired together.
          The panel hides below lg-width because the layout
          relies on horizontal room beside the main 520px modal. */}
      <div
        className="hidden lg:flex relative shrink-0 flex-col gap-3"
        style={{
          width: 320,
          height: "min(920px, 96vh)",
        }}
        aria-label="Live chat and swap"
      >
        {/* Chat bubble — top 60%. flex-[3] paired with the
            swap's flex-[2] divides the gap-adjusted height in
            a 3:2 ratio (= 60% / 40%) so the gap between
            bubbles doesn't push either out of view. */}
        <div
          className="flex-[3] min-h-0 rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
          style={{
            transform: "translateZ(0)",
            contain: "layout style paint",
            isolation: "isolate",
            boxShadow:
              "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
          }}
        >
          <MarketChatNewsPanel market={chatMarket} />
        </div>

        {/* Swap bubble — bottom 40%. Pump.fun-style simplified
            swap: Buy/Sell toggle pill at the top, single amount
            input with preset chips, and a large bright green
            CTA ("Connect wallet to trade" when disconnected,
            else "Place trade"). Replaces the prior dense
            LaunchActionPanel chrome with a much cleaner read. */}
        <div
          className="flex-[2] min-h-0 rounded-3xl border border-ink-600 bg-black overflow-y-auto"
          style={{
            transform: "translateZ(0)",
            contain: "layout style paint",
            isolation: "isolate",
            boxShadow:
              "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
          }}
        >
          <SimpleSwapPanel launch={launch} />
        </div>
      </div>
      </div>
    </div>,
    document.body
  );
}

/* ── Header hero blocks — mirror Pump.fun detail reference ── */
//
// Larger-typography variants of the LiveFinancialBlock /
// PresaleFinancialBlock helpers in SharedLaunchRightRail. Same
// layout (big number + small unit suffix on the left; chip +
// progress bar on the right) so the modal feels like a scaled-up
// version of the rail rather than a different surface.

function LiveHeroBlock({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  const ath = resolveAth(launch);
  const athPct =
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  const athMcap = launch.priceUsd > 0
    ? launch.marketCapUsd * (ath / launch.priceUsd)
    : launch.marketCapUsd;
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            className="text-[30px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 18px rgba(74,222,128,0.4)" }}
          >
            ${formatCompact(launch.marketCapUsd)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-500">
            MC
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums">
          <span
            className={cn(
              "inline-flex items-center gap-0.5 font-extrabold",
              up ? "text-green-300" : "text-rose-300"
            )}
            style={{
              textShadow: up
                ? "0 0 5px rgba(74,222,128,0.55)"
                : "0 0 5px rgba(251,113,133,0.55)",
            }}
          >
            {up ? "↑" : "↓"} {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
          <span className="text-ink-500">Today</span>
          <span className="text-ink-600">·</span>
          <span className="text-ink-300">
            {formatCompact(launch.holders)} holders
          </span>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="flex items-baseline justify-end gap-1.5">
          <span className="text-[15px] font-extrabold tabular-nums text-white">
            ${formatCompact(athMcap)}
          </span>
          <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
            ATH
          </span>
        </div>
        <div className="mt-1.5 w-[140px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${athPct}%`,
              background:
                "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
              boxShadow: "0 0 8px rgba(74,222,128,0.55)",
            }}
          />
        </div>
      </div>
    </div>
  );
}

function PresaleHeroBlock({ launch }: { launch: FakeSigmaLaunch }) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            className="text-[30px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 18px rgba(59,130,246,0.4)" }}
          >
            {raised.toFixed(0)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-blue-300">
            SOL raised
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums">
          <span
            className="inline-flex items-center gap-0.5 font-extrabold text-blue-300"
            style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
          >
            <Flame size={11} />
            Presale
          </span>
          <span className="text-ink-600">·</span>
          <span className="text-ink-300">
            {formatCompact(launch.holders)} holders
          </span>
        </div>
      </div>
      {/* Circular progress wheel — Polymarket / CMC Fear & Greed
          style. Big blue percentage centered inside a SVG ring
          that fills clockwise from the top as the curve fills.
          Replaces the prior thin linear bar so the bonding-curve
          fill state reads as the dominant visual signal in the
          header. */}
      <PresaleProgressRing pct={pct} target={target} />
    </div>
  );
}

/** Circular progress ring for the Presale modal header.
 *  • 100×100 SVG with an ink-800 background track and a blue
 *    progress arc that sweeps clockwise from the top.
 *  • Center holds the big WHITE percentage (text-[22px]) with a
 *    blue glow text-shadow so it pops against the dark modal
 *    chrome while still tracking the presale color story.
 *  • A small "of N SOL" caption sits directly below the ring
 *    so the absolute target stays legible at a glance. */
function PresaleProgressRing({ pct, target }: { pct: number; target: number }) {
  // Sized 88 (was 100, ~12% smaller) per the right-column
  // density rebalance — the center percentage also reads in
  // white now (was blue) so the number pops against the dark
  // modal chrome more clearly.
  const size = 88;
  const strokeWidth = 8;
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);
  return (
    <div className="shrink-0 flex flex-col items-center gap-1">
      <div
        className="relative"
        style={{ width: size, height: size }}
        aria-label={`Presale curve ${pct.toFixed(0)}% filled`}
      >
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="absolute inset-0 -rotate-90"
        >
          {/* Track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(26,26,32)"
            strokeWidth={strokeWidth}
          />
          {/* Progress arc */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(59,130,246)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: "stroke-dashoffset 500ms ease-out",
              filter: "drop-shadow(0 0 8px rgba(59,130,246,0.55))",
            }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className="text-[22px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 12px rgba(59,130,246,0.7)" }}
          >
            {pct.toFixed(0)}%
          </span>
        </div>
      </div>
      <span className="text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
        of {target} SOL
      </span>
    </div>
  );
}

/** Inline financial readout for the compact header — replaces
 *  the prior PresaleHeroBlock / LiveHeroBlock that lived on a
 *  separate row beneath the name. Renders as: `$1.8B MC ·
 *  +12.4% · 712K holders` for live tokens, or `924 / 1000 SOL ·
 *  92% · 2.4K holders` for presales. Sits inline with the name
 *  + ticker on the top row so the entire header collapses to a
 *  single visual line. */
function CompactFinancialReadout({
  launch,
  isPresale,
  up,
}: {
  launch: FakeSigmaLaunch;
  isPresale: boolean;
  up: boolean;
}) {
  if (isPresale) {
    const raised = launch.raisedSol ?? 0;
    const target = launch.graduationSol;
    const pct = Math.min(100, Math.max(0, (raised / target) * 100));
    return (
      <>
        <span className="text-[11px] font-extrabold tabular-nums text-white">
          {raised.toFixed(0)}/{target} SOL
        </span>
        <span
          className="text-[11px] font-extrabold tabular-nums text-blue-300"
          style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
        >
          {pct.toFixed(0)}%
        </span>
        <span className="text-ink-600 text-[10px]">·</span>
        <span className="text-[11px] tabular-nums text-ink-400">
          {formatCompact(launch.holders)} holders
        </span>
      </>
    );
  }
  return (
    <>
      <span
        className="text-[11px] font-extrabold tabular-nums text-white"
        style={{ textShadow: "0 0 6px rgba(74,222,128,0.3)" }}
      >
        ${formatCompact(launch.marketCapUsd)} MC
      </span>
      <span
        className={cn(
          "text-[11px] font-extrabold tabular-nums",
          up ? "text-green-300" : "text-rose-300"
        )}
        style={{
          textShadow: up
            ? "0 0 5px rgba(74,222,128,0.55)"
            : "0 0 5px rgba(251,113,133,0.55)",
        }}
      >
        {up ? "+" : ""}
        {launch.change24h.toFixed(1)}%
      </span>
      <span className="text-ink-600 text-[10px]">·</span>
      <span className="text-[11px] tabular-nums text-ink-400">
        {formatCompact(launch.holders)} holders
      </span>
    </>
  );
}

/** MetricStrip — three primary readings on one eyeline,
 *  directly above the video. Spreads across the full row:
 *    LEFT   — MC ($X.XB)
 *    CENTER — holders count
 *    RIGHT  — 24h Δ% (glowing green / rose)
 *  Each cell stacks a tiny uppercase label above the value so
 *  the row reads at-a-glance even with the values being
 *  compact. */
function MetricStrip({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-ink-950/60 border border-ink-700">
      {/* MC — left */}
      <div className="flex flex-col items-start leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          Market cap
        </span>
        <span
          className="text-[16px] font-extrabold tabular-nums text-white"
          style={{ textShadow: "0 0 10px rgba(74,222,128,0.35)" }}
        >
          ${formatCompact(launch.marketCapUsd)}
        </span>
      </div>
      {/* Holders — center */}
      <div className="flex flex-col items-center leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          Holders
        </span>
        <span className="text-[16px] font-extrabold tabular-nums text-white">
          {formatCompact(launch.holders)}
        </span>
      </div>
      {/* 24h Δ% — right */}
      <div className="flex flex-col items-end leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          24h
        </span>
        <span
          className={cn(
            "text-[16px] font-extrabold tabular-nums",
            up ? "text-green-300" : "text-rose-300"
          )}
          style={{
            textShadow: up
              ? "0 0 10px rgba(74,222,128,0.65)"
              : "0 0 10px rgba(251,113,133,0.55)",
          }}
        >
          {up ? "+" : ""}
          {launch.change24h.toFixed(1)}%
        </span>
      </div>
    </div>
  );
}

/** ChartMetricsOverlay — small floating label at the TOP-LEFT
 *  of the chart canvas showing the current MC + 24h volume.
 *  Mirrors the Birdeye / TradingView header overlay pattern so
 *  users always see the dominant numbers without leaving the
 *  chart area. Two stacked rows (MC then VOL) with tiny
 *  uppercase labels above each value so the read is glanceable.
 *  Backdrop blur + low-opacity ink fill keeps it legible over
 *  any candle color underneath. `pointer-events-none` so it
 *  never intercepts chart tooltips or zoom interactions. */
function ChartMetricsOverlay({ launch }: { launch: FakeSigmaLaunch }) {
  return (
    <div
      className="pointer-events-none absolute top-2 left-2 z-10 inline-flex items-center gap-3 rounded-lg bg-black/55 backdrop-blur-sm border border-white/10 px-2.5 py-1.5"
      aria-hidden
    >
      <div className="flex flex-col leading-tight">
        <span className="text-[8px] uppercase font-extrabold tracking-[0.12em] text-ink-400">
          MC
        </span>
        <span
          className="text-[12px] font-extrabold tabular-nums text-white"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
        >
          ${formatCompact(launch.marketCapUsd)}
        </span>
      </div>
      <div className="h-6 w-px bg-white/10" />
      <div className="flex flex-col leading-tight">
        <span className="text-[8px] uppercase font-extrabold tracking-[0.12em] text-ink-400">
          Vol 24h
        </span>
        <span className="text-[12px] font-extrabold tabular-nums text-white">
          ${formatCompact(launch.volumeUsd24h)}
        </span>
      </div>
    </div>
  );
}

/** Prominent ATH bar sitting between the video and the chart.
 *  Same position as before but visually heavier:
 *    • Bigger label + dollar amount on the left
 *    • Thicker progress track (h-2) with stronger green glow
 *    • Bigger percentage on the right
 *  ~44px tall total — feels like a real status indicator
 *  instead of a thin utility row. */
function AthBar({ launch }: { launch: FakeSigmaLaunch }) {
  const ath = resolveAth(launch);
  const athPct =
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  const athMcap =
    launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : launch.marketCapUsd;
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-ink-950/60 border border-ink-700">
      <span className="text-[11px] uppercase font-extrabold tracking-[0.12em] text-ink-400 shrink-0">
        ATH
      </span>
      <span
        className="text-[15px] font-extrabold tabular-nums text-white shrink-0 leading-none"
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
      >
        ${formatCompact(athMcap)}
      </span>
      <div className="flex-1 h-2 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${athPct}%`,
            background:
              "linear-gradient(90deg, rgba(74,222,128,1), rgba(74,222,128,0.6))",
            boxShadow:
              "0 0 10px rgba(74,222,128,0.7), 0 0 20px rgba(74,222,128,0.35)",
          }}
        />
      </div>
      <span
        className="text-[14px] font-extrabold tabular-nums text-green-300 shrink-0 leading-none"
        style={{ textShadow: "0 0 6px rgba(74,222,128,0.6)" }}
      >
        {athPct.toFixed(0)}%
      </span>
    </div>
  );
}

/** Compact two-row, three-column header for the detail modal.
 *  Row 1 sits on a single eyeline: avatar | name+ticker (left)
 *  | BIG market cap or raised SOL (middle, right-aligned) | ATH
 *  chip or graduation percent (right). Row 2 stacks: creator
 *  handle (left) | percentage + holders (middle) | thin
 *  progress bar (right). The middle column's right-padding
 *  (`pr-24` on row 1) clears the absolutely-positioned X +
 *  video buttons in the top-right of the modal. Header height
 *  collapses to ~64-72px (vs the prior ~120px LiveHeroBlock
 *  layout) so the video / chart / trade panel / engagement
 *  footer all fit inside the 960px modal envelope without
 *  anything getting cut off. */
function CompactDetailHeader({
  launch,
  isPresale,
  up,
}: {
  launch: FakeSigmaLaunch;
  isPresale: boolean;
  up: boolean;
}) {
  // ── PRESALE branch ────────────────────────────────────────
  if (isPresale) {
    const raised = launch.raisedSol ?? 0;
    const target = launch.graduationSol;
    const pct = Math.min(100, Math.max(0, (raised / target) * 100));
    // Presale header — UNCHANGED by this round. The MC-to-
    // top-middle change is specifically for live tokens (where
    // the user referenced $MC and ↑+% values); the presale
    // surface keeps its left/middle/right layout with the
    // graduation target chip + bar on the right.
    return (
      <header className="shrink-0 pl-5 pr-[88px] py-3 border-b border-ink-700/70">
        <div className="flex items-center gap-3">
          <span
            className="inline-flex items-center justify-center h-11 w-11 rounded-xl border border-blue-400/55 bg-black/55 backdrop-blur-md shrink-0 text-[26px]"
            aria-hidden
          >
            {launch.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-1.5">
              <h2
                id="launch-detail-title"
                className="text-[15px] font-extrabold text-white truncate"
              >
                {launch.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
                ${launch.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate mt-0.5">
              by @{launch.creator}
            </p>
          </div>
          {/* Middle — BIG raised SOL on top, % + holders below */}
          <div className="shrink-0 text-right">
            <div className="flex items-baseline justify-end gap-1.5 leading-none">
              <span
                className="text-[28px] font-extrabold tabular-nums text-white"
                style={{ textShadow: "0 0 14px rgba(59,130,246,0.35)" }}
              >
                {raised.toFixed(0)}
              </span>
              <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-300">
                SOL
              </span>
            </div>
            <div className="flex items-center justify-end gap-1.5 text-[10px] tabular-nums mt-1">
              <span
                className="font-extrabold text-blue-300"
                style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
              >
                {pct.toFixed(0)}%
              </span>
              <span className="text-ink-600">·</span>
              <span className="text-ink-300">
                {formatCompact(launch.holders)} holders
              </span>
            </div>
          </div>
          {/* Right — graduation target chip + progress bar */}
          <div className="shrink-0 flex flex-col items-end gap-1.5">
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500 leading-none">
              of {target}
            </span>
            <div className="w-[90px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${pct}%`,
                  background:
                    "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
                  boxShadow: "0 0 6px rgba(59,130,246,0.55)",
                }}
              />
            </div>
          </div>
        </div>
      </header>
    );
  }

  // ── LIVE branch ───────────────────────────────────────────
  // Single-row header — avatar + name + ticker + creator only.
  // MC / holders / Δ% moved out to the MetricStrip row that
  // sits directly above the video. pr-[88px] still reserves
  // room for the absolute X + Studio-bridge buttons.
  return (
    <header className="shrink-0 px-5 pt-3 pb-3 border-b border-ink-700/70">
      <div className="flex items-center gap-3 pr-[88px]">
        <span
          className={cn(
            "inline-flex items-center justify-center h-11 w-11 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[26px]",
            up ? "border-green-400/45" : "border-rose-400/45"
          )}
          aria-hidden
        >
          {launch.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <h2
              id="launch-detail-title"
              className="text-[15px] font-extrabold text-white truncate"
            >
              {launch.name}
            </h2>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
              ${launch.ticker}
            </span>
          </div>
          <p className="text-[10px] text-ink-400 leading-tight truncate mt-0.5">
            by @{launch.creator}
          </p>
        </div>
      </div>
    </header>
  );
}

/** Top-right video button that bridges the token modal to the
 *  full Sigma Live Studio. Three rendered states based on
 *  `isLive` + `isCreator`:
 *    • Active live (any viewer): pulsing green ring + tap
 *      jumps into the existing space (`/streams?pinToken=…`).
 *    • Creator, no live: tap toggles a small dropdown with
 *      Start Live Video / Audio options. Each option opens the
 *      live studio with `mode=video|audio` so the studio mounts
 *      pre-pinned to this token.
 *    • Non-creator, no live: button renders disabled chrome
 *      (no action) so the top-right cluster stays visually
 *      consistent across surfaces.
 *  The pulsing ring uses the existing `animate-max-status-pulse`
 *  keyframe (the same one driving the Max AI online dot) — keeps
 *  the "live now" animation vocabulary consistent app-wide. */
function StudioBridgeButton({
  isLive,
  isCreator,
  menuOpen,
  onMenuToggle,
  onMenuClose,
  onStartVideo,
  onStartAudio,
}: {
  isLive: boolean;
  isCreator: boolean;
  menuOpen: boolean;
  onMenuToggle: () => void;
  onMenuClose: () => void;
  onStartVideo: () => void;
  onStartAudio: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Outside-click + Esc to close the dropdown when the creator
  // popped it open.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(e: PointerEvent) {
      const t = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(t)) {
        onMenuClose();
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onMenuClose();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen, onMenuClose]);

  const isActionable = isLive || isCreator;
  const label = isLive
    ? "Open live studio"
    : isCreator
      ? "Go live"
      : "Live studio (no active session)";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup={isCreator && !isLive ? "menu" : undefined}
        aria-expanded={menuOpen || undefined}
        disabled={!isActionable}
        onClick={onMenuToggle}
        className={cn(
          "relative h-8 w-8 rounded-full backdrop-blur border inline-flex items-center justify-center transition",
          isLive
            ? "bg-green-500/20 border-green-400/70 text-green-200 hover:bg-green-500/30"
            : isCreator
              ? "bg-black/65 border-white/30 text-white hover:bg-black/85"
              : "bg-black/40 border-white/15 text-ink-500 cursor-not-allowed"
        )}
      >
        <Video size={14} />
        {/* Pulsing green ring — only when the token has an
            active live space. Same `max-status-pulse` keyframe
            the Max AI online dot uses, so the vocabulary stays
            consistent across surfaces. Pointer-events-none so
            the click target stays the underlying button. */}
        {isLive && (
          <span
            aria-hidden
            className="absolute inset-0 rounded-full pointer-events-none animate-max-status-pulse"
          />
        )}
      </button>

      {/* Dropdown — only shows for creators on non-live tokens
          (handler short-circuits to navigate when isLive). */}
      {menuOpen && !isLive && isCreator && (
        <div
          role="menu"
          aria-label="Start live session"
          className="absolute top-full right-0 mt-1.5 z-50 w-44 rounded-xl border border-ink-600 bg-black shadow-2xl py-1 animate-sigma-fade-in"
        >
          <button
            type="button"
            role="menuitem"
            onClick={onStartVideo}
            className="w-full text-left px-3 py-2 text-[12px] text-white hover:bg-ink-800 inline-flex items-center gap-2 transition"
          >
            <Video size={14} className="text-green-300" />
            Start Live Video
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={onStartAudio}
            className="w-full text-left px-3 py-2 text-[12px] text-white hover:bg-ink-800 inline-flex items-center gap-2 transition"
          >
            <Mic size={14} className="text-green-300" />
            Start Live Audio
          </button>
        </div>
      )}
    </div>
  );
}


function resolveAth(launch: FakeSigmaLaunch): number {
  if (launch.athUsd && launch.athUsd > 0) return launch.athUsd;
  if (launch.priceUsd <= 0) return 0;
  if (launch.change24h >= 0) return launch.priceUsd * 1.05;
  const yesterday = launch.priceUsd / (1 + launch.change24h / 100);
  return Math.max(launch.priceUsd, yesterday * 1.15);
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

/** Live video preview for the top of the modal when the token
 *  has an active Sigma space. Renders the imageUrl as a 16:10
 *  full-width frame with a top scrim, a pulsing rose LIVE badge
 *  in the top-left, a synthetic viewer-count chip in the top-
 *  right, and the creator handle anchored at the bottom-left so
 *  viewers know who they're watching. When no imageUrl is set,
 *  falls back to a dark gradient placeholder. */
function LiveVideoPreview({
  imageUrl,
  ticker,
  creator,
}: {
  imageUrl: string | null;
  ticker: string;
  creator: string;
}) {
  // Deterministic mock viewer count derived from the ticker so
  // the chip reads as a stable number per token rather than
  // jumping each render. Range ~120–4.2K, clustered low.
  const viewers = mockViewerCount(ticker);
  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-ink-700 bg-ink-900">
      <div className="relative w-full" style={{ aspectRatio: "16 / 10" }}>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-ink-900 to-ink-950" />
        )}

        {/* Top scrim — anchors the LIVE badge + viewer chip */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-16 pointer-events-none"
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 100%)",
          }}
        />
        {/* Bottom scrim — anchors the creator handle */}
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-16 pointer-events-none"
          style={{
            background:
              "linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0) 100%)",
          }}
        />

        {/* LIVE badge — canonical modal style (same as AudioSpaceLayout) */}
        <span
          className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-600 text-white text-[11px] font-extrabold tracking-wider shrink-0"
          style={{
            boxShadow:
              "0 0 8px rgba(74, 222, 128, 0.6), 0 0 14px rgba(74, 222, 128, 0.35)",
          }}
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

        {/* Viewer count — top-right */}
        <span
          className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/65 border border-white/10 text-white text-[11px] font-extrabold tabular-nums backdrop-blur"
          title={`${viewers.toLocaleString()} watching`}
        >
          <Eye size={11} />
          {formatCompact(viewers)}
        </span>

        {/* Creator handle — bottom-left, reads as "who's
            broadcasting right now" */}
        <span className="absolute bottom-2 left-2.5 inline-flex items-center text-white text-[12px] font-bold drop-shadow">
          @{creator}
        </span>
      </div>
    </div>
  );
}

/** Deterministic mock viewer count seeded off the ticker so a
 *  given token always reports the same number across reloads.
 *  Range targets a realistic "currently watching this token's
 *  live space" distribution (a few hundred up to ~4K). */
function mockViewerCount(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  // Bias toward small-to-medium audiences (mod 4096 + base 120)
  return 120 + Math.abs(h % 4096);
}
