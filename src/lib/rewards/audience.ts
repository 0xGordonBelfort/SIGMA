import "server-only";

// Who pays the reader every month (the subscriptions sold on their profile
// that are live now, and what each has paid them so far), and how many follow
// them.
//
// OWNER-ONLY, like the rest of the Rewards page: the caller is the creator,
// and nothing here can be asked about anyone else. What a subscriber pays is
// between the two of them.

import { prisma } from "@/lib/prisma";
import { creatorSubSplit } from "@/lib/pricing";
import type { CreatorRevenueVM } from "../dashboard/types";
import type { AudienceAnswer } from "./types";

const LIST = 100;

interface Row {
  username: string;
  avatarUrl: string | null;
  createdAt: Date;
  priceUsdCents: number;
  paid: number;
  live: number;
  gross: number;
}

/** Two statements, one after the other (read.ts has why): the list with the
 *  figures over all of it, then the followers. */
export async function readAudience(creatorId: string): Promise<AudienceAnswer> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT u."username", u."avatarUrl", s."createdAt", s."priceUsdCents",
           COALESCE((SELECT SUM(p."creatorNetCents") FROM "CreatorSubPayment" p WHERE p."subscriptionId" = s."id"), 0)::float8 AS "paid",
           (COUNT(*) OVER ())::float8 AS "live",
           (SUM(s."priceUsdCents") OVER ())::float8 AS "gross"
    FROM "CreatorSubscription" s
    JOIN "User" u ON u."id" = s."subscriberId"
    WHERE s."creatorId" = ${creatorId} AND s."status" IN ('ACTIVE', 'GRACE_PERIOD')
    ORDER BY s."createdAt" ASC
    LIMIT ${LIST}`;
  const [follows] = await prisma.$queryRaw<{ all: number; fresh: number }[]>`
    SELECT COUNT(*)::float8 AS "all", (COUNT(*) FILTER (WHERE "createdAt" > now() - interval '7 days'))::float8 AS "fresh"
    FROM "Follow" WHERE "followingId" = ${creatorId}`;
  return {
    followers: follows?.all ?? 0,
    newFollowers: follows?.fresh ?? 0,
    count: rows[0]?.live ?? 0,
    monthlyCents: creatorSubSplit(rows[0]?.gross ?? 0).creatorNetCents,
    subscribers: rows.map((r) => ({
      username: r.username,
      avatarUrl: r.avatarUrl,
      since: r.createdAt.toISOString(),
      monthlyCents: creatorSubSplit(r.priceUsdCents).creatorNetCents,
      paidCents: r.paid,
    })),
  };
}

/** The Demo switch's sample, for an account nobody subscribes to yet: the
 *  same subscribers the sample dashboard names. The followers are the
 *  account's own. */
export function sampleAudience(real: AudienceAnswer, s: CreatorRevenueVM["subscribers"], now: Date): AudienceAnswer {
  const net = creatorSubSplit(Math.round(s.priceUsd * 100)).creatorNetCents;
  return {
    ...real,
    count: s.count,
    monthlyCents: Math.round(s.netMonthlyUsd * 100),
    subscribers: s.top.map((p) => {
      const since = new Date(now);
      since.setMonth(since.getMonth() - p.months);
      return { username: p.username, avatarUrl: p.avatarUrl, since: since.toISOString(), monthlyCents: net, paidCents: net * p.months };
    }),
  };
}
