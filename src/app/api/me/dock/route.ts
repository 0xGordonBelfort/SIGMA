// Docking Station config — the viewer's ordered module stack for the
// desktop dock column (UserDockConfig.modules, a JSON array of module
// ids). GET falls back to DEFAULT_DOCK_MODULES when no row exists;
// PUT validates against the known id union, dedupes, caps at
// MAX_DOCK_MODULES and upserts.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_DOCK_MODULES,
  DOCK_MODULE_IDS,
  MAX_DOCK_MODULES,
  isDockModuleId,
} from "@/components/dock/constants";

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const row = await prisma.userDockConfig.findUnique({
    where: { userId: me.id },
  });
  // No row → defaults. A row with an empty array is respected — the
  // user deliberately cleared their dock. Stored ids are re-filtered
  // against the current registry so a retired module id can't render.
  const stored = row?.modules;
  const saved = Array.isArray(stored);
  const modules = saved
    ? [...new Set(stored.filter(isDockModuleId))].slice(0, MAX_DOCK_MODULES)
    : DEFAULT_DOCK_MODULES;
  // `saved` distinguishes "this is the viewer's own stack" from "nobody has
  // chosen, here are the defaults". The dock needs that: a page with its own
  // default (profiles and the feed — SWAPS_DEFAULT_DOCK) must keep it rather than be
  // overwritten by the app-wide list a no-row GET returns.
  return NextResponse.json({ modules, saved });
}

const PutSchema = z.object({
  modules: z.array(z.enum(DOCK_MODULE_IDS)),
});

export async function PUT(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = PutSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const modules = [...new Set(parsed.data.modules)];
  if (modules.length > MAX_DOCK_MODULES) {
    return NextResponse.json({ error: "TOO_MANY_MODULES" }, { status: 400 });
  }
  await prisma.userDockConfig.upsert({
    where: { userId: me.id },
    create: { userId: me.id, modules },
    update: { modules },
  });
  return NextResponse.json({ modules });
}
