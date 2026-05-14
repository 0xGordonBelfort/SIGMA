// Remove an entry from the handle blacklist (admin only).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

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
  await prisma.blacklistedHandle.delete({ where: { id } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
