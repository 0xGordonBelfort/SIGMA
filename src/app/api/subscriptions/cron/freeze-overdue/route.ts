// Cron-style endpoint: scans subscriptions that have passed their
// 24-hour grace window without a payment and freezes the owner's
// account. Idempotent — calling it repeatedly is a no-op when there
// are no overdue subs.
//
// Intended schedule: every 5–15 minutes.
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron invokes GET with the latter), admin fallback so the
// founder can run it manually for testing.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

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
// free to enter), so nobody may be frozen for a lapsed subscription.
// The enforcement logic below is intentionally KEPT (not deleted) in
// case the $18 product's return as a cosmetic badge ever needs it; the
// vercel.json cron entry was removed alongside this kill switch.
const CRON_DISABLED: boolean = true;

async function runFreezeOverdue() {
  if (CRON_DISABLED) return NextResponse.json({ disabled: true });

  const now = new Date();
  // Pull subs whose grace window already closed. We use a safe page
  // size in case the queue ever backs up.
  const overdue = await prisma.subscription.findMany({
    where: {
      status: "GRACE_PERIOD",
      gracePeriodEndsAt: { not: null, lte: now },
    },
    include: { user: { select: { id: true, frozenAt: true } } },
    take: 200,
  });

  // Process serially — keeps Prisma load predictable and avoids racing
  // freezes against any payment that lands mid-batch.
  let frozen = 0;
  for (const sub of overdue) {
    try {
      await prisma.$transaction(async (tx) => {
        // Mark sub PAST_DUE — keeps GRACE_PERIOD reserved for the live window.
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            status: "PAST_DUE",
            gracePeriodEndsAt: null,
          },
        });
        // Freeze the user only if not already frozen.
        if (!sub.user.frozenAt) {
          await tx.user.update({
            where: { id: sub.user.id },
            data: {
              frozenAt: now,
              // No frozenById since this is system-driven.
              frozenById: null,
            },
          });
        }
      });
      frozen++;
    } catch (e) {
      console.error(
        "[freeze-overdue] failed to freeze sub",
        sub.id,
        (e as Error).message
      );
    }
  }

  return NextResponse.json({
    ok: true,
    scanned: overdue.length,
    frozen,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runFreezeOverdue();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runFreezeOverdue();
}
