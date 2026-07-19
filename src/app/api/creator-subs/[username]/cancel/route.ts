// POST /api/creator-subs/[username]/cancel — the viewer cancels their
// own sub to this creator. USDC has no external biller, so the cancel
// is immediate (status → CANCELED); content access ends with it. The
// paid period is NOT refunded (documented in the confirm UI).
// Idempotent — canceling a non-live sub is a no-op 200.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { cancelCreatorSub, creatorSubsMigrated } from "@/lib/creatorSubs";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { username } = await params;
  const creator = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!creator) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (!(await creatorSubsMigrated())) {
    return NextResponse.json({ error: "NOT_MIGRATED" }, { status: 503 });
  }
  await cancelCreatorSub(user.id, creator.id);
  return NextResponse.json({ ok: true });
}
