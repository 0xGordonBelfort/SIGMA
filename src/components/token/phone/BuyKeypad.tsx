"use client";

// The buy screen a phone opens from the token page's Buy (and its Sell): the
// founder's reference of 2026-12-23, drawn element for element and size for
// size (phoneTrade.module.css has the measurements). Top to bottom: a
// grabber; the token with its market cap, and its price with the move; the
// amount; "Add TP/SL"; four shares; the keypad; what is available; the slide
// bar. "The bottom ... has a slide to buy button and this doubles as a slide
// to sell button."
//
// The amount is dollars. Buying, the shares are of the cash this token is
// bought with and "available" is that cash. Selling, they are of the
// position and "available" is what it is worth; a share sells that exact
// fraction of the tokens held, and a typed figure sells that many dollars'
// worth at today's price.
//
// The order itself is usePhoneTrade's (the desktop ticket's engines). A
// registry stock takes two slides, as it takes two taps on the ticket: the
// first prices it (nothing locked), the bar then names the all-in total, and
// the second spends exactly that.
//
// SEEDING A THESIS MARKET uses this same screen (founder, 2026-12-23: "they
// can click seed market. And then it should be just like the buy screen with
// the sliding bar at the bottom to confirm"). With `seed` given, the amount
// starts at the market's floor, the four chips are dollar amounts from that
// floor up, the bar reads "Slide to seed", and the slide hands the amount to
// the caller instead of placing a trade. Under the floor the figure stays in
// the grey of an empty one, as the bar does (2026-12-24: "Anything below 100$
// when it comes to seeding a market should be greyed out").
//
// SIZING A LIMIT ORDER uses it too (founder, 2026-12-24, of the drawer's "Set
// limit order" with the bolt off: it "take[s] them to the screen where they
// choose the[i]r usd amount and then they slide to confirm limit order at the
// bottom ... Be sure to use our version"). With `limit` given, the order's
// level stands under the amount, the bar reads "Slide to confirm limit
// order", and the slide hands the size to the caller. Nothing is traded then:
// the order waits for its price. An order being edited opens it on its size.
//
// BUYING A SIDE OF A THESIS MARKET is this screen as well (the same day: "make
// it super simple like we have it already"). With `market` given, the head is
// its question; under it the two sides at what a share costs, one of them
// picked ("the user can pick yes or no on that screen. And then slide to
// buy"); the line under the amount is what it pays if that side is right (it
// read "To win", and he asked why); and the bar is the picked side's colour.
//
// "ADD TP/SL" opens the chart's own TP / SL drawer over this screen, and then
// reads what is set. The page owns the drawer (`exits`), and gives it only where
// an order can be kept: anywhere else the line is not drawn (founder,
// 2026-12-26, of the line as it was, a mark with nothing behind it: "doesn't do
// anything when you tap on it").
//
// Drawn, with nothing behind it yet: the chevron at the right of the available
// line. It is a mark, hidden from a screen reader.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronDown, CirclePlus, Delete } from "lucide-react";
import { STOCK_ARM_MS, microMoney } from "@/lib/stocks/stockBuyCopy";
import { TRADE_MIN_USD, tooLittle } from "@/lib/trading/minimum";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { PadAmount, useTyping } from "./PadAmount";
import { SHARES, amountLabel, amountOf, dollars, shareOf, textOf, type Key, type TradeSide } from "./phoneTradeMath";
import { pctAbs, usdCompact, usdFull, usdPrice } from "./phoneTokenMath";
import { SlideToConfirm } from "./SlideToConfirm";
import { cents, payout, shareWords } from "./tabMath";
import type { PhoneTrade, TradeDone } from "./usePhoneTrade";
import s from "./phoneTrade.module.css";

const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];

export interface BuyKeypadProps {
  side: TradeSide;
  trade: PhoneTrade;
  /** The token, as the page already draws it. */
  title: string;
  logo: ReactNode;
  plate: ReactNode;
  capUsd: number | null;
  priceUsd: number;
  move: number | null;
  onClose: () => void;
  onDone: (done: TradeDone) => void;
  /** What "Add TP/SL" has set, in a few words, and the drawer that sets it. */
  exits?: { words: string | null; open: () => void };
  /** The seed of a thesis market in place of a trade: its floor and ceiling
   *  in dollars, its quick amounts, and what a slide does (true when the
   *  market was seeded, and the screen then closes). */
  seed?: {
    min: number;
    max: number;
    amounts: readonly number[];
    confirm: (usd: number) => Promise<boolean>;
  };
  /** The size of a limit order in place of a trade: the order in a few words
   *  ("Limit buy at $0.666"), and what a slide does with the size, dollars or
   *  (a sell sized by a chip) a share of the position. */
  limit?: {
    words: string;
    /** The size of an order being edited: the screen opens on it. */
    size?: { usd: number | null; pct: number | null };
    confirm: (size: { usd: number } | { pct: number }) => void;
  };
  /** A side of a thesis market in place of a trade: what a share of each costs
   *  (its odds: a share pays $1), and what a slide does with the side picked
   *  and the amount (true when it was bought, and the screen then closes). */
  market?: {
    question: string;
    sides: readonly { label: "Yes" | "No"; price: number }[];
    min: number;
    max: number;
    amounts: readonly number[];
    confirm: (side: "Yes" | "No", usd: number) => Promise<boolean>;
  };
}

export function BuyKeypad({ side, trade, title, logo, plate, capUsd, priceUsd, move, onClose, onDone, exits, seed, limit, market }: BuyKeypadProps) {
  const edited = limit?.size;
  const typing = useTyping(seed ? String(seed.min) : edited ? textOf(edited.usd ?? shareOf(trade.heldUsd, edited.pct ?? 0) ?? 0) : "", {
    given: seed !== undefined,
    most: seed?.max ?? market?.max,
  });
  const { text } = typing;
  // The share picked, while it still governs the amount (a key clears it).
  const [share, setShare] = useState<number | null>(edited && edited.usd == null ? edited.pct : null);
  const [busy, setBusy] = useState(false);
  // A stock's priced order: the amount it was priced at and its all-in total.
  const [armed, setArmed] = useState<{ usd: number; totalMicro: bigint } | null>(null);

  // A market's side: Yes until No is picked.
  const [sidePicked, setSidePicked] = useState<"Yes" | "No">("Yes");
  const choice = market ? (market.sides.find((o) => o.label === sidePicked) ?? market.sides[0]) : null;

  const usd = amountOf(text);
  // Less than a market is seeded with: no seed yet.
  const short = seed !== undefined && usd < seed.min;
  // Less than a trade may be, unless it sells all there is.
  const all = side === "sell" && (share === 100 || (trade.heldUsd !== null && trade.heldUsd - usd < 0.01));
  const small = !seed && !market && tooLittle(usd, all);
  const balance = side === "buy" ? trade.availableUsd : trade.heldUsd;
  // A seed, a limit order's size and a share of a market are none of them a
  // trade made now on this token: the trade's own gates do not apply.
  const gate = seed || limit || market ? null : trade.gate(side);

  // A priced total lapses, and belongs to the exact amount it was priced at.
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(null), STOCK_ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed]);
  const armedTotal = armed && armed.usd === usd ? armed.totalMicro : null;

  const press = (key: Key) => {
    typing.press(key);
    setShare(null);
    setArmed(null);
  };
  const pick = (pct: number) => {
    const of = side === "buy" && pct === 100 ? trade.maxBuyUsd : shareOf(balance, pct);
    if (of == null) return;
    typing.write(textOf(of));
    setShare(pct);
    setArmed(null);
  };

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const confirm = useCallback(async () => {
    if (busy || usd <= 0) return;
    if (limit) {
      limit.confirm(side === "sell" && share !== null ? { pct: share } : { usd });
      return;
    }
    setBusy(true);
    const other = seed ? seed.confirm(usd) : market && choice ? market.confirm(choice.label, usd) : null;
    if (other) {
      const went = await other;
      if (!alive.current) return;
      setBusy(false);
      if (went) onClose();
      return;
    }
    const out =
      side === "buy"
        ? await trade.buy(usd, armedTotal !== null ? { confirmTotalMicro: armedTotal } : undefined)
        : await trade.sell(share !== null ? { pct: share } : { usd });
    setBusy(false);
    // Said even where this screen was closed meanwhile: the trade went on.
    if (out.status === "done") onDone(out.done);
    else if (out.status === "priced") setArmed({ usd, totalMicro: out.totalMicro });
    else if (out.status === "pending") {
      toast(out.message);
      if (alive.current) onClose();
    } else if (out.status === "refused") {
      setArmed(null);
      toast(out.message);
    }
  }, [busy, usd, side, trade, armedTotal, share, onDone, onClose, seed, limit, market, choice]);

  // A pull down on the grabber or the token row closes the screen.
  const pull = useRef<number | null>(null);
  const pullDown = (e: ReactPointerEvent<HTMLElement>) => {
    pull.current = e.clientY;
  };
  const pullUp = (e: ReactPointerEvent<HTMLElement>) => {
    const from = pull.current;
    pull.current = null;
    if (from !== null && e.clientY - from > 64) onClose();
  };

  const label = market
    ? busy
      ? "Buying…"
      : usd <= 0
        ? "Enter an amount"
        : usd < market.min
          ? `${dollars(market.min)} minimum`
          : `Slide to buy ${choice?.label}`
    : seed
    ? busy
      ? "Seeding…"
      : usd <= 0
        ? "Enter an amount"
        : short
          ? `${dollars(seed.min)} minimum`
          : "Slide to seed"
    : limit
    ? usd <= 0
      ? "Enter an amount"
      : small
        ? `${dollars(TRADE_MIN_USD)} minimum`
        : "Slide to confirm limit order"
    : gate
    ? gate.label
    : busy
      ? side === "buy"
        ? "Buying…"
        : "Selling…"
      : usd <= 0
        ? "Enter an amount"
        : small
          ? `${dollars(TRADE_MIN_USD)} minimum`
          : armedTotal !== null
            ? `Slide to confirm ${microMoney(armedTotal)}`
            : side === "buy"
              ? "Slide to buy"
              : "Slide to sell";
  const figure = amountLabel(text);
  const chips = seed?.amounts ?? market?.amounts ?? null;
  const available = useMemo(() => (balance == null ? "—" : usdFull(balance)), [balance]);

  return (
    <div
      className={cn(s.pad, market && s.padMarket)}
      role="dialog"
      aria-modal="true"
      aria-label={market ? `Buy: ${market.question}` : seed ? "Seed market" : limit ? `${limit.words}, amount` : side === "buy" ? `Buy ${title}` : `Sell ${title}`}
    >
      <button type="button" className={s.padGrab} aria-label="Close" onClick={onClose} onPointerDown={pullDown} onPointerUp={pullUp} />
      <div className={s.padHead} onPointerDown={pullDown} onPointerUp={pullUp}>
        <div className={s.padLogo}>
          <div className={s.padLogoTile}>{logo}</div>
          {plate}
        </div>
        <div className={s.padNames}>
          {market ? (
            <p className={cn(s.padAsk, market.question.length > 62 && s.padAskLong)}>{market.question}</p>
          ) : (
            <>
              <div className={s.padTitleRow}>
                <span className={s.padTitle}>{title}</span>
              </div>
              <div className={s.padSub}>{capUsd != null ? `${usdCompact(capUsd, 1)} MC` : "—"}</div>
            </>
          )}
        </div>
        {market ? null : (
          <div className={s.padRight}>
            <div className={s.padPrice}>{usdPrice(priceUsd)}</div>
            <div className={cn(s.padMove, move == null || !Number.isFinite(move) ? s.flat : move >= 0 ? s.up : s.down)}>
              {move != null && Number.isFinite(move) ? <span aria-hidden="true">{move >= 0 ? "▲" : "▼"} </span> : null}
              {pctAbs(move)}
            </div>
          </div>
        )}
      </div>
      {market ? (
        <div className={s.padSides} role="radiogroup" aria-label="Yes or No">
          {market.sides.map((o) => (
            <button
              key={o.label}
              type="button"
              role="radio"
              aria-checked={o.label === choice?.label}
              className={cn(s.padSide, o.label === choice?.label && (o.label === "Yes" ? s.padSideYes : s.padSideNo))}
              disabled={busy}
              onClick={() => setSidePicked(o.label)}
            >
              {o.label} {cents(o.price)}
            </button>
          ))}
        </div>
      ) : null}

      <div className={s.padAmountArea}>
        <PadAmount figure={figure} typing={typing} disabled={busy} className={(usd > 0 || text !== "") && !short ? s.padAmountOn : null} />
        {choice ? (
          <div className={s.padWin}>
            <div>
              Payout if {choice.label} <span className={s.up}>{usdFull(payout(usd, choice.price) ?? 0)}</span>
            </div>
            <div className={s.padWinMath}>{usd > 0 ? shareWords(usd, choice.price) : `${cents(choice.price)} a share, $1 each`}</div>
          </div>
        ) : exits ? (
          <button type="button" className={cn(s.padTpsl, s.padLimit)} aria-haspopup="dialog" disabled={busy} onClick={exits.open}>
            {exits.words ?? "Add TP/SL"}
          </button>
        ) : (
          <div className={cn(s.padTpsl, limit && s.padLimit)} aria-hidden="true">
            {seed ? "Seed market" : (limit?.words ?? "\u00a0")}
          </div>
        )}
      </div>

      <div className={s.padShares}>
        {chips
          ? chips.map((amount) => (
              <button
                key={amount}
                type="button"
                className={cn(s.padShare, usd === amount && s.padShareOn)}
                aria-pressed={usd === amount}
                onClick={() => {
                  typing.write(textOf(amount));
                  setShare(null);
                }}
              >
                {dollars(amount)}
              </button>
            ))
          : null}
        {(chips ? [] : SHARES).map((pct) => (
          <button
            key={pct}
            type="button"
            className={cn(s.padShare, share === pct && s.padShareOn)}
            aria-pressed={share === pct}
            disabled={balance == null || balance <= 0}
            onClick={() => pick(pct)}
          >
            {pct}%
          </button>
        ))}
      </div>

      <div className={s.padKeys}>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={s.padKey}
            aria-label={key === "back" ? "Delete" : key === "." ? "Point" : key}
            onClick={() => press(key)}
          >
            {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
          </button>
        ))}
      </div>

      <div className={s.padAvail} style={market && balance == null ? { visibility: "hidden" } : undefined}>
        <span>{available} available</span>
        {side === "buy" ? (
          <button type="button" className={s.padAvailAdd} aria-label="Add funds" onClick={trade.deposit}>
            <CirclePlus size={16} strokeWidth={2} />
          </button>
        ) : null}
        <span className={s.padAvailMore} aria-hidden="true">
          <ChevronDown size={18} strokeWidth={2.4} />
        </span>
      </div>

      <div className={s.padFoot}>
        {gate?.act ? (
          <button type="button" className={cn(s.slide, s.slideAct)} onClick={gate.act}>
            {gate.label}
          </button>
        ) : (
          <SlideToConfirm
            label={label}
            side={choice?.label === "No" ? "sell" : side}
            blue={choice?.label === "Yes"}
            ready={seed ? !short : market ? usd >= market.min : !gate && usd > 0 && !small}
            busy={busy}
            onConfirm={() => void confirm()}
            onBlockedTap={gate?.notice ? () => toast(gate.notice as string) : undefined}
          />
        )}
      </div>
    </div>
  );
}
