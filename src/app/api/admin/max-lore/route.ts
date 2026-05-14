// Admin CRUD for Max AI's Core Lore.
//
//   GET  /api/admin/max-lore         — list entries with optional filters
//   POST /api/admin/max-lore         — create a new entry
//
// Authorization: every request goes through `requireAdmin` so only
// the founder (or any user with `isAdmin = true`) can read or
// mutate the lore. Non-admins get a 403 with no leaked schema.
//
// The cache invalidation lives in `lib/max/lore.ts` — the helpers
// here (createLoreEntry / updateLoreEntry / deleteLoreEntry) call
// `bumpLoreVersion()` internally so callers don't have to remember.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import {
  ALL_CATEGORIES,
  createLoreEntry,
  listLoreEntries,
  type MaxLoreCategory,
} from "@/lib/max/lore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CategoryEnum = z.enum(ALL_CATEGORIES as [MaxLoreCategory, ...MaxLoreCategory[]]);

const CreateSchema = z.object({
  title: z.string().min(1).max(200),
  // Generous content cap — single entries can be a few paragraphs.
  // Guards against accidental megabyte pastes; the prompt budget
  // does the final trimming.
  content: z.string().min(1).max(8000),
  category: CategoryEnum,
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
  isActive: z.boolean().optional(),
  pinned: z.boolean().optional(),
  sourceUrl: z.string().url().nullable().optional(),
  // Accept ISO datetime strings; convert to Date in the handler.
  expiresAt: z.string().datetime().nullable().optional(),
});

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const url = new URL(req.url);
  const rawCategory = url.searchParams.get("category");
  const query = url.searchParams.get("q") ?? undefined;
  const category =
    rawCategory && ALL_CATEGORIES.includes(rawCategory as MaxLoreCategory)
      ? (rawCategory as MaxLoreCategory)
      : undefined;

  const entries = await listLoreEntries({ category, query });
  return NextResponse.json({ entries });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const parsed = CreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const entry = await createLoreEntry(
    {
      title: data.title.trim(),
      content: data.content.trim(),
      category: data.category,
      tags: data.tags,
      priority: data.priority,
      isActive: data.isActive,
      pinned: data.pinned,
      sourceUrl: data.sourceUrl ?? null,
      expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
    },
    user.id
  );

  return NextResponse.json({ entry }, { status: 201 });
}
