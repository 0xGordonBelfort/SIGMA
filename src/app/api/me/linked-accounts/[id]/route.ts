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
  // Either side may delete the link: the OWNER (removing an account from
  // their switcher) or the LINKED account (revoking a stored credential that
  // can mint a session as them). Rows created by the old reverse-link
  // behaviour are owned by the other account, so without this the person
  // whose credential is stored had no way to revoke it.
  if (row.ownerId !== me.id && row.linkedUserId !== me.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  await m.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
