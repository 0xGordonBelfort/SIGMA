// Cue-card ♥ ledger — persistence for the locked-grammar cards' heart
// economy (useCardEngagement). Hearts were localStorage-only and reverted
// on reload across every cue surface.
//
// GET  /api/cue-hearts?ids=a,b,c -> { counts: {id: n}, heartedRecently:
//      [{id, at}] } — batch hydrate for a page of cards (counts are the
//      ledger totals; heartedRecently = the CALLER's hearts inside the 1h
//      cooldown window, so the cooldown holds across devices).
// POST /api/cue-hearts { id }    -> record a heart. 429 + remainingMs when
//      the caller hearted this subject within the last hour (the same
//      sigma:heart:<id> convention the client enforces locally).
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";

const HEART_COOLDOWN_MS = 60 * 60 * 1000;
const MAX_BATCH = 120;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_BATCH);
  if (!ids.length) {
    return NextResponse.json({ counts: {}, heartedRecently: [] });
  }
  const me = await getCurrentUser();
  const [grouped, mine] = await Promise.all([
    prisma.cueHeart.groupBy({
      by: ["subjectId"],
      where: { subjectId: { in: ids } },
      _count: { subjectId: true },
    }),
    me
      ? prisma.cueHeart.findMany({
          where: {
            userId: me.id,
            subjectId: { in: ids },
            createdAt: { gt: new Date(Date.now() - HEART_COOLDOWN_MS) },
          },
          select: { subjectId: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.subjectId] = g._count.subjectId;
  // Newest-first ordering means the first row per subject wins.
  const seen = new Set<string>();
  const heartedRecently = mine
    .filter((r) => !seen.has(r.subjectId) && seen.add(r.subjectId))
    .map((r) => ({ id: r.subjectId, at: r.createdAt.toISOString() }));
  return NextResponse.json({ counts, heartedRecently });
}

const PostSchema = z.object({ id: z.string().min(1).max(160) });

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const last = await prisma.cueHeart.findFirst({
    where: { userId: user.id, subjectId: body.id },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (last) {
    const elapsed = Date.now() - last.createdAt.getTime();
    if (elapsed < HEART_COOLDOWN_MS) {
      return NextResponse.json(
        { error: "COOLDOWN", remainingMs: HEART_COOLDOWN_MS - elapsed },
        { status: 429 }
      );
    }
  }
  await prisma.cueHeart.create({
    data: { userId: user.id, subjectId: body.id },
  });
  const count = await prisma.cueHeart.count({
    where: { subjectId: body.id },
  });
  return NextResponse.json({ ok: true, count });
}
