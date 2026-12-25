// GET /api/perps/logo/<market>[?img=<number>/<file>] — a perps market's logo,
// as a picture of this site's ("BTC", "xyz:NVDA"; lib/marketTokens/ownPicture
// says why). Where each one comes from: features/perps/perpLogos.ts.
//
// Only a market's name and the number and name of a picture at the market-cap
// source are taken from the request, never an address.

import { NextResponse } from "next/server";
import { perpLogoSources } from "@/features/perps/perpLogos";
import { isCoinImageKey, isVenueIconName } from "@/lib/marketTokens/artShape";
import { ownPicture } from "@/lib/marketTokens/ownPicture";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

export async function GET(req: Request, { params }: { params: Promise<{ coin: string }> }) {
  const { coin: asked } = await params;
  const coin = asked.replace(/%3a/i, ":");
  const image = new URL(req.url).searchParams.get("img");
  if (!isVenueIconName(coin) || (image !== null && !isCoinImageKey(image))) return NextResponse.json({ error: "INVALID_MARKET" }, { status: 400 });
  return ownPicture(`perp:${coin}:${image ?? ""}`, perpLogoSources(coin, image));
}
