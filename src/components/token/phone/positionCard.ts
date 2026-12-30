// The Position card: one holder's position in one token. This file is the
// card's measurements and its drawing AS A PICTURE (a canvas, for "Copy
// image" and Share); PositionCardView draws the same card on screen, as
// letters and shapes, from the same measurements.
//
// Founder, 2026-12-23, with FOMO's own card for reference: "the shareable
// link for said PNL position and we want to mimic these exactly but the PNL
// will say sigma with our logo instead of fomo. All the button[s] and share
// li[nk]s should work as well." Then, of my first drawing of it (a cyan frame
// and a black foot): "we need to do another pass at the ending PNL card. Make
// it look just like the screenshot. Exactly to the T. Only change is we are
// gna make it green instead of blue and we are gna put our logo in the bottom
// left." And: "our ref fees small print should read 20-27%. The small greyed
// out fomo eyes logo in the top area of the top right chart, should be a
// greyed out sigma logo. Our hold[er]s profile graphics and token graphics
// stay square rounded corners."
//
// So this is the reference's card, measured and redrawn, with exactly those
// changes: green where it is blue, Sigma's mark and name where its wordmark
// is, a grey Sigma mark where its small grey glyph is, his figure in the
// small print, and rounded-square pictures.
//
// ── WHY THE PICTURE IS DRAWN ON A CANVAS ──
// "Copy image" and sharing the picture need the card AS a picture. A page
// cannot photograph its own elements, the app has no image library, and
// iPhone Safari refuses the usual trick (an SVG holding HTML is treated as
// unreadable there). A canvas is the one thing every phone hands back as a
// PNG. The card was at first SHOWN as that canvas too; it is now shown as
// vector (PositionCardView has his words on why), and this drawing is made
// only when a picture is asked for (usePositionPicture). The two share every
// measurement, colour and the chart's geometry below, so they are one card.
// Nothing is drawn onto the canvas that the page may not read back: a picture
// from a host that does not allow it is left out (its initial stands in), or
// the phone would refuse to hand the PNG over at all (loadPicture).
//
// ── MEASURED OFF THE REFERENCE ──
// A 1179 x 2556 file, 3 file pixels to the point, read pixel by pixel. The
// card is 360 x 421.7 there, and every number below is in that card's own
// units from its top-left corner (the canvas is scaled to whatever width the
// phone gives it). Type sizes are set so THIS typeface's capitals stand as
// tall as the reference's (name 12.7, gain 20, percent 11.7, cell figures 10,
// cell names 8.7, date 8.3, small print 10, code 11.3), and weights so its
// strokes are as heavy.
//   the frame       4 wide, 12px corners; the ground inside it has 8px
//                   corners at the top and 11px ones where it meets the foot
//   who             picture 48 at 16, 15.7; name from 77, capitals' top at
//                   21; "Open" 38.7 x 18.7 at 76, 44.7; the date's right
//                   edge at 339.3, its foot at 31; the small grey mark under
//                   it, right edge at 337.3, centred on 51.5
//   the chart       the line from 12 to 348 across and 94 to 192 down, 3px;
//                   each trade a disc 18 across, ringed 2
//   the panel       336 x 139 at 12, 211, 12px corners, a hairline round it;
//                   the token's picture (20) and name centred, the name's
//                   foot at 239.7, a dotted line under it at 248.7; the gain
//                   and its percent centred, their feet at 278 and 274.4,
//                   15.7 between them; a hairline at 296.4; three cells, name
//                   at 316.7 and figure at 336.7, hairlines between
//   the foot        61 tall, the frame's own colour: the logo from 17.6,
//                   28 tall; the small print and the code right-aligned at
//                   343.3, their feet at 386 and 406
//
// ── THE GREEN, AND THE WHITE MARK ON IT ──
// He picked the green himself, from eight frames drawn side by side (the
// app's greens from #4ade80 down to #166534): first the deeper #16a34a, then
// "Actually top right! ... That's a better choice of green", which is
// #22c55e, with white words on it as the reference has on its blue.
// Sigma's mark is cyan and loses itself on a green that light. He first asked
// for "some black gradient blur under the blue sigma symbol so it doesn't get
// washed out on the green", picked a strength of it, and then settled it
// another way: "Actually just for this section only, take away the black
// gradient blur and make the sigma symbol white."
// So IN THIS CARD'S FOOT, AND NOWHERE ELSE, the mark is drawn white, beside
// the white name. Everywhere else it is its own cyan and is never recoloured
// (ui/SigmaMark has that rule; this is his one stated exception to it). The
// small mark in the card's top corner is grey, also by his word (above).
// The chart, the gain and "Open" keep the page's bright green.

import { usdCompact, usdFull } from "./phoneTokenMath";
import { SIGMA_MARK_H, SIGMA_MARK_PATH, SIGMA_MARK_W } from "@/components/ui/sigmaMarkShape";
import type { ArtCover } from "@/lib/marketTokens/artShape";

export const CARD_W = 360;
export const CARD_H = 421.7;

const GROUND = "#000000";
const UP = "#4ade80";
const DOWN = "#fb7185";
const INK = "#ffffff";
const SOFT = "#9899a3";
const DIM = "#6b6c76";
const FAINT = "#474b52";
/** The frame and the foot: the green he picked (see "The green"). */
const FRAME = "#22c55e";
const PANEL = "#111311";
const EDGE = "#232723";
/** The same colours for the card's on-screen drawing (PositionCardView). */
export const CARD_COLORS = { GROUND, UP, DOWN, INK, SOFT, DIM, FAINT, FRAME, PANEL, EDGE } as const;
/** How strongly the foot's small print stands on the green. The reference's
 *  is white at half strength on its blue; on this lighter green that is too
 *  faint to read (founder, 2026-12-23: "sharper, and more legible"). */
export const SMALL_PRINT_ALPHA = 0.88;

/** The foot's small print: the founder's words for it, 2026-12-23 ("our ref
 *  fees small print should read 20-27%"), in the reference's sentence.
 *  ⚠️ WHAT THE CODE DOES TODAY IS LESS: a referred account pays 10% less of
 *  Sigma's fee on cross-chain buys, and nothing less anywhere else
 *  (lib/launchpad/fees.ts `referralDiscountPct`; the fee map, "Rail:
 *  cross-chain buy"). Making this line true is build work, and on Solana it
 *  is a contract change (the fee's legs are fixed on chain). Told to him. */
export const REFERRAL_LINE = "20-27% off fees with code";

/** Everything the card says, before any picture is fetched for it. Both of
 *  the card's drawings start from this: the one on screen (PositionCardView)
 *  and the picture handed to other apps (this file's canvas). */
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
  /** What those dollars are called, where it is not "Invested". */
  cost?: string;
  /** The average entry and where it stands now, as the card writes them:
   *  market caps ("$582K"), or for a stock the price of a share. */
  entryWords: string;
  currentWords: string;
  refCode: string | null;
}

/** A picture the card may draw: its image, and for token art how it is made
 *  to fill its tile (ui/ArtImg). */
export interface CardPicture {
  img: HTMLImageElement;
  cover?: ArtCover | null;
}

export interface PositionCardModel {
  /** "@rowdy", or their wallet, shortened. */
  name: string;
  avatar: CardPicture | null;
  /** The position is still held. */
  open: boolean;
  /** "Dec 23, 2026". */
  dateText: string;
  /** "Playmint". */
  tokenName: string;
  tokenArt: CardPicture | null;
  /** The chart's line: market cap over the window, oldest first. */
  points: readonly { t: number; c: number }[];
  marks: readonly { t: number; side: "buy" | "sell" }[];
  gainUsd: number | null;
  gainPct: number | null;
  investedUsd: number | null;
  /** What those dollars are called, where it is not "Invested". */
  cost?: string;
  /** The average entry and where it stands now, as the card writes them:
   *  market caps ("$582K"), or for a stock the price of a share. */
  entryWords: string;
  currentWords: string;
  /** The sharer's own referral code, when they have one. */
  refCode: string | null;
}

/** The three switches under the card, and where a replay stands. */
export interface CardLook {
  usd: boolean;
  marks: boolean;
  ref: boolean;
  /** How much of the chart is drawn, 0 to 1. */
  progress: number;
  /** The gain as it stood at that moment of a replay; left out, the model's. */
  frame?: { gainUsd: number; gainPct: number } | null;
}

type Ctx = CanvasRenderingContext2D;

// ── SHARPNESS ──
// Founder, 2026-12-23, of the first card on his phone beside the reference:
// "the ref screenshot font looked a little more sharp and clear. Ours feel
// like 720p instead of their 1080p."
// What a page's own text gets and a canvas's does not is PLACEMENT: a page
// sets each line's foot and each hairline on a whole pixel, and a line that
// falls between two is smeared over both. The card's units are not always
// whole pixels, so everything with a straight edge is put on the nearest
// pixel here: every line of text's foot and start, every hairline, every
// panel's and picture's edges. (The card he was looking at is drawn as
// vector now, PositionCardView; this keeps the PICTURE as crisp as a picture
// can be.)

/** How many screen pixels one of the card's units is, as it is being drawn. */
const density = (ctx: Ctx) => Math.max(0.01, Math.abs(ctx.getTransform().a));

/** `v` moved to the nearest screen pixel boundary, in the card's units. */
function snap(ctx: Ctx, v: number, axis: "x" | "y"): number {
  const t = ctx.getTransform();
  const k = axis === "x" ? t.a : t.d;
  const off = axis === "x" ? t.e : t.f;
  return k > 0 ? (Math.round(v * k + off) - off) / k : v;
}

/** A hairline: a filled bar whose every edge is on a pixel, and which is at
 *  least one pixel thick however small the card is drawn. */
function hair(ctx: Ctx, x: number, y: number, w: number, h: number) {
  const px = 1 / density(ctx);
  const x0 = snap(ctx, x, "x");
  const y0 = snap(ctx, y, "y");
  ctx.fillRect(x0, y0, Math.max(px, snap(ctx, x + w, "x") - x0), Math.max(px, snap(ctx, y + h, "y") - y0));
}

/** A rectangle with each corner's own radius: top-left, top-right,
 *  bottom-right, bottom-left. One number is all four. */
function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number | [number, number, number, number]) {
  const [tl, tr, br, bl] = (typeof r === "number" ? [r, r, r, r] : r).map((k) => Math.max(0, Math.min(k, w / 2, h / 2)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.arcTo(x + w, y, x + w, y + h, tr);
  ctx.arcTo(x + w, y + h, x, y + h, br);
  ctx.arcTo(x, y + h, x, y, bl);
  ctx.arcTo(x, y, x + w, y, tl);
  ctx.closePath();
}

/** A picture in a rounded-square tile, or the tile with an initial. Never a
 *  circle: "Our hold[er]s profile graphics and token graphics stay square
 *  rounded corners." */
function tile(ctx: Ctx, pic: CardPicture | null, left: number, top: number, side: number, r: number, initial: string, family: string) {
  const x = snap(ctx, left, "x");
  const y = snap(ctx, top, "y");
  const size = snap(ctx, left + side, "x") - x;
  ctx.save();
  rounded(ctx, x, y, size, size, r);
  ctx.clip();
  const cover = pic?.cover ?? null;
  ctx.fillStyle = cover?.fill ?? cover?.under ?? "#1b1e1b";
  ctx.fillRect(x, y, size, size);
  if (pic) {
    const { img } = pic;
    // Cover the tile, as ui/ArtImg draws it: a round logo enlarged until its
    // disc does, or the disc alone on its own colour.
    const grow = cover?.scale ?? 1;
    const k = (Math.max(size / img.naturalWidth, size / img.naturalHeight) || 1) * grow;
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    ctx.save();
    if (cover && cover.clip !== null) {
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, (size / 2) * cover.clip * grow, 0, Math.PI * 2);
      if (cover.under) {
        ctx.fillStyle = cover.under;
        ctx.fill();
      }
      ctx.clip();
    }
    ctx.drawImage(img, x + (size - w) / 2, y + (size - h) / 2, w, h);
    ctx.restore();
    if (cover?.lift) {
      // Its black up to the tile's grey, white left white: ArtImg's filter as
      // a blend (Safari's canvas has no filter).
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = `rgb(${cover.lift}, ${cover.lift}, ${cover.lift})`;
      ctx.fillRect(x, y, size, size);
    }
  } else {
    ctx.fillStyle = INK;
    ctx.font = `700 ${size * 0.4}px ${family}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initial.slice(0, 1).toUpperCase(), x + size / 2, y + size / 2 + size * 0.02);
  }
  ctx.restore();
}

interface Type {
  size: number;
  weight: number;
  color: string;
  align?: CanvasTextAlign;
  alpha?: number;
}

function write(ctx: Ctx, family: string, text: string, x: number, y: number, t: Type) {
  ctx.font = `${t.weight} ${t.size}px ${family}`;
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.globalAlpha = t.alpha ?? 1;
  // Its foot on a pixel row, and its start on a pixel column (centred text
  // keeps its centre).
  ctx.fillText(text, t.align === "center" ? x : snap(ctx, x, "x"), snap(ctx, y, "y"));
  ctx.globalAlpha = 1;
}

function widthOf(ctx: Ctx, family: string, text: string, size: number, weight: number): number {
  ctx.font = `${weight} ${size}px ${family}`;
  return ctx.measureText(text).width;
}

/** The text, cut with an ellipsis to fit `max`. */
function fitted(ctx: Ctx, family: string, text: string, size: number, weight: number, max: number): string {
  if (widthOf(ctx, family, text, size, weight) <= max) return text;
  let cut = text;
  while (cut.length > 1 && widthOf(ctx, family, `${cut}…`, size, weight) > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** ▲ or ▼, `w` wide, standing between `top` and `foot`. */
function triangle(ctx: Ctx, x: number, top: number, foot: number, w: number, up: boolean, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (up) {
    ctx.moveTo(x, foot);
    ctx.lineTo(x + w, foot);
    ctx.lineTo(x + w / 2, top);
  } else {
    ctx.moveTo(x, top);
    ctx.lineTo(x + w, top);
    ctx.lineTo(x + w / 2, foot);
  }
  ctx.closePath();
  ctx.fill();
}

/** Sigma's mark in one flat colour, `h` tall, its left edge at `x` and its top
 *  at `y`; returns how wide it came out. The mark's own shape is kept; only
 *  its colour is laid over it. This card draws it that way twice, both by the
 *  founder's word and nowhere else in the app: the small grey mark in its top
 *  corner ("a greyed out sigma logo") and the white one in its foot ("for
 *  this section only ... make the sigma symbol white"). It is drawn from its
 *  outline, never from a picture that has to arrive first: "The sigma symbol
 *  in white is missing in these last two screenshots" (2026-12-24). */
function flatMark(ctx: Ctx, x: number, y: number, h: number, color: string): number {
  const k = h / SIGMA_MARK_H;
  ctx.save();
  ctx.translate(snap(ctx, x, "x"), snap(ctx, y, "y"));
  ctx.scale(k, k);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(SIGMA_MARK_PATH));
  ctx.restore();
  return SIGMA_MARK_W * k;
}

export const signedUsd = (n: number) => `${n < 0 ? "\u2212" : "+"}${usdFull(Math.abs(n))}`;
export const pctText = (n: number) => `${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

// ── Measuring words ──
// Both drawings set some words by their width (the token's name is centred
// with its picture, a long name or code is cut or shrunk to fit). One hidden
// canvas measures for both, so they agree.
let ruler: CanvasRenderingContext2D | null = null;

/** How wide `text` is at this size and weight in the page's typeface. */
export function textWidth(text: string, size: number, weight: number, family: string): number {
  if (typeof document === "undefined") return text.length * size * 0.56;
  if (!ruler) ruler = document.createElement("canvas").getContext("2d");
  if (!ruler) return text.length * size * 0.56;
  ruler.font = `${weight} ${size}px ${family}`;
  return ruler.measureText(text).width;
}

/** The text, cut with an ellipsis to fit `max`. */
export function fitText(text: string, size: number, weight: number, family: string, max: number): string {
  if (textWidth(text, size, weight, family) <= max) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, weight, family) > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

// The chart's line, and the dotted ground behind it (ChartGrid has the
// measurements: 8.33 between dots, 1.5 across, fading from the middle).
export const LINE_X0 = 12;
export const LINE_X1 = 348;
export const LINE_TOP = 94;
export const LINE_FOOT = 192;
export const GRID = { x: 4, y: 74, w: 352, h: 134, step: 25 / 3, dot: 0.75, alpha: 0.13, reach: 0.725, left: 5 };

/** The chart, worked out once for both drawings: where the line runs, whether
 *  it ends above where it began, and where each trade's disc sits (on the
 *  candle that covers its moment, as the page's own chart places it). Null
 *  with fewer than two candles. */
export interface ChartShape {
  up: boolean;
  line: { x: number; y: number }[];
  marks: { x: number; y: number; side: "buy" | "sell" }[];
}

export function chartShape(
  pts: readonly { t: number; c: number }[],
  marks: readonly { t: number; side: "buy" | "sell" }[]
): ChartShape | null {
  if (pts.length < 2) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    if (p.c < lo) lo = p.c;
    if (p.c > hi) hi = p.c;
  }
  if (!(hi > lo)) {
    hi = lo * 1.05 + 1e-9;
    lo *= 0.95;
  }
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const tx = (t: number) => (t1 > t0 ? LINE_X0 + ((t - t0) / (t1 - t0)) * (LINE_X1 - LINE_X0) : LINE_X1);
  const vy = (v: number) => LINE_FOOT - ((v - lo) / (hi - lo)) * (LINE_FOOT - LINE_TOP);
  return {
    up: pts[pts.length - 1].c >= pts[0].c,
    line: pts.map((p) => ({ x: tx(p.t), y: vy(p.c) })),
    marks: marks
      .filter((m) => m.t >= t0 && m.t <= t1)
      .map((m) => {
        let best = pts[0];
        for (const p of pts) if (Math.abs(p.t - m.t) < Math.abs(best.t - m.t)) best = p;
        return { x: tx(best.t), y: vy(best.c), side: m.side };
      }),
  };
}

function chart(ctx: Ctx, m: PositionCardModel, look: CardLook, family: string) {
  // The ground.
  ctx.fillStyle = INK;
  for (let gy = GRID.y + GRID.step / 2; gy < GRID.y + GRID.h; gy += GRID.step) {
    for (let gx = GRID.x + GRID.left; gx < GRID.x + GRID.w; gx += GRID.step) {
      const dx = (gx - (GRID.x + GRID.w / 2)) / GRID.w;
      const dy = (gy - (GRID.y + GRID.h / 2)) / GRID.h;
      const fade = 1 - Math.hypot(dx, dy) / GRID.reach;
      if (fade <= 0) continue;
      ctx.globalAlpha = GRID.alpha * fade;
      ctx.beginPath();
      ctx.arc(gx, gy, GRID.dot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  const shape = chartShape(m.points, m.marks);
  if (!shape) return;
  const color = shape.up ? UP : DOWN;
  const progress = Math.max(0, Math.min(1, look.progress));
  const edge = LINE_X0 + (LINE_X1 - LINE_X0) * progress;

  ctx.save();
  // A replay draws the line as far as it has got.
  ctx.beginPath();
  ctx.rect(4, GRID.y, (progress >= 1 ? CARD_W - 4 : edge) - 4, GRID.h);
  ctx.clip();
  const trace = () => {
    ctx.beginPath();
    shape.line.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  };
  const tint = ctx.createLinearGradient(0, LINE_TOP, 0, GRID.y + GRID.h);
  tint.addColorStop(0, shape.up ? "rgba(74, 222, 128, 0.13)" : "rgba(251, 113, 133, 0.13)");
  tint.addColorStop(1, shape.up ? "rgba(74, 222, 128, 0)" : "rgba(251, 113, 133, 0)");
  trace();
  ctx.lineTo(LINE_X1, GRID.y + GRID.h);
  ctx.lineTo(LINE_X0, GRID.y + GRID.h);
  ctx.closePath();
  ctx.fillStyle = tint;
  ctx.fill();
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  if (!look.marks) return;
  for (const mark of shape.marks) {
    if (mark.x > edge + 0.5) continue;
    const buy = mark.side === "buy";
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = GROUND;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = buy ? UP : DOWN;
    ctx.fill();
    write(ctx, family, buy ? "B" : "S", mark.x, mark.y + 3.4, { size: 9.5, weight: 800, color: buy ? "#052e16" : "#2b0a10", align: "center" });
  }
}

function panel(ctx: Ctx, m: PositionCardModel, look: CardLook, family: string) {
  const X = 12;
  const Y = 211;
  const W = 336;
  const H = 139;
  const mid = X + W / 2;
  // The panel and the hairline round it, their edges on pixels.
  const px = 1 / density(ctx);
  const line = Math.max(px, Math.round(density(ctx)) * px);
  const x0 = snap(ctx, X, "x");
  const y0 = snap(ctx, Y, "y");
  const w0 = snap(ctx, X + W, "x") - x0;
  const h0 = snap(ctx, Y + H, "y") - y0;
  rounded(ctx, x0, y0, w0, h0, 12);
  ctx.fillStyle = PANEL;
  ctx.fill();
  rounded(ctx, x0 + line / 2, y0 + line / 2, w0 - line, h0 - line, 12 - line / 2);
  ctx.strokeStyle = EDGE;
  ctx.lineWidth = line;
  ctx.stroke();

  // The token: its picture and its name, centred, a dotted line under the name.
  const name = fitted(ctx, family, m.tokenName, 15.5, 600, W - 80);
  const nameW = widthOf(ctx, family, name, 15.5, 600);
  const rowX = mid - (20 + 7 + nameW) / 2;
  tile(ctx, m.tokenArt, rowX, 224, 20, 4.4, m.tokenName, family);
  write(ctx, family, name, rowX + 27, 239.7, { size: 15.5, weight: 600, color: INK });
  ctx.fillStyle = FAINT;
  for (let x = rowX + 27 + 0.9; x < rowX + 27 + nameW; x += 4.2) {
    ctx.beginPath();
    ctx.arc(x, 248.7, 0.85, 0, Math.PI * 2);
    ctx.fill();
  }

  // The gain and its percent. A replay shows them as they stood.
  const gainUsd = look.frame ? look.frame.gainUsd : m.gainUsd;
  const gainPct = look.frame ? look.frame.gainPct : m.gainPct;
  if (gainPct == null || (look.usd && gainUsd == null)) {
    write(ctx, family, "—", mid, 278, { size: 27.5, weight: 600, color: DIM, align: "center" });
  } else {
    const pct = pctText(gainPct);
    const pctUp = gainPct >= 0;
    if (look.usd && gainUsd != null) {
      const big = signedUsd(gainUsd);
      const color = gainUsd >= 0 ? UP : DOWN;
      // The gain, 15.7 of space, then "(", the triangle, the percent, ")".
      // Shrunk together when the two will not fit the panel.
      const measure = (k: number) => {
        const bigW = widthOf(ctx, family, big, 27.5 * k, 600);
        const paren = widthOf(ctx, family, "(", 16 * k, 500);
        const pctW = widthOf(ctx, family, pct, 16 * k, 600);
        return { bigW, paren, pctW, total: bigW + 15.7 * k + paren + 5.5 * k + 8.6 * k + 4.8 * k + pctW + 3.5 * k + paren };
      };
      const k = Math.min(1, (W - 28) / measure(1).total);
      const { bigW, paren, pctW, total } = measure(k);
      let x = mid - total / 2;
      write(ctx, family, big, x, 278, { size: 27.5 * k, weight: 600, color });
      x += bigW + 15.7 * k;
      write(ctx, family, "(", x, 274.4, { size: 16 * k, weight: 500, color: FAINT });
      x += paren + 5.5 * k;
      triangle(ctx, x, 274.4 - 9.6 * k, 274.4 - 2.2 * k, 8.6 * k, pctUp, pctUp ? UP : DOWN);
      x += 8.6 * k + 4.8 * k;
      write(ctx, family, pct, x, 274.4, { size: 16 * k, weight: 600, color: INK });
      x += pctW + 3.5 * k;
      write(ctx, family, ")", x, 274.4, { size: 16 * k, weight: 500, color: FAINT });
    } else {
      // Dollars hidden: the percent stands alone.
      const color = pctUp ? UP : DOWN;
      const pctW = widthOf(ctx, family, pct, 27.5, 600);
      const x = mid - (15 + 8 + pctW) / 2;
      triangle(ctx, x, 278 - 16.5, 278 - 3.6, 15, pctUp, color);
      write(ctx, family, pct, x + 23, 278, { size: 27.5, weight: 600, color });
    }
  }

  // The cells, with hairlines between them. With dollars hidden, what was
  // invested goes too.
  const cells: { name: string; figure: string }[] = [];
  if (look.usd) cells.push({ name: m.cost ?? "Invested", figure: usdCompact(m.investedUsd, 1) });
  cells.push({ name: "Avg. entry", figure: m.entryWords });
  cells.push({ name: "Current", figure: m.currentWords });
  ctx.fillStyle = EDGE;
  hair(ctx, X + 1, 296.4, W - 2, 1);
  const cellW = W / cells.length;
  cells.forEach((cell, i) => {
    const cx = X + cellW * (i + 0.5);
    if (i > 0) {
      ctx.fillStyle = EDGE;
      hair(ctx, X + cellW * i - 0.5, 297.4, 1, Y + H - 298.4);
    }
    write(ctx, family, cell.name, cx, 316.7, { size: 12, weight: 500, color: SOFT, align: "center" });
    write(ctx, family, cell.figure, cx, 336.7, { size: 13.8, weight: 600, color: INK, align: "center" });
  });
}

/** The foot: the frame's own colour from the ground's edge down to the card's.
 *  Sigma's mark and name, both white, where the reference has its wordmark;
 *  the small print and the sharer's code at the right. */
function foot(ctx: Ctx, m: PositionCardModel, look: CardLook, family: string) {
  let x = 17.6;
  // The mark, white on the green (see "The green, and the white mark on it"),
  // 28 tall as the reference's wordmark is.
  x += flatMark(ctx, x, 377.4, 28, INK) + 8.5;
  write(ctx, family, "Sigma", x, 400.8, { size: 26, weight: 700, color: INK });
  if (!look.ref || !m.refCode) return;
  const right = 343.3;
  // The code, as large as the room beside the name allows.
  const room = right - (x + widthOf(ctx, family, "Sigma", 26, 700) + 16);
  const lineSize = Math.max(9, Math.min(13.8, (13.8 * room) / Math.max(1, widthOf(ctx, family, REFERRAL_LINE, 13.8, 600))));
  write(ctx, family, REFERRAL_LINE, right, 386, { size: lineSize, weight: 600, color: INK, align: "right", alpha: SMALL_PRINT_ALPHA });
  const codeSize = Math.max(9, Math.min(15.6, (15.6 * room) / Math.max(1, widthOf(ctx, family, m.refCode, 15.6, 700))));
  write(ctx, family, fitted(ctx, family, m.refCode, codeSize, 700, room), right, 406, { size: codeSize, weight: 700, color: INK, align: "right" });
}

/** Draw the card over the whole of a context scaled so that the card is
 *  CARD_W by CARD_H. `family` is the page's own typeface (its CSS name). */
export function drawPositionCard(ctx: Ctx, m: PositionCardModel, look: CardLook, family: string) {
  ctx.clearRect(0, 0, CARD_W, CARD_H);
  // The frame and the foot are one shape; the ground sits in it, 4 in from
  // the top and the sides and down to where the foot begins.
  rounded(ctx, 0, 0, CARD_W, CARD_H, 12);
  ctx.fillStyle = FRAME;
  ctx.fill();
  const gx = snap(ctx, 4, "x");
  const gy = snap(ctx, 4, "y");
  rounded(ctx, gx, gy, snap(ctx, CARD_W - 4, "x") - gx, snap(ctx, 360.7, "y") - gy, [8, 8, 11, 11]);
  ctx.fillStyle = GROUND;
  ctx.fill();

  // Who, the state of the position, the date, the small grey mark.
  tile(ctx, m.avatar, 16, 15.7, 48, 5.8, m.name.replace(/^@/, ""), family);
  const dateW = widthOf(ctx, family, m.dateText, 11.5, 500);
  write(ctx, family, m.dateText, 339.3, 31, { size: 11.5, weight: 500, color: DIM, align: "right" });
  write(ctx, family, fitted(ctx, family, m.name, 17.5, 600, 339.3 - dateW - 12 - 77), 77, 33.7, { size: 17.5, weight: 600, color: INK });
  const state = m.open ? "Open" : "Closed";
  const stateW = m.open ? 38.7 : widthOf(ctx, family, state, 12, 700) + 11;
  rounded(ctx, 76, 44.7, stateW, 18.7, 4.5);
  ctx.fillStyle = m.open ? "rgba(34, 197, 94, 0.2)" : "#1b1e1b";
  ctx.fill();
  write(ctx, family, state, 76 + stateW / 2, 58.4, { size: 12, weight: 700, color: m.open ? UP : SOFT, align: "center" });
  // The small grey mark: 15 tall, its right edge at 337.3, centred on 51.5.
  flatMark(ctx, 337.3 - (15 * SIGMA_MARK_W) / SIGMA_MARK_H, 44, 15, FAINT);

  chart(ctx, m, look, family);
  panel(ctx, m, look, family);
  foot(ctx, m, look, family);
}

/** The card as a picture to hand to another app: on the ground, with a
 *  margin round it, three device pixels to the card's one. */
export function renderPositionCard(m: PositionCardModel, look: CardLook, family: string, scale = 3, margin = 16): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((CARD_W + margin * 2) * scale);
  canvas.height = Math.round((CARD_H + margin * 2) * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, margin * scale, margin * scale);
  drawPositionCard(ctx, m, { ...look, progress: 1, frame: null }, family);
  return canvas;
}

/** A picture the canvas may draw AND still be read back: one from this site,
 *  or from a host that allows the read. Any other is tried through the app's
 *  own image route (which serves the hosts it knows from this site), and
 *  failing that left out: drawn once, a picture the page may not read makes
 *  the phone refuse to hand the whole card over. */
export function loadPicture(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url || typeof window === "undefined") return Promise.resolve(null);
  const attempt = (src: string, cross: boolean) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      if (cross) img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  let local = url.startsWith("data:") || url.startsWith("blob:");
  if (!local) {
    try {
      local = new URL(url, window.location.href).origin === window.location.origin;
    } catch {
      return Promise.resolve(null);
    }
  }
  if (local) return attempt(url, false);
  return attempt(url, true).then((img) => img ?? attempt(`/_next/image?url=${encodeURIComponent(url)}&w=128&q=75`, false));
}
