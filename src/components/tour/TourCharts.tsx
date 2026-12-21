"use client";

// The tour's three drawn charts, ported from the approved canvas generator
// (gen.py fomo_chart, geo_chart, thesis_graph): FOMO-style green line charts
// on Morfi's dotted grid, never candlesticks. Each takes its viewBox size
// (the phone or the web board's) and draws fluid: width 100%, height auto.
//
// The two price series are gen.py's _series() output, copied (Python's seeded
// gauss cannot be reproduced in JS). Text inherits the overlay's Inter.
import type { CSSProperties } from "react";
import { useSvgId } from "./TourBits";

interface ChartProps {
  w: number;
  h: number;
}

type Pt = readonly [number, number];

const FLUID: CSSProperties = { display: "block", width: "100%", height: "auto" };
const MONO = "ui-monospace, Menlo, monospace";

/** _series(44, seed 11, 0.5763 → 0.7400, vol 0.0115), last point forced. */
const GOAT = [
  0.56222, 0.57214, 0.58578, 0.57742, 0.56348, 0.57006, 0.58117, 0.59604, 0.57955, 0.5694,
  0.58712, 0.59651, 0.61564, 0.62233, 0.61522, 0.6101, 0.64093, 0.62851, 0.61649, 0.6064,
  0.61579, 0.62369, 0.62448, 0.62979, 0.63854, 0.65043, 0.66412, 0.66411, 0.64285, 0.66008,
  0.64817, 0.65697, 0.6493, 0.66341, 0.66509, 0.67949, 0.72588, 0.71813, 0.7256, 0.70738,
  0.71007, 0.72477, 0.72734, 0.74,
];

/** _series(40, seed 7, 43130 → 44040, vol 140), last point forced. */
const BTC = [
  43094.18, 43180.81, 43133.86, 43095.66, 42989.87, 43029.13, 43244.0, 43286.35, 43404.23,
  43373.2, 43380.95, 43363.33, 43100.44, 43297.96, 43379.4, 43436.95, 43174.38, 43012.89,
  43041.27, 43127.03, 43297.91, 43364.31, 43494.72, 43422.82, 43521.7, 43605.51, 43520.49,
  43811.75, 43840.97, 43960.11, 43791.12, 43681.42, 43680.73, 43725.7, 43869.31, 43917.14,
  43862.07, 43769.46, 43786.17, 44040,
];

/** The thesis market's Yes line, in percent; No is its complement. */
const YES = [50, 52, 51, 54, 53, 56, 54.5, 58, 57, 60, 58.5, 61, 60, 62.5, 62];
const NO = YES.map((v) => 100 - v);

/** Yes blue, No orange (founder, 2026-12-20: "yes is blue, no is orange,
 *  not green"), the colours the app's thesis dock gives the two sides
 *  (DockMarketSemiRedesign). */
const YES_BLUE = "#38bdf8";
const NO_ORANGE = "#fb923c";

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** gen.py _smooth: Catmull-Rom through every point, ends repeated. */
function smooth(pts: readonly Pt[]): string {
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let k = 0; k < pts.length - 1; k++) {
    const p0 = k > 0 ? pts[k - 1] : pts[k];
    const p1 = pts[k];
    const p2 = pts[k + 1];
    const p3 = k + 2 < pts.length ? pts[k + 2] : p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${f1(c1x)} ${f1(c1y)} ${f1(c2x)} ${f1(c2y)} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d;
}

/** A price series laid across the plot band, as gen.py scales it. */
function plot(vals: readonly number[], w: number, top: number, bot: number, lo: number, hi: number): Pt[] {
  return vals.map((v, k) => [(k * (w - 26)) / (vals.length - 1), bot - ((v - lo) / (hi - lo)) * (bot - top)] as const);
}

function Defs({
  id,
  fillFrom,
  blur,
  color = "#4ade80",
}: {
  id: string;
  fillFrom: number;
  blur: number;
  /** The line's colour, for the fill under it. */
  color?: string;
}) {
  return (
    <defs>
      <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={fillFrom} />
        <stop offset="100%" stopColor={color} stopOpacity={0} />
      </linearGradient>
      <pattern id={`${id}d`} width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="7" cy="7" r="0.9" fill="#ffffff" fillOpacity={0.07} />
      </pattern>
      <filter id={`${id}g`} x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation={blur} />
      </filter>
    </defs>
  );
}

/** Slide 1: $GOAT (the app's demo coin), a $500 buy earning 100 diamonds
 *  (TRADE_DIAMONDS_PER_USD 0.2). */
export function FomoChart({ w, h }: ChartProps) {
  const id = useSvgId("fc");
  const top = 84;
  const bot = h - 60;
  const lo = Math.min(...GOAT) - 0.02;
  const hi = Math.max(...GOAT) + 0.012;
  const pts = plot(GOAT, w, top, bot, lo, hi);
  const line = smooth(pts);
  const [ex, ey] = pts[pts.length - 1];
  const area = `${line} L${f1(ex)} ${h} L0 ${h} Z`;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="$GOAT line chart, up 28.4 percent; a $500 buy earns 100 diamonds"
      style={FLUID}
    >
      <Defs id={id} fillFrom={0.3} blur={3.5} />
      <rect width={w} height={h} fill={`url(#${id}d)`} />
      <circle cx="34" cy="38" r="18" fill="#27272a" />
      <text x="34" y="43" textAnchor="middle" fontSize="15" fontWeight="800" fill="#ffffff">
        G
      </text>
      <text x="62" y="33" fontSize="16" fontWeight="700" fill="#ffffff">
        $GOAT
      </text>
      <text x="62" y="52" fontSize="12.5" fontWeight="500" fill="#8b8b94">
        $740M MC
      </text>
      <text x={w - 16} y="33" textAnchor="end" fontSize="17" fontWeight="700" fill="#ffffff">
        $0.7400
      </text>
      <text x={w - 16} y="52" textAnchor="end" fontSize="13" fontWeight="600" fill="#4ade80">
        {"\u25b2 28.40%"}
      </text>
      <path d={area} fill={`url(#${id}f)`} />
      <path d={line} fill="none" stroke="#4ade80" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={f1(ex)} cy={f1(ey)} r="9" fill="#4ade80" opacity={0.5} filter={`url(#${id}g)`} />
      <circle cx={f1(ex)} cy={f1(ey)} r="8.5" fill="none" stroke="#4ade80" strokeOpacity={0.45} />
      <circle cx={f1(ex)} cy={f1(ey)} r="4.5" fill="#4ade80" />
      <rect
        x="14"
        y={top}
        width="196"
        height="28"
        rx="14"
        fill="#4ade80"
        fillOpacity={0.12}
        stroke="#4ade80"
        strokeOpacity={0.45}
      />
      <g
        transform={`translate(24 ${top + 9}) scale(0.62)`}
        fill="none"
        stroke="#86efac"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d="M12 2 L21 10 L12 22 L3 10 Z" strokeWidth="2" fill="#86efac" fillOpacity={0.15} />
        <path d="M3 10 L21 10" strokeWidth="1.8" />
      </g>
      <text x="44" y={top + 18.5} fontSize="12.5" fontWeight="600" fill="#bbf7d0">
        {"+100 diamonds \u00b7 $500 buy"}
      </text>
      {["1H", "1D", "1W", "1M", "All"].map((label, k) => {
        const cx = w / 2 + (k - 2) * 56;
        const on = label === "1D";
        return (
          <g key={label}>
            {on ? <rect x={Math.round(cx - 22)} y={h - 44} width="44" height="28" rx="14" fill="#1f1f23" /> : null}
            <text
              x={Math.round(cx)}
              y={h - 25}
              textAnchor="middle"
              fontSize="13"
              fontWeight={on ? 700 : 600}
              fill={on ? "#ffffff" : "#8b8b94"}
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Slide 2: the chart stays open in every region; Long is greyed out over the
 *  app's own region line (REGION_LINE, useTesterPerps.ts). */
export function GeoChart({ w, h }: ChartProps) {
  const id = useSvgId("gc");
  const top = 80;
  const bot = h - 132;
  const lo = Math.min(...BTC) - 120;
  const hi = Math.max(...BTC) + 60;
  const pts = plot(BTC, w, top, bot, lo, hi);
  const line = smooth(pts);
  const [ex, ey] = pts[pts.length - 1];
  const area = `${line} L${f1(ex)} ${bot + 8} L0 ${bot + 8} Z`;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="BTC perp line chart, up 2.1 percent this week; Long BTC is unavailable: Trading isn't available in your region."
      style={FLUID}
    >
      <Defs id={id} fillFrom={0.28} blur={3.5} />
      <rect width={w} height={h} fill={`url(#${id}d)`} />
      <circle cx="34" cy="38" r="18" fill="#f7931a" />
      <text x="34" y="44" textAnchor="middle" fontSize="17" fontWeight="800" fill="#ffffff">
        {"\u20bf"}
      </text>
      <text x="62" y="33" fontSize="16" fontWeight="700" fill="#ffffff">
        BTC-PERP
      </text>
      <text x="62" y="52" fontSize="12.5" fontWeight="500" fill="#8b8b94">
        {"40\u00d7 \u00b7 Perps"}
      </text>
      <text x={w - 16} y="33" textAnchor="end" fontSize="17" fontWeight="700" fill="#ffffff">
        $44,040
      </text>
      <text x={w - 16} y="52" textAnchor="end" fontSize="13" fontWeight="600" fill="#4ade80">
        {"\u25b2 2.10% \u00b7 1W"}
      </text>
      <path d={area} fill={`url(#${id}f)`} />
      <path d={line} fill="none" stroke="#4ade80" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={f1(ex)} cy={f1(ey)} r="9" fill="#4ade80" opacity={0.5} filter={`url(#${id}g)`} />
      <circle cx={f1(ex)} cy={f1(ey)} r="4.5" fill="#4ade80" />
      <rect x="14" y={h - 104} width={w - 28} height="48" rx="16" fill="#1f1f23" />
      <text x={Math.round(w / 2)} y={h - 74} textAnchor="middle" fontSize="16" fontWeight="700" fill="#8b8b94">
        Long BTC
      </text>
      <text x="16" y={h - 26} fontSize="12" fontWeight="600" fill="#fb7185">
        {"Trading isn't available in your region."}
      </text>
    </svg>
  );
}

/** Slide 4: the thesis market's Yes line, with Morfi's dashed line where it
 *  opened at 50%, the ringed end dot, the % axis and Live / 1H / All. */
export function ThesisGraph({ w, h }: ChartProps) {
  const id = useSvgId("tg");
  const x0 = 16;
  const x1 = w - 64;
  const y0 = 76;
  const y1 = h - 46;
  const lo = 30;
  const hi = 70;
  const yp = (v: number) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
  const xp = (k: number) => x0 + (k * (x1 - x0)) / (YES.length - 1);
  const pts: Pt[] = YES.map((v, k) => [xp(k), yp(v)] as const);
  const noPts: Pt[] = NO.map((v, k) => [xp(k), yp(v)] as const);
  const line = smooth(pts);
  const noLine = smooth(noPts);
  const [ex, ey] = pts[pts.length - 1];
  const [nx, ny] = noPts[noPts.length - 1];
  const area = `${line} L${f1(ex)} ${y1} L${x0} ${y1} Z`;
  const t = yp(50);
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="Thesis market graph: Yes 62 percent, No 38 percent, opened at 50 percent"
      style={FLUID}
    >
      <Defs id={id} fillFrom={0.26} blur={3} color={YES_BLUE} />
      <rect width={w} height={h} fill={`url(#${id}d)`} />
      <text x="16" y="28" fontSize="14" fontWeight="600" fill="#ffffff">
        Will SOL close above $250 this week?
      </text>
      <circle cx="20" cy="49" r="4" fill={YES_BLUE} />
      <text x="30" y="53" fontSize="12" fill="#c4c4cc">
        {"Yes "}
        <tspan fill="#ffffff" fontWeight="600">
          62.0%
        </tspan>
      </text>
      <circle cx="112" cy="49" r="4" fill={NO_ORANGE} />
      <text x="122" y="53" fontSize="12" fill="#c4c4cc">
        {"No "}
        <tspan fill="#ffffff" fontWeight="600">
          38.0%
        </tspan>
      </text>
      {[65, 55, 45, 35].map((v) => (
        <text key={v} x={w - 14} y={f1(yp(v) + 4)} textAnchor="end" fontSize="10.5" fill="#8b8b94" fontFamily={MONO}>
          {`${v}.00%`}
        </text>
      ))}
      {/* Where it opened: neutral, so it never reads as the orange No. */}
      <line x1={x0} y1={f1(t)} x2={w - 64} y2={f1(t)} stroke="#a1a1aa" strokeWidth="1.4" strokeDasharray="5 4" />
      <rect
        x={w - 60}
        y={f1(t - 10)}
        width="48"
        height="20"
        rx="10"
        fill="rgba(255,255,255,0.06)"
        stroke="rgba(255,255,255,0.22)"
      />
      <text x={w - 36} y={f1(t + 4)} textAnchor="middle" fontSize="11" fontWeight="600" fill="#d4d4d8">
        50%
      </text>
      <path d={area} fill={`url(#${id}f)`} />
      <path d={noLine} fill="none" stroke={NO_ORANGE} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={f1(nx)} cy={f1(ny)} r="3.5" fill={NO_ORANGE} />
      <path d={line} fill="none" stroke={YES_BLUE} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={f1(ex)} cy={f1(ey)} r="8" fill={YES_BLUE} opacity={0.5} filter={`url(#${id}g)`} />
      <circle cx={f1(ex)} cy={f1(ey)} r="8" fill="none" stroke={YES_BLUE} strokeOpacity={0.45} />
      <circle cx={f1(ex)} cy={f1(ey)} r="4" fill={YES_BLUE} />
      <text x="16" y={h - 16} fontSize="11" fill="#8b8b94">
        {"Thesis market \u00b7 opened after a trade"}
      </text>
      <rect x={w - 110} y={h - 32} width="96" height="24" rx="12" fill="#1c1c1f" />
      <text x={w - 92} y={h - 16} fontSize="11" fill="#8b8b94">
        Live
      </text>
      <text x={w - 64} y={h - 16} fontSize="11" fill="#8b8b94">
        1H
      </text>
      <text x={w - 38} y={h - 16} fontSize="11" fontWeight="600" fill="#ffffff">
        All
      </text>
    </svg>
  );
}
