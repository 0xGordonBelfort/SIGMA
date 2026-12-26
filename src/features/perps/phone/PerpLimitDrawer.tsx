"use client";

// The limit order drawer of a perps market, from the alarm clock in its page's top
// row: the token page's (token/phone/OrderDrawers, LimitOrderDrawer) for something
// that is traded long and short, and made of that drawer's own parts.
//
// Founder, 2026-12-26, over the drawing of it (a long, a short, how much, waiting):
// "Actually they both fit in this drawer right here.. let's just replicate this
// look?" And of its words: "This limit order drawer and bubble should show the
// leverage size: ex: 10x long or 4x short. Red for short green for long just those
// text and metrics colored".
//
// WHAT DIFFERS FROM A TOKEN'S
//   the title        "10x long" beside it, and in the bubble of an order that waits
//   Long | Short     in place of Buy and Sell: either can be set with nothing open
//   its price        in dollars, in the figures the venue takes
//   TP / SL          for a short as well, their gains on the margin put up
//   once it is set   it waits on the venue and fills there. What the pencil and the X
//                    do is sent (usePhonePerp)
// How much it is for is not asked here: the bolt has an amount, and with the bolt
// off the amount screen comes next (PerpKeypad).

import { useState } from "react";
import { Zap } from "lucide-react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { CancelSlide, GainLevel, LimitLevel, OrderTools, ShowOnChart, Standing, awayWords } from "@/components/token/phone/OrderDrawers";
import {
  LEVEL_STEPS,
  gainLevel,
  gainOf,
  gainPlaces,
  gainText,
  gainWithin,
  levelAt,
  nearestPlace,
  type ExitKind,
  type GainTerms,
  type LimitKind,
} from "@/components/token/phone/orderMath";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import t from "@/components/token/phone/phoneTrade.module.css";
import { perpUsdText } from "@/components/token/phone/targetPick";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { SideWords, SideWordsChip } from "./PerpParts";
import { signOf, type PerpSide } from "./perpMath";
import type { PerpLimit } from "./perpSent";
import type { PerpLimitPlan, PhonePerp } from "./usePhonePerp";

/** A limit order as the drawer hands it over: all of it but its size. */
export type PerpLimitDraft = Omit<PerpLimitPlan, "usd">;

/** How far from today's price an order can wait, either way, and where its bar opens. */
const STEPS = LEVEL_STEPS["limit-buy"];
const START = STEPS.indexOf(5);
/** The gains its take profit and its stop open on, once they are switched on. */
const EXIT_START: Record<ExitKind, number | null> = { "take-profit": 100, "stop-loss": -50 };
const SIDES: readonly { side: PerpSide; name: string; kind: LimitKind; on: string }[] = [
  { side: "long", name: "Long", kind: "limit-buy", on: s.orderChoiceUp },
  { side: "short", name: "Short", kind: "limit-sell", on: s.orderChoiceDown },
];
const nothing = () => {};

interface FormProps {
  perp: PhonePerp;
  /** The price a trade is made at now. */
  priceNow: number;
  /** The order is drawn on the chart. */
  drawn: boolean;
  onDrawn: (on: boolean) => void;
  /** The bolt is on: "Set limit order" sets it for `presetUsd`. */
  quickOn: boolean;
  presetUsd: number;
  onQuick: (on: boolean) => void;
  /** One is on its way. */
  busy: boolean;
  onSet: (draft: PerpLimitDraft) => void;
}

/** The form: a new limit order, or (`from`) the one that waits, on its own figures. */
function LimitForm({
  perp,
  from,
  side,
  onSide,
  priceNow,
  drawn,
  onDrawn,
  quickOn,
  presetUsd,
  onQuick,
  busy,
  onSet,
}: FormProps & { from: PerpLimit | null; side: PerpSide; onSide: (side: PerpSide) => void }) {
  // The price it is a distance from is the one it opened on: a price that moves does
  // not move the figure under the thumb.
  const [open] = useState(() => {
    const at: Record<PerpSide, number> = { long: START, short: START };
    if (from) at[from.side] = nearestPlace(STEPS, Math.abs(gainOf(priceNow, from.priceUsd))) ?? START;
    return { price: priceNow, at };
  });
  const [places, setPlaces] = useState(open.at);
  const place = places[side];
  const { name, kind } = SIDES[side === "long" ? 0 : 1];
  // An order's own price is kept until its bar is moved.
  const kept = from?.side === side && place === open.at[side] ? from.priceUsd : null;
  const level = kept ?? perp.fitPrice(levelAt(kind, open.price, STEPS[place]));

  // Its levels are kept as gains, which mean the same whichever way it goes and
  // wherever its price stands.
  const carried = from !== null && (from.takeProfitUsd !== null || from.stopLossUsd !== null);
  const [exits, setExits] = useState(carried);
  const [gains, setGains] = useState(() => {
    if (!from || !carried) return EXIT_START;
    const own = (at: number | null) => (at === null ? null : gainOf(from.priceUsd, at, { side: signOf(from.side), leverage: from.leverage }));
    return { "take-profit": own(from.takeProfitUsd), "stop-loss": own(from.stopLossUsd) };
  });
  // An order against what is open takes that off first, and carries none.
  const against = perp.position !== null && perp.position.side !== side;
  const withExits = exits && !against;
  const usd = from?.usd ?? (quickOn ? presetUsd : null);
  const terms: GainTerms = { side: signOf(side), leverage: perp.leverage, liqUsd: usd === null ? null : perp.liqAt(side, level, usd) };
  const exitOf = (exit: ExitKind) => {
    const offers = gainPlaces(exit, level, level, terms);
    return { offers, gain: gainWithin(exit, gains[exit], offers) };
  };
  const exitBar = (exit: ExitKind, label: string) => {
    const { offers, gain } = exitOf(exit);
    return (
      <GainLevel
        kind={exit}
        name={label}
        places={offers}
        place={gain === null ? 0 : (nearestPlace(offers, gain) ?? -1) + 1}
        onPlace={(next) => setGains((was) => ({ ...was, [exit]: next === 0 ? null : offers[next - 1] }))}
        kept={gain !== null && !offers.includes(gain) ? gainLevel(level, gain, terms) : null}
        baseUsd={level}
        priceNow={open.price}
        capNow={null}
        terms={terms}
      />
    );
  };

  return (
    <>
      <div className={s.orderChoice} role="radiogroup" aria-label="Long or Short">
        {SIDES.map((o) => (
          <button
            key={o.side}
            type="button"
            role="radio"
            aria-checked={o.side === side}
            disabled={busy}
            className={cn(s.orderChoiceItem, o.side === side && o.on)}
            onClick={() => onSide(o.side)}
          >
            {o.name}
          </button>
        ))}
      </div>

      <LimitLevel
        kind={kind}
        name={`${name} at`}
        steps={STEPS}
        place={place}
        onPlace={(next) => setPlaces((was) => ({ ...was, [side]: next }))}
        kept={kept}
        priceNow={open.price}
        capNow={null}
        unit="usd"
        onUnit={nothing}
        say={(at) => perpUsdText(perp.fitPrice(at))}
      />

      <div className={s.orderSwitches}>
        {against ? null : (
          <div className={s.orderShow}>
            <label htmlFor="limit-exits" className={s.orderShowName}>
              TP / SL
            </label>
            <FilterSwitch id="limit-exits" checked={exits} onChange={setExits} ariaLabel="Take profit and stop loss" box="h-9 w-11" />
          </div>
        )}
        <ShowOnChart id="limit-on-chart" drawn={drawn} onDrawn={onDrawn} />
      </div>
      {withExits ? (
        <>
          {exitBar("take-profit", "Take profit")}
          {exitBar("stop-loss", "Stop loss")}
        </>
      ) : null}

      <div className={s.orderFoot}>
        <button
          type="button"
          className={cn(s.buy, side === "short" && s.orderSetSell)}
          disabled={busy}
          onClick={() =>
            onSet({
              side,
              priceUsd: level,
              ...(withExits ? { exits: { takeProfit: exitOf("take-profit").gain, stopLoss: exitOf("stop-loss").gain } } : {}),
              ...(from ? { was: from } : {}),
            })
          }
        >
          {busy ? "Setting\u2026" : from ? "Update limit order" : "Set limit order"}
        </button>
        <button type="button" className={cn(s.bolt, quickOn && t.boltOn)} aria-label="Quick Buy" aria-pressed={quickOn} onClick={() => onQuick(!quickOn)}>
          <Zap size={20} strokeWidth={0} fill="currentColor" />
        </button>
      </div>
    </>
  );
}

/** An order that waits: what it will do, how far today's price is from it and the
 *  gains it carries, with its pencil and its X. */
function Waiting({ order, priceNow, onEdit, onCancel }: { order: PerpLimit; priceNow: number; onEdit: () => void; onCancel: () => Promise<unknown> }) {
  const [ending, setEnding] = useState(false);
  const { side, leverage } = order;
  const rest = `${usdFull(order.usd)} at ${perpUsdText(order.priceUsd)}`;
  const gain = (at: number) => gainText(gainOf(order.priceUsd, at, { side: signOf(side), leverage }));
  return (
    <div className={s.limitTrade}>
      <div className={s.limitTradeRow}>
        <span className={s.limitTradeWords}>
          <SideWords side={side} leverage={leverage} /> {rest}
        </span>
        <OrderTools words={`${leverage}x ${side} ${rest}`} ending={ending} onEnding={setEnding} onEdit={onEdit} />
      </div>
      <div className={s.limitTradeExits}>
        <span>{awayWords(priceNow, order.priceUsd)}</span>
        {order.takeProfitUsd !== null ? <span>TP {gain(order.takeProfitUsd)}</span> : null}
        {order.stopLossUsd !== null ? <span>SL {gain(order.stopLossUsd)}</span> : null}
      </div>
      {ending ? <CancelSlide onCancel={onCancel} /> : null}
    </div>
  );
}

export function PerpLimitDrawer({ onClose, ...form }: FormProps & { onClose: () => void }) {
  const { perp, priceNow, drawn, onDrawn, busy } = form;
  const { waiting, position } = perp;
  const [editing, setEditing] = useState<PerpLimit | null>(null);
  const [picked, setPicked] = useState<PerpSide | null>(null);
  // One that fills while it is open here is not one to change any more. One that is
  // being sent again is off the list for a moment.
  const from = editing !== null && (busy || waiting.some((o) => o.oid === editing.oid)) ? editing : null;
  const asks = busy || from !== null || waiting.length === 0;
  const side = picked ?? from?.side ?? position?.side ?? "long";
  const about = asks ? { side, leverage: perp.leverage } : waiting.length === 1 ? waiting[0] : null;

  const edit = (order: PerpLimit) => {
    perp.setLeverage(order.leverage);
    setPicked(null);
    setEditing(order);
  };
  const cancel = async (order: PerpLimit) => {
    const not = await perp.cancelLimit(order);
    toast(not ?? "Limit order cancelled");
    if (not === null && waiting.length <= 1) onClose();
  };

  return (
    <ChartSheet
      title={from ? "Edit limit order" : "Limit order"}
      chip={about ? <SideWordsChip side={about.side} leverage={about.leverage} /> : undefined}
      onClose={onClose}
      wide
    >
      <Standing
        heldUsd={position?.valueUsd ?? 0}
        entryUsd={position?.entryUsd ?? null}
        priceNow={priceNow}
        capNow={null}
        terms={position ? { side: signOf(position.side), leverage: position.leverage, liqUsd: position.liqUsd } : { side: 1, leverage: 1 }}
      />
      {asks ? (
        <LimitForm key={from?.oid ?? "new"} {...form} from={from} side={side} onSide={setPicked} />
      ) : (
        <>
          {waiting.map((o) => (
            <Waiting key={o.oid} order={o} priceNow={priceNow} onEdit={() => edit(o)} onCancel={() => cancel(o)} />
          ))}
          <ShowOnChart id="limit-on-chart" drawn={drawn} onDrawn={onDrawn} />
        </>
      )}
    </ChartSheet>
  );
}
