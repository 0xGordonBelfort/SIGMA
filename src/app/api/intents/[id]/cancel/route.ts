import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { abandonIntent } from "@/lib/execution/settlement";

// POST /api/intents/[id]/cancel — give the money back when the user walks away.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS ROUTE HAS TO EXIST
// ══════════════════════════════════════════════════════════════════════════
// Asking for a price already spends it. POST /api/intents/quote builds the
// transaction and performs an atomic USER_AVAILABLE -> USER_LOCKED transfer
// BEFORE it returns, so the moment a user sees a number their balance has
// already dropped.
//
// Until now the only ways back were:
//   1. broadcasting and having it rejected (submit/route.ts, BROADCAST_REJECTED)
//   2. the 90-second quote TTL — and even then, only once the Node sidecar's
//      sweeper next ticks
//
// So a user who opened the signing modal and closed it watched their balance
// sit committed for up to a minute and a half, with nothing on screen able to
// explain it and no action able to fix it. That is fine for a deliberate
// confirm step and unacceptable for a one-tap Quick Buy, where dismissing a
// wallet prompt is the single most likely thing a user does.
//
// ── WHAT THIS IS NOT ──
// It cannot cancel a broadcast transaction. Once bytes are on a chain nothing
// here can recall them, which is why it only accepts an intent still in
// SIGNING — the state that means "locked, never broadcast". Anything else is
// refused rather than pretended.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "You need to be signed in." }, { status: 401 });
  }
  const { id } = await params;

  const intent = await prisma.crossChainIntent.findUnique({ where: { id } });
  if (!intent) {
    return NextResponse.json({ error: "NOT_FOUND", detail: "That order doesn't exist, or isn't yours." }, { status: 404 });
  }

  // Ownership is checked before anything else is revealed. Returning a state or
  // an amount for someone else's intent would leak their activity to anyone who
  // can guess an id.
  if (intent.userId !== user.id) {
    return NextResponse.json({ error: "NOT_FOUND", detail: "That order doesn't exist, or isn't yours." }, { status: 404 });
  }

  // ── ALREADY RELEASED IS A SUCCESS, NOT AN ERROR ──
  // A user who dismisses the modal at second 89 races the TTL sweeper. Both
  // paths release the same lock, so the second one to arrive should report the
  // outcome the user cares about — the money is back — rather than a failure
  // that would send a UI into an error state over a race it cannot avoid.
  if (intent.state !== "SIGNING") {
    const released = ["EXPIRED", "FAILED", "REFUNDED"].includes(intent.state);
    return NextResponse.json(
      {
        cancelled: false,
        alreadyResolved: true,
        state: intent.state,
        detail: released
          ? "That order was already released — your balance is not committed."
          : "That order has already been submitted and cannot be cancelled. " +
            "Once a transaction is broadcast it cannot be recalled.",
      },
      { status: released ? 200 : 409 }
    );
  }

  // Releases the lock AND moves the row out of SIGNING in one guarded
  // transaction. Doing it in that order matters: an earlier version of the
  // expiry path wrote the state first, which took the row out of the only state
  // the sweeper selects and stranded the funds with no code path able to return
  // them (see submit/route.ts:93).
  const res = await abandonIntent(intent, ["SIGNING"], "EXPIRED", "USER_CANCELLED");

  // ── THE SIGNED TRANSACTION IS STILL LANDABLE ──
  // Saying "cancelled" here would be false in the one way that costs money:
  // the user holds bytes that any public RPC will still accept, so releasing
  // the lock now would let the trade execute AND return the dollars. The lock
  // stays; the sweeper frees it the moment the blockhash dies. Reported
  // honestly rather than as a success, and NOT as an error — nothing is wrong,
  // the money is simply not free yet.
  if (!res.ok && res.reason === "STILL_LANDABLE") {
    return NextResponse.json(
      {
        cancelled: false,
        alreadyResolved: false,
        pending: true,
        detail:
          "This order can't be cancelled yet — the transaction you signed can " +
          "still go through for about another minute. Your balance is released " +
          "automatically as soon as it can't.",
      },
      { status: 200 }
    );
  }

  if (!res.ok) {
    // Lost the race to another writer — the sweeper or a concurrent submit.
    // Whoever won also released the lock, so this is still the right answer.
    return NextResponse.json(
      {
        cancelled: false,
        alreadyResolved: true,
        detail: "That order was already resolved — your balance is not committed.",
      },
      { status: 200 }
    );
  }

  return NextResponse.json({
    cancelled: true,
    detail: "Order cancelled and your balance released.",
  });
}
