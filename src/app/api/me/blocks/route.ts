// The viewer's block list — powers Settings → Privacy & Safety →
// Blocked accounts.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const rows = await prisma.block.findMany({
    where: { blockerId: me.id },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      blocked: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });

  return NextResponse.json({
    blocks: rows.map((b) => ({
      id: b.id,
      createdAt: b.createdAt.toISOString(),
      user: b.blocked,
    })),
  });
}
