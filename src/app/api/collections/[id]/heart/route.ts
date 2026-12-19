import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// POST /api/collections/[id]/heart — heart a collection from the Collections
// board and the /diamonds landing rails.
//
// WHY THIS FILE EXISTS: src/components/collections/useCollectionHeart.ts:123
// has been POSTing here since the Collections UI shipped, and the route did
// not exist. Every heart on a non-demo row 404'd, the optimistic +1 was rolled
// back, and the user saw "Couldn't heart". It went unnoticed because every row
// reaching /diamonds today is demo:true, and the client short-circuits those
// before the fetch (useCollectionHeart.ts:121).
//
// Structure follows /api/callouts/[id]/heart and /api/bagwork/bounties/[id]/
// heart: same durable row, same advisory lock, same rolling cooldown, same
// cross-target ceiling, same self-heart block.
//
// ⚠️ ONE DELIBERATE DIFFERENCE: THIS ROUTE MINTS NO CURRENCY.
//   The bounty and callout heart routes each mint 1 real `User.greenDiamonds`
//   (the balance the Vault spends) to both parties via resolveEarnCredits.
//   This one does not, and that is a decision, not an omission:
//   minting a third source of spendable currency is a founder economics call,
//   not a wiring detail, and it was not part of the brief that added
//   collections. The heart ledger and both counters are written here, so
//   turning the mint on later is additive — resolve the credits before the
//   transaction and add the two user.update calls, exactly as the callout
//   route does. Until then `Collection.diamonds` tracks hearts 1:1 as a
//   DISPLAY counter, which is what demoCohortCollections() already publishes
//   (demoCohort.ts:315 sets diamonds = hearts for the same reason).

const HEART_COOLDOWN_MS = 60 * 60 * 1000; // one heart per user per collection per hour

// Cross-collection ceiling, per user. The per-collection cooldown bounds
// hearts on ONE collection; without this, hearting every id on the board is
// unbounded.
const HEART_WINDOW_MS = 60 * 60 * 1000;
const HEART_MAX_PER_WINDOW = 60;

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

  const collection = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true },
  });
  if (!collection) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  // The client maps this exact code to "Can't heart your own"
  // (useCollectionHeart.ts:131).
  if (collection.createdById === user.id) {
    return NextResponse.json({ error: "OWN_COLLECTION" }, { status: 403 });
  }

  // In-memory pre-gate. Per-instance on Vercel, so it multiplies by the
  // instance count — the authoritative ceiling is the durable row count inside
  // the lock below. Same caveat the callout route documents.
  const gate = await rateLimit(`collection:heart:${user.id}`, {
    max: HEART_MAX_PER_WINDOW,
    windowMs: HEART_WINDOW_MS,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Friendly pre-check for the "tapped twice" case before any write work.
  const last = await prisma.collectionHeart.findFirst({
    where: { collectionId: id, userId: user.id },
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
    | { ok: false; code: "CEILING"; retryAfterMs: number };

  try {
    const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      // pg_advisory_XACT_lock, not the session variant: DATABASE_URL points at
      // PgBouncer in transaction-pooling mode, where a session lock would be
      // taken on a connection handed to someone else at COMMIT. Namespaced so
      // this does not queue behind another surface's bare hashtext(userId).
      const lockKey = `collection:heart:${user.id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const recentWindow = await tx.collectionHeart.findMany({
        where: {
          userId: user.id,
          createdAt: { gt: new Date(Date.now() - HEART_WINDOW_MS) },
        },
        orderBy: { createdAt: "asc" },
        take: HEART_MAX_PER_WINDOW,
        select: { createdAt: true },
      });
      if (recentWindow.length >= HEART_MAX_PER_WINDOW) {
        return {
          ok: false,
          code: "CEILING",
          retryAfterMs: Math.max(
            0,
            HEART_WINDOW_MS - (Date.now() - recentWindow[0].createdAt.getTime())
          ),
        };
      }

      // Authoritative ROLLING cooldown. The unique index on
      // (userId, collectionId, date_trunc('hour', createdAt)) catches
      // same-bucket races, but that bucket is a fixed wall-clock slot: two
      // hearts straddling a boundary get different keys and BOTH would insert.
      // This check is what actually enforces one-per-hour.
      const recent = await tx.collectionHeart.findFirst({
        where: { collectionId: id, userId: user.id },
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

      await tx.collectionHeart.create({
        data: { collectionId: id, userId: user.id },
      });
      // hearts and diamonds move together — see the header note.
      const updated = await tx.collection.update({
        where: { id },
        data: { hearts: { increment: 1 }, diamonds: { increment: 1 } },
        select: { hearts: true },
      });
      return { ok: true, hearts: updated.hearts };
    });

    if (!outcome.ok) {
      if (outcome.code === "CEILING") return rateLimited(outcome.retryAfterMs);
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
    // P2002 = the hour-bucket unique index — a concurrent heart won the race.
    // Report it as the cooldown, which is what it is from the user's side.
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json(
        {
          error: "HEART_COOLDOWN",
          message: "One heart per hour — come back soon.",
          retryAfterMs: HEART_COOLDOWN_MS,
        },
        { status: 429 }
      );
    }
    console.error(
      "[collections] heart failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ error: "HEART_FAILED" }, { status: 500 });
  }
}
