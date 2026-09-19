// PATCH /api/frats/[id]/link — set/clear the frat's linked token (the
// + → Link a Token flow). Admin-only (the frat's creator), exactly as the
// old localStorage store's TODO demanded ("the link endpoint must
// re-check the caller is a frat admin").

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { serializeFrat } from "@/lib/frats/serialize";

export const dynamic = "force-dynamic";

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = rateLimit(`frats:link:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const frat = await prisma.frat.findUnique({
    where: { id },
    select: { id: true, creatorId: true },
  });
  if (!frat) return bad("NOT_FOUND", 404);
  if (frat.creatorId !== user.id) return bad("NOT_ADMIN", 403);

  let body: { mint?: unknown };
  try {
    body = (await req.json()) as { mint?: unknown };
  } catch {
    return bad("INVALID_JSON");
  }

  // mint: base58 string links; null clears. Demo-cohort mints are valid
  // base58 too — linkedMint is deliberately not an FK (see schema note).
  let mint: string | null;
  if (body.mint === null) {
    mint = null;
  } else if (typeof body.mint === "string" && MINT_RE.test(body.mint)) {
    mint = body.mint;
  } else {
    return bad("BAD_MINT");
  }

  const updated = await prisma.frat.update({
    where: { id },
    data: { linkedMint: mint },
    include: {
      members: {
        include: {
          user: { select: { username: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  return NextResponse.json({ ok: true, frat: serializeFrat(updated) });
}
