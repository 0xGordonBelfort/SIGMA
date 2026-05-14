// POST /api/pump-max/[id]/contribute — buy in to a Pump.Max launch.
//
// CURRENT BEHAVIOR (pre-Solana):
//   - Auth-gates to a logged-in Sigma user.
//   - Validates body via ContributePumpMaxSchema (positive amount, ≤ 2 SOL,
//     buyer wallet looks like a real Solana address).
//   - Calls validateContributeAmount() with priorContribSol = 0 since we
//     don't yet persist contributions. When the DB lands this should be
//     replaced with a sum of the buyer's existing rows for this launch.
//   - Echoes the validated payload + the "Never Down More" cap so the
//     client can show a clear "saved-but-not-deployed" state.
//
// FUTURE (when Solana wiring lands):
//   - Look up the launch's current raisedSol and refuse if the curve
//     would exceed MAX_RAISE_SOL.
//   - Build + return a serialized Solana tx for the buyer's wallet to
//     sign (or for a relayer to submit, depending on the chosen flow).
//   - Persist a Prisma `PumpMaxContribution` row keyed by (launchId,
//     buyerWallet) so the per-wallet cap holds across multiple txs.
//   - Notify the launch creator of the new buyer.

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireUser } from "@/lib/auth";
import {
  ContributePumpMaxSchema,
  PUMP_MAX,
  pumpMaxEconomics,
  validateContributeAmount,
} from "@/lib/pump-max";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // ── Auth ────────────────────────────────────────────────────
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id: launchId } = await params;
  if (!launchId) {
    return NextResponse.json(
      { error: "BAD_REQUEST", message: "Missing launch id." },
      { status: 400 }
    );
  }

  // ── Parse JSON body ─────────────────────────────────────────
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Body is not valid JSON." },
      { status: 400 }
    );
  }

  // ── Validate via Zod ────────────────────────────────────────
  let input;
  try {
    input = ContributePumpMaxSchema.parse(raw);
  } catch (e) {
    if (e instanceof ZodError) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: e.issues[0]?.message ?? "Invalid input.",
          issues: e.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        { status: 400 }
      );
    }
    throw e;
  }

  // ── Per-wallet cumulative cap check ────────────────────────
  // priorContribSol = 0 for now; replace with a Prisma sum when
  // contributions are persisted so the cap holds across requests.
  const cap = validateContributeAmount(input.amountSol, /* prior */ 0);
  if (!cap.ok) {
    return NextResponse.json(
      { error: "CAP_EXCEEDED", message: cap.error },
      { status: 400 }
    );
  }

  // ── Stub response — on-chain leg still pending ─────────────
  return NextResponse.json(
    {
      ok: true,
      notImplemented: true,
      message:
        "Contribution validated. On-chain buy not yet wired — coming with the Solana integration.",
      contribution: {
        launchId,
        contributorId: user.id,
        buyerWallet: input.buyerWallet,
        amountSol: cap.amountSol,
      },
      caps: {
        maxBuyPerUserSol: PUMP_MAX.MAX_BUY_PER_USER_SOL,
        haircutCapPct: PUMP_MAX.HAIRCUT_CAP_PCT,
      },
      economics: pumpMaxEconomics(),
    },
    { status: 202 } // Accepted — not yet processed.
  );
}
