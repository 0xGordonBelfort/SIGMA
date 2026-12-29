import { NextResponse } from "next/server";
import type { IntentState } from "@prisma/client";
import { Connection } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { bringUpToDate, sweepIntent, type SweepOutcome } from "@/lib/execution/advanceIntent";
import { chainHead } from "@/lib/execution/landedScan";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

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
// A user who opens the signing prompt and closes it — the single most likely
// thing anybody does with one — wants it back. The bytes they were shown can
// still land for about a minute, so that long it stays reserved; asked again
// after that, this route proves on chain that nothing went out and frees it
// (sweepIntent). It does not wait for a sidecar's round.
//
// ── WHAT THIS IS NOT ──
// It cannot cancel a broadcast transaction. Once bytes are on a chain nothing
// here can recall them, which is why it only accepts an intent still in
// SIGNING — the state that means "locked, never broadcast". Anything else is
// refused rather than pretended.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The answer for an order that no longer waits for a signature.
 *
 * ── ALREADY RELEASED IS A SUCCESS, NOT AN ERROR ──
 * A user who dismisses the modal at second 89 races the TTL sweeper. Both
 * paths release the same lock, so the second one to arrive should report the
 * outcome the user cares about — the money is back — rather than a failure
 * that would send a UI into an error state over a race it cannot avoid.
 */
function resolved(state: IntentState) {
  const released = ["EXPIRED", "FAILED", "REFUNDED"].includes(state);
  return NextResponse.json(
    {
      cancelled: false,
      alreadyResolved: true,
      state,
      detail: released
        ? "That order was already released — your balance is not committed."
        : "That order has already been submitted and cannot be cancelled. " +
          "Once a transaction is broadcast it cannot be recalled.",
    },
    { status: released ? 200 : 409 }
  );
}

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

  if (intent.state !== "SIGNING") return resolved(intent.state);

  // Closes the row and gives the dollars back in one transaction, and only once
  // the chain is past the last block the signed bytes could be in and shows no
  // trace of them. An endpoint that cannot answer is not a yes.
  const connection = new Connection(mainnetRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true, // asked again anyway, and somebody is waiting
  });
  let outcome: SweepOutcome;
  try {
    const head = await chainHead(connection);
    outcome = await sweepIntent(intent, connection, head, {
      state: "EXPIRED",
      failureCode: "USER_CANCELLED",
    });
  } catch (e) {
    console.warn(`[intents] ${id}: could not check whether it can be cancelled yet:`, e);
    outcome = "unknown";
  }

  switch (outcome) {
    case "released":
      return NextResponse.json({
        cancelled: true,
        detail: "Order cancelled and your balance released.",
      });

    // ── THE SIGNED TRANSACTION IS STILL LANDABLE ──
    // Saying "cancelled" here would be false in the one way that costs money:
    // the user holds bytes that any public RPC will still accept, so releasing
    // the lock now would let the trade execute AND return the dollars. Reported
    // honestly rather than as a success, and NOT as an error — nothing is
    // wrong, the money is simply not free yet.
    case "still-landable":
    case "unknown":
      return NextResponse.json({
        cancelled: false,
        alreadyResolved: false,
        pending: true,
        detail:
          "This order can't be cancelled yet — the transaction you signed can " +
          "still go through for about another minute. Your balance is released " +
          "automatically as soon as it can't.",
      });

    // It went out after all, or another request got to it first. What the chain
    // shows is booked, and the answer is what the row says then.
    case "recovered":
    case "closed": {
      try {
        const sent = await prisma.crossChainIntent.findUnique({ where: { id } });
        if (sent) await bringUpToDate(sent, connection);
      } catch (e) {
        console.warn(`[intents] ${id}: could not be brought up to date:`, e);
      }
      const now = await prisma.crossChainIntent.findUnique({ where: { id }, select: { state: true } });
      return resolved(now?.state ?? intent.state);
    }
  }
}
