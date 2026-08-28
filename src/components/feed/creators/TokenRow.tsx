"use client";

// TokenRow — the dense list row for the center dock's token panels.
//
// Geometry is the reference app's (52px row, 36px art, identity left over
// two lines, figures right-aligned and tabular so decimal points stack
// down the column). Palette and radii are ours.
//
// USD-FIRST (founder law): every figure here is a dollar figure and it
// FAILS CLOSED — a missing or non-finite value prints an em dash, never
// $0 and never a fabricated number.

import { cn } from "@/lib/utils";
import type { BoardToken } from "./useWorkspaceTokens";

/** Compact USD. "—" for anything not finite and positive, so a token the
 *  vendor has no market cap for can never read as worthless. */
export function usdCompact(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

/** Prices need more significant figures than caps — sub-cent tokens are
 *  the norm here and "$0.00" would be a lie about a live price. */
export function usdPrice(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(3)}`;
}

export function pct(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

/** Chain pill. Colour distinguishes the three chains at a glance without
 *  introducing a third surface tone (two-tone law) — these are text/border
 *  tints on the existing vessel, not new fills. */
const CHAIN_TONE: Record<string, string> = {
  solana: "border-violet-400/30 text-violet-300",
  base: "border-blue-400/30 text-blue-300",
  bsc: "border-amber-400/30 text-amber-300",
  ethereum: "border-indigo-400/30 text-indigo-300",
  hyperevm: "border-teal-400/30 text-teal-300",
  robinhood: "border-emerald-400/30 text-emerald-300",
};

/** Token art. External tokens carry a vendor image URL; when it is absent
 *  or fails we show the symbol's first characters rather than a broken
 *  image or someone else's logo. */
function TokenArt({ token }: { token: BoardToken }) {
  return (
    <span className="relative shrink-0">
      {token.imageUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={token.imageUrl}
          alt=""
          aria-hidden
          loading="lazy"
          width={36}
          height={36}
          className="h-9 w-9 rounded-[10px] object-cover ring-1 ring-inset ring-ink-700"
        />
      ) : (
        <span
          aria-hidden
          className="grid h-9 w-9 place-items-center rounded-[10px] bg-ink-800 text-[11px] font-extrabold text-ink-300 ring-1 ring-inset ring-ink-700"
        >
          {token.symbol.slice(0, 3).toUpperCase()}
        </span>
      )}
    </span>
  );
}

export function TokenRow({
  token,
  selected,
  onOpen,
}: {
  token: BoardToken;
  selected: boolean;
  onOpen: (token: BoardToken) => void;
}) {
  const change = token.change24hPct;
  const hasChange = typeof change === "number" && Number.isFinite(change);

  return (
    <button
      type="button"
      onClick={() => onOpen(token)}
      aria-pressed={selected}
      className={cn(
        "group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
        selected
          ? "bg-white/[0.06] ring-1 ring-green-400/40"
          : "hover:bg-white/[0.05]"
      )}
    >
      <TokenArt token={token} />

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[12.5px] font-bold leading-none text-white">
            {token.symbol}
          </span>
          <span
            className={cn(
              "shrink-0 rounded border px-1 py-px text-[8.5px] font-extrabold uppercase tracking-wider leading-none",
              CHAIN_TONE[token.chain] ?? "border-ink-700 text-ink-400"
            )}
          >
            {token.chainLabel}
          </span>
        </span>
        <span className="truncate text-[11px] leading-none text-ink-400">
          {token.name}
        </span>
      </span>

      <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
        <span className="text-[12px] font-bold leading-none text-white">
          {usdCompact(token.marketCapUsd)}
        </span>
        <span
          className={cn(
            "text-[11px] font-semibold leading-none",
            !hasChange
              ? "text-ink-400"
              : change >= 0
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
