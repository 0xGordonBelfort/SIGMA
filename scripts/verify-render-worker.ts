// End-to-end verification of the batched render job (Item 2).
//
// Real database, real S3, real compositing. Uploads trait art, generates a
// collection, then drives the worker page by page exactly as the cron does,
// asserting the progress contract at each step.
//
//   npx tsx --env-file=.env scripts/verify-render-worker.ts
//
// ⚠️ CREATES REAL ROWS AND LEAVES THEM. Nothing here deletes anything. The
// collection is marked in its name and left in place.

import sharp from "sharp";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { PrismaClient } from "@prisma/client";
import { s3 } from "../src/lib/s3";
import { generateCollection } from "../src/lib/mint/traits/generate";
import { renderPage } from "../src/lib/mint/traits/renderWorker";

const prisma = new PrismaClient();
let pass = 0;
let fail = 0;
function ok(label: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(
      `  ✗ ${label}${extra !== undefined ? ` → ${JSON.stringify(extra, (_k, v) => (typeof v === "bigint" ? String(v) : v))}` : ""}`
    );
  }
}

async function putSwatch(key: string, r: number, g: number, b: number, a: number) {
  const png = await sharp({
    create: { width: 320, height: 320, channels: 4, background: { r, g, b, alpha: a } },
  })
    .png()
    .toBuffer();
  await s3.send(
    new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET!,
      Key: key,
      Body: png,
      ContentType: "image/png",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
  return `${(process.env.NEXT_PUBLIC_S3_PUBLIC_URL ?? "").replace(/\/$/, "")}/${key}`;
}

async function main() {
  const stamp = Date.now();
  const prefix = `render-verify/${stamp}`;
  console.log("\n── uploading trait art to S3 ──");
  const urls = {
    bgVoid: await putSwatch(`${prefix}/bg-void.png`, 10, 10, 14, 1),
    bgBlue: await putSwatch(`${prefix}/bg-blue.png`, 20, 60, 160, 1),
    bgJade: await putSwatch(`${prefix}/bg-jade.png`, 16, 140, 90, 1),
    bodyA: await putSwatch(`${prefix}/body-a.png`, 240, 240, 250, 0.85),
    bodyB: await putSwatch(`${prefix}/body-b.png`, 120, 30, 200, 0.85),
    bodyC: await putSwatch(`${prefix}/body-c.png`, 255, 60, 90, 0.85),
    bgAmber: await putSwatch(`${prefix}/bg-amber.png`, 200, 140, 20, 1),
    accHalo: await putSwatch(`${prefix}/acc-halo.png`, 255, 240, 120, 0.6),
    accFangs: await putSwatch(`${prefix}/acc-fangs.png`, 255, 255, 255, 0.6),
  };
  console.log(`  uploaded 9 trait images under ${prefix}/`);

  const user = await prisma.user.findFirst({ select: { id: true } });
  if (!user) throw new Error("no user to own the collection");

  const SUPPLY = 30; // of 4 x 3 x 3 = 36 expressible combinations
  const PAGE = 7; // deliberately NOT a divisor of 30 — the last page is partial

  console.log("\n── collection + traits + generation ──");
  const collection = await prisma.collection.create({
    data: {
      slug: `render-verify-${stamp}`,
      name: `Render Verify ${stamp}`,
      symbol: "RVFY",
      description: "Verification harness collection for the batched render pipeline. Not a real drop.",
      currency: "SOL",
      mintPrice: 0n,
      supply: SUPPLY,
      createdById: user.id,
      renderSize: 256,
      avatarUrl: urls.bgVoid,
      bannerUrl: urls.bgBlue,
    },
    select: { id: true, renderSize: true, imagesRendered: true },
  });
  ok("a new collection starts with imagesRendered false", collection.imagesRendered === false);

  const spec = [
    {
      name: "Background",
      zIndex: 0,
      required: true,
      values: [
        { name: "Void", imageUrl: urls.bgVoid, weight: 1 },
        { name: "Blue", imageUrl: urls.bgBlue, weight: 8 },
        { name: "Jade", imageUrl: urls.bgJade, weight: 4 },
        { name: "Amber", imageUrl: urls.bgAmber, weight: 6 },
      ],
    },
    {
      name: "Body",
      zIndex: 1,
      required: true,
      values: [
        { name: "Alpha", imageUrl: urls.bodyA, weight: 5 },
        { name: "Beta", imageUrl: urls.bodyB, weight: 5 },
        { name: "Gamma", imageUrl: urls.bodyC, weight: 5 },
      ],
    },
    {
      name: "Accessory",
      zIndex: 2,
      required: false,
      values: [
        { name: "Halo", imageUrl: urls.accHalo, weight: 3 },
        { name: "Fangs", imageUrl: urls.accFangs, weight: 2 },
      ],
    },
  ];

  for (const l of spec) {
    await prisma.traitLayer.create({
      data: {
        collectionId: collection.id,
        name: l.name,
        zIndex: l.zIndex,
        required: l.required,
        values: { create: l.values.map((v) => ({ name: v.name, imageUrl: v.imageUrl, weight: v.weight })) },
      },
    });
  }

  const gen = generateCollection({ layers: spec, supply: SUPPLY, seed: 12345 });
  if (!gen.ok) throw new Error(`generate failed: ${gen.reason} ${gen.detail}`);
  await prisma.generatedItem.createMany({
    data: gen.pieces.map((p) => ({
      collectionId: collection.id,
      index: p.index,
      traits: p.traits,
      rarityScore: p.rarityScore,
      rarityRank: p.rarityRank,
    })),
  });
  ok(`generated ${SUPPLY} pieces`, gen.pieces.length === SUPPLY, gen.pieces.length);

  const preRender = await prisma.generatedItem.count({
    where: { collectionId: collection.id, imageUrl: { not: null } },
  });
  ok("no piece has an image before rendering", preRender === 0, preRender);

  console.log("\n── the job, driven page by page as the cron does ──");
  const job = await prisma.renderJob.create({
    data: { collectionId: collection.id, totalPieces: SUPPLY, pageSize: PAGE },
    select: { id: true, status: true },
  });
  ok("job enqueues as QUEUED", job.status === "QUEUED", job.status);

  // A second active job must be refused by the partial unique index.
  let dup: string | null = null;
  try {
    await prisma.renderJob.create({ data: { collectionId: collection.id, totalPieces: SUPPLY } });
  } catch (e) {
    dup = (e as { code?: string }).code ?? "err";
  }
  ok("a SECOND active job for the same collection is refused", dup !== null, dup);

  let ticks = 0;
  const seen: number[] = [];
  let stalled: string | null = null;
  const t0 = Date.now();
  for (;;) {
    if (ticks++ > 20) break;
    const r = await renderPage(job.id);
    const done = await prisma.generatedItem.count({
      where: { collectionId: collection.id, imageUrl: { not: null } },
    });
    seen.push(done);
    console.log(`     tick ${ticks}: status=${r.status} rendered=${r.rendered} failed=${r.failed} total_done=${done}/${SUPPLY}`);
    if (r.status === "COMPLETE" || r.status === "FAILED") break;
    // ⚠️ CLAIMED_ELSEWHERE IS A STOP, AND IT IS A FAILURE.
    // Nothing else holds this job — this loop is the only worker — so a refusal
    // to claim means the job is refusing ITSELF, which is exactly what an
    // unreleased lease does. The old loop treated it as "keep going": it spun
    // the remaining ticks doing nothing, and then the resume section below
    // created a SECOND job for a collection whose first was still active,
    // hitting the P2002 this very file asserts at "a SECOND active job for the
    // same collection is refused" — an unhandled throw partway through the run.
    if (r.status === "CLAIMED_ELSEWHERE") {
      stalled = `renderPage refused its own job at tick ${ticks} — the lease was taken and not released`;
      break;
    }
  }
  const elapsed = Date.now() - t0;

  ok("the worker never refuses its own job", stalled === null, stalled ?? "");
  // ⚠️ NON-VACUITY. The two shape assertions below hold trivially when nothing
  // renders after page 1: a one-element `seen` is monotonic and is <= pageSize.
  // They passed BECAUSE the pipeline had stalled. Require the run to have
  // actually finished the supply before believing either of them.
  const finalDone = seen.length > 0 ? seen[seen.length - 1] : 0;
  ok(
    `the run actually rendered the whole supply (${finalDone}/${SUPPLY} in ${ticks} tick(s))`,
    finalDone === SUPPLY,
    seen
  );
  ok(
    `and needed more than one page to do it (${seen.length} page(s), pageSize ${PAGE})`,
    SUPPLY <= PAGE || seen.length > 1,
    seen
  );

  ok("progress is monotonic (never goes backwards)", seen.every((v, i) => i === 0 || v >= seen[i - 1]), seen);
  ok(
    `no single page rendered more than pageSize (${PAGE})`,
    seen.every((v, i) => (i === 0 ? v <= PAGE : v - seen[i - 1] <= PAGE)),
    seen
  );

  const finalJob = await prisma.renderJob.findUnique({
    where: { id: job.id },
    select: { status: true, renderedPieces: true, totalPieces: true, nextIndex: true, lastError: true, finishedAt: true },
  });
  const finalCollection = await prisma.collection.findUnique({
    where: { id: collection.id },
    select: { imagesRendered: true },
  });
  const withImages = await prisma.generatedItem.count({
    where: { collectionId: collection.id, imageUrl: { not: null } },
  });

  console.log(`\n     ${SUPPLY} pieces in ${ticks} pages, ${elapsed}ms (${(elapsed / SUPPLY).toFixed(0)}ms/piece incl. upload)`);
  ok("job reaches COMPLETE", finalJob?.status === "COMPLETE", finalJob);
  ok(`every one of the ${SUPPLY} pieces has an imageUrl`, withImages === SUPPLY, withImages);
  ok("renderedPieces matches the row count", finalJob?.renderedPieces === SUPPLY, finalJob?.renderedPieces);
  ok("imagesRendered flipped true ONLY at completion", finalCollection?.imagesRendered === true);
  ok("finishedAt is stamped", !!finalJob?.finishedAt);
  ok("no error recorded", finalJob?.lastError === null, finalJob?.lastError);
  ok(
    `it took more than one page (proving batching, ${Math.ceil(SUPPLY / PAGE)} expected)`,
    ticks >= Math.ceil(SUPPLY / PAGE),
    { ticks, expected: Math.ceil(SUPPLY / PAGE) }
  );

  console.log("\n── the rendered art is real and distinct ──");
  const sample = await prisma.generatedItem.findMany({
    where: { collectionId: collection.id },
    orderBy: { index: "asc" },
    take: 3,
    select: { index: true, imageUrl: true, traits: true },
  });
  for (const s of sample) {
    const res = await fetch(s.imageUrl!);
    const buf = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(buf).metadata();
    ok(
      `piece #${s.index} is a real ${collection.renderSize}px PNG at its URL (${JSON.stringify(s.traits)})`,
      res.ok && meta.format === "png" && meta.width === collection.renderSize,
      { status: res.status, format: meta.format, w: meta.width }
    );
  }

  console.log("\n── re-running a COMPLETE job is a no-op ──");
  const again = await renderPage(job.id);
  ok("a completed job does no further work", again.rendered === 0 && again.done, again);

  console.log("\n── resumability: a piece losing its image is re-rendered ──");
  {
    const victim = await prisma.generatedItem.findFirst({
      where: { collectionId: collection.id },
      orderBy: { index: "desc" },
      select: { id: true, index: true },
    });
    // Clearing ONE imageUrl simulates a page that half-failed. Not a delete —
    // the row stays, its art pointer is blanked and then restored.
    await prisma.generatedItem.update({ where: { id: victim!.id }, data: { imageUrl: null } });
    const resume = await prisma.renderJob.create({
      data: { collectionId: collection.id, totalPieces: SUPPLY, pageSize: PAGE },
      select: { id: true },
    });
    let r = await renderPage(resume.id);
    let guard = 0;
    while (r.status !== "COMPLETE" && r.status !== "FAILED" && guard++ < 10) r = await renderPage(resume.id);
    const restored = await prisma.generatedItem.findUnique({
      where: { id: victim!.id },
      select: { imageUrl: true },
    });
    ok("the one missing piece is re-rendered", !!restored?.imageUrl, restored);
    ok("the resumed job completes", r.status === "COMPLETE", r.status);
  }

  await prisma.collection.update({
    where: { id: collection.id },
    data: {
      description:
        "Verification harness collection for the batched render pipeline (Item 2). Retained for audit — never a real drop.",
    },
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log("\nNOTE: rows and S3 objects created here are LEFT IN PLACE. Nothing was deleted.");
  await prisma.$disconnect();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
