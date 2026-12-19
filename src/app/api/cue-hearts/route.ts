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
import { rateLimit } from "@/lib/rateLimit";

const HEART_COOLDOWN_MS = 60 * 60 * 1000;
const MAX_BATCH = 120;

// Flood cap ACROSS subjects. The 1h cooldown below is per-subject, so nothing
// stopped a scripted client from minting rows against unlimited distinct ids.
// Sized like the other social toggles (rateLimit.ts SOCIAL_LIMITS.like) — far
// above any human tap rate, so it only bounds runaway/scripted clients.
const HEART_FLOOD_LIMIT = { max: 120, windowMs: 60_000 } as const;
// Race backstop for the read-then-write cooldown below. CueHeart has no
// uniqueness constraint to lean on, so N parallel POSTs for one subject can all
// read "no recent row" and all insert. This short in-process window closes that
// (concurrent requests land milliseconds apart) WITHOUT owning the cooldown —
// the DB check remains the 1h authority, and a short window means a failed
// insert doesn't lock the subject out for an hour.
const HEART_RACE_WINDOW_MS = 10_000;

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
  const flood = await rateLimit(`cue-heart:${user.id}`, HEART_FLOOD_LIMIT);
  if (!flood.ok) {
    // Carries `remainingMs` as well as the house `retryAfterMs`: useCardEngagement
    // re-aligns its local heart stamp from `remainingMs` on ANY 429, and would
    // otherwise assume the full hour and lock the tapped card out for it.
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        retryAfterMs: flood.retryAfterMs,
        remainingMs: flood.retryAfterMs,
      },
      {
        status: 429,
        headers: { "retry-after": String(Math.ceil(flood.retryAfterMs / 1000)) },
      }
    );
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
  const inflight = await rateLimit(`cue-heart:${user.id}:${body.id}`, {
    max: 1,
    windowMs: HEART_RACE_WINDOW_MS,
  });
  if (!inflight.ok) {
    return NextResponse.json(
      { error: "COOLDOWN", remainingMs: inflight.retryAfterMs },
      { status: 429 }
    );
  }
  await prisma.cueHeart.create({
    data: { userId: user.id, subjectId: body.id },
  });
  const count = await prisma.cueHeart.count({
    where: { subjectId: body.id },
  });
  return NextResponse.json({ ok: true, count });
}
