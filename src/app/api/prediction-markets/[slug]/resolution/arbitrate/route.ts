// POST /api/prediction-markets/[slug]/resolution/arbitrate
//
// Rule on an open challenge. This is the layer the user asked for as "a bonded
// third party, a council, or a challenge-response game" — what ships here is
// the first of those, and it is deliberately the smallest honest version:
//
//   ARBITRATION AUTHORITY IS MODERATION (isAdminUser). Not the creator, and
//   not the challenger. A council or a staked jury is a governance design with
//   its own economics — who sits on it, what they stake, how they are picked —
//   and inventing that here would be worse than shipping a named, auditable
//   authority and saying so. Every ruling records WHO ruled and WHY, so
//   replacing this authority later is a change of who may call this route,
//   not a rewrite of the dispute layer.
//
// A ruling does three things atomically: settles the dispute row (paying,
// returning or forfeiting the bond), sets the market's final outcome, and
// moves it to FINAL so settlement unlocks.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { RESOLUTION_SELECT, settlePaperBets } from "@/lib/predictions/oracle/service";
import { disputeSettlement } from "@/lib/predictions/oracle/policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  disputeId: z.string().min(1),
  /** UPHELD  — the challenger was right; the proposed outcome is overturned.
   *  REJECTED — the challenger was wrong; the proposed outcome stands. */
  ruling: z.enum(["UPHELD", "REJECTED"]),
  /** Published on the market page. A ruling with no reasoning is not a
   *  ruling anyone can check. */
  note: z.string().trim().min(10).max(2000),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  if (!isAdminUser(user)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { slug } = await params;

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const market = await prisma.predictionMarket.findUnique({
    where: { slug },
    select: RESOLUTION_SELECT,
  });
  if (!market) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // A thesis market is a token-conviction bet — no settlement, no
  // resolution (founder 2026-10-24).
  if (market.tokenMint) {
    return NextResponse.json({ error: "THESIS_MARKET" }, { status: 400 });
  }

  const dispute = await prisma.marketDispute.findUnique({
    where: { id: body.disputeId },
    select: {
      id: true,
      marketId: true,
      status: true,
      bondRaw: true,
      claimsSide: true,
      claimsVoid: true,
      challengerId: true,
    },
  });
  if (!dispute || dispute.marketId !== market.id) {
    return NextResponse.json({ error: "DISPUTE_NOT_FOUND" }, { status: 404 });
  }
  if (dispute.status !== "OPEN") {
    return NextResponse.json(
      { error: "ALREADY_RULED", message: `This challenge is already ${dispute.status.toLowerCase()}.` },
      { status: 409 }
    );
  }

  const settle = disputeSettlement({
    status: body.ruling,
    bondRaw: dispute.bondRaw,
    proposerBondRaw: market.creatorBondRaw,
  });

  // UPHELD → the challenger's claim becomes the outcome.
  // REJECTED → the original proposal stands.
  const finalSide = body.ruling === "UPHELD" ? dispute.claimsSide : market.proposedSide;
  const finalVoid = body.ruling === "UPHELD" ? dispute.claimsVoid : market.proposedVoid;

  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      const ruled = await tx.marketDispute.updateMany({
        // Guarded on OPEN so two admins ruling at once cannot both apply.
        where: { id: dispute.id, status: "OPEN" },
        data: {
          status: body.ruling,
          arbitratedById: user.id,
          arbitratedAt: now,
          rulingNote: body.note,
          payoutRaw: settle.payoutRaw,
        },
      });
      if (ruled.count === 0) throw new Error("ALREADY_RULED");

      await tx.predictionMarket.update({
        where: { id: market.id },
        data: {
          resolutionState: "FINAL",
          // CANCELLED for a void, matching the house convention (there is no
          // VOIDED status variant) — an arbitration that voids a market must
          // land it in the same state as a market voided on chain.
          status: finalVoid ? "CANCELLED" : "RESOLVED",
          resolvedAt: now,
          winningSide: finalVoid ? null : finalSide,
          voided: finalVoid,
          arbitratedById: user.id,
          arbitratedAt: now,
          arbitrationNote: body.note,
          // The proposer's bond, reduced by whatever funded the challenger's
          // reward. Kept rather than zeroed so the audit trail shows what was
          // actually staked and what survived.
          creatorBondRaw:
            market.creatorBondRaw === null
              ? null
              : market.creatorBondRaw - settle.proposerSlashedRaw,
        },
      });
      // A paper market's bets settle with the ruling (WON / LOST / REFUNDED);
      // escrow markets are skipped — the chain settles those.
      await settlePaperBets(tx, market.id, now);
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "ALREADY_RULED") {
      return NextResponse.json(
        { error: "ALREADY_RULED", message: "This challenge was ruled on while you were writing." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "PERSIST_FAILED", message: msg || "unknown" }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    ruling: body.ruling,
    // Base-unit figures deliberately not returned — see lib/predictions/oracle/usd.
    outcome: finalVoid ? "VOID" : finalSide,
    state: "FINAL",
  });
}
