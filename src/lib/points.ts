// Points engine — single source of truth for engagement scoring.
//
// Adjust the POINTS table and every surface (profile, leaderboard, /parlor
// playbook) updates automatically because they all read from this file.
//
// Points are computed from existing rows (no separate Points table). When you
// like, post, repost, etc., the count of those rows is what produces your
// score. The function below aggregates with parallel COUNT(*) queries.
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";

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
} as const;

/** Trading rewards — 4 diamonds per $1 of BUY volume. Sells earn a reduced
 *  rate (see SELL_DIAMONDS_PER_USD). Intentionally kept OUT of the Parlor
 *  playbook (surfaced only on the trade surfaces), but it still flows into
 *  the unified diamonds = points balance via the compute functions below. */
export const TRADE_DIAMONDS_PER_USD = 4;
/** Sells earn 25% of the buy rate — 1 diamond per $1 of SELL volume. */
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

// Listed in the order requested by product — "originate → amplify → react →
// recruit". The compact playbook on /parlor renders these as-is.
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
    action: "Heart a prediction market",
    value: POINTS.PREDICTION_HEART,
    description: "Drop a quick like on any market",
  },
  {
    action: "Reply on a prediction market",
    value: POINTS.PREDICTION_REPLY,
    description: "Add commentary to the market chat",
  },
  {
    action: "Repost a prediction market",
    value: POINTS.PREDICTION_REPOST,
    description: "Share a market to your timeline",
  },
  {
    action: "Quote a prediction market",
    value: POINTS.PREDICTION_QUOTE,
    description: "Share with your own take",
  },
  {
    action: "Bookmark a prediction market",
    value: POINTS.PREDICTION_BOOKMARK,
    description: "Save for later",
  },
  {
    action: "Share a prediction market",
    value: POINTS.PREDICTION_SHARE,
    description: "Send the market outside Sigma",
  },
];

export async function computePointsForUser(userId: string): Promise<number> {
  // PointGift is awarded by admins (canGiftPoints = true) via the
  // POST /api/points/gift endpoint. Each row stores an `amount`
  // that gets summed straight into the recipient's balance — no
  // multiplier, the gift IS the points. We use `(prisma as any)`
  // for the new model so the call still type-checks before the
  // generated Prisma client picks up the schema change on the next
  // `prisma generate` (which happens automatically in `build`).
  const giftsClient = (prisma as any).pointGift;
  // CalloutReward — Diamond Points earned from 📣 calls (base + climb
  // bonuses). Summed straight in, same as gifts. The `.catch` on the
  // aggregate below keeps points working even before the Callout
  // migration has been applied (missing table → 0).
  const calloutRewardsClient = (prisma as any).calloutReward;

  const [
    posts,
    likes,
    comments,
    reposts,
    quotePosts,
    referrals,
    heartsSentAgg,
    heartsReceivedAgg,
    giftsReceivedAgg,
    // Prediction-market engagement counts — grouped by kind so a
    // single round-trip returns all six in one query.
    predictionEngagements,
    // Sum of Diamond Points earned from callouts.
    calloutRewardsAgg,
    // ── Reward splitting (creator side) — interactions RECEIVED on this
    // user's posts. The creator earns the SAME value as the actor when
    // someone likes / reposts / quotes / comments on their content. Self-
    // interactions are excluded (userId/authorId `not` the creator) so a
    // user can't farm points by liking or replying to their own posts. ──
    likesReceived,
    repostsReceived,
    quotesReceived,
    commentsReceived,
    // The user's Solana wallets — used to match their on-chain trades for the
    // trading-rewards term below.
    userWallets,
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
    prisma.affiliate.count({ where: { referrerId: userId } }),
    // Hearts the user has SENT across all streams
    prisma.streamHeart.aggregate({
      where: { senderId: userId },
      _sum: { count: true },
    }),
    // Hearts the user has RECEIVED on streams they created (host only)
    prisma.streamHeart.aggregate({
      where: { stream: { creatorId: userId } },
      _sum: { count: true },
    }),
    // Sum of all admin-awarded point gifts the user has received.
    // Defensive against the model not yet existing in the generated
    // Prisma client (returns 0 in that case so the leaderboard still
    // works in dev environments where `prisma generate` is stale).
    giftsClient?.aggregate
      ? giftsClient.aggregate({
          where: { recipientId: userId },
          _sum: { amount: true },
        })
      : Promise.resolve({ _sum: { amount: 0 } }),
    // Group prediction engagement rows by kind so one query gives
    // us all six counts at once. Defensive against the model not
    // existing yet (returns [] in dev environments where the
    // generated client is stale).
    (prisma as any).marketEngagement?.groupBy
      ? (prisma as any).marketEngagement.groupBy({
          by: ["kind"],
          where: { userId },
          _count: { _all: true },
        })
      : Promise.resolve([] as Array<{ kind: string; _count: { _all: number } }>),
    // Diamond Points from callouts. `.catch` so a not-yet-migrated
    // table degrades to 0 instead of breaking the whole points calc.
    calloutRewardsClient?.aggregate
      ? calloutRewardsClient
          .aggregate({ where: { userId }, _sum: { amount: true } })
          .catch(() => ({ _sum: { amount: 0 } }))
      : Promise.resolve({ _sum: { amount: 0 } }),
    // Likes received on the user's posts (excluding self-likes).
    prisma.like.count({
      where: { post: { authorId: userId }, userId: { not: userId } },
    }),
    // Reposts received on the user's posts (excluding self-reposts).
    prisma.repost.count({
      where: { post: { authorId: userId }, userId: { not: userId } },
    }),
    // Quote posts of the user's posts (excluding self-quotes).
    prisma.post.count({
      where: { quotedPost: { authorId: userId }, authorId: { not: userId } },
    }),
    // Replies (comments) received on the user's posts (excluding self-replies).
    prisma.post.count({
      where: { parentPost: { authorId: userId }, authorId: { not: userId } },
    }),
    // The user's wallets (embedded Sigma wallet + legacy external).
    prisma.user.findUnique({
      where: { id: userId },
      select: { embeddedWalletAddress: true, walletAddress: true },
    }),
  ]);

  // ── Trading rewards — 4 diamonds per $1 of BUY volume + 1 diamond per $1
  // of SELL volume (sells earn 25% of buys), matched to the user's wallet(s).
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
  const heartsReceived = heartsReceivedAgg._sum.count ?? 0;
  const giftsReceived = giftsReceivedAgg?._sum?.amount ?? 0;
  const calloutPoints = calloutRewardsAgg?._sum?.amount ?? 0;

  // Bucket the engagement counts by kind. Falls back to 0 for any
  // kind the user hasn't touched yet.
  const engagementCount = new Map<string, number>();
  for (const row of predictionEngagements as Array<{
    kind: string;
    _count: { _all: number };
  }>) {
    engagementCount.set(row.kind, row._count._all);
  }
  const ec = (kind: string) => engagementCount.get(kind) ?? 0;

  return (
    posts * POINTS.CREATE_POST +
    likes * POINTS.LIKE +
    comments * POINTS.COMMENT +
    reposts * POINTS.REPOST +
    quotePosts * POINTS.QUOTE_POST +
    referrals * POINTS.REFERRAL +
    Math.floor(heartsSent / 25) * POINTS.HEARTS_SENT_PER_25 +
    Math.floor(heartsReceived / 25) * POINTS.HEARTS_RECEIVED_PER_25 +
    giftsReceived +
    calloutPoints +
    ec("HEART") * POINTS.PREDICTION_HEART +
    ec("REPLY") * POINTS.PREDICTION_REPLY +
    ec("REPOST") * POINTS.PREDICTION_REPOST +
    ec("QUOTE") * POINTS.PREDICTION_QUOTE +
    ec("BOOKMARK") * POINTS.PREDICTION_BOOKMARK +
    ec("SHARE") * POINTS.PREDICTION_SHARE +
    // ── Reward splitting (creator side): same value as the actor for each
    // interaction received on this user's content. ──
    likesReceived * POINTS.LIKE +
    repostsReceived * POINTS.REPOST +
    quotesReceived * POINTS.QUOTE_POST +
    commentsReceived * POINTS.COMMENT +
    // Trading rewards — 4 diamonds per $1 of trade volume.
    tradingDiamonds
  );
}

/**
 * Compute points for many users at once. Returns a map userId -> points.
 * Used by the leaderboard.
 */
export async function computePointsForUsers(
  userIds: string[]
): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const giftsClient = (prisma as any).pointGift;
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
    streamsByCreator,
    giftsByRecipientRaw,
    predictionEngagementsRaw,
    // Reward splitting (creator side) — raw interaction rows received on
    // these users' posts, reduced per-creator below (self-interactions
    // excluded). Mirrors computePointsForUser so profile + leaderboard agree.
    likesReceivedRaw,
    repostsReceivedRaw,
    quotesReceivedRaw,
    repliesReceivedRaw,
    // Wallets per user — to match on-chain trades for the trading-rewards term.
    usersWithWallets,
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
    prisma.affiliate.groupBy({
      by: ["referrerId"],
      _count: { _all: true },
      where: { referrerId: { in: userIds } },
    }),
    prisma.streamHeart.groupBy({
      by: ["senderId"],
      _sum: { count: true },
      where: { senderId: { in: userIds } },
    }),
    // For received-hearts: pull every stream owned by these users + the
    // sum of hearts on each, then aggregate per creator below.
    prisma.stream.findMany({
      where: { creatorId: { in: userIds } },
      select: {
        creatorId: true,
        hearts: { select: { count: true } },
      },
    }),
    // Sum of admin-awarded point gifts per recipient. Falls back to
    // an empty array if the generated Prisma client doesn't yet know
    // about the new PointGift model (matches the defensive pattern
    // used in computePointsForUser above).
    giftsClient?.groupBy
      ? giftsClient.groupBy({
          by: ["recipientId"],
          _sum: { amount: true },
          where: { recipientId: { in: userIds } },
        })
      : Promise.resolve([] as { recipientId: string; _sum: { amount: number | null } }[]),
    // Prediction-market engagement counts — grouped by (userId,
    // kind) so we get all six kinds per user in one round-trip.
    (prisma as any).marketEngagement?.groupBy
      ? (prisma as any).marketEngagement.groupBy({
          by: ["userId", "kind"],
          _count: { _all: true },
          where: { userId: { in: userIds } },
        })
      : Promise.resolve(
          [] as Array<{ userId: string; kind: string; _count: { _all: number } }>
        ),
    // Likes received on these users' posts — actor + creator returned so we
    // can credit the creator and skip self-likes in the reduce below.
    prisma.like.findMany({
      where: { post: { authorId: { in: userIds } } },
      select: { userId: true, post: { select: { authorId: true } } },
    }),
    // Reposts received on these users' posts.
    prisma.repost.findMany({
      where: { post: { authorId: { in: userIds } } },
      select: { userId: true, post: { select: { authorId: true } } },
    }),
    // Quote posts of these users' posts.
    prisma.post.findMany({
      where: { quotedPost: { authorId: { in: userIds } } },
      select: { authorId: true, quotedPost: { select: { authorId: true } } },
    }),
    // Replies (comments) received on these users' posts.
    prisma.post.findMany({
      where: { parentPost: { authorId: { in: userIds } } },
      select: { authorId: true, parentPost: { select: { authorId: true } } },
    }),
    // Each user's Solana wallets (embedded + legacy) for trade matching.
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, embeddedWalletAddress: true, walletAddress: true },
    }),
  ]);
  const giftsByRecipient = giftsByRecipientRaw as Array<{
    recipientId: string;
    _sum: { amount: number | null };
  }>;
  const predictionEngagements = predictionEngagementsRaw as Array<{
    userId: string;
    kind: string;
    _count: { _all: number };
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
  for (const r of referrals)
    add(r.referrerId, r._count._all * POINTS.REFERRAL);

  // Hearts sent — milestone-bucketed (every 25 hearts = 2 points).
  for (const r of heartsSent) {
    const hearts = r._sum.count ?? 0;
    add(r.senderId, Math.floor(hearts / 25) * POINTS.HEARTS_SENT_PER_25);
  }

  // Hearts received — sum across the user's streams, then bucket by 25.
  const receivedByCreator = new Map<string, number>();
  for (const s of streamsByCreator) {
    const total = s.hearts.reduce((acc, h) => acc + h.count, 0);
    receivedByCreator.set(
      s.creatorId,
      (receivedByCreator.get(s.creatorId) ?? 0) + total
    );
  }
  for (const [creatorId, total] of receivedByCreator) {
    add(creatorId, Math.floor(total / 25) * POINTS.HEARTS_RECEIVED_PER_25);
  }

  // Admin-awarded point gifts — straight sum, no multiplier.
  for (const r of giftsByRecipient) {
    add(r.recipientId, r._sum.amount ?? 0);
  }

  // Prediction-market engagements — multiply the kind count by
  // the matching POINTS constant. Unknown kinds (defensive
  // against future enum additions) contribute 0.
  const PREDICTION_PTS_BY_KIND: Record<string, number> = {
    HEART: POINTS.PREDICTION_HEART,
    REPLY: POINTS.PREDICTION_REPLY,
    REPOST: POINTS.PREDICTION_REPOST,
    QUOTE: POINTS.PREDICTION_QUOTE,
    BOOKMARK: POINTS.PREDICTION_BOOKMARK,
    SHARE: POINTS.PREDICTION_SHARE,
  };
  for (const r of predictionEngagements) {
    const pts = PREDICTION_PTS_BY_KIND[r.kind] ?? 0;
    if (pts === 0) continue;
    add(r.userId, r._count._all * pts);
  }

  // ── Reward splitting (creator side) — credit the content creator the
  // same value as the actor for every interaction received on their posts,
  // skipping self-interactions (creator === actor). ──
  for (const r of likesReceivedRaw) {
    const creator = r.post?.authorId;
    if (creator && creator !== r.userId) add(creator, POINTS.LIKE);
  }
  for (const r of repostsReceivedRaw) {
    const creator = r.post?.authorId;
    if (creator && creator !== r.userId) add(creator, POINTS.REPOST);
  }
  for (const r of quotesReceivedRaw) {
    const creator = r.quotedPost?.authorId;
    if (creator && creator !== r.authorId) add(creator, POINTS.QUOTE_POST);
  }
  for (const r of repliesReceivedRaw) {
    const creator = r.parentPost?.authorId;
    if (creator && creator !== r.authorId) add(creator, POINTS.COMMENT);
  }

  // ── Trading rewards — 4 diamonds per $1 of each user's GROSS trade volume
  // (buys + sells), matched by wallet. We accumulate each user's total lamports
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

  return map;
}

/** Format big point counts: 1234 -> "1,234"; 1234567 -> "1.2M". */
export function formatPoints(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}
