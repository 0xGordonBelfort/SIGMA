import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { maxCombinations } from "@/lib/mint/traits/generate";
import { isOwnUploadUrl } from "@/lib/validation/url";

export const dynamic = "force-dynamic";

// Trait layers for a generative collection.
//
//   GET  — the current definition, plus how many unique pieces it can express.
//   PUT  — REPLACE the whole definition in one transaction.
//
// PUT replaces rather than patches on purpose. A creator edits this as one
// document (reorder layers, rename a value, retune weights), and a patch API
// for a nested structure invites half-applied states — a layer renamed but its
// values still pointing at the old one. One atomic replace has no such middle.
//
// ⚠️ REPLACING IS BLOCKED ONCE PIECES EXIST. GeneratedItem rows reference trait
// names as data, so changing the layers underneath them would leave a
// generated collection describing traits that no longer exist, with rarity
// computed against a distribution that no longer applies. Regenerate instead.

const TRAIT_IMAGE_NOT_UPLOADED = "TRAIT_IMAGE_NOT_UPLOADED";

const ValueSchema = z.object({
  name: z.string().trim().min(1).max(48),
  /** MUST be a Sigma upload (NEXT_PUBLIC_S3_PUBLIC_URL/<key>, what every
   *  /api/upload/* route returns). The render worker fetches this server-side,
   *  so an arbitrary URL was a blind SSRF into whatever the worker can reach
   *  (cloud metadata, internal hosts) — audit #27. render.ts re-checks it for
   *  rows written before this guard. */
  imageUrl: z
    .string()
    .url()
    .max(600)
    .refine(isOwnUploadUrl, { message: TRAIT_IMAGE_NOT_UPLOADED }),
  /** RELATIVE weight, not a percentage. Must be > 0 — a zero-weight value can
   *  never be selected, and carrying an unselectable option silently is worse
   *  than refusing it. Mirrored by a CHECK on the column. */
  weight: z.number().int().min(1).max(1_000_000).default(1),
});

const LayerSchema = z.object({
  name: z.string().trim().min(1).max(48),
  zIndex: z.number().int().min(0).max(999),
  /** false → the generator may leave this layer empty, which is how "no
   *  accessory" becomes a legitimate and often rare outcome. */
  required: z.boolean().default(true),
  values: z.array(ValueSchema).min(1).max(500),
});

const PutSchema = z.object({
  layers: z.array(LayerSchema).min(1).max(50),
});

async function ownedCollection(id: string, userId: string) {
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { id: true, createdById: true, supply: true },
  });
  if (!c) return { err: NextResponse.json({ error: "NOT_FOUND" }, { status: 404 }) };
  if (c.createdById !== userId) {
    return { err: NextResponse.json({ error: "NOT_YOURS" }, { status: 403 }) };
  }
  return { c };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  // CREATOR ONLY. This returns every trait image URL and every rarity weight —
  // the unreleased art and the exact odds of a collection that has not dropped
  // yet. Public, it would let anyone pre-compute the rarity table (and lift
  // the art) before mint. The generated PREVIEW is a separate, deliberately
  // public read; the recipe is not.
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const owned = await ownedCollection(id, user.id);
  if (owned.err) return owned.err;

  const layers = await prisma.traitLayer.findMany({
    where: { collectionId: id },
    orderBy: { zIndex: "asc" },
    include: { values: { orderBy: { name: "asc" } } },
  });
  const spec = layers.map((l) => ({
    name: l.name,
    zIndex: l.zIndex,
    required: l.required,
    values: l.values.map((v) => ({
      name: v.name,
      imageUrl: v.imageUrl,
      weight: v.weight,
    })),
  }));
  return NextResponse.json({
    layers: spec,
    // Surfaced so the UI can say "these layers make N unique pieces" BEFORE
    // the creator sets a supply and discovers the ceiling by being refused.
    maxCombinations: spec.length ? maxCombinations(spec) : 0,
  });
}

export async function PUT(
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

  const limit = await rateLimit(`traits:put:${user.id}`, { max: 60, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const owned = await ownedCollection(id, user.id);
  if (owned.err) return owned.err;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const parsed = PutSchema.safeParse(raw);
  if (!parsed.success) {
    // Named separately so the creator learns WHY: the art has to be uploaded
    // through Sigma first, not linked from elsewhere.
    if (parsed.error.issues.some((i) => i.message === TRAIT_IMAGE_NOT_UPLOADED)) {
      return NextResponse.json(
        {
          error: TRAIT_IMAGE_NOT_UPLOADED,
          message: "Trait images must be uploaded to Sigma. External image links are not accepted.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const body = parsed.data;

  // Duplicates would hit the unique indexes mid-transaction and surface as an
  // opaque P2002. Caught here so the creator is told which name collided.
  const names = body.layers.map((l) => l.name.toLowerCase());
  const dupName = names.find((n, i) => names.indexOf(n) !== i);
  if (dupName) {
    return NextResponse.json(
      { error: "DUPLICATE_LAYER", message: `Two layers are both called "${dupName}".` },
      { status: 400 }
    );
  }
  const zs = body.layers.map((l) => l.zIndex);
  const dupZ = zs.find((z, i) => zs.indexOf(z) !== i);
  if (dupZ !== undefined) {
    return NextResponse.json(
      {
        error: "DUPLICATE_ZINDEX",
        message: `Two layers share layer order ${dupZ}. Layers composite in this order, so it has to be unique.`,
      },
      { status: 400 }
    );
  }
  for (const l of body.layers) {
    const vn = l.values.map((v) => v.name.toLowerCase());
    const dv = vn.find((n, i) => vn.indexOf(n) !== i);
    if (dv) {
      return NextResponse.json(
        { error: "DUPLICATE_VALUE", message: `Layer "${l.name}" has two values called "${dv}".` },
        { status: 400 }
      );
    }
  }

  const already = await prisma.generatedItem.count({ where: { collectionId: id } });
  if (already > 0) {
    return NextResponse.json(
      {
        error: "ALREADY_GENERATED",
        message: `This collection already has ${already.toLocaleString()} generated pieces. Regenerate to change the traits — editing them underneath existing pieces would leave those pieces describing traits that no longer exist.`,
      },
      { status: 409 }
    );
  }

  await prisma.$transaction(async (tx) => {
    // Replace = clear then write. This removes TraitLayer/TraitValue rows,
    // which is deliberate and in scope: they are the creator's own working
    // draft for their own unminted collection, not platform data, and the
    // route refuses entirely once anything has been generated from them.
    await tx.traitValue.deleteMany({
      where: { layer: { collectionId: id } },
    });
    await tx.traitLayer.deleteMany({ where: { collectionId: id } });

    for (const l of body.layers) {
      await tx.traitLayer.create({
        data: {
          collectionId: id,
          name: l.name,
          zIndex: l.zIndex,
          required: l.required,
          values: {
            create: l.values.map((v) => ({
              name: v.name,
              imageUrl: v.imageUrl,
              weight: v.weight,
            })),
          },
        },
      });
    }
  }, {
    // 50 layers x 500 values is 25,000 rows of nested creates, comfortably
    // past Prisma's default 5s interactive-transaction timeout. The sibling
    // generate route already passes one; this route writing far more rows
    // without it was the oversight.
    timeout: 120_000,
  });

  const spec = body.layers.map((l) => ({
    name: l.name,
    zIndex: l.zIndex,
    required: l.required,
    values: l.values,
  }));
  const combos = maxCombinations(spec);
  return NextResponse.json({
    ok: true,
    layers: body.layers.length,
    maxCombinations: combos,
    // Told UP FRONT rather than at generate time. A creator who has set a
    // supply of 10,000 over layers that can express 144 should learn it while
    // editing the layers, not after pressing Generate.
    supplyAchievable: combos >= owned.c!.supply,
    supply: owned.c!.supply,
  });
}
