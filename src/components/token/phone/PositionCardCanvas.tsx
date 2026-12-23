"use client";

// The Position card on a page: the canvas positionCard.ts draws on, kept as
// wide as the room it is given, with the page's typeface and the pictures it
// needs fetched for it. Two screens show it: the Position screen a holder's
// drawer opens (PositionShare.tsx) and the page a copied link leads to
// (PublicPosition.tsx).
//
// It also makes the card AS A PICTURE ahead of any tap and hands it up
// (`onPicture`): a phone gives its share sheet and its clipboard only to
// something done at once on a tap, so the picture must be ready before one.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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

const WEIGHTS = [400, 600, 700, 800];

interface Pictures {
  avatar: CardPicture | null;
  art: CardPicture | null;
  mark: HTMLImageElement | null;
}

export function PositionCardCanvas({
  input,
  look,
  label,
  onPicture,
}: {
  input: PositionCardInput;
  look: CardLook;
  /** What the card says, for a reader who cannot see it. */
  label: string;
  /** The card as a PNG, whenever it has changed and is whole (not mid-replay).
   *  Null while a new one is being made. */
  onPicture?: (picture: Blob | null) => void;
}) {
  const [family, setFamily] = useState<string | null>(null);
  const [pics, setPics] = useState<Pictures>({ avatar: null, art: null, mark: null });
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const hand = useRef(onPicture);
  hand.current = onPicture;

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
    const k = (width / CARD_W) * Math.min(3, window.devicePixelRatio || 1);
    const w = Math.round(CARD_W * k);
    const h = Math.round(CARD_H * k);
    if (node.width !== w || node.height !== h) {
      node.width = w;
      node.height = h;
    }
    const ctx = node.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPositionCard(ctx, model, look, family);
  }, [model, look, family, width]);

  // The same card as a picture, whole.
  const whole = look.progress >= 1;
  const { usd, marks, ref } = look;
  useEffect(() => {
    if (!family || !whole) return;
    let live = true;
    hand.current?.(null);
    try {
      renderPositionCard(model, { usd, marks, ref, progress: 1 }, family)?.toBlob((blob) => {
        if (live) hand.current?.(blob);
      }, "image/png");
    } catch {
      // No picture can be made here: the screen says so when one is asked for.
    }
    return () => {
      live = false;
    };
  }, [model, usd, marks, ref, family, whole]);

  return (
    <div ref={box}>
      <canvas ref={canvas} role="img" aria-label={label} style={{ display: "block", width: "100%", aspectRatio: `${CARD_W} / ${CARD_H}` }} />
    </div>
  );
}
