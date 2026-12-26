"use client";

// homeFilters — what the phone homepage's Filters sheet does to its lists.
//
// Founder 2026-12-22: "the three-line filter icon next to the category row
// should open the Sigma Filters sheet." So the sheet is NOT a second filter
// system. It edits the app's one Sigma Filters state (lib/filters), the state
// the DEX board and the Terminal already read, and this file is where the
// phone's market lists (Trending, Top Gainers) are run through it.
//
// ── WHICH FILTERS ──
// The DEX board's: every row follows the active preset's MIGRATED set and its
// chain scope (lib/filters/predicate filterDexRows). The phone's market lists
// are the same external market feed the DEX board lists, so they follow the
// same set, through the same predicate, on the same "dex" surface. A filter
// saved on a desktop narrows the phone's list and the other way round, and the
// master switch suspends both.
//
// ── THE ADAPTER ──
// fromBoardToken is fromDexRow (lib/filters/predicate) for this board's row:
// the same fields from the same feed row, unknown where the feed says nothing.
// Under Sigma Filters an unknown value FAILS a bound that is set (doc §3.3),
// so a token with no reported liquidity leaves a list filtered on liquidity —
// as it does on the DEX board. That includes the standing $3K market-cap floor
// every preset starts with.
//
// ── NETWORK IS THE SHEET'S OWN TOO, AND IS NOT THE FILTERS' CHAIN SCOPE ──
// Sigma Filters has a chain setting, and it is easy to mistake for this row.
// It is a SCOPE: "these filters govern that chain's rows only", and rows on
// every other chain pass through unfiltered (doc §3.3 rule 8, the "Apply to ◎
// only" button). Picking Solana there does not hide Base; it stops filtering
// Base. The sheet's Network row means what FOMO's means — show this network's
// tokens — so it is a narrowing this list applies itself, kept beside the
// sort, and the filters' scope is left exactly as the desktop set it. (Reset
// still clears the scope with the rest of the set: it is part of what narrows
// this list.)
//
// ── THE SORT IS THE SHEET'S OWN ──
// Sigma Filters has no sort (the DEX board sorts by its columns), so "Sort by"
// and its window live here, per device. "Auto" is the pill's own order:
// Trending ranks by volume, Top Gainers by rise. The window (5m / 1h / 6h /
// 24h) is the span that volume and that rise are read over, and the span of
// the move each row prints, whatever the order; the feed reports both for all
// four. A row with no figure for the order in use is left out, as the boards
// do: unknown is neither first nor last.

import { useSyncExternalStore } from "react";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import {
  CHAIN_SCOPE_LABEL,
  CHAIN_SCOPES,
  DEX_BOARD_TAB,
  PROTOCOLS,
  PROTOCOL_BY_KEY,
  RANGE_FIELDS,
  isChainScope,
  protocolForVenue,
  type ProtocolKey,
} from "@/lib/filters/fields";
import {
  baselineConfig,
  cloneConfig,
  type AgeRange,
  type ChainScope,
  type FilterConfig,
  type FilterSet,
  type Range,
  type SigmaFiltersState,
} from "@/lib/filters/model";
import { parseAbbrev } from "@/lib/filters/parse";
import {
  dexRowQuote,
  filterForSurface,
  type FilterableRow,
  type RowFlag,
} from "@/lib/filters/predicate";
import type { BoardToken } from "../creators/useWorkspaceTokens";

/* ── the adapter ──────────────────────────────────────────────────────── */

/** The feed's chain word as the filters' chain. The vendor says "bsc" where
 *  the app says "bnb" (dexScreenerData); a chain the app does not list is
 *  unknown, which passes any single-chain scope unfiltered. */
const CHAIN: Record<string, DexChain> = {
  solana: "solana",
  base: "base",
  bsc: "bnb",
  bnb: "bnb",
  robinhood: "robinhood",
  ethereum: "ethereum",
  hyperevm: "hyperevm",
};

const finite = (n: number | null | undefined): number | null =>
  typeof n === "number" && Number.isFinite(n) ? n : null;

const NO_FLAGS: Record<RowFlag, boolean | null> = {
  dexPaid: null,
  twitter: null,
  website: null,
  telegram: null,
  tiktok: null,
  live: null,
  xProfile: null,
  devSold: null,
};

/** A market row as Sigma Filters reads one. Mirrors fromDexRow field for
 *  field; every range field this row has no value for stays null (unknown). */
export function fromBoardToken(token: BoardToken, now: number): FilterableRow {
  const chain = CHAIN[token.chain] ?? null;
  const values = Object.fromEntries(RANGE_FIELDS.map((f) => [f.key, null])) as FilterableRow["values"];
  values["metrics.mcap"] = finite(token.marketCapUsd);
  values["metrics.liquidity"] = finite(token.liquidityUsd);
  values["metrics.volume24h"] = finite(token.volume24hUsd);
  values["metrics.txns24h"] = finite(token.txns24h);
  const born = token.pairCreatedAt ? Date.parse(token.pairCreatedAt) : Number.NaN;
  values["audit.age"] = Number.isFinite(born) ? Math.max(0, (now - born) / 1_000) : null;
  return {
    chain,
    // Every row of this feed trades on an outside venue (see panelLayout.ts).
    isSigma: false,
    protocol: protocolForVenue(token.dexId, false),
    quote:
      chain && token.quoteSymbol
        ? dexRowQuote(
            {
              symbol: token.quoteSymbol,
              address: token.quoteAddress ?? null,
              dexId: token.dexId ?? null,
              native: false,
            },
            chain
          )
        : "other",
    haystack: `${token.symbol} ${token.name} ${token.tokenAddress}`.toLowerCase(),
    creatorHandle: null,
    twitterHandle: null,
    values,
    flags: NO_FLAGS,
  };
}

/* ── the sort ─────────────────────────────────────────────────────────── */

export type SortBy = "auto" | "mcap" | "liquidity" | "change" | "newest";
export type SortWindow = "5m" | "1h" | "6h" | "24h";
/** The list's own view: its order, the window that order is read over, and
 *  the network it is narrowed to ("all" = every chain). */
export type HomeSort = { by: SortBy; window: SortWindow; network: ChainScope };

export const DEFAULT_SORT: HomeSort = { by: "auto", window: "24h", network: "all" };

/** The orders on offer. "auto" is labelled with the pill in view by the
 *  sheet, since it is that pill's own order. */
export const SORT_OPTIONS: readonly { key: Exclude<SortBy, "auto">; label: string }[] = [
  { key: "mcap", label: "Market cap" },
  { key: "liquidity", label: "Liquidity" },
  { key: "change", label: "Price change" },
  { key: "newest", label: "Newest" },
];
export const SORT_WINDOWS: readonly SortWindow[] = ["5m", "1h", "6h", "24h"];

export function volumeOver(token: BoardToken, window: SortWindow): number | null {
  return finite(
    window === "24h"
      ? token.volume24hUsd
      : window === "6h"
        ? token.volume6hUsd
        : window === "1h"
          ? token.volume1hUsd
          : token.volume5mUsd
  );
}

export function moveOver(token: BoardToken, window: SortWindow): number | null {
  return finite(
    window === "24h"
      ? token.change24hPct
      : window === "6h"
        ? token.change6hPct
        : window === "1h"
          ? token.change1hPct
          : token.change5mPct
  );
}

const SORT_KEY = "sigma:home:sort";
let sort: HomeSort = DEFAULT_SORT;
let sortRead = false;
const sortListeners = new Set<() => void>();

function isSort(v: unknown): v is HomeSort {
  if (!v || typeof v !== "object") return false;
  const s = v as { by?: unknown; window?: unknown; network?: unknown };
  return (
    (s.by === "auto" || SORT_OPTIONS.some((o) => o.key === s.by)) &&
    SORT_WINDOWS.some((w) => w === s.window) &&
    isChainScope(s.network)
  );
}

/** Read once, on the first subscription: after mount, so the server's HTML
 *  and the first paint agree on the default. */
function readSort() {
  if (sortRead) return;
  sortRead = true;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SORT_KEY) ?? "null");
    if (isSort(parsed)) sort = { by: parsed.by, window: parsed.window, network: parsed.network };
  } catch {
    /* storage blocked or the value is not ours: the default stands */
  }
}

export function setHomeSort(next: HomeSort): void {
  sort = next;
  try {
    window.localStorage.setItem(SORT_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the choice lasts the visit */
  }
  sortListeners.forEach((l) => l());
}

function subscribeSort(onChange: () => void): () => void {
  // React re-reads the snapshot right after subscribing, so a stored order
  // read here reaches the subscriber without a call of its own.
  readSort();
  sortListeners.add(onChange);
  return () => {
    sortListeners.delete(onChange);
  };
}
const currentSort = (): HomeSort => sort;
const serverSort = (): HomeSort => DEFAULT_SORT;

export function useHomeSort(): HomeSort {
  return useSyncExternalStore(subscribeSort, currentSort, serverSort);
}

/* ── the lists ────────────────────────────────────────────────────────── */

/** The pills the filters and the sort govern: the two market-feed lists. */
export type MarketPill = "trending" | "gainers";
export const isMarketPill = (chip: string): chip is MarketPill =>
  chip === "trending" || chip === "gainers";

/** A pill's list: the board's rows through Sigma Filters, then ranked. */
export function homeList(
  rows: BoardToken[],
  pill: MarketPill,
  filters: SigmaFiltersState,
  order: HomeSort,
  now: number
): BoardToken[] {
  const passed = filterForSurface(
    rows,
    (r) => fromBoardToken(r, now),
    filters,
    "dex",
    () => DEX_BOARD_TAB
  );
  // The sheet's Network: this network's tokens only (see the header).
  const onNetwork =
    order.network === "all" ? passed : passed.filter((r) => CHAIN[r.chain] === order.network);
  // Top Gainers is the rows that ROSE over the window, whatever they are then
  // ranked by.
  const base =
    pill === "gainers"
      ? onNetwork.filter((r) => (moveOver(r, order.window) ?? 0) > 0)
      : onNetwork;

  const by = order.by === "auto" ? (pill === "gainers" ? "change" : "volume") : order.by;
  const figure = (r: BoardToken): number | null => {
    switch (by) {
      case "volume":
        return volumeOver(r, order.window);
      case "change":
        return moveOver(r, order.window);
      case "mcap":
        return finite(r.marketCapUsd);
      case "liquidity":
        return finite(r.liquidityUsd);
      case "newest": {
        const t = r.pairCreatedAt ? Date.parse(r.pairCreatedAt) : Number.NaN;
        return Number.isFinite(t) ? t : null;
      }
    }
  };
  return base
    .map((r) => ({ r, v: figure(r) }))
    .filter((x): x is { r: BoardToken; v: number } => x.v !== null)
    .sort((a, b) => b.v - a.v)
    .map((x) => x.r);
}

/* ── what the sheet edits, and how it reads back ──────────────────────── */

/** The launchpads the DEX surface can tell apart. The registry lists more
 *  (fields.ts PROTOCOLS); the rest have no way to be read off a market row
 *  yet, and offering them would be a filter that matches nothing. */
export const LAUNCHPADS: readonly { key: ProtocolKey; label: string }[] = PROTOCOLS.filter(
  (p) => p.surfaces.dex !== "none"
).map((p) => ({ key: p.key, label: p.label }));

/** Each launchpad company's own logo, beside its name in the sheet (founder,
 *  2026-12-24: "make sure every launchpad company has their logo next to their
 *  name. Looks more professional."). An address is the company's logo at the
 *  vendor the board's token and chain pictures come from. That vendor has none
 *  for Moonshot, which wears the mark the desktop filter draws for it.
 *  Drawn by LaunchpadLogo. */
export const LAUNCHPAD_LOGO: Partial<Record<ProtocolKey, "sigma" | "drawn" | `https://${string}`>> = {
  sigma: "sigma",
  pump: "https://dd.dexscreener.com/ds-data/dexes/pumpfun.png",
  moonshot: "drawn",
  fourmeme: "https://dd.dexscreener.com/ds-data/dexes/fourmeme.png",
  meteoradbc: "https://dd.dexscreener.com/ds-data/dexes/meteoradbc.png",
};

/** The two rows with no company behind them, and so no logo to show. */
export const NOT_A_LAUNCHPAD: readonly ProtocolKey[] = ["otherDex", "unknownVenue"];

/** Age, as the sheet offers it. Each is an ordinary Sigma Filters age range,
 *  so a preset picked here reads correctly in the desktop modal too. */
export const AGE_PRESETS: readonly { label: string; range: AgeRange }[] = [
  { label: "All", range: { min: "", max: "", minUnit: "m", maxUnit: "m" } },
  { label: "< 1h", range: { min: "", max: "1", minUnit: "m", maxUnit: "h" } },
  { label: "< 24h", range: { min: "", max: "24", minUnit: "m", maxUnit: "h" } },
  { label: "< 7d", range: { min: "", max: "7", minUnit: "m", maxUnit: "d" } },
  { label: "> 7d", range: { min: "7", max: "", minUnit: "d", maxUnit: "m" } },
  { label: "> 30d", range: { min: "30", max: "", minUnit: "d", maxUnit: "m" } },
];

const sameAge = (a: AgeRange, b: AgeRange): boolean =>
  a.min.trim() === b.min.trim() &&
  a.max.trim() === b.max.trim() &&
  (a.min.trim() === "" || a.minUnit === b.minUnit) &&
  (a.max.trim() === "" || a.maxUnit === b.maxUnit);

/** The age pill's text: a preset's own label, or the range as set elsewhere. */
export function ageLabel(age: AgeRange): string {
  const preset = AGE_PRESETS.find((p) => sameAge(p.range, age));
  if (preset) return preset.label;
  const lo = age.min.trim() ? `${age.min.trim()}${age.minUnit}` : "";
  const hi = age.max.trim() ? `${age.max.trim()}${age.maxUnit}` : "";
  return lo && hi ? `${lo} – ${hi}` : lo ? `> ${lo}` : `< ${hi}`;
}

function usd(raw: string): string | null {
  const n = parseAbbrev(raw);
  if (n === null) return null;
  if (n >= 1e9) return `$${+(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${+(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${+(n / 1e3).toFixed(1)}K`;
  return `$${+n.toFixed(2)}`;
}

/** A dollar range's text on its row: "All", "$3K+", "≤ $1M", "$3K – $1M". */
export function rangeLabel(range: Range): string {
  const lo = usd(range.min);
  const hi = usd(range.max);
  if (lo && hi) return `${lo} – ${hi}`;
  if (lo) return `${lo}+`;
  if (hi) return `≤ ${hi}`;
  return "All";
}

export function launchpadLabel(protocols: FilterSet["protocols"]): string {
  if (protocols === "all") return "All";
  if (protocols.length === 0) return "None";
  if (protocols.length === 1) return PROTOCOL_BY_KEY[protocols[0]].label;
  return `${protocols.length} selected`;
}

export const networkLabel = (network: ChainScope): string => CHAIN_SCOPE_LABEL[network];

/** The desktop selector's own networks, Robinhood ahead of Solana here (founder,
 *  2026-12-26: "put Robinhood and solana first" and second). */
const rank = (network: ChainScope): number => (network === "all" ? 0 : network === "robinhood" ? 1 : 2);
export const NETWORKS = [...CHAIN_SCOPES].sort((a, b) => rank(a.key) - rank(b.key));

/** The draft the sheet opens on: the preset in use, copied. */
export function draftOf(state: SigmaFiltersState): FilterConfig {
  return cloneConfig(state.slots[state.active]);
}

/** The sheet's Reset: the chain scope and the whole Migrated set back to the
 *  baseline every preset starts from (its $3K market-cap floor included, as
 *  the desktop modal's own reset leaves it). The WHOLE set, not only the five
 *  rows the sheet shows: a keyword or a socials filter set on a desktop also
 *  narrows this list, and Reset is the one control here that can clear it.
 *  The other tabs' sets are not this list's and are left alone. */
export function resetDraft(draft: FilterConfig): FilterConfig {
  const base = baselineConfig();
  const next = cloneConfig(draft);
  next.scope = base.scope;
  next.sets[DEX_BOARD_TAB] = base.sets[DEX_BOARD_TAB];
  return next;
}

/** Whether a draft is exactly what Reset would leave. */
export function isBaseline(draft: FilterConfig): boolean {
  const base = baselineConfig();
  return (
    draft.scope === base.scope &&
    JSON.stringify(draft.sets[DEX_BOARD_TAB]) === JSON.stringify(base.sets[DEX_BOARD_TAB])
  );
}

