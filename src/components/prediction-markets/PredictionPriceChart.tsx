"use client";

// PredictionPriceChart — multi-line SVG chart over snapshot data.
// Renders one colored line per outcome (binary = 2 lines, multi-
// outcome = up to N capped at the OUTCOME_COLORS palette length)
// with a small filled dot at the rightmost point of each line so
// users can see "where this market sits right now" at a glance.
//
// Timeframe pills (1H / 6H / 1D / 1W / 1M / ALL) re-fetch from
// /api/prediction-markets/[slug]/chart?timeframe=X and re-render
// the same line set against the new window.
//
// Empty-state handling: when a market has zero snapshots (brand
// new, never bet), we draw a flat baseline at the outcome's
// currentPrice so the chart card still reads as the chart card
// instead of a blank box. Only one snapshot lands per outcome at
// seed time, so this only really matters until the first bet.
//
// Layout: right-aligned Y-axis percentage labels match the
// Polymarket reference. X-axis labels are derived from the
// timeframe window — relative ("12m ago"), then absolute once
// timeframe spans days/weeks.

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const TIMEFRAMES = ["1H", "6H", "1D", "1W", "1M", "ALL"] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

// 6-color palette — matches CARD_LINE_COLORS in LivePredictionCard
// so the right-rail chart and the cue card mini chart speak the
// same color language. Primary is now Sigma green to stay on-brand
// with Diamond Rewards + the Geopolitics map; secondary stays
// orange so binary YES/NO read at-a-glance without the warm-cool
// pair fighting on saturation.
const OUTCOME_COLORS = [
  "#4ade80", // green-400  — binary YES, multi #1
  "#fb923c", // orange-400 — binary NO,  multi #2
  "#a78bfa", // violet-400
  "#2dd4bf", // teal-400
  "#fbbf24", // amber-400
  "#f472b6", // pink-400
] as const;

interface ChartPoint {
  t: string;
  price: string;
  volume: string;
}

interface ChartSeries {
  outcomeId: string;
  label: string;
  order: number;
  points: ChartPoint[];
}

interface ChartResponse {
  ok: boolean;
  timeframe: Timeframe;
  series: ChartSeries[];
}

export interface ActivityMarker {
  betId: string;
  createdAt: string;
  username: string;
  avatarUrl: string | null;
  priceAtBet: string;
  stakeUsdc: string;
  side: "YES" | "NO";
}

export interface PredictionPriceChartProps {
  slug: string;
  /** Outcomes from the consuming card, used to draw a flat
   *  baseline when snapshot history is empty. */
  fallbackOutcomes: Array<{
    id: string;
    label: string;
    currentPrice: string;
  }>;
  /** Floating PFP + stake markers at each bet's (timestamp,
   *  priceAtBet). Capped to top-N by stake when rendered so a
   *  busy market doesn't crowd the chart into noise. */
  activity?: ActivityMarker[];
}

export function PredictionPriceChart({
  slug,
  fallbackOutcomes,
  activity = [],
}: PredictionPriceChartProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>("1D");
  const [data, setData] = useState<ChartResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${slug}/chart?timeframe=${timeframe}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`Status ${res.status}`);
        const json = (await res.json()) as ChartResponse;
        if (cancelled) return;
        setData(json);
      } catch {
        if (cancelled) return;
        setData({ ok: false, timeframe, series: [] });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, timeframe]);

  return (
    <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3">
      <div className="flex items-center justify-between mb-2 gap-2">
        <h3 className="text-[11px] uppercase font-extrabold tracking-wider text-white/85">
          Price chart
        </h3>
        <div className="flex items-center gap-0.5">
          {TIMEFRAMES.map((tf) => {
            const selected = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={cn(
                  "px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums transition",
                  selected
                    ? "bg-white/15 text-white"
                    : "text-ink-400 hover:text-white hover:bg-ink-800"
                )}
              >
                {tf}
              </button>
            );
          })}
        </div>
      </div>

      <ChartCanvas
        loading={loading}
        series={data?.series ?? []}
        fallbackOutcomes={fallbackOutcomes}
        activity={activity}
      />

      {/* Legend — outcome label + color swatch + current price.
          Mirrors the chart line colors. */}
      <div className="mt-2 flex items-center justify-start gap-3 flex-wrap text-[10px]">
        {fallbackOutcomes.slice(0, OUTCOME_COLORS.length).map((o, i) => (
          <span
            key={o.id}
            className="inline-flex items-center gap-1 text-ink-300"
          >
            <span
              className="inline-block h-1.5 w-3 rounded-sm"
              style={{ backgroundColor: OUTCOME_COLORS[i] }}
            />
            <span className="font-bold text-white">{o.label}</span>
            <span className="tabular-nums">{pct(o.currentPrice)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── Canvas: the actual SVG ──────────────────────────────────── */

const VIEW_W = 320;
const VIEW_H = 90;
// Inner plot area — leave room for the right-aligned Y axis labels.
const PADDING = { top: 8, right: 32, bottom: 12, left: 4 };
const PLOT_W = VIEW_W - PADDING.left - PADDING.right;
const PLOT_H = VIEW_H - PADDING.top - PADDING.bottom;

function ChartCanvas({
  loading,
  series,
  fallbackOutcomes,
  activity,
}: {
  loading: boolean;
  series: ChartSeries[];
  fallbackOutcomes: PredictionPriceChartProps["fallbackOutcomes"];
  activity: ActivityMarker[];
}) {
  // Derive the effective set of (color, line points) to draw.
  // When series is empty (no snapshots in window), fall back to a
  // flat line at each outcome's currentPrice so the user still
  // sees the chart shape.
  const lines = useMemo(() => {
    if (series.length > 0) {
      return series
        .slice(0, OUTCOME_COLORS.length)
        .map((s, i) => ({
          color: OUTCOME_COLORS[i],
          label: s.label,
          points: s.points,
        }));
    }
    // Empty-state fallback: flat line at currentPrice for each
    // fallback outcome.
    return fallbackOutcomes
      .slice(0, OUTCOME_COLORS.length)
      .map((o, i) => ({
        color: OUTCOME_COLORS[i],
        label: o.label,
        points: [
          { t: "0", price: o.currentPrice, volume: "0" },
          { t: "1", price: o.currentPrice, volume: "0" },
        ],
      }));
  }, [series, fallbackOutcomes]);

  // X-domain: min/max timestamp across all series. Empty-state
  // synthetic points use "0"/"1" so the domain is [0, 1]; real
  // data uses ms-since-epoch.
  const xDomain = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const l of lines) {
      for (const p of l.points) {
        const n = Number(new Date(p.t).getTime() || Number(p.t));
        if (Number.isFinite(n)) {
          if (n < min) min = n;
          if (n > max) max = n;
        }
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
      return { min: 0, max: 1 };
    }
    return { min, max };
  }, [lines]);

  // Y is always 0..1 (price domain).
  const yRange = { min: 0, max: 1 };

  function projectX(rawT: string): number {
    const t = Number(new Date(rawT).getTime() || Number(rawT));
    if (!Number.isFinite(t)) return PADDING.left;
    const norm = (t - xDomain.min) / (xDomain.max - xDomain.min || 1);
    return PADDING.left + norm * PLOT_W;
  }
  function projectY(rawPrice: string): number {
    const p = Number(rawPrice);
    if (!Number.isFinite(p)) return PADDING.top + PLOT_H / 2;
    // Y axis is inverted in SVG (0 at top) — invert so high price
    // sits at the top.
    return PADDING.top + (1 - p) * PLOT_H;
  }

  if (loading) {
    return (
      <div className="h-[90px] flex items-center justify-center text-ink-400">
        <Loader2 size={14} className="animate-spin" />
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="w-full h-[90px]"
      role="img"
      aria-label="Prediction market price chart"
    >
      {/* Y-axis grid + labels (right-aligned, Polymarket style) */}
      {[0.25, 0.5, 0.75].map((y) => {
        const yPx = projectY(String(y));
        return (
          <g key={y}>
            <line
              x1={PADDING.left}
              x2={PADDING.left + PLOT_W}
              y1={yPx}
              y2={yPx}
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={0.5}
              strokeDasharray="2 3"
            />
            <text
              x={VIEW_W - 2}
              y={yPx + 3}
              fontSize={8}
              fill="rgba(255,255,255,0.45)"
              textAnchor="end"
              fontFamily="system-ui, sans-serif"
            >
              {Math.round(y * 100)}%
            </text>
          </g>
        );
      })}

      {/* Lines */}
      {lines.map((line, idx) => {
        if (line.points.length === 0) return null;
        const path = line.points
          .map((p, i) => {
            const x = projectX(p.t);
            const y = projectY(p.price);
            return `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
          })
          .join(" ");
        const last = line.points[line.points.length - 1];
        const lastX = projectX(last.t);
        const lastY = projectY(last.price);
        return (
          <g key={idx}>
            <path
              d={path}
              fill="none"
              stroke={line.color}
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {/* Live dot at the right end — small filled circle.
                Pulses subtly via animate. */}
            <circle cx={lastX} cy={lastY} r={2.5} fill={line.color}>
              <animate
                attributeName="r"
                values="2.5;3.5;2.5"
                dur="2s"
                repeatCount="indefinite"
              />
            </circle>
          </g>
        );
      })}

      {/* Activity markers — floating PFP + stake at each bet's
          (timestamp, priceAtBet). Cap to top-N by stake so a busy
          market doesn't crowd the chart. Renders inside the SVG
          as <image> + <text> so positioning + scaling stay in
          sync with the rest of the chart's coordinate system. */}
      {activity
        .filter((m) => Number(m.stakeUsdc) > 0)
        .sort((a, b) => Number(b.stakeUsdc) - Number(a.stakeUsdc))
        .slice(0, 5)
        .map((m) => {
          const x = projectX(m.createdAt);
          const y = projectY(m.priceAtBet);
          const stake = Number(m.stakeUsdc);
          const stakeLabel =
            stake >= 1000 ? `+$${(stake / 1000).toFixed(1)}K` : `+$${stake.toFixed(0)}`;
          const sideColor = m.side === "YES" ? "#4ade80" : "#fb923c";
          // First-letter monogram for the avatar disc. We deliberately
          // skip rendering the real avatarUrl image here because SVG
          // clip-circle on a raster image at 9px is fiddly cross-
          // browser AND the user only needs to identify "someone bet
          // here" at this scale — the comments stream below has the
          // full avatars with the usernames. The disc + side-color
          // ring + monogram reads clearly at this size.
          const monogram = (m.username[0] ?? "?").toUpperCase();
          return (
            <g key={m.betId}>
              {/* Avatar circle — side-colored ring around a dark disc */}
              <circle
                cx={x}
                cy={y}
                r={5}
                fill="#0f172a"
                stroke={sideColor}
                strokeWidth={1.5}
              />
              <text
                x={x}
                y={y + 2}
                fontSize={6}
                fontWeight={700}
                fill="white"
                textAnchor="middle"
                fontFamily="system-ui, sans-serif"
              >
                {monogram}
              </text>
              {/* Stake pill above the avatar */}
              <rect
                x={x - 14}
                y={y - 14}
                width={28}
                height={8}
                rx={2}
                fill="rgba(0,0,0,0.85)"
                stroke={sideColor}
                strokeWidth={0.5}
              />
              <text
                x={x}
                y={y - 8}
                fontSize={6}
                fontWeight={700}
                fill={sideColor}
                textAnchor="middle"
                fontFamily="system-ui, sans-serif"
              >
                {stakeLabel}
              </text>
            </g>
          );
        })}
    </svg>
  );
}

function pct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}
