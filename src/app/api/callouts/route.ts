// POST /api/callouts — make a 📣 Call on a token or prediction market.
//
// Enforces the 6-hour cooldown server-side (off the user's most recent
// Callout), records the call with the called-at market cap, and awards
// the base 100 Diamond Points immediately as a CalloutReward row. The
// multiplier bonuses accrue later via the resolver cron.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  CALLOUT_COOLDOWN_MS,
  calculateCalloutReward,
} from "@/lib/launchpad/callouts";
import { fanoutCallout } from "@/lib/notifications";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { DEMO_MODE } from "@/lib/demoMode";

const Schema = z.object({
  subjectKind: z.enum(["TOKEN", "MARKET"]),
  subjectId: z.string().min(1).max(120),
  subjectName: z.string().max(160).optional(),
  // The caller's thesis, written BEFORE the call is recorded (quote-first
  // flow). Optional server-side so legacy clients keep working.
  quote: z.string().trim().max(280).optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }

  // Resolve the called-at market cap (the 1× baseline). Real indexed
  // TokenLaunch data wins; the static mock catalog only backfills in
  // DEMO_MODE (fixture mints have no TokenLaunch row) — with demo off
  // an unknown mint honestly records 0 rather than a fixture number.
  // Prediction markets don't carry an MC → 0.
  let calledAtMarketCapUsd = 0;
  if (body.subjectKind === "TOKEN") {
    const launch = await prisma.tokenLaunch
      .findUnique({
        where: { mint: body.subjectId },
        select: { marketCapUsd: true },
      })
      .catch(() => null);
    if (launch?.marketCapUsd != null) {
      calledAtMarketCapUsd = Number(launch.marketCapUsd);
    } else if (DEMO_MODE) {
      const mock = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === body.subjectId);
      calledAtMarketCapUsd = mock?.marketCapUsd ?? 0;
    }
  }

  const reward = calculateCalloutReward(1); // base reward at 1×

  type Outcome =
    | { ok: true; calloutId: string }
    | { ok: false; cooldownEndsAt: Date; remainingMs: number };

  // 6h cooldown — based on the user's most recent call (any subject).
  //
  // The cooldown read and the insert MUST be atomic. As a plain
  // check-then-write they were not: N concurrent POSTs each read "no recent
  // call" before any of them committed, so all N inserted and each minted the
  // base 100 Diamond Points — an uncapped mint for anyone willing to fire
  // parallel requests. The transaction-scoped advisory lock serializes callout
  // creation per user, so the read below is guaranteed to observe every
  // committed sibling.
  //
  // pg_advisory_XACT_lock, not the session variant: DATABASE_URL points at
  // PgBouncer in transaction-pooling mode (:6543), where a session lock would
  // be taken on a connection that is handed to someone else at COMMIT. An xact
  // lock is scoped to the transaction and released with it, which is exactly
  // the lifetime we want.
  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;

    const last = await tx.callout.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (last) {
      const elapsed = Date.now() - last.createdAt.getTime();
      if (elapsed < CALLOUT_COOLDOWN_MS) {
        return {
          ok: false,
          cooldownEndsAt: new Date(
            last.createdAt.getTime() + CALLOUT_COOLDOWN_MS
          ),
          remainingMs: CALLOUT_COOLDOWN_MS - elapsed,
        };
      }
    }

    const created = await tx.callout.create({
      data: {
        userId: user.id,
        subjectKind: body.subjectKind,
        subjectId: body.subjectId,
        subjectName: body.subjectName ?? null,
        quote: body.quote || null,
        calledAtMarketCapUsd,
        lastMultipleAwarded: 1,
        rewards: {
          create: { userId: user.id, amount: reward, multiple: 1 },
        },
      },
      select: { id: true },
    });
    return { ok: true, calloutId: created.id };
  });

  if (!outcome.ok) {
    return NextResponse.json(
      {
        error: "COOLDOWN",
        cooldownEndsAt: outcome.cooldownEndsAt.toISOString(),
        remainingMs: outcome.remainingMs,
      },
      { status: 429 }
    );
  }

  // Notify the caller's followers ("<caller> just called <subject>").
  // Fire-and-forget — a fan-out hiccup shouldn't fail the call itself.
  fanoutCallout({ callerId: user.id, calloutId: outcome.calloutId }).catch((e) => {
    console.error("[callouts] fanout failed:", e);
  });

  return NextResponse.json({ ok: true, calloutId: outcome.calloutId, reward });
}
