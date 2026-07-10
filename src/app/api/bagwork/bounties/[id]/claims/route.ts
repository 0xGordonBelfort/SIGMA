import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// GET /api/bagwork/bounties/[id]/claims — the poster's review queue.
// Returns this bounty's live claims (submitted first) with claimer info so
// the SubmissionsModal can approve individual entries. Poster/admin only —
// submissions may contain unreleased work.
export async function GET(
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

  const bounty = await prisma.bounty.findUnique({
    where: { id },
    select: { posterUserId: true, winners: true, winnersApproved: true, winnersPaid: true },
  });
  if (!bounty) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (bounty.posterUserId !== user.id && !isAdminUser(user as { isAdmin?: boolean; email?: string })) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rows = await prisma.bountyClaim.findMany({
    where: { bountyId: id, status: { in: ["ACTIVE", "SUBMITTED", "APPROVED", "REDEEMED"] } },
    orderBy: [{ status: "desc" }, { submittedAt: "desc" }, { claimedAt: "desc" }],
    take: 200,
    select: {
      id: true,
      status: true,
      claimedAt: true,
      expiresAt: true,
      submittedAt: true,
      submissionUrl: true,
      submissionNote: true,
      claimer: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
    },
  });

  return NextResponse.json({
    ok: true,
    winners: bounty.winners,
    winnersApproved: bounty.winnersApproved,
    winnersPaid: bounty.winnersPaid,
    claims: rows.map((c) => ({
      id: c.id,
      status: c.status,
      claimedAt: c.claimedAt.toISOString(),
      expiresAt: c.expiresAt.toISOString(),
      submittedAt: c.submittedAt?.toISOString() ?? null,
      submissionUrl: c.submissionUrl,
      submissionNote: c.submissionNote,
      claimer: c.claimer,
    })),
  });
}
