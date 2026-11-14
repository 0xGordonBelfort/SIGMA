// GET /api/callouts/cooldown — how long until the viewer can call
// again. Drives the 📣 button's disabled + countdown state. Returns
// { remainingMs } (0 = ready).

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CALLOUT_COOLDOWN_MS, CALLS_NOT_THESES } from "@/lib/launchpad/callouts";

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const last = await prisma.callout
    .findFirst({
      // The last CALL (a thesis is a Callout row but never starts the
      // cooldown) — the same read POST /api/callouts enforces.
      where: { userId: user.id, ...CALLS_NOT_THESES },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
    .catch(() => null);

  let remainingMs = 0;
  if (last) {
    const elapsed = Date.now() - last.createdAt.getTime();
    remainingMs = Math.max(0, CALLOUT_COOLDOWN_MS - elapsed);
  }

  return NextResponse.json({ remainingMs });
}
