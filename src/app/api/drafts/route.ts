// Composer drafts — the backend for CreatePostModal's "Save to drafts".
// GET  /api/drafts  -> the caller's drafts, newest-updated first
// POST /api/drafts  -> create { body?, quotedPostId?, quotedLaunchMint? }
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

const CreateSchema = z.object({
  body: z.string().trim().max(2000).nullish(),
  quotedPostId: z.string().nullish(),
  quotedLaunchMint: z.string().nullish(),
});

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const drafts = await prisma.postDraft.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ drafts });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // A draft with no text and no quote reference has nothing to restore.
  if (!body.body && !body.quotedPostId && !body.quotedLaunchMint) {
    return NextResponse.json({ error: "EMPTY_DRAFT" }, { status: 400 });
  }
  const draft = await prisma.postDraft.create({
    data: {
      userId: user.id,
      body: body.body ?? null,
      quotedPostId: body.quotedPostId ?? null,
      quotedLaunchMint: body.quotedLaunchMint ?? null,
    },
  });
  return NextResponse.json({ draft }, { status: 201 });
}
