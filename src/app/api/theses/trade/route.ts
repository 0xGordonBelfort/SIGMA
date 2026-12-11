// GET /api/theses/trade: the trade that opened Create Thesis, as the server
// reads it (src/lib/thesis/tradeEntry.ts). The post-trade prompt asks this
// for a spot or stock buy, so the prompt's Position and the modal's
// read-only Entry are the server's own figures, the same ones POST
// /api/theses stores. A perp fill does not come here: its figures are the
// venue's answer to the trade, and the POST re-reads them by order id.
//
//   ?source=spot&mint=<mint>&signature=<sig>
//   ?source=stock&key=<chain:address>&intentId=<id>
//
// 200 { entryUsd, sizeUsd, pending, asset }   pending: ask again shortly
// 404 TRADE_NOT_FOUND / ASSET_NOT_FOUND        not this user's buy of it
// 400 INVALID_QUERY, 401 UNAUTHORIZED

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { resolveThesisAsset } from "@/lib/thesis/assets";
import { readSpotBuy, readStockBuy, type TradeEntry } from "@/lib/thesis/tradeEntry";

export const dynamic = "force-dynamic";

function fail(status: number, error: string, detail?: string) {
  return NextResponse.json(detail ? { error, detail } : { error }, { status });
}

const field = (q: URLSearchParams, name: string, max: number): string | null => {
  const v = q.get(name)?.trim() ?? "";
  return v && v.length <= max ? v : null;
};

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail(401, "UNAUTHORIZED");
  }
  const q = new URL(req.url).searchParams;
  const source = q.get("source");

  let asset: Awaited<ReturnType<typeof resolveThesisAsset>>;
  let entry: TradeEntry;
  if (source === "spot") {
    const mint = field(q, "mint", 120);
    const signature = field(q, "signature", 128);
    if (!mint || !signature) return fail(400, "INVALID_QUERY");
    asset = await resolveThesisAsset("MEME", mint);
    if (!asset) return fail(404, "ASSET_NOT_FOUND", "That token could not be found.");
    entry = await readSpotBuy(user.id, mint, signature);
  } else if (source === "stock") {
    const key = field(q, "key", 120);
    const intentId = field(q, "intentId", 64);
    if (!key || !intentId) return fail(400, "INVALID_QUERY");
    asset = await resolveThesisAsset("STOCK", key);
    if (!asset) return fail(404, "ASSET_NOT_FOUND", "That stock could not be found.");
    entry = await readStockBuy(user.id, asset.subjectId.slice("stock:".length), intentId);
  } else {
    return fail(400, "INVALID_QUERY");
  }
  if (!entry.ok) return fail(404, entry.code, entry.detail);
  const key = asset.subjectId.slice(asset.subjectId.indexOf(":") + 1);
  return NextResponse.json({
    entryUsd: entry.entryUsd,
    sizeUsd: entry.sizeUsd,
    pending: entry.pending,
    asset: {
      assetClass: asset.assetClass,
      key,
      name: asset.name,
      ticker: asset.ticker,
      imageUrl: asset.imageUrl,
      chain: asset.chain,
    },
  });
}
