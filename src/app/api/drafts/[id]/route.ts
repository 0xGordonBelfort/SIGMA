// Single-draft operations — owner-scoped.
// PATCH  /api/drafts/[id]  -> update { body?, quotedPostId?, quotedLaunchMint? }
// DELETE /api/drafts/[id]  -> remove (also called after a draft is posted)
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

const PatchSchema = z.object({
  body: z.string().trim().max(2000).nullish(),
  quotedPostId: z.string().nullish(),
  quotedLaunchMint: z.string().nullish(),
});

export async function PATCH(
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
  let body: z.infer<typeof PatchSchema>;
  try {
    body = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // updateMany scoped to the owner — a foreign/unknown id updates 0 rows
  // and 404s instead of leaking another user's draft via P2025.
  const res = await prisma.postDraft.updateMany({
    where: { id, userId: user.id },
    data: {
      ...(body.body !== undefined ? { body: body.body ?? null } : {}),
      ...(body.quotedPostId !== undefined
        ? { quotedPostId: body.quotedPostId ?? null }
        : {}),
      ...(body.quotedLaunchMint !== undefined
        ? { quotedLaunchMint: body.quotedLaunchMint ?? null }
        : {}),
    },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  const draft = await prisma.postDraft.findUnique({ where: { id } });
  return NextResponse.json({ draft });
}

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
  const res = await prisma.postDraft.deleteMany({
    where: { id, userId: user.id },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
