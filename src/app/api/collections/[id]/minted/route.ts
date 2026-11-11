// GET /api/collections/[id]/minted?skip=&take= — the MINTED pieces of a
// collection, newest first, paged. Feeds the mint surface
// (/collections/[slug]/mint), the destination of every marketplace
// collection card.
//
// ⚠️ MINTED, NOT GENERATED. /api/collections/[id]/generate lists the
// GeneratedItem pool — every piece the trait engine assigned, minted or not.
// The mint surface promises "all minted pieces", so this reads the Mint
// catalog (CONFIRMED rows only — a PENDING row has no receipt yet) and joins
// each row's art through Mint.itemIndex → GeneratedItem.index. A mint that
// carried no generated piece (itemIndex null) is still a minted piece: it is
// listed with no art rather than dropped.
//
// Public and read-only, like the generate GET: a browse surface never 401s.
// Same 48 default / 200 ceiling as that route, for the same reason.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const take = Math.min(Math.max(Number(searchParams.get("take") ?? 48) || 48, 1), 200);
  const skip = Math.max(Number(searchParams.get("skip") ?? 0) || 0, 0);

  const where = { collectionId: id, status: "CONFIRMED" as const };
  const [total, mints] = await Promise.all([
    prisma.mint.count({ where }),
    prisma.mint.findMany({
      where,
      orderBy: [{ mintedAt: "desc" }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        chain: true,
        itemIndex: true,
        mintAddress: true,
        tokenId: true,
        ownerWallet: true,
        mintedAt: true,
      },
    }),
  ]);

  const indices = mints
    .map((m) => m.itemIndex)
    .filter((i): i is number => i != null);
  const art = indices.length
    ? await prisma.generatedItem.findMany({
        where: { collectionId: id, index: { in: indices } },
        select: { index: true, imageUrl: true, rarityRank: true },
      })
    : [];
  const byIndex = new Map(art.map((a) => [a.index, a]));

  return NextResponse.json({
    total,
    skip,
    take,
    items: mints.map((m) => {
      const a = m.itemIndex != null ? byIndex.get(m.itemIndex) : undefined;
      return {
        id: m.id,
        chain: m.chain,
        itemIndex: m.itemIndex,
        assetId: m.mintAddress ?? m.tokenId,
        ownerWallet: m.ownerWallet,
        mintedAt: m.mintedAt.toISOString(),
        imageUrl: a?.imageUrl ?? null,
        rarityRank: a?.rarityRank ?? null,
      };
    }),
  });
}
