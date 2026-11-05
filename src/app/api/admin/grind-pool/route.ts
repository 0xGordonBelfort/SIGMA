// GET /api/admin/grind-pool — the GrindedMint pool for the Founder Dashboard's
// Grind Addresses tab. Read-only.
//
// Gate: canViewGrindAddresses (an admin AND the blockchainrebels@gmail.com
// account). Hiding the tab in the drawer is not the boundary; this is.
//
// Never selects secretKey or claimedBy: the response carries public keys and
// timestamps only. The secret column is read solely as a NULL / NOT NULL
// filter inside the "available" count, which is what /api/mint/grinded hands
// out (claimedBy IS NULL AND secretKey IS NOT NULL AND suffix = 'sigma').
//
// Attempt counts are NOT here: GrindedMint stores no attempt data. They live
// only in the grinder's own log (~/.sigma-ops/grind-nightly/logs on the
// machine that grinds). Surfacing them here needs a schema change.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canViewGrindAddresses } from "@/lib/admin";

export const dynamic = "force-dynamic";

const SUFFIX = "sigma";
const RECENT_LIMIT = 15;
const DAYS = 7;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** YYYY-MM-DD in America/New_York — the grind window is set in Eastern time. */
function easternDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!canViewGrindAddresses(user)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const now = new Date();
  const hourAgo = new Date(now.getTime() - HOUR);
  const dayAgo = new Date(now.getTime() - DAY);
  const weekAgo = new Date(now.getTime() - DAYS * DAY);

  const [
    available,
    claimed,
    total,
    added1h,
    added24h,
    claimed24h,
    oldestAvailable,
    recent,
    weekRows,
  ] = await Promise.all([
    prisma.grindedMint.count({
      where: { suffix: SUFFIX, claimedBy: null, secretKey: { not: null } },
    }),
    prisma.grindedMint.count({ where: { suffix: SUFFIX, claimedBy: { not: null } } }),
    prisma.grindedMint.count({ where: { suffix: SUFFIX } }),
    prisma.grindedMint.count({ where: { suffix: SUFFIX, createdAt: { gte: hourAgo } } }),
    prisma.grindedMint.count({ where: { suffix: SUFFIX, createdAt: { gte: dayAgo } } }),
    prisma.grindedMint.count({ where: { suffix: SUFFIX, claimedAt: { gte: dayAgo } } }),
    prisma.grindedMint.findFirst({
      where: { suffix: SUFFIX, claimedBy: null, secretKey: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.grindedMint.findMany({
      where: { suffix: SUFFIX },
      orderBy: { createdAt: "desc" },
      take: RECENT_LIMIT,
      select: { publicKey: true, createdAt: true, claimedAt: true, consumedTxHash: true },
    }),
    prisma.grindedMint.findMany({
      where: { suffix: SUFFIX, createdAt: { gte: weekAgo } },
      select: { createdAt: true },
    }),
  ]);

  // Addresses added per Eastern day, oldest first, zero-filled. The keys step
  // back by CALENDAR day from today's Eastern date (UTC noon of each date), not
  // by 24 h from now, so a DST change can't skip or duplicate a day.
  const perDay = new Map<string, number>();
  const [ty, tm, td] = easternDay(now).split("-").map(Number);
  for (let i = DAYS - 1; i >= 0; i--) {
    perDay.set(new Date(Date.UTC(ty, tm - 1, td - i, 12)).toISOString().slice(0, 10), 0);
  }
  for (const r of weekRows) {
    const k = easternDay(r.createdAt);
    if (perDay.has(k)) perDay.set(k, (perDay.get(k) ?? 0) + 1);
  }

  return NextResponse.json(
    {
      suffix: SUFFIX,
      generatedAt: now.toISOString(),
      pool: { available, claimed, total },
      activity: { added1h, added24h, claimed24h },
      oldestAvailableAt: oldestAvailable?.createdAt.toISOString() ?? null,
      addedPerDay: [...perDay].map(([day, count]) => ({ day, count })),
      recent: recent.map((r) => ({
        publicKey: r.publicKey,
        createdAt: r.createdAt.toISOString(),
        claimedAt: r.claimedAt?.toISOString() ?? null,
        used: !!r.consumedTxHash,
      })),
      attempts: null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
