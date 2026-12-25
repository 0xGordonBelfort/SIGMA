// GET /api/market-tokens/art-shape?id=<vendor picture id>&v=<reader version>
// GET /api/market-tokens/art-shape?perp=<perps market>&v=<reader version>
//
//   { cover: { scale: number, fill: string | null } | null }
//
// Is one of the board's token pictures, or the perps venue's icon of a market,
// a ROUND logo on a transparent ground, and if so how is it made to fill its
// square tile: its corners painted the disc's colour (`fill`), or the picture
// enlarged (`scale`)?
// lib/marketTokens/artShape.ts has the whole case and the reader itself.
//
// Why a route: the page cannot look. The board's pictures are served by the
// vendor's image hosts (cdn.dexscreener.com, dd.dexscreener.com), and neither
// sends the cross-origin permission a browser needs to read a picture's
// pixels (measured 2026-12-23: an anonymous load of either errors); nor does
// the perps venue (measured 2026-12-24). So the server reads the picture (a
// 64 px copy of a vendor's, about 2 KB: its smallest size, 32 is refused with
// 422) and answers with a number and a colour.
//
// Not a proxy: `id` is letters, digits, dashes and underscores only, `perp` a
// market's name, the address is built HERE from it, and no byte of the
// picture is returned. One that is not known there answers null.
//
// An id names its picture for good (the vendor's ids are content addresses),
// so an answer is kept for a month at the edge and a day in the browser. A
// market keeps its name when the venue redraws its icon, so that answer is
// kept a day. `v` is the reader's version: it only makes a changed reader ask
// again. A failure answers null for one minute, so it is asked again soon.

import { NextResponse } from "next/server";
import { VENUE_ICON_BASE } from "@/features/perps/marketNames";
import { ART_SAMPLE, artCover, isCmsImageId, isVenueIconName, type ArtCover } from "@/lib/marketTokens/artShape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

const TIMEOUT_MS = 5_000;
/** A 64 px picture is a couple of kilobytes and a venue icon at most a few
 *  hundred; anything far larger is not one. */
const MAX_BYTES = 1_000_000;
/** An icon is drawn at the size it names; one that names a poster's is not. */
const MAX_PIXELS = 40_000_000;
const KNOWN_MAX = 5_000;
const known = new Map<string, ArtCover | null>();

const MONTH = { "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800" };
const DAY = { "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800" };
const RETRY = { "Cache-Control": "public, max-age=60" };

function remember(id: string, cover: ArtCover | null) {
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(id, cover);
}

/** Where the picture asked about is, and how long its answer holds. */
function pictureOf(q: URLSearchParams): { id: string; url: string; accept: string; keep: Record<string, string> } | null {
  const perp = q.get("perp");
  if (perp !== null)
    return isVenueIconName(perp) ? { id: `perp:${perp}`, url: `${VENUE_ICON_BASE}${perp}.svg`, accept: "image/svg+xml", keep: DAY } : null;
  const id = q.get("id") ?? "";
  return isCmsImageId(id)
    ? { id, url: `https://cdn.dexscreener.com/cms/images/${id}?width=64&height=64&quality=90&format=png`, accept: "image/png", keep: MONTH }
    : null;
}

export async function GET(req: Request) {
  const asked = pictureOf(new URL(req.url).searchParams);
  if (!asked) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  const { id, url, accept } = asked;
  const KEEP = { headers: asked.keep };

  const hit = known.get(id);
  if (hit !== undefined) return NextResponse.json({ cover: hit }, KEEP);

  let bytes: Buffer;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
      headers: { accept },
    });
    // The vendor has no such picture, or none it can size; the venue answers
    // for one it has not with a page. Nothing to enlarge.
    if (res.status === 404 || res.status === 422 || (res.ok && !(res.headers.get("content-type") ?? "").startsWith("image/"))) {
      remember(id, null);
      return NextResponse.json({ cover: null }, KEEP);
    }
    if (!res.ok) return NextResponse.json({ cover: null }, { headers: RETRY });
    bytes = Buffer.from(await res.arrayBuffer());
  } catch {
    return NextResponse.json({ cover: null }, { headers: RETRY });
  }
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    remember(id, null);
    return NextResponse.json({ cover: null }, KEEP);
  }

  let cover: ArtCover | null = null;
  try {
    const sharp = (await import("sharp")).default;
    const picture = () => sharp(bytes, { limitInputPixels: MAX_PIXELS });
    const meta = await picture().metadata();
    // Only a square picture with an alpha channel can be a disc on a clear
    // ground; anything else is drawn as it is.
    if (meta.hasAlpha && meta.width && meta.height && Math.abs(meta.width - meta.height) <= 2) {
      const data = await picture().ensureAlpha().resize(ART_SAMPLE, ART_SAMPLE, { fit: "fill" }).raw().toBuffer();
      cover = artCover(data, ART_SAMPLE);
    }
  } catch {
    // Not a picture this server can read: asked again later, not decided.
    return NextResponse.json({ cover: null }, { headers: RETRY });
  }
  remember(id, cover);
  return NextResponse.json({ cover }, KEEP);
}
