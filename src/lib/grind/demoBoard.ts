// What a Pre-Launch board shows with the viewer's Demo switch on: the answer the route
// would give (/api/marketing/leaderboard?open=1), from the coins and the people of ./demo,
// so that a board and its coin's card on /communities tell one story. The people of a
// card's own board have the scores they have there, and under them stand as many more as
// that card counts wallets, the reader among them. The scorer makes the points and the
// claim's own sum the shares, as for real ones.
//
// Loaded only when it is needed (components/marketing/usePreLaunchBoard).

import { mulberry32, seedFrom } from "@/lib/communities/demo";
import { byPoints, shapeLeaderboard, type PickCoin, type RankedRow } from "@/lib/marketing/boardRows";
import { DEFAULT_WALLET_CAP_BPS, GRIND_PULL_UTC_HOUR } from "@/lib/marketing/constants";
import type { XLeaderboardAnswer, XLeaderboardLimit } from "@/lib/marketing/leaderboard";
import { toMillipoints } from "@/lib/marketing/scoring";
import { coinsOf, pointsOf, poolShares, reservedFor } from "@/lib/marketing/share";
import { EXTRA_AUDIENCE, PERSONAS } from "@/lib/mock-content";
import { demoGrindProjects } from "./demo";
import { aggregate, type PostMetrics } from "./scoring";
import type { GrindProjectVM } from "./types";

/** The reader, as the page knows them. */
export interface BoardReader {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface SampleCoin {
  project: GrindProjectVM;
  pick: PickCoin;
  rows: RankedRow[];
  totalPoints: bigint;
  shareOf: (userId: string) => string | null;
}

const HOUR = 3_600_000;
const sum = (posts: readonly PostMetrics[], of: (p: PostMetrics) => number) => posts.reduce((n, p) => n + of(p), 0);
/** What one person's posts come to. */
const scoreOf = (posts: readonly PostMetrics[]) => aggregate(posts.map((metrics) => ({ xAuthorId: "one", sigmaTagCount: 1, metrics })))[0]?.score ?? 0;

/** The people under a card's own board: a post or a few each, and always fewer points than
 *  the last one on it, so that everybody on the card keeps their place. */
function under(p: GrindProjectVM, known: readonly RankedRow[], me: BoardReader | null): RankedRow[] {
  const last = Math.min(...known.map((r) => r.points));
  const rnd = mulberry32(seedFrom(`board:${p.id}`));
  const span = (from: number, to: number) => Math.round(from + rnd() * (to - from));
  const many = Math.max(0, p.walletsQualified - known.length);
  const made = Array.from({ length: many }, () => {
    const posts = Array.from({ length: span(1, 5) }, () => ({ replyCount: span(0, 9), impressionCount: span(180, 7_000), likeCount: span(3, 170) }));
    while (posts.length > 1 && scoreOf(posts) >= last) posts.pop();
    return posts;
  })
    .filter((posts) => scoreOf(posts) < last)
    .sort((a, b) => scoreOf(b) - scoreOf(a));
  const there = new Set([me?.username, ...known.map((r) => r.username)]);
  const cast: BoardReader[] = EXTRA_AUDIENCE.filter((a) => !there.has(a.username))
    .map((a) => ({ a, at: rnd() }))
    .sort((x, y) => x.at - y.at)
    .map(({ a }) => a);
  // The reader is in the upper part of them.
  if (me) cast.splice(Math.floor(made.length / 4), 0, me);
  return made.slice(0, cast.length).map((posts, i) => {
    const who = cast[i]!;
    return {
      userId: who.id,
      username: who.username,
      displayName: who.displayName,
      avatarUrl: who.avatarUrl,
      xHandle: who.username,
      points: scoreOf(posts),
      postCount: posts.length,
      likes: sum(posts, (x) => x.likeCount),
      comments: sum(posts, (x) => x.replyCount),
      views: sum(posts, (x) => x.impressionCount),
    };
  });
}

function coinOf(p: GrindProjectVM, me: BoardReader | null, now: number): SampleCoin {
  // Somebody who never connected X is on the card's board and on none of these.
  const known: RankedRow[] = p.board
    .filter((r) => r.linked)
    .map((r) => ({
      userId: PERSONAS.find((x) => x.username === r.handle)?.id ?? r.handle,
      username: r.handle,
      displayName: r.displayName,
      avatarUrl: r.avatarUrl,
      xHandle: r.handle,
      points: r.score,
      postCount: r.postCount,
      likes: r.raw?.likes ?? 0,
      comments: r.raw?.replies ?? 0,
      views: r.raw?.views ?? 0,
    }));
  const rows = [...known, ...under(p, known, me)].sort(byPoints);
  const allocationBps = p.allocationPct * 100;
  const { totalPoints, byWallet } = poolShares(
    rows.map((r) => ({ wallet: r.userId, points: toMillipoints(r.points) })),
    { reserved: reservedFor(allocationBps), capBps: DEFAULT_WALLET_CAP_BPS, held: 0n }
  );
  return {
    project: p,
    pick: {
      ticker: p.ticker,
      hashtag: p.hashtag,
      name: p.name,
      imageUrl: p.card.imageUrl,
      mint: p.card.mint,
      allocationBps,
      closesAt: new Date(now + p.hoursLeft * HOUR).toISOString(),
      art: { motif: p.card.motif, hue: p.card.hue },
    },
    rows,
    totalPoints,
    shareOf: (userId) => byWallet.get(userId)?.toString() ?? null,
  };
}

/** Everybody once, with what they have on all of the coins. */
function together(coins: readonly SampleCoin[]): RankedRow[] {
  const byUser = new Map<string, RankedRow>();
  for (const r of coins.flatMap((c) => c.rows)) {
    const has = byUser.get(r.userId);
    byUser.set(
      r.userId,
      has
        ? { ...has, points: has.points + r.points, postCount: has.postCount + r.postCount, likes: has.likes + r.likes, comments: has.comments + r.comments, views: (has.views ?? 0) + (r.views ?? 0) }
        : r
    );
  }
  return [...byUser.values()].sort(byPoints);
}

let kept: { for: string | null; coins: SampleCoin[] } | null = null;

/** `hashtag`: undefined is the first coin there is, null all of them. Null with the switch
 *  off. */
export function demoPreLaunchBoard(
  demo: boolean,
  a: { me: BoardReader | null; hashtag: string | null | undefined; q: string; limit: XLeaderboardLimit; now: number }
): XLeaderboardAnswer | null {
  if (!demo) return null;
  const mine = a.me?.id ?? null;
  if (!kept || kept.for !== mine) kept = { for: mine, coins: demoGrindProjects(true).map((p) => coinOf(p, a.me, a.now)) };
  const { coins } = kept;
  const coin = a.hashtag === null ? undefined : (coins.find((c) => c.pick.hashtag === a.hashtag) ?? coins[0]);
  const counted = new Date(a.now);
  counted.setUTCHours(GRIND_PULL_UTC_HOUR, 2, 0, 0);
  if (counted.getTime() > a.now) counted.setUTCDate(counted.getUTCDate() - 1);
  return {
    ...shapeLeaderboard(coin ? coin.rows : together(coins), { limit: a.limit, q: a.q, viewerUserId: mine, shareOf: coin?.shareOf }),
    pull: { at: counted.toISOString(), state: "RAN" },
    open: coins.map((c) => c.pick),
    ...(coin
      ? {
          campaign: {
            ticker: coin.pick.ticker,
            hashtag: coin.pick.hashtag,
            mode: coin.project.mode,
            name: coin.pick.name,
            imageUrl: coin.pick.imageUrl,
            chain: "solana",
            mint: coin.pick.mint,
            allocationBps: coin.pick.allocationBps,
            status: "FUNDED" as const,
            onchainAddress: null,
            launchAt: null,
            claimEnd: coin.pick.closesAt,
            taxEnd: null,
            thresholdWallets: coin.project.walletsRequired,
            walletCapBps: DEFAULT_WALLET_CAP_BPS,
            createdById: null,
            poolTokens: coinsOf(reservedFor(coin.pick.allocationBps)),
            totalPoints: pointsOf(coin.totalPoints),
          },
          threshold: coin.project.walletsRequired,
          participants: coin.rows.length,
          cut: 0,
        }
      : {}),
    ticker: coin?.pick.ticker ?? null,
    hashtag: coin?.pick.hashtag ?? null,
    limit: a.limit,
    q: a.q || null,
    viewer: a.me && { userId: a.me.id, username: a.me.username },
    ...(a.me ? { x: { connected: true, handle: a.me.username, configured: true } } : {}),
    refreshesAt: new Date(counted.getTime() + 24 * HOUR).toISOString(),
  };
}
