import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { httpUrl } from "@/lib/validation/url";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const SubmitSchema = z.object({
  // http(s) only — the bounty owner opens this link (#44).
  submissionUrl: httpUrl({ maxLength: 500 }).optional(),
  submissionNote: z.string().trim().max(1000).optional(),
});

// POST /api/bagwork/bounties/[id]/submit — the caller submits proof on THEIR
// own claim (multi-winner: many workers submit in parallel). ACTIVE →
// SUBMITTED on the claim; the bounty row is untouched.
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

  let body: z.infer<typeof SubmitSchema>;
  try {
    body = SubmitSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  if (!body.submissionUrl && !body.submissionNote) {
    return NextResponse.json({ error: "EMPTY_SUBMISSION" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:submit:${user.id}`, { max: 40, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const bounty = await prisma.bounty.findUnique({ where: { id }, select: { status: true } });
  if (!bounty) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (bounty.status !== "OPEN") return NextResponse.json({ error: "NOT_OPEN" }, { status: 409 });

  // Guarded flip on the caller's own ACTIVE claim — atomic, race-safe.
  // The work window is HARD: an expired claim can never flip to SUBMITTED,
  // regardless of whether the reopen cron has swept it yet.
  const flipped = await prisma.bountyClaim.updateMany({
    where: {
      bountyId: id,
      claimerUserId: user.id,
      status: "ACTIVE",
      expiresAt: { gt: new Date() },
    },
    data: {
      status: "SUBMITTED",
      submittedAt: new Date(),
      submissionUrl: body.submissionUrl ?? null,
      submissionNote: body.submissionNote ?? null,
    },
  });
  if (flipped.count === 0) {
    return NextResponse.json({ error: "NO_ACTIVE_CLAIM" }, { status: 409 });
  }

  return NextResponse.json({ ok: true });
}
