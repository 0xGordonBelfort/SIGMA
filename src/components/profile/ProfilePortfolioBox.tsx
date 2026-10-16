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
//   • THE WINDOW'S MOVE directly beneath it, green up / red down, with the
//     window's own label ("24h") trailing in grey.
//   • 24H / 7D / 30D in the top right. They are REAL: each window is its own
//     series and its own delta (lib/profile-demo), so switching re-draws and
//     re-prices. Nothing here is a dead control.
//   • THE CHART takes the space — a big line plus the area wash under it,
//     coloured by the window's direction exactly as FOMO colours its own
//     (green on an up window, red on a down one; their 24h-down screenshot
//     is red, their 7d-up screenshot green).
//   • TOTAL CASH at the foot behind the house hollow money mark in a
//     square-rounded tile, label over value.
//
// The widget only renders when the header is handed a portfolio, which today
// means DEMO_MODE (src/lib/profile-demo.ts) — that gate, not a chip, is what
// keeps fixture money off a real user's profile. The Positions and Holdings
// tabs below carry their own "Demo data" chip for the lists they draw.

import { useId, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";

/** The three windows the tabs switch between. Mirrors profile-demo's
 *  PortfolioRange — kept structural so the real feed can fill it later. */
export type PortfolioRange = "24h" | "7d" | "30d";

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

const RANGES: { id: PortfolioRange; tab: string; suffix: string }[] = [
  { id: "24h", tab: "24H", suffix: "24h" },
  { id: "7d", tab: "7D", suffix: "7d" },
  { id: "30d", tab: "30D", suffix: "30d" },
];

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
  const [range, setRange] = useState<PortfolioRange>("24h");
  const active = RANGES.find((r) => r.id === range) ?? RANGES[0];
  const series = portfolio.ranges[range];
  const up = series.changeUsd >= 0;
  const [value, cents] = splitUsd(portfolio.valueUsd);
  const [cashWhole, cashCents] = splitUsd(portfolio.cashUsd);

  return (
    <div data-testid="profile-portfolio-box" className="mt-4">
      {/* Headline + window tabs on one line, the way FOMO stacks them. */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[34px] font-extrabold leading-none tracking-[-0.02em] text-white tabular-nums">
            {value}
            <span className="text-ink-500">{cents}</span>
          </div>
          <div className="mt-2 text-[13.5px] font-semibold tabular-nums">
            <span className={up ? "text-green-400" : "text-rose-400"}>
              {signedUsd(series.changeUsd)}
            </span>{" "}
            <span className="text-ink-500">{active.suffix}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-ink-900/80 p-0.5">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRange(r.id)}
              aria-pressed={r.id === range}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-bold tabular-nums transition-colors",
                r.id === range
                  ? "bg-ink-700 text-white"
                  : "text-ink-400 hover:text-ink-200"
              )}
            >
              {r.tab}
            </button>
          ))}
        </div>
      </div>

      <PortfolioChart points={series.points} up={up} />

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

/** The line and the wash under it. Pure SVG, no library: one path for the
 *  stroke, the same path closed to the baseline for the gradient fill. */
function PortfolioChart({ points, up }: { points: number[]; up: boolean }) {
  const gradientId = useId();
  const w = 600;
  const h = 190;
  const stroke = up ? "rgb(74,222,128)" : "rgb(248,113,113)";

  const { line, area } = useMemo(() => {
    if (!points || points.length < 2) return { line: "", area: "" };
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = Math.max(1e-4, max - min);
    // 6px of headroom top and bottom so the stroke never clips on the peak.
    const stepX = w / (points.length - 1);
    const coords = points.map(
      (p, i) => [i * stepX, 6 + (h - 12) * (1 - (p - min) / span)] as const
    );
    const d = coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
    return {
      line: d,
      area: `${d} L ${w} ${h} L 0 ${h} Z`,
    };
  }, [points]);

  if (!line) return null;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="mt-3 block h-[190px] w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.22" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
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
