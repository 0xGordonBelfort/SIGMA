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
//
// SIZES (round 31): the default "compact" canvas is the original fixed
// 320×90 viewBox — right for the ~400px rail / modal mounts, but a
// letterboxed postage stamp inside MarketViewV2's wide chart column.
// `tall` renders a MEASURED canvas instead: the viewBox tracks the
// container's real pixel width (ResizeObserver) at a fixed 340px
// height, so the plot fills the V2 chart card edge-to-edge with no
// stretching or letterboxing and type stays at natural pixel size.

import { useEffect, useMemo, useRef, useState } from "react";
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
  /** Round 31: full-height V2 canvas (measured width × 340px, larger
   *  type) for MarketViewV2's wide chart card. Default stays the
   *  compact 320×90 rail/modal canvas. */
  tall?: boolean;
  /** Round 43 — DISPLAY-ONLY chrome trim for the Docking Station's
   *  semi-expanded market view, where the whole column has to fit inside
   *  776px on a 1440×900 Mac without scrolling.
   *
   *  It changes exactly two things and NO data: the card padding drops
   *  p-3 → p-2, and the OUTCOME LEGEND is suppressed FOR BINARY MARKETS.
   *  The legend is suppressed rather than shrunk because on that surface it
   *  is a pure duplicate — the dock renders the same "Yes 19% / No 81%"
   *  pair at 20px in its own odds card 8px above this one, so the 10px copy
   *  said nothing new for 23px of height.
   *
   *  ⚠️ A market with MORE THAN TWO outcomes keeps its legend even under
   *  `dense`. The dock's odds card only ever draws two chips, but the canvas
   *  draws a line per outcome, so suppressing it there would leave
   *  unlabelled lines with no key on the surface at all.
   *
   *  Default false, so the rail / expanded-modal / MarketViewV2 mounts are
   *  byte-identical to before. Do NOT pass it on a surface that has no
   *  other price readout — the legend is that surface's only key. */
  dense?: boolean;
  /** 2026-08-06 — FILL THE HOST BOX instead of drawing at a fixed height.
   *
   *  Founder: "use all available real estate in these modals." The dock's
   *  semi-expanded market view is now a fixed-height flex column
   *  (min(884px, 100vh − 118px)) with this chart as the one flexible
   *  child, so its available height is whatever the dock's size leaves —
   *  measured at 190px on a 1680×1000 screen and 84px more than the old
   *  fixed canvas even on a 1440×900 one. A fixed 90px viewBox in that box
   *  letterboxes: `viewBox` + the default `preserveAspectRatio` scales the
   *  drawing uniformly and centres it, so the extra height would have been
   *  dead margin, not chart.
   *
   *  `fill` measures the host with a ResizeObserver — BOTH axes, where
   *  `tall` measures width only — and sets the viewBox to the real pixel
   *  box. viewBox units then equal CSS pixels, so the axis type, the line
   *  weights and the markers all stay at their natural size and nothing is
   *  stretched. (`preserveAspectRatio="none"` would have been the one-line
   *  version of this and is deliberately NOT used: it scales the Y axis
   *  independently, which distorts every stroke and every glyph.)
   *
   *  It also turns the card into a flex column so the canvas can be the
   *  flex-1 child; the header and legend stay their natural height.
   *  Default false → the rail / expanded-modal / MarketViewV2 mounts are
   *  byte-identical to before. */
  fill?: boolean;
  /** Additive (dock semi variants, 2026-08-22): series to draw when the
   *  /chart route has nothing for this slug — the card payload's bundled
   *  `chartSeries` (the /open route's snapshots, and the demo cohort's).
   *  Only used when the fetch returns an empty series; a live chart always
   *  wins. */
  fallbackSeries?: Array<{
    outcomeId: string;
    label: string;
    order: number;
    points: Array<{ t: string; price: string }>;
  }>;
}

export function PredictionPriceChart({
  slug,
  fallbackOutcomes,
  activity = [],
  tall = false,
  dense = false,
  fill = false,
  fallbackSeries,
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
    <div
      className={cn(
        "rounded-xl border border-ink-700 bg-ink-950/60",
        dense ? "p-2" : "p-3",
        // `fill` — a flex column so the canvas can take the remaining
        // height. min-h-0 is required, not cosmetic: without it this card
        // is itself a flex item whose min-height defaults to its content,
        // and it would refuse to shrink below the canvas's own size.
        fill && "flex h-full min-h-0 flex-col"
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          dense ? "mb-1.5" : "mb-2",
          fill && "shrink-0"
        )}
      >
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
        series={
          data?.series?.length
            ? data.series
            : (fallbackSeries ?? []).map((sr) => ({
                ...sr,
                points: sr.points.map((pt) => ({ t: pt.t, price: pt.price, volume: "0" })),
              }))
        }
        fallbackOutcomes={fallbackOutcomes}
        activity={activity}
        tall={tall}
        fill={fill}
      />

      {/* Legend — outcome label + color swatch + current price.
          Mirrors the chart line colors.
          ⚠️ Suppressed under `dense` ONLY FOR A BINARY MARKET. The dense host
          (the dock) renders its own YES/NO pair larger a few px above, so on a
          two-outcome market the legend is a pure duplicate. It is NOT a
          duplicate on a MULTI_OUTCOME market: the dock's odds card only ever
          draws two chips (outcomes[0]/[1]) while ChartCanvas draws a line per
          outcome, so hiding it there would leave up to four UNLABELLED lines
          with no key anywhere on the surface. An adversarial pass caught that;
          the length check is the whole fix. */}
      {(!dense || fallbackOutcomes.length > 2) && (
        <div
          className={cn(
            "mt-2 flex items-center justify-start gap-3 flex-wrap text-[10px]",
            fill && "shrink-0"
          )}
        >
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
      )}
    </div>
  );
}

/* ── Canvas: the actual SVG ──────────────────────────────────── */

// Compact (rail / modal) canvas — the original fixed geometry.
const COMPACT = {
  viewH: 90,
  padding: { top: 8, right: 32, bottom: 12, left: 4 },
  heightClass: "h-[90px]",
  axisFont: 8,
  line: 1.5,
  dot: 2.5,
} as const;
// Tall (MarketViewV2) canvas — measured width, fixed 340px height,
// type/marks at natural pixel size for the wide card.
const TALL = {
  viewH: 340,
  padding: { top: 16, right: 48, bottom: 20, left: 8 },
  heightClass: "h-[340px]",
  axisFont: 11,
  line: 2,
  dot: 3.5,
} as const;

function ChartCanvas({
  loading,
  series,
  fallbackOutcomes,
  activity,
  tall,
  fill,
}: {
  loading: boolean;
  series: ChartSeries[];
  fallbackOutcomes: PredictionPriceChartProps["fallbackOutcomes"];
  activity: ActivityMarker[];
  tall: boolean;
  fill: boolean;
}) {
  const spec = tall ? TALL : COMPACT;
  // Tall mode: the viewBox width tracks the container's real pixel
  // width so the plot fills the card exactly (aspect matches the
  // element → no letterbox, no stretch). Compact keeps the fixed 320.
  // FILL mode measures BOTH axes for the same reason in two dimensions —
  // its host is a flex-1 box whose height is decided by the dock, not by
  // this component.
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState({ w: 0, h: 0 });
  const measuredMode = tall || fill;
  useEffect(() => {
    if (!measuredMode) return;
    const el = hostRef.current;
    if (!el) return;
    const measure = () =>
      setMeasured((prev) =>
        prev.w === el.clientWidth && prev.h === el.clientHeight
          ? prev // identity-stable: a no-op resize must not re-render
          : { w: el.clientWidth, h: el.clientHeight }
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measuredMode]);
  // Floor only guards the pre-measure first frame — it must sit BELOW any
  // real column width (the 1280 two-column mount measures ~403px) or the
  // canvas letterboxes exactly like the bug this mode replaces.
  const VIEW_W = measuredMode ? Math.max(measured.w, 320) : 320;
  // Same argument on the vertical: the floor is the compact canvas the
  // dock used to draw, so the first frame (pre-measure) is never SMALLER
  // than what shipped before.
  const VIEW_H = fill ? Math.max(measured.h, spec.viewH) : spec.viewH;
  const PADDING = spec.padding;
  const PLOT_W = VIEW_W - PADDING.left - PADDING.right;
  const PLOT_H = VIEW_H - PADDING.top - PADDING.bottom;
  // Activity-marker scale — the compact sizes read as noise on the big
  // canvas, so scale the discs/pills up with it.
  const mk = tall ? 1.7 : 1;
  // Derive the effective set of (color, line points) to draw.
  // When series is empty (no snapshots in window), fall back to a
  // flat line at each outcome's currentPrice so the user still
  // sees the chart shape.
  const lines = useMemo(() => {
    // A series list whose every entry has ZERO points in the window (a
    // fresh market on a short timeframe) draws nothing — treat it like
    // the no-series case so the flat currentPrice baseline renders
    // instead of an empty plot (round 31; the tall canvas made this
    // pre-existing gap glaring).
    if (series.some((s) => s.points.length > 0)) {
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
      <div
        ref={hostRef}
        className={cn(
          // FILL takes its height from the flex row it sits in, so it must
          // NOT also carry the fixed height class — the two would fight and
          // the class would win.
          fill ? "min-h-0 flex-1" : spec.heightClass,
          "flex items-center justify-center text-ink-400"
        )}
      >
        <Loader2 size={14} className="animate-spin" />
      </div>
    );
  }

  return (
    <div ref={hostRef} className={cn(fill && "min-h-0 flex-1")}>
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className={cn("block w-full", fill ? "h-full" : spec.heightClass)}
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
              y={yPx + spec.axisFont / 2.5}
              fontSize={spec.axisFont}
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
              strokeWidth={spec.line}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {/* Live dot at the right end — small filled circle.
                Pulses subtly via animate. */}
            <circle cx={lastX} cy={lastY} r={spec.dot} fill={line.color}>
              <animate
                attributeName="r"
                values={`${spec.dot};${spec.dot + 1};${spec.dot}`}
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
                r={5 * mk}
                fill="#0f172a"
                stroke={sideColor}
                strokeWidth={1.5}
              />
              <text
                x={x}
                y={y + 2 * mk}
                fontSize={6 * mk}
                fontWeight={700}
                fill="white"
                textAnchor="middle"
                fontFamily="system-ui, sans-serif"
              >
                {monogram}
              </text>
              {/* Stake pill above the avatar */}
              <rect
                x={x - 14 * mk}
                y={y - 14 * mk}
                width={28 * mk}
                height={8 * mk}
                rx={2 * mk}
                fill="rgba(0,0,0,0.85)"
                stroke={sideColor}
                strokeWidth={0.5}
              />
              <text
                x={x}
                y={y - 8 * mk}
                fontSize={6 * mk}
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
    </div>
  );
}

function pct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}
