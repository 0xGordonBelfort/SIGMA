"use client";

// LeaderboardPanel — tokens ranked, over the SAME shared snapshot the
// Tokens panel reads (one fetch for the whole workspace).
//
// This tab is about tokens, not people (founder 2026-08-27), so the board
// ranks mints. That also sidesteps the schema's hard limit: every metric
// is keyed by `mint` and never by `createdById`, so a creator board would
// need an aggregate route that does not exist.
//
// The rail selects a METRIC rather than a time range — see the note on
// PANEL_CHIPS.leaderboard for why time ranges are not honest here.

import { useMemo } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenGraphic } from "@/components/launchpad/TokenGraphic";
import { useWorkspaceTokens, type WorkspaceLaunch } from "../useWorkspaceTokens";
import { usdCompact, pct } from "../TokenRow";
import { PanelEmpty, PanelNotice } from "./PanelShared";

type Metric = {
  /** The figure this row is ranked BY — always the one shown in the value
   *  slot, so the ordering can never disagree with what's on screen. */
  value: (l: WorkspaceLaunch) => number | null;
  render: (l: WorkspaceLaunch) => string;
  tone?: (l: WorkspaceLaunch) => string;
};

const num = (n: number | null | undefined) =>
  typeof n === "number" && Number.isFinite(n) ? n : null;

const METRICS: Record<string, Metric> = {
  mcap: {
    value: (l) => num(l.marketCapUsd),
    render: (l) => usdCompact(l.marketCapUsd),
  },
  volume: {
    value: (l) => num(l.volumeUsd24h),
    render: (l) => usdCompact(l.volumeUsd24h),
  },
  gainers: {
    value: (l) => num(l.change24h),
    render: (l) => pct(l.change24h),
    tone: (l) => {
      const c = num(l.change24h);
      if (c === null) return "text-ink-400";
      return c >= 0 ? "text-green-400" : "text-rose-400";
    },
  },
  holders: {
    value: (l) => num(l.holders),
    // Holder COUNT is the one figure on this surface that is not a dollar
    // amount, and it is labelled as such in the caption below the row.
    render: (l) => {
      const n = num(l.holders);
      if (n === null || n <= 0) return "—";
      return n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n));
    },
  },
};

/** Gold / silver / bronze for the podium, plain ink after that. */
function rankClass(i: number): string {
  if (i === 0) return "bg-amber-400/15 text-amber-300 ring-amber-400/30";
  if (i === 1) return "bg-white/10 text-ink-100 ring-white/20";
  if (i === 2) return "bg-orange-500/15 text-orange-300 ring-orange-500/30";
  return "bg-ink-800 text-ink-400 ring-ink-700";
}

export function LeaderboardPanel({
  chip,
  dockedMint,
  onOpen,
}: {
  chip: string;
  dockedMint: string | null;
  onOpen: (launch: WorkspaceLaunch) => void;
}) {
  const { rows, loading, failed, loaded, reload } = useWorkspaceTokens();
  const metric = METRICS[chip] ?? METRICS.mcap;

  const view = useMemo(() => {
    // Rows with no value for THIS metric are dropped, not sorted to the
    // bottom as zeroes — an unindexed token is not a token worth $0.
    return rows
      .map((l) => ({ l, v: metric.value(l) }))
      .filter((r): r is { l: WorkspaceLaunch; v: number } => r.v !== null)
      .sort((a, b) => b.v - a.v)
      .slice(0, 50)
      .map((r) => r.l);
  }, [rows, metric]);

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (view.length === 0) {
    return (
      <PanelEmpty
        title={failed ? "Couldn't load the board" : "Nothing ranked yet"}
        body={
          failed
            ? "The launch feed didn't answer."
            : "Tokens appear here once the indexer has figures for them."
        }
        action={
          failed
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
            : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {failed && <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>}
      {view.map((launch, i) => (
        <button
          key={launch.mint}
          type="button"
          onClick={() => onOpen(launch)}
          aria-pressed={dockedMint === launch.mint}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
            dockedMint === launch.mint
              ? "bg-white/[0.06] ring-1 ring-green-400/40"
              : "hover:bg-white/[0.05]"
          )}
        >
          <span
            className={cn(
              "grid h-5 w-5 shrink-0 place-items-center rounded-md text-[10px] font-extrabold tabular-nums ring-1 ring-inset",
              rankClass(i)
            )}
          >
            {i + 1}
          </span>
          <TokenGraphic
            logoUrl={launch.logoUrl}
            emoji={launch.emoji}
            size={28}
            rounded="rounded-lg"
            className="ring-1 ring-inset ring-ink-700"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[12px] font-bold leading-none text-white">
              {launch.ticker}
            </span>
            <span className="truncate text-[10.5px] leading-none text-ink-400">
              {chip === "holders" ? "holders" : launch.name}
            </span>
          </span>
          <span
            className={cn(
              "shrink-0 text-[12px] font-bold tabular-nums",
              metric.tone?.(launch) ?? "text-white"
            )}
          >
            {metric.render(launch)}
          </span>
        </button>
      ))}
    </div>
  );
}
