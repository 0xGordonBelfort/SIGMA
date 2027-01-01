import "server-only";

// A picture from another host, read by this server: by api/market-tokens/art-shape
// to see how it fills its tile, and by api/stocks/logo to serve it. The address
// is always one this app made itself, never one a request carries.

const TIMEOUT_MS = 5_000;
/** A token's picture is a few kilobytes and a venue icon at most a few
 *  hundred, but for one of 3 MB (Hamster Kombat's, 2026-12-24); anything far
 *  larger is not one. */
const MAX_BYTES = 4_000_000;
/** An icon is drawn at the size it names; one that names a poster's is not. */
const MAX_PIXELS = 40_000_000;

/** The picture's bytes. "none": the host has no such picture (or none it can
 *  size), or it is far too large to be one. Null: no answer, so ask again. */
export async function fetchPicture(url: string, accept = "image/*"): Promise<Buffer | "none" | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
      headers: { accept },
    });
    // The perps venue answers for an icon it has not with a page.
    if (res.status === 404 || res.status === 422 || (res.ok && !(res.headers.get("content-type") ?? "").startsWith("image/"))) return "none";
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length === 0 || bytes.length > MAX_BYTES ? "none" : bytes;
  } catch {
    return null;
  }
}

/** Where an address sends whoever asks for it. "none": nowhere. Null: no
 *  answer, so ask again. What it names is the host's word: the caller checks it. */
export async function leadsTo(url: string): Promise<string | "none" | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual", cache: "no-store" });
    if (res.status >= 300 && res.status < 400) return res.headers.get("location") ?? "none";
    return res.ok || res.status === 404 || res.status === 422 ? "none" : null;
  } catch {
    return null;
  }
}

/** The middle square of a picture (what a tile shows, object-fit: cover), at
 *  this side, with its clear parts clear. Throws on what is not a picture. */
export async function squareOf(bytes: Buffer, side: number): Promise<import("sharp").Sharp> {
  // A drawing is text; no other kind of picture begins with a "<".
  const vector = bytes.subarray(0, 64).toString("utf8").trimStart().startsWith("<");
  try {
    return await drawn(bytes, side, vector);
  } catch (err) {
    if (!vector) throw err;
    // An icon can carry its drawing program's own notes, under names this
    // reader cannot follow (Broadcom's, 2026-12-24). They draw nothing.
    const plain = bytes.toString("utf8").replace(/<metadata[\s\S]*?<\/metadata>/g, "").replace(/\sxmlns:(?!xlink\b)[\w-]+="[^"]*"/g, "");
    return drawn(Buffer.from(plain), side, true);
  }
}

/** How a drawing is measured where it names no other measure: dots to the inch. */
const SVG_DPI = 72;

async function drawn(bytes: Buffer, side: number, vector: boolean): Promise<import("sharp").Sharp> {
  const sharp = (await import("sharp")).default;
  const open = (density?: number) => sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "none", density });
  const { width = side, height = side } = await open().metadata();
  // A drawing is drawn at the size it is wanted, not at its own and then
  // stretched: many of these are 40 points across.
  const density = vector ? Math.min(2_400, Math.max(SVG_DPI, (SVG_DPI * side) / Math.min(width, height))) : undefined;
  return open(density).ensureAlpha().resize(side, side, { fit: "cover" });
}
