// Sparkline — a tiny, data-free green line chart (line + faint area + glow).
//
// This is the SAME visual idiom as the launchpad mini-chart's sparkline path,
// extracted as a standalone, dependency-free presentational component: it takes
// a raw `points: number[]` series and draws it. No data fetching, no token/mint
// coupling — the caller supplies the series (mocked in preview now; wired to the
// real token chart series in Phase 5). Pure SVG, safe server- or client-side.
import { cn } from "@/lib/utils";

export function Sparkline({
  points,
  className,
  strokeWidth = 2,
}: {
  /** Raw value series (e.g. price/market-cap samples). Needs ≥2 points. */
  points: number[];
  /** Sizing via Tailwind (e.g. "h-9 w-[120px]"). SVG stretches to fit. */
  className?: string;
  strokeWidth?: number;
}) {
  if (!points || points.length < 2) return null;

  // Fixed viewBox; preserveAspectRatio="none" stretches it to the box the
  // caller sizes via className. non-scaling-stroke keeps the line crisp.
  const w = 120;
  const h = 40;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1e-4, max - min);
  const stepX = w / (points.length - 1);
  const coords = points.map(
    (p, i) => [i * stepX, h - ((p - min) / span) * h] as const
  );
  const line = coords
    .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
    .join(" ");
  const area = `${line} L ${w} ${h} L 0 ${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn("block overflow-visible", className)}
      aria-hidden
    >
      {/* Near-invisible area wash — keep it to just the clean green line. */}
      <path d={area} fill="rgba(74,222,128,0.05)" />
      <path
        d={line}
        fill="none"
        stroke="rgb(74,222,128)"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
      />
    </svg>
  );
}
