"use client";

// FeaturedLaunchScroller — horizontal scroller of numbered tiles
// surfaced at the top of /launchpad. Mirrors Pump.fun's "Charity
// coins" strip (reference image 2): rank badge + token logo + name +
// market cap + 24h Δ% in a single compact pill.
//
// Selection model: each tile is clickable; firing onSelect pins
// that mint to the right rail (same selection state the cue-card
// grid below shares). The tile that matches `selectedMint` gets a
// sigma-green border highlight.
//
// Reference uses up to ~7 visible tiles + a "View all →" link on
// the right. We render however many tokens are passed in (the
// parent decides which ones earn "featured" — typically top-mcap
// or hand-curated).

import { useRef } from "react";
import { ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface FeaturedLaunchScrollerProps {
  tokens: FakeSigmaLaunch[];
  selectedMint: string | null;
  onSelect: (mint: string) => void;
  title?: string;
  /** Optional "View all →" link. When provided, renders the
   *  chevron CTA on the right side of the header. */
  onViewAll?: () => void;
}

export function FeaturedLaunchScroller({
  tokens,
  selectedMint,
  onSelect,
  title = "Featured launches",
  onViewAll,
}: FeaturedLaunchScrollerProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  if (tokens.length === 0) return null;

  return (
    <section className="space-y-2">
      <header className="flex items-center justify-between">
        <h2 className="inline-flex items-center gap-2 text-[13px] font-extrabold text-white">
          <span
            aria-hidden
            className="inline-flex items-center justify-center h-5 w-5 rounded-md bg-green-500/15 border border-green-400/45"
          >
            <TrendingUp
              size={11}
              className="text-green-300"
              strokeWidth={2.4}
            />
          </span>
          {title}
        </h2>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex items-center gap-1 text-[10px] uppercase font-extrabold tracking-wider text-ink-300 hover:text-white transition"
          >
            View all
            <ChevronRight size={11} />
          </button>
        )}
      </header>

      {/* Horizontal scroller. Pump.fun's tiles snap-scroll on touch;
          we use scroll-snap-x mandatory so swipes land cleanly on
          tile boundaries. Hidden scrollbar (no-scrollbar utility). */}
      <div
        ref={scrollerRef}
        className="overflow-x-auto no-scrollbar -mx-4 px-4 snap-x snap-mandatory scroll-smooth"
      >
        <div className="inline-flex gap-2 pr-4">
          {tokens.map((token, i) => {
            const selected = token.mint === selectedMint;
            const up = token.change24h >= 0;
            return (
              <button
                key={token.mint}
                type="button"
                onClick={() => onSelect(token.mint)}
                className={cn(
                  "shrink-0 snap-start h-[64px] min-w-[260px] sm:min-w-[280px] rounded-xl px-3 flex items-center gap-2.5 transition-all duration-150 text-left active:scale-[0.99]",
                  selected
                    ? "bg-green-500/10 border border-green-400/55 shadow-[0_0_16px_-4px_rgba(74,222,128,0.4)]"
                    : "bg-ink-900/60 border border-ink-700 hover:border-white/30 hover:bg-ink-900"
                )}
              >
                {/* Rank — small numeric chip in the top-left, calls
                    back to Pump.fun's "1 / 2 / 3" numbering on the
                    Charity coins row. */}
                <span
                  className={cn(
                    "shrink-0 h-5 w-5 inline-flex items-center justify-center rounded text-[10px] font-extrabold tabular-nums",
                    selected
                      ? "bg-green-500/25 text-green-200"
                      : "bg-ink-800 text-ink-400"
                  )}
                  aria-hidden
                >
                  {i + 1}
                </span>
                {/* Logo — emoji on a tinted disc. Birdeye + Pump.fun
                    both render a circular token logo here. */}
                <span
                  className={cn(
                    "inline-flex items-center justify-center h-9 w-9 rounded-full text-[18px] shrink-0 bg-ink-800 ring-1",
                    up ? "ring-green-400/45" : "ring-rose-400/45"
                  )}
                  aria-hidden
                >
                  {token.emoji}
                </span>
                {/* Ticker + name stack */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12px] font-extrabold text-white truncate">
                      ${token.ticker}
                    </span>
                    <span className="text-[11px] font-bold text-white tabular-nums shrink-0">
                      ${formatCompact(token.marketCapUsd)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] text-ink-400 truncate">
                      {token.name}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-0.5 text-[10px] font-extrabold tabular-nums shrink-0",
                        up ? "text-green-300" : "text-rose-300"
                      )}
                    >
                      {up ? (
                        <TrendingUp size={9} />
                      ) : (
                        <TrendingDown size={9} />
                      )}
                      {up ? "+" : ""}
                      {token.change24h.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
