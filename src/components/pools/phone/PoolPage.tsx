"use client";

// A pool's own page, in the token page's frame: the two coins, what is in the pool
// and what it earns, the token's own price chart, the reader's part of it, and Add
// and Take out where Buy and Sell stand.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Share, Star } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { useLiquidityWatchlist } from "@/components/launchpad/liquidityWatchlist";
import type { Drawing } from "@/components/token/phone/chartDrawings";
import s from "@/components/token/phone/phoneToken.module.css";
import { RANGES, usdCompact, usdFull, usdPrice, usdTiny, type RangeKey } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { shareLink } from "@/components/token/phone/shareLink";
import { stepText } from "@/components/token/phone/targetPick";
import { TokenChart } from "@/components/token/phone/TokenChart";
import { TokenMaxOrb } from "@/components/token/phone/TokenMaxOrb";
import { usePhoneTokenChart } from "@/components/token/phone/usePhoneTokenChart";
import { chartSpan } from "@/lib/marketTokens/candleSizes";
import { cn } from "@/lib/utils";
import { pairOf, type PoolEngine } from "./engine";
import { DASH, Facts, PairArt, PairName, aprText, shareText } from "./parts";
import { AddPad, Halves, TakeOutSheet, lpFeeText } from "./PoolPads";
import { partOf } from "./poolMath";
import p from "./pools.module.css";
import { sampleEngine } from "./sampleEngine";
import { sampleHour } from "./samples";
import { placeOf, type Pool } from "./types";
import type { PoolMarket } from "./usePools";

/** The reader's wallet, with everything it trades by: fetched once the page is open. */
const realEngine = warmableLazy(() => import("./RealEngine"), (m) => m.RealEngine);

const SHOW = { buys: false, sells: false, volume: false, indicators: false, drawings: false, avgEntry: false };
const NONE: readonly Drawing[] = [];
const nothing = () => {};
/** A launch's price has more zeros than the chart's edge has room for. */
const TINY = 0.001;
const scaleText = (v: number, step: number) => (v < TINY ? usdTiny(v, 5) : stepText(v, step));
const tagText = (v: number) => (v < TINY ? usdTiny(v) : usdPrice(v));

/** The coin's own price, over the window picked. */
function PoolChart({ pool }: { pool: Pool }) {
  const { coin } = pool;
  const [range, setRange] = useState<RangeKey>("1h");
  // The figure its candles are hung from is the one the page opened with.
  const [first, setFirst] = useState(coin.priceUsd);
  if (first === null && coin.priceUsd !== null) setFirst(coin.priceUsd);
  const chart = usePhoneTokenChart(coin.key, range, first, null, first, { picked: null, bornAt: pool.bornAt });
  const spec = RANGES.find((one) => one.key === range) ?? RANGES[1];
  // A sample's own hour stands in where the Demo switch is off (the preview page).
  const made = useMemo(() => (coin.sample ? sampleHour(coin, Date.now()) : []), [coin]);
  const drawn = chart.points ?? [];
  const standIn = coin.sample && !chart.loading && drawn.length === 0;
  return (
    <>
      <div className={s.chart}>
        <TokenChart
          points={standIn ? made : chart.loading && !chart.points ? null : chart.points}
          candles={false}
          spanMs={standIn ? 60 * 60_000 : chart.range && chart.candle ? chartSpan(chart.range, chart.candle, drawn.length, Math.max(0, Date.now() - pool.bornAt)) : spec.ms}
          live={range === "live" && chart.range === "live"}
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
          axisText={scaleText}
          tagText={tagText}
        />
      </div>
      <div className={s.ranges} style={{ justifyContent: "center", paddingRight: 0, marginTop: 12 }}>
        {RANGES.map((r) => (
          <button key={r.key} type="button" className={cn(s.range, r.key === range && s.rangeOn)} aria-pressed={r.key === range} onClick={() => setRange(r.key)}>
            {r.label}
            {r.key === "live" ? <span className={s.liveDot} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </>
  );
}

export interface PoolPageProps {
  pool: Pool;
  market: PoolMarket;
  first?: "add" | "out" | null;
  onClose: () => void;
}

export function PoolPage({ pool, market, first = null, onClose }: PoolPageProps) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState<"add" | "out" | null>(first);
  const { isStarred, toggle } = useLiquidityWatchlist();
  const { coin } = pool;
  const starred = isStarred(pool.id);
  const mine = pool.mine !== null && pool.mine > 0n;
  // Only what is held on the same network can pay for it.
  const coins = useMemo(() => market.coins.filter((one) => placeOf(one) === placeOf(coin)), [market.coins, coin]);
  // On a practice run nothing is sent, whichever pool it is.
  const pretend = coin.sample || market.sample.move !== null;
  useEffect(() => setHost(document.body), []);
  useEffect(() => {
    if (!pretend) void realEngine.warm();
  }, [pretend]);
  useEffect(() => {
    if (open !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!host) return null;

  // One that ends after its pad was closed leaves whatever is open by then.
  const close = (which: "add" | "out") => () => setOpen((now) => (now === which ? null : now));
  const pads = (engine: PoolEngine) =>
    open === "add" ? <AddPad pool={pool} coins={coins} engine={engine} onClose={close("add")} /> : <TakeOutSheet pool={pool} engine={engine} onClose={close("out")} />;

  return createPortal(
    <div className={s.root} role="dialog" aria-modal="true" aria-label={`${pairOf(pool)} pool`}>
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
                <button
                  type="button"
                  className={cn(s.tool, starred && s.toolOn)}
                  aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
                  aria-pressed={starred}
                  onClick={() => toggle(pool.id)}
                >
                  <Star size={20} strokeWidth={2.2} fill={starred ? "currentColor" : "none"} />
                </button>
                <button type="button" className={s.tool} aria-label="Share" onClick={() => void shareLink(`${pairOf(pool)} on Sigma`, `/swap?tab=pools&pool=${encodeURIComponent(coin.key)}`)}>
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
                <span className={cn(s.title, p.rowName)} style={{ fontSize: 18, fontWeight: 600, lineHeight: "22px", letterSpacing: "-0.01em" }}>
                  <PairName pool={pool} />
                </span>
              </div>
              <div className={s.subRow}>
                <span className={s.sub}>{coin.name}</span>
              </div>
            </div>
          </div>
        </header>
        <section className={s.hero} aria-label="The pool">
          <div className={s.priceRow}>
            <div>
              <div className={s.price}>{pool.usd === null ? DASH : usdCompact(pool.usd, 2)}</div>
              <div className={s.move}>
                <span className={s.flat}>In the pool</span>
              </div>
            </div>
            <div className={s.stat}>
              <span className={cn(s.statValue, s.up)}>{aprText(pool.aprPct)}</span>
              <span className={s.statLabel}>APR</span>
            </div>
          </div>
          <PoolChart pool={pool} />
        </section>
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
                <span>{shareText(partOf(pool.mine ?? 0n, pool.sides))} of the pool</span>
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
      {open === null ? null : pretend ? (
        pads(sampleEngine(pool, coins, market.sample))
      ) : (
        <realEngine.Component pool={pool} coins={coins}>
          {pads}
        </realEngine.Component>
      )}
      <ScrollLock />
    </div>,
    host
  );
}
