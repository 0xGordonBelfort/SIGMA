import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveEarnCredits } from "@/lib/diamonds/credit";

export const dynamic = "force-dynamic";

// POST /api/callouts/[id]/heart — heart a callout from the DEX drawer's
// Callouts panel. Mints 1 green diamond to the CALLER **and** 1 to the
// HEARTER, which is the founder's ask ("+1 for both the user and creator").
//
// ⚠️ THIS IS BAGWORK'S HEART ROUTE, DELIBERATELY. Same durable row, same
// advisory lock, same rolling cooldown, same cross-target mint ceiling, same
// self-heart block, same resolveEarnCredits multiplier. It mints the SAME
// currency (User.greenDiamonds — what the Vault actually spends), and a second
// heart implementation that minted it a slightly different way is how one of
// them ends up with the farming hole the other already closed. The comments
// below say WHY each guard exists rather than restating the other file.

const HEART_COOLDOWN_MS = 60 * 60 * 1000; // one heart per user per callout per hour

// Cross-callout ceiling, per user. The per-callout cooldown bounds hearts on
// ONE callout; without this, hearting many different callouts is unbounded and
// two colluding accounts can cross-heart every id they can see.
const MINT_WINDOW_MS = 60 * 60 * 1000;
const MINT_MAX_PER_WINDOW = 60;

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

  const callout = await prisma.callout.findUnique({
    where: { id },
    select: { id: true, userId: true },
  });
  if (!callout) {
    // ⚠️ ALSO THE DEMO-CALLOUT PATH. GET /api/callouts/by-mint answers fixture
    // mints from a persona cohort with synthetic ids ("demo-callout-WIF-…")
    // that match no row. Those must 404 here rather than mint anything —
    // hearting fabricated content into a real diamond balance is exactly the
    // class of bug this codebase has been clearing out.
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (callout.userId === user.id) {
    // No self-farming: hearting your own call would mint yourself diamonds.
    return NextResponse.json({ error: "OWN_CALLOUT" }, { status: 403 });
  }

  // Cheap in-memory first pass — sheds a flood before it reaches Postgres.
  // NOT the ceiling: rateLimit's Map is per-process and resets on cold start,
  // so on a multi-instance deploy it multiplies by the instance count. The
  // authoritative ceiling is the durable row count inside the lock below.
  const mintGate = await rateLimit(`callout:heart:${user.id}`, {
    max: MINT_MAX_PER_WINDOW,
    windowMs: MINT_WINDOW_MS,
  });
  if (!mintGate.ok) return rateLimited(mintGate.retryAfterMs);

  // Friendly pre-check for the common "tapped twice" case, before any write
  // work. The authoritative one runs under the lock.
  const last = await prisma.calloutHeart.findFirst({
    where: { calloutId: id, userId: user.id },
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
    // EARN-time 2× multiplier (org badge tiers / subscription perks) resolved
    // BEFORE the atomic write, so the doubled amount rides the same race-proof
    // transaction. Never retroactive: the credited value is final at mint time.
    const [callerCredit, hearterCredit] = await resolveEarnCredits([
      { userId: callout.userId, amount: 1 },
      { userId: user.id, amount: 1 },
    ]);

    const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      // Both gates below are read-then-write, so they are only as good as the
      // serialization around them. Locking on the HEARTER queues all of this
      // user's in-flight hearts, so each read observes every committed sibling.
      //
      // pg_advisory_XACT_lock, not the session variant: DATABASE_URL points at
      // PgBouncer in transaction-pooling mode (:6543), where a session lock
      // would be taken on a connection handed to someone else at COMMIT.
      // Namespaced so hearting does not queue behind the callout cooldown's
      // own bare hashtext(userId).
      const lockKey = `callout:heart:${user.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      // Durable cross-callout ceiling — the real one. Ascending and capped at
      // the limit, so row 0 is the heart that must age out before the next
      // mint is allowed.
      const minted = await tx.calloutHeart.findMany({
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

      // Authoritative ROLLING cooldown. The @@unique on hourBucket catches
      // same-bucket races, but hourBucket is a fixed wall-clock slot: two
      // hearts straddling a boundary get different keys and BOTH would insert,
      // double-minting. This check is what actually enforces one-per-hour.
      const recent = await tx.calloutHeart.findFirst({
        where: { calloutId: id, userId: user.id },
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
      await tx.calloutHeart.create({
        data: { calloutId: id, userId: user.id, hourBucket },
      });
      const updated = await tx.callout.update({
        where: { id },
        data: { heartCount: { increment: 1 } },
        select: { heartCount: true },
      });
      // Both sides earn: 1 diamond (×multiplier) to the CALLER…
      await tx.user.update({
        where: { id: callout.userId },
        data: { greenDiamonds: { increment: callerCredit.credited } },
      });
      // …and 1 to the HEARTER (self-hearts are blocked above).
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
    // P2002 = unique(calloutId,userId,hourBucket) — a concurrent heart won.
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json(
        { error: "HEART_COOLDOWN", message: "One heart per hour — come back soon." },
        { status: 429 }
      );
    }
    console.error(
      "[callouts/heart] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
