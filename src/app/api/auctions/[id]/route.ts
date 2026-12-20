import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// DELETE /api/auctions/[id] — discard the seller's own DRAFT auction. Hard-
// guarded: only the seller's own, only DRAFT (never a LIVE auction — that's
// cancel territory), only with zero bids. Used by the create modal when the
// seller edits an already-created draft (stale draft → replaced) so a retry
// never leaves a duplicate.
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const gate = await rateLimit(`auctions:discard:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const res = await prisma.auction.deleteMany({
    where: { id, sellerUserId: user.id, status: "DRAFT", bids: { none: {} } },
  });
  if (res.count === 0) return NextResponse.json({ error: "NOT_DELETABLE" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
