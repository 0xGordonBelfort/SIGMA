"use client";

// Positions: the trades that made the most, whoever they are of, on the founder's second
// picture of 2026-12-30. The person's line leads to them; the card to the position itself.

import Link from "next/link";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { openPosition } from "@/components/profile/phone/openPerson";
import type { WorthRange } from "@/components/profile/phone/worthMath";
import { isPerp } from "@/components/profile/phone/book";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { PickSheet } from "@/components/token/phone/TabSheets";
import { SideChip } from "@/features/perps/phone/PerpParts";
import { cn } from "@/lib/utils";
import { signedUsd } from "@/components/profile/phone/worthMath";
import { POSITION_SORTS, bestPositions, type PositionRow, type PositionSort } from "./board";
import b from "./board.module.css";
import { Face, Fans, FilterButton, Follow, Rank, Windows } from "./parts";
import type { BoardRead } from "./useBoard";

const MOST = 25;

export function Positions({ read, now }: { read: BoardRead<readonly PositionRow[]>; now: number }) {
  const [over, setOver] = useState<WorthRange>("24h");
  const [sort, setSort] = useState<PositionSort>("all");
  const [picking, setPicking] = useState(false);
  const rows = useMemo(() => read.data && bestPositions(read.data, { window: over, sort, now, most: MOST }), [read.data, over, sort, now]);
  return (
    <>
      <Windows first value={over} onPick={setOver} end={<FilterButton on={sort !== "all"} label={`Kind: ${POSITION_SORTS.find((o) => o.key === sort)?.label}`} onClick={() => setPicking(true)} />} />
      <div className={b.list}>
        {!rows ? (
          read.failed ? (
            <ReadAgain onAgain={read.again} />
          ) : (
            <WaitingRows rows={7} />
          )
        ) : rows.length === 0 ? (
          <EmptyList words="No positions here yet" />
        ) : (
          <ol className={b.rows}>
            {rows.map((row, i) => {
              const { who, position } = row;
              const { on, perp } = position;
              return (
                <li key={row.key} className={b.one}>
                  <div className={b.oneTop}>
                    <Rank place={i + 1} />
                    <Face who={who} size={24} />
                    <span className={b.oneName}>{who.displayName || `@${who.username}`}</span>
                    {row.followers > 0 ? <Fans many={row.followers} /> : null}
                    <Follow who={who} className={b.oneFollow} />
                  </div>
                  <Link href={`/profile/${who.username}`} className={b.hit} aria-label={`Open @${who.username}'s profile`} />
                  <button type="button" className={b.card} aria-label={`Open their ${on.ticker} position`} onClick={() => openPosition(who.username, position, row.open)}>
                    <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={on.chain} assetClass={on.assetClass} size={36} plate={15} radius={8} />
                    <span className={b.cardWords}>
                      <span className={b.cardTop}>
                        <span className={b.cardName}>{isPerp(position) ? on.ticker : on.name}</span>
                        {perp ? <SideChip side={perp.side} leverage={perp.leverage} /> : null}
                      </span>
                      <span className={b.cardSub}>{row.entry ? `Avg. entry: ${row.entry}` : on.ticker}</span>
                    </span>
                    <span className={b.cardRight}>
                      <span className={cn(b.cardGain, b.up)}>{signedUsd(position.gainUsd ?? 0)}</span>
                      {row.spentUsd !== null ? (
                        <span className={b.cardSub}>
                          {isPerp(position) ? "Size" : "Invested"}: <b>{usdCompact(row.spentUsd)}</b>
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {picking
        ? createPortal(
            <>
              <PickSheet title="Show" options={POSITION_SORTS} value={sort} onPick={setSort} onClose={() => setPicking(false)} />
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </>
  );
}
