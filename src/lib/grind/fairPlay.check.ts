// npx tsx --tsconfig tsconfig.json src/lib/grind/fairPlay.check.ts

import { MAX_POSTS_A_DAY, MIN_ACCOUNT_AGE_DAYS, MIN_ACCOUNT_FOLLOWERS } from "@/lib/marketing/constants";
import {
  accountCounts,
  countedSinceConnecting,
  countingPosts,
  fairBoard,
  postsToAsk,
  type ObservedPost,
} from "./fairPlay";
import { aggregate, scorePost } from "./scoring";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

const DAY = 86_400_000;
const NOW = new Date("2027-01-01T20:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

// ── whose posts count ──
const account = (createdAt: Date | null, followers: number | null) => accountCounts({ id: "1", createdAt, followers }, NOW);
check("an ordinary account counts", account(ago(900), 120));
check("the first day it is old enough", account(ago(MIN_ACCOUNT_AGE_DAYS), 120));
check("a day younger does not", !account(ago(MIN_ACCOUNT_AGE_DAYS - 1), 120));
check("exactly enough followers", account(ago(900), MIN_ACCOUNT_FOLLOWERS));
check("one follower fewer does not", !account(ago(900), MIN_ACCOUNT_FOLLOWERS - 1));
check("nobody is held to what X did not say", account(null, null) && account(null, 50) && account(ago(900), null));
check("... and what it did say still holds", !account(null, 0) && !account(ago(1), null));
check("the limits are mild", MIN_ACCOUNT_AGE_DAYS <= 30 && MIN_ACCOUNT_FOLLOWERS <= 10 && MAX_POSTS_A_DAY >= 10);

// ── which posts count ──
let n = 0;
const post = (o: Partial<ObservedPost> & { likes?: number } = {}): ObservedPost => ({
  xPostId: String(1_000 + n++),
  xAuthorId: "a",
  postedAt: NOW,
  sigmaTagCount: 1,
  metrics: { replyCount: 0, impressionCount: 0, likeCount: o.likes ?? 0 },
  ...o,
});
{
  const day = Array.from({ length: MAX_POSTS_A_DAY + 5 }, (_, i) => post({ likes: i }));
  const kept = countingPosts(day);
  check("a day counts so many posts of one person", kept.length === MAX_POSTS_A_DAY, kept.length);
  check("... the best ones", Math.min(...kept.map((p) => p.metrics.likeCount)) === 5, kept.map((p) => p.metrics.likeCount));
  check("... the same ones in any order", countingPosts([...day].reverse()).map((p) => p.xPostId).sort().join() === kept.map((p) => p.xPostId).sort().join());
  const same = Array.from({ length: MAX_POSTS_A_DAY + 3 }, () => post());
  check("... also when they are equal", countingPosts([...same].reverse()).map((p) => p.xPostId).sort().join() === countingPosts(same).map((p) => p.xPostId).sort().join());
  check("the next day starts again", countingPosts([...day, ...day.map((p) => post({ postedAt: new Date(p.postedAt.getTime() + DAY) }))]).length === 2 * MAX_POSTS_A_DAY);
  check("somebody else has their own day", countingPosts([...day, ...day.map(() => post({ xAuthorId: "b" }))]).length === 2 * MAX_POSTS_A_DAY);
  const late = new Date("2027-01-01T23:59:59Z");
  const early = new Date("2027-01-02T00:00:00Z");
  check("a day is a UTC day", countingPosts([...same.map((p) => ({ ...p, postedAt: late })), ...same.map((p) => ({ ...p, xPostId: `x${p.xPostId}`, postedAt: early }))]).length === 2 * MAX_POSTS_A_DAY);
}
{
  const gone = post({ sigmaTagCount: 0, likes: 9_000 });
  const here = post({ likes: 1 });
  check("a post X no longer has does not count", countingPosts([gone, here]).map((p) => p.xPostId).join() === here.xPostId);
  const many = Array.from({ length: MAX_POSTS_A_DAY }, () => post());
  check("... and takes nobody's place on its day", countingPosts([gone, ...many]).length === MAX_POSTS_A_DAY);
}

// ── the board ──
{
  const posts = [
    post({ xAuthorId: "a", likes: 10 }),
    post({ xAuthorId: "a", likes: 20 }),
    post({ xAuthorId: "b", likes: 99 }),
    post({ xAuthorId: "c", sigmaTagCount: 0 }),
    post({ xAuthorId: "d", likes: 500 }),
  ];
  const board = fairBoard(posts, new Set(["d"]));
  const of = (id: string) => board.find((r) => r.xAuthorId === id)!;
  check("everybody it has seen has a row", board.length === 4, board);
  check("somebody whose posts are all gone stands at 0", of("c").score === 0 && of("c").postCount === 0, of("c"));
  check("somebody whose account does not count stands at 0", of("d").score === 0 && of("d").postCount === 0, of("d"));
  check("the rest score as they always did", JSON.stringify(board.slice(0, 2)) === JSON.stringify(aggregate(posts.filter((p) => p.xAuthorId === "a" || p.xAuthorId === "b"))), board);
  check("a score is the sum of its posts", Math.abs(of("a").score - scorePost(posts[0]!.metrics, 1) - scorePost(posts[1]!.metrics, 1)) < 1e-6, of("a"));
  check("nobody at all", fairBoard([], new Set()).length === 0);
}

// ── which posts X is asked about ──
{
  const at = (days: number, read = false) => ({ xPostId: String(10_000 - Math.round(days * 100)), postedAt: ago(days), metricsAt: read ? NOW : ago(days) });
  const ask = (posts: ReturnType<typeof at>[], most: number, now = NOW) => postsToAsk(posts, { now, youngSince: new Date(now.getTime() - 3 * DAY), most });
  check("what this run has just read is not asked about", ask([at(1, true), at(2, true)], 10).length === 0);
  check("everything else is, when there is room", ask([at(1), at(2, true), at(9)], 10).length === 2);
  const young = [at(0.5), at(1), at(2)];
  const old = Array.from({ length: 20 }, (_, i) => at(4 + i));
  const first = ask([...old, ...young], 8);
  check("the young ones come first, the newest of them first", first.slice(0, 3).map((p) => p.xPostId).join() === young.map((p) => p.xPostId).join(), first);
  check("never more than there is room for", first.length === 8 && ask([...old, ...young], 2).length === 2);
  // The old ones alone: five a day, twenty of them, so four days see each once.
  const seen = [0, 1, 2, 3].flatMap((d) => ask(old, 5, new Date(NOW.getTime() + d * DAY)).map((p) => p.xPostId));
  check("the old ones take turns, and none is left out", seen.length === 20 && new Set(seen).size === 20, seen);
}

// ── who is paid ──
check("counted after they connected", countedSinceConnecting(NOW, ago(1)) && countedSinceConnecting(NOW, NOW));
check("connected after the count: from the next one", !countedSinceConnecting(ago(1), NOW));
check("no connection on record", !countedSinceConnecting(NOW, undefined));

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
