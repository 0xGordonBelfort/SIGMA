// Image compositing for generated collections.
//
// The generator assigns traits in milliseconds; this is the part that actually
// makes the art. Compositing 10,000 PNGs is minutes of work, so it is a QUEUED
// BATCH JOB — this module is the pure-ish rendering half, and the worker in
// ./renderWorker drives it a page at a time.
//
// ── THE ONE DECISION THAT MAKES THIS FEASIBLE: CACHE THE LAYERS ──
//
// A 10,000-piece collection over 5 layers is 50,000 layer references, but only
// as many DISTINCT trait images as the creator uploaded — typically a few
// dozen. Fetching and decoding per reference would be 50,000 network round
// trips; fetching per distinct image is a few dozen. The cache is therefore
// not an optimisation, it is the difference between a job that finishes and
// one that does not.
//
// The cache is per-render, passed in explicitly rather than living at module
// scope: a long-lived process rendering several collections would otherwise
// hold every trait image any of them ever used.

import sharp from "sharp";
import { isOwnUploadUrl } from "@/lib/validation/url";

/** Square edge length. Layers are resized to this so mismatched uploads still
 *  stack in alignment rather than compositing off-centre. */
export const DEFAULT_RENDER_SIZE = 512;

/** Pieces per worker pass. One page must fit comfortably inside a serverless
 *  invocation with its fetches and uploads, not just its compositing. */
export const RENDER_PAGE_SIZE = 100;

/** Per-image fetch deadline. A single wedged trait URL must not hold a whole
 *  page open. */
const FETCH_TIMEOUT_MS = 15_000;

/** Ceiling on one trait image. A creator's layer art is a sprite, not a photo
 *  library; anything past this is a mistake or an attack on the worker's
 *  memory, and 10,000 composites against it would be both. */
const MAX_LAYER_BYTES = 12 * 1024 * 1024;

export type LayerImageCache = Map<string, Buffer>;

export function newLayerCache(): LayerImageCache {
  return new Map();
}

export class RenderError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "RenderError";
    this.code = code;
  }
}

/**
 * Fetch and normalise one trait image, memoised by URL.
 *
 * Normalising to a fixed square HERE rather than at composite time means the
 * resize happens once per distinct trait image instead of once per piece —
 * for a 10,000-piece collection that is a few dozen resizes instead of 50,000.
 */
export async function loadLayerImage(
  url: string,
  size: number,
  cache: LayerImageCache
): Promise<Buffer> {
  const key = `${url}@${size}`;
  const hit = cache.get(key);
  if (hit) return hit;

  // Defence in depth for audit #27: the traits PUT now only admits Sigma
  // upload URLs, but rows written before that guard are still in the table
  // and this is the line that actually makes the server-side request.
  if (!isOwnUploadUrl(url)) {
    throw new RenderError(
      "LAYER_FOREIGN_HOST",
      `Trait image ${url} is not a Sigma upload. Re-upload the art and save the traits again.`
    );
  }

  let bytes: Buffer;
  const ac = new AbortController();
  // The timer spans the WHOLE read, not just the headers: a server that
  // answers quickly and then trickles the body would otherwise hold the page.
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    // redirect: "error" — the host check above is only meaningful if the
    // request cannot be bounced from the bucket to somewhere else.
    const res = await fetch(url, { signal: ac.signal, cache: "no-store", redirect: "error" });
    if (!res.ok) {
      throw new RenderError("LAYER_HTTP", `Trait image ${url} returned ${res.status}.`);
    }
    const tooLarge = (n: number) =>
      new RenderError(
        "LAYER_TOO_LARGE",
        `Trait image ${url} is ${(n / 1e6).toFixed(1)}MB, over the ${MAX_LAYER_BYTES / 1e6}MB limit.`
      );
    // Refuse on the declared size BEFORE buffering anything.
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_LAYER_BYTES) {
      ac.abort();
      throw tooLarge(declared);
    }
    // Content-Length can be absent or wrong, so the body is also counted as it
    // streams and cut off the moment it passes the ceiling.
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_LAYER_BYTES) {
          ac.abort();
          throw tooLarge(total);
        }
        chunks.push(value);
      }
    }
    bytes = Buffer.concat(chunks);
  } catch (e) {
    if (e instanceof RenderError) throw e;
    throw new RenderError(
      "LAYER_UNREACHABLE",
      `Trait image ${url} could not be fetched: ${e instanceof Error ? e.message : "unknown"}.`
    );
  } finally {
    clearTimeout(timer);
  }

  let normalised: Buffer;
  try {
    normalised = await sharp(bytes)
      // `fit: contain` with a transparent background preserves the artwork's
      // aspect ratio. `cover` would crop a creator's layer to fill the square,
      // silently cutting off part of the art they uploaded.
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  } catch (e) {
    throw new RenderError(
      "LAYER_UNDECODABLE",
      `Trait image ${url} is not a decodable image: ${e instanceof Error ? e.message : "unknown"}.`
    );
  }

  cache.set(key, normalised);
  return normalised;
}

export type RenderLayerSpec = {
  name: string;
  zIndex: number;
  /** valueName → image URL, for every value this layer can take. */
  values: Map<string, string>;
};

/**
 * Composite one piece from its trait assignment.
 *
 * Layers stack in zIndex order — the same order `maxCombinations` and the
 * generator use, so what is rendered matches what was generated.
 *
 * A trait naming a value the layer does not have is a HARD ERROR, not a
 * skipped layer: it means the trait definition changed underneath the
 * generated pieces, and silently rendering the piece without that layer would
 * produce art that contradicts its own metadata and its rarity.
 */
export async function compositePiece(args: {
  layers: RenderLayerSpec[];
  traits: Record<string, string>;
  size: number;
  cache: LayerImageCache;
}): Promise<Buffer> {
  const ordered = [...args.layers].sort((a, b) => a.zIndex - b.zIndex);

  const inputs: { input: Buffer }[] = [];
  for (const layer of ordered) {
    const valueName = args.traits[layer.name];
    // Absent is legitimate — an optional layer left empty is how "no
    // accessory" becomes a real outcome, and the generator records it by
    // OMITTING the key rather than storing a null.
    if (valueName === undefined) continue;
    const url = layer.values.get(valueName);
    if (!url) {
      throw new RenderError(
        "TRAIT_VALUE_MISSING",
        `Piece carries "${layer.name} / ${valueName}" but that value has no image in the current trait definition. Regenerate the collection.`
      );
    }
    inputs.push({ input: await loadLayerImage(url, args.size, args.cache) });
  }

  if (inputs.length === 0) {
    throw new RenderError("NO_LAYERS", "This piece has no renderable layers.");
  }

  // A fully transparent base, then every layer composited over it. Starting
  // from a created canvas rather than the first layer keeps the output size
  // fixed even when the bottom layer is itself transparent or smaller.
  return sharp({
    create: {
      width: args.size,
      height: args.size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(inputs)
    .png({ compressionLevel: 9 })
    .toBuffer();
}
