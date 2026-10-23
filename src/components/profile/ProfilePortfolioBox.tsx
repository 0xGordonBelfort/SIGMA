"use client";

// ProfilePortfolioBox — the account's book at the top of the profile, built
// as a 1:1 copy of the FOMO portfolio widget (founder reference, 2026-10-06):
//
//   • FREESTANDING. No border, no plate, no backdrop — it sits directly on
//     the page the way FOMO's does. (The earlier bordered card was the
//     approximation this replaced.)
//   • VALUE, large and bold, with the CENTS dropped to the muted ink tone —
//     FOMO renders "$3,737,210" white and ".79" grey, which is what makes
//     the figure read as money rather than as a long number.
//   • THE OVERALL MOVE directly beneath it, green up / red down — the
//     account's whole-life delta (value − invested), no window label.
//     Founder 2026-10-23 (beta items 11 + 12): the 24H / 7D / 30D toggles
//     are GONE — overall portfolio value only, matching FOMO — and the
//     chart is a clean stroke, no gradient wash under the line.
//   • THE CHART takes the space — a big line coloured by the overall
//     direction (green up, red down), stroke only.
//   • TOTAL CASH at the foot behind the house hollow money mark in a
//     square-rounded tile, label over value.
//
// The widget only renders when the header is handed a portfolio, which today
// means DEMO_MODE (src/lib/profile-demo.ts) — that gate, not a chip, is what
// keeps fixture money off a real user's profile. The Positions and Holdings
// tabs below carry their own "Demo data" chip for the lists they draw.

import { useMemo } from "react";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";

/** The series the data layer still carries per window (profile-demo keeps
 *  all three); the widget draws the longest one as the overall picture
 *  and never offers a toggle (beta item 11). */
export type PortfolioRange = "24h" | "7d" | "30d";

/** The widest window on offer — what "overall" draws. */
export const OVERALL_RANGE: PortfolioRange = "30d";

export interface PortfolioSeries {
  /** Oldest → newest samples, ending at the headline value. */
  points: number[];
  /** That window's dollar move. */
  changeUsd: number;
}

export interface ProfilePortfolio {
  valueUsd: number;
  cashUsd: number;
  investedUsd: number;
  ranges: Record<PortfolioRange, PortfolioSeries>;
}

/** "$3,737,210" + ".79" — split so the cents can take the muted tone. */
function splitUsd(n: number): [string, string] {
  const [whole, cents] = Math.abs(n)
    .toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    .split(".");
  return [`${n < 0 ? "-" : ""}$${whole}`, `.${cents}`];
}

/** "+$212,461.04" / "-$152,483.07" — sign first, then the dollar. */
function signedUsd(n: number): string {
  const [whole, cents] = splitUsd(Math.abs(n));
  return `${n < 0 ? "-" : "+"}${whole}${cents}`;
}

export function ProfilePortfolioBox({
  portfolio,
}: {
  portfolio: ProfilePortfolio;
}) {
  // Overall only (beta item 11): the whole-life delta is value − invested,
  // and the widest series on offer is the picture. No window state, no tabs.
  const series = portfolio.ranges[OVERALL_RANGE] ?? portfolio.ranges["7d"] ?? portfolio.ranges["24h"];
  const overallChangeUsd = portfolio.valueUsd - portfolio.investedUsd;
  const up = overallChangeUsd >= 0;
  const [value, cents] = splitUsd(portfolio.valueUsd);
  const [cashWhole, cashCents] = splitUsd(portfolio.cashUsd);

  return (
    <div data-testid="profile-portfolio-box" className="mt-4">
      <div className="min-w-0">
        <div className="text-[34px] font-extrabold leading-none tracking-[-0.02em] text-white tabular-nums">
          {value}
          <span className="text-ink-500">{cents}</span>
        </div>
        <div className="mt-2 text-[13.5px] font-semibold tabular-nums" data-testid="profile-portfolio-overall">
          <span className={up ? "text-green-400" : "text-rose-400"}>
            {signedUsd(overallChangeUsd)}
          </span>{" "}
          <span className="text-ink-500">all time</span>
        </div>
      </div>

      <PortfolioChart points={series?.points ?? []} up={up} />
      {/* The figure above is whole-life; the widest series on offer is 30
          days — the line says so rather than passing for all time. */}
      <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-wide text-ink-600">
        Last 30 days
      </div>

      {/* Total cash — the house hollow money mark in a square-rounded tile
          (founder 2026-10-06: the app's corner language, not a circle), the
          same glyph the semi-expanded trading dock carries in its footer.
          Sized to fill the tile without crowding its border, and washed back
          to the muted ink tone so the mark sits level with the ring instead
          of shouting over it. */}
      <div className="mt-1 flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-800 text-ink-400 ring-1 ring-inset ring-white/10">
          <HollowDollarIcon size={26} />
        </span>
        <div className="min-w-0">
          <div className="text-[12.5px] text-ink-400">Total cash</div>
          <div className="text-[17px] font-extrabold leading-tight text-white tabular-nums">
            {cashWhole}
            <span className="text-ink-500">{cashCents}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The line, and only the line (beta item 12: no gradient wash under it —
 *  a clean stroke, like FOMO). Pure SVG, no library. */
function PortfolioChart({ points, up }: { points: number[]; up: boolean }) {
  const w = 600;
  const h = 190;
  const stroke = up ? "rgb(74,222,128)" : "rgb(248,113,113)";

  const line = useMemo(() => {
    if (!points || points.length < 2) return "";
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = Math.max(1e-4, max - min);
    // 6px of headroom top and bottom so the stroke never clips on the peak.
    const stepX = w / (points.length - 1);
    const coords = points.map(
      (p, i) => [i * stepX, 6 + (h - 12) * (1 - (p - min) / span)] as const
    );
    return coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
  }, [points]);

  if (!line) return null;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="mt-3 block h-[190px] w-full"
      aria-hidden
      data-testid="profile-portfolio-chart"
    >
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        style={{ filter: `drop-shadow(0 0 5px ${stroke}66)` }}
      />
    </svg>
  );
}
