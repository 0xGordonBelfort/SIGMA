// Per-link operations: delete (unlink) the account.
// Switching is a separate POST action under /switch — see ./switch/route.ts.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

function linkedModel() {
  const m = (prisma as any).linkedAccount;
  return m && typeof m.delete === "function" ? m : null;
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const m = linkedModel();
  if (!m) {
    return NextResponse.json(
      { error: "LINKED_ACCOUNTS_NOT_AVAILABLE" },
      { status: 503 }
    );
  }

  const { id } = await params;
  const row = await m.findUnique({ where: { id } });
  if (!row) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (row.ownerId !== me.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  await m.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
