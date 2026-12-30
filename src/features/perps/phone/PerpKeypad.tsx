"use client";

// The amount screen of a perps trade: Long, Short, and closing one. It is the
// token page's buy screen (BuyKeypad), part for part and size for size, as
// screens 3, 4 and 7 of the drawings the founder approved on 2026-12-24 have
// it ("Looks good but make sure all token graphics are square with rounded
// corners"). What a perps trade adds to it:
//
//   Long | Short     which way, picked over the amount
//   Add TP/SL        the approved TP / SL drawer, for the trade about to be made
//   Margin · Liq.    what the trade takes from the balance, and the price it
//                    would be closed at
//   the bar          its leverage, up to the market's own
//
// The amount is the size of the trade, not the margin. The shares are of the
// balance, whatever the leverage, as the desktop ticket's are.
//
// CLOSING, the amount is what is open: all of it until another share or a
// figure is given, with what it has made and what comes back.
//
// A trade against what is open takes that off first (the venue nets a market
// to one position), and the grey line says so.
//
// A LIMIT ORDER's amount is given here too (`limit`). Which way it goes, its price
// and its levels are its drawer's (PerpLimitDrawer): the grey words under the
// amount say them, and the slide sets it.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronDown, CirclePlus, Delete } from "lucide-react";
import { TakeProfitStopDrawer } from "@/components/token/phone/OrderDrawers";
import { exitWords, gainLevel, gainPlaces, gainWithin, type ExitKind, type GainTerms } from "@/components/token/phone/orderMath";
import { PadAmount, useTyping } from "@/components/token/phone/PadAmount";
import p from "@/components/token/phone/phoneToken.module.css";
import { pctAbs, usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import s from "@/components/token/phone/phoneTrade.module.css";
import { SHARES, amountLabel, amountOf, dollars, textOf, type Key } from "@/components/token/phone/phoneTradeMath";
import { SlideBar } from "@/components/token/phone/SlideBar";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { perpUsdText } from "@/components/token/phone/targetPick";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { sizeForShare } from "../ticketShare";
import { MaxLeverageChip, SideChip } from "./PerpParts";
import { backToBalance, liqPrice, marginOf, marginWaiting, signOf, type PerpSide } from "./perpMath";
import { PERP_MIN_USD, type PerpDone, type PerpExits, type PerpLimitPlan, type PhonePerp } from "./usePhonePerp";

const KEYS: readonly Key[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];
/** The most a figure can read: the venue has the last word on a trade's size. */
const MOST_USD = 99_999_999;
const SIDES: readonly { side: PerpSide; name: string }[] = [
  { side: "long", name: "Long" },
  { side: "short", name: "Short" },
];
/** The leverages that carry a small mark on the bar. */
const MARKED = [10, 20, 30];
const NO_EXITS: PerpExits = { takeProfit: null, stopLoss: null };

export interface PerpKeypadProps {
  mode: "open" | "close";
  /** The way the button that opened it goes. */
  side: PerpSide;
  perp: PhonePerp;
  title: string;
  /** The market's highest leverage, beside its name. */
  marketMax: number;
  /** Under its name: its market cap, or what was traded today. */
  sub: string;
  priceUsd: number | null;
  move: number | null;
  logo: ReactNode;
  plate: ReactNode;
  /** The TP / SL drawer's "Show on chart", which is the page's. */
  drawn: boolean;
  onDrawn: (on: boolean) => void;
  onClose: () => void;
  onDone: (done: PerpDone) => void;
  /** The amount of a limit order, in place of a trade made now. Where it is a change
   *  (`was`) the screen opens on that order's own amount. */
  limit?: Omit<PerpLimitPlan, "usd"> & { confirm: (usd: number, exits: PerpExits | undefined) => Promise<unknown> };
}

export function PerpKeypad({
  mode,
  side: sideAtOpen,
  perp,
  title,
  marketMax,
  sub,
  priceUsd,
  move,
  logo,
  plate,
  drawn,
  onDrawn,
  onClose,
  onDone,
  limit,
}: PerpKeypadProps) {
  const [side, setSide] = useState<PerpSide>(sideAtOpen);
  const typing = useTyping(limit?.was ? textOf(limit.was.usd, MOST_USD) : "", { most: MOST_USD });
  const { text } = typing;
  // The share picked, while it still governs the amount (a key clears it).
  const [share, setShare] = useState<number | null>(mode === "close" ? 100 : null);
  const [busy, setBusy] = useState(false);
  const [exits, setExits] = useState<PerpExits>(limit?.exits ?? NO_EXITS);
  // The TP / SL drawer is open, on the price as it was then: the bars and
  // their figures hold still under the thumb.
  const [exitsAt, setExitsAt] = useState<number | null>(null);

  const held = perp.position;
  const closing = mode === "close" ? held : null;
  // What was being closed is gone (its stop was reached, or it was closed
  // somewhere else): there is nothing to size.
  const gone = mode === "close" && held === null && !busy;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);

  const usd = closing && share !== null ? (closing.valueUsd * share) / 100 : amountOf(text);
  const { gate } = perp;
  // What the account keeps back for an order comes free as that order is changed.
  const availableUsd = perp.availableUsd === null ? null : perp.availableUsd + (limit?.was ? marginWaiting(limit.was, held) : 0);
  const price = limit?.priceUsd ?? perp.tradePrice ?? priceUsd;

  // ── what the trade would be ──
  const against = !closing && held !== null && held.side !== side;
  const openUsd = held === null ? 0 : limit ? held.coins * limit.priceUsd : held.valueUsd;
  const fresh = against ? Math.max(0, usd - openUsd) : usd;
  const margin = marginOf(fresh, perp.leverage);
  const coins = price ? fresh / price + (held && !against ? held.coins : 0) : 0;
  const liq = limit
    ? perp.liqAt(side, limit.priceUsd, usd)
    : !closing && price && coins > 0 && perp.accountValue != null
      ? liqPrice({ side, price, coins, accountValue: perp.accountValue, maxLeverage: perp.maxLeverage, otherMaintenance: perp.otherMaintenance })
      : null;
  const terms: GainTerms = { side: signOf(side), leverage: perp.leverage, liqUsd: liq };
  /** A gain picked before the amount or the leverage changed, held to the
   *  farthest the drawer would offer now: a stop past the liquidation is never
   *  reached, and no price is under nothing. */
  const within = (kind: ExitKind, gain: number | null) => gainWithin(kind, gain, gain !== null && price ? gainPlaces(kind, price, price, terms) : []);
  const takeProfit = within("take-profit", exits.takeProfit);
  const stopLoss = within("stop-loss", exits.stopLoss);
  const levelAt = (gain: number | null) => (gain !== null && exitsAt !== null ? gainLevel(exitsAt, gain, terms) : null);

  const press = (key: Key) => {
    typing.press(key);
    setShare(null);
  };
  const pick = (pct: number) => {
    if (!closing) {
      if (availableUsd == null) return;
      // In whole cents, and never one more than there is.
      typing.write(sizeForShare(pct, Math.floor(availableUsd * 100 + 1e-6) / 100));
    }
    setShare(pct);
  };

  const confirm = async () => {
    if (busy || usd <= 0) return;
    setBusy(true);
    const planned = against ? undefined : { takeProfit, stopLoss };
    if (limit) {
      await limit.confirm(usd, planned);
      setBusy(false);
      return;
    }
    const out = closing ? await perp.close(share !== null ? { pct: share } : { usd }) : await perp.open(side, usd, planned);
    setBusy(false);
    // Said even where this screen was closed meanwhile: the trade went on.
    if (out.status === "done") onDone(out.perp);
    else toast(out.message);
  };

  // A pull down on the grabber or the market's row closes the screen.
  const pull = useRef<number | null>(null);
  const pullDown = (e: ReactPointerEvent<HTMLElement>) => {
    pull.current = e.clientY;
  };
  const pullUp = (e: ReactPointerEvent<HTMLElement>) => {
    const from = pull.current;
    pull.current = null;
    if (from !== null && e.clientY - from > 64) onClose();
  };

  const over = closing ? usd > closing.valueUsd * 1.0005 : availableUsd != null && margin > availableUsd;
  const small = usd < PERP_MIN_USD && !(closing && share === 100);
  const stopped = usd <= 0 ? "Enter an amount" : small ? `${dollars(PERP_MIN_USD)} minimum` : over ? (closing ? "More than is open" : "Not enough balance") : null;
  const does = closing
    ? { now: "Closing…", slide: "Slide to close" }
    : limit
      ? { now: "Setting…", slide: "Slide to confirm limit order" }
      : { now: "Opening…", slide: `Slide to ${side}` };
  const label = busy ? does.now : gate ? gate.label : (stopped ?? does.slide);
  const limitWords = limit ? `Limit ${side} at ${perpUsdText(limit.priceUsd)}` : null;
  const figure = closing && share !== null ? usdFull(usd).replace(/\.00$/, "") : amountLabel(text);

  // ── the grey line under the amount ──
  const part = closing && closing.valueUsd > 0 ? Math.min(1, usd / closing.valueUsd) : 0;
  const says = closing
    ? `${usdFull(backToBalance(closing.marginUsd, closing.profitUsd, part))} back to your balance`
    : usd <= 0
      ? null
      : against && fresh <= 0
        ? `Takes ${dollars(usd)} off your ${held.side}`
        : against
          ? `Closes your ${held.side}, then a ${dollars(fresh)} ${side}`
          : `Margin ${dollars(margin)}${liq !== null ? ` · Liq. ${perpUsdText(liq)}` : ""}`;
  const profit = closing ? closing.profitUsd * part : 0;

  return (
    <>
      <div
        className={cn(s.pad, !closing && s.padMarket)}
        role="dialog"
        aria-modal="true"
        aria-label={closing ? `Close your ${closing.side} on ${title}` : limitWords ? `${limitWords}, amount` : `${side === "long" ? "Long" : "Short"} ${title}`}
      >
        <button type="button" className={s.padGrab} aria-label="Close" onClick={onClose} onPointerDown={pullDown} onPointerUp={pullUp} />
        <div className={s.padHead} onPointerDown={pullDown} onPointerUp={pullUp}>
          <div className={s.padLogo}>
            <div className={s.padLogoTile}>{logo}</div>
            {plate}
          </div>
          <div className={s.padNames}>
            <div className={s.padTitleRow} style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span className={s.padTitle}>{title}</span>
              {closing ? <SideChip side={closing.side} leverage={closing.leverage} /> : <MaxLeverageChip max={marketMax} />}
            </div>
            <div className={s.padSub}>{closing ? `Entry ${perpUsdText(closing.entryUsd)}` : sub}</div>
          </div>
          <div className={s.padRight}>
            <div className={s.padPrice}>{usdPrice(priceUsd)}</div>
            <div className={cn(s.padMove, move == null || !Number.isFinite(move) ? s.flat : move >= 0 ? s.up : s.down)}>
              {move != null && Number.isFinite(move) ? <span aria-hidden="true">{move >= 0 ? "▲" : "▼"} </span> : null}
              {pctAbs(move)}
            </div>
          </div>
        </div>
        {closing || limit ? null : (
          <div className={s.padSides} role="radiogroup" aria-label="Long or Short">
            {SIDES.map((o) => (
              <button
                key={o.side}
                type="button"
                role="radio"
                aria-checked={o.side === side}
                className={cn(s.padSide, o.side === side && (o.side === "long" ? s.padSideLong : s.padSideNo))}
                disabled={busy}
                onClick={() => setSide(o.side)}
              >
                {o.name}
              </button>
            ))}
          </div>
        )}

        <div className={s.padAmountArea}>
          <PadAmount figure={figure} typing={typing} disabled={busy} className={usd > 0 || text !== "" ? s.padAmountOn : null} />
          {closing ? (
            <div className={s.padTpsl} style={{ marginTop: 16, color: "#9899a3" }}>
              Profit{" "}
              <span className={profit < 0 ? s.down : s.up}>
                {profit < 0 ? "−" : "+"}
                {usdFull(Math.abs(profit))}
              </span>
            </div>
          ) : limitWords ? (
            <div className={s.padTpsl} style={{ marginTop: 16, color: "#9899a3" }} aria-hidden="true">
              {limitWords}
            </div>
          ) : (
            <button
              type="button"
              className={s.padTpsl}
              // A trade against what is open takes none: that one keeps its own.
              style={{ marginTop: 16, color: "#9899a3", visibility: against ? "hidden" : undefined }}
              aria-haspopup="dialog"
              disabled={busy || price == null}
              onClick={() => setExitsAt(price)}
            >
              {exitWords(takeProfit, stopLoss) ?? "Add TP/SL"}
            </button>
          )}
          <div className={s.padWinMath} style={{ marginTop: 7, fontSize: 14 }} aria-live="polite">
            {says ?? "\u00a0"}
          </div>
        </div>

        {closing ? null : (
          <div className={p.orderSlide} style={{ flex: "none", margin: "0 16px 16px" }}>
            <SlideBar
              label="Leverage"
              count={perp.maxLeverage}
              index={perp.leverage - 1}
              onChange={(i) => perp.setLeverage(i + 1)}
              valueText={`${perp.leverage} times`}
              ticks={MARKED.filter((x) => x < perp.maxLeverage && x !== perp.leverage).map((x) => x - 1)}
              tone={side === "short" ? "down" : "up"}
            />
            <div className={p.orderPct} aria-hidden="true">
              <span className={p.orderPctNumber}>x{perp.leverage}</span>
            </div>
          </div>
        )}

        <div className={s.padShares}>
          {SHARES.map((pct) => (
            <button
              key={pct}
              type="button"
              className={cn(s.padShare, share === pct && s.padShareOn)}
              aria-pressed={share === pct}
              disabled={busy || (!closing && !(availableUsd != null && availableUsd > 0))}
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
              disabled={busy}
              onClick={() => press(key)}
            >
              {key === "back" ? <Delete size={30} strokeWidth={2} /> : key}
            </button>
          ))}
        </div>

        <div className={s.padAvail}>
          <span>{closing ? `${usdFull(closing.valueUsd)} open` : `${availableUsd == null ? "—" : usdFull(availableUsd)} available`}</span>
          {!closing && perp.source ? (
            <button type="button" className={s.padAvailAdd} aria-label="Add funds" onClick={() => perp.setDepositing(true)}>
              <CirclePlus size={16} strokeWidth={2} />
            </button>
          ) : !closing ? (
            <span className={s.padAvailAdd} aria-hidden="true">
              <CirclePlus size={16} strokeWidth={2} />
            </span>
          ) : null}
          <span className={s.padAvailMore} aria-hidden="true">
            <ChevronDown size={18} strokeWidth={2.4} />
          </span>
        </div>

        <div className={s.padFoot}>
          {gate?.act && !busy ? (
            <button type="button" className={cn(s.slide, s.slideAct)} onClick={gate.act}>
              {gate.label}
            </button>
          ) : (
            <SlideToConfirm
              label={label}
              side={closing || side === "short" ? "sell" : "buy"}
              ready={!gate && !busy && stopped === null}
              busy={busy}
              onConfirm={() => void confirm()}
              onBlockedTap={gate?.notice ? () => toast(gate.notice as string) : undefined}
            />
          )}
        </div>
      </div>
      {exitsAt !== null ? (
        // The page's drawer, over this screen.
        <div className={p.overPad}>
          <TakeProfitStopDrawer
            priceNow={exitsAt}
            capNow={null}
            heldUsd={null}
            entryUsd={null}
            drawn={drawn}
            onDrawn={onDrawn}
            takeProfit={levelAt(takeProfit)}
            stopLoss={levelAt(stopLoss)}
            terms={terms}
            onSave={(_, gains) => setExits((was) => ({ ...was, ...gains }))}
            onCancel={() => {
              setExits(NO_EXITS);
              setExitsAt(null);
            }}
            onClose={() => setExitsAt(null)}
          />
        </div>
      ) : null}
    </>
  );
}
