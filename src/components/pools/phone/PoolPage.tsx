"use client";

// A pool's own page (the drawing: app/pools-preview), in the token page's frame:
// the two coins, what is in the pool and what it earns, the token's own price
// chart, the reader's part of it, and Add and Take out where Buy and Sell stand.

import { useMemo, useState } from "react";
import { ChevronLeft, Share, Star } from "lucide-react";
import type { Drawing } from "@/components/token/phone/chartDrawings";
import s from "@/components/token/phone/phoneToken.module.css";
import { RANGES, usdCompact, usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { TokenChart } from "@/components/token/phone/TokenChart";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { cn } from "@/lib/utils";
import { Facts, PairArt, aprText, shareText } from "./parts";
import { PairName } from "./PoolLists";
import { AddPad, Halves, TakeOutSheet, lpFeeText } from "./PoolPads";
import p from "./pools.module.css";
import { sampleHour, type Pool } from "./samples";

const SHOW = { buys: false, sells: false, volume: false, indicators: false, drawings: false, avgEntry: false };
const NONE: readonly Drawing[] = [];
const nothing = () => {};

export function PoolPage({ pool, first = null, onClose }: { pool: Pool; first?: "add" | "out" | null; onClose: () => void }) {
  const [open, setOpen] = useState<"add" | "out" | null>(first);
  const points = useMemo(() => sampleHour(pool.coin, Date.now()), [pool.coin]);
  const mine = pool.mineUsd > 0;
  return (
    <div className={s.root} role="dialog" aria-modal="true" aria-label={`${pool.coin.ticker} pool`}>
      <div className={s.scroll}>
        <header className={s.top}>
          <div className={s.bar}>
            <div className={s.barLeft}>
              <button type="button" className={s.back} aria-label="Back" onClick={onClose}>
                <ChevronLeft size={22} strokeWidth={2.6} />
              </button>
            </div>
            <div className={s.barRight}>
              <div className={s.tools} style={{ width: 90 }}>
                <button type="button" className={s.tool} aria-label="Add to watchlist">
                  <Star size={20} strokeWidth={2.2} />
                </button>
                <button type="button" className={s.tool} aria-label="Share">
                  <Share size={20} strokeWidth={2.2} />
                </button>
              </div>
              <TokenMaxOrb />
            </div>
          </div>
          <div className={s.identity}>
            <PairArt pool={pool} size={46} />
            <div className={p.poolNames}>
              <div className={s.titleRow}>
                <span className={cn(s.title, p.rowName)} style={{ fontSize: 18, fontWeight: 600 }}>
                  <PairName pool={pool} />
                </span>
              </div>
              <div className={s.subRow}>
                <span className={s.sub}>{pool.coin.name}</span>
              </div>
            </div>
          </div>
        </header>
        <section className={s.hero} aria-label="The pool">
          <div className={s.priceRow}>
            <div>
              <div className={s.price}>{usdCompact(pool.usd, 2)}</div>
              <div className={s.move}>
                <span className={s.flat}>In the pool</span>
              </div>
            </div>
            <div className={s.stat}>
              <span className={cn(s.statValue, s.up)}>{aprText(pool.aprPct)}</span>
              <span className={s.statLabel}>APR</span>
            </div>
          </div>
          <div className={s.chart}>
            <TokenChart
              points={points}
              candles={false}
              spanMs={60 * 60_000}
              emptyText="No price history yet"
              height={212}
              show={SHOW}
              indicators={[]}
              trades={[]}
              avgEntry={null}
              drawings={NONE}
              tool={null}
              onDrawn={nothing}
              editable={false}
              selected={null}
              onSelect={nothing}
              axisText={usdPrice}
              tagText={usdPrice}
            />
          </div>
        </section>
        <div className={s.ranges} style={{ justifyContent: "center", paddingRight: 0, marginTop: 12 }}>
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={cn(s.range, r.key === "1h" && s.rangeOn)} aria-pressed={r.key === "1h"}>
              {r.label}
              {r.key === "live" ? <span className={s.liveDot} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
        <div className={p.poolBody}>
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
                <span>{shareText((pool.mineUsd / pool.usd) * 100)} of the pool</span>
              </div>
              <p className={p.mineFigure}>{usdFull(pool.mineUsd)}</p>
              <div style={{ marginTop: 12 }}>
                <Halves pool={pool} usd={pool.mineUsd} />
              </div>
            </section>
          ) : null}
          <dl className={p.lines}>
            <div>
              <dt>Launch liquidity</dt>
              <dd>Locked</dd>
            </div>
          </dl>
        </div>
      </div>
      <div className={s.buyBar}>
        <div className={s.buyRow}>
          {mine ? (
            <button type="button" className={t.sell} onClick={() => setOpen("out")}>
              Take out
            </button>
          ) : null}
          <button type="button" className={s.buy} onClick={() => setOpen("add")}>
            Add
          </button>
        </div>
      </div>
      {open === "add" ? <AddPad pool={pool} onClose={() => setOpen(null)} /> : null}
      {open === "out" ? <TakeOutSheet pool={pool} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
