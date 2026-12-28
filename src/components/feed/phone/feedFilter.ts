// What the phone's For You and Following can be narrowed to (FiltersSheet.tsx), and what a
// row has to be to pass. Pure: no React, no fetch. feedRows.check.ts runs it.
//
// The choices are the founder's reference of 2026-12-28, with one more kind of row than it
// has: Posts, which is everything there that is no trade and no thesis.
//
// A row whose figure nobody knows does not pass a bound on that figure. The least size is a
// trade's alone, as in the reference: a thesis stays, whatever is held on it.

import { parseBound } from "@/lib/filters/parse";
import { rangeError } from "@/lib/filters/predicate";
import type { ThesisAssetClass } from "@/lib/thesis/types";

export const TYPES = [
  ["trades", "Trades"],
  ["closed", "Closed positions"],
  ["theses", "Theses"],
  ["milestones", "Profit milestones"],
  ["posts", "Posts"],
] as const;
export type FeedType = (typeof TYPES)[number][0];

export const ASSETS = [
  ["all", "All"],
  ["tokens", "Tokens"],
  ["stocks", "Stocks"],
  ["perps", "Perps"],
  ["nfts", "NFTs"],
] as const;
export type AssetPick = (typeof ASSETS)[number][0];
const CLASS: Record<Exclude<AssetPick, "all">, ThesisAssetClass> = { tokens: "MEME", stocks: "STOCK", perps: "PERP", nfts: "NFT" };

/** As they are picked and kept: "1K" is a least of a thousand dollars. */
export const SIZES = ["", "100", "1K", "5K", "10K", "100K"] as const;
export const WORTHS = ["", "10K", "100K", "1M"] as const;

/** Bounds as they were typed ("3K", "1.5m"). */
export interface Bounds {
  min: string;
  max: string;
}

export interface FeedFilter {
  asset: AssetPick;
  /** The kinds of row that are switched off. */
  without: readonly FeedType[];
  /** The least a trade came to. */
  size: string;
  /** What whoever it is by has. */
  worth: Bounds;
  /** The market cap of what it is about. */
  cap: Bounds;
}

const ANY: Bounds = { min: "", max: "" };
export const EVERYTHING: FeedFilter = { asset: "all", without: [], size: "", worth: ANY, cap: ANY };

const isAny = (b: Bounds) => !b.min.trim() && !b.max.trim();
export const isEverything = (f: FeedFilter): boolean => f.asset === "all" && f.without.length === 0 && !f.size && isAny(f.worth) && isAny(f.cap);

/** What is wrong with a pair of bounds, in words. */
export const boundsError = (b: Bounds): string | null => rangeError(b, "$");

/** What a filter looks at in a row. */
export interface Facts {
  type: FeedType;
  asset: ThesisAssetClass | null;
  usd: number | null;
  worthUsd: number | null;
  capUsd: number | null;
}

function within(b: Bounds, value: number | null): boolean {
  const min = parseBound(b.min, "$");
  const max = parseBound(b.max, "$");
  if (min === null && max === null) return true;
  return value !== null && Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max);
}

export function passes(f: FeedFilter, row: Facts): boolean {
  if (f.without.includes(row.type)) return false;
  if (f.asset !== "all" && CLASS[f.asset] !== row.asset) return false;
  if ((row.type === "trades" || row.type === "closed") && !within({ min: f.size, max: "" }, row.usd)) return false;
  return within(f.worth, row.worthUsd) && within(f.cap, row.capUsd);
}

/** One thing the list is narrowed to, under the tabs, and the filter without it. */
export interface Chip {
  key: string;
  words: string;
  off: FeedFilter;
}

const money = (typed: string) => `$${typed.trim().replace(/^\$/, "").toUpperCase()}`;
const between = (b: Bounds) => {
  const [min, max] = [b.min.trim(), b.max.trim()];
  return min && max ? `${money(min)}–${money(max)}` : min ? `>${money(min)}` : `<${money(max)}`;
};

export function chipsOf(f: FeedFilter): Chip[] {
  const chips: Chip[] = [];
  if (f.asset !== "all") chips.push({ key: "asset", words: ASSETS.find(([k]) => k === f.asset)![1], off: { ...f, asset: "all" } });
  const on = TYPES.filter(([k]) => !f.without.includes(k));
  if (f.without.length > 2) {
    chips.push({ key: "types", words: on.map(([, label]) => label).join(", "), off: { ...f, without: [] } });
  } else {
    for (const [k, label] of TYPES) {
      if (f.without.includes(k)) chips.push({ key: k, words: `No ${label.toLowerCase()}`, off: { ...f, without: f.without.filter((w) => w !== k) } });
    }
  }
  if (f.size) chips.push({ key: "size", words: `>${money(f.size)}`, off: { ...f, size: "" } });
  if (!isAny(f.worth)) chips.push({ key: "worth", words: `Portfolio ${between(f.worth)}`, off: { ...f, worth: ANY } });
  if (!isAny(f.cap)) chips.push({ key: "cap", words: `MC ${between(f.cap)}`, off: { ...f, cap: ANY } });
  return chips;
}

/** A filter as a device kept it. Anything that is not one is no filter. */
export function kept(raw: string | null): FeedFilter {
  try {
    const f = JSON.parse(raw ?? "null") as Partial<FeedFilter> | null;
    if (!f || typeof f !== "object") return EVERYTHING;
    const bounds = (b: unknown): Bounds => {
      const { min, max } = (b ?? {}) as Partial<Bounds>;
      const read = { min: typeof min === "string" ? min : "", max: typeof max === "string" ? max : "" };
      return boundsError(read) ? ANY : read;
    };
    const without = TYPES.map(([k]) => k).filter((k) => Array.isArray(f.without) && f.without.includes(k));
    return {
      asset: ASSETS.find(([k]) => k === f.asset)?.[0] ?? "all",
      without: without.length < TYPES.length ? without : [],
      size: SIZES.find((s) => s === f.size) ?? "",
      worth: bounds(f.worth),
      cap: bounds(f.cap),
    };
  } catch {
    return EVERYTHING;
  }
}
