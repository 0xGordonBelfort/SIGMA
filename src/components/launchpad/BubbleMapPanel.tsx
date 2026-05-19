"use client";

// BubbleMapPanel — Birdeye-style "live token universe" visualization
// for the top of the /dex page. Renders one bubble per live launch:
//
//   • Bubble RADIUS scales with market cap (sqrt scale so a 10×
//     larger cap reads as ~3× larger area, not a 10× monster that
//     hides every other bubble).
//   • Bubble FILL tone tracks 24h price action — Sigma green for
//     gainers, calm rose for losers, gray for flat.
//   • A click selects the token (parent owns selectedMint state
//     and drives the cue-card grid + right rail).
//
// Bubbles are positioned via a deterministic phyllotaxis-style
// arrangement (golden-angle spiral, anchor offsets keyed by index)
// so the canvas reads as "organized chaos" without any physics
// simulation cost. Selected bubble pulses with a green glow halo;
// hover state lifts the bubble + brightens its border.
//
// No external dep — pure SVG. Sized via `height` prop (defaults to
// 280px so it lines up with the chrome ratios on /prediction-markets).
//
// Replace the FAKE data flow when the on-chain indexer ships:
// `tokens` will land as live snapshots from a SWR poll against
// /api/launchpad/live.

import { useMemo } from "react";
import { Flame, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface BubbleMapPanelProps {
  tokens: FakeSigmaLaunch[];
  /** Mint of the currently-pinned token. The bubble for this mint
   *  gets a sigma-green pulsing halo and brighter stroke. */
  selectedMint: string | null;
  onSelect: (mint: string) => void;
  /** Optional height override — default 280px. */
  height?: number;
  title?: string;
}

interface BubbleLayout {
  token: FakeSigmaLaunch;
  /** SVG center coords inside the viewBox. */
  cx: number;
  cy: number;
  r: number;
  /** Cap-rank index (0 = biggest market cap), used for stroke tier. */
  rank: number;
}

const VIEW_W = 720;
const VIEW_H = 280;

export function BubbleMapPanel({
  tokens,
  selectedMint,
  onSelect,
  height = 280,
  title = "Live token universe",
}: BubbleMapPanelProps) {
  const layout = useMemo<BubbleLayout[]>(() => {
    if (tokens.length === 0) return [];
    // Sort by market cap desc so the biggest bubble lands at the
    // anchor (center) and smaller ones spiral outward. This mirrors
    // Birdeye's "biggest first, satellites around it" geometry.
    const sorted = [...tokens].sort(
      (a, b) => b.marketCapUsd - a.marketCapUsd
    );
    const maxCap = sorted[0]!.marketCapUsd || 1;
    // sqrt scale: bubble area ∝ market cap so the visual weight reads
    // proportionally even when cap spreads across orders of magnitude.
    const MIN_R = 22;
    const MAX_R = 64;
    const radii = sorted.map((t) => {
      const ratio = t.marketCapUsd / maxCap;
      return MIN_R + Math.sqrt(Math.max(0.0001, ratio)) * (MAX_R - MIN_R);
    });

    // Phyllotaxis (golden-angle) spiral — produces a visually-
    // pleasing organic packing without needing a physics simulator.
    const GOLDEN = Math.PI * (3 - Math.sqrt(5));
    const cx0 = VIEW_W / 2;
    const cy0 = VIEW_H / 2;
    // Step radius scales with the average bubble size so spacing
    // stays tight when caps cluster tightly, and loose when bubbles
    // grow large.
    const stepBase = Math.max(
      18,
      Math.min(36, radii.reduce((s, r) => s + r, 0) / radii.length * 0.9)
    );
    return sorted.map((t, i) => {
      // First bubble pinned to center — biggest market cap reads as
      // the "anchor planet" of the universe.
      if (i === 0) return { token: t, cx: cx0, cy: cy0, r: radii[i]!, rank: 0 };
      const angle = i * GOLDEN;
      // Radial distance grows ~sqrt(i) so density stays roughly
      // constant as the spiral spreads outward.
      const dist = stepBase * Math.sqrt(i + 1) * 1.2;
      let cx = cx0 + dist * Math.cos(angle);
      let cy = cy0 + dist * Math.sin(angle);
      // Keep bubbles inside the viewBox — clamp with a small margin
      // so the stroke doesn't get clipped at the canvas edge.
      const margin = radii[i]! + 6;
      cx = Math.max(margin, Math.min(VIEW_W - margin, cx));
      cy = Math.max(margin, Math.min(VIEW_H - margin, cy));
      return { token: t, cx, cy, r: radii[i]!, rank: i };
    });
  }, [tokens]);

  // Tally row — "X live launches · Y total holders · $Z 24h volume"
  // — sits in the panel header so the user gets a quick snapshot of
  // the universe before they read individual bubbles.
  const stats = useMemo(() => {
    const holders = tokens.reduce((s, t) => s + t.holders, 0);
    const volume = tokens.reduce((s, t) => s + t.volumeUsd24h, 0);
    return {
      launches: tokens.length,
      holders,
      volume,
    };
  }, [tokens]);

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
      {/* Header — title + condensed live stats. Matches the cadence
          of ElectionMapPanel's chrome so the two surfaces read as
          siblings even though one is geographic and the other is
          financial. */}
      <header className="px-3.5 py-2.5 flex items-center justify-between gap-3 border-b border-ink-700/70">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-500/15 border border-green-400/40 shrink-0"
            aria-hidden
          >
            <Flame
              size={14}
              className="text-green-300"
              strokeWidth={2}
              style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
            />
          </span>
          <div className="min-w-0">
            <h3 className="text-[13px] font-extrabold text-white leading-tight truncate">
              {title}
            </h3>
            <p className="text-[10px] text-ink-400 leading-tight">
              Bubble size = market cap · tone = 24h
            </p>
          </div>
        </div>
        <div className="hidden sm:flex items-center gap-3 text-[10px] tabular-nums">
          <span className="text-ink-300">
            <span className="text-white font-bold">{stats.launches}</span>{" "}
            launches
          </span>
          <span className="text-ink-300">
            <span className="text-white font-bold">
              {formatCompact(stats.holders)}
            </span>{" "}
            holders
          </span>
          <span className="text-ink-300">
            <span className="text-white font-bold">
              ${formatCompact(stats.volume)}
            </span>{" "}
            24h
          </span>
        </div>
      </header>

      {/* SVG canvas — preserveAspectRatio="xMidYMid meet" + viewBox
          lets the canvas scale fluidly with main's width. Background
          is a soft radial vignette so the center of the universe
          reads as slightly brighter than the edges (depth cue). */}
      <div
        className="relative"
        style={{ height }}
      >
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(74,222,128,0.05) 0%, rgba(0,0,0,0) 60%)",
          }}
        />
        {/* Faint dot-grid backdrop — Birdeye uses a similar texture
            so the bubbles read as floating in a "lattice" rather
            than a flat plane. Pure CSS, no extra DOM cost. */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.22]"
          style={{
            backgroundImage:
              "radial-gradient(circle, rgba(255,255,255,0.18) 1px, transparent 1.5px)",
            backgroundSize: "18px 18px",
          }}
        />
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="xMidYMid meet"
          className="relative w-full h-full"
          role="img"
          aria-label="Live token bubble map"
        >
          {layout.map((b) => {
            const selected = b.token.mint === selectedMint;
            // Tone palette tracks 24h change. Three buckets:
            //   ≥ +1.0%  → green   (gainers)
            //   ≤ -1.0%  → rose    (losers)
            //   in-band  → gray    (flat / sideways)
            const tone =
              b.token.change24h >= 1
                ? "green"
                : b.token.change24h <= -1
                  ? "rose"
                  : "gray";
            const fill =
              tone === "green"
                ? "rgba(34,197,94,0.18)"
                : tone === "rose"
                  ? "rgba(244,63,94,0.18)"
                  : "rgba(148,163,184,0.16)";
            const stroke =
              tone === "green"
                ? "rgba(74,222,128,0.85)"
                : tone === "rose"
                  ? "rgba(251,113,133,0.85)"
                  : "rgba(203,213,225,0.7)";
            // Selected bubble brightens stroke + adds drop-shadow.
            // Pulsing halo is a separate <circle> behind the main
            // bubble so the halo can animate independently.
            return (
              <g
                key={b.token.mint}
                className="cursor-pointer transition-transform duration-200 hover:-translate-y-0.5"
                onClick={() => onSelect(b.token.mint)}
                style={{ transformOrigin: `${b.cx}px ${b.cy}px` }}
              >
                {selected && (
                  <circle
                    cx={b.cx}
                    cy={b.cy}
                    r={b.r + 6}
                    fill="none"
                    stroke="rgba(74,222,128,0.55)"
                    strokeWidth={1.2}
                    className="lp-bubble-halo"
                  />
                )}
                <circle
                  cx={b.cx}
                  cy={b.cy}
                  r={b.r}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={selected ? 2.4 : 1.4}
                  style={{
                    filter: selected
                      ? "drop-shadow(0 0 10px rgba(74,222,128,0.6))"
                      : undefined,
                    transition: "all 200ms ease-out",
                  }}
                />
                {/* Bubble label — emoji + ticker, stacked. Hide the
                    text on bubbles smaller than 32px radius because
                    it'd overflow the circle and read as visual noise. */}
                {b.r >= 32 ? (
                  <>
                    <text
                      x={b.cx}
                      y={b.cy - 4}
                      textAnchor="middle"
                      fontSize={Math.min(22, b.r * 0.42)}
                      style={{ userSelect: "none" }}
                    >
                      {b.token.emoji}
                    </text>
                    <text
                      x={b.cx}
                      y={b.cy + b.r * 0.42}
                      textAnchor="middle"
                      fontSize={Math.min(11, b.r * 0.22)}
                      fontWeight={800}
                      fill="rgba(255,255,255,0.95)"
                      style={{ userSelect: "none" }}
                    >
                      {b.token.ticker}
                    </text>
                  </>
                ) : (
                  <text
                    x={b.cx}
                    y={b.cy + 3}
                    textAnchor="middle"
                    fontSize={Math.min(16, b.r * 0.6)}
                    style={{ userSelect: "none" }}
                  >
                    {b.token.emoji}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Inline legend — quick read on what bubble color = what.
          Sits below the SVG so it doesn't fight the canvas for space. */}
      <div className="px-3.5 py-2 flex items-center justify-between gap-3 border-t border-ink-700/70 text-[10px] text-ink-400">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden
              className="h-2 w-2 rounded-full"
              style={{
                background: "rgba(74,222,128,0.85)",
                boxShadow: "0 0 6px rgba(74,222,128,0.7)",
              }}
            />
            <TrendingUp size={10} className="text-green-300" />
            Gainers
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden
              className="h-2 w-2 rounded-full"
              style={{
                background: "rgba(251,113,133,0.85)",
                boxShadow: "0 0 6px rgba(244,63,94,0.6)",
              }}
            />
            <TrendingDown size={10} className="text-rose-300" />
            Losers
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden
              className="h-2 w-2 rounded-full bg-slate-400/70"
            />
            Flat
          </span>
        </div>
        <span className="hidden sm:inline">Click a bubble to pin token</span>
      </div>
    </div>
  );
}

/** Compact number formatter — 1234 → "1.2K", 1234567 → "1.2M". Used
 *  for the header stats row and bubble labels alike. */
function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
