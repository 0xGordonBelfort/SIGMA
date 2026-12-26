"use client";

// The thesis row, as the accepted boards draw it (design 8 "Timeline" and
// design 9 "Thesis-row", 2026-12-07 review):
//
//   ┌ bubble, 136 px ───────────────────────────────────────────────┐
//   │ [art 88]  Name             Position      Profit               │
//   │           TICKER           $972.50       +$127.00             │
//   │                                      Volume $4.2K  (a market) │
//   └───────────────────────────────────────────────────────────────┘
//    5 px
//   [ Entry $… Target $… Exit —           x3 LONG ]  12 px  [ $ ]
//
// The bubble is pure (no icon inside it). Entry, Target, Exit, the stance and
// a perp's leverage live in the metrics card under it; the market icon sits at
// the card's right, under the bubble's bottom-right corner. Blue = a thesis
// with no market; green = somebody has seeded one (lib/thesis/market.ts).
//
// Every surface is the one flat charcoal #151815 with a #232723 hairline, in
// literal hex (TwoToneTheme repaints the ink scale on (app) routes).
//
// The block is designed at 592 px, the feed column's content width. Narrower
// than that it scales as ONE block by one factor (the app-wide responsive
// rule: the same design smaller, never a breakpoint hop), so a phone column
// never overflows. The phone layout gets its own pass later.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArtImg, useArtBack } from "@/components/ui/ArtImg";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { fmtSignedUsd, fmtUsd, stanceLabel } from "@/lib/thesis/math";
import type { ShapedThesis, ThesisAssetClass, ThesisStance } from "@/lib/thesis/types";
import { cn } from "@/lib/utils";

const GREEN = "#4ade80";
const ROSE = "#fb7185";
const MUTED = "#8b938b";

/** The design width of the row: 680 px article − 2 × 16 padding − 44 avatar − 12 gap. */
export const THESIS_ROW_WIDTH = 592;

/** Letter-tile fills for art with no image, from the boards' own swatches. */
const TILE_FILLS = ["#33291a", "#2e2a1f", "#1f2e24", "#231f33", "#1f2933", "#2b1f2e", "#33261f", "#1f2a33"];

function tileFill(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TILE_FILLS[h % TILE_FILLS.length];
}

function firstLetter(name: string, ticker: string): string {
  const s = (name || ticker).replace(/^\$/, "").trim();
  return (s[0] ?? "?").toUpperCase();
}

/** The asset's square art with its chain plate at the bottom right. Never a circle. */
export function ThesisAssetArt({
  name,
  ticker,
  imageUrl,
  chain,
  assetClass = null,
  size,
  plate,
  radius,
}: {
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  /** What it is: a perp and a stock have a chain graphic of their own, and a
   *  network's coin has none (lib/marketTokens/chainSign). */
  assetClass?: ThesisAssetClass | null;
  size: number;
  /** The chain plate's size; 0 draws none. */
  plate: number;
  radius: number;
}) {
  const art = useArtBack(imageUrl || null);
  return (
    <span className="relative inline-block flex-none" style={{ width: size, height: size }}>
      {art.shown ? (
        // The tile clips the picture to its own rounded square. A round coin
        // logo is enlarged until its disc covers the tile (ArtImg), so the
        // picture is a rounded square too, never a circle on a tile. A logo
        // with clear parts stands on the token page's own dark tile; the
        // letters' colours are for art with no picture.
        <span
          className="absolute inset-0 overflow-hidden"
          style={{ borderRadius: radius, background: "#1b1e1b", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}
        >
          <ArtImg src={imageUrl!} onError={art.onError} className="h-full w-full object-cover" />
        </span>
      ) : (
        <span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center font-bold leading-none text-white"
          style={{
            borderRadius: radius,
            background: tileFill(ticker || name),
            boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)",
            fontSize: Math.round(size * 0.41),
          }}
        >
          {firstLetter(name, ticker)}
        </span>
      )}
      <ChainCorner chain={chainSign({ chain, ticker, assetClass })} size={plate} />
    </span>
  );
}

/** The pure bubble: art, name over ticker, then Position and Profit, and under
 *  them the volume of a market that is open on it. 136 px. */
export function ThesisAssetBubble({
  name,
  ticker,
  imageUrl,
  chain,
  assetClass = null,
  positionUsd,
  profitUsd,
  positionLabel = "Position",
  volumeUsd = null,
  under,
  figures,
  narrow = false,
}: {
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  assetClass?: ThesisAssetClass | null;
  positionUsd: number | null;
  profitUsd: number | null;
  /** The first figure's name. "Position" everywhere but the phone's thesis
   *  about a plain spot sell, where nothing is held any more and the figure is
   *  what was sold: "Exit" (founder, 2026-12-23: "on a plain spot sell, the
   *  position metric should read exit"). */
  positionLabel?: string;
  /** What the market on the thesis has traded so far (founder, 2026-12-24:
   *  "below the [profit] and position metrics we should see small volume greyed
   *  out ... the [volume] that market has produced thus far"). Null with no
   *  market open: there is no line. */
  volumeUsd?: number | null;
  /** In the volume's place, on the reader's own open perps trade: the margin it
   *  stands on and what that has gained (features/perps/phone/PerpTradeCard). */
  under?: ReactNode;
  /** In the place of Position and Profit, for a token that is nobody's post: the
   *  phone timeline's "Discover" (feed/PhoneDiscover). */
  figures?: readonly { label: string; text: string; colour?: string }[];
  /** The phone's shorter card: the figures stand closer, for the name's sake,
   *  and are a little larger (founder, 2026-12-26: "make the metrics that we do
   *  see just a tiny bit bigger. Not much"). */
  narrow?: boolean;
}) {
  const under16 = narrow ? "text-[17px] leading-[21px]" : "text-[16px] leading-[20px]";
  const profitColour = profitUsd == null ? "#ffffff" : profitUsd < 0 && fmtSignedUsd(profitUsd) !== "$0.00" ? ROSE : GREEN;
  return (
    <div
      className="box-border flex h-[136px] w-full items-start gap-4 rounded-[10px] border border-[#232723] bg-[#151815] p-[23px] font-sans"
      data-testid="thesis-bubble"
    >
      <ThesisAssetArt name={name} ticker={ticker} imageUrl={imageUrl} chain={chain} assetClass={assetClass} size={88} plate={28} radius={8} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[20px] font-bold leading-[28px] text-white">{name}</span>
        <span className="truncate text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
          {ticker}
        </span>
      </span>
      <div className="flex flex-none flex-col items-end justify-between self-stretch">
        <dl className={cn("m-0 flex items-start gap-8", narrow && "gap-4")}>
          {(
            figures ?? [
              { label: positionLabel, text: fmtUsd(positionUsd) },
              { label: "Profit", text: fmtSignedUsd(profitUsd), colour: profitColour },
            ]
          ).map((f) => (
            <div key={f.label} className="flex flex-col items-end">
              <dt className={cn("font-medium", narrow ? "text-[19px] leading-[25px]" : "text-[18px] leading-[24px]")} style={{ color: MUTED }}>
                {f.label}
              </dt>
              <dd
                className={cn("m-0 whitespace-nowrap font-bold tabular-nums text-white", narrow ? "text-[21px]" : "text-[20px]", "leading-[28px]")}
                style={f.colour ? { color: f.colour } : undefined}
              >
                {f.text}
              </dd>
            </div>
          ))}
        </dl>
        {volumeUsd !== null ? (
          <span className={cn("whitespace-nowrap font-medium tabular-nums", under16)} style={{ color: MUTED }}>
            Volume {usdCompact(volumeUsd)}
          </span>
        ) : under ? (
          <span className={cn("whitespace-nowrap font-medium tabular-nums", under16)} style={{ color: MUTED }}>
            {under}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function MetricPair({ k, v, narrow }: { k: string; v: string; narrow: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className={cn(narrow ? "text-[15px]" : "text-[13px]", "font-semibold leading-5")} style={{ color: MUTED }}>
        {k}
      </span>
      <span className={cn(narrow ? "text-[16px]" : "text-[14px]", "font-bold leading-5 tabular-nums text-white")}>{v}</span>
    </span>
  );
}

/** The 44 px card under the bubble: Entry, Target, Exit at its left; the
 *  side it is on ("x10 LONG", "BULLISH"), in the side's colour, at its right.
 *
 *  The phone's token page gives it three more things (phone/ThesisTab.tsx): its
 *  own way of writing the figures (a meme's are market caps there), the
 *  target's other name after a sale, and the odds of the market on the thesis.
 *  And it leaves one out: with no `exitUsd` given at all there is no Exit. The
 *  phone's is 51 px (founder, 2026-12-26: "Increase that bottom bubble height by
 *  15% give or take"), its words and figures larger by as much. */
export function ThesisMetricsCard({
  entryUsd,
  targetUsd,
  exitUsd,
  assetClass,
  stance,
  leverage,
  say = fmtUsd,
  targetLabel = "Target",
  odds,
  narrow = false,
}: {
  entryUsd: number | null;
  targetUsd: number | null;
  exitUsd?: number | null;
  assetClass: ThesisAssetClass;
  stance: ThesisStance | null;
  leverage: number | null;
  say?: (n: number | null) => string;
  targetLabel?: string;
  odds?: ReactNode;
  /** The phone's shorter card: the same row, its gaps drawn in. */
  narrow?: boolean;
}) {
  const tint = stance === "LONG" ? GREEN : stance === "SHORT" ? ROSE : MUTED;
  const line = (
    <>
      <span className={cn("flex items-center gap-6", narrow && "gap-[15px]")}>
        <MetricPair k="Entry" v={say(entryUsd)} narrow={narrow} />
        <MetricPair k={targetLabel} v={say(targetUsd)} narrow={narrow} />
        {exitUsd !== undefined ? <MetricPair k="Exit" v={say(exitUsd)} narrow={narrow} /> : null}
      </span>
      <span className={cn("flex items-center gap-3", narrow && "gap-[9px]")}>
        {stance && (
          <span className={cn(narrow ? "text-[15px]" : "text-[13px]", "font-extrabold leading-[18px] tracking-[0.04em]")} style={{ color: tint }}>
            {stanceLabel({ assetClass, stance, leverage })}
          </span>
        )}
        {odds}
      </span>
    </>
  );
  return (
    <div
      className={cn(
        "box-border flex h-11 min-w-0 flex-1 items-center justify-between gap-6 whitespace-nowrap rounded-[10px] border border-[#232723] bg-[#151815] px-[23px] font-sans",
        narrow && "h-[51px] gap-0 px-[15px]"
      )}
      data-testid="thesis-metrics"
    >
      {narrow ? <FitLine>{line}</FitLine> : line}
    </div>
  );
}

/** One line that stays inside its box: drawn at its own size, and the whole of
 *  it a little smaller when its figures are longer than the box is wide. */
function FitLine({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);

  useLayoutEffect(() => {
    const b = box.current;
    const l = line.current;
    if (!b || !l) return;
    // The line's own width, which a transform does not change.
    const measure = () => setK(l.offsetWidth > b.clientWidth && b.clientWidth > 0 ? b.clientWidth / l.offsetWidth : 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    ro.observe(l);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={box} className="min-w-0 flex-1">
      <div
        ref={line}
        className="flex w-max min-w-full items-center justify-between gap-3"
        style={k < 1 ? { transform: `scale(${k})`, transformOrigin: "left center" } : undefined}
      >
        {children}
      </div>
    </div>
  );
}

/** The money sign's two looks. Founder, 2026-12-24: it "is supposed to be
 *  blue ... until someone seeds a market". The phone's own (phone/MarketSign.tsx)
 *  is dark until then, and this green after. */
export const MARKET_SIGN = {
  live: { border: "1px solid #328550", background: "#1a2c20", color: GREEN },
  none: { border: "1px solid #3e6693", background: "#1c262c", color: "#60a5fa" },
} as const;

/** The market icon: the hollow dollar in a tinted 44 px square. Blue until a
 *  market is seeded on the thesis, then green. In the feed it is an indicator;
 *  the phone has the control (phone/MarketSign.tsx). */
export function ThesisMarketIcon({ live }: { live: boolean }) {
  const look = live ? MARKET_SIGN.live : MARKET_SIGN.none;
  return (
    <span
      role="img"
      aria-label={live ? "Market live on this thesis" : "Add a market to this thesis"}
      className="box-border inline-flex h-11 w-11 flex-none items-center justify-center rounded-[8px]"
      style={look}
      data-testid="thesis-market-icon"
    >
      <HollowDollarIcon size={30} />
    </span>
  );
}

/** A thesis as it is drawn everywhere: the bubble and, 5 px under it, the
 *  metrics card with the market icon at its right, 12 px apart. */
export function ThesisPair({ thesis }: { thesis: ShapedThesis }) {
  return (
    <div className="flex flex-col gap-[5px]">
      <ThesisAssetBubble
        name={thesis.name}
        ticker={thesis.ticker}
        imageUrl={thesis.imageUrl}
        chain={thesis.chain}
        assetClass={thesis.assetClass}
        positionUsd={thesis.positionUsd}
        profitUsd={thesis.profitUsd}
        positionLabel={thesis.exitUsd != null ? "Exit" : undefined}
        volumeUsd={thesis.marketVolumeUsd}
      />
      <div className="flex items-center gap-3">
        <ThesisMetricsCard
          entryUsd={thesis.entryUsd}
          targetUsd={thesis.targetUsd}
          exitUsd={thesis.exitUsd}
          assetClass={thesis.assetClass}
          stance={thesis.stance}
          leverage={thesis.leverage}
        />
        <ThesisMarketIcon live={thesis.market === "live"} />
      </div>
    </div>
  );
}

/** Draws `children` at the design width, `base` px, never wider: the boards
 *  draw the feed in a 680 px column, and the app's feed column is wider (about
 *  1,100 px on a desktop), where a stretched bubble would no longer be the
 *  designed one. When the column is narrower than `base`, the block is drawn
 *  at `base` and scaled down by one factor (and reserves the scaled height).
 *
 *  `bleed`: how far past its right and bottom edges, in the screen's own
 *  pixels, a glow in it may be seen. Nothing round it moves for that. */
export function FitWidth({ base = THESIS_ROW_WIDTH, bleed = 0, children }: { base?: number; bleed?: number; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ k: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const measure = () => {
      const w = o.clientWidth - bleed;
      if (w > 0 && w < base) setFit({ k: w / base, h: i.offsetHeight * (w / base) });
      else setFit(null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, [base, bleed]);

  const past = bleed > 0 ? { margin: `0 ${-bleed}px ${-bleed}px 0`, padding: `0 ${bleed}px ${bleed}px 0` } : undefined;
  return (
    <div
      ref={outer}
      className="min-w-0 overflow-hidden"
      style={fit ? { maxWidth: base + bleed, height: fit.h + bleed, ...past } : { maxWidth: base + bleed, ...past }}
    >
      <div
        ref={inner}
        style={fit ? { width: base, transform: `scale(${fit.k})`, transformOrigin: "top left" } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
