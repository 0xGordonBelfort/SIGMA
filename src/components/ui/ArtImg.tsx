"use client";

// ArtImg — a token's picture, as an <img> that fills its tile.
//
// Token art is drawn as a square with rounded corners, never a circle. Many
// coin logos are round discs on a transparent ground, and such a logo in a
// square tile shows as a circle sitting inside a square. Founder, 2026-12-23:
// "make sure all token graphics or any picture graphic are square with
// rounded corners. I just seen a Solana logo that was round inside a square
// and it looked funny."
//
// So a round logo is made to fill its tile, and the tile's own rounded
// corners are then the picture's: where the disc's edge is one colour the
// corners are painted that colour (nothing of the logo is cut), otherwise the
// picture is enlarged until its disc covers the tile. ArtImg is a plain <img>
// (every attribute passes through) that does exactly that and nothing else.
// THE TILE CLIPS: put it in an element with `overflow: hidden` and the radius.
//
// How it knows (lib/marketTokens/artShape.ts is the reader):
//   • the board's vendor pictures and the perps venue's icons cannot be read
//     by a page, so their shape is asked of /api/market-tokens/art-shape (one
//     small cached answer each);
//   • a picture from this site or from our own bucket is read here, on a
//     canvas (both allow it);
//   • a picture from any other host is not asked about at all: a host that
//     refuses the read would only be loaded a second time for nothing.
// A picture nobody can read is drawn as it always was. The question is asked
// only once the picture has loaded, so a lazy row far down a list asks
// nothing until it is scrolled to.

import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { ART_SAMPLE, ART_SHAPE_VERSION, artCover, artShapeQuery, type ArtCover } from "@/lib/marketTokens/artShape";

const known = new Map<string, ArtCover | null>();
const asking = new Map<string, Promise<ArtCover | null>>();

/** A cover as the route sends it, or null: nothing else is trusted. */
function coverOf(raw: unknown): ArtCover | null {
  if (!raw || typeof raw !== "object") return null;
  const { scale, fill } = raw as { scale?: unknown; fill?: unknown };
  if (typeof scale !== "number" || !(scale > 1) || scale > 3) return null;
  return { scale, fill: typeof fill === "string" && /^#[0-9a-f]{6}$/i.test(fill) ? fill : null };
}

function askServer(query: string): Promise<ArtCover | null> {
  return fetch(`/api/market-tokens/art-shape?${query}&v=${ART_SHAPE_VERSION}`)
    .then((res) => (res.ok ? (res.json() as Promise<{ cover?: unknown }>) : null))
    .then((body) => coverOf(body?.cover))
    .catch(() => null);
}

function readHere(url: string): Promise<ArtCover | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        if (Math.abs(img.naturalWidth - img.naturalHeight) > 2) return resolve(null);
        const canvas = document.createElement("canvas");
        canvas.width = ART_SAMPLE;
        canvas.height = ART_SAMPLE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, ART_SAMPLE, ART_SAMPLE);
        resolve(artCover(ctx.getImageData(0, 0, ART_SAMPLE, ART_SAMPLE).data, ART_SAMPLE));
      } catch {
        // The host does not allow the read: no answer.
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A picture this page may read: this site's own, and our own bucket's. */
function readable(url: string): boolean {
  try {
    const u = new URL(url, window.location.href);
    return u.origin === window.location.origin || (u.protocol === "https:" && u.hostname.endsWith(".supabase.co"));
  } catch {
    return false;
  }
}

function ask(url: string): Promise<ArtCover | null> {
  const answer = known.get(url);
  if (answer !== undefined) return Promise.resolve(answer);
  let p = asking.get(url);
  if (p) return p;
  const query = artShapeQuery(url);
  p = (query ? askServer(query) : readable(url) ? readHere(url) : Promise.resolve(null)).then((cover) => {
    known.set(url, cover);
    asking.delete(url);
    return cover;
  });
  asking.set(url, p);
  return p;
}

/** How a picture is made to fill its tile (the same answer ArtImg draws by),
 *  for a surface that draws token art itself: the Position card's canvas
 *  (token/phone/positionCard.ts). Null: draw it as it is. */
export function artCoverOf(url: string): Promise<ArtCover | null> {
  return ask(url);
}

export function ArtImg({ src, style, alt = "", ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [cover, setCover] = useState<ArtCover | null>(() => known.get(src) ?? null);
  useEffect(() => {
    setCover(known.get(src) ?? null);
    const img = ref.current;
    if (!img) return;
    let live = true;
    const go = () => {
      void ask(src).then((c) => {
        if (live) setCover(c);
      });
    };
    // Asked once the picture is on screen: a lazy picture loads only then.
    if (img.complete && img.naturalWidth > 0) go();
    else img.addEventListener("load", go, { once: true });
    return () => {
      live = false;
      img.removeEventListener("load", go);
    };
  }, [src]);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- token art comes from any host
    <img
      ref={ref}
      src={src}
      alt={alt}
      {...rest}
      style={
        cover
          ? cover.fill
            ? // The picture's own ground behind its clear corners. No edge
              // is drawn round it (founder, 2026-12-23: "there shouldn't be
              // a border around any tokens"): a black logo on the black
              // page simply has no visible tile.
              { ...style, backgroundColor: cover.fill }
            : { ...style, transform: `scale(${cover.scale})` }
          : style
      }
    />
  );
}
