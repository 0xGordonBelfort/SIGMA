"use client";

// TokenRow — the dense list row for the center dock's Tokens panel.
//
// Geometry is the reference app's (52px row, 36px art, identity on the
// left over two lines, figures right-aligned and tabular so the decimal
// points stack down the column). Palette and radii are ours.
//
// USD-FIRST (founder law): every figure on this row is a dollar figure,
// and it FAILS CLOSED — a missing or non-finite value prints an em dash,
// never $0 and never a token count standing in for a price.

import { cn } from "@/lib/utils";
import { TokenGraphic } from "@/components/launchpad/TokenGraphic";
import type { WorkspaceLaunch } from "./useWorkspaceTokens";

/** Compact USD. Returns "—" for anything not finite and positive, so a
 *  down oracle or an unindexed row can never print a false $0. */
export function usdCompact(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

/** Price needs more significant figures than market cap — sub-cent tokens
 *  are the norm here, and $0.00 would be a lie about a live price. */
export function usdPrice(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(3)}`;
}

export function pct(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const s = n >= 0 ? "+" : "";
  return `${s}${n.toFixed(2)}%`;
}

export function TokenRow({
  launch,
  selected,
  onOpen,
}: {
  launch: WorkspaceLaunch;
  /** This row's ticket is the one currently in the RIGHT-side dock. It
   *  stays lifted so it is obvious which row the dock belongs to — the
   *  same affordance the Terminal grid uses. */
  selected: boolean;
  onOpen: (launch: WorkspaceLaunch) => void;
}) {
  const change = launch.change24h;
  const up = typeof change === "number" && Number.isFinite(change) && change >= 0;

  return (
    <button
      type="button"
      onClick={() => onOpen(launch)}
      aria-pressed={selected}
      className={cn(
        "group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
        selected
          ? "bg-white/[0.06] ring-1 ring-green-400/40"
          : "hover:bg-white/[0.05]"
      )}
    >
      <span className="relative shrink-0">
        <TokenGraphic
          logoUrl={launch.logoUrl}
          emoji={launch.emoji}
          size={36}
          rounded="rounded-[10px]"
          className="ring-1 ring-inset ring-ink-700"
        />
        {launch.isLive && (
          <span
            aria-label="Live"
            className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-ink-900 bg-rose-500"
          />
        )}
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[12.5px] font-bold leading-none text-white">
          {launch.ticker}
        </span>
        <span className="truncate text-[11px] leading-none text-ink-400">
          {launch.name}
        </span>
      </span>

      <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
        <span className="text-[12px] font-bold leading-none text-white">
          {usdCompact(launch.marketCapUsd)}
        </span>
        <span
          className={cn(
            "text-[11px] font-semibold leading-none",
            typeof change !== "number" || !Number.isFinite(change)
              ? "text-ink-400"
              : up
                ? "text-green-400"
                : "text-rose-400"
          )}
        >
          {pct(change)}
        </span>
      </span>
    </button>
  );
}
