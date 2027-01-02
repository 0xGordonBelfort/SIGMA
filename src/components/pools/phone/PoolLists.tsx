"use client";

// The pools, as the DEX page's rows, and the reader's own. Under Stocks stand the ones
// that hold a company's stock: ours, and the venues' (lib/stocks/stockPools.ts).

import { useMemo, type ReactNode } from "react";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import { useLiquidityWatchlist } from "@/components/launchpad/liquidityWatchlist";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { EmptyList } from "@/components/ui/EmptyList";
import type { StockPool } from "@/lib/stocks/stockPools";
import { cn } from "@/lib/utils";
import { DASH, PairArt, PairName, StockPairArt, StockPairName, aprText, shareText } from "./parts";
import { partOf } from "./poolMath";
import p from "./pools.module.css";
import type { Pool } from "./types";
import { isStockPool, useStockPools } from "./useStockPools";

const LISTS = [
  ["apr", "Top APR"],
  ["stocks", "Stocks"],
  ["traded", "Most traded"],
  ["big", "Biggest"],
  ["new", "Newest"],
] as const;

type ListKey = (typeof LISTS)[number][0];

const biggest = (a: Pool, b: Pool) => (b.usd ?? -1) - (a.usd ?? -1);
const ORDER: Record<ListKey, (a: Pool, b: Pool) => number> = {
  apr: (a, b) => (b.aprPct ?? -1) - (a.aprPct ?? -1),
  stocks: biggest,
  traded: (a, b) => b.volumeUsd - a.volumeUsd,
  big: biggest,
  new: (a, b) => b.bornAt - a.bornAt,
};

const LIST_ID = "pools-list";

export interface PoolListProps {
  pools: readonly Pool[];
  /** The first answer has not come yet, or none came. */
  waiting: boolean;
  failed: boolean;
  onAgain: () => void;
  onOpen: (pool: Pool) => void;
}

/** In place of a list with nothing in it. */
function Nothing({ waiting, failed, onAgain, words }: Pick<PoolListProps, "waiting" | "failed" | "onAgain"> & { words: string }) {
  if (failed) return <ReadAgain onAgain={onAgain} />;
  return waiting ? <WaitingRows rows={7} /> : <EmptyList words={words} />;
}

/** A pool in a list: its two sides, what is in it, and a figure with its name under it. */
function PoolRow({ art, name, usd, figure, says, up = false, onOpen }: { art: ReactNode; name: ReactNode; usd: number | null; figure: string; says: string; up?: boolean; onOpen: () => void }) {
  return (
    <button type="button" className={p.row} onClick={onOpen}>
      {art}
      <span className={p.rowWords}>
        <span className={p.rowName}>{name}</span>
        <span className={p.rowUnder}>{usd === null ? DASH : usdCompact(usd)} in the pool</span>
      </span>
      <span className={p.rowRight}>
        <span className={cn(p.rowFigure, up && p.up)}>{figure}</span>
        <span className={p.rowUnder}>{says}</span>
      </span>
    </button>
  );
}

export function PoolsList({ pools, waiting, failed, onAgain, onOpen, onStock }: PoolListProps & { onStock: (pool: StockPool) => void }) {
  const row = useHomeRow("sigma:pools:list", LISTS);
  const { starred, isStarred } = useLiquidityWatchlist();
  const stocks = !row.starred && row.pill === "stocks";
  const rows = useMemo(
    () => (row.starred ? pools.filter((one) => isStarred(one.id)) : pools.filter((one) => !stocks || one.sides.against?.kind === "stock").sort(ORDER[row.pill])),
    [pools, row.pill, row.starred, stocks, isStarred]
  );
  const asked = stocks || (row.starred && starred.some(isStockPool));
  const venues = useStockPools(asked);
  const theirs = asked ? (venues.data?.pools ?? []).filter((one) => stocks || isStarred(one.id)) : [];
  // Ours are there or not whatever becomes of theirs, and the other way round.
  const still = { waiting: stocks ? venues.loading : waiting || venues.loading, failed: stocks ? venues.failed : failed || venues.failed };
  const again = () => {
    if (!stocks) onAgain();
    if (asked) venues.reload();
  };
  return (
    <>
      <HomeRow label="Pools" listId={LIST_ID} pills={LISTS} row={row} />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length + theirs.length === 0 ? (
          <Nothing {...still} onAgain={again} words={row.starred ? "Star a pool to keep an eye on it here" : "No pools yet"} />
        ) : (
          <div className={p.rows}>
            {rows.map((pool) => (
              <PoolRow
                key={pool.coin.key}
                art={<PairArt pool={pool} size={40} />}
                name={<PairName pool={pool} />}
                usd={pool.usd}
                figure={aprText(pool.aprPct)}
                says="APR"
                up
                onOpen={() => onOpen(pool)}
              />
            ))}
            {theirs.map((pool) => (
              <PoolRow
                key={pool.id}
                art={<StockPairArt pool={pool} size={40} />}
                name={<StockPairName pool={pool} />}
                usd={pool.usd}
                figure={pool.volumeUsd === null ? DASH : usdCompact(pool.volumeUsd)}
                says="24h volume"
                onOpen={() => onStock(pool)}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function MyPools({ pools, waiting, failed, onAgain, onOpen }: PoolListProps) {
  const mine = pools.filter((one) => (one.mine ?? 0n) > 0n).sort((a, b) => (b.mineUsd ?? 0) - (a.mineUsd ?? 0));
  if (mine.length === 0) return <Nothing waiting={waiting} failed={failed} onAgain={onAgain} words="Nothing in a pool yet" />;
  const priced = mine.every((one) => one.mineUsd !== null);
  const [whole, cents] = usdFull(mine.reduce((sum, one) => sum + (one.mineUsd ?? 0), 0)).split(".");
  return (
    <>
      <p className={p.sum}>In your pools</p>
      <p className={p.sumFigure}>
        {priced ? whole : DASH}
        {priced ? <span>.{cents}</span> : null}
      </p>
      <div className={p.rows}>
        {mine.map((pool) => (
          <button key={pool.coin.key} type="button" className={p.row} onClick={() => onOpen(pool)}>
            <PairArt pool={pool} size={40} />
            <span className={p.rowWords}>
              <span className={p.rowName}>
                <PairName pool={pool} />
              </span>
              <span className={p.rowUnder}>{shareText(partOf(pool.mine ?? 0n, pool.sides))} of the pool</span>
            </span>
            <span className={p.rowRight}>
              <span className={p.rowFigure}>{pool.mineUsd === null ? DASH : usdFull(pool.mineUsd)}</span>
              <span className={cn(p.rowUnder, p.up)}>{aprText(pool.aprPct)} APR</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
