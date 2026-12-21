// Points engine — single source of truth for engagement scoring.
//
// Adjust the POINTS table and every surface (profile, /leaderboard
// standing + playbook) updates automatically because they all read from
// this file.
//
// Points are computed from existing rows (no separate Points table). When you
// like, post, repost, etc., the count of those rows is what produces your
// score. The functions below aggregate with parallel COUNT(*) queries plus
// one set-based SQL pass that applies the anti-farm quality gate and daily
// earn caps (see the ANTI-FARM GUARDS block) to all received engagement.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { GRANT_ID_PREFIX } from "@/lib/grant-ids";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import {
  getDiamondMultiplier,
  getDiamondMultipliers,
} from "@/lib/subscriptionPerks";

export const POINTS = {
  CREATE_POST: 3,
  LIKE: 1,
  COMMENT: 2,
  REPOST: 3,
  QUOTE_POST: 3,
  REFERRAL: 50,
  // Hearts in live spaces — awarded in 25-heart milestones.
  HEARTS_SENT_PER_25: 1,
  HEARTS_RECEIVED_PER_25: 1,
  // Prediction-market engagement — mirrors the timeline values
  // (heart≈like, reply≈comment, repost, quote highest, bookmark/share low).
  PREDICTION_HEART: 1,
  PREDICTION_REPLY: 2,
  PREDICTION_REPOST: 3,
  PREDICTION_QUOTE: 4,
  PREDICTION_BOOKMARK: 1,
  PREDICTION_SHARE: 2,
  // DEX screener 🚀 (founder 2026-10-24) — one per user per token. The
  // rocketer always earns; the token's creator earns too when Sigma launched
  // it (DexRocket.creatorId set — NULL zeroes the creator allocation).
  DEX_ROCKET_SENT: 1,
  DEX_ROCKET_RECEIVED: 1,
} as const;

/** Trading rewards — 0.2 diamonds per $1 of BUY volume, i.e. 1 diamond per $5
 *  spent (founder 2026-08-13; was 4 per $1, a 20x cut). Sells earn a reduced
 *  rate (see SELL_DIAMONDS_PER_USD). Intentionally kept OUT of the Parlor
 *  playbook (surfaced only on the trade surfaces), but it still flows into
 *  the unified diamonds = points balance via the compute functions below.
 *
 *  ⚠ THE RATE IS FRACTIONAL AND EVERY CONSUMER FLOORS. Both compute functions
 *  below and the per-trade figure on the DEX trade feed / live room take
 *  Math.floor of usd × rate, so a buy under $5 now earns ZERO diamonds
 *  ($3 → floor(0.6) = 0) where it used to earn 12. That is the arithmetic of
 *  "1 per $5", not a rounding bug — do not "fix" it by rounding the rate.
 *
 *  ⚠ NOT RETROACTIVE-SAFE IN THE OTHER DIRECTION EITHER: the points engine
 *  recomputes lifetime totals from raw TokenTrade volume on every read, so
 *  changing this constant RESTATES ALL HISTORY at the new rate. Nobody keeps
 *  the diamonds they earned at 4/$; every displayed trading balance drops 20x
 *  the moment this ships. */
export const TRADE_DIAMONDS_PER_USD = 0.2;
/** Sells earn 25% of the buy rate — 0.05 diamonds per $1 of SELL volume, i.e.
 *  1 diamond per $20 sold. Derived, never hardcoded, so the two rates cannot
 *  drift apart; the founder's "1 per $5" was specified for BUYS and this is
 *  what the existing 25% derivation makes of it. The founder, 2026-12-11:
 *  "Only meme token sells get the lighter rate": a perps fill earns the BUY
 *  rate on both sides (features/perps/fillDiamonds.ts). */
export const SELL_DIAMONDS_PER_USD = TRADE_DIAMONDS_PER_USD * 0.25;
// SOL→USD fallback rate for converting raw lamport trade volume to dollars,
// used only when the live oracle is unreachable. Mirrors the terminal source
// fallback.
const SOL_USD_RATE = 152;

/** Live SOL/USD with the constant fallback — points must never throw because
 *  the oracle hiccuped. fetchSolUsd caches 60s in-process, so the hot path is
 *  a cache read, not a network call. */
async function solUsdRate(): Promise<number> {
  try {
    return await fetchSolUsd();
  } catch {
    return SOL_USD_RATE;
  }
}

// ── ANTI-FARM GUARDS ─────────────────────────────────────────────────
// Diamonds eventually convert to $SIGMA and trade on a secondary
// marketplace, so engagement-minted points are a real-money attack
// surface. Two defenses, both enforced in SQL so history is gated and
// capped retroactively and every consumer (profile, leaderboard,
// layout cache) sees identical math:
//
// 1. QUALITY GATE — engagement only mints points for the RECIPIENT when
//    the ENGAGER clears a cheap "real account" bar: at least
//    REAL_ACCOUNT_MIN_POSTS top-level published posts OR at least
//    REAL_ACCOUNT_MIN_FOLLOWERS followers. Replies/quotes deliberately
//    do NOT count as "posts" for the bar — otherwise a reply-farm bot
//    self-qualifies with the same replies it farms with. Applied to:
//    Like.userId, Repost.userId, quote author, reply author,
//    StreamHeart.senderId, and MarketEngagement.userId (there the
//    engager IS the earner, so throwaway accounts can't self-mint).
//
// 2. DAILY EARN CAPS — the POINTS a user can earn PER UTC DAY from each
//    engagement category below are capped: per-day totals are computed
//    with date_trunc and summed as LEAST(cap, day_points). Caps bind on
//    the points value, not the raw count. Trading-volume diamonds,
//    admin point gifts, and callout rewards are intentionally NOT
//    capped (they are not engagement-minted). Actor-side basics
//    (posting, liking, reposting yourself) stay uncapped per product
//    direction — low fixed rates, and the recipient side is the
//    farmable half.
//
// Tune everything here; nothing else hardcodes these numbers.
export const REAL_ACCOUNT_MIN_POSTS = 1;
export const REAL_ACCOUNT_MIN_FOLLOWERS = 3;
export const DAILY_EARN_CAPS = {
  /** 200 pts ≈ 200 likes/day received at 1 pt each. */
  LIKES_RECEIVED: 200,
  /** 200 pts ≈ 66 reposts/day received at 3 pts each. */
  REPOSTS_RECEIVED: 200,
  /** 200 pts ≈ 66 quote posts/day received at 3 pts each. */
  QUOTES_RECEIVED: 200,
  /** 100 pts ≈ 50 replies/day received at 2 pts each. */
  REPLIES_RECEIVED: 100,
  /** 200 pts ≈ 5,000 hearts/day received at 1 pt per 25-heart milestone. */
  HEARTS_RECEIVED: 200,
  /** One shared daily bucket across all six prediction-market kinds. */
  MARKET_ENGAGEMENT: 100,
  /** 100 rockets/day fired. Unlike likes (bounded by the posts that exist),
   *  the rocket's subject universe is the whole market board, so the actor
   *  side is capped too — far above a human's taps, it bounds a script. */
  DEX_ROCKETS_SENT: 100,
  /** 200 rockets/day received by a creator from real accounts. */
  DEX_ROCKETS_RECEIVED: 200,
} as const;

/** SQL fragment: TRUE when the engager referenced by `engagerCol` (a
 *  quoted column reference, e.g. `l."userId"`) passes the real-account
 *  bar. EXISTS + OFFSET stops scanning at the Nth row, so each probe is
 *  a bounded index touch on Post(authorId) / Follow(followingId). */
function realEngagerSql(engagerCol: string): Prisma.Sql {
  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM "Post" qp
      WHERE qp."authorId" = ${Prisma.raw(engagerCol)}
        AND qp."parentPostId" IS NULL
      OFFSET ${REAL_ACCOUNT_MIN_POSTS - 1} LIMIT 1
    )
    OR EXISTS (
      SELECT 1 FROM "Follow" qf
      WHERE qf."followingId" = ${Prisma.raw(engagerCol)}
      OFFSET ${REAL_ACCOUNT_MIN_FOLLOWERS - 1} LIMIT 1
    )
  )`;
}

/**
 * Referral counts per referrer, QUALITY-GATED: a referee only counts once
 * they clear the same real-account bar as an engager (realEngagerSql). A
 * bare signup through ?ref=@handle is otherwise a free POINTS.REFERRAL per
 * throwaway email — the Affiliate row is written at bootstrap with no
 * activity check — and these points convert to $SIGMA. Retroactive like
 * the other gates; profile and leaderboard share this one query.
 */
async function countRealReferrals(
  referrerIds: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (referrerIds.length === 0) return map;
  const rows = await prisma.$queryRaw<Array<{ referrerId: string; n: number }>>(
    Prisma.sql`
      SELECT a."referrerId" AS "referrerId", COUNT(*)::int AS "n"
      FROM "Affiliate" a
      WHERE a."referrerId" = ANY(${referrerIds}::text[])
        AND ${realEngagerSql('a."referredId"')}
      GROUP BY a."referrerId"
    `
  );
  for (const row of rows) map.set(row.referrerId, Number(row.n));
  return map;
}

/**
 * Gated + capped engagement points for a set of users, computed entirely
 * in SQL (set-based — never per-row JS). Covers the six anti-farm
 * categories: likes / reposts / quotes / replies received, stream hearts
 * received, and prediction-market engagement — plus the DEX screener's
 * rockets, fired and received. Per-day grouping uses
 * date_trunc on the UTC-stored timestamps, so the caps apply
 * retroactively and consistently over all history.
 *
 * Both computePointsForUser and computePointsForUsers route through this
 * single implementation so profile and leaderboard always agree.
 *
 * NOTE: hearts received are now floored into 25-heart milestones PER DAY
 * (required for a per-day cap), which can differ by ±1 milestone per day
 * from the old all-time floor.
 */
async function computeGatedEngagementPoints(
  userIds: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (userIds.length === 0) return map;

  const coreSql = Prisma.sql`
    WITH targets AS (SELECT unnest(${userIds}::text[]) AS uid)
    SELECT "userId", SUM("pts")::float8 AS "pts"
    FROM (
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.LIKES_RECEIVED}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT p."authorId" AS "userId",
               date_trunc('day', l."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.LIKE} AS "dayPts"
        FROM "Like" l
        JOIN "Post" p ON p."id" = l."postId"
        JOIN targets t ON t.uid = p."authorId"
        WHERE l."userId" <> p."authorId"
          AND ${realEngagerSql('l."userId"')}
        GROUP BY 1, 2
      ) d1 GROUP BY 1
      UNION ALL
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.REPOSTS_RECEIVED}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT p."authorId" AS "userId",
               date_trunc('day', r."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.REPOST} AS "dayPts"
        FROM "Repost" r
        JOIN "Post" p ON p."id" = r."postId"
        JOIN targets t ON t.uid = p."authorId"
        WHERE r."userId" <> p."authorId"
          AND ${realEngagerSql('r."userId"')}
        GROUP BY 1, 2
      ) d2 GROUP BY 1
      UNION ALL
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.QUOTES_RECEIVED}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT p."authorId" AS "userId",
               date_trunc('day', q."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.QUOTE_POST} AS "dayPts"
        FROM "Post" q
        JOIN "Post" p ON p."id" = q."quotedPostId"
        JOIN targets t ON t.uid = p."authorId"
        WHERE q."authorId" <> p."authorId"
          AND ${realEngagerSql('q."authorId"')}
        GROUP BY 1, 2
      ) d3 GROUP BY 1
      UNION ALL
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.REPLIES_RECEIVED}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT p."authorId" AS "userId",
               date_trunc('day', c."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.COMMENT} AS "dayPts"
        FROM "Post" c
        JOIN "Post" p ON p."id" = c."parentPostId"
        JOIN targets t ON t.uid = p."authorId"
        WHERE c."authorId" <> p."authorId"
          AND ${realEngagerSql('c."authorId"')}
        GROUP BY 1, 2
      ) d4 GROUP BY 1
      UNION ALL
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.HEARTS_RECEIVED}::float8,
                 floor("hearts" / 25) * ${POINTS.HEARTS_RECEIVED_PER_25})) AS "pts"
      FROM (
        SELECT s."creatorId" AS "userId",
               date_trunc('day', h."createdAt") AS "day",
               SUM(h."count")::float8 AS "hearts"
        FROM "StreamHeart" h
        JOIN "Stream" s ON s."id" = h."streamId"
        JOIN targets t ON t.uid = s."creatorId"
        WHERE ${realEngagerSql('h."senderId"')}
        GROUP BY 1, 2
      ) d5 GROUP BY 1
    ) cats
    GROUP BY 1
  `;

  // Prediction-market engagement is queried separately so a dev DB
  // without the MarketEngagement migration degrades to 0 — same
  // defensive posture the engine already takes for this table.
  const marketSql = Prisma.sql`
    WITH targets AS (SELECT unnest(${userIds}::text[]) AS uid)
    SELECT "userId",
           SUM(LEAST(${DAILY_EARN_CAPS.MARKET_ENGAGEMENT}::float8, "dayPts"))::float8 AS "pts"
    FROM (
      SELECT m."userId" AS "userId",
             date_trunc('day', m."createdAt") AS "day",
             SUM(CASE m."kind"::text
               WHEN 'HEART' THEN ${POINTS.PREDICTION_HEART}
               WHEN 'REPLY' THEN ${POINTS.PREDICTION_REPLY}
               WHEN 'REPOST' THEN ${POINTS.PREDICTION_REPOST}
               WHEN 'QUOTE' THEN ${POINTS.PREDICTION_QUOTE}
               WHEN 'BOOKMARK' THEN ${POINTS.PREDICTION_BOOKMARK}
               WHEN 'SHARE' THEN ${POINTS.PREDICTION_SHARE}
               ELSE 0 END)::float8 AS "dayPts"
      FROM "MarketEngagement" m
      JOIN targets t ON t.uid = m."userId"
      WHERE ${realEngagerSql('m."userId"')}
      GROUP BY 1, 2
    ) d6
    GROUP BY 1
  `;

  // DEX screener rockets (prisma/sql/2026-10-24-dex-rocket.sql). Both sides
  // from one table: the rocketer's diamond (capped, ungated — the founder's
  // "every rocket credits the USER"), and the creator's when creatorId is
  // set (the received-side rules: real-account rocketer, no self-credit,
  // capped). Queried separately and `.catch`ed so a database without the
  // table degrades to 0 instead of breaking every balance and the rank.
  const rocketSql = Prisma.sql`
    WITH targets AS (SELECT unnest(${userIds}::text[]) AS uid)
    SELECT "userId", SUM("pts")::float8 AS "pts"
    FROM (
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.DEX_ROCKETS_SENT}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT r."userId" AS "userId",
               date_trunc('day', r."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.DEX_ROCKET_SENT} AS "dayPts"
        FROM "DexRocket" r
        JOIN targets t ON t.uid = r."userId"
        GROUP BY 1, 2
      ) r1 GROUP BY 1
      UNION ALL
      SELECT "userId",
             SUM(LEAST(${DAILY_EARN_CAPS.DEX_ROCKETS_RECEIVED}::float8, "dayPts")) AS "pts"
      FROM (
        SELECT r."creatorId" AS "userId",
               date_trunc('day', r."createdAt") AS "day",
               COUNT(*)::float8 * ${POINTS.DEX_ROCKET_RECEIVED} AS "dayPts"
        FROM "DexRocket" r
        JOIN targets t ON t.uid = r."creatorId"
        WHERE r."creatorId" IS NOT NULL
          AND r."userId" <> r."creatorId"
          AND ${realEngagerSql('r."userId"')}
        GROUP BY 1, 2
      ) r2 GROUP BY 1
    ) rockets
    GROUP BY 1
  `;

  const [coreRows, marketRows, rocketRows] = await Promise.all([
    prisma.$queryRaw<Array<{ userId: string; pts: number }>>(coreSql),
    prisma
      .$queryRaw<Array<{ userId: string; pts: number }>>(marketSql)
      .catch(() => [] as Array<{ userId: string; pts: number }>),
    prisma
      .$queryRaw<Array<{ userId: string; pts: number }>>(rocketSql)
      .catch(() => [] as Array<{ userId: string; pts: number }>),
  ]);
  for (const r of [...coreRows, ...marketRows, ...rocketRows]) {
    map.set(r.userId, (map.get(r.userId) ?? 0) + Number(r.pts));
  }
  return map;
}

// ── PERPS FILL DIAMONDS (founder 2026-12-07) ─────────────────────────
// "Internal testers keep every diamond they earned on testnet. Balances carry
// over to mainnet at migration — no reset." So unlike the meme-trade term
// below, which is recomputed from raw volume on every read (and restated by
// any change of the rate), a perps fill's diamonds are KEPT ROWS: one per
// venue trade in "PerpsFillLedger", each carrying the amount it earned at
// the rate in force when it was written, fraction and all
// (src/features/perps/fillLedger.ts is the rule; src/lib/perps/fillRewards.ts
// writes them). A user's term is the FLOOR OF THE SUM of their rows — floored
// once, as the trading term is — whatever network a row was earned on.
//
// The table (prisma/sql/2026-12-07-perps-fill-ledger.sql) was applied to the
// live database on 2026-12-07, on the founder's yes. On a database without
// it, and in a process whose generated client predates the model, this
// reads nothing: nothing has been earned there.
//
// ⚠ FAILURE DIRECTION, deliberately not the PointGift / CalloutReward one.
// Those two fail the whole computation rather than zero a term. This read is
// new and sits on every page's shell. Before it shipped it had been run
// against the live table only while that held no row (2026-12-07, read-only),
// and against rows only on a throwaway database, so ANY failure counts as 0
// here, is logged, and is not retried for a minute — a display total short
// by the perps term rather than every page down. A minute, not longer: the credit route works within
// a minute of the table being applied (it remembers "missing" that long,
// src/lib/perps/fillRewards.ts), and a total that went on leaving the term
// out would show a tester less than the "+N" they were just shown. Before a
// snapshot or a redemption reads this engine, make this term fail the way
// the other two ledgers do.
const PERPS_LEDGER_RETRY_MS = 60 * 1000;
let perpsLedgerQuietUntil = 0;

/** The model's client, as far as this file uses it (a generated client that
 *  predates the model has no such property). */
interface PerpsFillLedgerGroups {
  groupBy(args: {
    by: ["userId"];
    where: { userId: { in: string[] } };
    _sum: { amount: true };
  }): Promise<Array<{ userId: string; _sum: { amount: { toFixed(places: number): string } | null } | null }>>;
}

/** Whole diamonds each user has been credited for perps fills. */
async function perpsLedgerDiamonds(userIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (userIds.length === 0 || Date.now() < perpsLedgerQuietUntil) return map;
  const rows = (prisma as unknown as { perpsFillLedger?: PerpsFillLedgerGroups }).perpsFillLedger;
  if (!rows || typeof rows.groupBy !== "function") return map;
  try {
    const grouped = await rows.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds } },
      _sum: { amount: true },
    });
    for (const g of grouped) {
      const amount = g._sum?.amount;
      const whole = amount ? Math.floor(Number(amount.toFixed(6))) : 0;
      if (Number.isFinite(whole) && whole > 0) map.set(g.userId, whole);
    }
  } catch (e) {
    perpsLedgerQuietUntil = Date.now() + PERPS_LEDGER_RETRY_MS;
    const missing =
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2021";
    // A database without the table is an expected state (any but the live
    // one), so that is not logged.
    if (!missing) {
      console.error(
        "[points] perps fill ledger unreadable; counted as 0 for a minute:",
        e instanceof Error ? e.name : "unknown"
      );
    }
  }
  return map;
}

// Listed in the order requested by product — "originate → amplify → react →
// recruit". The compact playbook on /leaderboard renders these as-is.
export const POINTS_PLAYBOOK: { action: string; value: number; description: string }[] = [
  {
    action: "Create a post",
    value: POINTS.CREATE_POST,
    description: "Original top-level posts only",
  },
  {
    action: "Repost",
    value: POINTS.REPOST,
    description: "Share to your timeline",
  },
  {
    action: "Quote post",
    value: POINTS.QUOTE_POST,
    description: "Repost with your own commentary",
  },
  { action: "Like a post", value: POINTS.LIKE, description: "Show love to others" },
  {
    action: "Comment on a post",
    value: POINTS.COMMENT,
    description: "Reply to start a thread",
  },
  {
    action: "Send 25 hearts in a live space",
    value: POINTS.HEARTS_SENT_PER_25,
    description: "Spam the heart button while listening",
  },
  {
    action: "Receive 25 hearts in a live space",
    value: POINTS.HEARTS_RECEIVED_PER_25,
    description: "Hosts only — awarded for crowd love",
  },
  {
    action: "Refer a friend",
    value: POINTS.REFERRAL,
    description: "Bring a new builder onto Sigma",
  },
  // Prediction-market engagement entries — appended after the
  // core social actions so the parlor playbook reads
  // "post stuff → react → recruit → ALSO earn on predictions".
  {
    action: "Heart a thesis market",
    value: POINTS.PREDICTION_HEART,
    description: "Drop a quick like on any market",
  },
  {
    action: "Reply on a thesis market",
    value: POINTS.PREDICTION_REPLY,
    description: "Add commentary to the market chat",
  },
  {
    action: "Repost a thesis market",
    value: POINTS.PREDICTION_REPOST,
    description: "Share a market to your timeline",
  },
  {
    action: "Quote a thesis market",
    value: POINTS.PREDICTION_QUOTE,
    description: "Share with your own take",
  },
  {
    action: "Bookmark a thesis market",
    value: POINTS.PREDICTION_BOOKMARK,
    description: "Save for later",
  },
  {
    action: "Share a thesis market",
    value: POINTS.PREDICTION_SHARE,
    description: "Send the market outside Sigma",
  },
];

async function computePointsForUserUncached(
  userId: string,
  // { applyMultiplier: false } → multiplier-free total. REQUIRED for the
  // halving snapshot / any redemption math — see the RECORDED LIMITATION
  // note on the return expression. All live-balance callers omit it.
  opts?: { applyMultiplier?: boolean }
): Promise<PointsWithPerps> {
  // PointGift is awarded by admins (canGiftPoints = true) via the
  // POST /api/points/gift endpoint. Each row stores an `amount`
  // that gets summed straight into the recipient's balance — no
  // multiplier, the gift IS the points. CalloutReward — Diamond Points
  // earned from 📣 calls (base + climb bonuses), summed straight in the
  // same way. Both models are in the generated client: typed reads, and
  // a DB error FAILS the computation instead of silently zeroing a term
  // (a dropped term would leak into the leaderboard and the snapshot).

  // Welcome grants (see grant-ids.ts), summed apart so the total can add them
  // ONCE, outside the 2x. Started here so it runs alongside the batch below.
  const grantSumP = prisma.pointGift.aggregate({
    where: { recipientId: userId, id: { startsWith: GRANT_ID_PREFIX } },
    _sum: { amount: true },
  });

  const [
    posts,
    likes,
    comments,
    reposts,
    quotePosts,
    referrals,
    heartsSentAgg,
    giftsReceivedAgg,
    // Sum of Diamond Points earned from callouts.
    calloutRewardsAgg,
    // ── Reward splitting (creator side) + prediction-market engagement,
    // gated on engager quality and capped per UTC day (see the ANTI-FARM
    // GUARDS block). Covers likes / reposts / quotes / replies received
    // (self-interactions excluded), stream hearts received, and market
    // engagement — all through the same SQL the leaderboard uses. ──
    gatedEngagement,
    // The user's Solana wallets — used to match their on-chain trades for the
    // trading-rewards term below.
    userWallets,
    // 1 or 2 — see the multiplier note on the return expression.
    diamondMultiplier,
    // Kept diamonds from perps fills (see PERPS FILL DIAMONDS).
    perpsLedger,
  ] = await Promise.all([
    // Original top-level posts (not replies, not quote posts)
    prisma.post.count({
      where: {
        authorId: userId,
        parentPostId: null,
        quotedPostId: null,
      },
    }),
    prisma.like.count({ where: { userId } }),
    // Replies = posts with a parent
    prisma.post.count({
      where: { authorId: userId, parentPostId: { not: null } },
    }),
    prisma.repost.count({ where: { userId } }),
    // Quote posts = top-level posts that point at another post
    prisma.post.count({
      where: { authorId: userId, quotedPostId: { not: null } },
    }),
    // Quality-gated referral count (see countRealReferrals).
    countRealReferrals([userId]).then((m) => m.get(userId) ?? 0),
    // Hearts the user has SENT across all streams
    prisma.streamHeart.aggregate({
      where: { senderId: userId },
      _sum: { count: true },
    }),
    // Sum of all admin-awarded point gifts the user has received.
    prisma.pointGift.aggregate({
      where: { recipientId: userId },
      _sum: { amount: true },
    }),
    // Diamond Points from callouts.
    //
    // FIXTURE-SUBJECT CALLS ARE LEFT OUT, the same rows the ranked board
    // drops (points-leaderboard.ts). Their multiple came off the seeded demo
    // curve, so their CalloutReward rows are simulated points — the profile,
    // nav and /api/points/me showed them while /leaderboard did not, so the
    // two totals disagreed. Dynamic import: this module is also pulled into
    // client bundles for formatPoints, and fixtureSubject reaches next/cache.
    // A failed fixture read sums every reward, as the board does. The id
    // list is the same for every user, so it is read through the 5-minute
    // cached copy — this path runs on every cache miss of the mini-profile,
    // /api/points/me and the profile page, and a stale list only shifts a
    // display total for at most those 5 minutes.
    import("@/lib/callouts/fixtureSubject")
      .then((m) => m.cachedFixtureCalloutIds())
      .catch(() => [] as string[])
      .then((fixtureIds) =>
        prisma.calloutReward.aggregate({
          where: {
            userId,
            ...(fixtureIds.length > 0 ? { calloutId: { notIn: fixtureIds } } : {}),
          },
          _sum: { amount: true },
        })
      ),
    // Gated + capped engagement categories, computed in SQL.
    computeGatedEngagementPoints([userId]),
    // The user's wallets (embedded Sigma wallet + legacy external).
    prisma.user.findUnique({
      where: { id: userId },
      select: { embeddedWalletAddress: true, walletAddress: true },
    }),
    // 2x Diamond multiplier for org-tier subscribers (org owner / org
    // seat — Matrix is badge-only) — fetched in the same parallel batch,
    // applied ONCE at the end. Skipped entirely (hard 1, zero queries)
    // when the caller asked for a multiplier-free total.
    opts?.applyMultiplier === false
      ? Promise.resolve(1)
      : getDiamondMultiplier(userId),
    // Kept perps-fill diamonds, floored once over the user's rows.
    perpsLedgerDiamonds([userId]),
  ]);

  // ── Trading rewards — 0.2 diamonds per $1 of BUY volume (1 per $5) + 0.05
  // per $1 of SELL volume (sells earn 25% of buys), matched to the user's
  // wallet(s).
  // solLamports is a positive magnitude on both sides, so we sum each side
  // separately and weight it. `.catch` keeps points working if TokenTrade
  // isn't migrated yet. ──
  const tradeWallets = [
    userWallets?.embeddedWalletAddress,
    userWallets?.walletAddress,
  ].filter(Boolean) as string[];
  let tradingDiamonds = 0;
  if (tradeWallets.length) {
    const [buyAgg, sellAgg, solUsd] = await Promise.all([
      prisma.tokenTrade
        .aggregate({
          where: { traderAddress: { in: tradeWallets }, side: "BUY" },
          _sum: { solLamports: true },
        })
        .catch(() => ({ _sum: { solLamports: null as bigint | null } })),
      prisma.tokenTrade
        .aggregate({
          where: { traderAddress: { in: tradeWallets }, side: "SELL" },
          _sum: { solLamports: true },
        })
        .catch(() => ({ _sum: { solLamports: null as bigint | null } })),
      solUsdRate(),
    ]);
    const buyUsd = (Number(buyAgg._sum.solLamports ?? 0n) / 1e9) * solUsd;
    const sellUsd =
      (Number(sellAgg._sum.solLamports ?? 0n) / 1e9) * solUsd;
    tradingDiamonds = Math.floor(
      buyUsd * TRADE_DIAMONDS_PER_USD + sellUsd * SELL_DIAMONDS_PER_USD
    );
  }

  const heartsSent = heartsSentAgg._sum.count ?? 0;
  const giftsReceived = giftsReceivedAgg?._sum?.amount ?? 0;
  const calloutPoints = calloutRewardsAgg?._sum?.amount ?? 0;

  // ── SUBSCRIBER 2x MULTIPLIER — applied exactly ONCE, to the final
  // total, never inside per-metric math (no double application). This
  // deliberately doubles EVERYTHING in the balance while subscribed —
  // including admin point gifts and callout-ledger amounts — because the
  // product promise is a flat "2x Diamond rewards while subscribed", not
  // "2x on engagement only".
  //
  // ⚠ RECORDED LIMITATION (badge-revenue review, needs product sign-off):
  // because the engine recomputes lifetime totals from scratch with no
  // time dimension, the 2x is RETROACTIVE — subscribing doubles a user's
  // ENTIRE historical balance and lapsing halves it back. That means a
  // single org-tier month ($99 base, or one $9 seat) timed to the halving
  // snapshot would double a multi-year balance for the redemption.
  // Coverage-window gating was considered and rejected here: the frozen
  // subscriptionPerks contract is deliberately current-status ("covered
  // NOW → 2x", batched, max 2 queries), so windowing would need a
  // different contract. The exploit
  // is instead closed at the snapshot boundary: any halving-snapshot /
  // redemption code MUST call computePointsForUser(s) with
  // { applyMultiplier: false } to read multiplier-free totals. The
  // retroactive shape is the documented behavior for LIVE balances only
  // (display, leaderboard rank) — never for redemption math. ──
  // The perps ledger's part, kept apart so the total can say how much of it
  // is that, and by what it was multiplied (computePointsWithPerps).
  const perpsDiamonds = perpsLedger.get(userId) ?? 0;
  const subtotal =
    posts * POINTS.CREATE_POST +
      likes * POINTS.LIKE +
      comments * POINTS.COMMENT +
      reposts * POINTS.REPOST +
      quotePosts * POINTS.QUOTE_POST +
      referrals * POINTS.REFERRAL +
      Math.floor(heartsSent / 25) * POINTS.HEARTS_SENT_PER_25 +
      giftsReceived +
      calloutPoints +
      // ── Gated + capped engagement: reward splitting (creator side) for
      // likes / reposts / quotes / replies received, hearts received on own
      // streams, and prediction-market engagement — quality-gated on the
      // engager and capped per UTC day (see ANTI-FARM GUARDS). ──
      (gatedEngagement.get(userId) ?? 0) +
      // Trading rewards — 0.2 diamonds per $1 of BUY volume (1 per $5).
      tradingDiamonds +
      // Perps fills — the kept rows' whole diamonds (PERPS FILL DIAMONDS).
      perpsDiamonds;
  // The welcome grants are inside giftsReceived above. Founder, 2026-12-20:
  // "never doubled", so they come out of the part the 2x multiplies and are
  // added back once. Nothing changes for accounts without grants.
  const grantDiamonds = (await grantSumP)._sum.amount ?? 0;
  const points =
    (subtotal - grantDiamonds) * diamondMultiplier + grantDiamonds;
  return { points, perps: perpsDiamonds, multiplier: diamondMultiplier };
}

/* ─────────────────────── single-user result cache ──────────────────────── */

/**
 * One user's points, memoised for a few seconds.
 *
 * ── WHY ──
 * This is not a cheap read. One call fans out to ~12 parallel aggregates plus
 * computeGatedEngagementPoints, which is two raw-SQL passes over EVERY Like,
 * Repost, quote, reply, StreamHeart and MarketEngagement the user has ever
 * RECEIVED, each row carrying an EXISTS anti-farm probe — so its cost grows
 * with the account's lifetime engagement and never comes back down.
 *
 * And it sat uncached on a hot path: GET /api/users/[username]/profile (the
 * mini-profile sheet that opens on any username tap in a live room) called it
 * per request, with no cache and no rate limit. Popular accounts got
 * permanently slower, and the same account tapped by fifty viewers recomputed
 * fifty times. The app layout already wrapped its own call in a 60s
 * unstable_cache; every other caller paid full price.
 *
 * ── THE WINDOW (checklist G) ──
 * 30s, and points are display values — a badge count and a leaderboard rank.
 * The failure direction is a slightly stale number for at most half a minute,
 * never a wrong authorization or a wrong balance for redemption math. Admin
 * gifts (POST /api/points/gift) show up within the same window.
 *
 * `applyMultiplier` is part of the key: the multiplier-free total required for
 * halving-snapshot / redemption math must never be served from an entry
 * computed WITH the 2x, or vice versa.
 *
 * Per-process, like every other cache in this repo: on Vercel each instance
 * keeps its own map, so this cuts load rather than capping it.
 */
const POINTS_TTL_MS = 30_000;
const POINTS_CACHE_MAX = 5_000;
const pointsCache = new Map<string, { at: number; value: number; perps: number; multiplier: number }>();

/** A user's total, the whole diamonds of the perps fill ledger that are IN
 *  that total (before the multiplier), and the multiplier the total was
 *  given: all three from ONE computation. */
export interface PointsWithPerps {
  points: number;
  perps: number;
  multiplier: number;
}

/**
 * The total with the perps ledger's part of it. For a reader that is told the
 * ledger's balance by another route (the left nav: POST
 * /api/perps/fills/credit answers with the balance after a credit) and must
 * add only what this total does not already hold: (balance − perps) ×
 * multiplier. The three figures are one computation's, so no other term
 * moving (a re-priced trade, an un-like, a lapsed subscription) can be
 * mistaken for the ledger catching up, and the multiplier on what is added
 * is always the one on the total it is added to.
 */
export async function computePointsWithPerps(
  userId: string,
  opts?: { applyMultiplier?: boolean }
): Promise<PointsWithPerps> {
  const key = `${userId}:${opts?.applyMultiplier === false ? "raw" : "mult"}`;
  const hit = pointsCache.get(key);
  if (hit && Date.now() - hit.at < POINTS_TTL_MS) return { points: hit.value, perps: hit.perps, multiplier: hit.multiplier };

  const { points, perps, multiplier } = await computePointsForUserUncached(userId, opts);

  if (pointsCache.size >= POINTS_CACHE_MAX) {
    // Map preserves insertion order, so the first key is the oldest write.
    const oldest = pointsCache.keys().next();
    if (!oldest.done) pointsCache.delete(oldest.value);
  }
  pointsCache.set(key, { at: Date.now(), value: points, perps, multiplier });
  return { points, perps, multiplier };
}

export async function computePointsForUser(
  userId: string,
  opts?: { applyMultiplier?: boolean }
): Promise<number> {
  return (await computePointsWithPerps(userId, opts)).points;
}

/** Drops this process's memoised totals for a user, so the next read is
 *  computed. For a write that has just changed the total by more than the
 *  thirty seconds of staleness are worth (a perps credit can be hundreds).
 *  This process only: another instance keeps its own for its thirty seconds. */
export function forgetPointsFor(userId: string): void {
  pointsCache.delete(`${userId}:mult`);
  pointsCache.delete(`${userId}:raw`);
}

/** The cache tag of a user's total in the app shell (the (app) layout wraps
 *  its read in unstable_cache under this tag). Expiring it makes the next
 *  render of the shell compute the total instead of serving the kept one. */
export const pointsTag = (userId: string): string => `points:${userId}`;

/**
 * Compute points for many users at once. Returns a map userId -> points.
 * Used by the leaderboard.
 */
export async function computePointsForUsers(
  userIds: string[],
  // { applyMultiplier: false } → multiplier-free totals. REQUIRED for the
  // halving snapshot / any redemption math — see the RECORDED LIMITATION
  // note in computePointsForUser. All live-balance callers omit it.
  // { excludeCalloutIds } → leave those callouts' CalloutReward rows out of
  // the sum. DISPLAY-ONLY: the ranked points board and the points search pass
  // the fixture-subject callouts (src/lib/callouts/fixtureSubject.ts) so a
  // simulated climb never ranks anyone. computePointsForUser applies the same
  // exclusion itself, so profile, nav and board agree; the ledger keeps rows.
  opts?: { applyMultiplier?: boolean; excludeCalloutIds?: string[] }
): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  // Welcome grants per user (see grant-ids.ts), started now, applied after the
  // 2x below so they are never doubled.
  const grantsByUserP = prisma.pointGift.groupBy({
    by: ["recipientId"],
    _sum: { amount: true },
    where: {
      recipientId: { in: userIds },
      id: { startsWith: GRANT_ID_PREFIX },
    },
  });
  // PointGift + CalloutReward are summed straight in, same as
  // computePointsForUser, so profile and leaderboard agree. Typed reads; a
  // DB error fails the batch rather than zeroing a term.
  // Batch each metric with a groupBy. Hearts use _sum on the count column
  // since each StreamHeart row aggregates many taps from one (stream,user)
  // pair.
  const [
    posts,
    likes,
    comments,
    reposts,
    quotePosts,
    referrals,
    heartsSent,
    giftsByRecipientRaw,
    calloutsByUserRaw,
    // Reward splitting (creator side) + hearts received + market
    // engagement — gated on engager quality and capped per UTC day via
    // the same SQL computePointsForUser uses, so profile + leaderboard
    // agree exactly (see ANTI-FARM GUARDS).
    gatedEngagement,
    // Wallets per user — to match on-chain trades for the trading-rewards term.
    usersWithWallets,
    // Subscriber 2x multipliers — batched to a FIXED 3 queries for the
    // whole call (never per-user), so leaderboard-scale batches pay the
    // same query budget as a single profile.
    diamondMultipliers,
    // Kept diamonds from perps fills, one grouped read for the whole batch.
    perpsLedger,
  ] = await Promise.all([
    prisma.post.groupBy({
      by: ["authorId"],
      _count: { _all: true },
      where: {
        authorId: { in: userIds },
        parentPostId: null,
        quotedPostId: null,
      },
    }),
    prisma.like.groupBy({
      by: ["userId"],
      _count: { _all: true },
      where: { userId: { in: userIds } },
    }),
    prisma.post.groupBy({
      by: ["authorId"],
      _count: { _all: true },
      where: { authorId: { in: userIds }, parentPostId: { not: null } },
    }),
    prisma.repost.groupBy({
      by: ["userId"],
      _count: { _all: true },
      where: { userId: { in: userIds } },
    }),
    prisma.post.groupBy({
      by: ["authorId"],
      _count: { _all: true },
      where: { authorId: { in: userIds }, quotedPostId: { not: null } },
    }),
    // Quality-gated referral counts (see countRealReferrals).
    countRealReferrals(userIds),
    prisma.streamHeart.groupBy({
      by: ["senderId"],
      _sum: { count: true },
      where: { senderId: { in: userIds } },
    }),
    // Sum of admin-awarded point gifts per recipient.
    prisma.pointGift.groupBy({
      by: ["recipientId"],
      _sum: { amount: true },
      where: { recipientId: { in: userIds } },
    }),
    // Diamond Points from callouts per user.
    prisma.calloutReward.groupBy({
      by: ["userId"],
      _sum: { amount: true },
      where: {
        userId: { in: userIds },
        ...(opts?.excludeCalloutIds?.length
          ? { calloutId: { notIn: opts.excludeCalloutIds } }
          : {}),
      },
    }),
    // Gated + capped engagement categories, computed in SQL.
    computeGatedEngagementPoints(userIds),
    // Each user's Solana wallets (embedded + legacy) for trade matching.
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, embeddedWalletAddress: true, walletAddress: true },
    }),
    // 2x Diamond multiplier per user (org owner / org seat — Matrix is
    // badge-only). Skipped entirely (empty map → everyone defaults to 1,
    // zero queries) when the caller asked for multiplier-free totals.
    opts?.applyMultiplier === false
      ? Promise.resolve(new Map<string, number>())
      : getDiamondMultipliers(userIds),
    // Kept perps-fill diamonds per user (see PERPS FILL DIAMONDS).
    perpsLedgerDiamonds(userIds),
  ]);
  const giftsByRecipient = giftsByRecipientRaw as Array<{
    recipientId: string;
    _sum: { amount: number | null };
  }>;
  const calloutsByUser = calloutsByUserRaw as Array<{
    userId: string;
    _sum: { amount: number | null };
  }>;

  const map = new Map<string, number>();
  for (const id of userIds) map.set(id, 0);
  const add = (key: string, n: number) =>
    map.set(key, (map.get(key) ?? 0) + n);

  for (const r of posts) add(r.authorId, r._count._all * POINTS.CREATE_POST);
  for (const r of likes) add(r.userId, r._count._all * POINTS.LIKE);
  for (const r of comments) add(r.authorId, r._count._all * POINTS.COMMENT);
  for (const r of reposts) add(r.userId, r._count._all * POINTS.REPOST);
  for (const r of quotePosts)
    add(r.authorId, r._count._all * POINTS.QUOTE_POST);
  for (const [referrerId, n] of referrals)
    add(referrerId, n * POINTS.REFERRAL);

  // Hearts sent — milestone-bucketed (every 25 hearts earns
  // POINTS.HEARTS_SENT_PER_25, currently 1; both this batch path and the
  // single-user path read the constant, so do not restate the number here).
  for (const r of heartsSent) {
    const hearts = r._sum.count ?? 0;
    add(r.senderId, Math.floor(hearts / 25) * POINTS.HEARTS_SENT_PER_25);
  }

  // Admin-awarded point gifts — straight sum, no multiplier.
  for (const r of giftsByRecipient) {
    add(r.recipientId, r._sum.amount ?? 0);
  }

  // Callout rewards — straight sum, same as computePointsForUser.
  for (const r of calloutsByUser) {
    add(r.userId, r._sum.amount ?? 0);
  }

  // ── Gated + capped engagement: reward splitting (creator side) for
  // likes / reposts / quotes / replies received, hearts received on own
  // streams, and prediction-market engagement — quality-gated on the
  // engager and capped per UTC day (see ANTI-FARM GUARDS). ──
  for (const [uid, pts] of gatedEngagement) add(uid, pts);

  // ── Trading rewards — 0.2 diamonds per $1 of BUY volume (1 per $5) and 0.05
  // per $1 of SELL, over each user's GROSS trade volume
  // matched by wallet. We accumulate each user's total lamports
  // across all their wallets first, then floor×rate ONCE, so the leaderboard
  // matches computePointsForUser exactly (avoids floor-of-sum vs sum-of-floors
  // drift for users with two wallets). ──
  const walletToUser = new Map<string, string>();
  for (const u of usersWithWallets) {
    if (u.embeddedWalletAddress) walletToUser.set(u.embeddedWalletAddress, u.id);
    if (u.walletAddress) walletToUser.set(u.walletAddress, u.id);
  }
  if (walletToUser.size > 0) {
    // Group by (trader, side) so buys earn the full rate and sells 25%.
    const tradeVol = await prisma.tokenTrade
      .groupBy({
        by: ["traderAddress", "side"],
        _sum: { solLamports: true },
        where: { traderAddress: { in: [...walletToUser.keys()] } },
      })
      .catch(
        () =>
          [] as Array<{
            traderAddress: string;
            side: "BUY" | "SELL";
            _sum: { solLamports: bigint | null };
          }>
      );
    const solUsd = await solUsdRate();
    // Accumulate the weighted (unfloored) diamond total per user across both
    // sides + both wallets, then floor once — matches computePointsForUser
    // (avoids floor-of-sum vs sum-of-floors drift for two-wallet users).
    const diamondsByUser = new Map<string, number>();
    for (const t of tradeVol) {
      const uid = walletToUser.get(t.traderAddress);
      if (!uid) continue;
      const usd = (Number(t._sum.solLamports ?? 0n) / 1e9) * solUsd;
      const rate =
        t.side === "BUY" ? TRADE_DIAMONDS_PER_USD : SELL_DIAMONDS_PER_USD;
      diamondsByUser.set(uid, (diamondsByUser.get(uid) ?? 0) + usd * rate);
    }
    for (const [uid, raw] of diamondsByUser) {
      add(uid, Math.floor(raw));
    }
  }

  // ── Perps fills — each user's kept rows, floored once over their sum
  // (already floored per user by perpsLedgerDiamonds), exactly as
  // computePointsForUser adds it. ──
  for (const [uid, diamonds] of perpsLedger) add(uid, diamonds);

  // ── SUBSCRIBER 2x MULTIPLIER — applied exactly ONCE, to each user's
  // final total (after every additive term above, gifts and callouts
  // included), never inside per-metric math. Same flat "2x while
  // subscribed" semantic as computePointsForUser, so profile and
  // leaderboard stay in exact agreement. (Retroactive over the lifetime
  // balance — see the RECORDED LIMITATION note in computePointsForUser:
  // halving-snapshot/redemption code MUST pass { applyMultiplier: false }
  // rather than read these live totals.) ──
  const grantsByUser = new Map(
    (await grantsByUserP).map((g) => [g.recipientId, g._sum.amount ?? 0])
  );
  for (const [uid, total] of map) {
    const grants = grantsByUser.get(uid) ?? 0;
    map.set(uid, (total - grants) * (diamondMultipliers.get(uid) ?? 1) + grants);
  }

  return map;
}

/** Format big point counts: 1234 -> "1,234"; 1234567 -> "1.2M". */
export function formatPoints(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}
