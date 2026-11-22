// Admin-only: revoke (active: false) or re-add (active: true) one Perps Beta
// Whitelist entry. A soft revoke — the row is never deleted.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { WhitelistTableMissing, setWhitelistActive } from "@/lib/perps/builderWhitelist";

export const dynamic = "force-dynamic";

const PatchSchema = z.object({ active: z.boolean() });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let me: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    me = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  let body: z.infer<typeof PatchSchema>;
  try {
    body = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const { id } = await params;
  try {
    const entry = await setWhitelistActive(id, body.active, me.id);
    return entry
      ? NextResponse.json({ entry })
      : NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  } catch (e) {
    if (e instanceof WhitelistTableMissing) {
      return NextResponse.json({ error: "TABLE_MISSING", message: "Whitelist table missing" }, { status: 503 });
    }
    console.error("[admin/perps-whitelist] update failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UPDATE_FAILED" }, { status: 500 });
  }
}
