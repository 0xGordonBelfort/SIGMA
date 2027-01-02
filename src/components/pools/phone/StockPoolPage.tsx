"use client";

// A pool that holds a company's stock, in the same frame as one of ours: what is in it,
// the stock's own chart, its two sides, what the stock's token is, and Swap. It is the
// venue's pool and nobody adds to it here. What it earns is there where its fee is known.

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { agoWords } from "@/components/token/phone/tabMath";
import { lpAprPct } from "@/lib/launchpad/fees";
import type { PoolPart, StockPool } from "@/lib/stocks/stockPools";
import { cn } from "@/lib/utils";
import { DASH, Facts, PartArt, StockPairArt, StockPairName, coinsText } from "./parts";
import { PoolChart } from "./PoolChart";
import { PoolFrame } from "./PoolFrame";
import p from "./pools.module.css";
import { StockLines } from "./StockLines";
import { sideName } from "./types";

const inCompact = (usd: number | null) => (usd === null ? DASH : usd < 100_000 ? usdFull(usd) : usdCompact(usd, 2));

/** One of the two: what of it is in the pool, or its name alone where nobody says. */
function Side({ part, pool, onOpen }: { part: PoolPart; pool: StockPool; onOpen?: () => void }) {
  const { kind, amount, priceUsd } = part;
  const name = sideName(part);
  const inside = (
    <>
      <PartArt part={part} home={pool.chain} size={32} />
      <span>
        <b>{amount === null ? name : inCompact(priceUsd === null ? null : amount * priceUsd)}</b>
        <small>{amount === null ? (kind === "dollar" ? "Dollars" : part.name) : `${coinsText(amount)} ${name}`}</small>
      </span>
      {onOpen ? <ChevronRight size={16} strokeWidth={2.4} aria-hidden="true" /> : null}
    </>
  );
  return onOpen ? (
    <button type="button" className={cn(p.half, p.halfDoor)} aria-label={`${name} chart`} onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <div className={p.half}>{inside}</div>
  );
}

export interface StockPoolPageProps {
  pool: StockPool;
  /** A stock's own page, with its whole chart. */
  onChart: (part: PoolPart) => void;
  onSwap: () => void;
  onClose: () => void;
}

export function StockPoolPage({ pool, onChart, onSwap, onClose }: StockPoolPageProps) {
  const { stock, other, chain, usd, volumeUsd, feeBps, bornAt } = pool;
  // What it opened with: the chart is hung from it, and doesn't move with the list.
  const [priceUsd] = useState(stock.priceUsd);
  const says = `${stock.symbol} / ${sideName(other)}`;
  const earns = feeBps !== null && volumeUsd !== null ? { feesUsd: (volumeUsd * feeBps) / 10_000, apr: lpAprPct(volumeUsd, usd, feeBps), fee: `${(feeBps / 100).toFixed(2)}%` } : null;
  return (
    <PoolFrame
      id={pool.id}
      path={pool.id}
      says={says}
      art={<StockPairArt pool={pool} size={46} />}
      name={<StockPairName pool={pool} />}
      under={stock.name}
      usd={usd}
      apr={earns?.apr}
      chart={<PoolChart mint={stock.address} chain={chain} priceUsd={priceUsd} bornAt={null} />}
      onClose={onClose}
      bar={
        <button type="button" className={s.buy} onClick={onSwap}>
          Swap
        </button>
      }
    >
      <Facts
        facts={[
          { name: "24h volume", value: volumeUsd === null ? DASH : usdCompact(volumeUsd) },
          ...(earns
            ? [
                { name: "24h fees", value: usdCompact(earns.feesUsd) },
                { name: "LP fee", value: earns.fee },
              ]
            : [{ name: "Opened", value: bornAt === null ? DASH : agoWords(bornAt, Date.now()) }]),
        ]}
      />
      <section className={p.halves} style={{ marginTop: 0 }} aria-label="In the pool">
        {[stock, other].map((one) => (
          <Side key={one.address} part={one} pool={pool} onOpen={one.kind === "stock" ? () => onChart(one) : undefined} />
        ))}
      </section>
      <dl className={p.lines}>
        <StockLines home={chain} stocks={[stock, other].filter((one) => one.kind === "stock")} />
      </dl>
    </PoolFrame>
  );
}
