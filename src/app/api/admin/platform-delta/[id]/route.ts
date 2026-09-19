// Revoke a platform Δ grant (admin only).
//
// The sibling static route /api/admin/platform-delta/badge wins over this
// dynamic segment in the App Router, which is harmless — grant ids are cuids
// and can never be the literal "badge".
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { revokePlatformDelta } from "@/lib/platformDelta";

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
  // Swallows both "already gone" and "table not migrated yet" — revoking is
  // idempotent from the UI's point of view.
  await revokePlatformDelta(id);
  return NextResponse.json({ ok: true });
}
