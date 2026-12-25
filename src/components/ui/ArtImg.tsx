"use client";

// ArtImg — a token's picture, as an <img> that fills its tile.
//
// Token art is drawn as a square with rounded corners, never a circle, and
// never with a line round it. Founder, 2026-12-23: "make sure all token
// graphics or any picture graphic are square with rounded corners. I just
// seen a Solana logo that was round inside a square and it looked funny"; and
// 2026-12-24: "make sure all token graphics are square with rounded corners."
//
// So a picture that is not a full square of its own is made one, and the
// tile's own rounded corners are then the picture's: a round logo's corners
// are painted its edge's colour (or it is enlarged until its disc covers the
// tile), a bare mark gets a ground, and a picture that is black at its edge
// is lifted to the tile's dark grey, or it would have no tile at all on the
// black page. lib/marketTokens/artShape.ts is the reader and has every case.
// ArtImg is a plain <img> (every attribute passes through) that does exactly
// that and nothing else.
// THE TILE CLIPS: put it in an element with `overflow: hidden` and the radius.
//
// How it knows:
//   • the board's vendor pictures, CoinGecko's and the perps venue's icons
//     are asked of /api/market-tokens/art-shape (one small cached answer
//     each): most of those hosts let no page read them;
//   • a picture from this site or from our own bucket is read here, on a
//     canvas (both allow it);
//   • a picture from any other host is not asked about at all: a host that
//     refuses the read would only be loaded a second time for nothing.
// A picture nobody can read is drawn as it always was.
//
// Until the answer is in, the tile stands empty: a round logo is never seen
// round first and square a moment later. So the question goes out with the
// picture's own request where the tile is on screen, or near it; a lazy row
// far down a list asks nothing until its picture has loaded, and then behind
// everything else the page is waiting for: over a slow line, a list's worth of
// them would hold up its prices. An answer that is SLOW seconds away is not
// waited for.
//
// A picture that does not come is asked for again (useArtBack), and so is the
// question how it fills its tile (ask): a phone's signal drops, and one lost
// request used to cost a tile its logo for as long as the page was open.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ImgHTMLAttributes } from "react";
import { ART_SAMPLE, ART_SHAPE_VERSION, artCover, artShapeQuery, type ArtCover } from "@/lib/marketTokens/artShape";

const known = new Map<string, ArtCover | null>();
const asking = new Map<string, Promise<ArtCover | null>>();
const drawing = new Set<() => void>();
const SLOW = 4;
/** When a request that was lost is sent again. A picture that exists nowhere
 *  answers so out of the browser's own cache. */
const AGAIN_MS = [2_000, 6_000, 20_000];

function learn(url: string, cover: ArtCover | null) {
  known.set(url, cover);
  drawing.forEach((redraw) => redraw());
}
function listen(redraw: () => void) {
  drawing.add(redraw);
  return () => void drawing.delete(redraw);
}

/** A cover as the route sends it, or null: nothing else is trusted. */
function coverOf(raw: unknown): ArtCover | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Partial<Record<keyof ArtCover, unknown>>;
  const colour = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
  if (typeof c.scale !== "number" || !(c.scale >= 1) || c.scale > 3) return null;
  const fill = colour(c.fill);
  return {
    scale: c.scale,
    fill,
    clip: fill && typeof c.clip === "number" && c.clip > 0.4 && c.clip < 1.2 ? c.clip : null,
    under: colour(c.under),
    lift: typeof c.lift === "number" && c.lift > 0 && c.lift < 64 ? c.lift : 0,
    mark: c.mark === true,
  };
}

/** Rejects when no answer came. */
async function askServer(query: string, onScreen: boolean): Promise<ArtCover | null> {
  const res = await fetch(`/api/market-tokens/art-shape?${query}&v=${ART_SHAPE_VERSION}`, { priority: onScreen ? "auto" : "low" });
  if (res.status >= 500) throw new Error(`art-shape ${res.status}`);
  return res.ok ? coverOf(((await res.json()) as { cover?: unknown } | null)?.cover) : null;
}

/** Rejects when the picture did not come. */
function readHere(url: string): Promise<ArtCover | null> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // This site's own picture is the one the tile is loading already. Another
    // host's has to be asked for in the way that lets a page read it.
    if (new URL(url, window.location.href).origin !== window.location.origin) img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const side = Math.min(w, h);
        const canvas = document.createElement("canvas");
        canvas.width = ART_SAMPLE;
        canvas.height = ART_SAMPLE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx || side < 1) return resolve(null);
        ctx.imageSmoothingQuality = "high";
        // The middle square of it: what a tile shows (object-fit: cover).
        ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, ART_SAMPLE, ART_SAMPLE);
        resolve(artCover(ctx.getImageData(0, 0, ART_SAMPLE, ART_SAMPLE).data, ART_SAMPLE));
      } catch {
        // The host does not allow the read: no answer.
        resolve(null);
      }
    };
    img.onerror = () => reject(new Error("no picture"));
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

async function answerFor(url: string, onScreen: boolean): Promise<ArtCover | null> {
  const query = artShapeQuery(url);
  if (!query && !readable(url)) return null;
  for (let turn = 0; ; turn += 1) {
    try {
      return await (query ? askServer(query, onScreen) : readHere(url));
    } catch {
      if (turn === AGAIN_MS.length) return null;
      await new Promise((go) => window.setTimeout(go, AGAIN_MS[turn]));
    }
  }
}

function ask(url: string, onScreen = true): Promise<ArtCover | null> {
  let p = asking.get(url);
  if (p) return p;
  const answer = known.get(url);
  if (answer !== undefined) return Promise.resolve(answer);
  const slow = window.setTimeout(() => learn(url, null), SLOW * 1000);
  p = answerFor(url, onScreen).then((cover) => {
    window.clearTimeout(slow);
    asking.delete(url);
    learn(url, cover);
    return cover;
  });
  asking.set(url, p);
  return p;
}

/** How a picture is made to fill its tile (the same answer ArtImg draws by),
 *  for a surface that draws token art itself: the Position card's canvas
 *  (token/phone/positionCard.ts). Null: draw it as it is, which is also what
 *  it hears when the answer takes longer than a tile waits for it. */
export function artCoverOf(url: string): Promise<ArtCover | null> {
  return Promise.race([ask(url), new Promise<null>((go) => window.setTimeout(() => go(null), SLOW * 1000))]);
}

/** Whether a tile shows `src`, or what it has in its place (a letter) while the
 *  picture is lost: it is asked for again a few times, and whenever the phone
 *  is back on line. `onError` goes to the tile's ArtImg. */
export function useArtBack(src: string | null): { shown: boolean; onError: () => void } {
  const [lost, setLost] = useState<string | null>(null);
  useEffect(() => {
    if (lost === null || lost !== src) return;
    let turn = 0;
    let timer = 0;
    let img: HTMLImageElement | null = null;
    const stop = () => {
      window.clearTimeout(timer);
      if (img) img.onload = img.onerror = null;
    };
    const wait = () => {
      if (turn < AGAIN_MS.length) timer = window.setTimeout(again, AGAIN_MS[turn]);
      turn += 1;
    };
    const again = () => {
      stop();
      img = new Image();
      img.onerror = wait;
      img.onload = () => {
        // How it fills its tile was given up on too: that is asked afresh.
        if (!asking.has(lost) && known.get(lost) === null) known.delete(lost);
        setLost(null);
      };
      img.src = lost;
    };
    wait();
    window.addEventListener("online", again);
    return () => {
      window.removeEventListener("online", again);
      stop();
    };
  }, [lost, src]);
  const onError = useCallback(() => setLost(src), [src]);
  return { shown: src !== null && lost !== src, onError };
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** The answer as the <img>'s own style. */
function drawn(src: string, c: ArtCover, ownGround: boolean): CSSProperties | null {
  if (c.mark && ownGround) return null;
  const style: CSSProperties = {};
  // Black goes up to the tile's grey and white stays white. The same sum as
  // the Position card's (positionCard.ts, PositionCardView.tsx).
  if (c.lift > 0) style.filter = `invert(1) brightness(${Math.round((1 - c.lift / 255) * 1000) / 1000}) invert(1)`;
  if (c.clip !== null && c.fill) {
    // Only the disc is wanted, out to `clip`. The <img> draws itself out of
    // sight and has the same picture as its background, with the disc's
    // colour laid over everything outside it.
    const edge = c.clip * c.scale;
    return {
      ...style,
      objectFit: "none",
      objectPosition: "-9999px -9999px",
      backgroundColor: c.under ?? c.fill,
      backgroundImage: `radial-gradient(circle farthest-side at center, transparent ${pct(edge - 0.01)}, ${c.fill} ${pct(edge)}), url(${JSON.stringify(src)})`,
      backgroundPosition: "center",
      backgroundRepeat: "no-repeat",
      backgroundSize: `100% 100%, ${c.scale === 1 ? "cover" : `${pct(c.scale)} auto`}`,
    };
  }
  const ground = c.under ?? c.fill;
  if (ground) style.backgroundColor = ground;
  if (c.scale !== 1) style.transform = `scale(${c.scale})`;
  return style;
}

export function ArtImg({
  src,
  style,
  alt = "",
  ownGround = false,
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string;
  /** This surface has a ground of its own (the homepage's banner): a bare
   *  mark is drawn on that. */
  ownGround?: boolean;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const back = useArtBack(src);
  // Undefined: not answered yet.
  const cover = useSyncExternalStore(listen, () => known.get(src), () => undefined);
  useEffect(() => {
    const img = ref.current;
    if (!img || known.has(src)) return;
    const go = () => void ask(src, img.getBoundingClientRect().top < window.innerHeight);
    if (img.complete || img.getBoundingClientRect().top < window.innerHeight * 1.5) {
      go();
      return;
    }
    img.addEventListener("load", go, { once: true });
    return () => img.removeEventListener("load", go);
  }, [src, back.shown]);
  if (!back.shown) return null;
  const look = cover === undefined ? { opacity: 0 } : cover ? drawn(src, cover, ownGround) : null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- token art comes from any host
    <img ref={ref} src={src} alt={alt} onError={back.onError} {...rest} style={look ? { ...style, ...look } : style} />
  );
}
