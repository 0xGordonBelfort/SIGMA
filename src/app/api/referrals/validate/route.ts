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
//   404 { error: "REFERRER_NOT_ELIGIBLE" }
//   401 { error: "UNAUTHORIZED" }
//
// ENTITLEMENT: none since 2026-12-23. Every account may refer and earn
// (src/lib/referralProgram.ts has the founder's words), so
// REFERRER_NOT_ELIGIBLE is no longer returned. What follows is the rule the
// branch was written for, and why it answers as it does if one returns: a
// resolvable user who does NOT hold the $18 Matrix
// subscription or a $9 Delta badge seat is rejected with
// REFERRER_NOT_ELIGIBLE. Accepting them would print a green "valid ✓" next
// to a code the payout writers will refuse to pay on — a UI state implying
// access the server would deny. Kept at 404 (not 400) on purpose: the
// existing checkout field reads 400 as "self-referral" and anything else as
// "invalid", so this lands as a plain invalid code with no copy changes and
// no dead control. The distinct error string is there for callers that want
// to explain WHY.
//
// The same rule is applied to the PREFILL default: a signup referrer who has
// since lapsed is not offered as a suggestion.
//
// Auth-gated: resolveReferrer accepts @handles, and while username
// lookup is nothing a signed-in user couldn't do via search, it must
// not become an unauthenticated enumeration surface.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveReferrer, getReferralProgramAccess } from "@/lib/referral";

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
    include: { referrer: { select: { id: true, ...IDENTITY } } },
  });

  const input = new URL(req.url).searchParams.get("ref")?.slice(0, 40) ?? "";

  // Resolve WITHOUT the self-block first so self-referral gets its own
  // distinct 400 (resolveReferrer folds self into null otherwise).
  const resolved = input.trim() ? await resolveReferrer(input) : null;
  if (input.trim() && !resolved) {
    return NextResponse.json({ error: "REFERRER_NOT_FOUND" }, { status: 404 });
  }
  if (resolved && resolved.id === user.id) {
    return NextResponse.json({ error: "SELF_REFERRAL" }, { status: 400 });
  }

  // ONE batched entitlement lookup covering both the prefill default and
  // the typed input — the gate is the same for both.
  const access = await getReferralProgramAccess(
    [signup?.referrer?.id, resolved?.id].filter((id): id is string =>
      Boolean(id)
    )
  );
  const signupRef = signup?.referrer;
  const fallback =
    signupRef && access.get(signupRef.id)
      ? {
          username: signupRef.username,
          displayName: signupRef.displayName,
          avatarUrl: signupRef.avatarUrl,
        }
      : null;

  if (!resolved) {
    return NextResponse.json({ referrer: null, default: fallback });
  }
  if (!access.get(resolved.id)) {
    return NextResponse.json(
      { error: "REFERRER_NOT_ELIGIBLE" },
      { status: 404 }
    );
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
