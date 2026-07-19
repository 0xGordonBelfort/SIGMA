// Cron: subscription renewal lifecycle — PERK-ONLY lapse.
//
// ⚠️ RE-ENABLED 2026-07-18 (badge-billing phase 1) with new semantics:
// the $18 tier came back as the GREEN_MATRIX cosmetic badge, so lapse
// handling is PERK-ONLY — an expired badge subscription loses the badge
// (and an org loses gold/Δ + the 2x multiplier), it NEVER freezes the
// account. `User.frozenAt` is the retired ACCESS-era access-gate relic:
// this cron no longer sets it for anyone, and ACCESS rows are simply not
// scanned (their freeze logic is retired with the login wall — the app
// is free to enter, so nobody may lose platform access over billing).
//
// Runs three passes on every invocation:
//
//   PASS A — T-24h prompt (SOLANA Matrix subs)
//     For every ACTIVE / GRACE_PERIOD GREEN_MATRIX sub paid via SOLANA
//     whose currentPeriodEnd is between now and now+24h AND that hasn't
//     been prompted for this period yet, send a
//     SUBSCRIPTION_RENEWAL_DUE notification and stamp renewalPromptedAt
//     so we don't re-fire. USDC has no auto-renew — this prompt is the
//     user's cue to pay the next month manually. STRIPE subs are
//     deliberately excluded: Stripe auto-charges and runs its own
//     dunning, so a "renewal due" nudge would be noise.
//
//   PASS B — T-0 grace rollover (GREEN_MATRIX, both methods)
//     For every GREEN_MATRIX sub whose currentPeriodEnd has elapsed,
//     move ACTIVE → GRACE_PERIOD with gracePeriodEndsAt = now + 24h.
//     The badge honors GRACE_PERIOD (badges.ts), so the subscriber
//     keeps the seal for one catch-up day; the freeze-overdue cron
//     then flips expired grace windows to PAST_DUE (perk-only — the
//     badge dies, nothing else happens). A USDC payment during grace
//     extends the sub via /api/subscriptions/solana/create; a Stripe
//     invoice.paid webhook re-activates it and rolls the period.
//
//   PASS C — USDC-paid Organizations (no Stripe subscription id)
//     Stripe-billed orgs get their status from webhooks; USDC orgs had
//     NO lapse path at all — once ACTIVE they stayed ACTIVE forever.
//     For orgs without a stripeSubscriptionId:
//       • ACTIVE + currentPeriodEnd elapsed → PAST_DUE (gold check, Δ
//         seats and the 2x multiplier all key on status ACTIVE, so the
//         org perks die here) + a SUBSCRIPTION_RENEWAL_DUE notification
//         to the owner. The recomputed price ($99 + $9 × ACTIVE seats)
//         is logged in the cron summary — the Notification model has no
//         payload column to carry it (schema change out of scope).
//       • PAST_DUE + currentPeriodEnd more than 7 days past → CANCELED
//         (terminal bookkeeping; perks already died at PAST_DUE). A
//         USDC re-payment through the org checkout flips the org back
//         to ACTIVE at any point.
//
// Recommended schedule: hourly (registered in vercel.json).
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron invokes GET with the latter), admin-user fallback for
// manual runs.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { runCreatorSubLifecycle } from "@/lib/creatorSubs";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
/** How long a USDC org may sit PAST_DUE before the row goes CANCELED. */
const ORG_PAST_DUE_GRACE_MS = 7 * ONE_DAY_MS;
/** Org pricing — mirrors the org checkout routes ($99 base + $9/seat). */
const ORG_BASE_USD = 99;
const ORG_SEAT_USD = 9;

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

async function runRenewals() {
  const now = new Date();
  const tPlus24h = new Date(now.getTime() + ONE_DAY_MS);

  /* ─── PASS A — T-24h prompt for manual-pay (SOLANA) Matrix subs ─── */
  const upcoming = await prisma.subscription.findMany({
    where: {
      kind: "GREEN_MATRIX",
      method: "SOLANA",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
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

  /* ─── PASS B — roll lapsed Matrix subs into the 24h grace window ──
   * PERK-ONLY: status moves, User.frozenAt is never touched. The badge
   * survives GRACE_PERIOD by design (one catch-up day); freeze-overdue
   * flips expired grace windows to PAST_DUE, which is what actually
   * removes the badge. */
  const overdue = await prisma.subscription.findMany({
    where: {
      kind: "GREEN_MATRIX",
      status: "ACTIVE",
      currentPeriodEnd: { lte: now },
    },
    select: { id: true },
    take: 500,
  });

  let graced = 0;
  for (const sub of overdue) {
    try {
      await prisma.subscription.update({
        where: { id: sub.id },
        data: {
          status: "GRACE_PERIOD",
          gracePeriodEndsAt: new Date(now.getTime() + ONE_DAY_MS),
        },
      });
      graced++;
    } catch (e) {
      console.error(
        "[renewals] grace rollover failed for sub",
        sub.id,
        (e as Error).message
      );
    }
  }

  /* ─── PASS C — USDC-paid orgs (no Stripe subscription id) ───────── */
  // C1: ACTIVE orgs whose paid period elapsed → PAST_DUE + owner nudge.
  const lapsedOrgs = await prisma.organization.findMany({
    where: {
      stripeSubscriptionId: null,
      status: "ACTIVE",
      currentPeriodEnd: { not: null, lte: now },
    },
    select: {
      id: true,
      slug: true,
      ownerId: true,
      _count: { select: { members: { where: { status: "ACTIVE" } } } },
    },
    take: 500,
  });

  let orgsPastDue = 0;
  const orgRenewalQuotes: { slug: string; seats: number; usd: number }[] = [];
  for (const org of lapsedOrgs) {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: org.id },
          data: { status: "PAST_DUE" },
        });
        await tx.notification.create({
          data: {
            recipientId: org.ownerId,
            actorId: org.ownerId,
            type: "SUBSCRIPTION_RENEWAL_DUE",
          },
        });
      });
      const seats = org._count.members;
      orgRenewalQuotes.push({
        slug: org.slug,
        seats,
        usd: ORG_BASE_USD + seats * ORG_SEAT_USD,
      });
      orgsPastDue++;
    } catch (e) {
      console.error(
        "[renewals] org lapse failed for org",
        org.id,
        (e as Error).message
      );
    }
  }
  if (orgRenewalQuotes.length) {
    // The renewal amount can't ride on the Notification row (no payload
    // column) — log it so ops can see what each lapsed org owes.
    console.log("[renewals] USDC org renewal quotes:", orgRenewalQuotes);
  }

  // C2: PAST_DUE orgs more than 7 days past their period end → CANCELED.
  const expiredOrgs = await prisma.organization.updateMany({
    where: {
      stripeSubscriptionId: null,
      status: "PAST_DUE",
      currentPeriodEnd: {
        not: null,
        lte: new Date(now.getTime() - ORG_PAST_DUE_GRACE_MS),
      },
    },
    data: { status: "CANCELED" },
  });

  /* ─── PASS D — creator subscriptions (phase 3) ──────────────────
   * Perk-only, driven from currentPeriodEnd alone: ACTIVE→GRACE at
   * period end (+ one renewal notification; the transition is the
   * dedupe), GRACE→PAST_DUE at +24h. Probe-gated no-op pre-migration.
   * See runCreatorSubLifecycle. */
  const creatorSubs = await runCreatorSubLifecycle();

  return NextResponse.json({
    ok: true,
    promptScanned: upcoming.length,
    prompted,
    overdueScanned: overdue.length,
    graced,
    orgsPastDue,
    orgRenewalQuotes,
    orgsCanceled: expiredOrgs.count,
    creatorSubsGraced: creatorSubs.graced,
    creatorSubsLapsed: creatorSubs.lapsed,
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
