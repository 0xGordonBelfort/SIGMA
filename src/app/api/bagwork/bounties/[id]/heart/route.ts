import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveEarnCredits } from "@/lib/diamonds/credit";

export const dynamic = "force-dynamic";

const HEART_COOLDOWN_MS = 60 * 60 * 1000; // one heart per user per bounty per hour

// POST /api/bagwork/bounties/[id]/heart — heart a bounty. Durable 1/hour
// cooldown (latest BountyHeart row, so it survives restarts, unlike the
// in-memory rateLimit). Each heart atomically bumps Bounty.heartCount and
// mints 1 green diamond to the POSTER **and** 1 to the HEARTER (the Live
// Room engagement loop — User.greenDiamonds is the real balance the Vault
// spends; self-hearts are blocked and the hourly wall bounds farming).
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const bounty = await prisma.bounty.findUnique({
    where: { id },
    select: { id: true, posterUserId: true },
  });
  if (!bounty) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (bounty.posterUserId === user.id) {
    // No self-farming: hearting your own bounty would mint yourself diamonds.
    return NextResponse.json({ error: "OWN_BOUNTY" }, { status: 403 });
  }

  // The per-bounty cooldown below bounds hearts on ONE bounty, but each
  // heart mints REAL greenDiamonds (the Vault + auction currency) to both
  // parties — so hearting many different bounties was unbounded. Two
  // colluding accounts could create bounties at the 15-per-10-min cap and
  // cross-heart every id, minting thousands of diamonds an hour. This is the
  // missing PER-USER ceiling on diamond-minting hearts.
  const mintGate = rateLimit(`bagwork:heart:${user.id}`, {
    max: 60,
    windowMs: 60 * 60 * 1000,
  });
  if (!mintGate.ok) return rateLimited(mintGate.retryAfterMs);

  const last = await prisma.bountyHeart.findFirst({
    where: { bountyId: id, userId: user.id },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (last) {
    const elapsed = Date.now() - last.createdAt.getTime();
    if (elapsed < HEART_COOLDOWN_MS) {
      return NextResponse.json(
        {
          error: "HEART_COOLDOWN",
          message: "One heart per hour — come back soon.",
          retryAfterMs: HEART_COOLDOWN_MS - elapsed,
        },
        { status: 429 }
      );
    }
  }

  try {
    // hourBucket + @@unique makes the cooldown race-proof: N concurrent
    // requests all hit the same bucket, exactly one insert wins, the rest
    // fail P2002 and the whole transaction (heart + count + diamond mint)
    // rolls back — no double-minted diamonds.
    const hourBucket = Math.floor(Date.now() / HEART_COOLDOWN_MS);
    // EARN-time 2× multiplier (org badge tiers, subscriptionPerks) —
    // resolved BEFORE the atomic write via the shared credit helper so
    // the doubled amount rides the same race-proof transaction. Never
    // retroactive: the credited value is final at mint time.
    const [posterCredit, hearterCredit] = await resolveEarnCredits([
      { userId: bounty.posterUserId, amount: 1 },
      { userId: user.id, amount: 1 },
    ]);
    const [, updated] = await prisma.$transaction([
      prisma.bountyHeart.create({ data: { bountyId: id, userId: user.id, hourBucket } }),
      prisma.bounty.update({
        where: { id },
        data: { heartCount: { increment: 1 } },
        select: { heartCount: true },
      }),
      // Both sides of the interaction earn: 1 diamond (×multiplier) to
      // the creator…
      prisma.user.update({
        where: { id: bounty.posterUserId },
        data: { greenDiamonds: { increment: posterCredit.credited } },
      }),
      // …and 1 diamond (×multiplier) to the hearter (self-hearts are
      // blocked above).
      prisma.user.update({
        where: { id: user.id },
        data: { greenDiamonds: { increment: hearterCredit.credited } },
      }),
    ]);
    return NextResponse.json({ ok: true, hearts: updated.heartCount });
  } catch (err) {
    // P2002 = unique(bountyId,userId,hourBucket) — a concurrent heart won.
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002") {
      return NextResponse.json(
        { error: "HEART_COOLDOWN", message: "One heart per hour — come back soon." },
        { status: 429 }
      );
    }
    console.error("[bagwork/heart] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
