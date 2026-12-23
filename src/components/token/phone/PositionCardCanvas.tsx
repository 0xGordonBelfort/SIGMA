"use client";

// The Position card on a page: the canvas positionCard.ts draws on, kept as
// wide as the room it is given, with the page's typeface and the pictures it
// needs fetched for it. Two screens show it: the Position screen a holder's
// drawer opens (PositionShare.tsx) and the page a copied link leads to
// (PublicPosition.tsx).
//
// ── THE CARD AS A PICTURE ──
// "Share" and "Copy image" hand the card over as a PNG, and a phone gives its
// share sheet and its clipboard only to something done AT ONCE on a tap: the
// picture cannot be waited for. So it is made ahead, in the background, every
// time what the card says changes, and `take()` (handed up through `handle`)
// returns it. If a tap lands before the background copy is in, or the card
// has just changed, `take()` makes the picture there and then instead (the
// slower way a canvas has of handing itself over, which does not wait), so a
// tap never goes out without the picture, and never with an old one.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { artCoverOf } from "@/components/ui/ArtImg";
import {
  CARD_H,
  CARD_W,
  drawPositionCard,
  loadPicture,
  loadSigmaMark,
  renderPositionCard,
  type CardLook,
  type CardPicture,
  type PositionCardModel,
} from "./positionCard";

/** Everything the card says, before its pictures are fetched. */
export interface PositionCardInput {
  name: string;
  avatarUrl: string | null;
  open: boolean;
  dateText: string;
  tokenName: string;
  tokenImage: string | null;
  points: readonly { t: number; c: number }[];
  marks: readonly { t: number; side: "buy" | "sell" }[];
  gainUsd: number | null;
  gainPct: number | null;
  investedUsd: number | null;
  entryCapUsd: number | null;
  currentCapUsd: number | null;
  refCode: string | null;
}

/** What a screen holds to get the card as a picture. */
export interface CardPictureHandle {
  /** The card as a PNG, as it stands now (whole, never mid-replay). Null only
   *  where a canvas cannot be read at all. */
  take: () => Blob | null;
}

const WEIGHTS = [400, 500, 600, 700, 800];

interface Pictures {
  avatar: CardPicture | null;
  art: CardPicture | null;
  mark: HTMLImageElement | null;
}

/** A canvas as a PNG, without waiting. */
function pngNow(canvas: HTMLCanvasElement | null): Blob | null {
  if (!canvas) return null;
  try {
    const url = canvas.toDataURL("image/png");
    const raw = window.atob(url.slice(url.indexOf(",") + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: "image/png" });
  } catch {
    return null;
  }
}

export function PositionCardCanvas({
  input,
  look,
  label,
  handle,
}: {
  input: PositionCardInput;
  look: CardLook;
  /** What the card says, for a reader who cannot see it. */
  label: string;
  /** Filled with the way to take the card as a picture. */
  handle?: MutableRefObject<CardPictureHandle | null>;
}) {
  const [family, setFamily] = useState<string | null>(null);
  const [pics, setPics] = useState<Pictures>({ avatar: null, art: null, mark: null });
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const made = useRef<{ key: string; blob: Blob } | null>(null);

  // The page's own typeface, once its weights are in.
  useEffect(() => {
    let live = true;
    const face = window.getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
    const set = () => {
      if (live) setFamily(face);
    };
    const loaded = document.fonts?.load ? Promise.all(WEIGHTS.map((w) => document.fonts.load(`${w} 16px ${face}`))) : Promise.resolve([]);
    loaded.then(set, set);
    // A face that will not load must not hold the card back.
    const timer = window.setTimeout(set, 1500);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, []);

  const { avatarUrl, tokenImage } = input;
  useEffect(() => {
    let live = true;
    void loadSigmaMark().then((mark) => {
      if (live) setPics((p) => ({ ...p, mark }));
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    setPics((p) => (p.avatar ? { ...p, avatar: null } : p));
    void loadPicture(avatarUrl).then((img) => {
      if (live && img) setPics((p) => ({ ...p, avatar: { img } }));
    });
    return () => {
      live = false;
    };
  }, [avatarUrl]);
  useEffect(() => {
    let live = true;
    setPics((p) => (p.art ? { ...p, art: null } : p));
    void loadPicture(tokenImage).then(async (img) => {
      if (!img || !tokenImage) return;
      const cover = await artCoverOf(tokenImage);
      if (live) setPics((p) => ({ ...p, art: { img, cover } }));
    });
    return () => {
      live = false;
    };
  }, [tokenImage]);

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const model = useMemo<PositionCardModel>(
    () => ({
      name: input.name,
      avatar: pics.avatar,
      open: input.open,
      dateText: input.dateText,
      tokenName: input.tokenName,
      tokenArt: pics.art,
      points: input.points,
      marks: input.marks,
      gainUsd: input.gainUsd,
      gainPct: input.gainPct,
      investedUsd: input.investedUsd,
      entryCapUsd: input.entryCapUsd,
      currentCapUsd: input.currentCapUsd,
      refCode: input.refCode,
      mark: pics.mark,
    }),
    [input, pics]
  );

  // The card on screen.
  useEffect(() => {
    const node = canvas.current;
    if (!node || !family || !(width > 0)) return;
    // One pixel of the canvas for every pixel of the screen it covers.
    const screen = Math.min(4, window.devicePixelRatio || 1);
    const k = (width / CARD_W) * screen;
    const w = Math.round(CARD_W * k);
    const h = Math.round(CARD_H * k);
    if (node.width !== w || node.height !== h) {
      node.width = w;
      node.height = h;
    }
    // And its box exactly that size: a canvas shown at any other size is
    // resampled by the browser, which is what makes a drawing look soft.
    node.style.width = `${w / screen}px`;
    node.style.height = `${h / screen}px`;
    const ctx = node.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPositionCard(ctx, model, look, family);
  }, [model, look, family, width]);

  // ── The card as a picture ──
  // Everything the picture shows, as one string: a new picture is made only
  // when this changes, however often the screen above redraws.
  const { usd, marks, ref } = look;
  const key = useMemo(
    () =>
      JSON.stringify([
        input.name,
        input.open,
        input.dateText,
        input.tokenName,
        input.gainUsd,
        input.gainPct,
        input.investedUsd,
        input.entryCapUsd,
        input.currentCapUsd,
        input.refCode,
        input.points.map((p) => [p.t, p.c]),
        input.marks.map((m) => [m.t, m.side]),
        usd,
        marks,
        ref,
        family,
        pics.avatar?.img.src ?? null,
        pics.art?.img.src ?? null,
        pics.mark !== null,
      ]),
    [input, usd, marks, ref, family, pics]
  );
  // What `take` reads, kept current without re-making `take` itself.
  const now = useRef({ key, model, usd, marks, ref, family });
  now.current = { key, model, usd, marks, ref, family };

  // Ahead of any tap, in the background.
  useEffect(() => {
    if (!family) return;
    let live = true;
    const at = now.current;
    try {
      renderPositionCard(at.model, { usd: at.usd, marks: at.marks, ref: at.ref, progress: 1 }, family)?.toBlob((blob) => {
        if (live && blob) made.current = { key, blob };
      }, "image/png");
    } catch {
      // `take` will try again at the tap.
    }
    return () => {
      live = false;
    };
  }, [key, family]);

  useEffect(() => {
    if (!handle) return;
    handle.current = {
      take: () => {
        const at = now.current;
        if (made.current && made.current.key === at.key) return made.current.blob;
        if (!at.family) return null;
        const blob = pngNow(renderPositionCard(at.model, { usd: at.usd, marks: at.marks, ref: at.ref, progress: 1 }, at.family));
        if (blob) made.current = { key: at.key, blob };
        return blob;
      },
    };
    return () => {
      handle.current = null;
    };
  }, [handle]);

  return (
    <div ref={box}>
      <canvas ref={canvas} role="img" aria-label={label} style={{ display: "block", width: "100%", aspectRatio: `${CARD_W} / ${CARD_H}` }} />
    </div>
  );
}
