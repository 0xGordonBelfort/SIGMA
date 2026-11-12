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
import { readMintedPieces } from "@/lib/marketplace/items";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const take = Math.min(Math.max(Number(searchParams.get("take") ?? 48) || 48, 1), 200);
  const skip = Math.max(Number(searchParams.get("skip") ?? 0) || 0, 0);

  // The ONE minted read — the marketplace Items grid of a collection with no
  // generated pool reads through the same function, so both surfaces agree
  // on what this collection has minted.
  const { total, pieces } = await readMintedPieces(id, { skip, take, order: "newest" });

  return NextResponse.json({
    total,
    skip,
    take,
    items: pieces.map((m) => ({
      id: m.id,
      chain: m.chain,
      itemIndex: m.itemIndex,
      assetId: m.mintAddress ?? m.tokenId,
      ownerWallet: m.ownerWallet,
      mintedAt: m.mintedAt.toISOString(),
      imageUrl: m.imageUrl,
      rarityRank: m.rarityRank,
    })),
  });
}
