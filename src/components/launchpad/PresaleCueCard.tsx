"use client";

// PresaleCueCard — middle-column tile for an active Sigma Presale
// (the curve-phase kind formerly branded Pump.Max in earlier
// slices; backend `PUMP_MAX` enum value preserved unchanged).
// Visually rhymes with LaunchTokenCard so users immediately know
// they're looking at a launch surface, but the data block differs:
//
//   • No chart yet (presales aren't trading until the 1000 SOL
//     curve fills). We show a "Curve fill" progress bar instead.
//   • The 24h price chip is replaced with a sigma-green PRESALE
//     pill so users don't read the card as a tradable token.
//   • The CTA copy says "Contribute" until 100%, then flips to
//     "Trade" once the curve fills (server flips phase shortly
//     after).
//
// Tap behavior + pinned visual state mirror LaunchTokenCard so
// the parent layout can swap between the two without changing
// any wiring.

import { useMemo } from "react";
import { Coins, Flame, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface PresaleCueCardProps {
  launch: FakeSigmaLaunch;
  pinned?: boolean;
  compact?: boolean;
}

export function PresaleCueCard({
  launch,
  pinned = false,
  compact = false,
}: PresaleCueCardProps) {
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  const isFull = pct >= 100;

  // Time-since chip — "2h ago" / "1d ago". Cheap & purely visual.
  const ageLabel = useMemo(
    () => formatRelativeShort(launch.launchedAt),
    [launch.launchedAt]
  );

  const ctaLabel = isFull ? "Trade" : "Contribute";

  return (
    <article className="relative h-full w-full overflow-hidden rounded-2xl text-left bg-gradient-to-br from-ink-900 to-ink-950">
      {/* Background — emoji-on-radial wash with a sigma-green tint
          to differentiate from the live-trading cards (which use a
          neutral wash). The green underline keeps PRESALE cards
          visually distinct in a mixed feed. */}
      <div
        aria-hidden
        className="absolute inset-0 flex items-center justify-center"
        style={{
          background:
            "radial-gradient(circle at 50% 36%, rgba(74,222,128,0.22) 0%, rgba(0,0,0,0) 62%)",
        }}
      >
        <span
          className="select-none leading-none"
          style={{
            fontSize: compact ? 96 : 144,
            filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.55))",
            opacity: 0.92,
          }}
        >
          {launch.emoji}
        </span>
      </div>

      {/* Faint vertical scanline texture — gives presales a "loading
          rune" energy without being noisy. CSS-only. */}
      <div
        aria-hidden
        className="absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(0deg, rgba(255,255,255,0.4) 0px, rgba(255,255,255,0.4) 1px, transparent 1px, transparent 8px)",
        }}
      />

      {/* Top scrim + bottom legibility scrim. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 60%, rgba(0,0,0,0.85) 100%)",
        }}
      />

      {/* Top-left — ticker + emoji chip (same shape as LaunchTokenCard
          so the chip family stays consistent). */}
      <div className="absolute top-2.5 left-2.5">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest text-white bg-black/55 border border-white/15 backdrop-blur-md ring-1 ring-green-400/40">
          <span className="text-[12px] leading-none">{launch.emoji}</span>
          {launch.ticker}
        </span>
      </div>

      {/* Top-right — PRESALE pill. Sigma-green so users instantly
          read this as a different surface from live trading. */}
      <div className="absolute top-2.5 right-2.5">
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider text-green-200 bg-green-500/15 border border-green-400/45 backdrop-blur-md"
          style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
        >
          <Flame size={10} />
          Presale
        </span>
      </div>

      {/* Bottom content block. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex flex-col gap-2",
          compact ? "p-3" : "p-4 gap-2.5"
        )}
      >
        <div className="space-y-0.5">
          <h3
            className={cn(
              "font-extrabold text-white leading-tight",
              compact ? "text-[14px]" : "text-[16px]"
            )}
          >
            {launch.name}
          </h3>
          {!compact && (
            <p className="text-[11px] text-ink-300 leading-snug line-clamp-2">
              {launch.tagline}
            </p>
          )}
        </div>

        {/* Curve-fill progress bar. Sigma-green fill, ink-700 track.
            Bottom row mirrors the cue-card pattern: holders chip +
            time-since chip. */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-extrabold tabular-nums">
            <span className="text-white">
              {raised.toFixed(0)} / {target} SOL
            </span>
            <span
              className="text-green-300"
              style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
            >
              {pct.toFixed(0)}%
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${pct}%`,
                background:
                  "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
                boxShadow: "0 0 12px rgba(74,222,128,0.55)",
              }}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-ink-200 bg-black/55 border border-white/10 rounded-full px-2 py-0.5 backdrop-blur-md tabular-nums">
              <Users size={10} className="text-ink-300" />
              {formatCompact(launch.holders)}
            </span>
            <span className="text-[10px] text-ink-400">{ageLabel}</span>
          </div>
        </div>

        {/* CTA — green at presale, flips to "Trade" once full. The
            outer card click handler also fires selection, but a
            dedicated visible CTA gives users a clear target. */}
        {!compact && (
          <button
            type="button"
            className={cn(
              "mt-1 h-10 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 hover:-translate-y-px active:scale-[0.97]",
              isFull
                ? "bg-blue-500/15 hover:bg-blue-500/25 border border-blue-400/55 text-blue-200 hover:shadow-lg"
                : "bg-green-500 hover:bg-green-400 text-black hover:shadow-[0_8px_24px_-10px_rgba(74,222,128,0.55)]"
            )}
          >
            {ctaLabel} — {launch.ticker}
            {!isFull && <Coins size={12} className="inline -mt-px ml-1" />}
          </button>
        )}
      </div>

      {/* Selection halo — sigma-green to match the presale theme. */}
      {pinned && (
        <div
          aria-hidden
          className="absolute inset-0 rounded-2xl pointer-events-none"
          style={{
            boxShadow:
              "inset 0 0 0 1.5px rgba(74,222,128,0.6), 0 0 28px -6px rgba(74,222,128,0.5)",
          }}
        />
      )}
    </article>
  );
}

function formatRelativeShort(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
