"use client";

// DexBoostRail — the permanent "Dex Boost" strip pinned to the top of the Sigma
// Terminal, directly UNDER the TrendingCueRail (tokens). It ALWAYS shows the
// Top 10 tokens by Boost Score, numbered 1–10. A project climbs it by buying
// Dex Boosts in the purchase modal — the more boosts, the higher the score, the
// higher the rank.
//
// It deliberately reuses the exact marquee + CueHoverBubble structure of the
// tokens rail (no re-implementation of the motion), re-themed GOLD — "boost =
// gold" is the app-wide language (golden glow rows, gold token names, the
// glowing-yellow lightning purchase icon). The marquee scrolls opposite the
// tokens rail so the two strips read as a distinct pair.

import { useMemo } from "react";
import { TrendingUp, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { CueCardAvatar, CueHoverBubble } from "./CueCardAvatar";
import { terminalEntryFromLaunch, type TerminalEntry } from "./terminalData";
import { buildDexRows } from "./dexScreenerData";
import { useDexBoosts, type DexBoostsApi } from "@/lib/launchpad/useDexBoosts";

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

/** Rank the candidate tokens by Boost Score (descending) and take the boosted
 *  Top 10. Boost Score is keyed by ticker so it lines up with the golden rows
 *  in the main DEX table. Pure over the entries + boost store it's given. */
function computeBoosted(
  all: TerminalEntry[],
  boosts: DexBoostsApi
): TerminalEntry[] {
  return all
    .map((e) => ({ e, score: boosts.scoreOf(e.launch.ticker) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((x) => x.e);
}

export function DexBoostRail({
  onOpen,
}: {
  onOpen: (entry: TerminalEntry) => void;
}) {
  const boosts = useDexBoosts();
  // Rank over the SAME 50-token universe the DEX table glows + the purchase
  // modal sells, so any boosted/purchased token can actually climb the Top 10
  // (and the carousel, gold rows, and modal always agree).
  const candidates = useMemo(
    () => buildDexRows().map((r) => terminalEntryFromLaunch(r.launch, r.bucket)),
    []
  );
  const entries = computeBoosted(candidates, boosts);
  if (entries.length === 0) return null;

  // Doubled so the marquee can translate and loop seamlessly.
  const loop = [...entries, ...entries];

  return (
    <div className="relative z-20 shrink-0 pt-1.5 pb-1">
      <style>{`
        @keyframes sigma-boost-marquee {
          from { transform: translateX(-50%); }
          to   { transform: translateX(0); }
        }
      `}</style>

      <div className="flex items-center gap-2 mb-1.5 px-1 text-[13px] font-black uppercase tracking-wider text-amber-300">
        {/* Gold Sigma-E logo — single ring, never a wrapping bordered tile. */}
        <SigmaBadge gold size={20} title="Dex Boost" />
        Dex Boost
      </div>

      {/* Marquee viewport — clips X, leaves Y visible so the hover modal can
          spill downward over the board. */}
      <div className="group/bmarquee relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2 group-hover/bmarquee:[animation-play-state:paused]"
          style={{ animation: "sigma-boost-marquee 52s linear infinite" }}
        >
          {loop.map((entry, i) => {
            const { launch } = entry;
            const rank = (i % entries.length) + 1;
            const boostScore = boosts.scoreOf(launch.ticker);
            const up = launch.change24h >= 0;
            return (
              <div
                key={`${launch.mint}-b-${i}`}
                role="button"
                tabIndex={0}
                onClick={() => onOpen(entry)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(entry);
                  }
                }}
                className="group/cue relative shrink-0 w-[256px] h-14 flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800 px-2.5 text-left cursor-pointer transition-colors duration-150 hover:border-amber-400/40 hover:bg-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
              >
                {/* Rank 1–10 — gold numeral in its own left gutter. */}
                <span className="shrink-0 w-4 text-center text-[14px] font-bold tabular-nums text-amber-300/80">
                  {rank}
                </span>

                {/* Avatar + hover overlays. */}
                <CueCardAvatar entry={entry} />

                {/* Identity — $TICKER bold on top, boost score below. */}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-extrabold text-white leading-tight">
                    ${launch.ticker}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 text-[11px] font-bold leading-none text-amber-300">
                    <span aria-hidden className="shrink-0 font-black leading-none">
                      Σ
                    </span>
                    <span className="truncate tabular-nums">
                      {fmtCompact(boostScore)} boosts
                    </span>
                  </span>
                </span>

                {/* Stats — market cap bold on top, 24h change below. */}
                <span className="shrink-0 text-right">
                  <span className="block text-[13px] font-extrabold tabular-nums text-white leading-tight">
                    ${fmtCompact(launch.marketCapUsd)}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 flex items-center justify-end gap-0.5 text-[11px] font-bold tabular-nums leading-tight",
                      up ? "text-green-400" : "text-rose-400"
                    )}
                  >
                    <span className="text-[7px] leading-none">{up ? "▲" : "▼"}</span>
                    {Math.abs(launch.change24h).toFixed(1)}%
                  </span>
                </span>

                {/* Hover-expand bubble — bigger art + action overlays + stats. */}
                <CueHoverBubble
                  entry={entry}
                  rank={rank}
                  badgeClass="bg-amber-400"
                  subline={`#${rank} · Dex Boost`}
                  topLeft={
                    // Boost Score replaces the rank pill, on a dark backing so
                    // it stays legible over bright artwork.
                    <span className="inline-flex items-baseline gap-1 rounded-md bg-black/70 px-1.5 py-1 leading-none [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.95))]">
                      <span
                        aria-hidden
                        className="text-[12px] font-black leading-none text-amber-300"
                      >
                        Σ
                      </span>
                      <span className="text-[13px] font-extrabold leading-none tabular-nums text-amber-300">
                        {fmtCompact(boostScore)}
                      </span>
                    </span>
                  }
                  stats={
                    <>
                      <Stat
                        label="Market cap"
                        value={`$${fmtCompact(launch.marketCapUsd)}`}
                      />
                      <Stat
                        label="24h"
                        value={`${up ? "+" : ""}${launch.change24h.toFixed(1)}%`}
                        tone={up ? "green" : "rose"}
                        icon={<TrendingUp size={9} />}
                      />
                      <Stat
                        label="Volume 24h"
                        value={`$${fmtCompact(launch.volumeUsd24h)}`}
                      />
                      <Stat
                        label="Holders"
                        value={fmtCompact(launch.holders)}
                        icon={<Users size={9} />}
                      />
                    </>
                  }
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string;
  tone?: "green" | "rose" | "amber";
  icon?: React.ReactNode;
}) {
  return (
    <span className="block rounded-lg bg-white/[0.04] px-1.5 py-1">
      <span className="block text-[7.5px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "mt-0.5 flex items-center gap-0.5 text-[11px] font-extrabold tabular-nums",
          tone === "green"
            ? "text-green-400"
            : tone === "rose"
              ? "text-rose-400"
              : tone === "amber"
                ? "text-amber-300"
                : "text-white"
        )}
      >
        {icon}
        {value}
      </span>
    </span>
  );
}
