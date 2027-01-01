"use client";

// Putting money in a pool, and taking it out.
//
// ADD is Swap's keypad with a plus between the two coins. Founder, 2026-08-17:
// "the two token inputs side by side with a plus sign in the middle", "a
// bubble/rounded background around those three metrics", "make the fee tier text
// more legible", "get everything on one screen without scrolling". A pool takes
// the same value of both, so each side says its half of the amount typed, and what
// pays for it: what is held of it, and a swap for the rest (payWith.ts has the
// founder's words). A tap on a side picks something else to pay for it with.
//
// TAKE OUT is a drawer: how much of it, by the order drawers' bar, what comes
// back of each coin, and the slide.

import { useMemo, useState } from "react";
import { CirclePlus, Delete, Plus } from "lucide-react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdCompact, usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountLabel, amountOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { DEX_LP_FEE_BPS } from "@/lib/launchpad/fees";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { STEP_WORDS, pairOf, type PoolEngine } from "./engine";
import { CoinArt, DASH, Facts, Foot, KEYS, MOST_USD, NativeArt, OtherArt, PickSide, SideCard, aprText, coinsText, shareText, sideKey, type PickRow } from "./parts";
import { CASH, firstPay, foreseen, nativeWorth, payMost, payPlan, type PayPart, type PayPlan, type PayWith, type Purse } from "./payWith";
import { foresee, outOf, plain } from "./poolMath";
import type { InHand, PoolStep } from "./poolMoney";
import p from "./pools.module.css";
import { HOMES, otherOf, type Pool, type PoolCoin } from "./types";

const TAKE = [25, 50, 75, 100] as const;

export const lpFeeText = `${(DEX_LP_FEE_BPS / 100).toFixed(2)}%`;

/** What pays for a side, in a few words: "From GOAT", "GOAT + cash". */
const fromText = (parts: readonly PayPart[], first: string, named: (key: string) => string) =>
  parts.length > 1 ? parts.map((one) => named(one.from)).join(" + ") : `From ${named(parts[0]?.from ?? first)}`;

export function AddPad({ pool, coins, engine, onClose }: { pool: Pool; coins: readonly PoolCoin[]; engine: PoolEngine; onClose: () => void }) {
  const typing = useTyping("", { most: MOST_USD });
  const [share, setShare] = useState<number | null>(null);
  const [picking, setPicking] = useState<"coin" | "native" | null>(null);
  const [picked, setPicked] = useState<PayWith | null>(null);
  const [step, setStep] = useState<PoolStep | null>(null);
  // What a try that stopped on its way left: the next one takes it from there, however
  // far behind the wallet's figures are. Another amount is another deposit.
  const [inHand, setInHand] = useState<InHand | null>(null);
  const { coin } = pool;
  const { native, decimals, coinDecimals } = HOMES[coin.home];
  const purse = useMemo<Purse>(
    () => ({
      cashUsd: engine.cashUsd ?? 0,
      heldUsd: { ...Object.fromEntries(coins.map((one) => [one.key, one.heldUsd ?? 0])), [coin.key]: coin.heldUsd ?? 0 },
    }),
    [engine.cashUsd, coins, coin.key, coin.heldUsd]
  );
  const pay = picked ?? firstPay(coin.key, purse);
  const usd = amountOf(typing.text);
  const plan: PayPlan = inHand
    ? { coin: [{ from: inHand.coin > 0n ? coin.key : CASH, usd: usd / 2 }], native: [{ from: CASH, usd: usd / 2 }], short: false, swaps: inHand.swaps }
    : payPlan(usd, coin.key, purse, pay);
  const most = payMost(coin.key, purse, pay);
  const other = (key: string) => coins.find((one) => one.key === key);
  const seen = inHand
    ? foresee(pool.sides, inHand.native, inHand.coin, inHand.swaps)
    : usd > 0 && !plan.short
      ? foreseen(plan, pool, (key) => (other(key) ?? coin).feeBps, engine.kept)
      : null;
  // What each side comes to: as it would go in, or half of what is typed.
  const half = seen ? nativeWorth(pool, seen.native) : usd / 2;
  const count = {
    coin: seen ? plain(seen.coin, coinDecimals) : half / (coin.priceUsd || Infinity),
    native: seen ? plain(seen.native, decimals) : half / (pool.nativeUsd || Infinity),
  };
  const part = seen ? (Number(seen.shares) / Number(seen.pool.shares + seen.shares)) * 100 : pool.usd === null ? 0 : (usd / (pool.usd + usd)) * 100;
  const swaps = usd > 0 ? plan.swaps : pay.coin !== coin.key || pay.native !== CASH;
  const gate = engine.gate("add");
  const known = engine.cashUsd !== null && pool.nativeUsd !== null;
  const none = seen !== null && seen.shares <= 0n;
  const ready = !gate && known && usd > 0 && !plan.short && !none;
  const label = step
    ? STEP_WORDS[step]
    : gate
      ? gate.label
      : !known
        ? "Loading\u2026"
        : usd <= 0
          ? "Enter an amount"
          : plan.short
            ? "Not enough funds"
            : none
              ? "Enter a larger amount"
              : swaps
                ? "Slide to swap and add"
                : "Slide to add";
  const named = (key: string) => (key === CASH ? "cash" : (other(key) ?? coin).ticker);
  const goes = usd > 0 ? `${coinsText(count.coin)} ${coin.ticker} + ${coinsText(count.native)} ${native}` : "\u00a0";

  const add = async () => {
    setStep(plan.swaps ? "swapping" : "adding");
    const end = await engine.add(plan, setStep, inHand);
    toast(end.message);
    if (end.ok) {
      onClose();
      return;
    }
    setStep(null);
    setInHand(end.inHand ?? null);
    // What was swapped is theirs now, and pays for its own side.
    if (end.swapped) setPicked({ coin: coin.key, native: CASH });
  };
  const anew = (share: number | null) => {
    setShare(share);
    setInHand(null);
  };

  const own = picking === "coin" ? coin.key : CASH;
  const asset = picking === "coin" ? coin.ticker : native;
  const rows = useMemo<readonly PickRow[]>(() => {
    const all: { row: PickRow; held: number }[] = [
      ...(purse.heldUsd[coin.key] > 0 ? [coin] : []),
      ...coins.filter((one) => one.key !== coin.key && purse.heldUsd[one.key] > 0),
    ].map((one) => ({ held: purse.heldUsd[one.key], row: { side: { kind: "coin", coin: one }, under: "", figure: "" } }));
    all.push({ held: purse.cashUsd, row: { side: { kind: "cash" }, under: "", figure: "" } });
    // The side's own coin first, cash next, then the most held.
    const place = ({ row }: (typeof all)[number]) => (sideKey(row.side) === own ? 0 : row.side.kind === "cash" ? 1 : 2);
    return all
      .sort((x, y) => place(x) - place(y) || y.held - x.held)
      .map(({ row, held }) => ({ ...row, under: sideKey(row.side) === own ? "Already yours" : `Swapped for ${asset}`, figure: usdFull(held) }));
  }, [purse, coins, coin, own, asset]);

  return (
    <div className={t.pad} role="dialog" aria-modal="true" aria-label={`Add to ${pairOf(pool)}`}>
      <button type="button" className={t.padGrab} aria-label="Close" onClick={onClose} />
      <div className={cn(p.duo, p.duoTop)}>
        <SideCard
          says={fromText(plan.coin, pay.coin, named)}
          swaps={usd > 0 ? plan.coin.some((one) => one.from !== coin.key) : pay.coin !== coin.key}
          art={<CoinArt coin={coin} size={36} />}
          name={coin.ticker}
          under={usdFull(half)}
          disabled={step !== null}
          onPick={() => setPicking("coin")}
        />
        <SideCard
          says={fromText(plan.native, pay.native, named)}
          swaps={usd > 0 ? plan.native.some((one) => one.from !== CASH) : pay.native !== CASH}
          art={<NativeArt home={coin.home} size={36} />}
          name={native}
          under={usdFull(half)}
          disabled={step !== null}
          onPick={() => setPicking("native")}
        />
        <span className={p.join} aria-hidden="true">
          <Plus size={19} strokeWidth={2.8} />
        </span>
      </div>
      <div className={t.padAmountArea} style={{ minHeight: 98 }}>
        <PadAmount figure={amountLabel(typing.text)} typing={typing} className={usd > 0 || typing.text !== "" ? t.padAmountOn : null} disabled={step !== null} />
        <div className={cn(t.padTpsl, t.padLimit)} style={{ marginTop: 10 }} aria-live="polite">
          {goes}
        </div>
      </div>
      <Facts
        className={p.addFacts}
        facts={[
          { name: "Share of pool", value: shareText(part) },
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
            disabled={most <= 0 || step !== null}
            onClick={() => {
              typing.write(textOf((most * pct) / 100, MOST_USD));
              anew(pct);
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
            style={{ height: "clamp(40px, 7.1dvh, 58px)" }}
            aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
            disabled={step !== null}
            onClick={() => {
              typing.press(key);
              anew(null);
            }}
          >
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>
      <div className={t.padAvail}>
        <span>{known ? usdFull(most) : DASH} available</span>
        <button type="button" className={t.padAvailAdd} aria-label="Add funds" onClick={engine.deposit}>
          <CirclePlus size={16} strokeWidth={2} />
        </button>
      </div>
      <div className={t.padFoot}>
        <Foot gate={gate}>
          <SlideToConfirm label={label} side="buy" ready={ready} busy={step !== null} onConfirm={() => void add()} onBlockedTap={gate?.notice ? () => toast(gate.notice ?? "") : undefined} />
        </Foot>
      </div>
      {picking ? (
        <div className={p.overPad}>
          <PickSide
            title={`Pay for ${asset} with`}
            rows={rows}
            onPick={(one) => {
              setPicked({ ...pay, [picking]: sideKey(one) });
              anew(null);
            }}
            onClose={() => setPicking(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

export function TakeOutSheet({ pool, engine, onClose }: { pool: Pool; engine: PoolEngine; onClose: () => void }) {
  const [pct, setPct] = useState(50);
  const [step, setStep] = useState<PoolStep | null>(null);
  const mine = pool.mine ?? 0n;
  const shares = (mine * BigInt(pct)) / 100n;
  const gate = engine.gate("out");
  const label = step ? STEP_WORDS[step] : gate ? gate.label : pct > 0 ? "Slide to take out" : "Pick how much";
  const takeOut = async () => {
    setStep("taking");
    const end = await engine.takeOut(pct, setStep);
    toast(end.message);
    if (end.ok) onClose();
    else setStep(null);
  };
  const pick = (to: number) => {
    if (step === null) setPct(to);
  };
  return (
    <ChartSheet title="Take out" onClose={onClose} wide>
      <div className={p.outFigure}>{pool.mineUsd === null ? DASH : usdFull((pool.mineUsd * pct) / 100)}</div>
      <div className={s.orderSlide}>
        <SlideBar label="How much of it" count={101} index={pct} onChange={pick} valueText={`${pct}%`} ticks={[25, 50, 75]} tone="down" />
        <span className={s.orderPct}>
          <span className={s.orderPctNumber}>{pct}%</span>
        </span>
      </div>
      <div className={p.outShares}>
        {TAKE.map((one) => (
          <button key={one} type="button" className={cn(p.outShare, pct === one && p.outShareOn)} aria-pressed={pct === one} onClick={() => pick(one)}>
            {one}%
          </button>
        ))}
      </div>
      <Halves pool={pool} shares={shares} />
      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <Foot gate={gate}>
            <SlideToConfirm
              label={label}
              side="sell"
              ready={!gate && shares > 0n}
              busy={step !== null}
              onConfirm={() => void takeOut()}
              onBlockedTap={gate?.notice ? () => toast(gate.notice ?? "") : undefined}
            />
          </Foot>
        </div>
      </div>
    </ChartSheet>
  );
}

/** What shares of the pool are of each coin. */
export function Halves({ pool, shares }: { pool: Pool; shares: bigint }) {
  const { ticker, decimals, perToken } = otherOf(pool.coin.home, pool.sides);
  const out = outOf(pool.sides, shares);
  const each = nativeWorth(pool, out.native);
  const usd = pool.nativeUsd === null ? DASH : each < 100_000 ? usdFull(each) : usdCompact(each, 2);
  return (
    <div className={p.halves} style={{ marginTop: 0 }}>
      <div className={p.half}>
        <CoinArt coin={pool.coin} size={32} />
        <span>
          <b>{usd}</b>
          <small>
            {coinsText(plain(out.coin, HOMES[pool.coin.home].coinDecimals))} {pool.coin.ticker}
          </small>
        </span>
      </div>
      <div className={p.half}>
        <OtherArt pool={pool} size={32} />
        <span>
          <b>{usd}</b>
          <small>
            {coinsText(plain(out.native, decimals) * perToken)} {ticker}
          </small>
        </span>
      </div>
    </div>
  );
}
