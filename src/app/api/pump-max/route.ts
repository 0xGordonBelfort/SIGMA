// POST /api/pump-max — create a new Pump.Max launch.
//
// CURRENT BEHAVIOR (pre-Solana):
//   - Auth-gates to a logged-in Sigma user.
//   - Re-validates the body via the same Zod schema the form uses.
//   - Hands off to createPumpMax() in src/lib/pump-max.ts for cross-
//     field rules (e.g. dev wallet ≠ revenue wallet).
//   - Responds with the validated launch payload + the canonical
//     economics dict + a `notImplemented: true` marker so the client
//     can surface a clear "saved-but-not-deployed" state.
//
// FUTURE (when Solana wiring lands):
//   - Take the 0.1 SOL creation fee from the developer wallet.
//   - Initialize a Pump.fun bonding-curve PDA + mint authority.
//   - Persist a Prisma `PumpMaxLaunch` row.
//   - Auto-post a "$TICKER just launched" card to the timeline.
//   - Notify followers via the existing fanout helpers.

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireUser } from "@/lib/auth";
import {
  CreatePumpMaxSchema,
  PumpMaxValidationError,
  createPumpMax,
} from "@/lib/pump-max";

export async function POST(req: Request) {
  // ── Auth ────────────────────────────────────────────────────
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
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
    input = CreatePumpMaxSchema.parse(raw);
  } catch (e) {
    if (e instanceof ZodError) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          // Surface the first issue prominently (the form only shows
          // one error at a time) but include the full set for clients
          // that want field-level feedback.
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

  // ── Cross-field rules + payload assembly ───────────────────
  let result;
  try {
    result = createPumpMax(input, { creatorId: user.id });
  } catch (e) {
    if (e instanceof PumpMaxValidationError) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: e.message },
        { status: 400 }
      );
    }
    throw e;
  }

  // ── Stub response — on-chain + DB writes still pending ────
  return NextResponse.json(
    {
      ok: true,
      notImplemented: true,
      message:
        "Pump.Max launch validated. On-chain deployment + persistence not yet wired — coming with the Solana integration.",
      launch: result.launch,
      economics: result.economics,
    },
    { status: 202 } // Accepted — not yet processed.
  );
}
