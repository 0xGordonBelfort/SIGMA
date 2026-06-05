"use client";

// TrendingCommunitiesRail — a second slim "what's hot" strip pinned to the
// top of the Sigma Terminal, directly UNDER the TrendingCueRail (tokens).
// Where the tokens rail ranks by raw momentum, this one ranks each launch's
// COMMUNITY by size (holders + creator followers) so it reads as a genuine
// "biggest / most active communities right now" list.
//
// It deliberately reuses the exact same marquee + hover-modal structure the
// token rail uses (no re-implementation of the motion), only re-themed green
// with a Users glyph and community-flavoured stats (members / holders). The
// marquee scrolls in the OPPOSITE direction to the tokens rail so the two
// strips read as a distinct pair rather than one doubled band.

import { Users, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { type TerminalEntry } from "./terminalData";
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

/** Community size score — blends holders (on-chain community) with the
 *  creator's Sigma followers (social community), so the rail surfaces the
 *  launches with the biggest combined community footprint. Pure over the
 *  columns it's given, so it works identically on mock or live data. */
function computeCommunities(cols: TerminalColumns): TerminalEntry[] {
  const all = [...cols.new, ...cols.mid, ...cols.graduated];
  return all
    .map((e) => ({
      e,
      // Followers tend to be smaller than holder counts, so weight them up
      // a touch to keep both signals meaningful in the blend.
      score: e.launch.holders + e.creatorFollowers * 1.5,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((x) => x.e);
}

export function TrendingCommunitiesRail({
  onOpen,
}: {
  onOpen: (entry: TerminalEntry) => void;
}) {
  const { columns } = useTerminalColumns("trending");
  const entries = computeCommunities(columns);
  if (entries.length === 0) return null;

  // Doubled so the marquee can translate and loop seamlessly.
  const loop = [...entries, ...entries];

  return (
    <div className="relative z-20 shrink-0 pt-1 pb-1">
      <style>{`
        @keyframes sigma-community-marquee {
          from { transform: translateX(-50%); }
          to   { transform: translateX(0); }
        }
      `}</style>

      <div className="flex items-center gap-2 mb-1.5 px-1 text-[13px] font-black uppercase tracking-wider text-green-300">
        {/* Icon sits inside a rounded-square bordered tile so the
            section header reads as a deliberate, branded label. */}
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-300">
          <Users size={12} />
        </span>
        Top Communities
      </div>

      {/* Marquee viewport — clips X, leaves Y visible so the hover modal
          can spill downward over the board. */}
      <div className="group/cmarquee relative overflow-x-clip overflow-y-visible">
        <div
          className="flex w-max gap-2 group-hover/cmarquee:[animation-play-state:paused]"
          style={{ animation: "sigma-community-marquee 52s linear infinite" }}
        >
          {loop.map((entry, i) => {
            const { launch } = entry;
            const rank = (i % entries.length) + 1;
            const members = launch.holders + entry.creatorFollowers;
            const up = launch.change24h >= 0;
            return (
              <button
                key={`${launch.mint}-c-${i}`}
                type="button"
                onClick={() => onOpen(entry)}
                className="group/ccue relative shrink-0 w-[256px] flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800 px-2.5 py-2 text-left transition-colors duration-150 hover:border-green-400/40 hover:bg-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70"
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

                {/* Identity — $TICKER bold on top, member count muted below. */}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-extrabold text-white leading-tight">
                    ${launch.ticker}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-ink-400 leading-tight">
                    <Users size={10} className="shrink-0 text-green-400" />
                    <span className="truncate tabular-nums">
                      {fmtCompact(members)} members
                    </span>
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
                <span className="pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-50 w-[208px] -translate-x-1/2 scale-95 opacity-0 transition-all duration-150 origin-top group-hover/ccue:scale-100 group-hover/ccue:opacity-100">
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
                        <span
                          className="absolute inset-0 flex items-center justify-center text-[56px]"
                          aria-hidden
                        >
                          {launch.emoji}
                        </span>
                      )}
                      <span className="absolute top-1.5 left-1.5 h-4 min-w-4 px-1 inline-flex items-center justify-center rounded-full bg-green-400 text-black text-[9px] font-black tabular-nums">
                        #{rank}
                      </span>
                    </span>
                    <span className="mt-2 flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-extrabold text-white">
                        {launch.name}
                      </span>
                      <span className="shrink-0 text-[9px] font-bold text-ink-500">
                        @{launch.creator}
                      </span>
                    </span>
                    <span className="mt-1.5 grid grid-cols-2 gap-1.5">
                      <Stat
                        label="Members"
                        value={fmtCompact(members)}
                        tone="green"
                        icon={<Users size={9} />}
                      />
                      <Stat
                        label="Holders"
                        value={fmtCompact(launch.holders)}
                      />
                      <Stat
                        label="Market cap"
                        value={`$${fmtCompact(launch.marketCapUsd)}`}
                      />
                      <Stat
                        label="24h"
                        value={`${up ? "+" : ""}${launch.change24h.toFixed(1)}%`}
                        tone={up ? "green" : "rose"}
                        icon={<TrendingUp size={9} />}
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
          tone === "green"
            ? "text-green-400"
            : tone === "rose"
              ? "text-rose-400"
              : "text-white"
        )}
      >
        {icon}
        {value}
      </span>
    </span>
  );
}
