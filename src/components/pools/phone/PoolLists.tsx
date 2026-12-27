"use client";

// The pools, as the DEX page's rows, and the reader's own.

import { useMemo } from "react";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import { useLiquidityWatchlist } from "@/components/launchpad/liquidityWatchlist";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { EmptyList } from "@/components/ui/EmptyList";
import { cn } from "@/lib/utils";
import { DASH, PairArt, PairName, aprText, shareText } from "./parts";
import { partOf } from "./poolMath";
import p from "./pools.module.css";
import type { Pool } from "./types";

const LISTS = [
  ["apr", "Top APR"],
  ["traded", "Most traded"],
  ["big", "Biggest"],
  ["new", "Newest"],
] as const;

type ListKey = (typeof LISTS)[number][0];

const ORDER: Record<ListKey, (a: Pool, b: Pool) => number> = {
  apr: (a, b) => (b.aprPct ?? -1) - (a.aprPct ?? -1),
  traded: (a, b) => b.volumeUsd - a.volumeUsd,
  big: (a, b) => (b.usd ?? -1) - (a.usd ?? -1),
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

export function PoolsList({ pools, waiting, failed, onAgain, onOpen }: PoolListProps) {
  const row = useHomeRow("sigma:pools:list", LISTS);
  const { isStarred } = useLiquidityWatchlist();
  const rows = useMemo(
    () => (row.starred ? pools.filter((one) => isStarred(one.id)) : [...pools].sort(ORDER[row.pill])),
    [pools, row.pill, row.starred, isStarred]
  );
  return (
    <>
      <HomeRow label="Pools" listId={LIST_ID} pills={LISTS} row={row} />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length === 0 ? (
          <Nothing waiting={waiting} failed={failed} onAgain={onAgain} words={row.starred ? "Star a pool to keep an eye on it here" : "No pools yet"} />
        ) : (
          <div className={p.rows}>
            {rows.map((pool) => (
              <button key={pool.coin.key} type="button" className={p.row} onClick={() => onOpen(pool)}>
                <PairArt pool={pool} size={40} />
                <span className={p.rowWords}>
                  <span className={p.rowName}>
                    <PairName pool={pool} />
                  </span>
                  <span className={p.rowUnder}>{pool.usd === null ? DASH : usdCompact(pool.usd)} in the pool</span>
                </span>
                <span className={p.rowRight}>
                  <span className={cn(p.rowFigure, p.up)}>{aprText(pool.aprPct)}</span>
                  <span className={p.rowUnder}>APR</span>
                </span>
              </button>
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
