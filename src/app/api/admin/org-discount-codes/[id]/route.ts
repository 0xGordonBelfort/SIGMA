// PATCH + DELETE for a single discount code (admin only). PATCH is used
// mostly to flip `active` so codes can be paused without deleting their
// redemption history.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

const PatchSchema = z.object({
  percentOff: z.number().int().min(1).max(100).optional(),
  active: z.boolean().optional(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  note: z.string().max(280).nullable().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  const data = PatchSchema.parse(await req.json());
  const code = await prisma.orgDiscountCode.update({
    where: { id },
    data: {
      ...(data.percentOff !== undefined ? { percentOff: data.percentOff } : {}),
      ...(data.active !== undefined ? { active: data.active } : {}),
      ...(data.maxRedemptions !== undefined
        ? { maxRedemptions: data.maxRedemptions }
        : {}),
      ...(data.expiresAt !== undefined
        ? { expiresAt: data.expiresAt ? new Date(data.expiresAt) : null }
        : {}),
      ...(data.note !== undefined ? { note: data.note } : {}),
    },
    include: { createdBy: { select: { username: true } } },
  });
  return NextResponse.json({ code });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  await prisma.orgDiscountCode.delete({ where: { id } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
