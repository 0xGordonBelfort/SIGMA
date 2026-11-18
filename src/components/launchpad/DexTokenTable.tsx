"use client";

// DexTokenTable — Birdeye-style dense sortable token list. Replaces
// the cue-card grid as the DEX page's primary view (the bubble map
// is still available behind a view-toggle button in the chrome).
//
// Visual idiom (per reference image 5):
//   • Pure black background, hairline row separators
//   • Compact rows — ~52px tall, tabular numerals throughout
//   • Columns: ☆ / # / Token (logo + ticker + name) / Price ±%
//              / Market Cap / Liquidity ±% / 24h Volume ±%
//              / 24h Txns ±% / chain badge
//   • Color-coded deltas — green for positive, red for negative,
//     stacked below the absolute value
//   • Sortable headers with ↑↓ caret affordances
//   • Star column on the far left for favorites (localStorage-
//     backed; one click toggles)
//   • Click any row (anywhere except the star) → fire onSelect
//     with the mint so the parent can pin to the right rail
//
// The Birdeye reference also has 24h % changes on liquidity / volume
// / txns. We don't have those signals in the indexer yet, so the
// columns render the absolute value only; when the indexer starts
// emitting 24h deltas for liquidity + txns the badges drop in
// without a layout change.

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Star, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export type DexTableSort =
  | "rank"
  | "price"
  | "change24h"
  | "marketCap"
  | "volume"
  | "holders"
  | "launchedAt";

export type DexTableSortDir = "asc" | "desc";

interface DexTokenTableProps {
  tokens: FakeSigmaLaunch[];
  /** Mint of the currently-pinned row. Driven by the parent so the
   *  bubble map + right rail + table all agree on the selection. */
  selectedMint: string | null;
  onSelect: (mint: string) => void;
  /** When true, only favorited rows are rendered. The "Favorites"
   *  sub-tab in the page chrome flips this. */
  favoritesOnly?: boolean;
}

export function DexTokenTable({
  tokens,
  selectedMint,
  onSelect,
  favoritesOnly = false,
}: DexTokenTableProps) {
  const favorites = useLocalFavorites();

  // Sort state. Default = market cap desc — same as Birdeye's
  // "Top MC" tab default. Toggling a header that's already active
  // flips the direction; switching to a new header always lands on
  // desc (descending feels right for financial data where "more
  // is interesting").
  const [sort, setSort] = useState<DexTableSort>("marketCap");
  const [dir, setDir] = useState<DexTableSortDir>("desc");
  // Launch images that failed to load — those rows fall back to the emoji
  // instead of an empty ring.
  const [deadImages, setDeadImages] = useState<ReadonlySet<string>>(() => new Set());

  function handleSort(next: DexTableSort) {
    if (next === sort) {
      setDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSort(next);
      setDir("desc");
    }
  }

  const rows = useMemo(() => {
    const filtered = favoritesOnly
      ? tokens.filter((t) => favorites.has(t.mint))
      : tokens;
    const sorted = [...filtered].sort((a, b) => {
      const cmp = compareTokens(a, b, sort);
      return dir === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [tokens, sort, dir, favoritesOnly, favorites]);

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm px-4 py-16 text-center text-sm text-ink-400">
        {favoritesOnly
          ? "No favorites yet. Click the ☆ on any row to add it."
          : "No tokens to show."}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/40 backdrop-blur-sm overflow-hidden">
      {/* Header row — sticky inside the table so column labels stay visible
          while the user scrolls long lists. max-h + overflow-auto is what
          makes that true: sticky binds to the nearest scroll container, and
          an x-only scroller never scrolls vertically, so the header used to
          ride out of view with the page. */}
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full text-[12px]">
          {/* Opaque bg + PER-CELL inset-shadow divider: collapsed table
              borders don't travel with sticky cells, and Blink/WebKit don't
              reliably paint box-shadow on row-group boxes either — the
              shadow must live on the th cells themselves. */}
          <thead className="bg-ink-950 sticky top-0 z-10 [&>tr>th]:shadow-[inset_0_-1px_0_0_rgba(35,39,35,0.8)]">
            {/* whitespace-nowrap: a narrow table must never break a label
                mid-word ("MARKET CAP" used to wrap to "MAR/CA"). */}
            <tr className="text-left text-[10px] uppercase font-extrabold tracking-wider text-ink-400 whitespace-nowrap">
              <th className="px-2 py-2.5 w-8" aria-label="Favorite" />
              <th className="px-1 py-2.5 w-8 text-right tabular-nums">#</th>
              <th className="px-2 py-2.5 min-w-[180px]">Token</th>
              <HeaderCell
                label="Price"
                col="price"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
              <HeaderCell
                label="Market Cap"
                col="marketCap"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
              <HeaderCell
                label="24h Vol"
                col="volume"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
              <HeaderCell
                label="Holders"
                col="holders"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
              <HeaderCell
                label="24h"
                col="change24h"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
              <HeaderCell
                label="Age"
                col="launchedAt"
                sort={sort}
                dir={dir}
                onSort={handleSort}
                align="right"
              />
            </tr>
          </thead>
          <tbody>
            {rows.map((token, i) => {
              const selected = token.mint === selectedMint;
              const starred = favorites.has(token.mint);
              // A change that prints as 0.00% is flat, not up: neutral
              // ink, no arrow, no sign (it read as a green "↑ +0.00%").
              const flat = Math.abs(token.change24h) < 0.005;
              const up = token.change24h >= 0;
              // The launch's own art (the same pick the trade view makes),
              // the emoji only when there is none.
              const rawLogo =
                token.imageMediaType === "video"
                  ? null
                  : (token.logoUrl ?? token.imageUrl ?? null);
              const logo = rawLogo && !deadImages.has(rawLogo) ? rawLogo : null;
              return (
                <tr
                  key={token.mint}
                  onClick={() => onSelect(token.mint)}
                  className={cn(
                    "border-b border-ink-700/40 transition-colors cursor-pointer",
                    selected
                      ? "bg-green-500/[0.08] hover:bg-green-500/[0.12]"
                      : "hover:bg-white/[0.03]"
                  )}
                >
                  {/* Star — clickable cell separately from the row
                      click. stopPropagation so the row's onSelect
                      doesn't double-fire. */}
                  <td className="px-2 py-2.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        favorites.toggle(token.mint);
                      }}
                      aria-label={
                        starred
                          ? `Unfavorite ${token.ticker}`
                          : `Favorite ${token.ticker}`
                      }
                      title={starred ? "Unfavorite" : "Favorite"}
                      // before: = an invisible 40x44 tap area around the
                      // 24px star (no visual change); it stays inside the
                      // cell's own padding.
                      className={cn(
                        "relative h-6 w-6 inline-flex items-center justify-center rounded transition-colors before:absolute before:-inset-x-2 before:-inset-y-2.5",
                        starred
                          ? "text-yellow-300 hover:text-yellow-200"
                          : "text-ink-600 hover:text-ink-300"
                      )}
                    >
                      <Star
                        size={13}
                        fill={starred ? "currentColor" : "none"}
                        strokeWidth={1.8}
                      />
                    </button>
                  </td>
                  {/* Rank — the displayed # is the row's position in
                      the CURRENT sort, not a permanent identity. */}
                  <td className="px-1 py-2.5 text-right text-ink-500 tabular-nums text-[11px]">
                    {i + 1}
                  </td>
                  {/* Token cell — emoji/logo + ticker + name stack */}
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={cn(
                          "relative inline-flex items-center justify-center h-8 w-8 overflow-hidden rounded-full text-[18px] shrink-0 bg-ink-800 ring-1",
                          flat
                            ? "ring-white/10"
                            : up
                              ? "ring-green-400/40"
                              : "ring-rose-400/40"
                        )}
                        aria-hidden
                      >
                        {logo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={logo}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="absolute inset-0 h-full w-full object-cover"
                            onError={() =>
                              setDeadImages((prev) => new Set(prev).add(logo))
                            }
                          />
                        ) : (
                          token.emoji
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[12px] font-extrabold text-white truncate leading-tight">
                          {token.ticker}
                        </div>
                        <div className="text-[10px] text-ink-400 truncate leading-tight">
                          {token.name}
                        </div>
                      </div>
                    </div>
                  </td>
                  {/* Price */}
                  <td className="px-2 py-2.5 text-right">
                    <div className="text-[12px] font-bold text-white tabular-nums">
                      {formatPrice(token.priceUsd)}
                    </div>
                  </td>
                  {/* Market cap */}
                  <td className="px-2 py-2.5 text-right">
                    <div className="text-[12px] text-white tabular-nums">
                      ${formatCompact(token.marketCapUsd)}
                    </div>
                  </td>
                  {/* 24h volume */}
                  <td className="px-2 py-2.5 text-right">
                    <div className="text-[12px] text-white tabular-nums">
                      ${formatCompact(token.volumeUsd24h)}
                    </div>
                  </td>
                  {/* Holders — Birdeye doesn't show this column on
                      the trending tab, but it's a Sigma-specific
                      signal (small-cap launchpad tokens) worth
                      surfacing. */}
                  <td className="px-2 py-2.5 text-right">
                    <span className="inline-flex items-center gap-1 text-[11px] text-ink-300 tabular-nums">
                      <Users size={10} className="text-ink-500" />
                      {formatCompact(token.holders)}
                    </span>
                  </td>
                  {/* 24h change — text only; green/red */}
                  <td className="px-2 py-2.5 text-right">
                    <span
                      className={cn(
                        "inline-flex items-center justify-end gap-0.5 text-[11px] font-extrabold tabular-nums",
                        flat
                          ? "text-ink-300"
                          : up
                            ? "text-green-300"
                            : "text-rose-300"
                      )}
                    >
                      {flat ? null : up ? <ArrowUp size={10} /> : <ArrowDown size={10} />}
                      {flat ? "0.00" : `${up ? "+" : ""}${token.change24h.toFixed(2)}`}%
                    </span>
                  </td>
                  {/* Age — relative time since launch */}
                  <td className="px-2 py-2.5 text-right text-[11px] text-ink-400 tabular-nums">
                    {formatAge(token.launchedAt)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Header cell with sort affordance ──────────────────────── */

function HeaderCell({
  label,
  col,
  sort,
  dir,
  onSort,
  align,
}: {
  label: string;
  col: DexTableSort;
  sort: DexTableSort;
  dir: DexTableSortDir;
  onSort: (col: DexTableSort) => void;
  align: "left" | "right";
}) {
  const active = sort === col;
  return (
    <th
      className={cn(
        "px-2 py-2.5 select-none",
        align === "right" ? "text-right" : "text-left"
      )}
    >
      <button
        type="button"
        onClick={() => onSort(col)}
        // before: = an invisible hit area filling the th's own padding
        // (the label alone was a 34x15 target); no visual change.
        className={cn(
          "relative inline-flex items-center gap-1 transition-colors uppercase font-extrabold tracking-wider before:absolute before:-inset-x-2 before:-inset-y-2.5",
          active ? "text-white" : "text-ink-400 hover:text-ink-200",
          align === "right" && "ml-auto"
        )}
        aria-label={`Sort by ${label}`}
      >
        {label}
        {active && (
          <span aria-hidden className="text-green-300">
            {dir === "asc" ? <ArrowUp size={10} /> : <ArrowDown size={10} />}
          </span>
        )}
      </button>
    </th>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function compareTokens(
  a: FakeSigmaLaunch,
  b: FakeSigmaLaunch,
  by: DexTableSort
): number {
  switch (by) {
    case "rank":
    case "marketCap":
      return a.marketCapUsd - b.marketCapUsd;
    case "price":
      return a.priceUsd - b.priceUsd;
    case "change24h":
      return a.change24h - b.change24h;
    case "volume":
      return a.volumeUsd24h - b.volumeUsd24h;
    case "holders":
      return a.holders - b.holders;
    case "launchedAt":
      return (
        new Date(a.launchedAt).getTime() - new Date(b.launchedAt).getTime()
      );
  }
}

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

function formatAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diffSec = Math.max(0, (Date.now() - t) / 1000);
  if (diffSec < 60) return `${Math.floor(diffSec)}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}
