// What counts for a coin's points, and whose.
//
// Pure: the daily pull applies it (fairPlayRun.ts) and fairPlay.check.ts holds
// it. The limits themselves stand in lib/marketing/constants.ts, where the
// boards read them too: the weights next door never go to a browser.
//
// Nothing here removes anything. A post or a person that stops counting keeps
// its row, and counts again the day it meets the rules again.

import { MAX_POSTS_A_DAY, MIN_ACCOUNT_AGE_DAYS, MIN_ACCOUNT_FOLLOWERS } from "@/lib/marketing/constants";
import { aggregate, scorePost, type PostMetrics, type ScoredAuthor } from "./scoring";

const DAY_MS = 86_400_000;

/** What X says about an account; null where it did not say. */
export type XAccountFacts = { id: string; createdAt: Date | null; followers: number | null };

/** What X did not say is never held against anybody. */
export function accountCounts(a: XAccountFacts, now: Date): boolean {
  const oldEnough = a.createdAt === null || now.getTime() - a.createdAt.getTime() >= MIN_ACCOUNT_AGE_DAYS * DAY_MS;
  return oldEnough && (a.followers === null || a.followers >= MIN_ACCOUNT_FOLLOWERS);
}

export type ObservedPost = {
  xPostId: string;
  xAuthorId: string;
  postedAt: Date;
  /** How many of our hashtags it carries. 0 = X no longer has the post. */
  sigmaTagCount: number;
  metrics: PostMetrics;
};

/** The posts that count: still on X, and among their author's best of the day.
 *  Equal ones are told apart by id, so the same posts always count the same. */
export function countingPosts<P extends ObservedPost>(posts: readonly P[]): P[] {
  const days = new Map<string, { post: P; score: number }[]>();
  for (const post of posts) {
    if (post.sigmaTagCount < 1) continue;
    const day = `${post.xAuthorId}:${Math.floor(post.postedAt.getTime() / DAY_MS)}`;
    const scored = { post, score: scorePost(post.metrics, post.sigmaTagCount) };
    const same = days.get(day);
    if (same) same.push(scored);
    else days.set(day, [scored]);
  }
  return [...days.values()].flatMap((day) =>
    day
      .sort((a, b) => b.score - a.score || (a.post.xPostId < b.post.xPostId ? -1 : 1))
      .slice(0, MAX_POSTS_A_DAY)
      .map((s) => s.post)
  );
}

/** One coin's board: EVERY author it has seen. Somebody for whom nothing
 *  counts any more stands at 0, or yesterday's score would stay. */
export function fairBoard(posts: readonly ObservedPost[], notCounting: ReadonlySet<string>): ScoredAuthor[] {
  const ranked = aggregate(countingPosts(posts.filter((p) => !notCounting.has(p.xAuthorId))));
  const has = new Set(ranked.map((r) => r.xAuthorId));
  const rest = [...new Set(posts.map((p) => p.xAuthorId))].filter((id) => !has.has(id));
  return [...ranked, ...rest.map((xAuthorId) => ({ xAuthorId, score: 0, postCount: 0 }))];
}

/** The posts X is asked about today, `most` at most. First the young ones the
 *  search should have brought again and did not, newest first; then the older
 *  ones in turn, so that each is asked about every few days and the reads stay
 *  the same however many there are. */
export function postsToAsk<P extends { xPostId: string; postedAt: Date; metricsAt: Date }>(
  posts: readonly P[],
  a: { now: Date; youngSince: Date; most: number }
): P[] {
  const unread = posts.filter((p) => p.metricsAt.getTime() < a.now.getTime());
  const young = unread
    .filter((p) => p.postedAt >= a.youngSince)
    .sort((x, y) => y.postedAt.getTime() - x.postedAt.getTime())
    .slice(0, a.most);
  const left = a.most - young.length;
  const older = unread.filter((p) => p.postedAt < a.youngSince).sort((x, y) => (x.xPostId < y.xPostId ? -1 : 1));
  if (older.length <= left) return [...young, ...older];
  if (left <= 0) return young;
  const turns = Math.ceil(older.length / left);
  const from = (Math.floor(a.now.getTime() / DAY_MS) % turns) * left;
  return [...young, ...older.slice(from, from + left)];
}

/** Somebody is paid from a count made AFTER they connected X: an earlier one
 *  never looked at their account. */
export function countedSinceConnecting(computedAt: Date, linkedAt: Date | undefined): boolean {
  return linkedAt !== undefined && linkedAt.getTime() <= computedAt.getTime();
}
