"use client";

// TrendingCueRail — a slim, always-on "what's hot" strip pinned to the top
// of the Sigma Terminal (every board tab). The cue cards are small and
// auto-scroll in a slow, seamless forever-loop marquee; hovering pauses the
// loop and expands a richer mini-modal (bigger art + MC / 24h% / Vol /
// holders) for the token under the cursor. Clicking opens the EXISTING
// detail modal via the parent's onOpen.
//
// The marquee track holds the trending set twice and translates from 0 to
// -50%, so the seam is invisible. The wrapper clips horizontally
// (overflow-x-clip) while leaving the vertical axis visible, so the
// hover modal can drop below the strip without being scroll-clipped.

import {
  AlarmClock,
  BarChart3,
  Bot,
  Flame,
  Rocket,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { type TerminalEntry } from "./terminalData";
import { rankEntriesByTrending } from "@/lib/terminal/trendingScore";
import {
  useTerminalColumns,
  type TerminalColumns,
} from "@/lib/terminal/useTerminalColumns";

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

/* ── Top-rail categories ───────────────────────────────────────────
 * The top "what's hot" strip can swap its CONTENT (not its layout)
 * between several signals, chosen via the dropdown next to the search
 * bar. Each category supplies its own ranking, label, icon and accent
 * colour so the strip re-themes to read as that signal. The bottom
 * "Top Communities" rail is unaffected. */
export type TrendingCategory =
  | "trending"
  | "gainers"
  | "volume"
  | "golden"
  | "bigred"
  | "agent"
  | "presale";

interface TrendingCategoryMeta {
  id: TrendingCategory;
  label: string;
  icon: LucideIcon;
  /** Tailwind class fragments — written out in full so the JIT keeps
   *  them. `text`/`border`/`bg` theme the section header tile; `badge`
   *  themes the hover-modal rank pill. */
  accent: { text: string; border: string; bg: string; badge: string };
}

export const TRENDING_CATEGORIES: TrendingCategoryMeta[] = [
  {
    id: "trending",
    label: "Trending Now",
    icon: Flame,
    accent: {
      text: "text-orange-300",
      border: "border-orange-400/50",
      bg: "bg-orange-400/10",
      badge: "bg-orange-400",
    },
  },
  {
    id: "gainers",
    label: "Top Gainers",
    icon: TrendingUp,
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  {
    id: "volume",
    label: "Top Volume",
    icon: BarChart3,
    accent: {
      text: "text-sky-300",
      border: "border-sky-400/50",
      bg: "bg-sky-400/10",
      badge: "bg-sky-400",
    },
  },
  {
    id: "golden",
    label: "Golden Hour",
    icon: AlarmClock,
    accent: {
      text: "text-yellow-300",
      border: "border-yellow-400/50",
      bg: "bg-yellow-400/10",
      badge: "bg-yellow-400",
    },
  },
  {
    id: "bigred",
    // Big Red — the contract's buyback feature. Icon matches the one used
    // on the Q cards / create-token modal (Target).
    label: "Big Red",
    icon: Target,
    accent: {
      text: "text-rose-300",
      border: "border-rose-400/50",
      bg: "bg-rose-400/10",
      badge: "bg-rose-400",
    },
  },
  {
    id: "agent",
    // Tokenized Agent contract feature — Bot icon, matching the Q cards /
    // create-token modal. Green accent so the icon reads green.
    label: "Agent Tokens",
    icon: Bot,
    accent: {
      text: "text-green-300",
      border: "border-green-400/50",
      bg: "bg-green-400/10",
      badge: "bg-green-400",
    },
  },
  {
    id: "presale",
    label: "Pre-Sales",
    icon: Rocket,
    accent: {
      text: "text-blue-300",
      border: "border-blue-400/50",
      bg: "bg-blue-400/10",
      badge: "bg-blue-400",
    },
  },
];

const CATEGORY_BY_ID: Record<TrendingCategory, TrendingCategoryMeta> =
  Object.fromEntries(TRENDING_CATEGORIES.map((c) => [c.id, c])) as Record<
    TrendingCategory,
    TrendingCategoryMeta
  >;

/** Momentum score blending 24h volume with positive price action — the
 *  default "what's hot right now" order, also used to rank the
 *  feature-filtered categories (Golden Hour / Big Red / Agent) so the
 *  hottest opted-in tokens surface first. */
function momentum(e: TerminalEntry): number {
  return (
    e.launch.volumeUsd24h *
    (1 + Math.max(0, e.launch.change24h) / 100) *
    (e.bucket === "new" ? 1.15 : 1)
  );
}

/** Resolve the top-rail entry list for a category. Pure over the columns
 *  it's given, so it works identically on mock or live data. */
function computeRail(
  cols: TerminalColumns,
  category: TrendingCategory,
  presaleEntries: TerminalEntry[] = []
): TerminalEntry[] {
  const all = [...cols.new, ...cols.mid, ...cols.graduated];
  switch (category) {
    case "gainers":
      return all
        .filter((e) => e.launch.change24h > 0)
        .sort((a, b) => b.launch.change24h - a.launch.change24h)
        .slice(0, 10);
    case "volume":
      return [...all]
        .sort((a, b) => b.launch.volumeUsd24h - a.launch.volumeUsd24h)
        .slice(0, 10);
    case "golden":
      return all
        .filter((e) => e.features.goldenHour)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "bigred":
      return all
        .filter((e) => e.features.bigRed)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "agent":
      // Tokenized-Agent contract feature — same filter as the Q cards.
      return all
        .filter((e) => e.features.tokenizedAgent)
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "presale":
      // Tokens currently in pre-sale — supplied by the parent (a separate
      // dataset from the lifecycle board columns). Populates the carousel
      // WITHOUT navigating away from the DEX / Quick Trade board.
      return [...presaleEntries]
        .sort((a, b) => momentum(b) - momentum(a))
        .slice(0, 10);
    case "trending":
    default:
      // "Trending Now" uses the dedicated Pump.fun-style Trending Score
      // (recent volume + unique buyers + buy pressure + acceleration +
      // newness). Every other category above keeps its own simpler logic.
      // A single `now` ages all tokens against the same clock tick.
      return rankEntriesByTrending(all, undefined, undefined, Date.now()).slice(
        0,
        10
      );
  }
}

export function TrendingCueRail({
  onOpen,
  category = "trending",
  presaleEntries = [],
}: {
  onOpen: (entry: TerminalEntry) => void;
  /** Which signal the top rail surfaces. Driven by the dropdown next to
   *  the search bar; defaults to the original Trending Now momentum. */
  category?: TrendingCategory;
  /** Pre-sale tokens (as board entries) — surfaced when the "Pre-Sales"
   *  category is picked. Kept separate from the lifecycle board columns. */
  presaleEntries?: TerminalEntry[];
}) {
  const { columns } = useTerminalColumns("trending");
  const meta = CATEGORY_BY_ID[category] ?? CATEGORY_BY_ID.trending;
  const entries = computeRail(columns, category, presaleEntries);
  if (entries.length === 0) return null;

  // Doubled so the marquee can translate -50% and loop seamlessly.
  const loop = [...entries, ...entries];

  return (
    <div className="relative z-30 shrink-0 pt-1.5 pb-1">
      <style>{`
        @keyframes sigma-cue-marquee {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
      `}</style>

      <div
        className={cn(
          "flex items-center gap-2 mb-1.5 px-1 text-[13px] font-black uppercase tracking-wider",
          meta.accent.text
        )}
      >
        {/* Icon sits inside a rounded-square bordered tile so the
            section header reads as a deliberate, branded label. It
            re-themes per category (colour + glyph) to read as that
            signal. */}
        <span
          className={cn(
            "inline-flex h-5 w-5 items-center justify-center rounded-md border",
            meta.accent.border,
            meta.accent.bg,
            meta.accent.text
          )}
        >
          <meta.icon size={12} />
        </span>
        {meta.label}
      </div>

      {/* Marquee viewport — clips X, leaves Y visible so the hover modal
          can spill downward over the board. */}
      <div className="group/marquee relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2 group-hover/marquee:[animation-play-state:paused]"
          style={{ animation: "sigma-cue-marquee 48s linear infinite" }}
        >
          {loop.map((entry, i) => {
            const { launch } = entry;
            const rank = (i % entries.length) + 1;
            const up = launch.change24h >= 0;
            return (
              <button
                key={`${launch.mint}-${i}`}
                type="button"
                onClick={() => onOpen(entry)}
                className="group/cue relative shrink-0 w-[256px] flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800 px-2.5 py-2 text-left transition-colors duration-150 hover:border-white/30 hover:bg-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70"
              >
                {/* Rank — clean plain numeral in its own left gutter (no
                    colored badge), matching the reference card design. */}
                <span className="shrink-0 w-4 text-center text-[14px] font-bold tabular-nums text-ink-500">
                  {rank}
                </span>

                {/* Avatar — square with rounded corners. */}
                <span className="relative shrink-0">
                  <span className="h-11 w-11 inline-flex items-center justify-center overflow-hidden rounded-lg bg-ink-950 ring-1 ring-inset ring-white/10">
                    {launch.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={launch.imageUrl}
                        alt=""
                        aria-hidden
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-full w-full items-center justify-center text-[30px] leading-none"
                        aria-hidden
                      >
                        {launch.emoji}
                      </span>
                    )}
                  </span>
                </span>

                {/* Identity — $TICKER bold on top, token name muted below. */}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-extrabold text-white leading-tight">
                    ${launch.ticker}
                  </span>
                  <span className="block truncate text-[11px] text-ink-400 leading-tight">
                    {launch.name}
                  </span>
                </span>

                {/* Stats — market cap bold on top, 24h change with a
                    direction arrow below, right-aligned. */}
                <span className="shrink-0 text-right">
                  <span className="block text-[13px] font-extrabold tabular-nums text-white leading-tight">
                    ${fmtCompact(launch.marketCapUsd)}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 flex items-center justify-end gap-0.5 text-[11px] font-bold tabular-nums leading-tight",
                      up ? "text-green-400" : "text-rose-400"
                    )}
                  >
                    <span className="text-[7px] leading-none">
                      {up ? "▲" : "▼"}
                    </span>
                    {Math.abs(launch.change24h).toFixed(1)}%
                  </span>
                </span>

                {/* Hover-expand mini-modal — bigger art + full stats. */}
                <span
                  className="pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-50 w-[208px] -translate-x-1/2 scale-95 opacity-0 transition-all duration-150 origin-top group-hover/cue:scale-100 group-hover/cue:opacity-100"
                >
                  <span className="block rounded-2xl border border-ink-700 bg-ink-950/95 backdrop-blur-md p-2.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
                    <span className="block h-28 w-full overflow-hidden rounded-xl bg-ink-900 ring-1 ring-inset ring-white/10 relative">
                      {launch.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={launch.imageUrl}
                          alt=""
                          aria-hidden
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : (
                        <span className="absolute inset-0 flex items-center justify-center text-[56px]" aria-hidden>
                          {launch.emoji}
                        </span>
                      )}
                      <span
                        className={cn(
                          "absolute top-1.5 left-1.5 h-4 min-w-4 px-1 inline-flex items-center justify-center rounded-full text-black text-[9px] font-black tabular-nums",
                          meta.accent.badge
                        )}
                      >
                        #{rank}
                      </span>
                    </span>
                    <span className="mt-2 flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-extrabold text-white">
                        {launch.name}
                      </span>
                      <span className="shrink-0 text-[9px] font-bold text-ink-500">
                        ${launch.ticker}
                      </span>
                    </span>
                    <span className="mt-1.5 grid grid-cols-2 gap-1.5">
                      <Stat label="Market cap" value={`$${fmtCompact(launch.marketCapUsd)}`} />
                      <Stat
                        label="24h"
                        value={`${up ? "+" : ""}${launch.change24h.toFixed(1)}%`}
                        tone={up ? "green" : "rose"}
                      />
                      <Stat label="Volume 24h" value={`$${fmtCompact(launch.volumeUsd24h)}`} />
                      <Stat
                        label="Holders"
                        value={fmtCompact(launch.holders)}
                        icon={<Users size={9} />}
                      />
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string;
  tone?: "green" | "rose";
  icon?: React.ReactNode;
}) {
  return (
    <span className="block rounded-lg bg-white/[0.04] px-1.5 py-1">
      <span className="block text-[7.5px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "mt-0.5 flex items-center gap-0.5 text-[11px] font-extrabold tabular-nums",
          tone === "green" ? "text-green-400" : tone === "rose" ? "text-rose-400" : "text-white"
        )}
      >
        {icon}
        {value}
      </span>
    </span>
  );
}
