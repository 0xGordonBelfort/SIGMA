import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const AbandonSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

// POST /api/bagwork/bounties/[id]/abandon — the caller steps off THEIR claim,
// reason required. MULTI-WINNER: only their own pipeline ends (ACTIVE or
// SUBMITTED → ABANDONED); the bounty stays OPEN for everyone else. The reason
// is kept on the claim ledger for audit + standing.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  let body: z.infer<typeof AbandonSchema>;
  try {
    body = AbandonSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "REASON_REQUIRED" }, { status: 400 });
  }

  const gate = rateLimit(`bagwork:abandon:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const flipped = await prisma.bountyClaim.updateMany({
    where: {
      bountyId: id,
      claimerUserId: user.id,
      status: { in: ["ACTIVE", "SUBMITTED"] },
    },
    data: { status: "ABANDONED", abandonReason: body.reason },
  });
  if (flipped.count === 0) {
    return NextResponse.json({ error: "NO_LIVE_CLAIM" }, { status: 409 });
  }

  // Engagement stat only — the listing itself never left the board.
  await prisma.bounty
    .update({ where: { id }, data: { reopenCount: { increment: 1 } } })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
