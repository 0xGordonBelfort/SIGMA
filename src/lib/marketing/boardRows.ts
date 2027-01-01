// The rows of a Pre-Launch board and how they read: who is shown, under which place, and
// every figure and rule in words. ISOMORPHIC: the route numbers and searches its rows here,
// the Demo switch's board (lib/grind/demoBoard.ts) goes through the same, and the phone and
// the desktop say the same thing the same way. boardRows.check.ts runs it.

import { BPS_DENOMINATOR, DEFAULT_WALLET_CAP_BPS, MAX_POSTS_A_DAY, MIN_ACCOUNT_AGE_DAYS, MIN_ACCOUNT_FOLLOWERS } from "@/lib/marketing/constants";
import type { XLeaderboard, XLeaderboardRow, XOpenCampaign } from "@/lib/marketing/leaderboard";
import { coinsOf, percentOfPool, reservedFor } from "@/lib/marketing/share";

/** Somebody on a board, before they have a place on it. */
export type RankedRow = Omit<XLeaderboardRow, "rank" | "share">;

/** Most points first, and two alike by their names. */
export const byPoints = (a: RankedRow, b: RankedRow): number => b.points - a.points || a.username.localeCompare(b.username);

/** The start of a Sigma username, an X handle or any word of a name, in any case; a leading
 *  `@` is ignored because people type it. */
export function matchesLeaderboardQuery(row: Pick<RankedRow, "username" | "xHandle" | "displayName">, q: string): boolean {
  const needle = q.trim().replace(/^@/, "").toLowerCase();
  if (!needle) return true;
  return (
    row.username.toLowerCase().startsWith(needle) ||
    (row.xHandle !== null && row.xHandle.toLowerCase().startsWith(needle)) ||
    ` ${(row.displayName ?? "").toLowerCase()}`.includes(` ${needle}`)
  );
}

/** Number, filter, slice, and pull the viewer's row out of the SAME list. */
export function shapeLeaderboard(
  ranked: readonly RankedRow[],
  a: { limit: number; q?: string | null; viewerUserId?: string | null; shareOf?: (userId: string) => string | null }
): Pick<XLeaderboard, "rows" | "total" | "me"> {
  const numbered = ranked.map((r, i) => ({ ...r, rank: i + 1 }));
  const shared = (r: (typeof numbered)[number]): XLeaderboardRow => ({ ...r, share: a.shareOf?.(r.userId) ?? null });
  const q = a.q?.trim() ?? "";
  const filtered = q ? numbered.filter((r) => matchesLeaderboardQuery(r, q)) : numbered;
  const found = a.viewerUserId ? numbered.find((r) => r.userId === a.viewerUserId) : undefined;
  const mine = found ? shared(found) : null;
  return {
    rows: filtered.slice(0, a.limit).map(shared),
    total: numbered.length,
    me: mine
      ? { rank: mine.rank, points: mine.points, postCount: mine.postCount, likes: mine.likes, comments: mine.comments, views: mine.views, share: mine.share }
      : null,
  };
}

/* ── which board, which coin ── */

/** `/leaderboard?board=` opens on it. */
export const PRE_LAUNCH_BOARD = "pre-launch";

/** A coin of the picker. `art`: what one without a picture wears, where that is not its
 *  ticker's own (the Demo switch's coins: the one of their card on /communities). */
export type PickCoin = XOpenCampaign & { art?: { motif: string; hue: number } };

/* ── figures in words ── */

const SHORT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
/** "340", "8.4K", "1.6M". */
export const shortly = (n: number): string => SHORT.format(n);

export const pointsWords = (points: number): string => Math.round(points).toLocaleString("en-US");

/** A ticker beside a figure: a long one is cut before the figure is. */
export const tickerWords = (ticker: string): string => (ticker.length > 8 ? `${ticker.slice(0, 6)}\u2026` : ticker);

const some = (n: number, one: string): string => `${shortly(n)} ${one}${n === 1 ? "" : "s"}`;
export type Drawn = Pick<XLeaderboardRow, "postCount" | "likes" | "comments">;
/** "12 posts · 340 likes · 41 comments". */
export const drewWords = (r: Drawn): string => [some(r.postCount, "post"), some(r.likes, "like"), some(r.comments, "comment")].join(" \u00b7 ");

/** Somebody's share of a coin's pool: "6M ORB", "3%" of it. Null where there is none to
 *  state. */
export function shareWords(share: string | null | undefined, coin: Pick<XOpenCampaign, "ticker" | "allocationBps"> | null): { coins: string; part: string } | null {
  if (share === null || share === undefined || coin === null) return null;
  const units = BigInt(share);
  const pct = percentOfPool(units, reservedFor(coin.allocationBps));
  return { coins: `${shortly(coinsOf(units))} ${tickerWords(coin.ticker)}`, part: pct > 0 && pct < 0.01 ? "<0.01%" : `${Number(pct.toFixed(2))}%` };
}

/** "Updated 5h ago", "Updated Dec 4": when the posts were last counted. Null before the
 *  first time. */
export function updatedWords(at: string | null, now: number): string | null {
  if (at === null) return null;
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes}m ago`;
  if (minutes < 24 * 60) return `Updated ${Math.floor(minutes / 60)}h ago`;
  if (minutes < 30 * 24 * 60) return `Updated ${Math.floor(minutes / (24 * 60))}d ago`;
  return `Updated ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/* ── the rules ── */

/** What earns points, the most first (the founder's order, lib/grind/scoring.ts). */
export const WHAT_COUNTS = ["Posts", "Comments", "Views", "Likes"] as const;

/** The most one wallet is paid, in percent of the pool. */
export const CAP_PCT = (DEFAULT_WALLET_CAP_BPS / BPS_DENOMINATOR) * 100;

export const COUNT_RULES: readonly string[] = [
  `Counted once a day: your ${MAX_POSTS_A_DAY} best posts of the day.`,
  `Your X has to be ${MIN_ACCOUNT_AGE_DAYS} days old with ${MIN_ACCOUNT_FOLLOWERS} followers, and connected before the count.`,
  "A post with two coins\u2019 hashtags is split between them. Deleted posts stop counting.",
  `Your share is your points out of everyone\u2019s, up to ${CAP_PCT}% of the pool.`,
];
