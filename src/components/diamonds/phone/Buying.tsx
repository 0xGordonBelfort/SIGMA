"use client";

// Buying an NFT, as a token is bought (founder, 2026-12-27: "The nft buying button row and
// process should look exact as the token trading process with the buy button and the
// lightning drawer", and with the lightning off, "typing in the USD amount, slide to
// purchase, successful animation afterwards"). So this is the token page's row, its Quick
// trades drawer and its dollar screen; its celebration is Bought.tsx. An NFT adds:
//
//   how many     a slider over the shares, where a perps trade has its leverage: "a slider
//                that reaches up to 50 NFTs before purchase". It writes the dollars, and
//                dollars that are typed move it. One of its kind has no slider: its price
//                is typed already.
//   the bolt     lit, Buy takes one from the floor at once ("Quick buy snatched one from
//                the floor"), and so does an amount in the drawer: here it is the most
//                that one may cost.
//   the pop-up   over the drawer, for an amount that does not cover one.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronDown, Delete, Zap } from "lucide-react";
import { DASH, KEYS, MOST_USD } from "@/components/pools/phone/parts";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountLabel, amountOf, dollars, shareOf, textOf, type Key } from "@/components/token/phone/phoneTradeMath";
import { QuickDrawer, QuickLine } from "@/components/token/phone/QuickTrades";
import { stoppedBy, useQuickTap, type QuickTap } from "@/components/token/phone/quickTap";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { costOf, marksFor, piecesFor, quickAmounts, typedPrice } from "./buyMath";
import { AddFunds, Slide } from "./Confirm";
import type { Money } from "./desk";
import m from "./market.module.css";

/** The founder's words, 2026-12-27. */
export const TOO_DEAR = "The current price of this NFT exceeds the allowed quick buy dollar amount. Please adjust.";
const TOO_DEAR_MS = 6_000;

export interface ForSale {
  /** What it is called, and what stands under that and under its price. */
  name: string;
  sub: string;
  beside: ReactNode;
  /** 48 px. */
  art: ReactNode;
  /** What one costs, with everything in it. Null until it is known. */
  each: number | null;
  /** What each one costs, the cheapest first, where they are not all at `each`. */
  prices?: readonly number[];
  /** What the network takes for each one after the first, which is kept back already. */
  extra?: number;
  /** As many as can be had at once: 1 for one of its kind. */
  most: number;
  money: Money;
  /** True when it went through. `next` hears of each piece where they are bought one by
   *  one, and says whether to go on. */
  buy: (count: number, next: (n: number) => boolean) => Promise<boolean>;
  /** A limit order in a few words, where the screen sets how many it is for; and a sell of
   *  the reader's own, whose `money` is what those come to. */
  limit?: string;
  side?: "buy" | "sell";
  /** How many it opens with. */
  start?: number;
}

export type BuyWay = "pad" | "quick";

/** One bought at one tap. */
export interface QuickOne extends QuickTap<number> {
  /** Moves each time an amount did not cover one: the pop-up is up while it is not 0. */
  tooDear: number;
}

/** One of them for the bolt's amount, or for one in its drawer: the row and the drawer
 *  share it. `show` opens the drawer, where the amount can be set higher, or closes it. */
export function useQuickOne(what: ForSale, show: (way: BuyWay | null) => void): QuickOne {
  const [tooDear, setTooDear] = useState(0);
  useEffect(() => {
    if (tooDear === 0) return;
    const id = window.setTimeout(() => setTooDear(0), TOO_DEAR_MS);
    return () => window.clearTimeout(id);
  }, [tooDear]);
  const { busy, tap } = useQuickTap<number>(async (amount) => {
    const { each, prices, most, money, buy } = what;
    if (stoppedBy(money.gate)) return;
    if (each === null || money.cashUsd === null) {
      toast("Loading\u2026");
      return;
    }
    if (most < 1) {
      toast("There are none left");
      return;
    }
    if (piecesFor(amount, each, 1, prices) < 1) {
      setTooDear((was) => was + 1);
      show("quick");
      return;
    }
    setTooDear(0);
    if (coveredBy(money.cashUsd, what) < 1) {
      toast("Not enough funds");
      return;
    }
    if (await buy(1, () => true)) show(null);
  });
  return { busy, tap, tooDear };
}

/** Buy, and the lightning bolt that says which way it goes. */
export function BuyRow({ one, onOpen }: { one: QuickOne; onOpen: (way: BuyWay) => void }) {
  const quick = useQuickBuy();
  const busy = one.busy !== null;
  return (
    <>
      <button
        type="button"
        className={s.buy}
        aria-label={quick.on && !busy ? `Buy one for up to ${dollars(quick.amountUsd)}` : undefined}
        aria-busy={busy}
        onClick={() => (quick.on ? one.tap(quick.amountUsd) : onOpen("pad"))}
      >
        {busy ? "Buying\u2026" : "Buy"}
      </button>
      <button
        type="button"
        className={cn(s.bolt, quick.on && t.boltOn)}
        aria-label="Quick trades"
        aria-pressed={quick.on}
        onClick={() => {
          if (!quick.on) writeQuickBuy({ ...quick, on: true });
          onOpen("quick");
        }}
      >
        <Zap size={20} strokeWidth={0} fill="currentColor" />
      </button>
    </>
  );
}

/** `one` is the page's own, for the drawer. A limit order has the dollar screen alone. */
export function Buying({ way, what, one, onClose }: { way: BuyWay; what: ForSale; one?: QuickOne; onClose: () => void }) {
  return way === "quick" && one ? <QuickBuy what={what} one={one} onClose={onClose} /> : <BuyPad what={what} onClose={onClose} />;
}

/** As many as the cash covers, the network's own cost with them. */
const coveredBy = (cash: number | null, { each, prices, extra = 0, most }: ForSale): number =>
  cash === null || each === null
    ? 0
    : each + extra > 0
      ? piecesFor(
          cash + extra,
          each + extra,
          most,
          prices?.map((usd) => usd + extra)
        )
      : most;

/** Whether what it was asked of is still on the screen. */
function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

/** A purchase on its way, and which piece it is at. */
interface Going {
  /** 0 where they come all at once. */
  at: number;
  of: number;
}

function BuyPad({ what, onClose }: { what: ForSale; onClose: () => void }) {
  const { name, sub, beside, art, each, prices, most, money, buy, limit, side = "buy", start = null } = what;
  const cash = money.cashUsd;
  const typing = useTyping("", { most: MOST_USD });
  // How many, where the slider has said so: the dollars then follow the price. One of its
  // kind is picked from the start.
  const [picked, setPicked] = useState<number | null>(most === 1 ? 1 : start);
  const [share, setShare] = useState<number | null>(null);
  const [going, setGoing] = useState<Going | null>(null);
  const alive = useAlive();
  const busy = going !== null;

  const free = each === 0;
  const set = picked === null ? null : Math.min(picked, most);
  const text = set !== null && each !== null && !free ? typedPrice(costOf(set, each, prices), MOST_USD) : typing.text;
  const usd = amountOf(text);
  const count = each === null ? 0 : free ? (set ?? Math.min(1, most)) : (set ?? piecesFor(usd, each, most, prices));
  const total = each === null ? null : costOf(count, each, prices);
  const short = usd > 0 && count < 1;

  const press = (key: Key) => {
    if (free) return;
    // What the slider wrote is edited like what the keys did.
    if (set !== null && !typing.picked) typing.write(text);
    typing.press(key);
    setPicked(null);
    setShare(null);
  };
  const slide = (n: number) => {
    if (busy) return;
    setShare(null);
    setPicked(n > 0 || free ? Math.max(1, n) : null);
    if (n === 0) typing.write("");
  };
  const covered = coveredBy(cash, what);
  const pick = (pct: number) => {
    const of = shareOf(cash, pct);
    if (of === null || each === null) return;
    // No more than what the pieces it covers come to.
    const whole = costOf(Math.max(1, covered), each, prices);
    typing.write(of < whole ? textOf(of, MOST_USD) : typedPrice(whole, MOST_USD));
    setPicked(null);
    setShare(pct);
  };
  const confirm = async () => {
    setGoing({ at: 0, of: count });
    const went = await buy(count, (at) => {
      if (alive.current) setGoing({ at, of: count });
      return alive.current;
    });
    if (!alive.current) return;
    setGoing(null);
    if (went) onClose();
  };

  // A pull down on the grabber or the first row closes the screen.
  const pull = useRef<number | null>(null);
  const pullDown = (e: ReactPointerEvent<HTMLElement>) => {
    pull.current = e.clientY;
  };
  const pullUp = (e: ReactPointerEvent<HTMLElement>) => {
    const from = pull.current;
    pull.current = null;
    if (from !== null && e.clientY - from > 64) onClose();
  };

  const go = limit ? "Slide to confirm limit order" : "Slide to buy";
  const label =
    each === null || cash === null ? "Loading\u2026" : count < 1 ? (short ? `${usdFull(each)} minimum` : "Enter an amount") : count > covered ? "Not enough funds" : go;
  return (
    <div className={cn(t.pad, most > 1 && t.padMarket)} role="dialog" aria-modal="true" aria-label={`${side === "buy" ? "Buy" : "Sell"} ${name}`}>
      <button type="button" className={t.padGrab} aria-label="Close" onClick={onClose} onPointerDown={pullDown} onPointerUp={pullUp} />
      <div className={t.padHead} onPointerDown={pullDown} onPointerUp={pullUp}>
        {art}
        <div className={t.padNames}>
          <div className={t.padTitleRow}>
            <span className={t.padTitle}>{name}</span>
          </div>
          <div className={t.padSub}>{sub}</div>
        </div>
        <div className={t.padRight}>
          <div className={t.padPrice}>{each === null ? DASH : free ? "Free" : usdFull(each)}</div>
          <div className={cn(t.padMove, t.flat)}>{beside}</div>
        </div>
      </div>

      <div className={t.padAmountArea}>
        <PadAmount figure={free ? "Free" : amountLabel(text)} typing={typing} disabled={busy || free} className={free || (text !== "" && !short) ? t.padAmountOn : null} />
        {/* What it comes to, where that is not what was typed: they are bought whole. */}
        <div className={cn(t.padTpsl, t.padLimit)} aria-live="polite">
          {count > 0 && total !== null && usd - total >= 0.01 ? `${most > 1 ? count : "Yours"} for ${usdFull(total)}` : (limit ?? "\u00a0")}
        </div>
      </div>

      {most > 1 ? (
        <>
          <div className={s.orderSlide} style={{ flex: "none", margin: "0 16px 16px" }}>
            <SlideBar label="How many" count={most + 1} index={count} onChange={slide} valueText={nfts(count)} ticks={marksFor(most).filter((at) => at !== count)} />
            <div className={s.orderPct} aria-hidden="true">
              <span className={s.orderPctNumber}>{count}</span>
              <span className={s.orderPctWord}>{count === 1 ? "NFT" : "NFTs"}</span>
            </div>
          </div>
          <div className={t.padShares}>
            {SHARES.map((pct) => (
              <button key={pct} type="button" className={cn(t.padShare, share === pct && t.padShareOn)} aria-pressed={share === pct} disabled={busy || free || each === null || !(cash !== null && cash > 0)} onClick={() => pick(pct)}>
                {pct}%
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className={t.padKeys}>
        {KEYS.map((key) => (
          <button key={key} type="button" className={t.padKey} aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key} disabled={busy} onClick={() => press(key)}>
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>

      <div className={t.padAvail}>
        <span>{cash === null ? DASH : usdFull(cash)} available</span>
        <AddFunds deposit={money.deposit} />
        <span className={t.padAvailMore} aria-hidden="true">
          <ChevronDown size={18} strokeWidth={2.4} />
        </span>
      </div>

      <div className={t.padFoot}>
        <Slide
          gate={money.gate}
          label={label}
          doing={limit ? "Setting it\u2026" : going && going.at > 0 && going.of > 1 ? `Buying ${going.at} of ${going.of}\u2026` : "Buying\u2026"}
          side={side}
          ready={busy || label === go}
          busy={busy}
          onConfirm={() => void confirm()}
        />
      </div>
    </div>
  );
}

const nfts = (n: number) => `${n} ${n === 1 ? "NFT" : "NFTs"}`;

function QuickBuy({ what, one: { busy, tap, tooDear }, onClose }: { what: ForSale; one: QuickOne; onClose: () => void }) {
  const { each, prices, money } = what;
  const amounts = quickAmounts(useQuickBuy().amountUsd);
  const covered = coveredBy(money.cashUsd, what);
  return (
    <QuickDrawer cash={money.cashUsd} onClose={onClose}>
      {tooDear > 0 ? (
        <p key={tooDear} className={m.tooDear} role="alert">
          {TOO_DEAR}
        </p>
      ) : null}
      <QuickLine
        name="Buy"
        amounts={amounts}
        busy={busy}
        locked={busy !== null || (each === null && !money.gate)}
        // One it would buy costs more than there is.
        over={(amount) => money.cashUsd !== null && each !== null && piecesFor(amount, each, 1, prices) > covered}
        onTap={tap}
      />
    </QuickDrawer>
  );
}
