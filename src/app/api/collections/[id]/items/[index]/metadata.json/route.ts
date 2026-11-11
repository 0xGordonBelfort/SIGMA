import { NextResponse } from "next/server";
import { buildItemMetadata, itemMetadataCacheFor } from "@/lib/collections/itemMetadata";

/**
 * GET /api/collections/[id]/items/[index]/metadata.json — one piece's
 * metadata, the `uri` an mpl-core asset points at.
 *
 * The document is built by src/lib/collections/itemMetadata.ts, shared with
 * the EVM tokenURI route (/api/collections/[id]/token/[tokenId]) so both
 * chains serve the same JSON for the same piece.
 *
 * An UNMINTED piece's traits, rarity and art stay hidden (audit F073). That
 * gate is inside the builder, so this route cannot serve around it. BOTH
 * Solana mint paths reserve before they send — the paid path in /mint/submit,
 * the creator path through POST /mints `reserve` — so a landed asset's index
 * is already below the counter (or named by a non-FAILED Mint row) when an
 * indexer fetches this. The placeholder answer is not cached.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; index: string }> }) {
  const { id, index } = await params;
  const r = await buildItemMetadata(id, Number(index));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.body, { headers: itemMetadataCacheFor(r) });
}
