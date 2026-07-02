// Admin-only management of the handle blacklist.
// GET   → list all blacklisted handles
// POST  → add a handle to the blacklist
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const entries = await prisma.blacklistedHandle.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      addedBy: { select: { username: true, displayName: true } },
    },
  });
  return NextResponse.json({ entries });
}

const AddSchema = z.object({
  handle: z.string().min(1).max(40),
  reason: z.string().max(200).optional(),
});

export async function POST(req: Request) {
  let me;
  try {
    me = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof AddSchema>;
  try {
    parsed = AddSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { handle, reason } = parsed;
  const normalized = handle.trim().toLowerCase().replace(/^@/, "");

  if (!normalized)
    return NextResponse.json({ error: "Handle required" }, { status: 400 });

  // Reject obvious format issues so we don't blacklist garbage
  if (!/^[a-z0-9_*\-.]{1,40}$/.test(normalized)) {
    return NextResponse.json(
      { error: "Handle has invalid characters." },
      { status: 400 }
    );
  }

  // Check if a real user already has this handle — flag (still allow blacklisting,
  // but warn the admin in the response so they can take a follow-up action)
  const existingUser = await prisma.user.findUnique({
    where: { username: normalized },
    select: { id: true, username: true },
  });

  try {
    const entry = await prisma.blacklistedHandle.create({
      data: {
        handle: normalized,
        reason: reason ?? null,
        addedById: me.id,
      },
      include: {
        addedBy: { select: { username: true, displayName: true } },
      },
    });
    return NextResponse.json({
      entry,
      warning: existingUser
        ? `A user (@${existingUser.username}) currently holds this handle. They will keep it but no one else can take it.`
        : null,
    });
  } catch (e) {
    // Unique constraint
    return NextResponse.json(
      { error: "That handle is already on the blacklist." },
      { status: 409 }
    );
  }
}
