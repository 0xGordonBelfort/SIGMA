// Admin-only: the Perps Beta Whitelist (Sigma @handles allowed to trade on
// the test network past the region fence). Same pattern as
// /api/admin/blacklist: requireAdmin → 403, zod bodies.
// GET              → { entries }            (503 TABLE_MISSING if not applied)
// GET ?resolve=h   → { preview }            (404 when no account has handle h)
// POST { handle }  → { entry }              (adds, or re-adds a revoked entry)
// Removal is PATCH /api/admin/perps-whitelist/[id] { active: false }.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import {
  WhitelistTableMissing,
  addToWhitelist,
  listWhitelist,
  resolveSigmaHandle,
} from "@/lib/perps/builderWhitelist";

export const dynamic = "force-dynamic";

const TABLE_MISSING = () =>
  NextResponse.json({ error: "TABLE_MISSING", message: "Whitelist table missing" }, { status: 503 });
const NO_ACCOUNT = () =>
  NextResponse.json({ error: "NOT_FOUND", message: "No Sigma account has that handle." }, { status: 404 });

const Handle = z.string().trim().min(1).max(41);

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const resolve = new URL(req.url).searchParams.get("resolve");
  if (resolve != null) {
    const parsed = Handle.safeParse(resolve);
    if (!parsed.success) return NextResponse.json({ error: "INVALID_HANDLE" }, { status: 400 });
    try {
      const preview = await resolveSigmaHandle(parsed.data);
      return preview ? NextResponse.json({ preview }) : NO_ACCOUNT();
    } catch (e) {
      console.error("[admin/perps-whitelist] resolve failed", e instanceof Error ? e.message : e);
      return NextResponse.json({ error: "RESOLVE_FAILED" }, { status: 500 });
    }
  }

  try {
    return NextResponse.json({ entries: await listWhitelist() });
  } catch (e) {
    if (e instanceof WhitelistTableMissing) return TABLE_MISSING();
    console.error("[admin/perps-whitelist] list failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "LIST_FAILED" }, { status: 500 });
  }
}

const AddSchema = z.object({ handle: Handle });

export async function POST(req: Request) {
  let me;
  try {
    me = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  let body: z.infer<typeof AddSchema>;
  try {
    body = AddSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  try {
    const entry = await addToWhitelist(body.handle, me.id);
    return entry ? NextResponse.json({ entry }) : NO_ACCOUNT();
  } catch (e) {
    if (e instanceof WhitelistTableMissing) return TABLE_MISSING();
    console.error("[admin/perps-whitelist] add failed", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: "ADD_FAILED", message: "Couldn't save it. Nothing was added." },
      { status: 500 }
    );
  }
}
