"use client";

// The Position card AS A PICTURE: the PNG that "Share" and "Copy image" hand
// to another app (PositionShare.tsx). positionCard.ts draws it on a canvas
// that is never shown; the card that is looked at is PositionCardView's.
//
// A phone gives its share sheet and its clipboard only to something done AT
// ONCE on a tap, so the picture cannot be waited for. It is made ahead, in
// the background, every time what the card says changes, and `take()` returns
// it. If a tap lands before the background copy is in, or the card has just
// changed, `take()` makes the picture there and then instead (the slower way
// a canvas has of handing itself over, which does not wait). So a tap never
// goes out without the picture, and never with an old one.
//
// Nothing is drawn onto the canvas that the page may not read back: a picture
// from a host that does not allow it is left out (its initial stands in), or
// the phone would refuse to hand the PNG over at all (positionCard.loadPicture).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { artCoverOf } from "@/components/ui/ArtImg";
import {
  loadPicture,
  loadSigmaMark,
  renderPositionCard,
  type CardPicture,
  type PositionCardInput,
  type PositionCardModel,
} from "./positionCard";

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

/** `take()` gives the card as a PNG, whole, as its three switches stand now.
 *  Null only where a canvas cannot be read at all. */
export function usePositionPicture(input: PositionCardInput, usd: boolean, marks: boolean, ref: boolean): { take: () => Blob | null } {
  const [family, setFamily] = useState<string | null>(null);
  const [pics, setPics] = useState<Pictures>({ avatar: null, art: null, mark: null });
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
    // A face that will not load must not hold the picture back.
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

  // Everything the picture shows, as one string: a new picture is made only
  // when this changes, however often the screen above redraws.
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

  const take = useCallback(() => {
    const at = now.current;
    if (made.current && made.current.key === at.key) return made.current.blob;
    const face = at.family ?? window.getComputedStyle(document.body).fontFamily ?? "system-ui, sans-serif";
    const blob = pngNow(renderPositionCard(at.model, { usd: at.usd, marks: at.marks, ref: at.ref, progress: 1 }, face));
    if (blob) made.current = { key: at.key, blob };
    return blob;
  }, []);

  return useMemo(() => ({ take }), [take]);
}
