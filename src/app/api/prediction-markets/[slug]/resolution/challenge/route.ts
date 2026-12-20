// POST /api/prediction-markets/[slug]/resolution/challenge
//
// Challenge a proposed outcome by posting a bond. A challenge FREEZES
// settlement: the market moves to DISPUTED and no payout may be recorded
// until arbitration rules.
//
// ── WHY A BOND ──
// Without one a challenge is a free option and every losing bettor files one
// the moment they lose. The bond is a share of the pot (default 10%), it comes
// back with a reward if the challenger is right, and it is forfeited if they
// are wrong.
//
// ── BINARY STAYS BINARY ──
// A challenge argues the CALL, never a third outcome. It either names the
// other side or argues the market should void — enforced here and again by
// MarketDispute_claim_is_binary_ck at the database.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { RESOLUTION_SELECT, requiredBondFor } from "@/lib/predictions/oracle/service";
import { bondUsdFor } from "@/lib/predictions/oracle/usd";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  claimsSide: z.enum(["YES", "NO"]).nullable().optional(),
  claimsVoid: z.boolean().default(false),
  /** A challenge that says nothing gives arbitration nothing to rule on. */
  reason: z.string().trim().min(10).max(2000),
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
  const { slug } = await params;

  const limit = await rateLimit(`resolution:challenge:${user.id}`, {
    max: 20,
    windowMs: 60 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const claimsVoid = body.claimsVoid;
  const claimsSide = claimsVoid ? null : body.claimsSide ?? null;
  if (!claimsVoid && !claimsSide) {
    return NextResponse.json(
      { error: "NO_CLAIM", message: "Say which outcome you believe is right, or argue the market should void." },
      { status: 400 }
    );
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

  // ── The window must genuinely be open ──
  if (market.resolutionState !== "PROPOSED") {
    return NextResponse.json(
      {
        error: "NOT_CHALLENGEABLE",
        message:
          market.resolutionState === "FINAL"
            ? "This market is already settled."
            : `This market's outcome is ${market.resolutionState.toLowerCase()} and cannot be challenged right now.`,
      },
      { status: 409 }
    );
  }
  const endsAt = market.disputeWindowEndsAt;
  if (!endsAt || Date.now() >= endsAt.getTime()) {
    return NextResponse.json(
      { error: "WINDOW_CLOSED", message: "The challenge window for this market has closed." },
      { status: 409 }
    );
  }

  // A challenge that agrees with the proposal is not a challenge.
  const proposedIsVoid = market.proposedVoid;
  if (claimsVoid === proposedIsVoid && claimsSide === market.proposedSide) {
    return NextResponse.json(
      { error: "NO_DISAGREEMENT", message: "That is the outcome already proposed." },
      { status: 400 }
    );
  }

  // The proposer cannot challenge their own call — they would be staking a
  // second bond to argue with themselves, and on BONDED_CREATOR markets
  // that is a route to reclaiming a slashed bond.
  if (market.proposedById && market.proposedById === user.id) {
    return NextResponse.json(
      { error: "SELF_CHALLENGE", message: "You proposed this outcome. You can't challenge it." },
      { status: 409 }
    );
  }

  const bondRaw = requiredBondFor(market);
  if (bondRaw <= 0n) {
    // Enforced by MarketDispute_bond_positive_ck too; refused here with an
    // explanation rather than surfacing a constraint violation.
    return NextResponse.json(
      {
        error: "NO_POT",
        message: "This market has no pot, so there is nothing to bond against and nothing to win.",
      },
      { status: 409 }
    );
  }
  const bondUsd = await bondUsdFor(market, bondRaw);
  if (bondUsd === null) {
    return NextResponse.json(
      {
        error: "BOND_UNPRICEABLE",
        message: "The bond can't be priced right now, so challenges are closed for a moment. Try again shortly.",
      },
      { status: 503 }
    );
  }

  // ── Freeze + record, atomically ──
  //
  // The dispute row and the state flip go in ONE transaction. Split, a crash
  // between them leaves either a frozen market with no dispute to rule on, or
  // a dispute against a market that keeps paying out.
  try {
    const dispute = await prisma.$transaction(async (tx) => {
      const created = await tx.marketDispute.create({
        data: {
          marketId: market.id,
          challengerId: user.id,
          bondRaw,
          bondMicroUsd: BigInt(Math.round(bondUsd * 1e6)),
          claimsSide,
          claimsVoid,
          reason: body.reason,
          status: "OPEN",
        },
        select: { id: true, createdAt: true },
      });

      // Conditional on the state NOT having moved — a finalize running in the
      // same instant must not be overwritten, and this row is the reason the
      // gate refuses a merely-elapsed window.
      const flipped = await tx.predictionMarket.updateMany({
        where: { id: market.id, resolutionState: "PROPOSED" },
        data: { resolutionState: "DISPUTED" },
      });
      if (flipped.count === 0) {
        // Roll the dispute back with the transaction rather than leaving a
        // challenge attached to a market that finalized underneath it.
        throw new Error("STATE_MOVED");
      }
      return created;
    });

    return NextResponse.json({
      ok: true,
      disputeId: dispute.id,
      bondUsd,
      state: "DISPUTED",
      note: "Settlement is frozen while this is reviewed. Your bond comes back with a reward if the challenge is upheld, and is forfeited if it is rejected.",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "STATE_MOVED") {
      return NextResponse.json(
        { error: "STATE_MOVED", message: "This market settled while you were writing. Reload to see the outcome." },
        { status: 409 }
      );
    }
    // The partial unique index on (marketId) WHERE status = 'OPEN' — someone
    // else got their challenge in first.
    if (msg.includes("Unique constraint") || msg.includes("P2002")) {
      return NextResponse.json(
        {
          error: "ALREADY_CHALLENGED",
          message: "Someone has already challenged this outcome. Settlement is frozen while it is reviewed.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "PERSIST_FAILED", message: msg || "unknown" }, { status: 500 });
  }
}
