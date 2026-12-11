// GET /api/users/[username]/referral — the user's REFERRAL ADDRESS, for the
// profile hover card (D10, founder 2026-12-11: "Referral address must appear
// in the profile hover card").
//
// WHAT "REFERRAL ADDRESS" IS. The referral program identifies a referrer by
// a LINK: `${app origin}/signup?ref=<referralCode>` (src/lib/appOrigin.ts
// referralLink). It is what the nav, Settings' share card, /referrals and the
// wallet panel's Referrals tab hand out, and the founder's own word for it is
// "the referral address" — the wallet panel's copyable link pill
// (PortfolioPanel, 2026-10-13: "The referral ADDRESS is not the referrals
// BUTTON"). A code typed at checkout and the on-chain payout wallet are both
// resolved FROM that link server-side; neither is the thing a person shares.
//
// THE SAME GATE AS EVERY OTHER SITE THAT ISSUES THE LINK: only a holder of
// the $18 Matrix subscription or a $9 Δ seat has one (hasReferralProgramAccess
// — src/lib/referral.ts), because only they can be paid on it. Anyone else
// answers `referralUrl: null` and the card shows no chip — a link that would
// never pay is not offered.
//
// Signed-in only (the card lives inside the app) and rate-limited per viewer,
// so it cannot be swept to list every entitled user's code.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { referralLink } from "@/lib/appOrigin";
import { hasReferralProgramAccess } from "@/lib/referral";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const LIMIT = { max: 60, windowMs: 60_000 };

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const viewer = await getCurrentUser();
  if (!viewer) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = rateLimit(`referral-link:${viewer.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { username } = await params;
  const user = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true, referralCode: true },
  });
  if (!user) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // Fails closed: the gate answers false on a badge-layer failure, and a
  // missing code (an account from before codes) has no link to give.
  const access = await hasReferralProgramAccess(user.id);
  const referralUrl =
    access && user.referralCode ? await referralLink(user.referralCode) : null;

  return NextResponse.json(
    { referralUrl },
    { headers: { "cache-control": "private, max-age=60" } }
  );
}
