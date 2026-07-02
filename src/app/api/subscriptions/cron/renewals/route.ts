// Cron: subscription renewal lifecycle.
//
// Runs two passes on every invocation:
//
//   PASS A — T-24h prompt
//     For every ACTIVE / GRACE_PERIOD sub whose currentPeriodEnd is between
//     now and now+24h AND that hasn't been prompted for this period yet,
//     send a SUBSCRIPTION_RENEWAL_DUE notification and stamp
//     renewalPromptedAt so we don't re-fire.
//
//   PASS B — T-0 freeze
//     For every sub whose currentPeriodEnd has already elapsed, set the
//     status to GRACE_PERIOD with gracePeriodEndsAt = currentPeriodEnd
//     (so the existing freeze-overdue cron picks it up immediately) and
//     freeze the user. We freeze inline here too in case freeze-overdue
//     hasn't run yet — the user shouldn't keep platform access past
//     their renewal day if they didn't pay.
//
// Recommended schedule: every 5–15 minutes.
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron invokes GET with the latter), admin-user fallback for
// manual runs.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [
    process.env.SIGMA_INTERNAL_TOKEN,
    process.env.CRON_SECRET,
  ].filter((t): t is string => !!t);
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

// ⚠️ DISABLED 2026-07-01 — the $18 access gate was retired (the app is
// free to enter), so renewal prompts and grace-period freezes must not
// fire. The lifecycle logic below is intentionally KEPT (not deleted)
// in case the $18 product's return as a cosmetic badge ever needs it;
// the vercel.json cron entry was removed alongside this kill switch.
const CRON_DISABLED: boolean = true;

async function runRenewals() {
  if (CRON_DISABLED) return NextResponse.json({ disabled: true });

  const now = new Date();
  const tPlus24h = new Date(now.getTime() + ONE_DAY_MS);

  /* ─── PASS A — surface the T-24h prompt ─────────────────────────── */
  const upcoming = await prisma.subscription.findMany({
    where: {
      status: { in: ["ACTIVE", "GRACE_PERIOD"] as any },
      currentPeriodEnd: { gt: now, lte: tPlus24h },
      // Only fire once per period — renewalPromptedAt is reset on each
      // successful renewal. We treat any non-null value as "already
      // prompted for this period".
      OR: [
        { renewalPromptedAt: null },
        // Defensive — if the prompt was set in a previous period, the
        // currentPeriodEnd would already have moved forward and the
        // outer where clause would have caught it. Still, keep this so
        // a stale prompt timestamp can't block a new period's fire.
        { renewalPromptedAt: { lt: new Date(now.getTime() - ONE_DAY_MS) } },
      ],
    },
    select: { id: true, userId: true },
    take: 500,
  });

  let prompted = 0;
  for (const sub of upcoming) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.notification.create({
          data: {
            recipientId: sub.userId,
            actorId: sub.userId,
            type: "SUBSCRIPTION_RENEWAL_DUE",
          },
        });
        await tx.subscription.update({
          where: { id: sub.id },
          data: { renewalPromptedAt: now },
        });
      });
      prompted++;
    } catch (e) {
      console.error(
        "[renewals] prompt failed for sub",
        sub.id,
        (e as Error).message
      );
    }
  }

  /* ─── PASS B — freeze accounts whose renewal window expired ─────── */
  const overdue = await prisma.subscription.findMany({
    where: {
      status: { in: ["ACTIVE", "GRACE_PERIOD"] as any },
      currentPeriodEnd: { lte: now },
    },
    include: { user: { select: { id: true, frozenAt: true } } },
    take: 500,
  });

  let frozen = 0;
  for (const sub of overdue) {
    try {
      await prisma.$transaction(async (tx) => {
        // Push to PAST_DUE — the renewal happened (or didn't) and the
        // window's closed. Clear the grace deadline so the freeze-overdue
        // cron treats it as terminally overdue.
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            status: "PAST_DUE",
            gracePeriodEndsAt: null,
          },
        });
        if (!sub.user.frozenAt) {
          await tx.user.update({
            where: { id: sub.user.id },
            data: { frozenAt: now, frozenById: null },
          });
        }
      });
      frozen++;
    } catch (e) {
      console.error(
        "[renewals] freeze failed for sub",
        sub.id,
        (e as Error).message
      );
    }
  }

  return NextResponse.json({
    ok: true,
    promptScanned: upcoming.length,
    prompted,
    overdueScanned: overdue.length,
    frozen,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runRenewals();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runRenewals();
}
