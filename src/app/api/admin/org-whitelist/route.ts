// Founder-managed whitelist of users who get free org badge program access.
//
// GET  → list all whitelist entries (admin only).
// POST → add a user to the whitelist by @-handle (admin only).
//
// Whitelisted users skip Stripe / USDC entirely on org checkout — the
// /api/orgs/[slug]/checkout endpoints flip the org to ACTIVE for free.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET() {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const entries = await prisma.orgWhitelistEntry.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      addedBy: { select: { username: true } },
    },
  });
  return NextResponse.json({ entries });
}

const PostSchema = z.object({
  username: z.string().min(1).max(40),
  note: z.string().max(280).optional().nullable(),
});

export async function POST(req: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof PostSchema>;
  try {
    parsed = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { username, note } = parsed;
  const handle = username.replace(/^@/, "").trim().toLowerCase();
  if (!handle) {
    return NextResponse.json({ error: "USERNAME_REQUIRED" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({
    where: { username: handle },
    select: { id: true, username: true },
  });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // Idempotent — re-adding the same handle just updates the note.
  const entry = await prisma.orgWhitelistEntry.upsert({
    where: { userId: target.id },
    update: { note: note ?? null },
    create: {
      userId: target.id,
      username: target.username,
      addedById: admin.id,
      note: note ?? null,
    },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      addedBy: { select: { username: true } },
    },
  });
  return NextResponse.json({ entry });
}
