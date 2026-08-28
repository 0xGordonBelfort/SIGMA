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
  // FOMO's grammar: a direction TRIANGLE rather than a +/- sign. The glyph
  // carries the sign, so the number never repeats it.
  return `${n >= 0 ? "▲" : "▼"}${Math.abs(n).toFixed(2)}%`;
}

// ── NO CHAIN BADGE, BY FOUNDER DECISION (2026-08-28) ──
// There was a per-chain pill here (word + colour tint). It is gone, and not
// replaced by an icon: "the whole point is FOMO-style trading where you
// don't care what chain the token is on. No full words, no icons."
//
// The chain is still ingested and still on BoardToken — it keys identity
// (chain + tokenAddress) and the ordering logic reads it. It is simply not
// something the reader is asked to think about.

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
        <span className="truncate text-[13px] font-bold leading-none text-white">
          {token.symbol}
        </span>
        <span className="truncate text-[11px] leading-none text-ink-400">
          {token.name}
        </span>
      </span>

      {/* The figures carry the row. FOMO sets them heavier than the
          identity beside them — market cap in extrabold with a muted "MC"
          suffix, the move directly under it in the same weight — so the
          eye lands on the number first when scanning a long list. */}
      <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
        <span className="text-[13.5px] font-extrabold leading-none text-white">
          {usdCompact(token.marketCapUsd)}
          <span className="ml-1 text-[10.5px] font-bold text-ink-500">MC</span>
        </span>
        <span
          className={cn(
            "text-[12px] font-extrabold leading-none",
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
