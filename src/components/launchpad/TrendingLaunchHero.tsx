"use client";

// TrendingLaunchHero — large image-forward cards in a horizontal
// row at the top of /launchpad. Reference image 2 (Pump.fun home)
// renders a 5-up row of tall image cards with a market-cap badge
// overlaid top-left and a ticker chip overlaid bottom-left, plus a
// short headline UNDER each card. Same idea here.
//
// Visual rhythm:
//   • Each card is ~200×200px square on desktop; cards shrink to
//     ~160px on mobile but stay snap-scrolled.
//   • Background = the launch's imageUrl (or emoji-on-radial wash
//     when no artwork uploaded).
//   • Large market cap chip in the top-left corner, sigma-green
//     tinted so it reads at-a-glance.
//   • Ticker + name overlaid at the bottom of the image with a
//     dark gradient scrim for legibility.
//   • Below the image, a short editorial-style headline (we
//     synthesize a placeholder from the tagline; production will
//     curate these).
//
// Selection model matches the other launchpad surfaces: clicking a
// card pins it to the right rail via onSelect.

import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface TrendingLaunchHeroProps {
  tokens: FakeSigmaLaunch[];
  selectedMint: string | null;
  onSelect: (mint: string) => void;
  title?: string;
}

export function TrendingLaunchHero({
  tokens,
  selectedMint,
  onSelect,
  title = "Trending now",
}: TrendingLaunchHeroProps) {
  if (tokens.length === 0) return null;
  return (
    <section className="space-y-2">
      <header>
        <h2 className="text-[13px] font-extrabold text-white">{title}</h2>
      </header>
      {/* Horizontal snap-scroller — five cards visible on wide
          desktops, two on narrow, one on mobile. Hidden scrollbar
          per the rest of the launchpad chrome. */}
      <div className="overflow-x-auto no-scrollbar -mx-4 px-4 snap-x snap-mandatory scroll-smooth">
        <div className="inline-flex gap-3 pr-4">
          {tokens.map((token) => {
            const selected = token.mint === selectedMint;
            const up = token.change24h >= 0;
            return (
              <button
                key={token.mint}
                type="button"
                onClick={() => onSelect(token.mint)}
                className={cn(
                  "shrink-0 snap-start w-[180px] sm:w-[200px] text-left transition-all duration-150 active:scale-[0.99]",
                  selected && "scale-[1.01]"
                )}
              >
                {/* Image canvas — square, rounded, with overlays. */}
                <div
                  className={cn(
                    "relative aspect-square w-full overflow-hidden rounded-2xl border transition-colors",
                    selected
                      ? "border-green-400/55 shadow-[0_8px_28px_-10px_rgba(74,222,128,0.4)]"
                      : "border-white/10 hover:border-white/30"
                  )}
                >
                  {token.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={token.imageUrl}
                      alt=""
                      aria-hidden
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden
                      className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-ink-900 to-ink-950"
                      style={{
                        background:
                          "radial-gradient(circle at 50% 38%, rgba(74,222,128,0.22) 0%, rgba(0,0,0,0) 60%), linear-gradient(135deg, #0a0a0a, #050505)",
                      }}
                    >
                      <span
                        className="select-none leading-none"
                        style={{
                          fontSize: 88,
                          filter: "drop-shadow(0 4px 20px rgba(0,0,0,0.6))",
                          opacity: 0.95,
                        }}
                      >
                        {token.emoji}
                      </span>
                    </div>
                  )}
                  {/* Bottom scrim for ticker legibility. */}
                  <div
                    aria-hidden
                    className="absolute inset-x-0 bottom-0 h-[55%]"
                    style={{
                      background:
                        "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.85) 100%)",
                    }}
                  />
                  {/* Top-left market cap chip — sigma-green badge,
                      sets the "this token is moving" visual hook. */}
                  <div className="absolute top-2 left-2">
                    <span
                      className="inline-flex items-center px-2 h-6 rounded-full text-[11px] font-extrabold tabular-nums text-green-100 bg-green-500/25 border border-green-400/55 backdrop-blur-md"
                      style={{
                        textShadow: "0 0 6px rgba(74,222,128,0.55)",
                      }}
                    >
                      ${formatCompact(token.marketCapUsd)}
                    </span>
                  </div>
                  {/* Bottom-left ticker name. */}
                  <div className="absolute bottom-2 left-2 right-2 flex items-baseline gap-1.5">
                    <span className="text-[14px] font-extrabold text-white tracking-tight truncate">
                      {token.name}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-ink-200 shrink-0">
                      ${token.ticker}
                    </span>
                  </div>
                </div>
                {/* Editorial line under the card — short tagline.
                    Pump.fun curates these per-token; we render the
                    tagline directly until that pipeline ships. */}
                <p className="mt-1.5 text-[11px] text-ink-300 leading-snug line-clamp-2">
                  {token.tagline}
                </p>
                <p
                  className={cn(
                    "mt-0.5 text-[10px] font-extrabold tabular-nums",
                    up ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {up ? "+" : ""}
                  {token.change24h.toFixed(1)}% · 24h
                </p>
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
