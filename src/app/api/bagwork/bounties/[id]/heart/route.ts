import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveEarnCredits } from "@/lib/diamonds/credit";

export const dynamic = "force-dynamic";

const HEART_COOLDOWN_MS = 60 * 60 * 1000; // one heart per user per bounty per hour

// Cross-bounty ceiling on diamond-minting hearts, per user.
const MINT_WINDOW_MS = 60 * 60 * 1000;
const MINT_MAX_PER_WINDOW = 60;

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
  // cross-heart every id, minting thousands of diamonds an hour.
  //
  // This in-memory gate is a cheap first pass that sheds a flood before it
  // reaches Postgres — it is NOT the ceiling. rateLimit's Map is per-process
  // and resets on cold start, which on a multi-instance deploy multiplies the
  // effective cap by the instance count. The authoritative ceiling is the
  // durable BountyHeart count inside the locked transaction below (hearts are
  // persisted rows, so they can be counted — the same reason /api/clips uses
  // a DB count instead of the Map). Keep both.
  const mintGate = await rateLimit(`bagwork:heart:${user.id}`, {
    max: MINT_MAX_PER_WINDOW,
    windowMs: MINT_WINDOW_MS,
  });
  if (!mintGate.ok) return rateLimited(mintGate.retryAfterMs);

  // Friendly rolling pre-check — short-circuits the common "tapped twice"
  // case before any write work. The authoritative one runs under the lock.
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

  type Outcome =
    | { ok: true; hearts: number }
    | { ok: false; code: "HEART_COOLDOWN"; retryAfterMs: number }
    | { ok: false; code: "MINT_CEILING"; retryAfterMs: number };

  try {
    // EARN-time 2× multiplier (org badge tiers, subscriptionPerks) —
    // resolved BEFORE the atomic write via the shared credit helper so
    // the doubled amount rides the same race-proof transaction. Never
    // retroactive: the credited value is final at mint time.
    const [posterCredit, hearterCredit] = await resolveEarnCredits([
      { userId: bounty.posterUserId, amount: 1 },
      { userId: user.id, amount: 1 },
    ]);

    const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      // Both gates below are read-then-write, so they are only as good as
      // the serialization around them. Locking on the HEARTER makes every
      // one of this user's in-flight hearts queue up, so each read observes
      // every committed sibling.
      //
      // pg_advisory_XACT_lock, not the session variant: DATABASE_URL points
      // at PgBouncer in transaction-pooling mode (:6543), where a session
      // lock would be taken on a connection that is handed to someone else
      // at COMMIT. Same reasoning as the callout cooldown — but namespaced,
      // so hearting doesn't queue behind that route's bare hashtext(userId).
      const lockKey = `bagwork:heart:${user.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      // Durable cross-bounty ceiling — the real one. Ascending + capped at
      // the limit, so row 0 is the heart that has to age out before the
      // next mint is allowed.
      const minted = await tx.bountyHeart.findMany({
        where: {
          userId: user.id,
          createdAt: { gt: new Date(Date.now() - MINT_WINDOW_MS) },
        },
        orderBy: { createdAt: "asc" },
        take: MINT_MAX_PER_WINDOW,
        select: { createdAt: true },
      });
      if (minted.length >= MINT_MAX_PER_WINDOW) {
        return {
          ok: false,
          code: "MINT_CEILING",
          retryAfterMs: Math.max(
            0,
            MINT_WINDOW_MS - (Date.now() - minted[0].createdAt.getTime())
          ),
        };
      }

      // Authoritative rolling cooldown. The @@unique on hourBucket catches
      // same-bucket races, but hourBucket is a fixed wall-clock slot, not a
      // rolling window: two hearts straddling a boundary get DIFFERENT keys
      // and BOTH inserts would succeed, double-minting. The rolling check
      // under the lock is what actually enforces "one per hour"; the unique
      // key stays as the in-DB backstop.
      const recent = await tx.bountyHeart.findFirst({
        where: { bountyId: id, userId: user.id },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      if (recent) {
        const elapsed = Date.now() - recent.createdAt.getTime();
        if (elapsed < HEART_COOLDOWN_MS) {
          return {
            ok: false,
            code: "HEART_COOLDOWN",
            retryAfterMs: HEART_COOLDOWN_MS - elapsed,
          };
        }
      }

      const hourBucket = Math.floor(Date.now() / HEART_COOLDOWN_MS);
      await tx.bountyHeart.create({
        data: { bountyId: id, userId: user.id, hourBucket },
      });
      const updated = await tx.bounty.update({
        where: { id },
        data: { heartCount: { increment: 1 } },
        select: { heartCount: true },
      });
      // Both sides of the interaction earn: 1 diamond (×multiplier) to
      // the creator…
      await tx.user.update({
        where: { id: bounty.posterUserId },
        data: { greenDiamonds: { increment: posterCredit.credited } },
      });
      // …and 1 diamond (×multiplier) to the hearter (self-hearts are
      // blocked above).
      await tx.user.update({
        where: { id: user.id },
        data: { greenDiamonds: { increment: hearterCredit.credited } },
      });
      return { ok: true, hearts: updated.heartCount };
    });

    if (!outcome.ok) {
      if (outcome.code === "MINT_CEILING") {
        return rateLimited(outcome.retryAfterMs);
      }
      return NextResponse.json(
        {
          error: "HEART_COOLDOWN",
          message: "One heart per hour — come back soon.",
          retryAfterMs: outcome.retryAfterMs,
        },
        { status: 429 }
      );
    }
    return NextResponse.json({ ok: true, hearts: outcome.hearts });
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
