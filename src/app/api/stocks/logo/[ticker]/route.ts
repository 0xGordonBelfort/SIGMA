// GET /api/stocks/logo/<ticker> — a company's logo, as a picture of this site's.
//
// The logos stand on five other hosts (lib/stocks/companyLogos.ts). Most of
// them let no page copy a picture, which the Position card that is shared has
// to, and next/image breaks a page over a host it was not told of. So every
// screen asks here, and one of those hosts going quiet costs a logo that is
// already known nothing.
//
// Only that table's tickers: no address is ever taken from the request.

import { NextResponse } from "next/server";
import { fetchPicture, squareOf } from "@/lib/marketTokens/picture";
import { COMPANY_LOGOS } from "@/lib/stocks/companyLogos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

/** The largest a logo is drawn is 96 points, on a two- or three-dot screen. */
const SIDE = 256;
const KEEP = "public, max-age=86400, s-maxage=86400, stale-while-revalidate=2592000";

/** The logos this server has drawn: the table's are few, and small. */
const drawn = new Map<string, Promise<Buffer>>();

async function draw(source: string): Promise<Buffer> {
  const bytes = await fetchPicture(source);
  if (bytes === null || bytes === "none") throw new Error("no picture");
  return (await squareOf(bytes, SIDE)).png().toBuffer();
}

function logoOf(ticker: string): Promise<Buffer> {
  let logo = drawn.get(ticker);
  if (!logo) {
    logo = draw(COMPANY_LOGOS[ticker]);
    drawn.set(ticker, logo);
    // One that could not be had is asked for again.
    logo.catch(() => drawn.delete(ticker));
  }
  return logo;
}

export async function GET(_req: Request, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  if (!Object.hasOwn(COMPANY_LOGOS, ticker)) return NextResponse.json({ error: "UNKNOWN_STOCK" }, { status: 404 });
  try {
    return new Response(new Uint8Array(await logoOf(ticker)), { headers: { "Content-Type": "image/png", "Cache-Control": KEEP } });
  } catch (err) {
    console.warn("[stocks/logo]", ticker, (err as Error).message);
    return NextResponse.json({ error: "NO_LOGO" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
