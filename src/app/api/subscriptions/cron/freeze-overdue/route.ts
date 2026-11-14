// Cron: expire lapsed grace windows — PERK-ONLY (the route keeps its
// historical "freeze-overdue" path because it's registered in
// vercel.json and ops docs, but it no longer freezes anyone).
//
// ⚠️ RE-ENABLED 2026-07-18 (badge-billing phase 1) with new semantics:
// scans GREEN_MATRIX badge subscriptions whose 24-hour grace window
// closed without a payment and flips them GRACE_PERIOD → PAST_DUE.
// That is the moment the Matrix badge actually disappears (badges.ts
// honors ACTIVE + GRACE_PERIOD only). NOTHING ELSE happens:
// `User.frozenAt` is the retired ACCESS-era access-gate relic — the
// app is free to enter, so a lapsed badge subscription must never cost
// platform access. This cron never sets frozenAt, and legacy ACCESS
// rows are deliberately NOT scanned (their freeze enforcement retired
// with the login wall; the frozenAt column only remains for manual
// admin moderation).
//
// Idempotent — calling it repeatedly is a no-op when there are no
// expired grace windows. A payment that lands mid-grace clears
// gracePeriodEndsAt (solana/create + stripe-webhook both do), which
// removes the row from this scan.
//
// Recommended schedule: hourly, offset from the renewals cron
// (registered in vercel.json).
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron invokes GET with the latter), admin fallback so the
// founder can run it manually for testing.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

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

async function runExpireOverdue() {
  const now = new Date();
  // Badge-tier rows whose grace window already closed. PERK-ONLY: the
  // status flip below is the entire consequence.
  const expired = await prisma.subscription.updateMany({
    where: {
      kind: "GREEN_MATRIX",
      status: "GRACE_PERIOD",
      gracePeriodEndsAt: { not: null, lte: now },
    },
    data: {
      // PAST_DUE (not EXPIRED) — it keeps GRACE_PERIOD reserved for the
      // live window and matches what the Stripe path writes for an
      // unpaid-but-not-canceled sub, so both rails lapse identically.
      status: "PAST_DUE",
      gracePeriodEndsAt: null,
    },
  });

  return NextResponse.json({
    ok: true,
    lapsed: expired.count,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runExpireOverdue();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runExpireOverdue();
}
