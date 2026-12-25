import "server-only";

// A logo that stands on another host, answered as a picture of this site's own:
// api/stocks/logo and api/perps/logo.
//
// Most of those hosts let no page copy a picture, which a Position card that is
// shared has to, and next/image breaks a page over a host it was not told of.
// So every screen asks here, and one of them going quiet costs a logo that is
// already known nothing. The addresses are always ones this app made itself.

import { NextResponse } from "next/server";
import { fetchPicture, squareOf } from "./picture";

/** The largest a logo is drawn is 96 points, on a two- or three-dot screen. */
const SIDE = 256;
const KEEP = "public, max-age=86400, s-maxage=86400, stale-while-revalidate=2592000";
/** The first choice did not answer: asked again in a minute. */
const RETRY = "public, max-age=60, s-maxage=60";
/** None of the addresses has a picture. */
const NONE = "public, max-age=3600, s-maxage=3600";

/** The logos this server has drawn. A few hundred at most, and small. */
const KNOWN_MAX = 600;
const known = new Map<string, { logo: Promise<Drawn>; at: number }>();
const HOUR = 3_600_000;

interface Drawn {
  /** Null: none of the addresses has one. */
  png: Buffer | null;
  /** Every address before the one drawn said that it has none. */
  sure: boolean;
}

async function draw(sources: readonly string[]): Promise<Drawn> {
  let sure = true;
  for (const source of sources) {
    const bytes = await fetchPicture(source);
    if (bytes === "none") continue;
    try {
      if (bytes) return { png: await (await squareOf(bytes, SIDE)).png().toBuffer(), sure };
    } catch {
      // Not a picture this server can read.
    }
    sure = false;
  }
  return { png: null, sure };
}

/** The first of these addresses that has a picture, as a square PNG. */
export async function ownPicture(id: string, sources: readonly string[]): Promise<Response> {
  let kept = known.get(id);
  if (!kept) {
    if (known.size >= KNOWN_MAX) known.clear();
    kept = { logo: draw(sources), at: Date.now() };
    known.set(id, kept);
  }
  const { png, sure } = await kept.logo;
  // One that could not be had is asked for again, and so is "there is none".
  if (!sure || (!png && Date.now() - kept.at > HOUR)) known.delete(id);
  if (png) return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": sure ? KEEP : RETRY } });
  if (!sure) console.warn("[logo]", id, "no answer");
  return NextResponse.json({ error: "NO_LOGO" }, { status: sure ? 404 : 502, headers: { "Cache-Control": sure ? NONE : "no-store" } });
}
