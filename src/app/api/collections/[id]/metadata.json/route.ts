import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * GET /api/collections/[id]/metadata.json — the collection's metadata, the
 * `uri` the mpl-core collection account points at.
 *
 * Hosted rather than pinned: no metadata JSON writer exists yet
 * (GeneratedItem.metadataUrl has none — docs/nft-hybrid-create-audit-
 * 2026-11-09.md), and a URI on Sigma's own origin lets the collection be
 * created today and its metadata improve without touching the chain. Public,
 * cacheable for a minute. Shape follows the Metaplex JSON standard's
 * collection fields.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await prisma.collection.findUnique({
    where: { id },
    select: { name: true, symbol: true, description: true, avatarUrl: true, bannerUrl: true, royaltyBps: true },
  });
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json(
    {
      name: c.name,
      symbol: c.symbol,
      description: c.description ?? "",
      image: c.avatarUrl ?? undefined,
      // What the on-chain Royalties plugin declares: Sigma's 1% plus the
      // creator's choice. Informational here; the plugin is the authority.
      seller_fee_basis_points: 100 + c.royaltyBps,
      properties: {
        category: "image",
        files: [c.avatarUrl, c.bannerUrl].filter(Boolean).map((uri) => ({ uri, type: "image/*" })),
      },
    },
    { headers: { "cache-control": "public, max-age=60, s-maxage=60" } }
  );
}
