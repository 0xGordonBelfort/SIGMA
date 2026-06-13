// Block / unblock a user by username.
//
// POST also severs Follow rows in BOTH directions in the same
// transaction — X semantics: a block ends the relationship, not just
// future contact. Both verbs are idempotent (upsert / deleteMany).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

async function resolveTarget(username: string) {
  return prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
}

export async function POST(
  _: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target)
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  if (target.id === me.id)
    return NextResponse.json({ error: "CANNOT_BLOCK_SELF" }, { status: 400 });

  await prisma.$transaction([
    prisma.block.upsert({
      where: {
        blockerId_blockedId: { blockerId: me.id, blockedId: target.id },
      },
      update: {},
      create: { blockerId: me.id, blockedId: target.id },
    }),
    prisma.follow.deleteMany({
      where: {
        OR: [
          { followerId: me.id, followingId: target.id },
          { followerId: target.id, followingId: me.id },
        ],
      },
    }),
  ]);

  return NextResponse.json({ ok: true, blocking: true });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target)
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  await prisma.block.deleteMany({
    where: { blockerId: me.id, blockedId: target.id },
  });

  return NextResponse.json({ ok: true, blocking: false });
}
