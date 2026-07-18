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
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { TrendingRailCard } from "./TrendingRailCard";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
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
  active = true,
  onLoopComplete,
}: {
  onOpen: (entry: TerminalEntry) => void;
  /** When false (the alternating rail slot hides this rail behind the
   *  Trending rail) the marquee animation is removed entirely — not just
   *  paused — so re-activating restarts a FULL rotation from the loop seam.
   *  Defaults to true so standalone mounts (Predictions / Creators /
   *  Pre-Sale tabs) behave exactly as before. */
  active?: boolean;
  /** Fires each time the marquee finishes one full rotation (one
   *  `animationiteration` of the infinite keyframe loop). The alternating
   *  rail slot uses it to hand the line back to the Trending rail. */
  onLoopComplete?: () => void;
}) {
  const boosts = useDexBoosts();
  // Rank over the SAME 50-token universe the DEX table glows + the purchase
  // modal sells, so any boosted/purchased token can actually climb the Top 10
  // (and the carousel, gold rows, and modal always agree).
  const candidates = useMemo(
    () => buildDexRows().map((r) => terminalEntryFromLaunch(r.launch, r.bucket)),
    []
  );
  const entries = useMemo(
    () => computeBoosted(candidates, boosts),
    [candidates, boosts]
  );
  // ◆/♥ engagement for the rail cards — the SAME seedHearts/seedDiamonds
  // the trading modal + cue grids use (◆0/♥0 outside DEMO_MODE), lifted
  // here so one tap updates both marquee copies of a token. Rides the
  // DiamondRewards bus with the 1h sigma:heart:<mint> cooldown.
  const baselines = useMemo(
    () =>
      entries.map((e) => ({
        id: e.launch.mint,
        hearts: seedHearts(e.launch.mint),
        diamonds: seedDiamonds(e.launch.mint),
      })),
    [entries]
  );
  const engagement = useCardEngagement(baselines);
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
          // Longhands, NOT the `animation` shorthand: the shorthand would pin
          // `animation-play-state: running` at inline priority and silently
          // defeat the class-based pause-on-hover above.
          style={
            active
              ? {
                  animationName: "sigma-boost-marquee",
                  animationDuration: "52s",
                  animationTimingFunction: "linear",
                  animationIterationCount: "infinite",
                }
              : undefined
          }
          onAnimationIteration={(e) => {
            // Only the marquee loop itself counts as a rotation (card-level
            // animations bubble their own iterations up here).
            if (e.animationName === "sigma-boost-marquee") onLoopComplete?.();
          }}
        >
          {loop.map((entry, i) => {
            const { launch } = entry;
            const rank = (i % entries.length) + 1;
            const boostScore = boosts.scoreOf(launch.ticker);
            const up = launch.change24h >= 0;
            return (
              // Large rectangular graphic card — shared with the Trending
              // rail, re-themed GOLD ("boost = gold" app-wide language).
              // Resting: gold rank + Σ boosts chip + $TICKER + green-glow
              // MC; hover reveals boost count + 24h%. Same click-through +
              // marquee mechanics as the old pill; the old CueHoverBubble
              // mini-modal is superseded by the on-card hover reveal.
              <TrendingRailCard
                key={`${launch.mint}-b-${i}`}
                entry={entry}
                rank={rank}
                onOpen={onOpen}
                rankClass="text-amber-300"
                hoverBorderClass="hover:border-amber-400/40"
                focusRingClass="focus-visible:ring-amber-400/70"
                chip={
                  <span className="inline-flex items-baseline gap-1 rounded-md bg-black/65 px-1.5 py-1 leading-none backdrop-blur-sm">
                    <span
                      aria-hidden
                      className="text-[11px] font-black leading-none text-amber-300"
                    >
                      Σ
                    </span>
                    <span className="text-[11px] font-extrabold leading-none tabular-nums text-amber-300">
                      {fmtCompact(boostScore)}
                    </span>
                  </span>
                }
                stats={[
                  {
                    label: "Boosts",
                    value: `Σ ${fmtCompact(boostScore)}`,
                    tone: "amber",
                  },
                  {
                    label: "24h",
                    value: `${up ? "+" : ""}${launch.change24h.toFixed(1)}%`,
                    tone: up ? "green" : "rose",
                  },
                ]}
                hearts={engagement.heartsOf(launch.mint, seedHearts(launch.mint))}
                diamonds={engagement.diamondsOf(
                  launch.mint,
                  seedDiamonds(launch.mint)
                )}
                hearted={engagement.isHearted(launch.mint)}
                onHeart={engagement.onHeart}
                onStar={engagement.onStar}
              />
            );
          })}
        </div>
      </div>
      {engagement.toastPortal}
    </div>
  );
}
