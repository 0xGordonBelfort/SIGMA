// GET /api/market-tokens/art-shape?id=<vendor picture id>&v=<reader version>
//
//   { cover: { scale: number, fill: string | null } | null }
//
// Is one of the board's token pictures a ROUND logo on a transparent ground,
// and if so how is it made to fill its square tile: its corners painted the
// disc's colour (`fill`), or the picture enlarged (`scale`)?
// lib/marketTokens/artShape.ts has the whole case and the reader itself.
//
// Why a route: the page cannot look. The board's pictures are served by the
// vendor's image hosts (cdn.dexscreener.com, dd.dexscreener.com), and neither
// sends the cross-origin permission a browser needs to read a picture's
// pixels (measured 2026-12-23: an anonymous load of either errors). So the
// server reads a 64 px copy (about 2 KB; the vendor's smallest size, 32 is
// refused with 422) and answers with a number and a colour.
//
// Not a proxy: `id` is letters, digits, dashes and underscores only, the
// vendor's address is built HERE from it, and no byte of the picture is
// returned. An id the vendor does not know answers null.
//
// An id names its picture for good (the vendor's ids are content addresses),
// so an answer is kept for a month at the edge and a day in the browser. `v`
// is the reader's version: it only makes a changed reader ask again. A vendor
// failure answers null for one minute, so it is asked again soon.

import { NextResponse } from "next/server";
import { ART_SAMPLE, artCover, isCmsImageId, type ArtCover } from "@/lib/marketTokens/artShape";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

const TIMEOUT_MS = 5_000;
/** A 64 px picture is a couple of kilobytes; anything far larger is not one. */
const MAX_BYTES = 300_000;
const KNOWN_MAX = 5_000;
const known = new Map<string, ArtCover | null>();

const KEEP = { "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800" };
const RETRY = { "Cache-Control": "public, max-age=60" };

function remember(id: string, cover: ArtCover | null) {
  if (known.size >= KNOWN_MAX) known.clear();
  known.set(id, cover);
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!isCmsImageId(id)) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });

  const hit = known.get(id);
  if (hit !== undefined) return NextResponse.json({ cover: hit }, { headers: KEEP });

  let bytes: Buffer;
  try {
    const res = await fetch(`https://cdn.dexscreener.com/cms/images/${id}?width=64&height=64&quality=90&format=png`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
      headers: { accept: "image/png" },
    });
    if (res.status === 404 || res.status === 422) {
      // The vendor has no such picture, or none it can size: nothing to enlarge.
      remember(id, null);
      return NextResponse.json({ cover: null }, { headers: KEEP });
    }
    if (!res.ok) return NextResponse.json({ cover: null }, { headers: RETRY });
    bytes = Buffer.from(await res.arrayBuffer());
  } catch {
    return NextResponse.json({ cover: null }, { headers: RETRY });
  }
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    remember(id, null);
    return NextResponse.json({ cover: null }, { headers: KEEP });
  }

  let cover: ArtCover | null = null;
  try {
    const sharp = (await import("sharp")).default;
    const meta = await sharp(bytes).metadata();
    // Only a square picture with an alpha channel can be a disc on a clear
    // ground; anything else is drawn as it is.
    if (meta.hasAlpha && meta.width && meta.height && Math.abs(meta.width - meta.height) <= 2) {
      const data = await sharp(bytes).ensureAlpha().resize(ART_SAMPLE, ART_SAMPLE, { fit: "fill" }).raw().toBuffer();
      cover = artCover(data, ART_SAMPLE);
    }
  } catch {
    // Not a picture this server can read: asked again later, not decided.
    return NextResponse.json({ cover: null }, { headers: RETRY });
  }
  remember(id, cover);
  return NextResponse.json({ cover }, { headers: KEEP });
}
