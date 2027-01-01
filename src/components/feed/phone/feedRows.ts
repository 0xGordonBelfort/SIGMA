// The rows of the phone's For You and Following (Home.tsx): the feed's posts, and between them
// what people did with their money. Pure: no React, no fetch. feedRows.check.ts runs it.
//
//   Following   everything the people they follow did and said, newest first
//   For You     the posts in the feed's own order, with a trade or a milestone between them

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { Held } from "@/components/profile/phone/book";
import type { FeedItem } from "@/components/feed/FeedTabs";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import { passes, type Facts, type FeedFilter } from "./feedFilter";

/** Whoever a row is about. */
export interface Trader {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: readonly UserBadge[];
  /** Their place on the leaderboard, where it is among the first hundred. */
  place: number | null;
  /** What they have, where that is known. */
  worthUsd: number | null;
}

export interface FeedTrade {
  id: string;
  who: Trader;
  /** A perp is opened, added to and closed; anything else is bought and sold. */
  did: "opened" | "increased" | "closed" | "bought" | "sold";
  on: Held;
  perp?: { side: "long" | "short"; leverage?: number };
  /** The size of a perp's trade, or the money that changed hands. */
  usd: number | null;
  priceUsd: number | null;
  capUsd: number | null;
  /** What it made, where it ended a position. */
  gainUsd: number | null;
  at: number;
}

export interface FeedMilestone {
  id: string;
  who: Trader;
  /** The round sum they are up by. */
  usd: number;
  /** Since when. */
  over: string;
  at: number;
}

export type Act = { kind: "trade"; trade: FeedTrade } | { kind: "milestone"; milestone: FeedMilestone };
export type Row = FeedItem | Act;

/** The least a trade comes to that For You brings up by itself. */
export const LARGE_USD = 400;

const atOf = (act: Act): number => (act.kind === "trade" ? act.trade.at : act.milestone.at);
export const whoOf = (act: Act): Trader => (act.kind === "trade" ? act.trade.who : act.milestone.who);
export const newestFirst = (acts: readonly Act[]): Act[] => [...acts].sort((a, b) => atOf(b) - atOf(a));

/** What the filter goes by, of a row. */
export function factsOf(row: Row, under?: ReadonlyMap<string, PostThesis>, worth?: ReadonlyMap<string, number>): Facts {
  if (row.kind === "trade") {
    const { did, gainUsd, on, usd, capUsd, who } = row.trade;
    return { type: did === "closed" || gainUsd !== null ? "closed" : "trades", asset: on.assetClass, usd, capUsd, worthUsd: who.worthUsd };
  }
  if (row.kind === "milestone") return { type: "milestones", asset: null, usd: null, capUsd: null, worthUsd: row.milestone.who.worthUsd };
  if (row.kind === "token") return { type: "posts", asset: "MEME", usd: null, capUsd: row.launch.marketCapUsd, worthUsd: null };
  if (row.kind === "market") return { type: "theses", asset: null, usd: null, capUsd: null, worthUsd: null };
  if (row.kind === "space") return { type: "posts", asset: null, usd: null, capUsd: null, worthUsd: worth?.get(row.space.creator.id) ?? null };
  const { post } = row;
  const card = under?.get(post.id);
  const thesis = card?.thesis ?? post.thesis ?? null;
  return {
    type: thesis && !card?.shared ? "theses" : "posts",
    asset: thesis?.assetClass ?? null,
    usd: null,
    capUsd: card?.capUsd ?? null,
    worthUsd: worth?.get(post.author.id) ?? null,
  };
}

/** When a post was written. Null for a row that does not stand at its own time. */
const writtenAt = (item: FeedItem): number | null => (item.kind === "post" && !item.post.repostedBy ? Date.parse(item.post.createdAt) : null);

/** Newest first. The posts keep the order they came in: one that somebody reposted stands where
 *  the repost does, and has the date of its writing. `down`: the posts are read as far back as
 *  this. */
function byTime(items: readonly FeedItem[], acts: readonly Act[], down: number): Row[] {
  const rows: Row[] = [];
  let next = 0;
  for (const item of items) {
    const at = writtenAt(item);
    while (at !== null && next < acts.length && atOf(acts[next]) > at) rows.push(acts[next++]);
    rows.push(item);
  }
  // What is older than that waits for the posts that go before it.
  return [...rows, ...acts.slice(next).filter((act) => atOf(act) > down)];
}

/** After the second row, and after every third from there. */
const FIRST = 2;
const EVERY = 3;
function between(items: readonly FeedItem[], acts: readonly Act[], more: boolean): Row[] {
  const rows: Row[] = [];
  let next = 0;
  items.forEach((item, i) => {
    rows.push(item);
    if (i + 1 >= FIRST && (i + 1 - FIRST) % EVERY === 0 && next < acts.length) rows.push(acts[next++]);
  });
  return more ? rows : [...rows, ...acts.slice(next)];
}

export function rowsOf(o: {
  tab: "foryou" | "following";
  items: readonly FeedItem[];
  /** Newest first. */
  acts: readonly Act[];
  filter: FeedFilter;
  /** There is more of the feed to read. */
  more: boolean;
  under?: ReadonlyMap<string, PostThesis>;
  worth?: ReadonlyMap<string, number>;
}): Row[] {
  const pass = (row: Row) => passes(o.filter, factsOf(row, o.under, o.worth));
  const [items, acts] = [o.items.filter(pass), o.acts.filter(pass)];
  if (o.tab === "foryou") return between(items, acts, o.more);
  // By the last post that was read, also where the filter hides it.
  const last = o.items.map(writtenAt).filter((at) => at !== null).pop();
  return byTime(items, acts, o.more ? (last ?? Infinity) : -Infinity);
}

/** Where the next ones go in when more of the acts are read: behind the last that is drawn. Null
 *  while some that are known wait for posts, and where the filter wants no trades. */
export function endOfActs(rows: readonly Row[], acts: readonly Act[], filter: FeedFilter): number | null {
  if (filter.without.includes("trades") && filter.without.includes("closed")) return null;
  const drawn = rows.flatMap((row, i) => (row.kind === "trade" || row.kind === "milestone" ? [i + 1] : []));
  return drawn.length < acts.filter((act) => passes(filter, factsOf(act))).length ? null : (drawn.pop() ?? 0);
}
