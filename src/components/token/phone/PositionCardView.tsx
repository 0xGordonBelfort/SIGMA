"use client";

// The Position card ON SCREEN: the same card positionCard.ts draws as a
// picture, drawn here as vector (an SVG, as the page's charts are).
//
// Founder, 2026-12-23, twice, of the card on his phone beside the reference:
// "the ref screenshot font looked a little more sharp and clear. Ours feel
// like 720p instead of their 1080p", and after its lines were put on whole
// pixels: "The fomo screen reference looks sharper, and more legible. Ours
// looks good but we need it to be sharper like theirs."
//
// The card was first shown as the canvas itself, so that what was shared was
// exactly what was looked at. A canvas's words are painted once into a fixed
// grid of pixels; a page's own words are drawn by the phone as letters, at
// whatever size they stand, the way every other word of the app is and the
// way the reference's (a native screen's) are. So the card that is LOOKED AT
// is now letters and shapes, and the canvas is kept for the one thing only it
// can do: hand the card to another app as a PNG (usePositionPicture).
//
// The two are one drawing in two materials. Every position, size, weight and
// colour here is positionCard.ts's (which has the measurements and whose
// colours, chart geometry and word-measuring this imports), in the same
// units: the card is 360 x 421.7 and the SVG is scaled to its box.

import { useEffect, useId, useState } from "react";
import { artCoverOf } from "@/components/ui/ArtImg";
import { SIGMA_MARK_H, SIGMA_MARK_PATH, SIGMA_MARK_W } from "@/components/ui/sigmaMarkShape";
import { ChartGrid } from "./ChartGrid";
import { usdCompact } from "./phoneTokenMath";
import type { ArtCover } from "@/lib/marketTokens/artShape";
import {
  CARD_COLORS as C,
  CARD_H,
  CARD_W,
  GRID,
  LINE_X0,
  LINE_X1,
  LINE_TOP,
  REFERRAL_LINE,
  SMALL_PRINT_ALPHA,
  chartShape,
  fitText,
  pctText,
  signedUsd,
  textWidth,
  type CardLook,
  type PositionCardInput,
} from "./positionCard";

const markWidth = (h: number) => (h * SIGMA_MARK_W) / SIGMA_MARK_H;

/** Sigma's mark in one flat colour, its own shape kept: grey in the card's top
 *  corner and white in its foot, both by the founder's word (positionCard.ts,
 *  "The green, and the white mark on it"). Drawn from its outline, so it is
 *  there the moment the card is. */
function FlatMark({ x, y, h, fill }: { x: number; y: number; h: number; fill: string }) {
  return <path d={SIGMA_MARK_PATH} fill={fill} transform={`translate(${x} ${y}) scale(${h / SIGMA_MARK_H})`} />;
}

/** Whether a picture can be shown (it has loaded). */
function useShown(url: string | null): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    setShown(false);
    if (!url) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (live) setShown(img.naturalWidth > 0);
    };
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  return shown;
}

/** The page's typeface, and a count that moves when its files have arrived
 *  (words measured before then are measured again). */
function useFace(): string {
  const [face, setFace] = useState("system-ui, sans-serif");
  const [, setReady] = useState(0);
  useEffect(() => {
    setFace(window.getComputedStyle(document.body).fontFamily || "system-ui, sans-serif");
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) setReady((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, []);
  return face;
}

/** The ground inside the frame: 8px corners at the top, 11px at the foot. */
function groundPath(x: number, y: number, w: number, h: number, top: number, foot: number): string {
  return [
    `M${x + top} ${y}`,
    `H${x + w - top}`,
    `A${top} ${top} 0 0 1 ${x + w} ${y + top}`,
    `V${y + h - foot}`,
    `A${foot} ${foot} 0 0 1 ${x + w - foot} ${y + h}`,
    `H${x + foot}`,
    `A${foot} ${foot} 0 0 1 ${x} ${y + h - foot}`,
    `V${y + top}`,
    `A${top} ${top} 0 0 1 ${x + top} ${y}`,
    "Z",
  ].join(" ");
}

export function PositionCardView({
  input,
  look,
  label,
}: {
  input: PositionCardInput;
  look: CardLook;
  /** What the card says, for a reader who cannot see it. */
  label: string;
}) {
  // This card's own names for its clips and its tint: two cards can be on a
  // page at once (TokenChart has the case).
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = {
    avatar: `pos-card-avatar-${uid}`,
    art: `pos-card-art-${uid}`,
    disc: `pos-card-disc-${uid}`,
    lift: `pos-card-lift-${uid}`,
    reveal: `pos-card-reveal-${uid}`,
    tint: `pos-card-tint-${uid}`,
  };
  const face = useFace();
  const avatarShown = useShown(input.avatarUrl);
  const artShown = useShown(input.tokenImage);
  const [cover, setCover] = useState<ArtCover | null>(null);
  useEffect(() => {
    setCover(null);
    if (!input.tokenImage) return;
    let live = true;
    void artCoverOf(input.tokenImage).then((c) => {
      if (live) setCover(c);
    });
    return () => {
      live = false;
    };
  }, [input.tokenImage]);

  // ── Who ──
  const dateW = textWidth(input.dateText, 11.5, 500, face);
  const name = fitText(input.name, 17.5, 600, face, 339.3 - dateW - 12 - 77);
  const state = input.open ? "Open" : "Closed";
  const stateW = input.open ? 38.7 : textWidth(state, 12, 700, face) + 11;

  // ── The chart ──
  const shape = chartShape(input.points, input.marks);
  const progress = Math.max(0, Math.min(1, look.progress));
  const edge = LINE_X0 + (LINE_X1 - LINE_X0) * progress;
  const lineColor = shape?.up === false ? C.DOWN : C.UP;
  const line = shape ? shape.line.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ") : "";
  const gridFoot = GRID.y + GRID.h;

  // ── The panel ──
  const X = 12;
  const Y = 211;
  const W = 336;
  const H = 139;
  const mid = X + W / 2;
  const tokenName = fitText(input.tokenName, 15.5, 600, face, W - 80);
  const tokenW = textWidth(tokenName, 15.5, 600, face);
  const rowX = mid - (20 + 7 + tokenW) / 2;
  const gainUsd = look.frame ? look.frame.gainUsd : input.gainUsd;
  const gainPct = look.frame ? look.frame.gainPct : input.gainPct;
  const cells: { name: string; figure: string }[] = [];
  if (look.usd) cells.push({ name: input.cost ?? "Invested", figure: usdCompact(input.investedUsd, 1) });
  cells.push({ name: "Avg. entry", figure: input.entryWords });
  cells.push({ name: "Current", figure: input.currentWords });
  const cellW = W / cells.length;

  // The gain and its percent, placed as positionCard.ts places them.
  let gain: React.ReactNode;
  if (gainPct == null || (look.usd && gainUsd == null)) {
    gain = (
      <text x={mid} y="278" textAnchor="middle" fontSize="27.5" fontWeight="600" fill={C.DIM}>
        —
      </text>
    );
  } else {
    const pct = pctText(gainPct);
    const pctUp = gainPct >= 0;
    if (look.usd && gainUsd != null) {
      const big = signedUsd(gainUsd);
      const measure = (k: number) => {
        const bigW = textWidth(big, 27.5 * k, 600, face);
        const paren = textWidth("(", 16 * k, 500, face);
        const pctW = textWidth(pct, 16 * k, 600, face);
        return { bigW, paren, pctW, total: bigW + 15.7 * k + paren + 5.5 * k + 8.6 * k + 4.8 * k + pctW + 3.5 * k + paren };
      };
      const k = Math.min(1, (W - 28) / measure(1).total);
      const { bigW, paren, pctW, total } = measure(k);
      const x0 = mid - total / 2;
      const xParen = x0 + bigW + 15.7 * k;
      const xTri = xParen + paren + 5.5 * k;
      const xPct = xTri + 8.6 * k + 4.8 * k;
      const xClose = xPct + pctW + 3.5 * k;
      const top = 274.4 - 9.6 * k;
      const foot = 274.4 - 2.2 * k;
      gain = (
        <>
          <text x={x0} y="278" fontSize={27.5 * k} fontWeight="600" fill={gainUsd >= 0 ? C.UP : C.DOWN}>
            {big}
          </text>
          <text x={xParen} y="274.4" fontSize={16 * k} fontWeight="500" fill={C.FAINT}>
            (
          </text>
          <path
            d={
              pctUp
                ? `M${xTri} ${foot} H${xTri + 8.6 * k} L${xTri + 4.3 * k} ${top} Z`
                : `M${xTri} ${top} H${xTri + 8.6 * k} L${xTri + 4.3 * k} ${foot} Z`
            }
            fill={pctUp ? C.UP : C.DOWN}
          />
          <text x={xPct} y="274.4" fontSize={16 * k} fontWeight="600" fill={C.INK}>
            {pct}
          </text>
          <text x={xClose} y="274.4" fontSize={16 * k} fontWeight="500" fill={C.FAINT}>
            )
          </text>
        </>
      );
    } else {
      // Dollars hidden: the percent stands alone.
      const color = pctUp ? C.UP : C.DOWN;
      const pctW = textWidth(pct, 27.5, 600, face);
      const x0 = mid - (15 + 8 + pctW) / 2;
      gain = (
        <>
          <path
            d={pctUp ? `M${x0} ${278 - 3.6} H${x0 + 15} L${x0 + 7.5} ${278 - 16.5} Z` : `M${x0} ${278 - 16.5} H${x0 + 15} L${x0 + 7.5} ${278 - 3.6} Z`}
            fill={color}
          />
          <text x={x0 + 23} y="278" fontSize="27.5" fontWeight="600" fill={color}>
            {pct}
          </text>
        </>
      );
    }
  }

  // ── The foot ──
  const footMarkW = markWidth(28);
  const wordX = 17.6 + footMarkW + 8.5;
  const showRef = look.ref && !!input.refCode;
  const room = 343.3 - (wordX + textWidth("Sigma", 26, 700, face) + 16);
  const lineSize = Math.max(9, Math.min(13.8, (13.8 * room) / Math.max(1, textWidth(REFERRAL_LINE, 13.8, 600, face))));
  const code = input.refCode ?? "";
  const codeSize = Math.max(9, Math.min(15.6, (15.6 * room) / Math.max(1, textWidth(code, 15.6, 700, face))));

  const artCx = rowX + 10;
  // How the token's picture fills its tile, as ui/ArtImg draws it: enlarged,
  // or the disc alone on its own colour, its black lifted to the tile's grey.
  const artGrow = cover?.scale ?? 1;
  const artDisc = cover?.clip ? 10 * cover.clip * artGrow : null;
  const artLift = (cover?.lift ?? 0) / 255;

  return (
    <svg
      viewBox={`0 0 ${CARD_W} ${CARD_H}`}
      role="img"
      aria-label={label}
      // The picture's canvas measures and draws plain figures, so these words
      // are set the same way and the two drawings place them alike.
      style={{ display: "block", width: "100%", height: "auto", fontFamily: face, fontVariantNumeric: "normal" }}
    >
      <defs>
        <clipPath id={ids.avatar}>
          <rect x="16" y="15.7" width="48" height="48" rx="5.8" />
        </clipPath>
        <clipPath id={ids.art}>
          <rect x={rowX} y="224" width="20" height="20" rx="4.4" />
        </clipPath>
        <clipPath id={ids.disc}>
          <circle cx={artCx} cy="234" r={artDisc ?? 20} />
        </clipPath>
        <filter id={ids.lift} colorInterpolationFilters="sRGB">
          <feComponentTransfer>
            <feFuncR type="linear" slope={1 - artLift} intercept={artLift} />
            <feFuncG type="linear" slope={1 - artLift} intercept={artLift} />
            <feFuncB type="linear" slope={1 - artLift} intercept={artLift} />
          </feComponentTransfer>
        </filter>
        {/* A replay draws the line as far as it has got. */}
        <clipPath id={ids.reveal}>
          <rect x="4" y={GRID.y} width={Math.max(0, (progress >= 1 ? CARD_W - 4 : edge) - 4)} height={GRID.h} />
        </clipPath>
        <linearGradient id={ids.tint} gradientUnits="userSpaceOnUse" x1="0" y1={LINE_TOP} x2="0" y2={gridFoot}>
          <stop offset="0" stopColor={lineColor} stopOpacity="0.13" />
          <stop offset="1" stopColor={lineColor} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* The frame and the foot are one shape; the ground sits in it. */}
      <rect x="0" y="0" width={CARD_W} height={CARD_H} rx="12" fill={C.FRAME} />
      <path d={groundPath(4, 4, CARD_W - 8, 356.7, 8, 11)} fill={C.GROUND} />

      {/* Who, the state of the position, the date, the small grey mark. */}
      <rect x="16" y="15.7" width="48" height="48" rx="5.8" fill="#1b1e1b" />
      {avatarShown && input.avatarUrl ? (
        <image href={input.avatarUrl} x="16" y="15.7" width="48" height="48" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${ids.avatar})`} />
      ) : (
        <text x="40" y={15.7 + 24 + 48 * 0.02} textAnchor="middle" dominantBaseline="central" fontSize={48 * 0.4} fontWeight="700" fill={C.INK}>
          {input.name.replace(/^@/, "").slice(0, 1).toUpperCase()}
        </text>
      )}
      <text x="339.3" y="31" textAnchor="end" fontSize="11.5" fontWeight="500" fill={C.DIM}>
        {input.dateText}
      </text>
      <text x="77" y="33.7" fontSize="17.5" fontWeight="600" fill={C.INK}>
        {name}
      </text>
      <rect x="76" y="44.7" width={stateW} height="18.7" rx="4.5" fill={input.open ? "rgba(34, 197, 94, 0.2)" : "#1b1e1b"} />
      <text x={76 + stateW / 2} y="58.4" textAnchor="middle" fontSize="12" fontWeight="700" fill={input.open ? C.UP : C.SOFT}>
        {state}
      </text>
      <FlatMark x={337.3 - markWidth(15)} y={44} h={15} fill={C.FAINT} />

      {/* The chart: the dotted ground, the line, each trade's disc. */}
      <g transform={`translate(${GRID.x} ${GRID.y})`}>
        <ChartGrid id={uid} width={GRID.w} height={GRID.h} />
      </g>
      {shape ? (
        <>
          <g clipPath={`url(#${ids.reveal})`}>
            <path d={`${line} L${LINE_X1} ${gridFoot} L${LINE_X0} ${gridFoot} Z`} fill={`url(#${ids.tint})`} />
            <path d={line} fill="none" stroke={lineColor} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
          </g>
          {look.marks
            ? shape.marks
                .filter((m) => m.x <= edge + 0.5)
                .map((m, i) => {
                  const buy = m.side === "buy";
                  return (
                    <g key={i}>
                      <circle cx={m.x} cy={m.y} r="11" fill={C.GROUND} />
                      <circle cx={m.x} cy={m.y} r="9" fill={buy ? C.UP : C.DOWN} />
                      <text x={m.x} y={m.y + 3.4} textAnchor="middle" fontSize="9.5" fontWeight="800" fill={buy ? "#052e16" : "#2b0a10"}>
                        {buy ? "B" : "S"}
                      </text>
                    </g>
                  );
                })
            : null}
        </>
      ) : null}

      {/* The panel: the token, the gain, the cells. */}
      <rect x={X + 0.5} y={Y + 0.5} width={W - 1} height={H - 1} rx="11.5" fill={C.PANEL} stroke={C.EDGE} strokeWidth="1" />
      {artShown && input.tokenImage ? (
        <g clipPath={`url(#${ids.art})`}>
          <g filter={artLift > 0 ? `url(#${ids.lift})` : undefined}>
            <rect x={rowX} y="224" width="20" height="20" fill={cover?.fill ?? cover?.under ?? "#1b1e1b"} />
            <g clipPath={artDisc ? `url(#${ids.disc})` : undefined}>
              {artDisc && cover?.under ? <rect x={rowX} y="224" width="20" height="20" fill={cover.under} /> : null}
              <image
                href={input.tokenImage}
                x={rowX}
                y="224"
                width="20"
                height="20"
                preserveAspectRatio="xMidYMid slice"
                transform={artGrow !== 1 ? `translate(${artCx} 234) scale(${artGrow}) translate(${-artCx} -234)` : undefined}
              />
            </g>
          </g>
        </g>
      ) : (
        <>
          <rect x={rowX} y="224" width="20" height="20" rx="4.4" fill="#1b1e1b" />
          <text x={artCx} y={234 + 0.4} textAnchor="middle" dominantBaseline="central" fontSize="8" fontWeight="700" fill={C.INK}>
            {input.tokenName.slice(0, 1).toUpperCase()}
          </text>
        </>
      )}
      <text x={rowX + 27} y="239.7" fontSize="15.5" fontWeight="600" fill={C.INK}>
        {tokenName}
      </text>
      <line
        x1={rowX + 27 + 0.9}
        x2={rowX + 27 + tokenW}
        y1="248.7"
        y2="248.7"
        stroke={C.FAINT}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeDasharray="0.01 4.2"
      />
      {gain}
      <rect x={X + 1} y="296.4" width={W - 2} height="1" fill={C.EDGE} shapeRendering="crispEdges" />
      {cells.map((cell, i) => {
        const cx = X + cellW * (i + 0.5);
        return (
          <g key={cell.name}>
            {i > 0 ? <rect x={X + cellW * i - 0.5} y="297.4" width="1" height={Y + H - 298.4} fill={C.EDGE} shapeRendering="crispEdges" /> : null}
            <text x={cx} y="316.7" textAnchor="middle" fontSize="12" fontWeight="500" fill={C.SOFT}>
              {cell.name}
            </text>
            <text x={cx} y="336.7" textAnchor="middle" fontSize="13.8" fontWeight="600" fill={C.INK}>
              {cell.figure}
            </text>
          </g>
        );
      })}

      {/* The foot: Sigma's mark and name, white on the green; the small print
          and the sharer's code at the right. */}
      <FlatMark x={17.6} y={377.4} h={28} fill={C.INK} />
      <text x={wordX} y="400.8" fontSize="26" fontWeight="700" fill={C.INK}>
        Sigma
      </text>
      {showRef ? (
        <>
          <text x="343.3" y="386" textAnchor="end" fontSize={lineSize} fontWeight="600" fill={C.INK} fillOpacity={SMALL_PRINT_ALPHA}>
            {REFERRAL_LINE}
          </text>
          <text x="343.3" y="406" textAnchor="end" fontSize={codeSize} fontWeight="700" fill={C.INK}>
            {fitText(code, codeSize, 700, face, room)}
          </text>
        </>
      ) : null}
    </svg>
  );
}
