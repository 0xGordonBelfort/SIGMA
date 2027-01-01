// What the boards say about a coin's pool: its people, what their posts drew, and
// each one's share, held against the snapshot and the claim. It runs the board's own
// code on a database made up in this file. Nothing leaves the machine.
//
//   npx tsx --tsconfig tsconfig.json src/lib/marketing/leaderboard.check.ts

import { PublicKey } from "@solana/web3.js";
import "../../../scripts/lib/orders/offline";
import { standIn } from "../../../scripts/lib/orders/serverOnly";

process.env.DATABASE_URL = "postgresql://check:check@127.0.0.1:1/none";
// Next's cache has no place to keep anything here: every read is a first one.
standIn(require.resolve("next/cache"), { unstable_cache: (read: unknown) => read });

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};
const same = (what: string, got: unknown, want: unknown) => check(what, JSON.stringify(got) === JSON.stringify(want), { got, want });

const DAY = 86_400_000;
const before = (ms: number) => new Date(Date.now() - ms);
const after = (ms: number) => new Date(Date.now() + ms);

/* ───────────── the database, as it is made up ───────────── */

interface Campaign {
  id: string;
  ticker: string;
  hashtag: string | null;
  mode: "OPEN" | "WHITELIST" | "CURATED";
  chain: string;
  mint: string | null;
  allocationBps: number;
  status: string;
  walletCapBps: number;
  thresholdWallets: number;
  createdById: string;
  registeredAt: Date;
  launchAt: Date | null;
  claimEnd: Date | null;
  taxEnd: Date | null;
  onchainAddress: string | null;
  launch: { name: string; imageUrl: string | null; status: string } | null;
}
const campaign = (ticker: string, o: Partial<Campaign> = {}): Campaign => ({
  id: `id-${ticker}`,
  ticker,
  hashtag: ticker.toLowerCase(),
  mode: "OPEN",
  chain: "solana",
  mint: `mint-${ticker}`,
  allocationBps: 2_000,
  status: "LIVE",
  walletCapBps: 500,
  thresholdWallets: 100,
  createdById: "maker",
  registeredAt: before(3 * DAY),
  launchAt: before(3 * DAY),
  claimEnd: after(4 * DAY),
  taxEnd: null,
  onchainAddress: null,
  launch: { name: `${ticker} coin`, imageUrl: null, status: "CONFIRMED" },
  ...o,
});
const campaigns: Campaign[] = [
  campaign("ORB"),
  campaign("LMN", { registeredAt: before(DAY), claimEnd: null, allocationBps: 300 }),
  campaign("DONE", { registeredAt: before(20 * DAY), claimEnd: before(DAY) }),
  campaign("SHUT", { status: "CLOSED" }),
  campaign("PICK", { mode: "CURATED", hashtag: null, walletCapBps: 10_000, thresholdWallets: 0 }),
  campaign("FAIL", { launch: { name: "failed", imageUrl: null, status: "FAILED" } }),
  campaign("OLD", { hashtag: null }),
];

const counted = before(2 * 3_600_000);
const scores: { tag: string; xAuthorId: string; userId: string | null; score: number; postCount: number; computedAt: Date }[] = [];
const posts: { xPostId: string; xAuthorId: string; postedAt: Date; tags: string[]; sigmaTagCount: number; replyCount: number; impressionCount: number; likeCount: number }[] = [];
const links = new Map<string, Date>();
const wallets = new Map<string, string[]>();
const people = new Map<string, { id: string; username: string; displayName: string | null; avatarUrl: null; handle: string | null }>();
let published: bigint | null = null;
const snapshots = [{ campaignId: "id-ORB", publishedTx: "sent", total: () => published }, { campaignId: "id-ORB", publishedTx: null, total: () => 99_000_000n }];

const nth = (n: number) => new PublicKey(new Uint8Array(32).fill(n)).toBase58();
let next = 1;
function join(id: string, o: { name?: string; handle?: string | null; connected?: Date | null; wallet?: string | null } = {}): void {
  people.set(id, { id, username: id, displayName: o.name ?? null, avatarUrl: null, handle: o.handle === undefined ? `${id}_x` : o.handle });
  if (o.connected !== null) links.set(id, o.connected ?? before(2 * DAY));
  if (o.wallet !== null) wallets.set(id, [o.wallet ?? nth(next++)]);
}
const score = (id: string, points: number, o: { tag?: string; postCount?: number; linked?: boolean } = {}) =>
  scores.push({ tag: o.tag ?? "orb", xAuthorId: `x-${id}`, userId: o.linked === false ? null : id, score: points, postCount: o.postCount ?? 1, computedAt: counted });
const post = (id: string, o: { tags?: string[]; likes?: number; replies?: number; views?: number; at?: Date; gone?: boolean } = {}) =>
  posts.push({
    xPostId: String(1_000 + posts.length),
    xAuthorId: `x-${id}`,
    postedAt: o.at ?? before(DAY),
    tags: o.tags ?? ["orb"],
    sigmaTagCount: o.gone ? 0 : (o.tags ?? ["orb"]).length,
    replyCount: o.replies ?? 0,
    impressionCount: o.views ?? 0,
    likeCount: o.likes ?? 0,
  });

const userRow = (p: { id: string; username: string; displayName: string | null; avatarUrl: null; handle: string | null }) => ({
  ...p,
  embeddedWalletAddress: null,
  xAccount: p.handle ? { handle: p.handle, revokedAt: null } : null,
  xAccountLink: null,
});
type PostWhere = { xAuthorId: { in: string[] }; tags: { hasSome: string[] }; sigmaTagCount: { gt: number } };
const postsOf = (w: PostWhere) => posts.filter((p) => w.xAuthorId.in.includes(p.xAuthorId) && p.sigmaTagCount > w.sigmaTagCount.gt && p.tags.some((t) => w.tags.hasSome.includes(t)));
let asked: string[] = [];
const told = <A extends unknown[], R>(name: string, read: (...a: A) => R) => async (...a: A) => {
  asked.push(name);
  return read(...a);
};
const db = {
  $queryRawUnsafe: async () => [{ exists: true }],
  marketingCampaign: {
    findUnique: told("campaign", (a: { where: { ticker?: string; hashtag?: string } }) => campaigns.find((c) => (a.where.hashtag ? c.hashtag === a.where.hashtag : c.ticker === a.where.ticker)) ?? null),
    findMany: told("campaigns", (a: { where?: { hashtag?: unknown; claimEnd?: unknown }; orderBy: { registeredAt: "asc" | "desc" } }) => {
      const sorted = [...campaigns].sort((x, y) => (a.orderBy.registeredAt === "asc" ? 1 : -1) * (x.registeredAt.getTime() - y.registeredAt.getTime()));
      if (!a.where) return sorted;
      return sorted.filter((c) => c.hashtag !== null && c.mode !== "CURATED" && c.status !== "CLOSED" && c.mint !== null && (c.claimEnd === null || c.claimEnd.getTime() > Date.now()));
    }),
  },
  marketingParticipant: { count: told("participants", (a: { where: { campaignId: string; status?: string } }) => (a.where.campaignId === "id-PICK" && a.where.status ? 7 : 0)) },
  marketingSnapshot: {
    aggregate: told("snapshots", (a: { where: { campaignId: string; publishedTx: { not: null } } }) => ({
      _max: { totalPoints: snapshots.filter((s) => s.campaignId === a.where.campaignId && s.publishedTx !== null).reduce<bigint | null>((m, s) => (m === null || (s.total() ?? 0n) > m ? s.total() : m), null) },
    })),
  },
  grindScore: {
    findMany: told("scores", (a: { where: { tag: string | { in: string[] } } }) =>
      scores
        .filter((s) => s.userId !== null && s.score > 0 && (typeof a.where.tag === "string" ? s.tag === a.where.tag : a.where.tag.in.includes(s.tag)))
        .map((s) => ({ ...s, score: { toFixed: () => String(s.score), valueOf: () => s.score } }))
    ),
  },
  grindHashtag: {
    findUnique: told("tag", (a: { where: { tag: string } }) => ({ lastPulledAt: a.where.tag === "orb" ? counted : null, activeUntil: after(4 * DAY) })),
    findMany: told("tags", (a: { where: { tag: { in: string[] } } }) => a.where.tag.in.map((tag) => ({ tag, activeUntil: after(6 * DAY) }))),
    aggregate: told("tags", () => ({ _max: { lastPulledAt: counted, activeUntil: after(6 * DAY) } })),
  },
  xPostObservation: {
    groupBy: told("post sums", (a: { where: PostWhere }) => {
      const by = new Map<string, typeof posts>();
      for (const p of postsOf(a.where)) by.set(p.xAuthorId, [...(by.get(p.xAuthorId) ?? []), p]);
      const sum = (of: typeof posts, key: "likeCount" | "replyCount" | "impressionCount") => of.reduce((n, p) => n + p[key], 0);
      return [...by].map(([xAuthorId, of]) => ({ xAuthorId, _count: { _all: of.length }, _sum: { likeCount: sum(of, "likeCount"), replyCount: sum(of, "replyCount"), impressionCount: sum(of, "impressionCount") } }));
    }),
    findMany: told("posts", (a: { where: PostWhere }) => postsOf(a.where)),
  },
  xAccountLink: { findMany: told("links", (a: { where: { userId: { in: string[] } } }) => a.where.userId.in.flatMap((userId) => (links.has(userId) ? [{ userId, linkedAt: links.get(userId)! }] : []))) },
  xEngagementScore: {
    findMany: told("older scores", (a: { where: { campaignId?: string } }) =>
      a.where.campaignId === undefined || a.where.campaignId === "id-OLD" ? [{ userId: "old", points: 31, user: userRow(people.get("old")!) }] : []
    ),
    aggregate: told("older scores", () => ({ _max: { updatedAt: before(40 * DAY) } })),
  },
  xPost: { findMany: told("older posts", () => [{ likeCount: 8, replyCount: 2, xAccount: { userId: "old" } }, { likeCount: 5, replyCount: 1, xAccount: { userId: "old" } }]) },
  user: {
    findMany: told("users", (a: { where: { id: { in: string[] }; embeddedWalletAddress?: unknown } }) =>
      a.where.embeddedWalletAddress ? [] : a.where.id.in.flatMap((id) => (people.has(id) ? [userRow(people.get(id)!)] : []))
    ),
    findUnique: told("user", () => ({ embeddedWalletAddress: null })),
  },
  wallet: {
    findMany: told("wallets", (a: { where: { userId: string | { in: string[] } } }) => {
      const ids = typeof a.where.userId === "string" ? [a.where.userId] : a.where.userId.in;
      return ids.flatMap((userId) => (wallets.get(userId) ?? []).map((address, i) => ({ userId, address, isPrimary: i === 0, createdAt: before(DAY) })));
    }),
  },
};

/* ───────────── the people ───────────── */

join("ann", { name: "Ann of the Sea" });
join("bob");
for (let i = 0; i < 10; i++) join(`p${i}`, { name: `Number ${i}` });
join("cat", { wallet: null }); // nowhere to be paid
join("dan", { connected: after(0) }); // connected X after the count
join("maker"); // the coin's own creator
join("eve", { handle: null }); // has disconnected X since
join("old");
score("ann", 30);
score("bob", 500, { postCount: 2 });
for (let i = 0; i < 10; i++) score(`p${i}`, 47);
score("cat", 200);
score("dan", 100);
score("maker", 300);
score("fay", 900, { linked: false }); // never connected X
post("ann", { likes: 40, replies: 3, views: 900 });
post("ann", { likes: 1_000, gone: true });
post("bob", { likes: 7, replies: 1, views: 50 });
post("bob", { likes: 5, tags: ["orb", "lmn"], replies: 2, views: 70 });
score("bob", 20, { tag: "lmn" });
const noon = before(DAY);
noon.setUTCHours(12, 0, 0, 0);
score("eve", 5, { tag: "lmn", postCount: 10 });
for (let i = 0; i < 13; i++) post("eve", { tags: ["lmn"], likes: i, at: new Date(noon.getTime() + i * 60_000) });

async function main(): Promise<void> {
  const { prisma } = await import("@/lib/prisma");
  Object.assign(prisma as unknown as Record<string, unknown>, db);
  const { clampLeaderboardLimit, fetchXLeaderboard, pullOf } = await import("./leaderboard");
  const { loadCountedScores } = await import("@/lib/grind/counted");
  const { buildSnapshot, planModeLeaves } = await import("./poll");
  const { estimateClaimPayout } = await import("./client/claim");
  const { reservedFor } = await import("./share");

  // ── one coin ──
  const board = await fetchXLeaderboard({ hashtag: "orb", limit: 50, viewerUserId: "ann", open: true });
  const of = (id: string) => board.rows.find((r) => r.userId === id);
  same("best first, and only people who connected X", board.rows.slice(0, 4).map((r) => [r.rank, r.userId]), [[1, "bob"], [2, "maker"], [3, "cat"], [4, "dan"]]);
  same("what somebody's posts drew", [of("bob")?.postCount, of("bob")?.likes, of("bob")?.comments, of("bob")?.views], [2, 12, 3, 120]);
  same("a post that is gone from X draws nothing", [of("ann")?.postCount, of("ann")?.likes, of("ann")?.comments], [1, 40, 3]);
  same("3% of the points of a 20% pool: six million coins", of("ann")?.share, "6000000000000");
  same("half of the points: 5% of the pool and no more", of("bob")?.share, "10000000000000");
  same("nowhere to be paid, connected since the count, or the coin's creator: no share", ["cat", "dan", "maker"].map((id) => of(id)?.share), [null, null, null]);
  same("the pool and the points it is shared by", [board.campaign?.poolTokens, board.campaign?.totalPoints, board.participants, board.threshold], [200_000_000, 1_000, 12, 100]);
  same("the reader's own line is the row's", board.me && [board.me.rank, board.me.points, board.me.postCount, board.me.likes, board.me.share], [of("ann")!.rank, 30, 1, 40, "6000000000000"]);
  same("when it was counted", board.pull, { at: counted.toISOString(), state: pullOf({ at: counted.toISOString(), until: null }, new Date()).state });

  // ── the same figures as the snapshot and the claim ──
  const scored = await loadCountedScores("orb");
  const held = async (floor: bigint) => {
    const plan = planModeLeaves({ mode: "OPEN", scores: scored, wallets, members: [], founderWallets: wallets.get("maker")!, chain: "solana" });
    const snapshot = buildSnapshot(plan.leaves, "solana", floor);
    const now = Math.floor(Date.now() / 1000);
    const state = {
      allocation: {
        settled: false,
        snapshotVersion: 1,
        thresholdMet: true,
        claimEnd: BigInt(now + 1_000),
        reserved: reservedFor(2_000),
        totalPoints: snapshot.totalPoints,
        walletCapBps: 500,
        snapshotRoot: snapshot.rootHex,
      },
      claimed: 0n,
      gateMode: "OPEN",
      memberStatus: "CLEARED",
    } as unknown as Parameters<typeof estimateClaimPayout>[0];
    return new Map(snapshot.leaves.map((l) => [l.wallet, estimateClaimPayout(state, l.points, now, snapshot.rootHex).payout.toString()]));
  };
  const paid = await held(0n);
  const shown = (b: typeof board) => b.rows.filter((r) => r.share !== null).map((r) => [wallets.get(r.userId)![0], r.share]);
  check("every share on the board is what the claim pays for that snapshot", paid.size === 12 && shown(board).length === 12 && shown(board).every(([w, share]) => paid.get(w!) === share), shown(board));
  check("... and together they are never more than the pool", shown(board).reduce((n, [, s]) => n + BigInt(s!), 0n) <= reservedFor(2_000));

  published = 2_000_000n; // the chain was given a larger total once
  const later = await fetchXLeaderboard({ hashtag: "orb", limit: 50, viewerUserId: null });
  const paidLater = await held(2_000_000n);
  same("a total the chain holds already is the one that counts", [later.campaign?.totalPoints, later.rows.find((r) => r.userId === "ann")?.share], [2_000, "3000000000000"]);
  check("... on the board as in the claim", shown(later as typeof board).every(([w, share]) => paidLater.get(w!) === share));
  published = null;

  // ── the day's limit ──
  const lmn = await fetchXLeaderboard({ hashtag: "lmn", limit: 50 });
  const eve = lmn.rows.find((r) => r.userId === "eve");
  same("thirteen posts in a day: the ten best are shown with what they drew", [eve?.postCount, eve?.likes], [10, 75]);
  same("a handle that was disconnected is not shown", eve?.xHandle, null);
  same("a count that never ran says so", lmn.pull, { at: null, state: "NEVER" });

  // ── all coins ──
  asked = [];
  const all = await fetchXLeaderboard({ limit: 100, viewerUserId: "bob", open: true });
  const bob = all.rows.find((r) => r.userId === "bob");
  same("all coins: one line a person, a post on two coins is one post", [bob?.points, bob?.postCount, bob?.likes], [520, 2, 12]);
  same("... the day's limit there too", all.rows.filter((r) => r.userId === "eve").map((r) => [r.postCount, r.likes]), [[10, 75]]);
  same("... and the older scorer's people, whose views nobody read", all.rows.filter((r) => r.userId === "old").map((r) => [r.points, r.postCount, r.likes, r.comments, r.views]), [[31, 2, 13, 3, null]]);
  check("... nobody's share: two coins' points are not one pool's", all.rows.every((r) => r.share === null) && all.me?.share === null && all.campaign === undefined);
  check("... without a payout plan for every coin", !asked.includes("wallets") && !asked.includes("snapshots") && all.campaigns === undefined, asked);
  const plain = await fetchXLeaderboard({ limit: 10 });
  same("the dock's board still gets every coin's wallets", plain.campaigns?.map((c) => [c.ticker, c.participants]).sort(), [["DONE", 0], ["FAIL", 0], ["LMN", 2], ["OLD", 1], ["ORB", 12], ["PICK", 7], ["SHUT", 0]]);

  // ── which coin ──
  same("the coins to pick: those being counted, newest first", all.open?.map((c) => c.ticker), ["LMN", "ORB"]);
  same("... with the day they close, from the chain or from their window", all.open?.map((c) => Math.round((Date.parse(c.closesAt) - Date.now()) / DAY)), [6, 4]);
  const first = await fetchXLeaderboard({ limit: 50, open: true, first: true });
  same("nothing asked for: the newest of them", first.campaign?.ticker, "LMN");
  same("a coin nobody knows", (({ rows, unknownTicker }) => ({ rows, unknownTicker }))(await fetchXLeaderboard({ hashtag: "nope", limit: 50 })), { rows: [], unknownTicker: true });
  same("a coin whose creator picks the people has no board", await fetchXLeaderboard({ ticker: "PICK", limit: 50 }).then((b) => [b.rows.length, b.participants]), [0, 7]);

  // ── looking somebody up ──
  const find = async (q: string) => (await fetchXLeaderboard({ hashtag: "orb", limit: 50, q })).rows.map((r) => [r.rank, r.userId]);
  same("by username, with the place they have on the whole board", await find("@BO"), [[1, "bob"]]);
  same("by X handle", await find("ann_"), [[of("ann")!.rank, "ann"]]);
  same("by any word of a name", await find("sea"), [[of("ann")!.rank, "ann"]]);
  same("never by the middle of one", await find("ea"), []);
  same("how many rows", [10, 20, 50, 100, 51, -1, "x", null].map(clampLeaderboardLimit), [10, 20, 50, 100, 10, 10, 10, 10]);

  // ── is the daily count keeping up (20:00 UTC) ──
  const state = (at: string | null, now: string, until: string | null = null) => pullOf({ at, until }, new Date(now)).state;
  same("counted today", state("2027-01-01T20:03:00Z", "2027-01-02T19:00:00Z"), "RAN");
  same("the day's count gets an hour", state("2027-01-01T20:03:00Z", "2027-01-02T20:59:00Z"), "RAN");
  same("after that it is late", state("2027-01-01T20:03:00Z", "2027-01-02T21:01:00Z"), "LATE");
  same("a coin that closed is not late", state("2027-01-01T20:03:00Z", "2027-01-09T00:00:00Z", "2027-01-02T12:00:00Z"), "RAN");
  same("never counted", state(null, "2027-01-02T21:01:00Z"), "NEVER");
}

void main().then(
  () => {
    console.log(`${passed} ok, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  },
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
