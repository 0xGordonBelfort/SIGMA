// GET /api/frats/[id] — one frat with its roster, for the /sq/[id] room
// and the Frat Profile page. Public read (the room's members-only wall is
// a UI/membership concern; the frat's existence and roster are board-
// public exactly like the leaderboard rows).

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeFrat } from "@/lib/frats/serialize";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id || id.length > 128) {
    return NextResponse.json({ ok: false, error: "BAD_ID" }, { status: 400 });
  }

  const frat = await prisma.frat.findUnique({
    where: { id },
    include: {
      members: {
        include: {
          user: { select: { username: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!frat) {
    return NextResponse.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, frat: serializeFrat(frat) });
}
