// The phone's leaderboard as data: who stands on a board, and by what. Pure: no React, no
// fetch, and the clock is handed in. board.check.ts runs it.

import type { UserBadge } from "@/components/org/BadgeIcon";
import { entryOf, isPerp, type Held, type Position } from "@/components/profile/phone/book";
import type { WorthRange } from "@/components/profile/phone/worthMath";
import { usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import type { ArtMotif } from "@/lib/communities/demo";

/** The page's three tabs. */
export type BoardTab = "leaderboard" | "positions" | "frats";
export const BOARD_TABS: readonly (readonly [key: BoardTab, label: string])[] = [
  ["leaderboard", "Leaderboard"],
  ["positions", "Positions"],
  ["frats", "Frats"],
];
/** What `?tab=` opens on. */
export const tabOf = (asked: string | null): BoardTab => BOARD_TABS.find(([key]) => key === asked)?.[0] ?? "leaderboard";

/** Sigma's boards, under the first of them. */
export type BoardKind = "traders" | "diamonds" | "theses" | "communities" | "engagement";

const HOUR = 3_600_000;
export const WINDOW_MS: Readonly<Record<WorthRange, number>> = { "24h": 24 * HOUR, "7d": 7 * 24 * HOUR, "30d": 30 * 24 * HOUR, all: Infinity };

/** A frat, as small as it stands beside a name. */
export interface FratMark {
  id: string;
  name: string;
  imageUrl: string | null;
  artSeed: string;
  motif: ArtMotif;
  hue: number;
}

/** Somebody, as every row draws them. */
export interface Somebody {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: readonly UserBadge[];
  /** Their place by diamond points: the laurel at the corner of their picture. */
  place: number | null;
  frat: FratMark | null;
  /** Whether the reader follows them. Null: not known, and the row has no Follow. */
  follows: boolean | null;
  /** One of the Demo switch's people: following them sends nothing. */
  sample: boolean;
}

export type Gains = Readonly<Record<WorthRange, number>>;

export interface TraderRow {
  who: Somebody;
  gain: Gains;
  /** What they hold the most of, and how many more there are. */
  holds: readonly Held[];
  more: number;
}

export interface PositionRow {
  key: string;
  who: Somebody;
  followers: number;
  position: Position;
  open: boolean;
  /** "$90.4K MC", "$0.003176". */
  entry: string | null;
  /** What went into it. A perp's is the size of the trade: what somebody put down for one is
   *  nobody else's to see (founder, 2026-12-26). */
  spentUsd: number | null;
}

export interface FratRow {
  mark: FratMark;
  members: readonly { handle: string; name: string; avatarUrl: string | null }[];
  /** Null where nothing has been counted. */
  gain: Gains | null;
}

/** Best first. Two alike stand by their names, so that a board is the same one each time. */
export function ranked<T>(rows: readonly T[], by: (row: T) => number, name: (row: T) => string): T[] {
  return [...rows].sort((a, b) => by(b) - by(a) || name(a).localeCompare(name(b)));
}

/** The first three have a colour of their own. */
export const medalOf = (place: number): 1 | 2 | 3 | null => (place === 1 || place === 2 || place === 3 ? place : null);

/** What a position was entered at, in the words of its kind: a perp and a stock have a price,
 *  any other token its market cap, as everywhere on a phone. */
export function entryWords(position: Position, now: { priceUsd: number; capUsd: number | null } | null): string | null {
  if (!now) return null;
  if (isPerp(position)) return usdPrice(entryOf(position, now.priceUsd));
  if (position.gainPct === null) return null;
  const ratio = 1 / (1 + position.gainPct / 100);
  if (position.on.assetClass === "STOCK" || now.capUsd === null) return usdPrice(now.priceUsd * ratio);
  return `${usdCompact(now.capUsd * ratio)} MC`;
}

/** What went in: what it is worth less what it has made, and a perp's size. */
export function spentOf(position: Position): number | null {
  if (position.valueUsd === null) return null;
  return isPerp(position) ? position.valueUsd : position.valueUsd - (position.gainUsd ?? 0);
}

export type PositionSort = "all" | "coins" | "stocks" | "perps";
export const POSITION_SORTS: readonly { key: PositionSort; label: string }[] = [
  { key: "all", label: "All" },
  { key: "coins", label: "Coins" },
  { key: "stocks", label: "Stocks" },
  { key: "perps", label: "Perps" },
];

const kindOf = (p: Position): Exclude<PositionSort, "all"> => (isPerp(p) ? "perps" : p.on.assetClass === "STOCK" ? "stocks" : "coins");

/** The best of them: opened, or ended, within the window, and by the dollars they made. */
export function bestPositions(rows: readonly PositionRow[], o: { window: WorthRange; sort: PositionSort; now: number; most: number }): PositionRow[] {
  const since = o.now - WINDOW_MS[o.window];
  const in_ = rows.filter((r) => (r.position.gainUsd ?? 0) > 0 && r.position.at >= since && (o.sort === "all" || kindOf(r.position) === o.sort));
  return ranked(in_, (r) => r.position.gainUsd ?? 0, (r) => r.key).slice(0, o.most);
}
