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

import { useEffect } from "react";
import { Flame, TrendingDown, TrendingUp, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { MarketChatNewsPanel } from "@/components/prediction-markets/MarketChatNewsPanel";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import { LaunchActionPanel } from "./LaunchActionPanel";
import { LaunchMiniChart } from "./LaunchMiniChart";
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

  if (!open || !launch) return null;

  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;
  const chatMarket = launchToPredictionShape(launch);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-6"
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

      {/* Frame — sigma-green ring boxShadow + containment. */}
      <div
        className="relative w-full max-w-[920px] rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
        style={{
          maxWidth: 920,
          maxHeight: "min(900px, 92vh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Floating close — top-right, z-[140] above content. */}
        <button
          type="button"
          aria-label="Close launch detail"
          onClick={onClose}
          className="absolute top-3 right-3 z-[140] h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={14} />
        </button>

        {/* Header — emoji disc + name/ticker + creator caption.
            Mirrors the right rail's PinnedLaunchSection header
            but with a bigger emoji disc + roomier typography. */}
        <header className="shrink-0 px-5 pt-4 pb-3 border-b border-ink-700/70 flex items-start gap-3">
          <span
            className={cn(
              "inline-flex items-center justify-center h-12 w-12 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[28px]",
              isPresale
                ? "border-blue-400/55"
                : up
                  ? "border-green-400/45"
                  : "border-rose-400/45"
            )}
            aria-hidden
          >
            {launch.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-1.5">
              <h2
                id="launch-detail-title"
                className="text-[18px] font-extrabold text-white truncate"
              >
                {launch.name}
              </h2>
              <span className="text-[11px] font-bold uppercase tracking-wider text-ink-300">
                ${launch.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate">
              by @{launch.creator}
            </p>
            {/* Financial summary line. Mirrors the right rail's
                two-mode treatment — curve-fill row for presales,
                price + Δ% chip for live tokens — but inline (one
                row) so the header stays compact. */}
            <div className="mt-2">
              {isPresale ? (
                <PresaleSummary launch={launch} />
              ) : (
                <LiveSummary launch={launch} up={up} />
              )}
            </div>
          </div>
        </header>

        {/* Scroll container — chart + action panel scroll
            together; the chat panel below has its own scroll
            region so the compose input stays in reach. */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <div className="shrink-0 p-4 space-y-3 border-b border-ink-700/70">
            {/* Big chart — 240px vs the 90px mini in the rail. */}
            <LaunchMiniChart mint={launch.mint} height={240} />
            {/* Action panel — same SOL input + quick picks the
                rail uses; opens at the same wallet/configured
                gating semantics. */}
            <LaunchActionPanel launch={launch} />
          </div>

          {/* Chat — flex-1 fills the rest of the modal's vertical
              space. Same MarketChatNewsPanel + adapter pattern
              the right rail uses; same per-token deterministic
              chat thread keyed by mint. */}
          <div className="flex-1 min-h-0 flex flex-col">
            <MarketChatNewsPanel market={chatMarket} />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Header summary helpers (inline, header-row sized) ────── */

function PresaleSummary({ launch }: { launch: FakeSigmaLaunch }) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px] font-extrabold tabular-nums">
        <span className="text-white">
          {raised.toFixed(0)} / {target} SOL
        </span>
        <span
          className="text-blue-300"
          style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
        >
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-ink-800/80 overflow-hidden border border-ink-700">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background:
              "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
            boxShadow: "0 0 12px rgba(59,130,246,0.55)",
          }}
        />
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-ink-400 tabular-nums">
        <Users size={10} className="text-ink-500" />
        <span>{formatCompact(launch.holders)} holders</span>
        <span className="text-ink-600">·</span>
        <Flame size={10} className="text-blue-300" />
        <span>Presale</span>
      </div>
    </div>
  );
}

function LiveSummary({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  return (
    <div className="flex items-baseline gap-3">
      <span
        className={cn(
          "text-[22px] font-extrabold tabular-nums leading-none",
          up ? "text-green-300" : "text-rose-300"
        )}
        style={{
          textShadow: up
            ? "0 0 14px rgba(74,222,128,0.45)"
            : "0 0 14px rgba(251,113,133,0.45)",
        }}
      >
        {formatPrice(launch.priceUsd)}
      </span>
      <span
        className={cn(
          "inline-flex items-center gap-0.5 text-[11px] font-extrabold tabular-nums px-2 py-0.5 rounded-full border",
          up
            ? "bg-green-500/15 border-green-400/45 text-green-200"
            : "bg-rose-500/15 border-rose-400/45 text-rose-200"
        )}
      >
        {up ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
        {up ? "+" : ""}
        {launch.change24h.toFixed(2)}%
      </span>
      <span className="text-[10px] text-ink-400 tabular-nums">
        ${formatCompact(launch.marketCapUsd)} mcap · $
        {formatCompact(launch.volumeUsd24h)} vol
      </span>
    </div>
  );
}

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
