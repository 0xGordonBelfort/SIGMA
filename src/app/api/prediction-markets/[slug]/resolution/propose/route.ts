// POST /api/prediction-markets/[slug]/resolution/propose
//
// Propose the outcome of a market that no automated source can decide. This
// is the ONLY manual entry point into resolution, and it is deliberately
// narrow — see canPropose in lib/predictions/oracle/policy.
//
// ⚠️ THE CREATOR CANNOT SIMPLY DECIDE, AND THAT IS THE POINT.
//   AUTOMATED       — refused outright. A feed decides; nobody proposes a
//                     side. Moderation may propose a VOID (with a window)
//                     once the resolver has stalled past AUTOMATED_STALL_MS.
//   BONDED_CREATOR  — the creator may propose, but only against a bond that
//                     is slashed if the call is overturned.
//   DISPUTE_ONLY    — moderation proposes, and the window plus arbitration is
//                     the protection. The creator is refused here BECAUSE no
//                     bond exists to take off them.
//
// A proposal never pays anybody. It opens the challenge window; settlement
// only unlocks when the market reaches FINAL.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  RESOLUTION_SELECT,
  canUserPropose,
  proposeOutcome,
  requiredBondFor,
  sourceFor,
} from "@/lib/predictions/oracle/service";
import { bondUsdFor } from "@/lib/predictions/oracle/usd";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  /** Binary stays binary — a proposal names YES or NO, or argues the market
   *  should void. It never introduces a third outcome. */
  side: z.enum(["YES", "NO"]).nullable().optional(),
  isVoid: z.boolean().default(false),
  /** Required: the proposal is published to every viewer, and "because I said
   *  so" is not a resolution source. */
  source: z.string().trim().min(3).max(300),
  evidence: z.string().trim().max(2000).optional(),
  /** BONDED_CREATOR: the creator confirms they are staking the bond. The
   *  figure itself is computed server-side from the pot — never taken from
   *  the client, which would let a proposer set their own stake to zero. */
  postBond: z.boolean().default(false),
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

  const limit = await rateLimit(`resolution:propose:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  if (!body.isVoid && !body.side) {
    return NextResponse.json(
      { error: "NO_OUTCOME", message: "Name YES or NO, or propose a void." },
      { status: 400 }
    );
  }
  if (body.isVoid && body.side) {
    return NextResponse.json(
      { error: "AMBIGUOUS", message: "A proposal is either an outcome or a void, not both." },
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

  const source = sourceFor(market);
  const isAdmin = isAdminUser(user);
  const isCreator = market.createdById === user.id;

  // The bond is computed from the pot, never accepted from the request.
  const bondRaw = source === "BONDED_CREATOR" && isCreator && body.postBond
    ? requiredBondFor(market)
    : null;

  const permitted = await canUserPropose({
    market,
    userId: user.id,
    isAdmin,
    bondRaw,
    isVoid: body.isVoid,
  });
  if (!permitted.ok) {
    // 403 for "not you", 409 for "nobody, by design" — an AUTOMATED market
    // refusing every proposer is a state, not a permission problem.
    const status = permitted.code === "AUTOMATED_ONLY" ? 409 : 403;
    return NextResponse.json(
      { error: permitted.code, message: permitted.message, oracleSource: source },
      { status }
    );
  }

  // A bond that cannot be priced cannot be shown to the proposer in dollars,
  // and staking money against a figure nobody could render is worse than
  // making them retry. Fail closed.
  let bondUsd: number | null = null;
  if (bondRaw !== null) {
    bondUsd = await bondUsdFor(market, bondRaw);
    if (bondUsd === null) {
      return NextResponse.json(
        {
          error: "BOND_UNPRICEABLE",
          message: "The bond can't be priced right now, so proposing is closed for a moment. Try again shortly.",
        },
        { status: 503 }
      );
    }
  }

  const result = await proposeOutcome({
    market,
    side: body.side ?? null,
    isVoid: body.isVoid,
    proposedById: user.id,
    source: body.source,
    evidence: body.evidence ?? "",
    bondRaw,
    // A manual proposal on an AUTOMATED market (the stall void) is a human
    // call, so it gets a dispute window like every other human call — never
    // the instant-FINAL path reserved for an exact feed reading.
    forceWindow: source === "AUTOMATED",
  });
  if (!result.ok) {
    const status = result.code === "TOO_EARLY" ? 425 : 409;
    return NextResponse.json({ error: result.code, message: result.message }, { status });
  }

  return NextResponse.json({
    ok: true,
    state: result.state,
    disputeWindowEndsAt: result.disputeWindowEndsAt,
    bondUsd,
    // Said plainly at the moment of staking, not buried in a tooltip.
    note:
      bondRaw !== null
        ? "Your bond is staked on this call. It comes back if the call stands, and is slashed if a challenge is upheld."
        : "The challenge window is open. Payouts unlock when it closes without a challenge.",
  });
}
