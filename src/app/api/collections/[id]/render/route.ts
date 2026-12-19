// Image rendering for a generated collection.
//
//   POST — enqueue a render (creator only). Returns immediately; the work is
//          done by the worker, a page at a time.
//   GET  — progress, for the create flow's "Rendering 240 of 10,000…".
//
// ⚠️ POST NEVER COMPOSITES. A 10,000-piece render is minutes of work and
// cannot live in a request — a button that waits for it is a button that
// hangs. This enqueues and returns; everything the UI shows afterwards comes
// from GET.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { RENDER_PAGE_SIZE } from "@/lib/mint/traits/render";
import { renderErrorCopy } from "@/lib/mint/viewerCopy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PostSchema = z.object({
  /** Pieces per worker pass. Bounded here and again by
   *  RenderJob_pageSize_sane_ck at the database. */
  pageSize: z.number().int().min(1).max(1000).optional(),
});

async function ownedCollection(id: string, userId: string) {
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, supply: true, imagesRendered: true },
  });
  if (!c) return { err: NextResponse.json({ error: "NOT_FOUND" }, { status: 404 }) };
  if (c.createdById !== userId) {
    return { err: NextResponse.json({ error: "NOT_YOURS" }, { status: 403 }) };
  }
  return { c };
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const limit = await rateLimit(`collections:render:${user.id}`, {
    max: 20,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const owned = await ownedCollection(id, user.id);
  if (owned.err) return owned.err;

  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const total = await prisma.generatedItem.count({ where: { collectionId: id } });
  if (total === 0) {
    return NextResponse.json(
      {
        error: "NOT_GENERATED",
        message: "Generate the collection's traits before rendering its art.",
      },
      { status: 409 }
    );
  }

  // An existing active job is returned rather than refused — pressing Render
  // twice should show the job already running, not an error.
  const active = await prisma.renderJob.findFirst({
    where: { collectionId: id, status: { in: ["QUEUED", "RUNNING"] } },
    select: { id: true, status: true, renderedPieces: true, totalPieces: true },
  });
  if (active) {
    return NextResponse.json({ ok: true, job: active, alreadyRunning: true });
  }

  try {
    const job = await prisma.renderJob.create({
      data: {
        collectionId: id,
        totalPieces: total,
        pageSize: body.pageSize ?? RENDER_PAGE_SIZE,
        // Start from zero: the worker filters on `imageUrl: null`, so an
        // already-rendered piece is skipped rather than redone.
        nextIndex: 0,
      },
      select: { id: true, status: true, renderedPieces: true, totalPieces: true, pageSize: true },
    });
    return NextResponse.json({ ok: true, job, alreadyRunning: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    // The partial unique index — another request enqueued between the check
    // above and this insert.
    if (msg.includes("Unique constraint") || msg.includes("P2002")) {
      const existing = await prisma.renderJob.findFirst({
        where: { collectionId: id, status: { in: ["QUEUED", "RUNNING"] } },
        select: { id: true, status: true, renderedPieces: true, totalPieces: true },
      });
      return NextResponse.json({ ok: true, job: existing, alreadyRunning: true });
    }
    // Old: `message: msg || "unknown"` — the raw Prisma / Postgres text went
    // to the creator. Logged here; the creator gets fixed copy.
    console.error("[collections/render] enqueue failed:", msg || e);
    return NextResponse.json(
      { error: "ENQUEUE_FAILED", message: "Couldn't start the render — try again shortly." },
      { status: 500 }
    );
  }
}

// DELETE — cancel the active render.
//
// Added because the copy already promised it: the generate route tells a
// creator to "wait for it to finish, or cancel it", and RenderJobStatus
// carries a CANCELLED state described as "stopped by the creator". Neither was
// reachable — a wedged or unwanted render could only be waited out. A
// user-facing instruction naming an action that does not exist is worse than
// not offering the action.
//
// Cancelling does NOT undo work: pieces already composited keep their art, and
// a later render resumes from what is missing. Nothing is deleted.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const owned = await ownedCollection(id, user.id);
  if (owned.err) return owned.err;

  // Guarded on the job still being active so a cancel racing a completion
  // cannot un-complete a finished render.
  const res = await prisma.renderJob.updateMany({
    where: { collectionId: id, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "CANCELLED", finishedAt: new Date() },
  });
  if (res.count === 0) {
    return NextResponse.json(
      { error: "NO_ACTIVE_RENDER", message: "There is no render running for this collection." },
      { status: 409 }
    );
  }
  return NextResponse.json({
    ok: true,
    cancelled: res.count,
    note: "Pieces already rendered keep their art. Starting again picks up only what is missing.",
  });
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const collection = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, imagesRendered: true, supply: true },
  });
  if (!collection) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const job = await prisma.renderJob.findFirst({
    where: { collectionId: id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      totalPieces: true,
      renderedPieces: true,
      pageSize: true,
      lastError: true,
      attempts: true,
      startedAt: true,
      finishedAt: true,
    },
  });

  // Counted from the rows, not from the job's own tally — the rows are the
  // truth, and a progress bar that disagrees with the grid beside it is worse
  // than no progress bar.
  const [total, withImages] = await Promise.all([
    prisma.generatedItem.count({ where: { collectionId: id } }),
    prisma.generatedItem.count({ where: { collectionId: id, imageUrl: { not: null } } }),
  ]);

  return NextResponse.json({
    imagesRendered: collection.imagesRendered,
    total,
    rendered: withImages,
    percent: total > 0 ? Math.floor((withImages / total) * 100) : 0,
    // The exact string the create flow shows, built here so every surface
    // words it identically.
    label:
      total === 0
        ? "Nothing generated yet"
        : withImages >= total
          ? `All ${total.toLocaleString()} pieces rendered`
          : `Rendering ${withImages.toLocaleString()} of ${total.toLocaleString()}…`,
    // `lastError` on the row is the worker's raw exception text, an operator
    // note; the wire carries viewer copy (renderErrorCopy, viewerCopy.ts).
    job: job ? { ...job, lastError: renderErrorCopy(job.lastError) } : null,
  });
}
