// GET /api/market-tokens/art-shape?id=<vendor picture id>&v=<reader version>
// GET /api/market-tokens/art-shape?token=<chain>/<address>&v=<reader version>
// GET /api/market-tokens/art-shape?coin=<number>/<file>&v=<reader version>
// GET /api/market-tokens/art-shape?perp=<perps market>&v=<reader version>
//
//   { cover: ArtCover | null }
//
// How is one of the board's token pictures, CoinGecko's picture of a coin, or
// the perps venue's icon of a market made to fill its square tile? A round
// logo's corners take its colour, a bare mark gets a ground, a black picture
// is lifted off the black page; null is a square picture already.
// lib/marketTokens/artShape.ts has the whole case and the reader itself.
//
// Why a route: the page cannot look. The board's pictures are served by the
// vendor's image hosts (cdn.dexscreener.com, dd.dexscreener.com), and neither
// sends the cross-origin permission a browser needs to read a picture's
// pixels (measured 2026-12-23: an anonymous load of either errors); nor does
// the perps venue (measured 2026-12-24). So the server reads the picture (a
// 64 px copy of a vendor's, about 2 KB: its smallest size, 32 is refused with
// 422; CoinGecko's own 50 px one) and answers with a few numbers and colours.
//
// Not a proxy: `id` is letters, digits, dashes and underscores only, `token` a
// chain and an address, `coin` a number and one file's name, `perp` a market's
// name, the address is built HERE from it, and no byte of the picture is
// returned. One that is not known there answers null.
//
// An id names its picture for good (the vendor's ids are content addresses),
// so an answer is kept for a month at the edge and a day in the browser. A
// token, a coin and a market keep their name when their picture is redrawn, so
// those answers are kept a day. `v` is the reader's version: it only makes a changed
// reader ask again. A failure answers null for one minute, so it is asked
// again soon.

import { NextResponse } from "next/server";
import { VENUE_ICON_BASE } from "@/features/perps/marketNames";
import { ART_SAMPLE, artCover, artShapeQuery, isCmsImageId, isCoinImageKey, isTokenImageKey, isVenueIconName, type ArtCover } from "@/lib/marketTokens/artShape";
import { fetchPicture, leadsTo, squareOf } from "@/lib/marketTokens/picture";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

const KNOWN_MAX = 5_000;
const known = new Map<string, ArtCover | null>();

const MONTH = { "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800" };
const DAY = { "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800" };
const RETRY = { "Cache-Control": "public, max-age=60" };

function remember(id: string, cover: ArtCover | null) {
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(id, cover);
}

interface Asked {
  id: string;
  url: string;
  accept: string;
  keep: Record<string, string>;
  /** The address is no picture: it sends on to one of the others here. */
  leads?: true;
}

/** Where the picture asked about is, and how long its answer holds. */
function pictureOf(q: URLSearchParams): Asked | null {
  const perp = q.get("perp");
  if (perp !== null)
    return isVenueIconName(perp) ? { id: `perp:${perp}`, url: `${VENUE_ICON_BASE}${perp}.svg`, accept: "image/svg+xml", keep: DAY } : null;
  const token = q.get("token");
  if (token !== null)
    return isTokenImageKey(token) ? { id: `token:${token}`, url: `https://cdn.dexscreener.com/tokens/${token}.png`, accept: "image/*", keep: DAY, leads: true } : null;
  const coin = q.get("coin");
  if (coin !== null) {
    if (!isCoinImageKey(coin)) return null;
    const [number, file] = coin.split("/");
    return { id: `coin:${coin}`, url: `https://coin-images.coingecko.com/coins/images/${number}/small/${file}`, accept: "image/*", keep: DAY };
  }
  const id = q.get("id") ?? "";
  return isCmsImageId(id)
    ? { id, url: `https://cdn.dexscreener.com/cms/images/${id}?width=64&height=64&quality=90&format=png`, accept: "image/png", keep: MONTH }
    : null;
}

/** The bytes of a picture, or of the one its address sends on to: one this route
 *  knows by name, or none. */
async function bytesOf({ url, accept, leads }: Asked): Promise<Buffer | "none" | null> {
  if (!leads) return fetchPicture(url, accept);
  const at = await leadsTo(url);
  if (at === null || at === "none") return at;
  const query = artShapeQuery(at);
  const real = query ? pictureOf(new URLSearchParams(query)) : null;
  return real && !real.leads ? fetchPicture(real.url, real.accept) : "none";
}

export async function GET(req: Request) {
  const asked = pictureOf(new URL(req.url).searchParams);
  if (!asked) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  const { id } = asked;
  const KEEP = { headers: asked.keep };

  const hit = known.get(id);
  if (hit !== undefined) return NextResponse.json({ cover: hit }, KEEP);

  const bytes = await bytesOf(asked);
  // The host gave no answer: the page asks again in a moment (ui/ArtImg).
  if (bytes === null) return NextResponse.json({ error: "NO_ANSWER" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  let cover: ArtCover | null = null;
  try {
    // Without a picture there is nothing to fill a tile with.
    if (bytes !== "none") cover = artCover(await (await squareOf(bytes, ART_SAMPLE)).raw().toBuffer(), ART_SAMPLE);
  } catch {
    // Not a picture this server can read: asked again later, not decided.
    return NextResponse.json({ cover: null }, { headers: RETRY });
  }
  remember(id, cover);
  return NextResponse.json({ cover }, KEEP);
}
