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

  // 6h cooldown — based on the user's most recent call (any subject).
  const last = await prisma.callout.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (last) {
    const elapsed = Date.now() - last.createdAt.getTime();
    if (elapsed < CALLOUT_COOLDOWN_MS) {
      const cooldownEndsAt = new Date(
        last.createdAt.getTime() + CALLOUT_COOLDOWN_MS
      );
      return NextResponse.json(
        {
          error: "COOLDOWN",
          cooldownEndsAt: cooldownEndsAt.toISOString(),
          remainingMs: CALLOUT_COOLDOWN_MS - elapsed,
        },
        { status: 429 }
      );
    }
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
  const callout = await prisma.callout.create({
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

  // Notify the caller's followers ("<caller> just called <subject>").
  // Fire-and-forget — a fan-out hiccup shouldn't fail the call itself.
  fanoutCallout({ callerId: user.id, calloutId: callout.id }).catch((e) => {
    console.error("[callouts] fanout failed:", e);
  });

  return NextResponse.json({ ok: true, calloutId: callout.id, reward });
}
