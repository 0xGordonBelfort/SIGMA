// The render worker — advances one job by one page.
//
// ── WHY A CURSOR AND NOT A LOOP ──
// Compositing 10,000 pieces cannot happen in a request, and it cannot happen
// in one background pass either: a serverless invocation has a wall clock. So
// the job carries `nextIndex`, a worker claims it, renders `pageSize` pieces,
// writes them, advances the cursor, and returns. A cron calls it again. The
// job is therefore resumable by construction — a crash mid-page re-renders
// that page, never skips it, because the cursor only moves AFTER the rows are
// written.
//
// ── WHAT COUNTS AS DONE ──
// `imagesRendered` on the collection flips true in exactly one place: when a
// page completes and no pieces are left without an imageUrl. Never optimistic,
// never set by the enqueue route.

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { s3, checkS3Env } from "@/lib/s3";
import {
  compositePiece,
  newLayerCache,
  RenderError,
  RENDER_PAGE_SIZE,
  type LayerImageCache,
  type RenderLayerSpec,
} from "./render";

export { RENDER_PAGE_SIZE };

/** Stop a job after this many consecutive failed pages. A job that cannot make
 *  progress should say so, not retry forever on every cron tick. */
export const MAX_ATTEMPTS = 5;

/** Wall-clock budget for ONE page, sized so several pages fit inside the
 *  cron's 60s invocation rather than one page consuming all of it. At the
 *  measured 53ms/piece a 100-piece page takes ~5s, so this is 4x headroom for
 *  a slow origin. A page that would overrun stops early and the next tick
 *  resumes from the cursor. */
const PAGE_TIME_BUDGET_MS = 20_000;

/** Pieces composited+uploaded in parallel within a page. Sized for the S3
 *  round trip, which dominates: compositing is ~3ms and the upload is
 *  hundreds. High enough to hide that latency, low enough that a page's
 *  in-flight PNGs stay a bounded working set. */
const RENDER_CONCURRENCY = 8;

/**
 * The statuses a worker may move a job OUT of.
 *
 * ⚠️ EVERY STATUS WRITE IN THIS FILE IS GUARDED BY THIS SET, VIA updateMany.
 * A plain `update` would let a page that was already in flight when the
 * creator cancelled write the job back to RUNNING / FAILED / COMPLETE — and
 * the cancelled job comes back to life on the next tick.
 *
 * This was fixed twice and missed four times: of the six status writes here,
 * two were guarded and four were not, which is the exact "fixed one call site
 * of N" shape that produces most of the regressions in this codebase. The
 * constant exists so the guard is one thing to get right instead of six, and
 * so a NEW status write that forgets it is visible as the odd one out.
 *
 * ⚠️ PROGRESS COLUMNS ARE GATED BY THIS TOO. This said nextIndex and
 * renderedPieces were not — and every write of them sits inside the same
 * status-guarded updateMany, so a page that finishes after a cancel records
 * neither its cursor nor its count. What survives a cancel is the pieces' own
 * imageUrl writes, which is what the GET route counts.
 */
const ACTIVE_STATUSES = ["QUEUED", "RUNNING", "FAILED"] as const;

/** How long a worker's claim on a RUNNING job is honoured before another may
 *  take it. Long enough that a slow page cannot be stolen mid-render, short
 *  enough that a killed worker's job is recoverable without an operator. */
const RENDER_LEASE_MS = 10 * 60_000;

export type PageResult = {
  jobId: string;
  collectionId: string;
  rendered: number;
  failed: number;
  status: string;
  done: boolean;
  error?: string;
  /** True when the page stopped on its wall-clock budget rather than running
   *  out of pieces. Surfaced so a run that renders 40 of a 100-piece page
   *  reads as "slow", not as "58 pieces failed silently". */
  budgetHit?: boolean;
};

/** Upload one composited piece and return its public URL. */
async function uploadPiece(args: {
  collectionId: string;
  index: number;
  png: Buffer;
}): Promise<string> {
  const env = checkS3Env();
  if (!env.ok) {
    throw new RenderError(
      "STORAGE_UNCONFIGURED",
      `Image storage is not configured (missing ${env.missing.join(", ")}).`
    );
  }
  // Deterministic key: re-rendering a piece OVERWRITES its own object rather
  // than orphaning the previous one. A timestamped key would leak a new object
  // on every retry and leave the old URL live.
  const key = `collections/${args.collectionId}/items/${args.index}.png`;
  await s3.send(
    new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
      Body: args.png,
      ContentType: "image/png",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
  const base = (process.env.NEXT_PUBLIC_S3_PUBLIC_URL ?? "").replace(/\/$/, "");
  return `${base}/${key}`;
}

/** Build the layer lookup once per page, not once per piece. */
async function layerSpecFor(collectionId: string): Promise<RenderLayerSpec[]> {
  const layers = await prisma.traitLayer.findMany({
    where: { collectionId },
    orderBy: { zIndex: "asc" },
    include: { values: { orderBy: { name: "asc" } } },
  });
  return layers.map((l) => ({
    name: l.name,
    zIndex: l.zIndex,
    values: new Map(l.values.map((v) => [v.name, v.imageUrl])),
  }));
}

/**
 * Render one page of the given job.
 *
 * Returns what happened rather than throwing for expected conditions — a cron
 * needs to distinguish "nothing to do" from "this job is broken", and an
 * exception flattens the two.
 */
export async function renderPage(jobId: string): Promise<PageResult> {
  const started = Date.now();

  const job = await prisma.renderJob.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      collectionId: true,
      status: true,
      pageSize: true,
      nextIndex: true,
      totalPieces: true,
      renderedPieces: true,
      attempts: true,
    },
  });
  if (!job) return { jobId, collectionId: "", rendered: 0, failed: 0, status: "MISSING", done: true };
  if (job.status === "COMPLETE" || job.status === "CANCELLED") {
    return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: job.status, done: true };
  }

  // Claim it, EXCLUSIVELY.
  //
  // ⚠️ THE COMMENT SAID "two concurrent workers cannot both take the same job"
  // AND THE PREDICATE ALLOWED EXACTLY THAT. ACTIVE_STATUSES includes RUNNING,
  // so a second worker matched a job the first was already rendering: both
  // wrote the same items, both counted them, and the later `rendered` total
  // overwrote the earlier. The mutual exclusion the comment names was never
  // implemented.
  //
  // Claiming only QUEUED/FAILED would fix that and lose something real: a
  // worker killed mid-job leaves its row at RUNNING forever, with no path back.
  // So RUNNING is claimable only once its LEASE has expired, which fixes the
  // race and recovers the crash in one predicate.
  const leaseCutoff = new Date(Date.now() - RENDER_LEASE_MS);
  const claimed = await prisma.renderJob.updateMany({
    where: {
      id: jobId,
      OR: [
        { status: { in: ["QUEUED", "FAILED"] } },
        { status: "RUNNING", startedAt: { lt: leaseCutoff } },
        // A RUNNING row that somehow has no startedAt cannot be aged out by
        // time, and leaving it unclaimable forever is the same dead end.
        { status: "RUNNING", startedAt: null },
      ],
    },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  if (claimed.count === 0) {
    return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: "CLAIMED_ELSEWHERE", done: false };
  }

  const collection = await prisma.collection.findUnique({
    where: { id: job.collectionId },
    select: { id: true, renderSize: true },
  });
  if (!collection) {
    await prisma.renderJob.updateMany({
      where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: "FAILED", lastError: "Collection no longer exists." },
    });
    return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: "FAILED", done: true, error: "NO_COLLECTION" };
  }

  // Pieces still missing art, from the cursor forward. Selecting on
  // `imageUrl: null` rather than purely on the cursor means a piece whose
  // upload failed last pass is picked up again instead of being stranded.
  const pieces = await prisma.generatedItem.findMany({
    where: { collectionId: job.collectionId, imageUrl: null, index: { gte: job.nextIndex } },
    orderBy: { index: "asc" },
    take: job.pageSize,
    select: { id: true, index: true, traits: true },
  });

  if (pieces.length === 0) {
    // Nothing left from the cursor. Confirm across the WHOLE collection before
    // declaring victory — a piece before the cursor could still be missing if
    // an earlier page half-failed.
    const remaining = await prisma.generatedItem.count({
      where: { collectionId: job.collectionId, imageUrl: null },
    });
    if (remaining > 0) {
      // Rewind and let the next tick sweep the stragglers.
      await prisma.renderJob.updateMany({
        where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
        data: { nextIndex: 0, status: "RUNNING" },
      });
      return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: "REWOUND", done: false };
    }
    const total = await prisma.generatedItem.count({ where: { collectionId: job.collectionId } });
    await prisma.$transaction([
      prisma.renderJob.updateMany({
        where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
        data: {
          status: "COMPLETE",
          finishedAt: new Date(),
          // CLAMPED, like the other two writers of this column.
          //
          // `total` is the collection's LIVE item count; `totalPieces` was
          // snapshotted when the job was enqueued. A regenerate to a larger
          // supply between those two moments makes total the bigger number,
          // and RenderJob_progress_bounded_ck (renderedPieces <= totalPieces)
          // then rejects the whole completion transaction — so the job could
          // never reach COMPLETE and would retry forever. Confirmed against
          // the live constraint before fixing.
          //
          // Two of the three writers already clamped; this one did not. That
          // shape — one call site of N missed — is the regression this
          // codebase produces most often, so all three now read identically.
          renderedPieces: Math.min(total, job.totalPieces),
          lastError: null,
          attempts: 0,
        },
      }),
      // THE ONLY PLACE THIS FLIPS TRUE.
      prisma.collection.update({
        where: { id: job.collectionId },
        data: { imagesRendered: true },
      }),
    ]);
    return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: "COMPLETE", done: true };
  }

  const layers = await layerSpecFor(job.collectionId);
  if (layers.length === 0) {
    await prisma.renderJob.updateMany({
      where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: "FAILED", lastError: "This collection has no trait layers to render from." },
    });
    return { jobId, collectionId: job.collectionId, rendered: 0, failed: 0, status: "FAILED", done: true, error: "NO_LAYERS" };
  }

  const cache: LayerImageCache = newLayerCache();
  let rendered = 0;
  let failed = 0;
  let firstError: string | undefined;
  /** Highest index that successfully wrote, and the LOWEST that failed. The
   *  cursor may only advance past a contiguous run of successes — see below. */
  let maxDone = job.nextIndex - 1;
  let minFailed: number | null = null;
  let budgetHit = false;

  // ── WARM THE CACHE BEFORE GOING WIDE ──
  // The first piece is rendered alone so its layer fetches populate the shared
  // cache. Starting N workers cold would have all N racing to fetch the SAME
  // handful of trait images simultaneously, defeating the memoisation that
  // makes this feasible at all.
  const [warm, ...restOfPage] = pieces;

  const renderOne = async (piece: { id: string; index: number; traits: unknown }) => {
    try {
      const png = await compositePiece({
        layers,
        traits: (piece.traits ?? {}) as Record<string, string>,
        size: collection.renderSize,
        cache,
      });
      const url = await uploadPiece({
        collectionId: job.collectionId,
        index: piece.index,
        png,
      });
      // Written per piece, not batched at the end of the page: a crash then
      // loses one piece's work rather than a hundred, and the `imageUrl: null`
      // filter above picks the loser up next pass.
      await prisma.generatedItem.update({
        where: { id: piece.id },
        data: { imageUrl: url },
      });
      rendered++;
      if (piece.index > maxDone) maxDone = piece.index;
    } catch (e) {
      failed++;
      const msg = e instanceof Error ? e.message : "unknown render failure";
      firstError ??= msg;
      if (minFailed === null || piece.index < minFailed) minFailed = piece.index;
      // A single bad trait image must not wedge the whole collection — the
      // page carries on and the failure is reported. The piece keeps
      // imageUrl null, so a later pass retries it.
    }
  };

  if (warm) await renderOne(warm);

  // ── BOUNDED CONCURRENCY ──
  //
  // Compositing is ~3ms; the S3 upload is the rest, and it is latency, not
  // work. Rendering serially therefore leaves the CPU idle waiting on the
  // network — measured at 581ms/piece end to end, which is 97 minutes for
  // 10,000 pieces and would blow the page budget at any sensible page size.
  //
  // Bounded rather than unbounded: a page of 100 firing 100 simultaneous
  // PutObjects would trip S3 rate limits and spike memory with 100 decoded
  // PNGs in flight. The limit keeps a page's working set small and
  // predictable.
  const workers = Array.from({ length: Math.min(RENDER_CONCURRENCY, restOfPage.length) }, async () => {
    for (;;) {
      if (Date.now() - started > PAGE_TIME_BUDGET_MS) {
        budgetHit = true;
        return;
      }
      const piece = restOfPage.shift();
      if (!piece) return;
      await renderOne(piece);
    }
  });
  await Promise.all(workers);

  const doneCount = await prisma.generatedItem.count({
    where: { collectionId: job.collectionId, imageUrl: { not: null } },
  });

  // ── FINISH IN THE SAME PASS THAT EXHAUSTS THE WORK ──
  //
  // Without this, a page that renders the final pieces leaves the job RUNNING
  // until the NEXT tick notices there is nothing left — so a finished
  // collection displays "Rendering 100 of 100…" for up to a full cron
  // interval. The completion check is cheap (one count) and the condition is
  // exact: no failures this page, and nothing anywhere still missing art.
  if (failed === 0) {
    const remaining = await prisma.generatedItem.count({
      where: { collectionId: job.collectionId, imageUrl: null },
    });
    if (remaining === 0) {
      await prisma.$transaction([
        // Guarded like the write below it: a cancel that landed mid-page must
        // not be flipped to COMPLETE. The collection flag still flips, and
        // correctly — every piece genuinely has art, whatever the job's own
        // status ended up saying.
        prisma.renderJob.updateMany({
          where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
          data: {
            status: "COMPLETE",
            finishedAt: new Date(),
            renderedPieces: Math.min(doneCount, job.totalPieces),
            nextIndex: maxDone + 1,
            lastError: null,
            attempts: 0,
          },
        }),
        prisma.collection.update({
          where: { id: job.collectionId },
          data: { imagesRendered: true },
        }),
      ]);
      return {
        jobId,
        collectionId: job.collectionId,
        rendered,
        failed,
        status: "COMPLETE",
        done: true,
        budgetHit,
      };
    }
  }

  // ── ADVANCE THE CURSOR ONLY OVER A CONTIGUOUS RUN OF SUCCESSES ──
  //
  // With pieces rendering concurrently, a later index can succeed while an
  // earlier one fails. Advancing to the highest success would step OVER the
  // failure; the next page would start beyond it and that piece would only be
  // recovered by the end-of-job rewind. Stopping at the lowest failure keeps
  // the retry immediate. A budget-interrupted page likewise resumes from the
  // first piece it did not reach.
  const nextCursor = minFailed !== null ? minFailed : maxDone + 1;

  const allFailed = rendered === 0 && failed > 0;
  const attempts = allFailed ? job.attempts + 1 : 0;
  const giveUp = attempts >= MAX_ATTEMPTS;

  // ⚠️ updateMany WITH A STATUS GUARD, NOT update.
  //
  // A cancel landing while this page was mid-render would otherwise be
  // overwritten right here: the page finishes, writes status RUNNING, and the
  // job the creator just stopped comes back to life on the next tick. The
  // cursor and the count ride in this same guarded call, so a cancelled job
  // records neither (this used to claim they were "recorded either way"); the
  // pieces' imageUrl writes are what persist.
  await prisma.renderJob.updateMany({
    where: { id: jobId, status: { in: [...ACTIVE_STATUSES] } },
    data: {
      nextIndex: nextCursor,
      renderedPieces: Math.min(doneCount, job.totalPieces),
      attempts,
      lastError: firstError ?? null,
      status: giveUp ? "FAILED" : "RUNNING",
      // ⚠️ AND THE LEASE IS RELEASED HERE. IT WAS TAKEN AND NEVER GIVEN BACK.
      //
      // `startedAt` had exactly ONE writer — the claim above — and this write
      // left it alone. So a job that finished a page perfectly well went back
      // to the pool still holding its own lease, and its NEXT pass was refused
      // by its own claim predicate for the full RENDER_LEASE_MS. The cron loop
      // (api/collections/cron/render) breaks on CLAIMED_ELSEWHERE, so the tick
      // ended after ONE page, and every tick for the next ten minutes did the
      // same. A 10,000-piece collection at pageSize 100 needs 100 pages: about
      // 25 minutes of real work, stretched to ~16.7 hours.
      //
      // `startedAt` is the LEASE HOLDER, not "when the job began" — nothing
      // reads it as a start time. (This said the GET route "selects it and never
      // returns it". It does return it, inside `job` — no client reads it:
      // CollectionRenderPanel's Progress type has no startedAt.) Null means "no worker holds this right now", which is exactly the
      // state a job is in between pages. The claim predicate already treats
      // a null-startedAt RUNNING row as claimable, and Postgres re-evaluates
      // the WHERE after taking the row lock, so two workers racing for a
      // released job still resolve to exactly one winner.
      startedAt: null,
      ...(giveUp ? { finishedAt: new Date() } : {}),
    },
  });

  return {
    jobId,
    collectionId: job.collectionId,
    rendered,
    failed,
    status: giveUp ? "FAILED" : "RUNNING",
    done: giveUp,
    error: firstError,
    budgetHit,
  };
}

/** Claim and advance the oldest CLAIMABLE unfinished job. Returns null when
 *  idle (or when every unfinished job is leased by a live worker). */
export async function renderNextJob(): Promise<PageResult | null> {
  // ⚠️ SKIP A LIVE LEASE, DO NOT STOP AT IT. This picked the oldest
  // QUEUED/RUNNING row unconditionally, so a RUNNING head whose lease was
  // still live (a worker killed at maxDuration before it released, say) came
  // back CLAIMED_ELSEWHERE — and the cron breaks on that, so every other
  // queued collection stalled behind it for up to RENDER_LEASE_MS. The filter
  // is renderPage's own claim predicate (minus FAILED, which this never
  // picked), so the row returned here is one renderPage can actually claim.
  const leaseCutoff = new Date(Date.now() - RENDER_LEASE_MS);
  const job = await prisma.renderJob.findFirst({
    where: {
      OR: [
        { status: "QUEUED" },
        { status: "RUNNING", startedAt: { lt: leaseCutoff } },
        { status: "RUNNING", startedAt: null },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!job) return null;
  return renderPage(job.id);
}
