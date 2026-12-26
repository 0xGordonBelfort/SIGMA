"use client";

// Putting money in a pool and taking it out, as they would look (app/
// pools-preview): nothing here is sent anywhere.
//
// ADD is Swap's keypad with a plus between the two coins. Founder, 2026-08-17:
// "the two token inputs side by side with a plus sign in the middle", "a
// bubble/rounded background around those three metrics", "make the fee tier text
// more legible", "get everything on one screen without scrolling". A pool takes
// the same value of both, so each side says its half of the amount typed.
//
// TAKE OUT is a drawer: how much of it, by the order drawers' bar, what comes
// back of each coin, and the slide.

import { useState } from "react";
import { CirclePlus, Delete, Plus } from "lucide-react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountLabel, amountOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { DEX_LP_FEE_BPS } from "@/lib/launchpad/fees";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { CoinArt, Facts, KEYS, MOST_USD, PairCoinArt, SideCard, aprText, coinsText, shareText } from "./parts";
import p from "./pools.module.css";
import { CASH_USD, type Pool } from "./samples";

const TAKE = [25, 50, 75, 100] as const;

export const lpFeeText = `${(DEX_LP_FEE_BPS / 100).toFixed(2)}%`;

const drawnOnly = () => toast("This is the drawing: nothing is sent");

/** What a dollar amount is on each side of the pool. */
export const halvesOf = (pool: Pool, usd: number) => ({
  usd: usd / 2,
  coin: `${coinsText(usd / 2 / pool.coin.priceUsd)} ${pool.coin.ticker}`,
  pair: `${coinsText(usd / 2 / pool.pair.priceUsd)} ${pool.pair.ticker}`,
});

export function AddPad({ pool, onClose }: { pool: Pool; onClose: () => void }) {
  const typing = useTyping("", { most: MOST_USD });
  const [share, setShare] = useState<number | null>(null);
  const usd = amountOf(typing.text);
  const half = halvesOf(pool, usd);
  const label = usd <= 0 ? "Enter an amount" : usd > CASH_USD ? "Not enough cash" : "Slide to add";
  const under = (coins: string) => (
    <>
      <b>{usdFull(half.usd)}</b> · {coins}
    </>
  );
  return (
    <div className={t.pad} role="dialog" aria-modal="true" aria-label={`Add to ${pool.coin.ticker} / ${pool.pair.ticker}`}>
      <button type="button" className={t.padGrab} aria-label="Close" onClick={onClose} />
      <div className={p.duo} style={{ marginTop: 0 }}>
        <SideCard art={<CoinArt coin={pool.coin} size={36} />} name={pool.coin.ticker} under={under(half.coin.split(" ")[0])} />
        <SideCard art={<PairCoinArt coin={pool.pair} size={36} />} name={pool.pair.ticker} under={under(half.pair.split(" ")[0])} />
        <span className={p.join} aria-hidden="true">
          <Plus size={19} strokeWidth={2.8} />
        </span>
      </div>
      <div className={t.padAmountArea}>
        <PadAmount figure={amountLabel(typing.text)} typing={typing} className={usd > 0 || typing.text !== "" ? t.padAmountOn : null} />
      </div>
      <Facts
        className="mx-4 mb-5"
        facts={[
          { name: "Share of pool", value: shareText((usd / (pool.usd + usd)) * 100) },
          { name: "LP fee", value: lpFeeText },
          { name: "APR", value: aprText(pool.aprPct), up: true },
        ]}
      />
      <div className={t.padShares}>
        {SHARES.map((pct) => (
          <button
            key={pct}
            type="button"
            className={cn(t.padShare, share === pct && t.padShareOn)}
            aria-pressed={share === pct}
            onClick={() => {
              typing.write(textOf((CASH_USD * pct) / 100, MOST_USD));
              setShare(pct);
            }}
          >
            {pct}%
          </button>
        ))}
      </div>
      <div className={t.padKeys}>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={t.padKey}
            style={{ height: "clamp(42px, 7.1dvh, 58px)" }}
            aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
            onClick={() => {
              typing.press(key);
              setShare(null);
            }}
          >
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>
      <div className={t.padAvail}>
        <span>{usdFull(CASH_USD)} available</span>
        <span className={t.padAvailAdd} aria-hidden="true">
          <CirclePlus size={16} strokeWidth={2} />
        </span>
      </div>
      <div className={t.padFoot}>
        <SlideToConfirm label={label} side="buy" ready={label === "Slide to add"} busy={false} onConfirm={drawnOnly} />
      </div>
    </div>
  );
}

export function TakeOutSheet({ pool, onClose }: { pool: Pool; onClose: () => void }) {
  const [pct, setPct] = useState(50);
  const usd = (pool.mineUsd * pct) / 100;
  const half = halvesOf(pool, usd);
  return (
    <ChartSheet title="Take out" onClose={onClose} wide>
      <div className={p.outFigure}>{usdFull(usd)}</div>
      <div className={s.orderSlide}>
        <SlideBar label="How much of it" count={101} index={pct} onChange={setPct} valueText={`${pct}%`} ticks={[25, 50, 75]} tone="down" />
        <span className={s.orderPct}>
          <span className={s.orderPctNumber}>{pct}%</span>
        </span>
      </div>
      <div className={p.outShares}>
        {TAKE.map((one) => (
          <button key={one} type="button" className={cn(p.outShare, pct === one && p.outShareOn)} aria-pressed={pct === one} onClick={() => setPct(one)}>
            {one}%
          </button>
        ))}
      </div>
      <Halves pool={pool} usd={usd} />
      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <SlideToConfirm label={pct > 0 ? "Slide to take out" : "Pick how much"} side="sell" ready={pct > 0} busy={false} onConfirm={drawnOnly} />
        </div>
      </div>
      <span className="sr-only">
        {half.coin} and {half.pair}
      </span>
    </ChartSheet>
  );
}

/** What an amount in the pool is of each coin. */
export function Halves({ pool, usd }: { pool: Pool; usd: number }) {
  const half = halvesOf(pool, usd);
  return (
    <div className={p.halves} style={{ marginTop: 0 }}>
      <div className={p.half}>
        <CoinArt coin={pool.coin} size={32} />
        <span>
          <b>{usdFull(half.usd)}</b>
          <small>{half.coin}</small>
        </span>
      </div>
      <div className={p.half}>
        <PairCoinArt coin={pool.pair} size={32} />
        <span>
          <b>{usdFull(half.usd)}</b>
          <small>{half.pair}</small>
        </span>
      </div>
    </div>
  );
}
