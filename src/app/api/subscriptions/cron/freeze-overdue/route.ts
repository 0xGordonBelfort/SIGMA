// Cron-style endpoint: scans subscriptions that have passed their
// 24-hour grace window without a payment and freezes the owner's
// account. Idempotent — calling it repeatedly is a no-op when there
// are no overdue subs.
//
// Intended schedule: every 5–15 minutes.
//
// Auth: same dual-mode as /payment-failed — internal token preferred,
// admin fallback so the founder can run it manually for testing.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

export async function POST(req: Request) {
  // Auth gate.
  const authHeader = req.headers.get("authorization") ?? "";
  const internalToken = process.env.SIGMA_INTERNAL_TOKEN;
  const internalAuthed =
    !!internalToken &&
    authHeader.toLowerCase() === `bearer ${internalToken.toLowerCase()}`;
  if (!internalAuthed) {
    const me = await getCurrentUser();
    if (!me || !isAdminUser(me)) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
  }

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
