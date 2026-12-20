// POST /api/points/gift — admin-controlled point awards.
//
// Only callable by users where `User.canGiftPoints = true` (the
// founder + a small operator pool, flipped on per account from the
// admin dashboard). Records a PointGift row whose `amount` gets
// summed into the recipient's leaderboard score by
// `computePointsForUser` / `computePointsForUsers` in
// src/lib/points.ts.
//
// Body: { recipientId: string, amount: 1..1000, context?: string }
// Returns: { ok: true, gift: { id, amount, recipientId } }
//
// Append-only — there's no edit/delete API. If a gift was a mistake,
// add a negative-equivalent followup gift (or wipe by direct DB
// admin action). The recipient's points balance recomputes from
// rows on the next leaderboard fetch — there's no caching layer.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

const Schema = z.object({
  recipientId: z.string().min(1).max(64),
  amount: z.number().int().min(1).max(1000),
  // Optional free-form context — surfaced on the eventual admin
  // ledger ("gifted live during Tuesday space", etc.).
  context: z.string().max(200).optional(),
});

export async function POST(req: Request) {
  // 1. Auth — must be signed in.
  let sender;
  try {
    sender = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // 2. Privilege check — gating is on the User row, not on isAdmin.
  //    Some non-admin trusted operators can also gift if the founder
  //    flips them on; admins don't automatically inherit the right.
  if (!(sender as { canGiftPoints?: boolean }).canGiftPoints) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // 2b. Flood gate — the 1..1000 Zod cap bounds ONE gift but nothing bounded
  //     how MANY, so a compromised operator session could loop this endpoint
  //     and inflate any leaderboard without limit (the two-operator mutual-
  //     gift sidestep of the no-self-gift rule applies here too). Both callers
  //     gift one recipient per click — GiftPointsModal and the admin
  //     Distribute Points panel — so 30/hour sits far above any real operator
  //     sitting. Failure direction: a wrongly-fired gate costs an operator a
  //     wait; it can never mint points or block a user-facing action.
  //
  //     Deliberately NOT the rolling 24h aggregate its sibling
  //     diamonds/rewards/grant carries: Green Diamonds convert 1:1 into real
  //     cNFT awards, while PointGift rows are append-only leaderboard points
  //     with no redemption path, recomputed from rows on the next fetch. An
  //     aggregate here without that route's pg_advisory_xact_lock would be
  //     check-then-act — the exact race the lock exists to close.
  //
  //     NOTE: rateLimit() is per-process. On Vercel the effective cap is
  //     30 x instance count (see the corrected header of src/lib/rateLimit.ts).
  //     This bounds a runaway loop; it is not a hard ceiling.
  const gate = await rateLimit(`points:gift:${sender.id}`, {
    max: 30,
    windowMs: 60 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // 3. Validate the body.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch (err) {
    const message =
      err instanceof z.ZodError
        ? err.issues[0]?.message ?? "Invalid request"
        : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  // 4. Self-gifting is a footgun for the leaderboard. Block it
  //    explicitly even though it's "valid" data.
  if (body.recipientId === sender.id) {
    return NextResponse.json({ error: "CANNOT_GIFT_SELF" }, { status: 400 });
  }

  // 5. Verify the recipient exists. We don't allow gifting a frozen
  //    account either — if the founder wants to award them
  //    retroactively, unfreeze first.
  const recipient = await prisma.user.findUnique({
    where: { id: body.recipientId },
    select: { id: true, frozenAt: true },
  });
  if (!recipient) {
    return NextResponse.json({ error: "RECIPIENT_NOT_FOUND" }, { status: 404 });
  }
  if (recipient.frozenAt) {
    return NextResponse.json({ error: "RECIPIENT_FROZEN" }, { status: 400 });
  }

  // 6. Insert the gift. `(prisma as any)` so the call still
  //    type-checks before the generated Prisma client picks up the
  //    new model on the next `prisma generate`.
  const giftsClient = (prisma as any).pointGift;
  if (!giftsClient?.create) {
    return NextResponse.json(
      {
        error:
          "PointGift model not available — run `prisma generate` to pick up the schema change.",
      },
      { status: 503 }
    );
  }

  const gift = await giftsClient.create({
    data: {
      senderId: sender.id,
      recipientId: body.recipientId,
      amount: body.amount,
      context: body.context ?? null,
    },
    select: { id: true, amount: true, recipientId: true },
  });

  return NextResponse.json({ ok: true, gift });
}
