// X engagement leaderboard — the query behind /api/marketing/leaderboard and
// the communities-page board.
//
// SERVER-ONLY (Prisma, next/cache). Layered like src/lib/points-leaderboard.ts:
//   • fetchXLeaderboardRows — the RAW ranked scan for one campaign (or all
//     campaigns aggregated per user), with what the counted posts drew. No
//     cache.
//   • getBoard — the same and when it was last counted, in unstable_cache
//     (60 s), keyed by the campaign. The count is a daily one, so a minute
//     of staleness is invisible; what the cache buys is that every viewer and
//     every search keystroke shares ONE scan.
//   • fetchXLeaderboard — the API shape: rank, filter, slice, viewer row, and
//     the participation threshold (spec §1/§5): `participants` is the LIVE
//     number of payable Solana wallets the next snapshot will carry — the
//     same planner the poll runs (planModeLeaves, 2026-10-17), so it equals
//     the `participant_count` the chain will see, not a count of scored users
//     — `threshold` the campaign's wallet target. Live and uncached on
//     purpose: it is the number a founder watches climb toward the threshold,
//     and a stale count there would read as "the threshold moved back".
//     The same plan says everybody's SHARE of one coin's pool, in the claim's
//     own sum (share.ts). Never on the board of all campaigns: two scales.
//
// TWO SCORERS (2026-10-17, docs/pre-launch-marketing-2026-10-17.md §3.5). A
// HASHTAG campaign (Open / Whitelist) is ranked from GrindScore — the grind
// pull's per-tag board, attributed authors only (an author who never
// connected X on Sigma has no account to rank: "tagging alone does not
// register you"). A LEGACY ticker row is ranked from XEngagementScore, as
// before. A founder-curated campaign has no board: its participants are its
// slices and its threshold is 0. Either campaign is addressed by its ticker
// (every row has one, unique) or by its hashtag.
//
// RANKS ARE GLOBAL. `q` narrows which rows are RETURNED, never how they are
// numbered: searching "ma" and seeing "#7 @maxgains" tells the truth about
// where Max sits on the whole board. The viewer's own row is derived from the
// same ranked list, so "You: #12" and the visible #12 can never disagree.

import "server-only";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { loadCountedScores } from "@/lib/grind/counted";
import { countingPosts } from "@/lib/grind/fairPlay";
import { byPoints, shapeLeaderboard, type RankedRow } from "@/lib/marketing/boardRows";
import { MAX_POSTS_A_DAY } from "@/lib/marketing/constants";
import type { MarketingCampaignStatus } from "@/lib/marketing/types";
import { preLaunchSchemaReady, resolveAllWalletsForUser, resolveWalletListsForUsers } from "@/lib/marketing/campaigns";
import { latestGrindPullStart, planModeLeaves, type ChainMember, type ModeLeavesPlan, type ScoreRow } from "@/lib/marketing/poll";
import { coinsOf, pointsOf, poolShares, reservedFor } from "@/lib/marketing/share";
import { SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import type { MarketingMode } from "@/lib/solana/launchSplit";

/** How many rows a board may ask for: the desktop panel offers the first two. */
const LIMITS = [10, 20, 50, 100] as const;
export type XLeaderboardLimit = (typeof LIMITS)[number];

export interface XLeaderboardRow {
  rank: number;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Null when the user has since disconnected X — the points are still
   *  theirs, the handle is no longer something we may show. */
  xHandle: string | null;
  points: number;
  /** The posts that count, and what they drew. */
  postCount: number;
  likes: number;
  comments: number;
  /** Null where only the older ticker scorer knows them: it never read views. */
  views: number | null;
  /** What the claim would pay them if nobody posted again, in the coin's
   *  smallest units (share.ts). Null for somebody who would not be paid, and on
   *  the board of all campaigns. */
  share: string | null;
}

/** A coin whose posts are being counted, for a picker. */
export interface XOpenCampaign {
  ticker: string;
  hashtag: string;
  name: string;
  imageUrl: string | null;
  mint: string;
  allocationBps: number;
  closesAt: string;
}

/** When the posts were last counted. LATE: the daily count has missed its last
 *  time. NEVER: there has been none. */
export interface XLeaderboardPull {
  at: string | null;
  state: "RAN" | "LATE" | "NEVER";
}

export interface XLeaderboardCampaign {
  ticker: string;
  /** The campaign's hashtag (Open / Whitelist), null for a curated campaign
   *  or a legacy ticker row. */
  hashtag: string | null;
  /** The founder's intent (§3.5). */
  mode: MarketingMode;
  name: string | null;
  imageUrl: string | null;
  chain: string;
  mint: string | null;
  allocationBps: number;
  status: MarketingCampaignStatus;
  onchainAddress: string | null;
  /** ISO strings — the cached shape has to survive JSON. */
  launchAt: string | null;
  claimEnd: string | null;
  taxEnd: string | null;
  thresholdWallets: number;
  walletCapBps: number;
  createdById: string | null;
  /** The pool in whole coins: so much of the launch supply, beside it. */
  poolTokens: number;
  /** The points the pool is shared by: everybody who would be paid. */
  totalPoints: number;
}

/** The threshold line for one campaign — the aggregate board returns one per
 *  registered campaign, the single-campaign board returns the selected one's. */
export interface XLeaderboardParticipation {
  ticker: string;
  hashtag: string | null;
  /** Payable wallets with points > 0 on this campaign's board (the next
   *  snapshot's `participant_count`), live from the DB; a curated campaign's
   *  slice count. */
  participants: number;
  threshold: number;
  /** Payable wallets past the 2,048-leaf cap — earned, not published. */
  cut: number;
}

export interface XLeaderboard {
  rows: XLeaderboardRow[];
  /** Participants on the whole board (before `q` and `limit`). */
  total: number;
  me: Pick<XLeaderboardRow, "rank" | "points" | "postCount" | "likes" | "comments" | "views" | "share"> | null;
  pull: XLeaderboardPull;
  /** The coins a reader can pick, where they were asked for. */
  open?: XOpenCampaign[];
  /** Present when the ticker / hashtag named a registered campaign. */
  campaign?: XLeaderboardCampaign;
  /** With a campaign: that campaign's wallet target. */
  threshold?: number;
  /** With a campaign: live count of payable wallets with points > 0 on that
   *  campaign — what the next snapshot carries as `participant_count`. */
  participants?: number;
  /** With a campaign: payable wallets the 2,048-leaf cap leaves out of the
   *  next snapshot (0 almost always — the board says so when it is not). */
  cut?: number;
  /** Without a campaign: every campaign's `{ ticker, participants, threshold }`. */
  campaigns?: XLeaderboardParticipation[];
  /** True when a ticker / hashtag was given but no campaign has it. */
  unknownTicker?: boolean;
}

/** The board with what the route says of the request and its reader. */
export interface XLeaderboardAnswer extends XLeaderboard {
  ticker: string | null;
  hashtag: string | null;
  limit: XLeaderboardLimit;
  q: string | null;
  viewer: { userId: string; username: string } | null;
  /** The reader's own X link, where the open coins were asked for. `configured`:
   *  whether an account can be connected here at all. */
  x?: { connected: boolean; handle: string | null; configured: boolean };
  refreshesAt: string;
}

/** Clamp any client value to the sizes the boards offer. */
export function clampLeaderboardLimit(raw: unknown): XLeaderboardLimit {
  return LIMITS.find((n) => n === Number(raw)) ?? 10;
}

/** How a request names a campaign: its ticker (normalised, uppercase) or
 *  its hashtag (normalised, lowercase). */
export type CampaignKey = { ticker: string } | { hashtag: string };

/* ── The campaign row the board needs ────────────────────────────────── */

const BASE_SELECT = {
  id: true,
  ticker: true,
  chain: true,
  mint: true,
  allocationBps: true,
  status: true,
  onchainAddress: true,
  launchAt: true,
  claimEnd: true,
  taxEnd: true,
  thresholdWallets: true,
  walletCapBps: true,
  createdById: true,
  launch: { select: { name: true, imageUrl: true } },
} as const;

/** One campaign by key, with `hashtag` / `mode` when the 2026-10-17 SQL is
 *  applied — and without them (null / OPEN, which is what every row then
 *  is) when it is not, so the board never 500s across the deploy order. */
async function findCampaign(key: CampaignKey) {
  const ready = await preLaunchSchemaReady();
  if ("hashtag" in key) {
    if (!ready) return null;
    return prisma.marketingCampaign.findUnique({
      where: { hashtag: key.hashtag },
      select: { ...BASE_SELECT, hashtag: true, mode: true },
    });
  }
  if (!ready) {
    const c = await prisma.marketingCampaign.findUnique({ where: { ticker: key.ticker }, select: BASE_SELECT });
    return c ? { ...c, hashtag: null as string | null, mode: "OPEN" as MarketingMode } : null;
  }
  return prisma.marketingCampaign.findUnique({
    where: { ticker: key.ticker },
    select: { ...BASE_SELECT, hashtag: true, mode: true },
  });
}

async function listCampaigns() {
  const ready = await preLaunchSchemaReady();
  if (!ready) {
    const rows = await prisma.marketingCampaign.findMany({ select: BASE_SELECT, orderBy: { registeredAt: "asc" } });
    return rows.map((c) => ({ ...c, hashtag: null as string | null, mode: "OPEN" as MarketingMode }));
  }
  return prisma.marketingCampaign.findMany({
    select: { ...BASE_SELECT, hashtag: true, mode: true },
    orderBy: { registeredAt: "asc" },
  });
}

type BoardCampaign = NonNullable<Awaited<ReturnType<typeof findCampaign>>>;

/* ── Raw scan ────────────────────────────────────────────────────────── */

const USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  xAccount: { select: { handle: true, revokedAt: true } },
  xAccountLink: { select: { handle: true, unlinkedAt: true } },
} as const;

type UserLite = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  xAccount: { handle: string; revokedAt: Date | null } | null;
  xAccountLink: { handle: string; unlinkedAt: Date | null } | null;
};

/** The handle we may show: the live OAuth link's, else the grind binding's
 *  while it is not unlinked. */
function shownHandle(u: UserLite): string | null {
  if (u.xAccount && !u.xAccount.revokedAt) return u.xAccount.handle;
  if (u.xAccountLink && !u.xAccountLink.unlinkedAt) return u.xAccountLink.handle;
  return null;
}

/** What somebody's posts drew. */
type Drew = { posts: number; likes: number; comments: number; views: number | null };

function rowOf(byUser: Map<string, RankedRow>, u: UserLite): RankedRow {
  let row = byUser.get(u.id);
  if (!row) {
    row = {
      userId: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      xHandle: shownHandle(u),
      points: 0,
      postCount: 0,
      likes: 0,
      comments: 0,
      views: null,
    };
    byUser.set(u.id, row);
  }
  return row;
}

function addDrew(row: RankedRow, d: Drew): void {
  row.postCount += d.posts;
  row.likes += d.likes;
  row.comments += d.comments;
  if (d.views !== null) row.views = (row.views ?? 0) + d.views;
}

/**
 * What everybody's posts drew, per X author. GrindScore keeps the score and how
 * many posts are in it; the rest stands on the posts, and the database adds it
 * up. Only for somebody with more posts than may count (fairPlay.ts: so many a
 * day for a coin) are the posts themselves read, or their likes would be those
 * of posts that earned nothing. `counted`: how many count, on one coin's board.
 */
async function drewOn(tags: readonly string[], authors: readonly string[], counted: ReadonlyMap<string, number> | null): Promise<Map<string, Drew>> {
  const theirs = { tags: { hasSome: [...tags] }, sigmaTagCount: { gt: 0 } };
  const sums = await prisma.xPostObservation.groupBy({
    by: ["xAuthorId"],
    where: { ...theirs, xAuthorId: { in: [...authors] } },
    _count: { _all: true },
    _sum: { likeCount: true, replyCount: true, impressionCount: true },
  });
  const drew = new Map<string, Drew>(
    sums.map((s) => [s.xAuthorId, { posts: s._count._all, likes: s._sum.likeCount ?? 0, comments: s._sum.replyCount ?? 0, views: s._sum.impressionCount ?? 0 }])
  );
  const over = sums.filter((s) => s._count._all > (counted?.get(s.xAuthorId) ?? MAX_POSTS_A_DAY)).map((s) => s.xAuthorId);
  if (over.length === 0) return drew;
  const rows = await prisma.xPostObservation.findMany({
    where: { ...theirs, xAuthorId: { in: over } },
    select: { xPostId: true, xAuthorId: true, postedAt: true, tags: true, sigmaTagCount: true, replyCount: true, impressionCount: true, likeCount: true },
  });
  const posts = rows.map(({ replyCount, impressionCount, likeCount, ...r }) => ({ ...r, metrics: { replyCount, impressionCount, likeCount } }));
  // A post about two coins can be one of the day's best for one of them only:
  // it is a post that counts all the same, and once.
  const counting = new Set(tags.flatMap((tag) => countingPosts(posts.filter((p) => p.tags.includes(tag)))));
  for (const id of over) drew.set(id, { posts: 0, likes: 0, comments: 0, views: 0 });
  for (const p of counting) {
    const d = drew.get(p.xAuthorId)!;
    d.posts += 1;
    d.likes += p.metrics.likeCount;
    d.comments += p.metrics.replyCount;
    d.views = (d.views ?? 0) + p.metrics.impressionCount;
  }
  return drew;
}

/** GrindScore rows for some tags, attributed only, joined to their users. */
async function grindRows(tags: readonly string[], byUser: Map<string, RankedRow>): Promise<void> {
  if (tags.length === 0) return;
  const scores = await prisma.grindScore.findMany({
    where: { tag: { in: [...tags] }, userId: { not: null }, score: { gt: 0 } },
    select: { userId: true, xAuthorId: true, score: true, postCount: true },
  });
  if (scores.length === 0) return;
  // One X account is one person's for good, so either names the other.
  const whose = new Map(scores.map((s) => [s.xAuthorId, s.userId as string]));
  const [users, drew] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...new Set(whose.values())] } }, select: USER_SELECT }),
    drewOn(tags, [...whose.keys()], tags.length === 1 ? new Map(scores.map((s) => [s.xAuthorId, s.postCount])) : null),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const s of scores) {
    const u = byId.get(s.userId as string);
    if (u) rowOf(byUser, u).points += Number(s.score);
  }
  for (const [author, d] of drew) {
    const u = byId.get(whose.get(author)!);
    if (u) addDrew(rowOf(byUser, u), d);
  }
}

/** The older ticker scorer's rows, for one campaign or for all of them. */
async function tickerRows(campaignId: string | null, byUser: Map<string, RankedRow>): Promise<void> {
  const scores = await prisma.xEngagementScore.findMany({
    where: campaignId ? { campaignId } : {},
    select: { points: true, user: { select: USER_SELECT } },
  });
  if (scores.length === 0) return;
  for (const s of scores) rowOf(byUser, s.user).points += Number(s.points);
  const posts = await prisma.xPost.findMany({
    where: { scores: { some: campaignId ? { campaignId } : {} } },
    select: { likeCount: true, replyCount: true, xAccount: { select: { userId: true } } },
  });
  for (const p of posts) {
    const row = byUser.get(p.xAccount.userId);
    if (row) addDrew(row, { posts: 1, likes: p.likeCount, comments: p.replyCount, views: null });
  }
}

/**
 * Every scored user for one campaign (or across all campaigns), summed and
 * sorted points desc with a stable username tie-break. Points are decimals
 * in the tables and a JS number here: the board displays them, and a
 * leaderboard total will not reach 2^53 in this product's lifetime.
 *
 * `c` null = the aggregate board: the legacy XEngagementScore rows of every
 * ticker campaign plus the GrindScore rows of every hashtag campaign. The two
 * scorers count on different scales (the grind scorer awards 50 per post),
 * so the aggregate is a "most active across campaigns" list, not a payout;
 * each campaign's own board is what its snapshot pays.
 *
 * Throws on DB failure; the route answers 500 and the panel shows its error.
 */
async function fetchXLeaderboardRows(c: BoardCampaign | null): Promise<RankedRow[]> {
  const byUser = new Map<string, RankedRow>();
  if (c) {
    if (c.mode === "CURATED") return []; // no farming, no board
    if (c.hashtag) await grindRows([c.hashtag], byUser);
    else await tickerRows(c.id, byUser);
  } else {
    await tickerRows(null, byUser);
    const campaigns = await listCampaigns();
    await grindRows(
      campaigns.filter((c) => c.hashtag && c.mode !== "CURATED").map((c) => c.hashtag as string),
      byUser
    );
  }
  return [...byUser.values()].filter((r) => r.points > 0).sort(byPoints);
}

/** When a board's posts were last counted, and until when they are. */
async function countedAt(c: BoardCampaign | null): Promise<{ at: Date | null; until: Date | null }> {
  if (c && !c.hashtag) {
    const last = await prisma.xEngagementScore.aggregate({ where: { campaignId: c.id }, _max: { updatedAt: true } });
    return { at: last._max.updatedAt, until: c.claimEnd };
  }
  if (c?.hashtag) {
    const t = await prisma.grindHashtag.findUnique({ where: { tag: c.hashtag }, select: { lastPulledAt: true, activeUntil: true } });
    return { at: t?.lastPulledAt ?? null, until: t?.activeUntil ?? null };
  }
  const all = await prisma.grindHashtag.aggregate({ _max: { lastPulledAt: true, activeUntil: true } });
  return { at: all._max.lastPulledAt, until: all._max.activeUntil };
}

/** Cached per campaign key ("" = all; "t:CAT" / "h:cat"). Same 60 s window
 *  as the diamond board. */
const getBoard = unstable_cache(
  async (cacheKey: string): Promise<{ rows: RankedRow[]; at: string | null; until: string | null }> => {
    const key = parseCacheKey(cacheKey);
    const c = key ? await findCampaign(key) : null;
    if (key && !c) return { rows: [], at: null, until: null };
    const [rows, counted] = await Promise.all([fetchXLeaderboardRows(c), countedAt(c)]);
    return { rows, at: counted.at?.toISOString() ?? null, until: counted.until?.toISOString() ?? null };
  },
  ["marketing-x-leaderboard-v3"],
  { revalidate: 60 }
);

function cacheKeyOf(key: CampaignKey | null): string {
  if (!key) return "";
  return "ticker" in key ? `t:${key.ticker}` : `h:${key.hashtag}`;
}
function parseCacheKey(k: string): CampaignKey | null {
  if (k.startsWith("t:")) return { ticker: k.slice(2) };
  if (k.startsWith("h:")) return { hashtag: k.slice(2) };
  return null;
}

const summaryOf = (c: BoardCampaign, totalPoints: number): XLeaderboardCampaign => ({
  ticker: c.ticker,
  hashtag: c.hashtag,
  mode: c.mode,
  name: c.launch?.name ?? null,
  imageUrl: c.launch?.imageUrl ?? null,
  chain: c.chain,
  mint: c.mint,
  allocationBps: c.allocationBps,
  status: c.status,
  onchainAddress: c.onchainAddress,
  launchAt: c.launchAt ? c.launchAt.toISOString() : null,
  claimEnd: c.claimEnd ? c.claimEnd.toISOString() : null,
  taxEnd: c.taxEnd ? c.taxEnd.toISOString() : null,
  thresholdWallets: c.thresholdWallets,
  walletCapBps: c.walletCapBps,
  createdById: c.createdById,
  poolTokens: coinsOf(reservedFor(c.allocationBps)),
  totalPoints,
});

/** The coins whose posts are being counted, newest first: the Pre-launch tab's
 *  own rule (lib/grind/preLaunch.ts). The same for everybody, so cached. */
const getOpenCampaigns = unstable_cache(
  async (): Promise<XOpenCampaign[]> => {
    if (!(await preLaunchSchemaReady())) return [];
    const now = new Date();
    const rows = await prisma.marketingCampaign.findMany({
      where: {
        chain: "solana",
        hashtag: { not: null },
        mode: { in: ["OPEN", "WHITELIST"] },
        status: { not: "CLOSED" },
        mint: { not: null },
        OR: [{ claimEnd: { gt: now } }, { claimEnd: null }],
      },
      select: {
        ticker: true,
        hashtag: true,
        mint: true,
        allocationBps: true,
        claimEnd: true,
        launch: { select: { name: true, imageUrl: true, status: true } },
      },
      orderBy: { registeredAt: "desc" },
    });
    if (rows.length === 0) return [];
    const windows = await prisma.grindHashtag.findMany({
      where: { tag: { in: rows.map((c) => c.hashtag as string) } },
      select: { tag: true, activeUntil: true },
    });
    const until = new Map(windows.map((w) => [w.tag, w.activeUntil]));
    return rows.flatMap((c) => {
      // claim_end once the poll has read the chain; the registered window before.
      const closes = c.claimEnd ?? until.get(c.hashtag as string);
      if (!closes || closes <= now || !c.launch || c.launch.status === "FAILED") return [];
      return [
        {
          ticker: c.ticker,
          hashtag: c.hashtag as string,
          name: c.launch.name,
          imageUrl: c.launch.imageUrl,
          mint: c.mint as string,
          allocationBps: c.allocationBps,
          closesAt: closes.toISOString(),
        },
      ];
    });
  },
  ["marketing-open-campaigns-v1"],
  { revalidate: 60 }
);

/* ── Participation (live, uncached) ──────────────────────────────────── */

/** The chain's member list for a mint, cached 30 s — the board's count reads
 *  it on every view and a getProgramAccounts per viewer would be the RPC
 *  bill. Strings only (unstable_cache is JSON). */
const getChainMembers = unstable_cache(
  async (mint: string): Promise<ChainMember[]> => {
    const [{ readMarketingMembers }, { getConnection }] = await Promise.all([
      import("@/lib/marketing/onchain/solana"),
      import("@/lib/solanaConfig"),
    ]);
    const rows = await readMarketingMembers(getConnection(), mint);
    return rows.map((m) => ({ wallet: m.wallet, status: m.status }));
  },
  ["marketing-chain-members"],
  { revalidate: 30 }
);

/** The founder's list as the board needs it. A campaign whose dashboard has
 *  never staged a row has no member accounts either (the dashboard writes
 *  the staging before the founder signs), so the RPC read is skipped for it
 *  — the poll, which publishes, always reads the chain. An RPC failure
 *  counts as no list (logged): this is a display figure, and the poll's own
 *  read is the one that decides. */
async function membersForCount(c: Pick<BoardCampaign, "id" | "mint" | "chain" | "mode">): Promise<ChainMember[]> {
  if (c.chain !== "solana" || !c.mint) return [];
  // Before the 2026-10-17 SQL there is no staging table (and no dashboard
  // that could have written a member) — and no 500 on the board.
  if (!(await preLaunchSchemaReady())) return [];
  const staged = c.mode === "WHITELIST" || (await prisma.marketingParticipant.count({ where: { campaignId: c.id } })) > 0;
  if (!staged) return [];
  try {
    return await getChainMembers(c.mint);
  } catch (e) {
    console.error(`[marketing/leaderboard] member read failed for ${c.mint}:`, e instanceof Error ? e.message : e);
    return [];
  }
}

/** The scorer's rows for one campaign, points > 0. */
async function scoresFor(c: Pick<BoardCampaign, "id" | "hashtag">): Promise<ScoreRow[]> {
  if (c.hashtag) return loadCountedScores(c.hashtag);
  const rows = await prisma.xEngagementScore.findMany({
    where: { campaignId: c.id, points: { gt: 0 } },
    select: { userId: true, points: true },
  });
  return rows.map((r) => ({ userId: r.userId, points: r.points.toString() }));
}

/**
 * The wallets the next snapshot would pay on one campaign: the scorer's rows
 * with points > 0, each user's wallets on the campaign's chain, the chain's
 * member list and the founder set, through the poll's own planner
 * (planModeLeaves) — the `participant_count` the chain latches
 * `threshold_met` from, so it is the only number the board may put against
 * the threshold. A curated campaign's count is its APPROVED slices. No cache
 * (see the header) beyond the member read's 30 s.
 */
export async function countPayableWalletsFor(c: BoardCampaign): Promise<{ participants: number; cut: number }> {
  if (c.mode === "CURATED") {
    const n = await prisma.marketingParticipant.count({
      where: { campaignId: c.id, status: "APPROVED", sliceBps: { gt: 0 } },
    });
    return { participants: n, cut: 0 };
  }
  const plan = await planFor(c);
  return { participants: plan?.leaves.length ?? 0, cut: plan?.cut ?? 0 };
}

/** The next snapshot of a farmed campaign, as it would be published now. Null
 *  where there is nobody to pay. */
async function planFor(c: BoardCampaign): Promise<ModeLeavesPlan | null> {
  const chain = chainOf(c);
  if (!chain) return null;
  const scores = await scoresFor(c);
  if (scores.length === 0) return null;
  const [wallets, members, founderWallets] = await Promise.all([
    resolveWalletListsForUsers(scores.map((s) => s.userId), chain),
    membersForCount(c),
    c.createdById ? resolveAllWalletsForUser(c.createdById, chain) : Promise.resolve([] as string[]),
  ]);
  return planModeLeaves({
    mode: c.mode === "WHITELIST" ? "WHITELIST" : "OPEN",
    scores,
    wallets,
    members,
    founderWallets,
    chain: chain === "robinhood" ? "robinhood" : "solana",
  });
}

/** One campaign as its board states it: who would be paid, out of how many
 *  points, and each one's share by the claim's own sum. */
async function sharesOn(c: BoardCampaign): Promise<{ participants: number; cut: number; totalPoints: number; of: (userId: string) => string | null }> {
  if (c.mode === "CURATED") return { ...(await countPayableWalletsFor(c)), totalPoints: 0, of: () => null };
  const [plan, published] = await Promise.all([
    planFor(c),
    // The total the chain holds never goes down, so a share is measured by it
    // once it is the larger one (poll.ts buildSnapshot's floor).
    prisma.marketingSnapshot.aggregate({ where: { campaignId: c.id, publishedTx: { not: null } }, _max: { totalPoints: true } }),
  ]);
  const { totalPoints, byWallet } = poolShares(plan?.leaves ?? [], {
    reserved: reservedFor(c.allocationBps),
    capBps: c.walletCapBps,
    held: published._max.totalPoints ?? 0n,
  });
  return {
    participants: plan?.leaves.length ?? 0,
    cut: plan?.cut ?? 0,
    totalPoints: pointsOf(totalPoints),
    of: (userId) => byWallet.get(plan?.paidAt.get(userId) ?? "")?.toString() ?? null,
  };
}

/** `chain` is stored as a SigmaChain slug; a row carrying anything else has
 *  no wallet table to resolve against and counts 0 rather than guessing Solana. */
function chainOf(c: { chain: string }): SigmaChain | null {
  return (SIGMA_CHAINS as readonly string[]).includes(c.chain) ? (c.chain as SigmaChain) : null;
}

/**
 * Payable wallets with points > 0 on one campaign — the number the program's
 * `participant_count` will carry once the next snapshot publishes, read
 * live so the board and the founder see the same climb.
 */
export async function countCampaignParticipants(key: CampaignKey | string): Promise<number> {
  const c = await findCampaign(typeof key === "string" ? { ticker: key } : key);
  if (!c) return 0;
  return (await countPayableWalletsFor(c)).participants;
}

/**
 * Every registered campaign's `{ ticker, hashtag, participants, threshold }`
 * for the aggregate board, each counted the way the snapshot counts (above).
 * A campaign with zero scorers still appears with `participants: 0` — a
 * threshold nobody has started toward is information, not an empty state.
 */
export async function fetchCampaignParticipation(): Promise<XLeaderboardParticipation[]> {
  const campaigns = await listCampaigns();
  const counts = await Promise.all(campaigns.map((c) => countPayableWalletsFor(c)));
  return campaigns.map((c, i) => ({
    ticker: c.ticker,
    hashtag: c.hashtag,
    participants: counts[i]?.participants ?? 0,
    threshold: c.thresholdWallets,
    cut: counts[i]?.cut ?? 0,
  }));
}

/** Whether the daily count is keeping up: an hour after it was due it has run.
 *  A coin whose window is over is not counted any more, and is not late. */
export function pullOf(a: { at: string | null; until: string | null }, now: Date): XLeaderboardPull {
  if (!a.at) return { at: null, state: "NEVER" };
  const open = a.until === null || Date.parse(a.until) > now.getTime();
  const due = latestGrindPullStart(new Date(now.getTime() - 3_600_000));
  return { at: a.at, state: open && Date.parse(a.at) < due.getTime() ? "LATE" : "RAN" };
}

/* ── API entry ───────────────────────────────────────────────────────── */

export async function fetchXLeaderboard(a: {
  ticker?: string | null;
  /** Normalised hashtag (src/lib/marketing/hashtag.ts) — wins over ticker. */
  hashtag?: string | null;
  limit: XLeaderboardLimit;
  q?: string | null;
  viewerUserId?: string | null;
  /** The boards with a picker: the open coins come along, and without a ticker
   *  the wallets of every campaign are not counted (a plan for each). */
  open?: boolean;
  /** With `open`: no campaign named is the first open coin's board, or that of
   *  all of them where none is open. */
  first?: boolean;
}): Promise<XLeaderboard> {
  const ticker = a.ticker?.trim().replace(/^[$#]/, "").toUpperCase() || null;
  const open = a.open ? await getOpenCampaigns() : undefined;
  let key: CampaignKey | null = a.hashtag ? { hashtag: a.hashtag } : ticker ? { ticker } : null;
  if (!key && a.first && open?.[0]) key = { hashtag: open[0].hashtag };
  const [board, c, participation] = await Promise.all([
    getBoard(cacheKeyOf(key)),
    key ? findCampaign(key) : null,
    key || open ? undefined : fetchCampaignParticipation(),
  ]);
  const shares = c ? await sharesOn(c) : null;
  return {
    ...shapeLeaderboard(board.rows, { ...a, shareOf: shares?.of }),
    pull: pullOf(board, new Date()),
    ...(open ? { open } : {}),
    ...(c && shares
      ? { campaign: summaryOf(c, shares.totalPoints), threshold: c.thresholdWallets, participants: shares.participants, cut: shares.cut }
      : {}),
    ...(key && !c ? { unknownTicker: true } : {}),
    ...(participation ? { campaigns: participation } : {}),
  };
}
