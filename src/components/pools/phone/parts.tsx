"use client";

// The small pieces that Swap and the pools share.

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import type { Key } from "@/components/token/phone/phoneTradeMath";
import { cn } from "@/lib/utils";
import p from "./pools.module.css";
import type { PairCoin, Pool, PoolCoin } from "./samples";

export const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
/** The most an amount can be typed as: what is held is the real limit. */
export const MOST_USD = 1_000_000;

/** What can be on one side of a swap: a coin, or the reader's cash. */
export type Side = { kind: "coin"; coin: PoolCoin } | { kind: "cash"; heldUsd: number };

export const sideTicker = (side: Side) => (side.kind === "cash" ? "Cash" : side.coin.ticker);
export const sideHeld = (side: Side) => (side.kind === "cash" ? side.heldUsd : side.coin.heldUsd);

const corner = (size: number) => Math.round(size * 0.22);

export function CoinArt({ coin, size, plate = Math.round(size * 0.4) }: { coin: PoolCoin; size: number; plate?: number }) {
  return <ThesisAssetArt name={coin.name} ticker={coin.ticker} imageUrl={coin.imageUrl} chain={coin.chain} assetClass="MEME" size={size} plate={plate} radius={corner(size)} />;
}

/** The network's own coin: it stands on no other, so it wears no corner. */
export function PairCoinArt({ coin, size }: { coin: PairCoin; size: number }) {
  // The board only lists wrapped ether, whose picture says so.
  if (coin.ticker === "ETH")
    return (
      <span className={p.tile} style={{ width: size, height: size, borderRadius: corner(size) }}>
        <ChainPlate chain="ethereum" size={size} className="rounded-none bg-[#1b1e1b]" />
      </span>
    );
  return <ThesisAssetArt name={coin.name} ticker={coin.ticker} imageUrl={coin.imageUrl} chain={null} size={size} plate={0} radius={corner(size)} />;
}

export function SideArt({ side, size }: { side: Side; size: number }) {
  if (side.kind === "coin") return <CoinArt coin={side.coin} size={size} />;
  return (
    <span className={cn(p.tile, p.cashTile)} style={{ width: size, height: size, borderRadius: corner(size), fontSize: size * 0.52 }} aria-hidden="true">
      $
    </span>
  );
}

/** A pool's two coins: the token over what it is paired with. */
export function PairArt({ pool, size }: { pool: Pool; size: number }) {
  const step = Math.round(size * 0.7);
  return (
    <span className={p.pair} style={{ width: size + step, height: size }}>
      <span className={p.pairBack}>
        <PairCoinArt coin={pool.pair} size={size} />
      </span>
      <span className={p.pairFront} style={{ borderRadius: corner(size) + 2 }}>
        <CoinArt coin={pool.coin} size={size} />
      </span>
    </span>
  );
}

/** One of two coins side by side: what it does here, the coin, and a grey line. */
export function SideCard({ says, art, name, under, onPick }: { says?: string; art: ReactNode; name: string; under: ReactNode; onPick?: () => void }) {
  const inside = (
    <>
      {says ? (
        <span className={p.sideSays}>
          {says}
          {onPick ? <ChevronDown size={16} strokeWidth={2.4} aria-hidden="true" /> : null}
        </span>
      ) : null}
      <span className={p.sideCoin}>
        {art}
        <span className={p.sideName}>{name}</span>
      </span>
      <span className={p.sideUnder}>{under}</span>
    </>
  );
  if (!onPick) return <div className={p.side}>{inside}</div>;
  return (
    <button type="button" className={p.side} aria-haspopup="dialog" onClick={onPick}>
      {inside}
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

export const aprText = (pct: number) => `${pct >= 100 ? Math.round(pct).toLocaleString("en-US") : pct.toFixed(1)}%`;
