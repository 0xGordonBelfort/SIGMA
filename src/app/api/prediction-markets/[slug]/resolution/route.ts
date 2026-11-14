// GET /api/prediction-markets/[slug]/resolution
//
// Everything the market page needs to render the resolution panel: which
// oracle decides this market, what has been proposed and on what evidence,
// how long the challenge window has left, and whether the viewer may
// challenge right now.
//
// PUBLIC READ. The whole point of a dispute window is that anyone can check
// the call, so the source and the evidence are public. The viewer-specific
// bits (canChallenge) are the only signed-in additions.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import {
  RESOLUTION_SELECT,
  requiredBondFor,
  sourceFor,
  potRawFor,
} from "@/lib/predictions/oracle/service";
import { settlementGate } from "@/lib/predictions/oracle/policy";
import { bondUsdFor } from "@/lib/predictions/oracle/usd";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const viewer = await getCurrentUser();

  const market = await prisma.predictionMarket.findUnique({
    where: { slug },
    select: RESOLUTION_SELECT,
  });
  if (!market) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const disputes = await prisma.marketDispute.findMany({
    where: { marketId: market.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      claimsSide: true,
      claimsVoid: true,
      reason: true,
      bondMicroUsd: true,
      createdAt: true,
      arbitratedAt: true,
      rulingNote: true,
      challenger: { select: { username: true, avatarUrl: true } },
    },
  });
  const openCount = disputes.filter((d) => d.status === "OPEN").length;

  const now = Date.now();
  const gate = settlementGate(
    {
      resolutionState: market.resolutionState,
      disputeWindowEndsAt: market.disputeWindowEndsAt,
      openDisputes: openCount,
    },
    now
  );

  const source = sourceFor(market);
  const bondRaw = requiredBondFor(market);
  // USD figure for the challenge button. Fails CLOSED — a null here disables
  // the button rather than showing a bond with no price on it. USD-first law:
  // never a native figure, never a fabricated rate.
  const bondUsd = await bondUsdFor(market, bondRaw);

  // Eligible to challenge: signed in, the window is genuinely open, nobody
  // else already has an open challenge, and the viewer is not the proposer
  // arguing with themselves.
  const windowOpen =
    market.resolutionState === "PROPOSED" &&
    !!market.disputeWindowEndsAt &&
    now < market.disputeWindowEndsAt.getTime();
  //
  // `bondRaw > 0n` matters as much as the rest: a market with an empty pot
  // computes a zero bond, MarketDispute_bond_positive_ck refuses to store one,
  // and the challenge route answers NO_POT. Without this term the panel showed
  // an ENABLED "Challenge · $0.00 bond" button whose only outcome was an
  // error — a dead-end control, which is worse than an absent one.
  const canChallenge =
    !!viewer &&
    windowOpen &&
    openCount === 0 &&
    market.proposedById !== viewer.id &&
    bondUsd !== null &&
    bondRaw > 0n;

  return NextResponse.json({
    slug: market.slug,
    // A THESIS market (tokenMint set) has no settlement at all — no proposal,
    // no challenge, no arbitration (founder 2026-10-24). The panel says so
    // instead of describing a resolution flow every route refuses.
    thesis: market.tokenMint !== null,
    // When a proposal becomes possible (proposeOutcome refuses TOO_EARLY
    // before this), and whether the viewer is the creator — the panel's
    // propose control reads both.
    resolvesAt: market.resolvesAt,
    viewerIsCreator: !!viewer && market.createdById === viewer.id,
    // The oracle layer.
    oracleSource: source,
    resolutionState: market.resolutionState,
    // The proposal on the table.
    proposed: market.proposedAt
      ? {
          side: market.proposedSide,
          isVoid: market.proposedVoid,
          at: market.proposedAt,
          // Human-readable provenance, so a reader can check the call.
          source: market.proposedSource,
          evidence: market.proposedEvidence,
          byAutomation: market.proposedById === null,
        }
      : null,
    // The window.
    disputeWindow: market.disputeWindowEndsAt
      ? {
          endsAt: market.disputeWindowEndsAt,
          seconds: market.disputeWindowSec,
          msRemaining: Math.max(0, market.disputeWindowEndsAt.getTime() - now),
        }
      : null,
    // Challenging.
    bond: {
      // USD ONLY on the wire. The raw base-unit figure is deliberately not
      // serialised — no surface should be able to render it by accident.
      usd: bondUsd,
      bps: market.disputeBondBps,
      // Told plainly rather than left to be discovered after the fact.
      note:
        bondUsd === null
          ? "The bond can't be priced right now, so challenges are closed until it can."
          : bondRaw <= 0n
            ? "Nothing has been staked on this market, so there is nothing to challenge for."
            : "Refunded with a reward if your challenge is upheld. Forfeited if it is rejected.",
    },
    canChallenge,
    settlement: gate.ok ? { payable: true } : { payable: false, code: gate.code, message: gate.message },
    disputes: disputes.map((d) => ({
      id: d.id,
      status: d.status,
      claims: d.claimsVoid ? "VOID" : d.claimsSide,
      reason: d.reason,
      bondUsd: d.bondMicroUsd === null ? null : Number(d.bondMicroUsd) / 1e6,
      at: d.createdAt,
      ruledAt: d.arbitratedAt,
      ruling: d.rulingNote,
      challenger: d.challenger,
    })),
    viewerIsAdmin: isAdminUser(viewer),
    // An on-chain market never takes the AUTOMATED stall void (a DB write
    // would lead the chain); the panel hides the button, the route refuses.
    onChain: market.escrowAddress !== null || market.engine === "PARIMUTUEL",
    // Present so the panel can say what is actually at stake, in dollars.
    potUsd: await bondUsdFor(market, potRawFor(market)),
  });
}
