// X engagement leaderboard — the query behind /api/marketing/leaderboard and
// the communities-page board.
//
// SERVER-ONLY (Prisma, next/cache). Layered like src/lib/points-leaderboard.ts:
//   • fetchXLeaderboardRows — the RAW ranked scan for one ticker (or all
//     campaigns aggregated per user). No cache; scripts import this.
//   • getXLeaderboardRows — the same, in unstable_cache(60 s), keyed by
//     ticker. The board says "refreshes at 7 PM Eastern", so a minute of
//     staleness is invisible; what the cache buys is that every viewer and
//     every search keystroke shares ONE scan.
//   • fetchXLeaderboard — the API shape: rank, filter, slice, viewer row, and
//     the participation threshold (spec §1/§5): `participants` is the LIVE
//     number of payable Solana wallets the next snapshot will carry — the
//     same planner the poll runs (planSnapshotLeaves), so it equals the
//     `participant_count` the chain will see, not a count of scored users —
//     `threshold` the campaign's wallet target. Live and uncached on purpose:
//     it is the number a founder watches climb toward 100, and a stale count
//     there would read as "the threshold moved back".
//
// RANKS ARE GLOBAL. `q` narrows which rows are RETURNED, never how they are
// numbered: searching "ma" and seeing "#7 @maxgains" tells the truth about
// where Max sits on the whole board. The viewer's own row is derived from the
// same ranked list, so "You: #12" and the visible #12 can never disagree.

import "server-only";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import type { MarketingCampaignStatus } from "@/lib/marketing/types";
import { resolveWalletsForUsers } from "@/lib/marketing/campaigns";
import { countPayableWallets } from "@/lib/marketing/poll";
import { SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";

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
 *  registered campaign, the single-ticker board returns the selected one's. */
export interface XLeaderboardParticipation {
  ticker: string;
  /** Payable wallets with points > 0 on this campaign's board (the next
   *  snapshot's `participant_count`), live from the DB. */
  participants: number;
  threshold: number;
}

export interface XLeaderboard {
  rows: XLeaderboardRow[];
  /** Participants on the whole board (before `q` and `limit`). */
  total: number;
  me: { rank: number; points: number; postCount: number } | null;
  /** Present when `ticker` named a registered campaign. */
  campaign?: XLeaderboardCampaign;
  /** With a ticker: that campaign's wallet target. */
  threshold?: number;
  /** With a ticker: live count of payable wallets with points > 0 on that
   *  campaign — what the next snapshot carries as `participant_count`. */
  participants?: number;
  /** Without a ticker: every campaign's `{ ticker, participants, threshold }`. */
  campaigns?: XLeaderboardParticipation[];
  /** True when `ticker` was given but no campaign has it. */
  unknownTicker?: boolean;
}

/** Clamp any client value to the two sizes the panel offers. */
export function clampLeaderboardLimit(raw: unknown): XLeaderboardLimit {
  return Number(raw) === 20 ? 20 : 10;
}

/* ── Raw scan ────────────────────────────────────────────────────────── */

type RankedRow = Omit<XLeaderboardRow, "rank">;

const USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  xAccount: { select: { handle: true, revokedAt: true } },
} as const;

/**
 * Every scored user for `ticker` (or across all campaigns), summed and sorted
 * points desc with a stable username tie-break. Points are Decimal(20,6) in
 * the table and a JS number here: the board displays them, and a leaderboard
 * total will not reach 2^53 in this product's lifetime.
 *
 * Throws on DB failure; the route answers 500 and the panel shows its error.
 */
export async function fetchXLeaderboardRows(ticker: string | null): Promise<RankedRow[]> {
  const scores = await prisma.xEngagementScore.findMany({
    where: ticker ? { campaign: { ticker } } : {},
    select: { userId: true, points: true, postCount: true, user: { select: USER_SELECT } },
  });

  const byUser = new Map<string, RankedRow>();
  for (const s of scores) {
    const cur = byUser.get(s.userId);
    const points = Number(s.points);
    if (cur) {
      cur.points += points;
      cur.postCount += s.postCount;
      continue;
    }
    const x = s.user.xAccount;
    byUser.set(s.userId, {
      userId: s.userId,
      username: s.user.username,
      displayName: s.user.displayName,
      avatarUrl: s.user.avatarUrl,
      xHandle: x && !x.revokedAt ? x.handle : null,
      points,
      postCount: s.postCount,
    });
  }

  return [...byUser.values()]
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username));
}

/** Cached per ticker ("" = all). Same 60 s window as the diamond board. */
export const getXLeaderboardRows = unstable_cache(
  async (ticker: string): Promise<RankedRow[]> => fetchXLeaderboardRows(ticker || null),
  ["marketing-x-leaderboard"],
  { revalidate: 60 }
);

const getCampaignSummary = unstable_cache(
  async (ticker: string): Promise<XLeaderboardCampaign | null> => {
    const c = await prisma.marketingCampaign.findUnique({
      where: { ticker },
      select: {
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
      },
    });
    if (!c) return null;
    return {
      ticker: c.ticker,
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
  ["marketing-campaign-summary"],
  { revalidate: 60 }
);

/* ── Participation (live, uncached) ──────────────────────────────────── */

/**
 * The wallets the next snapshot would pay on one campaign: score rows with
 * points > 0, resolved to each user's wallet on the campaign's chain, then
 * run through the poll's own leaf planner — users with no wallet drop out,
 * users sharing a wallet merge. This is the `participant_count` the chain
 * latches `threshold_met` from, so it is the only number the board may put
 * against the threshold; a per-user row count sits ≥ it and would call the
 * threshold met while claims stay locked. No cache, see the header.
 */
async function countPayableWalletsFor(campaignId: string, chain: SigmaChain): Promise<number> {
  const rows = await prisma.xEngagementScore.findMany({
    where: { campaignId, points: { gt: 0 } },
    select: { userId: true, points: true },
  });
  if (rows.length === 0) return 0;
  const scores = rows.map((r) => ({ userId: r.userId, points: r.points.toString() }));
  const wallets = await resolveWalletsForUsers(scores.map((s) => s.userId), chain);
  return countPayableWallets(scores, wallets);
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
export async function countCampaignParticipants(ticker: string): Promise<number> {
  const c = await prisma.marketingCampaign.findUnique({
    where: { ticker },
    select: { id: true, chain: true },
  });
  if (!c) return 0;
  const chain = chainOf(c);
  return chain ? countPayableWalletsFor(c.id, chain) : 0;
}

/**
 * Every registered campaign's `{ ticker, participants, threshold }` for the
 * aggregate board, each counted the way the snapshot counts (above). A
 * campaign with zero scorers still appears with `participants: 0` — a
 * threshold nobody has started toward is information, not an empty state.
 */
export async function fetchCampaignParticipation(): Promise<XLeaderboardParticipation[]> {
  const campaigns = await prisma.marketingCampaign.findMany({
    select: { id: true, ticker: true, chain: true, thresholdWallets: true },
    orderBy: { registeredAt: "asc" },
  });
  const counts = await Promise.all(
    campaigns.map((c) => {
      const chain = chainOf(c);
      return chain ? countPayableWalletsFor(c.id, chain) : Promise.resolve(0);
    })
  );
  return campaigns.map((c, i) => ({
    ticker: c.ticker,
    participants: counts[i] ?? 0,
    threshold: c.thresholdWallets,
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
  limit: XLeaderboardLimit;
  q?: string | null;
  viewerUserId?: string | null;
}): Promise<XLeaderboard> {
  const ticker = a.ticker?.trim().replace(/^[$#]/, "").toUpperCase() || null;
  const [ranked, campaign, participants, participation] = await Promise.all([
    getXLeaderboardRows(ticker ?? ""),
    ticker ? getCampaignSummary(ticker) : Promise.resolve(null),
    ticker ? countCampaignParticipants(ticker) : Promise.resolve(null),
    ticker ? Promise.resolve(null) : fetchCampaignParticipation(),
  ]);
  const shaped = shapeLeaderboard(ranked, a);
  const out: XLeaderboard = { ...shaped };
  if (ticker) {
    if (campaign) {
      out.campaign = campaign;
      out.threshold = campaign.thresholdWallets;
      out.participants = participants ?? 0;
    } else {
      out.unknownTicker = true;
    }
  } else if (participation) {
    out.campaigns = participation;
  }
  return out;
}
