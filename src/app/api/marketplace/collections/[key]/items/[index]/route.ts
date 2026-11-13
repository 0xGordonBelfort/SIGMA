// GET /api/marketplace/collections/[key]/items/[index] — ONE item.
//
// What the NFT semi-expanded trading modal opens against, and what the item
// detail layer reads. `index` is the 0-BASED GeneratedItem.index, not the
// number shown on the card: the card displays index + 1, because an item
// labelled #0 reads as a bug. Addressing by the stored index keeps the URL
// stable against that display choice.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import { getMarketItem } from "@/lib/marketplace/items";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ key: string; index: string }> }
) {
  const { key, index } = await ctx.params;
  const i = Number(index);
  // A non-integer index is a 400 with its own code: it is a malformed request,
  // not a missing item, and conflating the two sends a reader looking for a
  // row that was never asked for.
  if (!Number.isInteger(i) || i < 0 || i > 1_000_000) {
    return NextResponse.json(
      { error: "BAD_INDEX", message: "Item index must be a non-negative integer." },
      { status: 400 }
    );
  }

  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }

  // The creator may open an unminted piece; everyone else may not (F073).
  const viewer = await getCurrentUser().catch(() => null);
  // The viewer's demo switch, per request: whether the item carries the
  // synthesized listing.
  const demo = await getDemoMode();

  try {
    const item = await getMarketItem(resolved.slug, i, demo, viewer?.id ?? null);
    if (!item) {
      return NextResponse.json(
        { item: null, error: "NOT_FOUND", message: "No such item in this collection." },
        { status: 404 }
      );
    }
    return NextResponse.json({ item });
  } catch (err) {
    console.error("[marketplace/item] load failed:", err);
    return NextResponse.json({
      item: null,
      error: "READ_FAILED",
      message: "Could not read this item.",
    });
  }
}
