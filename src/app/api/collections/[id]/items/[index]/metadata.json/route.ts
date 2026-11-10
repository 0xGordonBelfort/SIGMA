import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/collections/[id]/items/[index]/metadata.json — one piece's
 * metadata, the `uri` an mpl-core asset points at.
 *
 * Reads the GeneratedItem when the collection has been generated (traits →
 * attributes, the rendered image when the worker has written it) and falls
 * back to the collection's own art when it has not, so a collection can mint
 * before its pieces are composited and the URI never 404s for a real index.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; index: string }> }) {
  const { id, index } = await params;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0) return NextResponse.json({ error: "BAD_INDEX" }, { status: 400 });
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { name: true, symbol: true, description: true, avatarUrl: true, supply: true, royaltyBps: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (i >= c.supply) return NextResponse.json({ error: "BEYOND_SUPPLY" }, { status: 404 });
  const item = await prisma.generatedItem.findUnique({
    where: { collectionId_index: { collectionId: id, index: i } },
    select: { traits: true, imageUrl: true, rarityRank: true },
  });
  const traits = (item?.traits ?? {}) as Record<string, unknown>;
  const attributes = Object.entries(traits).map(([trait_type, value]) => ({ trait_type, value: String(value) }));
  return NextResponse.json(
    {
      name: `${c.name} #${i}`,
      symbol: c.symbol,
      description: c.description ?? "",
      image: item?.imageUrl ?? c.avatarUrl ?? undefined,
      attributes,
      seller_fee_basis_points: 100 + c.royaltyBps,
      properties: { category: "image", rarityRank: item?.rarityRank ?? undefined },
    },
    { headers: { "cache-control": "public, max-age=60, s-maxage=60" } }
  );
}
