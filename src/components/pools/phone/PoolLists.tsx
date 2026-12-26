"use client";

// The pools, as the DEX page's rows (look 1) or as cards (look 2), and the
// reader's own (the drawing: app/pools-preview).

import { useMemo } from "react";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { EmptyList } from "@/components/ui/EmptyList";
import { cn } from "@/lib/utils";
import { Facts, PairArt, aprText, shareText } from "./parts";
import p from "./pools.module.css";
import type { Pool } from "./samples";

const LISTS = [
  ["apr", "Top APR"],
  ["traded", "Most traded"],
  ["big", "Biggest"],
  ["new", "Newest"],
] as const;

type ListKey = (typeof LISTS)[number][0];

const ORDER: Record<ListKey, (a: Pool, b: Pool) => number> = {
  apr: (a, b) => b.aprPct - a.aprPct,
  traded: (a, b) => b.volumeUsd - a.volumeUsd,
  big: (a, b) => b.usd - a.usd,
  new: (a, b) => a.at - b.at,
};

const LIST_ID = "pools-list";

export const PairName = ({ pool }: { pool: Pool }) => (
  <>
    {pool.coin.ticker} <i>/ {pool.pair.ticker}</i>
  </>
);

export function PoolsList({ pools, look, onOpen }: { pools: readonly Pool[]; look: 1 | 2; onOpen: (pool: Pool) => void }) {
  const row = useHomeRow("sigma:pools:list", LISTS);
  const rows = useMemo(() => (row.starred ? [] : [...pools].sort(ORDER[row.pill])), [pools, row.pill, row.starred]);
  return (
    <>
      <HomeRow label="Pools" listId={LIST_ID} pills={LISTS} row={row} />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length === 0 ? (
          <EmptyList words="Star a pool to keep an eye on it here" />
        ) : look === 1 ? (
          <div className={p.rows}>
            {rows.map((pool) => (
              <button key={pool.coin.key} type="button" className={p.row} onClick={() => onOpen(pool)}>
                <PairArt pool={pool} size={40} />
                <span className={p.rowWords}>
                  <span className={p.rowName}>
                    <PairName pool={pool} />
                  </span>
                  <span className={p.rowUnder}>{usdCompact(pool.usd)} in the pool</span>
                </span>
                <span className={p.rowRight}>
                  <span className={cn(p.rowFigure, p.up)}>{aprText(pool.aprPct)}</span>
                  <span className={p.rowUnder}>APR</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className={p.cards}>
            {rows.map((pool) => (
              <button key={pool.coin.key} type="button" className={p.card} onClick={() => onOpen(pool)}>
                <span className={p.cardTop}>
                  <PairArt pool={pool} size={42} />
                  <span className={p.rowWords}>
                    <span className={p.rowName}>
                      <PairName pool={pool} />
                    </span>
                    <span className={p.rowUnder}>{pool.coin.name}</span>
                  </span>
                  <span className={p.rowRight}>
                    <span className={p.cardApr}>{aprText(pool.aprPct)}</span>
                    <span className={p.rowUnder}>APR</span>
                  </span>
                </span>
                <Facts
                  facts={[
                    { name: "In the pool", value: usdCompact(pool.usd) },
                    { name: "24h volume", value: usdCompact(pool.volumeUsd) },
                    { name: "24h fees", value: usdCompact(pool.feesUsd) },
                  ]}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function MyPools({ pools, onOpen }: { pools: readonly Pool[]; onOpen: (pool: Pool) => void }) {
  const mine = pools.filter((one) => one.mineUsd > 0).sort((a, b) => b.mineUsd - a.mineUsd);
  if (mine.length === 0) return <EmptyList words="Nothing in a pool yet" />;
  const [whole, cents] = mine
    .reduce((sum, one) => sum + one.mineUsd, 0)
    .toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .split(".");
  return (
    <>
      <p className={p.sum}>In your pools</p>
      <p className={p.sumFigure}>
        ${whole}
        <span>.{cents}</span>
      </p>
      <div className={p.rows}>
        {mine.map((pool) => (
          <button key={pool.coin.key} type="button" className={p.row} onClick={() => onOpen(pool)}>
            <PairArt pool={pool} size={40} />
            <span className={p.rowWords}>
              <span className={p.rowName}>
                <PairName pool={pool} />
              </span>
              <span className={p.rowUnder}>{shareText((pool.mineUsd / pool.usd) * 100)} of the pool</span>
            </span>
            <span className={p.rowRight}>
              <span className={p.rowFigure}>${pool.mineUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              <span className={cn(p.rowUnder, p.up)}>{aprText(pool.aprPct)} APR</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
