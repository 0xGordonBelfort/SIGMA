"use client";

// The small pieces that Swap and the pools share.

import type { ReactNode } from "react";
import { ArrowLeftRight, ChevronDown } from "lucide-react";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { usdPrice } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import type { Key } from "@/components/token/phone/phoneTradeMath";
import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { ChainCorner, SigmaCorner } from "@/components/ui/ChainCorner";
import type { PoolPart, StockPool } from "@/lib/stocks/stockPools";
import { cn } from "@/lib/utils";
import p from "./pools.module.css";
import { HOMES, otherOf, sideName, type Pool, type PoolCoin, type PoolHome } from "./types";

export const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
/** The most an amount can be typed as: what is held is the real limit. */
export const MOST_USD = 1_000_000;

/** What can be on one side of a swap: a coin, or the reader's cash. */
export type Side = { kind: "coin"; coin: PoolCoin } | { kind: "cash" };

export const sideTicker = (side: Side) => (side.kind === "cash" ? "Cash" : side.coin.ticker);
export const sideKey = (side: Side) => (side.kind === "cash" ? "cash" : side.coin.key);
/** What one of it costs. */
export const sidePrice = (side: Side) => (side.kind === "cash" ? "Dollars" : side.coin.priceUsd === null ? DASH : usdPrice(side.coin.priceUsd));

/** A figure that is not known. */
export const DASH = "\u2014";
const corner = (size: number) => Math.round(size * 0.22);

/** A coin. With a pool with us it has Sigma's sign on its corner, and its
 *  network's until then. */
export function CoinArt({ coin, size }: { coin: PoolCoin; size: number }) {
  const sign = Math.round(size * 0.44);
  if (coin.stock) return <PartArt part={{ kind: "stock", symbol: coin.ticker, name: coin.name, imageUrl: coin.imageUrl }} home={coin.home} size={size} />;
  return (
    <span className={p.coin}>
      <ThesisAssetArt name={coin.name} ticker={coin.ticker} imageUrl={coin.imageUrl} chain={coin.home} assetClass="MEME" size={size} plate={0} radius={corner(size)} />
      {coin.pooled ? <SigmaCorner size={sign} /> : <ChainCorner chain={coin.home} size={sign} />}
    </span>
  );
}

/** SOL or ETH, the other half of a pool. A network's own coin wears no corner. */
export function NativeArt({ home, size }: { home: PoolHome; size: number }) {
  return (
    <span className={p.tile} style={{ width: size, height: size, borderRadius: corner(size) }}>
      <ChainPlate chain={HOMES[home].art} size={size} className="rounded-none" />
    </span>
  );
}

/** Empty while its coin has not come yet. */
export function SideArt({ side, size }: { side: Side | null; size: number }) {
  if (side === null) return <span className={p.tile} style={{ width: size, height: size, borderRadius: corner(size) }} aria-hidden="true" />;
  if (side.kind === "coin") return <CoinArt coin={side.coin} size={size} />;
  return (
    <span className={cn(p.tile, p.cashTile)} style={{ width: size, height: size, borderRadius: corner(size), fontSize: size * 0.52 }} aria-hidden="true">
      $
    </span>
  );
}

/** One side of a pool that is no launch of ours. A stock wears Robinhood's graphic,
 *  whichever network its token is on (founder, 2026-12-24: marketTokens/chainSign.ts).
 *  `bare`: with no graphic, where another picture lies over its corner. */
export function PartArt({ part, home, size, bare = false }: { part: Pick<PoolPart, "kind" | "symbol" | "name" | "imageUrl">; home: PoolHome; size: number; bare?: boolean }) {
  if (part.kind === "native") return <NativeArt home={home} size={size} />;
  if (part.kind === "dollar") return <SideArt side={{ kind: "cash" }} size={size} />;
  return (
    <ThesisAssetArt name={part.name} ticker={part.symbol} imageUrl={part.imageUrl} chain={home} assetClass={part.kind === "stock" ? "STOCK" : "MEME"} size={size} plate={bare ? 0 : Math.round(size * 0.44)} radius={corner(size)} />
  );
}

/** What the coin of a pool of ours stands against. */
export const OtherArt = ({ pool, size, bare }: { pool: Pool; size: number; bare?: boolean }) =>
  pool.sides.against ? <PartArt part={pool.sides.against} home={pool.coin.home} size={size} bare={bare} /> : <NativeArt home={pool.coin.home} size={size} />;

/** A pool's two sides, one over the other. */
export function TwoArts({ front, back, size }: { front: ReactNode; back: ReactNode; size: number }) {
  const step = Math.round(size * 0.7);
  return (
    <span className={p.pair} style={{ width: size + step, height: size }}>
      <span className={p.pairBack}>{back}</span>
      <span className={p.pairFront} style={{ borderRadius: corner(size) + 2 }}>
        {front}
      </span>
    </span>
  );
}

/** A pool's two coins: the token over SOL, or over ETH. */
export const PairArt = ({ pool, size }: { pool: Pool; size: number }) => <TwoArts front={<CoinArt coin={pool.coin} size={size} />} back={<OtherArt pool={pool} size={size} bare />} size={size} />;

export const PairName = ({ pool }: { pool: Pool }) => (
  <>
    {pool.coin.ticker} <i>/ {otherOf(pool.coin.home, pool.sides).ticker}</i>
  </>
);

/** The same of a pool that holds a stock: the company over what it is paired with. */
export const StockPairArt = ({ pool: { stock, other, chain }, size }: { pool: StockPool; size: number }) => (
  <TwoArts front={<PartArt part={stock} home={chain} size={size} />} back={<PartArt part={other} home={chain} size={size} bare />} size={size} />
);

export const StockPairName = ({ pool: { stock, other } }: { pool: StockPool }) => (
  <>
    {stock.symbol} <i>/ {sideName(other)}</i>
  </>
);

/** One of two coins side by side: what it does here, then the coin, with a grey line
 *  under its name. `swaps`: it is swapped for before it is used. */
export function SideCard({ says, swaps = false, art, name, under, disabled, onPick }: { says: string; swaps?: boolean; art: ReactNode; name: string; under: string; disabled?: boolean; onPick: () => void }) {
  return (
    <button type="button" className={p.side} aria-haspopup="dialog" disabled={disabled} onClick={onPick}>
      <span className={cn(p.sideSays, swaps && p.sideSwaps)}>
        {swaps ? <ArrowLeftRight size={14} strokeWidth={2.4} aria-hidden="true" /> : null}
        <span>{says}</span>
        <ChevronDown size={16} strokeWidth={2.4} aria-hidden="true" />
      </span>
      <span className={p.sideCoin}>
        {art}
        <span className={p.sideWords}>
          <span className={p.sideName}>{name}</span>
          <span className={p.sideUnder}>{under}</span>
        </span>
      </span>
    </button>
  );
}

export interface PickRow {
  side: Side;
  under: string;
  figure: string;
}

export interface PickProps {
  title: string;
  rows: readonly PickRow[];
  onPick: (side: Side) => void;
  onClose: () => void;
}

/** The rows themselves. `wide`: in a drawer whose list runs to its edges. */
export const PickRows = ({ rows, wide = false, onPick, onClose }: Omit<PickProps, "title"> & { wide?: boolean }) =>
  rows.map(({ side, under, figure }) => (
    <button
      key={sideKey(side)}
      type="button"
      className={cn(p.row, !wide && "!px-0")}
      onClick={() => {
        onPick(side);
        onClose();
      }}
    >
      <SideArt side={side} size={42} />
      <span className={p.rowWords}>
        <span className={p.rowName}>{sideTicker(side)}</span>
        <span className={p.rowUnder}>{under}</span>
      </span>
      <span className={p.rowRight}>
        <span className={p.rowFigure}>{figure}</span>
      </span>
    </button>
  ));

/** What a side can be, as rows. */
export function PickSide({ title, onClose, ...rows }: PickProps) {
  return (
    <ChartSheet title={title} onClose={onClose}>
      <div>
        <PickRows {...rows} onClose={onClose} />
      </div>
    </ChartSheet>
  );
}

/** The slide, or what has to be done first. */
export function Foot({ gate, children }: { gate: TradeGate | null; children: ReactNode }) {
  if (!gate?.act) return children;
  return (
    <button type="button" className={cn(t.slide, t.slideAct)} onClick={gate.act}>
      {gate.label}
    </button>
  );
}

/** Figures side by side in one bubble. */
export function Facts({ facts, className }: { facts: readonly { name: string; value: ReactNode; up?: boolean }[]; className?: string }) {
  return (
    <dl className={cn(p.facts, className)}>
      {facts.map((f) => (
        <div key={f.name}>
          <dt>{f.name}</dt>
          <dd className={cn(f.up && p.up)}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A count of coins: "1,949", "0.0317", "2.4M". */
export function coinsText(n: number): string {
  if (!(n > 0)) return "0";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 100) return Math.round(n).toLocaleString("en-US");
  return n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3)));
}

/** A share, never "0%" for one that is something. */
export function shareText(pct: number): string {
  if (!(pct > 0)) return "0%";
  if (pct < 0.01) return "<0.01%";
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}

export const aprText = (pct: number | null) => (pct === null ? DASH : `${pct >= 100 ? Math.round(pct).toLocaleString("en-US") : pct.toFixed(1)}%`);
