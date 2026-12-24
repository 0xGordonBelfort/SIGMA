"use client";

// The thesis row, as the accepted boards draw it (design 8 "Timeline" and
// design 9 "Thesis-row", 2026-12-07 review):
//
//   ┌ bubble, 136 px ───────────────────────────────────────────────┐
//   │ [art 88]  Name             Position      Profit               │
//   │           TICKER           $972.50       +$127.00             │
//   └───────────────────────────────────────────────────────────────┘
//    5 px
//   [ Entry $… Target $… Exit —            LONG 3× ]  12 px  [ $ ]
//
// The bubble is pure (no icon inside it). Entry, Target, Exit, the stance and
// a perp's leverage live in the metrics card under it; the market icon sits at
// the card's right, under the bubble's bottom-right corner. Blue = a thesis
// with no market; green = a market is live (attaching one is a later pass).
//
// Every surface is the one flat charcoal #151815 with a #232723 hairline, in
// literal hex (TwoToneTheme repaints the ink scale on (app) routes).
//
// The block is designed at 592 px, the feed column's content width. Narrower
// than that it scales as ONE block by one factor (the app-wide responsive
// rule: the same design smaller, never a breakpoint hop), so a phone column
// never overflows. The phone layout gets its own pass later.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArtImg } from "@/components/ui/ArtImg";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { HollowDollarIcon } from "@/components/icons/HollowDollarIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { fmtSignedUsd, fmtUsd, leverageLabel } from "@/lib/thesis/math";
import type { ShapedThesis, ThesisStance } from "@/lib/thesis/types";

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
  size,
  plate,
  radius,
}: {
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  size: number;
  /** The chain plate's size; 0 draws none. */
  plate: number;
  radius: number;
}) {
  const [broken, setBroken] = useState(false);
  const showImage = !!imageUrl && !broken;
  return (
    <span className="relative inline-block flex-none" style={{ width: size, height: size }}>
      {showImage ? (
        // The tile clips the picture to its own rounded square. A round coin
        // logo is enlarged until its disc covers the tile (ArtImg), so the
        // picture is a rounded square too, never a circle on a tile.
        <span
          className="absolute inset-0 overflow-hidden"
          style={{ borderRadius: radius, background: tileFill(ticker || name), boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)" }}
        >
          <ArtImg src={imageUrl!} onError={() => setBroken(true)} className="h-full w-full object-cover" />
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
      {chain && plate > 0 && (
        <span
          className="absolute z-[1] inline-flex overflow-hidden"
          style={{
            right: -Math.round(plate * 0.215),
            bottom: -Math.round(plate * 0.215),
            width: plate,
            height: plate,
            borderRadius: Math.round(plate / 4),
            boxShadow: "0 0 0 1px rgba(0,0,0,0.7), 0 1px 4px rgba(0,0,0,0.6)",
          }}
        >
          <ChainPlate chain={chain} size={plate} className="rounded-none" />
        </span>
      )}
    </span>
  );
}

/** The pure bubble: art, name over ticker, then Position and Profit. 136 px. */
export function ThesisAssetBubble({
  name,
  ticker,
  imageUrl,
  chain,
  positionUsd,
  profitUsd,
  positionLabel = "Position",
}: {
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  positionUsd: number | null;
  profitUsd: number | null;
  /** The first figure's name. "Position" everywhere but the phone's thesis
   *  about a plain spot sell, where nothing is held any more and the figure is
   *  what was sold: "Exit" (founder, 2026-12-23: "on a plain spot sell, the
   *  position metric should read exit"). */
  positionLabel?: string;
}) {
  const profitColour = profitUsd == null ? "#ffffff" : profitUsd < 0 && fmtSignedUsd(profitUsd) !== "$0.00" ? ROSE : GREEN;
  return (
    <div
      className="box-border flex h-[136px] w-full items-start gap-4 rounded-[10px] border border-[#232723] bg-[#151815] p-[23px] font-sans"
      data-testid="thesis-bubble"
    >
      <ThesisAssetArt name={name} ticker={ticker} imageUrl={imageUrl} chain={chain} size={88} plate={28} radius={8} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[20px] font-bold leading-[28px] text-white">{name}</span>
        <span className="truncate text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
          {ticker}
        </span>
      </span>
      <dl className="m-0 flex flex-none items-start gap-8">
        <div className="flex flex-col items-end">
          <dt className="text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
            {positionLabel}
          </dt>
          <dd className="m-0 whitespace-nowrap text-[20px] font-bold leading-[28px] tabular-nums text-white">
            {fmtUsd(positionUsd)}
          </dd>
        </div>
        <div className="flex flex-col items-end">
          <dt className="text-[18px] font-medium leading-[24px]" style={{ color: MUTED }}>
            Profit
          </dt>
          <dd
            className="m-0 whitespace-nowrap text-[20px] font-bold leading-[28px] tabular-nums"
            style={{ color: profitColour }}
          >
            {fmtSignedUsd(profitUsd)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function MetricPair({ k, v }: { k: string; v: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-[13px] font-semibold leading-5" style={{ color: MUTED }}>
        {k}
      </span>
      <span className="text-[14px] font-bold leading-5 tabular-nums text-white">{v}</span>
    </span>
  );
}

/** The 44 px card under the bubble: Entry, Target, Exit at its left; the
 *  stance and a perp's leverage, in the stance's colour, at its right. */
export function ThesisMetricsCard({
  entryUsd,
  targetUsd,
  exitUsd,
  stance,
  leverage,
}: {
  entryUsd: number | null;
  targetUsd: number | null;
  exitUsd: number | null;
  stance: ThesisStance | null;
  leverage: number | null;
}) {
  const tint = stance === "LONG" ? GREEN : stance === "SHORT" ? ROSE : MUTED;
  const lev = leverageLabel(leverage);
  return (
    <div
      className="box-border flex h-11 min-w-0 flex-1 items-center justify-between gap-6 whitespace-nowrap rounded-[10px] border border-[#232723] bg-[#151815] px-[23px] font-sans"
      data-testid="thesis-metrics"
    >
      <span className="flex items-center gap-6">
        <MetricPair k="Entry" v={fmtUsd(entryUsd)} />
        <MetricPair k="Target" v={fmtUsd(targetUsd)} />
        <MetricPair k="Exit" v={fmtUsd(exitUsd)} />
      </span>
      <span className="flex items-center gap-3">
        {stance && (
          <span className="text-[13px] font-extrabold leading-[18px] tracking-[0.04em]" style={{ color: tint }}>
            {stance}
          </span>
        )}
        {lev && (
          <span className="text-[14px] font-semibold leading-[18px] tabular-nums" style={{ color: tint }}>
            {lev}
          </span>
        )}
      </span>
    </div>
  );
}

/** The market icon: the hollow dollar in a tinted 44 px square. Blue until a
 *  market is attached, then green. It is an indicator in this pass, not a
 *  control: attaching a market is the follow-up pass. */
export function ThesisMarketIcon({ live }: { live: boolean }) {
  const look = live
    ? { border: "1px solid #328550", background: "#1a2c20", color: GREEN }
    : { border: "1px solid #3e6693", background: "#1c262c", color: "#60a5fa" };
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
        positionUsd={thesis.positionUsd}
        profitUsd={thesis.profitUsd}
      />
      <div className="flex items-center gap-3">
        <ThesisMetricsCard
          entryUsd={thesis.entryUsd}
          targetUsd={thesis.targetUsd}
          exitUsd={thesis.exitUsd}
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
 *  at `base` and scaled down by one factor (and reserves the scaled height). */
export function FitWidth({ base = THESIS_ROW_WIDTH, children }: { base?: number; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ k: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const measure = () => {
      const w = o.clientWidth;
      if (w > 0 && w < base) setFit({ k: w / base, h: i.offsetHeight * (w / base) });
      else setFit(null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, [base]);

  return (
    <div ref={outer} className="min-w-0 overflow-hidden" style={fit ? { maxWidth: base, height: fit.h } : { maxWidth: base }}>
      <div
        ref={inner}
        style={fit ? { width: base, transform: `scale(${fit.k})`, transformOrigin: "top left" } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
