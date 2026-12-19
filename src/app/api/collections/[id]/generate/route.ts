import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { generateCollection, type LayerSpec } from "@/lib/mint/traits/generate";
import { revealScope, revealedIndexWhere } from "@/lib/marketplace/reveal";

export const dynamic = "force-dynamic";

// Run the generator, or read the result.
//
//   POST — generate the full collection from its trait layers and persist it.
//   GET  — the preview grid (paged), rarest first.
//
// ── WHAT "GENERATED" MEANS HERE ──
// Trait assignment, rarity and rank. NOT images. Assigning 10,000 pieces is
// ~25ms of arithmetic; compositing 10,000 PNGs is minutes of work that cannot
// live in a request, so GeneratedItem.imageUrl stays null here.
//
// THE RENDERER NOW EXISTS: POST /api/collections/[id]/render enqueues a
// batched job (lib/mint/traits/renderWorker) that composites a page at a time
// and fills imageUrl per piece — measured at ~9 minutes for 10,000. This route
// still renders nothing, and `imagesRendered` in the response is read from the
// collection rather than hardcoded, so a regenerate cannot report art that no
// longer matches the traits underneath it.

const PostSchema = z.object({
  /** Same seed + same layers → same collection, so a creator who regenerates a
   *  preview gets back the art they were shown. Omitted, one is derived from
   *  the collection id so a repeat POST is still reproducible. */
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
});

/** Stable seed from the collection id — deterministic, and never Math.random(),
 *  which would make "regenerate" mean "roll again" even when nothing changed. */
function seedFrom(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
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

  // Generation is the most expensive thing a creator can ask for on this
  // surface, and it writes up to `supply` rows.
  const limit = await rateLimit(`collections:generate:${user.id}`, {
    max: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const collection = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, supply: true, name: true },
  });
  if (!collection) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (collection.createdById !== user.id) {
    return NextResponse.json({ error: "NOT_YOURS" }, { status: 403 });
  }

  const layers = await prisma.traitLayer.findMany({
    where: { collectionId: id },
    orderBy: { zIndex: "asc" },
    // ⚠️ VALUES MUST BE ORDERED, and this is a correctness requirement rather
    // than tidiness. pickWeighted walks the array in order and subtracts
    // weights until the RNG draw is consumed, so the SAME seed against the
    // same values in a different order selects a different value. Postgres
    // does not promise a row order without ORDER BY, so an unordered read made
    // "same seed → same collection" — the property the whole engine is built
    // on — quietly untrue. Matches the ordering /traits GET already used.
    include: { values: { orderBy: { name: "asc" } } },
  });
  if (layers.length === 0) {
    return NextResponse.json(
      { error: "NO_LAYERS", message: "Add trait layers before generating." },
      { status: 409 }
    );
  }

  const spec: LayerSpec[] = layers.map((l) => ({
    name: l.name,
    zIndex: l.zIndex,
    required: l.required,
    values: l.values.map((v) => ({
      name: v.name,
      imageUrl: v.imageUrl,
      weight: v.weight,
    })),
  }));

  const seed = body.seed ?? seedFrom(id);
  const result = generateCollection({ layers: spec, supply: collection.supply, seed });

  if (!result.ok) {
    // The engine's `detail` is written for a creator to act on ("these layers
    // can make 144 unique pieces, but 10,000 were requested…"), so it is passed
    // through rather than flattened into a generic failure.
    return NextResponse.json(
      {
        error: result.reason,
        message: result.detail,
        maxCombinations: result.maxCombinations ?? null,
      },
      { status: 409 }
    );
  }

  // Replace any previous run. This clears GeneratedItem rows for THIS
  // collection only — the creator's own unminted draft output, regenerated on
  // request. It is guarded below so it can never touch a collection whose
  // pieces have been minted.
  const minted = await prisma.mint.count({ where: { collectionId: id } });
  if (minted > 0) {
    return NextResponse.json(
      {
        error: "ALREADY_MINTED",
        message: `${minted.toLocaleString()} pieces from this collection have already been minted. Regenerating would change the traits of art that is already on chain.`,
      },
      { status: 409 }
    );
  }

  // ── REFUSE TO REGENERATE UNDER A LIVE RENDER ──
  //
  // Regeneration replaces every GeneratedItem row. A render job running
  // against the old rows would then be writing art for pieces that no longer
  // exist, and its snapshotted `totalPieces` would no longer describe the
  // collection — which is how a job ends up unable to satisfy its own
  // progress constraint and never completing.
  //
  // The worker also clamps defensively, but a guard that only papers over the
  // symptom leaves the creator with a render whose output silently belongs to
  // a previous generation.
  const activeRender = await prisma.renderJob.findFirst({
    where: { collectionId: id, status: { in: ["QUEUED", "RUNNING"] } },
    select: { id: true, renderedPieces: true, totalPieces: true },
  });
  if (activeRender) {
    return NextResponse.json(
      {
        error: "RENDER_IN_PROGRESS",
        message: `This collection is being rendered right now (${activeRender.renderedPieces.toLocaleString()} of ${activeRender.totalPieces.toLocaleString()} pieces). Wait for it to finish, or cancel it, before regenerating.`,
      },
      { status: 409 }
    );
  }

  const rows = result.pieces.map((p) => ({
    collectionId: id,
    index: p.index,
    traits: p.traits,
    rarityScore: p.rarityScore,
    rarityRank: p.rarityRank,
  }));

  await prisma.$transaction(async (tx) => {
    await tx.generatedItem.deleteMany({ where: { collectionId: id } });
    // Chunked: a single createMany of 10,000+ rows risks the parameter limit,
    // and the whole thing is inside one transaction so a failure part-way
    // cannot leave a half-generated collection.
    const CHUNK = 1000;
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.generatedItem.createMany({ data: rows.slice(i, i + CHUNK) });
    }
  }, { timeout: 120_000 });

  // REGENERATING INVALIDATES ANY PREVIOUS RENDER. The GeneratedItem rows were
  // replaced above, so every imageUrl is null again and a collection that had
  // been fully rendered no longer is. Leaving imagesRendered true would claim
  // art exists for traits that were just thrown away.
  await prisma.collection.update({
    where: { id },
    data: { imagesRendered: false },
  });

  return NextResponse.json({
    ok: true,
    generated: rows.length,
    seed,
    maxCombinations: result.maxCombinations,
    // Stated rather than implied: assignment is done, art is not.
    imagesRendered: false,
    note: "Traits, rarity and ranking are generated. Item images are composited separately — start the render from the collection page.",
  });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  // 48 default, 200 ceiling. The ceiling is the load-bearing half: without it
  // a caller could ask for take=10000 and pull an entire collection's metadata
  // into one response, which is the thing pagination exists to prevent.
  // `|| default`: Number("x") is NaN, which Math.min/max pass straight to
  // Prisma's take/skip and a 500 (audit F186) — same guard as /minted.
  const take = Math.min(Math.max(Number(searchParams.get("take") ?? 48) || 48, 1), 200);
  const skip = Math.max(Number(searchParams.get("skip") ?? 0) || 0, 0);

  const viewer = await getCurrentUser();
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, minted: true, supply: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // ⚠️ UNMINTED PIECES STAY HIDDEN UNTIL MINT-OUT (audit F073). The paid mint
  // hands out the next sequential index, so a public rarity table of unminted
  // pieces let a buyer poll the quote until a top-ranked index came up and
  // mint only that one — and lifted the art before mint. The creator sees the
  // whole pool; everyone else sees what is minted (index < minted: indexes are
  // handed out in order and a reservation increments the counter), and the
  // full table once the drop is minted out.
  // The rule lives in src/lib/marketplace/reveal.ts, shared with the
  // marketplace item loader and metadata.json.
  const scope = await revealScope(c, viewer?.id);
  const revealAll = scope.all;
  const where = { collectionId: id, ...revealedIndexWhere(scope) };
  const [total, items] = await Promise.all([
    prisma.generatedItem.count({ where }),
    prisma.generatedItem.findMany({
      where,
      // Rarest first — the ordering a preview grid is actually read in.
      orderBy: { rarityRank: "asc" },
      skip,
      take,
      select: {
        index: true,
        traits: true,
        rarityScore: true,
        rarityRank: true,
        imageUrl: true,
      },
    }),
  ]);

  return NextResponse.json({
    total,
    skip,
    take,
    items: items.map((i) => ({
      index: i.index,
      traits: i.traits,
      rarityRank: i.rarityRank,
      rarityScore: Number(i.rarityScore.toFixed(4)),
      imageUrl: i.imageUrl,
    })),
    signedIn: !!viewer,
    // False while unminted pieces are withheld from this viewer.
    revealed: revealAll,
  });
}
