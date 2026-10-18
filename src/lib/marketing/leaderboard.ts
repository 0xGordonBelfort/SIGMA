// X engagement leaderboard — the query behind /api/marketing/leaderboard and
// the communities-page board.
//
// SERVER-ONLY (Prisma, next/cache). Layered like src/lib/points-leaderboard.ts:
//   • fetchXLeaderboardRows — the RAW ranked scan for one campaign (or all
//     campaigns aggregated per user). No cache; scripts import this.
//   • getXLeaderboardRows — the same, in unstable_cache(60 s), keyed by
//     the campaign. The board says "refreshes at 7 PM Eastern", so a minute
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
import type { MarketingCampaignStatus } from "@/lib/marketing/types";
import { preLaunchSchemaReady, resolveAllWalletsForUser, resolveWalletListsForUsers } from "@/lib/marketing/campaigns";
import { planModeLeaves, type ChainMember, type ScoreRow } from "@/lib/marketing/poll";
import { SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import type { MarketingMode } from "@/lib/solana/launchSplit";

export type XLeaderboardLimit = 10 | 20;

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
  postCount: number;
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
  me: { rank: number; points: number; postCount: number } | null;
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

/** Clamp any client value to the two sizes the panel offers. */
export function clampLeaderboardLimit(raw: unknown): XLeaderboardLimit {
  return Number(raw) === 20 ? 20 : 10;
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

type RankedRow = Omit<XLeaderboardRow, "rank">;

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

function addRow(byUser: Map<string, RankedRow>, u: UserLite, points: number, postCount: number): void {
  const cur = byUser.get(u.id);
  if (cur) {
    cur.points += points;
    cur.postCount += postCount;
    return;
  }
  byUser.set(u.id, {
    userId: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
    xHandle: shownHandle(u),
    points,
    postCount,
  });
}

/** GrindScore rows for some tags, attributed only, joined to their users. */
async function grindRows(tags: readonly string[], byUser: Map<string, RankedRow>): Promise<void> {
  if (tags.length === 0) return;
  const scores = await prisma.grindScore.findMany({
    where: { tag: { in: [...tags] }, userId: { not: null } },
    select: { userId: true, score: true, postCount: true },
  });
  const ids = [...new Set(scores.map((s) => s.userId as string))];
  if (ids.length === 0) return;
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: USER_SELECT });
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const s of scores) {
    const u = byId.get(s.userId as string);
    if (u) addRow(byUser, u, Number(s.score), s.postCount);
  }
}

/**
 * Every scored user for one campaign (or across all campaigns), summed and
 * sorted points desc with a stable username tie-break. Points are decimals
 * in the tables and a JS number here: the board displays them, and a
 * leaderboard total will not reach 2^53 in this product's lifetime.
 *
 * `key` null = the aggregate board: the legacy XEngagementScore rows of every
 * ticker campaign plus the GrindScore rows of every hashtag campaign. The two
 * scorers count on different scales (the grind scorer awards 50 per post),
 * so the aggregate is a "most active across campaigns" list, not a payout;
 * each campaign's own board is what its snapshot pays.
 *
 * Throws on DB failure; the route answers 500 and the panel shows its error.
 */
export async function fetchXLeaderboardRows(key: CampaignKey | null): Promise<RankedRow[]> {
  const byUser = new Map<string, RankedRow>();
  if (key) {
    const c = await findCampaign(key);
    if (!c) return [];
    if (c.mode === "CURATED") return []; // no farming, no board
    if (c.hashtag) {
      await grindRows([c.hashtag], byUser);
    } else {
      const scores = await prisma.xEngagementScore.findMany({
        where: { campaignId: c.id },
        select: { points: true, postCount: true, user: { select: USER_SELECT } },
      });
      for (const s of scores) addRow(byUser, s.user, Number(s.points), s.postCount);
    }
  } else {
    const scores = await prisma.xEngagementScore.findMany({
      select: { points: true, postCount: true, user: { select: USER_SELECT } },
    });
    for (const s of scores) addRow(byUser, s.user, Number(s.points), s.postCount);
    const campaigns = await listCampaigns();
    await grindRows(
      campaigns.filter((c) => c.hashtag && c.mode !== "CURATED").map((c) => c.hashtag as string),
      byUser
    );
  }
  return [...byUser.values()]
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username));
}

/** Cached per campaign key ("" = all; "t:CAT" / "h:cat"). Same 60 s window
 *  as the diamond board. */
export const getXLeaderboardRows = unstable_cache(
  async (cacheKey: string): Promise<RankedRow[]> => fetchXLeaderboardRows(parseCacheKey(cacheKey)),
  ["marketing-x-leaderboard-v2"],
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

const getCampaignSummary = unstable_cache(
  async (cacheKey: string): Promise<XLeaderboardCampaign | null> => {
    const key = parseCacheKey(cacheKey);
    const c = key ? await findCampaign(key) : null;
    if (!c) return null;
    return {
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
    };
  },
  ["marketing-campaign-summary-v2"],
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
  if (c.hashtag) {
    const rows = await prisma.grindScore.findMany({
      where: { tag: c.hashtag, userId: { not: null }, score: { gt: 0 } },
      select: { userId: true, score: true },
    });
    return rows.map((r) => ({ userId: r.userId as string, points: r.score.toFixed() }));
  }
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
  const chain = chainOf(c);
  if (!chain) return { participants: 0, cut: 0 };
  const scores = await scoresFor(c);
  if (scores.length === 0) return { participants: 0, cut: 0 };
  const [wallets, members, founderWallets] = await Promise.all([
    resolveWalletListsForUsers(scores.map((s) => s.userId), chain),
    membersForCount(c),
    c.createdById ? resolveAllWalletsForUser(c.createdById, chain) : Promise.resolve([] as string[]),
  ]);
  const plan = planModeLeaves({
    mode: c.mode === "WHITELIST" ? "WHITELIST" : "OPEN",
    scores,
    wallets,
    members,
    founderWallets,
    chain: chain === "robinhood" ? "robinhood" : "solana",
  });
  return { participants: plan.leaves.length, cut: plan.cut };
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

/* ── Pure shaping (exported for the gate) ────────────────────────────── */

/** Prefix match on Sigma username or X handle, case-insensitive; a leading
 *  `@` on the query is ignored because people type it. */
export function matchesLeaderboardQuery(row: Pick<RankedRow, "username" | "xHandle">, q: string): boolean {
  const needle = q.trim().replace(/^@/, "").toLowerCase();
  if (!needle) return true;
  return (
    row.username.toLowerCase().startsWith(needle) ||
    (row.xHandle !== null && row.xHandle.toLowerCase().startsWith(needle))
  );
}

/** Number, filter, slice, and pull the viewer's row out of the SAME list. */
export function shapeLeaderboard(
  ranked: ReadonlyArray<RankedRow>,
  a: { limit: XLeaderboardLimit; q?: string | null; viewerUserId?: string | null }
): Pick<XLeaderboard, "rows" | "total" | "me"> {
  const numbered: XLeaderboardRow[] = ranked.map((r, i) => ({ ...r, rank: i + 1 }));
  const q = a.q?.trim() ?? "";
  const filtered = q ? numbered.filter((r) => matchesLeaderboardQuery(r, q)) : numbered;
  const mine = a.viewerUserId ? numbered.find((r) => r.userId === a.viewerUserId) : undefined;
  return {
    rows: filtered.slice(0, a.limit),
    total: numbered.length,
    me: mine ? { rank: mine.rank, points: mine.points, postCount: mine.postCount } : null,
  };
}

/* ── API entry ───────────────────────────────────────────────────────── */

export async function fetchXLeaderboard(a: {
  ticker?: string | null;
  /** Normalised hashtag (src/lib/marketing/hashtag.ts) — wins over ticker. */
  hashtag?: string | null;
  limit: XLeaderboardLimit;
  q?: string | null;
  viewerUserId?: string | null;
}): Promise<XLeaderboard> {
  const ticker = a.ticker?.trim().replace(/^[$#]/, "").toUpperCase() || null;
  const key: CampaignKey | null = a.hashtag ? { hashtag: a.hashtag } : ticker ? { ticker } : null;
  const cacheKey = cacheKeyOf(key);
  const [ranked, campaign, participation] = await Promise.all([
    getXLeaderboardRows(cacheKey),
    key ? getCampaignSummary(cacheKey) : Promise.resolve(null),
    key ? Promise.resolve(null) : fetchCampaignParticipation(),
  ]);
  const shaped = shapeLeaderboard(ranked, a);
  const out: XLeaderboard = { ...shaped };
  if (key) {
    if (campaign) {
      const c = await findCampaign(key);
      const counted = c ? await countPayableWalletsFor(c) : { participants: 0, cut: 0 };
      out.campaign = campaign;
      out.threshold = campaign.thresholdWallets;
      out.participants = counted.participants;
      out.cut = counted.cut;
    } else {
      out.unknownTicker = true;
    }
  } else if (participation) {
    out.campaigns = participation;
  }
  return out;
}
