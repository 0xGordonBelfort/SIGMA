// Per-entry admin CRUD for Max AI's Core Lore.
//
//   GET    /api/admin/max-lore/[id]  — single entry (admin only)
//   PATCH  /api/admin/max-lore/[id]  — partial update
//   DELETE /api/admin/max-lore/[id]  — hard delete (use sparingly)
//
// PATCH accepts ANY subset of the editable fields — including the
// `isActive` toggle that the admin list view uses for fast retire/
// reactivate clicks. Soft-deactivation is the preferred path; hard
// delete is reserved for entries created in error.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import {
  ALL_CATEGORIES,
  deleteLoreEntry,
  getLoreEntry,
  updateLoreEntry,
  type MaxLoreCategory,
} from "@/lib/max/lore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CategoryEnum = z.enum(ALL_CATEGORIES as [MaxLoreCategory, ...MaxLoreCategory[]]);

// PATCH body — every field is optional so the admin can toggle a
// single flag (pinned, isActive) without re-sending the rest. We
// distinguish "not provided" from "explicitly null" by using
// `.nullable().optional()` on the nullable columns.
const PatchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().min(1).max(8000).optional(),
  category: CategoryEnum.optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
  isActive: z.boolean().optional(),
  pinned: z.boolean().optional(),
  sourceUrl: z.string().url().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  const entry = await getLoreEntry(id);
  if (!entry) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ entry });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const updated = await updateLoreEntry(
    id,
    {
      title: data.title?.trim(),
      content: data.content?.trim(),
      category: data.category,
      tags: data.tags,
      priority: data.priority,
      isActive: data.isActive,
      pinned: data.pinned,
      sourceUrl: data.sourceUrl ?? undefined,
      expiresAt:
        data.expiresAt === undefined
          ? undefined
          : data.expiresAt === null
            ? null
            : new Date(data.expiresAt),
    },
    user.id
  );

  if (!updated) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ entry: updated });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  const ok = await deleteLoreEntry(id);
  if (!ok) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
