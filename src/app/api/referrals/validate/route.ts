// GET /api/referrals/validate[?ref=<code-or-@handle>] — live validation
// for the purchase-time referral field on the badge checkouts
// (BadgesModal Matrix tier + org checkout).
//
// Attribution is PER-PURCHASE: the field is always editable and a buyer
// may name a different referrer on every purchase (it attaches to the
// purchased Subscription/Organization row, not the user). The signup
// Affiliate row survives purely as historical signup attribution — and
// as this endpoint's `default`, the field's prefill convenience.
//
// Responses:
//   200 { referrer: null,  default: { … } | null }   // no input — prefill data
//   200 { referrer: { … }, default: { … } | null }   // input valid
//   400 { error: "SELF_REFERRAL" }
//   404 { error: "REFERRER_NOT_FOUND" }
//   401 { error: "UNAUTHORIZED" }
//
// Auth-gated: resolveReferrer accepts @handles, and while username
// lookup is nothing a signed-in user couldn't do via search, it must
// not become an unauthenticated enumeration surface.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveReferrer } from "@/lib/referral";

const IDENTITY = {
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Prefill default — the signup referrer, when one exists. Purely a
  // convenience: the buyer can clear or replace it per purchase.
  const signup = await prisma.affiliate.findUnique({
    where: { referredId: user.id },
    include: { referrer: { select: IDENTITY } },
  });
  const fallback = signup?.referrer ?? null;

  const input = new URL(req.url).searchParams.get("ref")?.slice(0, 40) ?? "";
  if (!input.trim()) {
    return NextResponse.json({ referrer: null, default: fallback });
  }

  // Resolve WITHOUT the self-block first so self-referral gets its own
  // distinct 400 (resolveReferrer folds self into null otherwise).
  const resolved = await resolveReferrer(input);
  if (!resolved) {
    return NextResponse.json({ error: "REFERRER_NOT_FOUND" }, { status: 404 });
  }
  if (resolved.id === user.id) {
    return NextResponse.json({ error: "SELF_REFERRAL" }, { status: 400 });
  }

  return NextResponse.json({
    referrer: {
      username: resolved.username,
      displayName: resolved.displayName,
      avatarUrl: resolved.avatarUrl,
    },
    default: fallback,
  });
}
