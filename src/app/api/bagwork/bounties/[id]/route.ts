import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// DELETE /api/bagwork/bounties/[id] — discard the poster's own UNFUNDED
// draft. Hard-guarded: never touches a funded bounty (that's cancel/refund
// territory) and never one with claims. Used by the create modal when the
// poster edits a draft after the row was created (stale draft → replaced)
// and by explicit discards.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const gate = await rateLimit(`bagwork:discard:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Guarded delete: poster's own, still UNFUNDED, no claims ever attached.
  const res = await prisma.bounty.deleteMany({
    where: {
      id,
      posterUserId: user.id,
      escrowStatus: "UNFUNDED",
      claims: { none: {} },
    },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "NOT_DELETABLE" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
