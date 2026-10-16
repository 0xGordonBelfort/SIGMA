"use client";

// LeaderboardPanel — the same REAL board, ranked, over the SAME shared
// snapshot the Memes panel reads (one fetch for the whole workspace).
//
// ⚠️ NOT MOUNTED ANY MORE (2026-10-09). Founder: leaderboards MOVE to the
// right-hand Docking Station, which gains its own Leaderboards entry with a
// top-right selector. The centre column's top-level choices are Memes /
// Stocks / NFTs, so this panel has no tab to live under.
//
// Left on disk rather than deleted: the dock's entry is being built as a dock
// module (dock shell, dock grammar, its own selector), so it is not a drop-in
// for this file — but the METRICS decision below is the part worth keeping,
// and it is the part a fresh implementation is most likely to get wrong.
// Delete this file once that module has shipped and nobody wants the panel.
//
// The rail selects a METRIC rather than a time range: DexScreener gives us
// a 24h window and nothing longer, so 7D/30D chips would be dead controls
// relabelling one day's move as a month's.

import { useMemo } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspaceTokens, type BoardToken } from "../useWorkspaceTokens";
import { usdCompact, pct } from "../TokenRow";
import { PanelEmpty, PanelNotice, SampleDataBanner, StaleBanner } from "./PanelShared";

type Metric = {
  value: (t: BoardToken) => number | null;
  render: (t: BoardToken) => string;
  tone?: (t: BoardToken) => string;
};

const METRICS: Record<string, Metric> = {
  mcap: { value: (t) => t.marketCapUsd, render: (t) => usdCompact(t.marketCapUsd) },
  volume: { value: (t) => t.volume24hUsd, render: (t) => usdCompact(t.volume24hUsd) },
  liquidity: { value: (t) => t.liquidityUsd, render: (t) => usdCompact(t.liquidityUsd) },
  gainers: {
    value: (t) => t.change24hPct,
    render: (t) => pct(t.change24hPct),
    tone: (t) => {
      const c = t.change24hPct;
      if (typeof c !== "number" || !Number.isFinite(c)) return "text-ink-400";
      return c >= 0 ? "text-green-400" : "text-rose-400";
    },
  },
};

function rankClass(i: number): string {
  if (i === 0) return "bg-amber-400/15 text-amber-300 ring-amber-400/30";
  if (i === 1) return "bg-white/10 text-ink-100 ring-white/20";
  if (i === 2) return "bg-orange-500/15 text-orange-300 ring-orange-500/30";
  return "bg-ink-800 text-ink-400 ring-ink-700";
}

export function LeaderboardPanel({
  chip,
  selectedKey,
  onOpen,
}: {
  chip: string;
  selectedKey: string | null;
  onOpen: (token: BoardToken) => void;
}) {
  const { rows, loading, failed, loaded, usingFallback, stale, reload } =
    useWorkspaceTokens();
  const metric = METRICS[chip] ?? METRICS.mcap;

  const list = useMemo(
    () =>
      rows
        .map((t) => ({ t, v: metric.value(t) }))
        .filter((r): r is { t: BoardToken; v: number } =>
          typeof r.v === "number" && Number.isFinite(r.v)
        )
        // No top-N truncation. A leaderboard that quietly stops at 50 tells
        // the reader the list ended when it did not — and the panel already
        // scrolls, so the cut bought nothing.
        .sort((a, b) => b.v - a.v)
        .map((r) => r.t),
    [rows, metric]
  );

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <PanelEmpty
        title={failed ? "Couldn't load the board" : "Nothing ranked yet"}
        body={failed ? "The market feed didn't answer." : "The market sync hasn't run yet."}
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
      {usingFallback && <SampleDataBanner onRetry={reload} />}
      {!usingFallback && stale && <StaleBanner onRetry={reload} />}
      {failed && !usingFallback && (
        <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>
      )}
      {list.map((token, i) => (
        <button
          key={token.key}
          type="button"
          onClick={() => onOpen(token)}
          aria-pressed={selectedKey === token.key}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
            selectedKey === token.key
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
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[12px] font-bold leading-none text-white">
              {token.symbol}
            </span>
            {/* Was the chain label. Removed with the row badges (founder
                2026-08-28) — the name is what identifies the token here. */}
            <span className="truncate text-[10.5px] leading-none text-ink-400">
              {token.name}
            </span>
          </span>
          <span
            className={cn(
              "shrink-0 text-[13px] font-extrabold tabular-nums",
              metric.tone?.(token) ?? "text-white"
            )}
          >
            {metric.render(token)}
          </span>
        </button>
      ))}
    </div>
  );
}
