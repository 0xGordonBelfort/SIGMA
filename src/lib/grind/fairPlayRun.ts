import "server-only";

// What the daily pull asks X before a coin's board lands: are the older posts
// still there, and are the accounts ordinary ones? (The rules: fairPlay.ts.)
//
// Only people who connected X are asked about: nobody else can be paid, and
// the reads stay few. A few requests a coin, on top of its search pages:
//   • an ACCOUNT is asked about until it has passed once. One that has been on
//     a board since its owner connected is old enough for good;
//   • a POST is asked about when the search should have brought it again and
//     did not, and after that in turn (postsToAsk).
// A question X does not answer never costs a coin its board: the posts stay as
// they were, and somebody new waits for the next count. Where X refuses the
// question itself, nobody is held to an answer nobody can get.

import { prisma } from "@/lib/prisma";
import {
  accountCounts,
  countedSinceConnecting,
  countingPosts,
  postsToAsk,
  type ObservedPost,
} from "./fairPlay";
import {
  lookupAccounts,
  lookupPosts,
  X_LOOKUP_MAX,
  XCreditsDepletedError,
  XRateLimitedError,
  XRequestRejectedError,
  XUnauthorizedError,
} from "./xSearch";

/** Posts asked about for one coin in one run: five requests. */
const MAX_POSTS_ASKED = 500;
/** Accounts asked about for one coin in one run: twenty requests at the most,
 *  and as good as none once everybody has passed. */
const MAX_ACCOUNTS_ASKED = 2_000;

export type ObservedRow = ObservedPost & { tags: string[]; metricsAt: Date };

/** `REFUSED`: X will not answer this question at all. `FAILED`: it did not now. */
type Answer<T> = { said: T } | "REFUSED" | "FAILED";

function chunks<T>(of: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < of.length; i += X_LOOKUP_MAX) out.push(of.slice(i, i + X_LOOKUP_MAX));
  return out;
}

export function fairPlayRun(run: {
  /** The run's own clock: what was read in this run carries it. */
  now: Date;
  /** Nothing is asked past this moment (the pull's own). */
  deadline: number;
  /** The search reads everything younger than this again on every run. */
  youngSince: Date;
  /** What could not be asked, for the pull's answer and its log. */
  note: (line: string) => void;
}) {
  /** What is known of an account in this run. */
  const accounts = new Map<string, boolean>();
  /** Posts asked about in this run: a board is counted twice when another
   *  coin's walk touches it, and X is not asked twice. */
  const asked = new Set<string>();
  /** Set once X will not be asked again in this run. */
  let over: "REFUSED" | "FAILED" | null = null;
  const totals = { postsGone: 0, postsBack: 0, accountsNotCounting: 0, accountsWaiting: 0 };

  async function ask<T>(question: () => Promise<T>): Promise<Answer<T>> {
    if (over) return over;
    if (Date.now() >= run.deadline) return "FAILED";
    for (let second = false; ; second = true) {
      try {
        return { said: await question() };
      } catch (e) {
        // Not rethrown: the board is counted from what is stored either way,
        // and `question` only ever asks X, so a database error cannot be
        // taken for X's.
        const why = e instanceof Error ? e.message : String(e);
        if (e instanceof XRequestRejectedError) over = "REFUSED";
        else if (e instanceof XCreditsDepletedError || e instanceof XUnauthorizedError || e instanceof XRateLimitedError) over = "FAILED";
        if (over) {
          run.note(`fair play: X is not asked again in this run: ${why}`);
          return over;
        }
        if (second) {
          run.note(`fair play: X did not answer: ${why}`);
          return "FAILED";
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  /** Every connected author of a coin is settled here: counts, does not, or
   *  (undefined in `accounts`) waits for the next count. */
  async function askAccounts(tag: string, linked: ReadonlyMap<string, Date>): Promise<void> {
    const before = await prisma.grindScore.findMany({
      where: { xAuthorId: { in: [...linked.keys()] }, score: { gt: 0 } },
      select: { xAuthorId: true, computedAt: true },
    });
    for (const b of before) {
      if (!accounts.has(b.xAuthorId) && countedSinceConnecting(b.computedAt, linked.get(b.xAuthorId))) accounts.set(b.xAuthorId, true);
    }
    const unknown = [...linked.keys()].filter((id) => !accounts.has(id));
    for (const ids of chunks(unknown.slice(0, MAX_ACCOUNTS_ASKED))) {
      const a = await ask(() => lookupAccounts(ids));
      if (a === "REFUSED") ids.forEach((id) => accounts.set(id, true));
      if (typeof a === "string") continue;
      for (const facts of a.said.accounts) accounts.set(facts.id, accountCounts(facts, run.now));
      for (const id of a.said.gone) accounts.set(id, false);
    }
    const waiting = unknown.filter((id) => !accounts.has(id)).length;
    totals.accountsWaiting += waiting;
    totals.accountsNotCounting += unknown.filter((id) => accounts.get(id) === false).length;
    if (waiting > 0) run.note(`#${tag}: ${waiting} connected account(s) not asked about yet, so they count from the next run on`);
  }

  /** The posts X no longer has stop counting, and one that is back counts
   *  again. Answers the rows that changed, by post. */
  async function askPosts(rows: readonly ObservedRow[], linked: ReadonlyMap<string, Date>): Promise<Map<string, number>> {
    const theirs = rows.filter((r) => linked.has(r.xAuthorId) && accounts.get(r.xAuthorId) === true);
    const counting = new Set(countingPosts(theirs).map((r) => r.xPostId));
    const open = theirs.filter((r) => !asked.has(r.xPostId) && (r.sigmaTagCount < 1 || counting.has(r.xPostId)));
    const changed = new Map<string, number>();
    for (const posts of chunks(postsToAsk(open, { now: run.now, youngSince: run.youngSince, most: MAX_POSTS_ASKED }))) {
      const a = await ask(() => lookupPosts(posts.map((p) => p.xPostId)));
      if (typeof a === "string") break;
      for (const p of posts) {
        asked.add(p.xPostId);
        if (a.said.gone.has(p.xPostId) && p.sigmaTagCount > 0) changed.set(p.xPostId, 0);
        else if (a.said.here.has(p.xPostId) && p.sigmaTagCount < 1) changed.set(p.xPostId, p.tags.length);
      }
    }
    // One write for each divisor: 0 for those gone, and the count of their own
    // hashtags for those back.
    for (const count of new Set(changed.values())) {
      const ids = [...changed].filter(([, c]) => c === count).map(([id]) => id);
      await prisma.xPostObservation.updateMany({ where: { xPostId: { in: ids } }, data: { sigmaTagCount: count } });
      if (count === 0) totals.postsGone += ids.length;
      else totals.postsBack += ids.length;
    }
    return changed;
  }

  return {
    totals,
    /** One coin's stored posts as they stand today, and whose do not count.
     *  `alsoOn`: the other coins whose boards the same change touches. */
    async look(
      tag: string,
      rows: readonly ObservedRow[],
      links: readonly { xUserId: string; linkedAt: Date }[]
    ): Promise<{ rows: readonly ObservedRow[]; notCounting: Set<string>; alsoOn: Set<string> }> {
      if (links.length === 0) return { rows, notCounting: new Set(), alsoOn: new Set() };
      const linked = new Map(links.map((l) => [l.xUserId, l.linkedAt]));
      await askAccounts(tag, linked);
      const changed = await askPosts(rows, linked);
      const alsoOn = new Set(rows.filter((r) => changed.has(r.xPostId)).flatMap((r) => r.tags));
      alsoOn.delete(tag);
      return {
        rows: changed.size === 0 ? rows : rows.map((r) => ({ ...r, sigmaTagCount: changed.get(r.xPostId) ?? r.sigmaTagCount })),
        notCounting: new Set([...linked.keys()].filter((id) => accounts.get(id) !== true)),
        alsoOn,
      };
    },
  };
}
