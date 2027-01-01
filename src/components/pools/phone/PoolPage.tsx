"use client";

// A pool's own page, in the token page's frame: the two coins, what is in the pool
// and what it earns, the token's own price chart, the reader's part of it, and Add
// and Take out where Buy and Sell stand.

import { useEffect, useMemo, useState } from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { pairOf, type PoolEngine } from "./engine";
import { DASH, Facts, PairArt, PairName, shareText } from "./parts";
import { PoolChart } from "./PoolChart";
import { PoolFrame } from "./PoolFrame";
import { AddPad, Halves, TakeOutSheet, lpFeeText } from "./PoolPads";
import { partOf } from "./poolMath";
import p from "./pools.module.css";
import { sampleEngine } from "./sampleEngine";
import { sampleHour } from "./samples";
import { StockLines } from "./StockLines";
import { placeOf, type Pool } from "./types";
import type { PoolMarket } from "./usePools";

/** The reader's wallet, with everything it trades by: fetched once the page is open. */
const realEngine = warmableLazy(() => import("./RealEngine"), (m) => m.RealEngine);

export interface PoolPageProps {
  pool: Pool;
  market: PoolMarket;
  first?: "add" | "out" | null;
  onClose: () => void;
}

export function PoolPage({ pool, market, first = null, onClose }: PoolPageProps) {
  const { coin, sides } = pool;
  // A wallet adds and takes out in SOL and ETH: one that is paired with something else
  // (against.ts) is shown, and no more.
  const shownOnly = sides.against !== undefined;
  const [open, setOpen] = useState<"add" | "out" | null>(shownOnly ? null : first);
  const mine = pool.mine !== null && pool.mine > 0n;
  // Only what is held on the same network can pay for it.
  const coins = useMemo(() => market.coins.filter((one) => placeOf(one) === placeOf(coin)), [market.coins, coin]);
  const pretend = coin.sample || market.practice;
  const made = useMemo(() => (coin.sample ? sampleHour(coin, Date.now()) : null), [coin]);
  useEffect(() => {
    if (!pretend && !shownOnly) void realEngine.warm();
  }, [pretend, shownOnly]);

  // One that ends after its pad was closed leaves whatever is open by then.
  const close = (which: "add" | "out") => () => setOpen((now) => (now === which ? null : now));
  const pads = (engine: PoolEngine) =>
    open === "add" ? <AddPad pool={pool} coins={coins} engine={engine} onClose={close("add")} /> : <TakeOutSheet pool={pool} engine={engine} onClose={close("out")} />;

  return (
    <PoolFrame
      id={pool.id}
      path={coin.key}
      says={pairOf(pool)}
      art={<PairArt pool={pool} size={46} />}
      name={<PairName pool={pool} />}
      under={coin.name}
      usd={pool.usd}
      apr={pool.aprPct}
      chart={<PoolChart mint={coin.key} chain={null} priceUsd={coin.priceUsd} bornAt={pool.bornAt} made={made} />}
      onClose={onClose}
      covered={open !== null}
      bar={
        shownOnly ? null : (
          <>
            {mine ? (
              <button type="button" className={t.sell} onClick={() => setOpen("out")}>
                Take out
              </button>
            ) : null}
            <button type="button" className={s.buy} onClick={() => setOpen("add")}>
              Add
            </button>
          </>
        )
      }
      over={
        open === null ? null : pretend ? (
          pads(sampleEngine(pool, coins, market.sample))
        ) : (
          <realEngine.Component pool={pool} coins={coins}>
            {pads}
          </realEngine.Component>
        )
      }
    >
      <Facts
        facts={[
          { name: "24h volume", value: usdCompact(pool.volumeUsd) },
          { name: "24h fees", value: usdCompact(pool.feesUsd) },
          { name: "LP fee", value: lpFeeText },
        ]}
      />
      {mine ? (
        <section className={p.mine} aria-label="Your liquidity">
          <div className={p.mineTop}>
            <span>Your liquidity</span>
            <span>{shareText(partOf(pool.mine ?? 0n, sides))} of the pool</span>
          </div>
          <p className={p.mineFigure}>{pool.mineUsd === null ? DASH : usdFull(pool.mineUsd)}</p>
          <div style={{ marginTop: 12 }}>
            <Halves pool={pool} shares={pool.mine ?? 0n} />
          </div>
        </section>
      ) : null}
      <dl className={p.lines}>
        <div>
          <dt>Launch liquidity</dt>
          <dd>Locked</dd>
        </div>
        {sides.against?.kind === "stock" ? <StockLines home={coin.home} stocks={[sides.against]} /> : null}
      </dl>
    </PoolFrame>
  );
}
