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
import { Flame, X } from "lucide-react";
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

        {/* Header — emoji disc + name + ticker + creator + HERO
            financial block mirroring the Pump.fun reference. Big
            MC number, inline meta row, ATH chip + progress bar
            on the right edge. Identical to the right rail's
            PinnedLaunchSection so the rail-to-modal transition
            feels continuous. */}
        <header className="shrink-0 px-5 pt-4 pb-3 border-b border-ink-700/70 space-y-3">
          <div className="flex items-start gap-3">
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
            </div>
          </div>
          {/* Hero financial block — bigger version of the rail's
              MC + ATH treatment. Same reference layout (Pump.fun
              detail screen): big number + small unit suffix on
              the left, ATH chip + green progress bar on the right. */}
          {isPresale ? (
            <PresaleHeroBlock launch={launch} />
          ) : (
            <LiveHeroBlock launch={launch} up={up} />
          )}
        </header>

        {/* Scroll container — chart + action panel scroll
            together; the chat panel below has its own scroll
            region so the compose input stays in reach. */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <div className="shrink-0 p-4 space-y-3 border-b border-ink-700/70">
            {/* Big chart — 280px (vs the 220px in the rail). With
                timeframe tabs underneath so the modal's chart
                feels like a proper Pump.fun-style trading chart. */}
            <LaunchMiniChart
              mint={launch.mint}
              height={280}
              showTimeframeTabs
            />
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
            className="text-[34px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 16px rgba(74,222,128,0.35)" }}
          >
            ${formatCompact(launch.marketCapUsd)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-500">
            MC
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[12px] tabular-nums">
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
            className="text-[34px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 16px rgba(59,130,246,0.35)" }}
          >
            {raised.toFixed(0)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-blue-300">
            SOL raised
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[12px] tabular-nums">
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
      <div className="shrink-0 text-right">
        <div className="flex items-baseline justify-end gap-1.5">
          <span className="text-[15px] font-extrabold tabular-nums text-white">
            {pct.toFixed(0)}%
          </span>
          <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
            of {target}
          </span>
        </div>
        <div className="mt-1.5 w-[140px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${pct}%`,
              background:
                "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
              boxShadow: "0 0 8px rgba(59,130,246,0.55)",
            }}
          />
        </div>
      </div>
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
