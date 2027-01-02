"use client";

// Swap: cash for one of Sigma's coins or a company's stock, either of them for cash, or
// one coin for another.
//
// The two side by side with the arrow that turns them round, the amount in dollars,
// four shares of what is held, and the slide. Founder, 2026-08-17, of the pool's own
// form: "the two token inputs side by side with a plus sign in the middle". A tap on
// the amount brings the same thing up as THE BUY SCREEN'S DRAWER, with its keys, over
// the whole page (founder, 2026-12-26: "the drawer can open to cover all the tokens if
// needed").
//
// Cash is SOL or ETH, by the network of the coin on the other side, and it is only ever
// drawn as dollars. Two coins trade with each other on one network, so a coin of the
// other one turns the first into cash, and so does a stock, which trades for the reader's
// dollars alone (stockSwap.ts). It ends as a buy or a sell does (AfterSwap.tsx).

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, CirclePlus, Delete } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { MAX_ORDER_USD, SHARES, amountLabel, amountOf, dollars, shareOf, textOf } from "@/components/token/phone/phoneTradeMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { ReadAgain } from "@/components/token/phone/TabParts";
import type { TradeDone } from "@/components/token/phone/usePhoneTrade";
import { EmptyList } from "@/components/ui/EmptyList";
import { STOCKS_NOT_HERE } from "@/lib/stocks/region";
import { useStocksHere } from "@/lib/stocks/useStocksHere";
import { TRADE_MIN_USD, tooLittle } from "@/lib/trading/minimum";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import type { SwapEngine } from "./engine";
import { FindSide } from "./FindSide";
import { once, useRunning } from "./oneAtATime";
import { DASH, Foot, KEYS, MOST_USD, PickSide, SideArt, SideCard, coinsText, sideKey, sidePrice, sideTicker, type Side } from "./parts";
import { coinsFor } from "./payWith";
import { plain, priced, roomOf, swapOf, units, withHeld } from "./poolMath";
import p from "./pools.module.css";
import { sampleSwap } from "./sampleEngine";
import type { SwapAsk, SwapPair } from "./swapMoney";
import { HOMES, isNamed, placeOf, type PoolCoin } from "./types";
import { useSides, type PoolMarket } from "./usePools";
import { useSwapStocks } from "./useSwapStocks";

/** The reader's wallet, with everything it trades by. */
const realSwap = warmableLazy(() => import("./RealEngine"), (m) => m.RealSwap);
const afterSwap = warmableLazy(() => import("./AfterSwap"), (m) => m.AfterSwap);
/** Until that is here. */
const LOADING: SwapEngine = {
  cashUsd: null,
  kept: 0n,
  gate: { label: "Loading\u2026" },
  deposit: () => {},
  swap: async () => ({ ok: false, message: "Nothing was swapped. Try again in a moment." }),
};
const LOAD_AGAIN_MS = 4_000;

function useRealSwap(): boolean {
  const [here, setHere] = useState(realSwap.isWarm);
  useEffect(() => {
    if (here) return;
    let timer = 0;
    let live = true;
    const load = () =>
      void realSwap.warm().then(() => {
        if (!live) return;
        if (realSwap.isWarm()) setHere(true);
        else timer = window.setTimeout(load, LOAD_AGAIN_MS);
      });
    load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [here]);
  return here;
}

const CASH: Side = { kind: "cash" };
const coinSide = (coin: PoolCoin | undefined): Side | null => (coin ? { kind: "coin", coin } : null);
const coinIn = (side: Side | null) => (side?.kind === "coin" ? side.coin : null);

/** Null for a side whose coin has not come yet. */
interface Pair {
  from: Side | null;
  to: Side | null;
}

/** More rows than this are looked through by name. */
const LONG = 8;

/** What it opens on: the coins the address names, or cash for the first of them all. */
function firstPair({ coins, waiting }: PoolMarket, stocks: readonly PoolCoin[], from: string | null, to: string | null): Pair {
  const named = (name: string | null) => (name === null ? undefined : [...coins, ...stocks].find((one) => isNamed(one, name)));
  const gives = named(from);
  const gets = named(to);
  if (waiting && ((from !== null && !gives) || (to !== null && !gets))) return { from: from === null ? CASH : coinSide(gives), to: coinSide(gets) };
  if (gives && gives !== gets && (!gets || placeOf(gets) === placeOf(gives))) return { from: coinSide(gives), to: coinSide(gets) ?? CASH };
  return { from: CASH, to: coinSide(gets ?? coins.find((one) => one.sample && one.ticker === "GOAT") ?? coins[0] ?? (waiting ? undefined : stocks.find((one) => one.priceUsd !== null))) };
}

const endWords = ({ from, to, usd }: SwapAsk) => `Swapped ${usdFull(usd)}${from ? ` of ${from.ticker}` : ""} for ${to?.ticker ?? "cash"}`;

export interface SwapProps {
  market: PoolMarket;
  /** What the address names for each side. */
  from: string | null;
  to: string | null;
  /** Another tab is open: it stays as it is until the reader is back. */
  hidden: boolean;
  /** The samples alone are swapped (the preview page). */
  samples?: boolean;
}

const NO_STOCKS: readonly PoolCoin[] = [];

export function Swap({ market, from: firstFrom, to: firstTo, hidden, samples = false }: SwapProps) {
  const demo = useDemoMode();
  const [picked, setPicked] = useState<Pair | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [pad, setPad] = useState(false);
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const [end, setEnd] = useState<{ coin: PoolCoin; done: TradeDone } | null>(null);
  const busy = useRunning("swap");
  const { coins, pools, prices, sample, practice } = market;
  const listed = useSwapStocks(!hidden && !samples, sample.held);
  const stocks = samples ? NO_STOCKS : listed;
  const here = useStocksHere();

  // Both are looked up on every draw, so they are always as last read.
  const { from, to } = useMemo<Pair>(() => {
    if (!picked) return firstPair(market, stocks, firstFrom, firstTo);
    const now = (side: Side | null) => (side?.kind === "coin" ? coinSide([...coins, ...stocks].find((one) => one.key === side.coin.key) ?? side.coin) : side);
    return { from: now(picked.from), to: now(picked.to) };
  }, [picked, market, coins, stocks, firstFrom, firstTo]);
  // What it opened on stays, whatever the list puts first later on.
  if (!picked && !market.waiting && to) setPicked({ from, to });
  const main = coinIn(to) ?? coinIn(from);
  // A stock trades for the reader's dollars, and a dollar is one.
  const nativeUsd = main && (main.stock ? 1 : (pools.find((one) => one.coin.key === main.key)?.nativeUsd ?? prices[main.home]));
  const fromRead = useSides(coinIn(from), market, !hidden);
  const toRead = useSides(coinIn(to), market, !hidden);
  // The list leaves out what is paired with anything but SOL or ETH. One that was picked
  // before its pool could be read may turn out to be.
  const apart = fromRead?.against ? coinIn(from) : toRead?.against ? coinIn(to) : null;
  const fromSides = apart ? null : fromRead;
  const toSides = apart ? null : toRead;
  const fromCoin = useMemo(() => priced(coinIn(from), fromSides, nativeUsd), [from, fromSides, nativeUsd]);
  const toCoin = useMemo(() => priced(coinIn(to), toSides, nativeUsd), [to, toSides, nativeUsd]);
  // With the Demo switch on no real stock is traded, here as on its own page.
  const pretends = (coin: PoolCoin) => coin.sample || practice || (demo && coin.stock !== undefined);
  const pretend = main !== null && pretends(main);
  const real = useRealSwap();
  // It comes in around all that is drawn here, which starts over with it. So it waits for a
  // list that is open: somebody may be typing in it.
  const [live, setLive] = useState(false);
  if (real && main && !picking && !live) setLive(true);

  const most = from?.kind === "cash" ? MAX_ORDER_USD : MOST_USD;
  const typing = useTyping("", { most });
  const { write } = typing;
  const usd = amountOf(typing.text);
  const typed = usd > 0;
  useEffect(() => {
    if (typed) void afterSwap.warm();
  }, [typed]);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const swap = async (engine: SwapEngine, ask: SwapAsk) => {
    const end = await once("swap", () => engine.swap(ask));
    // Said wherever the reader has gone meanwhile: the swap went on.
    if (!alive.current || !end.ok) {
      const says = end.ok ? endWords(ask) : end.message;
      if (says) toast(says);
    }
    if (end.ok || end.sent) {
      setPad(false);
      setShare(null);
      write("");
      if (end.ok) setEnd(end);
    } else if (end.cashUsd !== undefined) {
      // The first coin is cash by now, and that is what is left to swap.
      setPicked({ from: CASH, to });
      setShare(null);
      write(textOf(end.cashUsd, MAX_ORDER_USD));
    }
  };

  // The press on the bar that opens the pad ends over one of its keys, and Chrome
  // would press that one too: a tap counts there only where it began there.
  const began = useRef(false);
  const openPad = useCallback(() => {
    began.current = false;
    // What is typed already is picked out: the next key takes its place.
    if (typing.text !== "" && !typing.picked) typing.tap();
    setPad(true);
  }, [typing]);
  const closePad = useCallback(() => {
    if (typing.picked) typing.tap();
    setPad(false);
  }, [typing]);
  // A pull down on the grabber closes it, as on the buy screen.
  const pull = useRef<number | null>(null);
  // Escape steps back one thing at a time, as on a coin's own page.
  useEffect(() => {
    if (!pad && !end) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (end) setEnd(null);
      else closePad();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pad, end, closePad]);

  const onSides = (next: Pair) => {
    setPicked(next);
    setShare(null);
  };
  const pick = (side: Side) => {
    const other = picking === "from" ? to : from;
    // The other side's own: the two change places.
    if (other && sideKey(side) === sideKey(other)) {
      onSides({ from: to, to: from });
      return;
    }
    const coin = coinIn(side);
    const facing = coinIn(other);
    const beside = coin && facing && placeOf(coin) !== placeOf(facing) ? CASH : other;
    onSides(picking === "from" ? { from: side, to: beside } : { from: beside, to: side });
  };

  if (coins.length + stocks.length === 0 && !market.waiting) {
    if (hidden) return null;
    return market.failed ? <ReadAgain onAgain={market.reload} /> : <EmptyList words="No coins yet" />;
  }

  const face = (engine: SwapEngine) => {
    const gives = fromCoin && engine.heldUsd !== undefined ? withHeld(fromCoin, engine.heldUsd) : fromCoin;
    const held = gives ? gives.heldUsd : from ? engine.cashUsd : null;
    const decimals = main ? HOMES[main.home].decimals : 0;
    const amount = gives
      ? share !== null
        ? ((gives.held ?? 0n) * BigInt(share)) / 100n
        : coinsFor(gives, usd)
      : nativeUsd
        ? units(usd / nativeUsd, decimals)
        : 0n;
    const got = typed && nativeUsd && (!fromCoin || fromSides) && (!toCoin || toSides) ? swapOf(fromCoin && fromSides, toCoin && toSides, amount, fromCoin && toCoin ? engine.kept : 0n) : null;
    const gets = got === null || !nativeUsd || !main ? "\u00a0" : toCoin ? `${coinsText(plain(got, HOMES[main.home].coinDecimals))} ${toCoin.ticker}` : usdFull(plain(got, decimals) * nativeUsd);
    // A share of a coin is that much of it, whatever its price does meanwhile.
    const short = held !== null && usd > (fromCoin ? (share === null ? held * 1.0005 : Infinity) : held);
    // No more of a coin is sold than buys what the other one's curve has left.
    const room = fromCoin && fromSides && toCoin && toSides && nativeUsd ? roomOf(toSides) : null;
    const over = room !== null && swapOf(fromSides, null, amount) - engine.kept > room;
    const small = tooLittle(usd, fromCoin !== null && (share === 100 || (held !== null && held - usd < 0.01)));
    const away = toCoin?.stock !== undefined && !here;
    const gate = away
      ? { label: STOCKS_NOT_HERE }
      : apart
        ? { label: `Can't swap ${apart.ticker} right now` }
        : fromCoin && engine.oneWay
          ? { label: `Can't sell ${fromCoin.ticker} right now` }
          : engine.gate;
    const pair: SwapPair | null = fromCoin ? { from: fromCoin, to: toCoin } : toCoin ? { from: null, to: toCoin } : null;
    const ask = pair && nativeUsd && held !== null ? { ...pair, amount, usd, share, nativeUsd, kept: engine.kept } : null;
    const ready = !busy && !gate && ask !== null && typed && !short && !over && !small && got !== 0n;
    const label = busy
      ? "Swapping\u2026"
      : gate
        ? gate.label
        : !ask
          ? "Loading\u2026"
          : !typed
            ? "Enter an amount"
            : short
              ? `Not enough ${sideTicker(from ?? CASH)}`
              : over
                ? `Only ${usdFull(plain(room, decimals) * (nativeUsd ?? 0))} of ${toCoin?.ticker} left`
                : small
                  ? `${dollars(TRADE_MIN_USD)} minimum`
                  : got === 0n
                    ? "Enter a larger amount"
                    : "Slide to swap";

    const card = (which: "from" | "to", side: Side | null, coin: PoolCoin | null) => {
      const now = coin ? coinSide(coin) : side;
      return (
        <SideCard
          says={which === "from" ? "You swap" : "You get"}
          art={<SideArt side={side} size={36} />}
          name={now ? sideTicker(now) : "\u00a0"}
          under={now ? sidePrice(now) : "\u00a0"}
          disabled={busy || coins.length + stocks.length === 0}
          onPick={() => setPicking(which)}
        />
      );
    };
    const sides = (inPad: boolean) => (
      <div className={cn(p.duo, inPad && p.duoTop)}>
        {card("from", from, fromCoin)}
        {card("to", to, toCoin)}
        <button type="button" className={p.join} aria-label="Turn the swap round" disabled={busy || !from || !to} onClick={() => onSides({ from: to, to: from })}>
          <ArrowRight size={18} strokeWidth={2.6} />
        </button>
      </div>
    );
    const on = typed || typing.text !== "";
    const brings = (
      <div className={cn(t.padTpsl, t.padLimit)} style={{ marginTop: 10 }} aria-live="polite">
        {gets}
      </div>
    );
    const shares = (
      <div className={t.padShares}>
        {SHARES.map((pct) => (
          <button
            key={pct}
            type="button"
            className={cn(t.padShare, share === pct && t.padShareOn)}
            aria-pressed={share === pct}
            disabled={!held || busy}
            onClick={() => {
              write(textOf(shareOf(held, pct) ?? 0, most));
              setShare(pct);
            }}
          >
            {pct}%
          </button>
        ))}
      </div>
    );
    const available = (
      <div className={t.padAvail}>
        <span>{held === null ? DASH : usdFull(held)} available</span>
        {from?.kind === "cash" ? (
          <button type="button" className={t.padAvailAdd} aria-label="Add funds" onClick={engine.deposit}>
            <CirclePlus size={16} strokeWidth={2} />
          </button>
        ) : null}
      </div>
    );
    const slide = (
      <Foot gate={gate}>
        <SlideToConfirm
          label={label}
          side="buy"
          blue
          ready={ready}
          busy={busy}
          onConfirm={() => void (ask && swap(engine, ask))}
          onBlockedTap={gate?.notice ? () => toast(gate.notice ?? "") : pad ? undefined : openPad}
        />
      </Foot>
    );
    const heldOf = (side: Side) => (side.kind === "cash" ? engine.cashUsd : side.coin.heldUsd) ?? 0;
    // What is held of it, or what one costs. Cash has no price of its own.
    const figureOf = (side: Side) => (side.kind === "cash" ? (engine.cashUsd === null ? "" : usdFull(engine.cashUsd)) : heldOf(side) > 0 ? usdFull(heldOf(side)) : sidePrice(side));
    // Under a cent is nothing; a coin whose worth has not come yet is not under one.
    const has = (side: Side) => side.kind === "cash" || ((side.coin.held ?? 0n) > 0n && (side.coin.heldUsd ?? 1) >= 0.01);
    const all: Side[] = [CASH, ...[...coins, ...stocks].map((coin): Side => ({ kind: "coin", coin }))];
    const rows = picking === "from" ? all.filter(has).sort((a, b) => heldOf(b) - heldOf(a)) : all;
    const Picker = rows.length > LONG ? FindSide : PickSide;

    return (
      <div className={p.swap} style={hidden ? { display: "none" } : undefined}>
        {sides(false)}
        <div className={t.padAmountArea} data-rest>
          <button
            type="button"
            className={cn(t.padAmount, on && t.padAmountOn, amountLabel(typing.text).length > 9 && t.padAmountLong)}
            aria-haspopup="dialog"
            aria-label={`${amountLabel(typing.text)}, change the amount`}
            disabled={busy}
            onClick={openPad}
          >
            {amountLabel(typing.text)}
          </button>
          {brings}
        </div>
        {shares}
        {available}
        <div className={cn(p.foot, away && p.sentenceSlide)}>{slide}</div>
        {pad
          ? createPortal(
              <div
                className={t.pad}
                role="dialog"
                aria-modal="true"
                aria-label="Swap"
                onPointerDownCapture={() => {
                  began.current = true;
                }}
                onClickCapture={(e) => {
                  if (!began.current && e.detail > 0) e.stopPropagation();
                }}
              >
                <button
                  type="button"
                  className={t.padGrab}
                  aria-label="Close"
                  onClick={closePad}
                  onPointerDown={(e: ReactPointerEvent) => {
                    pull.current = e.clientY;
                  }}
                  onPointerUp={(e: ReactPointerEvent) => {
                    const was = pull.current;
                    pull.current = null;
                    if (was !== null && e.clientY - was > 64) closePad();
                  }}
                />
                {sides(true)}
                <div className={t.padAmountArea}>
                  <PadAmount figure={amountLabel(typing.text)} typing={typing} className={on ? t.padAmountOn : null} disabled={busy} />
                  {brings}
                </div>
                {shares}
                <div className={t.padKeys}>
                  {KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={t.padKey}
                      aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
                      disabled={busy}
                      onClick={() => {
                        typing.press(key);
                        setShare(null);
                      }}
                    >
                      {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
                    </button>
                  ))}
                </div>
                {available}
                <div className={cn(t.padFoot, away && p.sentenceSlide)}>{slide}</div>
                <ScrollLock />
              </div>,
              document.body
            )
          : null}
        {picking
          ? createPortal(
              <div className={p.overPad}>
                <Picker
                  title={picking === "from" ? "You swap" : "You get"}
                  rows={rows.map((side) => ({
                    side,
                    under: side.kind === "cash" ? "Dollars" : side.coin.name,
                    figure: figureOf(side),
                  }))}
                  onPick={pick}
                  onClose={() => setPicking(null)}
                />
              </div>,
              document.body
            )
          : null}
      </div>
    );
  };

  const drawn = (live: SwapEngine) => face(pretend ? { ...sampleSwap(sample, pools, (coin) => (coin.key === fromCoin?.key ? fromSides : toSides)), oneWay: live.oneWay } : live);
  const ended = end && { ...end, coin: [toCoin, fromCoin, ...coins, ...stocks].find((one) => one?.key === end.coin.key) ?? end.coin };
  return (
    <>
      {live && main ? (
        <realSwap.Component coin={main} buys={toCoin !== null} nativeUsd={nativeUsd}>
          {drawn}
        </realSwap.Component>
      ) : (
        drawn(LOADING)
      )}
      {ended ? <afterSwap.Component {...ended} practice={pretends(ended.coin)} onClose={() => setEnd(null)} /> : null}
    </>
  );
}
