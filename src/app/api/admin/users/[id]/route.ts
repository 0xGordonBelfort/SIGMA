// PATCH = freeze/unfreeze toggle.
// DELETE = permanent removal (cascades through posts, follows, etc).
//
// Both are gated to admins. Two extra invariants:
//   - The founder cannot freeze or delete themselves (prevents lockout).
//   - The acting admin cannot freeze themselves either.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin, FOUNDER_EMAIL } from "@/lib/admin";

const PatchSchema = z.object({
  action: z.enum(["freeze", "unfreeze"]),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }
  // Self-protection
  if (target.id === admin.id) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_SELF" },
      { status: 400 }
    );
  }
  // Founder is permanently un-freezable / un-deletable.
  if (target.email.toLowerCase() === FOUNDER_EMAIL) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_FOUNDER" },
      { status: 400 }
    );
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let action: z.infer<typeof PatchSchema>["action"];
  try {
    ({ action } = PatchSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const updated = await prisma.user.update({
    where: { id },
    data:
      action === "freeze"
        ? { frozenAt: new Date(), frozenById: admin.id }
        : { frozenAt: null, frozenById: null },
  });

  return NextResponse.json({
    ok: true,
    frozen: !!updated.frozenAt,
  });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }
  if (target.id === admin.id) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_SELF" },
      { status: 400 }
    );
  }
  if (target.email.toLowerCase() === FOUNDER_EMAIL) {
    return NextResponse.json(
      { error: "CANNOT_TARGET_FOUNDER" },
      { status: 400 }
    );
  }

  // Cascades on Post / Like / Repost / Bookmark / Follow / etc are set
  // up at the schema level — Prisma walks them automatically.
  await prisma.user.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
