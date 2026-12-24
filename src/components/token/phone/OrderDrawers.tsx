"use client";

// The two drawers the page's order buttons open: Limit order (the clock beside
// the back arrow) and TP / SL (the range row's "TP/SL").
//
// Founder, 2026-12-23: "Let me see the UI design for these two new icons
// added to that eyeline on the chart. And when you tap on them it just opens
// a drawer that lets you set and save your chosen options. Two drawers. One
// for each icon and then pipe them into the code." (orderMath.ts has what he
// asked the two buttons to be.) And of the first drawing of them, the same
// hour: "The user should be able to use price or market cap. Also make it a
// slide to execute market order button and don't squeeze the % in with the
// price/ market cap", then: "we should make the tp and SL metrics go based on
// % that the trader wants to gain. And the metrics can be small and in greyed
// out but change as the metrics change in real time. Traders really only care
// about their % of gains." And of both: "These two mechanics should show
// metrics pertaining to your current position and current market cap. Not
// super prevalent.. meaning they are not hero metrics but you can get a good
// understanding of what you are doing in one glance as you set and use these
// tool". When he moved the two buttons (orderMath.ts has where), of these:
// "The drawers that correlate to those buttons look perfect tho!" Then one
// thing more in each: "a small toggle that you can switch back and forth and
// that determines if you see the text and metrics on the chart ... It can be
// on by default and then able to be turned off."
//
// NOTHING HERE IS A NEW CONTROL. Each drawer is the chart's own sheet (the
// card Toggle displays, Indicators and Drawings open in: ChartSheets), and in
// it:
//   where you    two small grey columns under the title: the reader's own
//   stand        position (its value and its gain, and its average entry,
//                worded as the holder rows word theirs) and today's market
//                cap and price. Not hero figures: the holder drawer's quiet
//                label-and-figure pairs, a notch dimmer.
//   a limit's    a FIELD with its name, its figure and the small arrows that
//   level        switch the figure between dollars and market cap: the thesis
//                drawer's Target field, arrows and all ("price or market
//                cap"). The choice is the page's (useOrderUnit): the drawer,
//                the saved orders and the chart read in it. Under the field,
//                the level's BAR: SlideBar, the bar he chose for the market
//                drawer's closing date (the desktop perps ticket's margin
//                slider), with the distance from today's price in the box
//                beside it, where that ticket has its percent ("don't squeeze
//                the % in with the price").
//   a take       the same bar, set by THE GAIN: its box carries the percent
//   profit,      the trader wants on the position ("+50%"), green for a gain
//   a stop       and rose for a loss, and the price and market cap that gain
//                comes to are the small grey print over the bar, changing as
//                the bar slides (orderMath has what a gain is counted from
//                and which gains a bar offers).
//   an amount    four chips, the buy screen's shares: dollars to spend for a
//                buy (Quick Buy's own amounts), a share of the position for a
//                sell.
//   on the       "Show on chart" and the app's own switch, at the right over
//   chart        the slide: the target chart's "Auto sell" row (FilterSwitch,
//                the trade settings' switch). Each drawer's switch is for its
//                own orders' lines on the chart, and it acts as it is thrown:
//                it is no part of what the slide places.
//   the slide    the buy screen's slide bar (SlideToConfirm), green for a buy
//                and rose for a sell, in place of a button to tap ("make it a
//                slide to execute market order button").
//   the orders   already kept for this token, each with a way to cancel it.
// A level is never typed: a bar cannot be mistyped by three zeros, and its
// places all stand on the side of today's price that order waits on.
//
// WHAT THE SLIDE DOES. It keeps the order with useTokenOrders and the chart
// draws it as a level. That is the whole of it today: orderMath.ts says, in
// capitals, that nothing fills an order yet and why, and the page offers the
// two buttons in development builds only for that reason. This file is where
// a real order is placed from once the order system exists: `onPlace`,
// `onCancel` and `onSave` are the only things it calls.

import { useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
import { QUICK_BUY_PRESETS } from "@/lib/quickbuy";
import { cn } from "@/lib/utils";
import { ChartSheet } from "./ChartSheets";
import {
  LEVEL_START,
  LEVEL_STEPS,
  ORDER_TONE,
  gainBase,
  gainLevel,
  gainOf,
  gainPlaces,
  gainText,
  levelAt,
  levelMetrics,
  levelText,
  nearestPlace,
  orderWords,
  stepWords,
  type ExitKind,
  type LevelUnit,
  type LimitKind,
  type TokenOrder,
} from "./orderMath";
import s from "./phoneToken.module.css";
import { pctAbs, usdCompact, usdCompact3, usdFull, usdPrice } from "./phoneTokenMath";
import { SlideBar } from "./SlideBar";
import { SlideToConfirm } from "./SlideToConfirm";

const UP = "#4ade80";
const DOWN = "#fb7185";
/** The shares of a position a limit sell can be for. */
const SELL_SHARES = [25, 50, 75, 100] as const;
/** The dollars a limit buy can be for: Quick Buy's own first four. */
const BUY_AMOUNTS = QUICK_BUY_PRESETS.slice(0, 4);
/** Where a limit's bar carries its small marks (percent from today's price),
 *  and a gain's bar (percent on the position). */
const MARKED_STEPS = [10, 25, 50, 100];
const MARKED_GAINS = [-75, -50, -25, 0, 25, 50, 100, 500];

/** What the reader holds of the token, for the drawers' small print. */
interface Held {
  /** Its value at today's price. Null while unknown, zero with nothing held. */
  heldUsd: number | null;
  /** Its average entry as a price, where it is on record. */
  entryUsd: number | null;
}

/** Where the reader stands, small and grey under the drawer's title: their
 *  own position in the token (its value and its gain, and its average entry)
 *  beside today's market cap and price. */
function Standing({ heldUsd, entryUsd, priceNow, capNow }: Held & { priceNow: number; capNow: number | null }) {
  const holds = heldUsd != null && heldUsd > 0;
  const entry = holds && entryUsd != null && entryUsd > 0 ? entryUsd : null;
  const gain = entry != null ? gainOf(entry, priceNow) : null;
  const cap = capNow != null && capNow > 0 ? capNow : null;
  return (
    <div className={s.orderNow}>
      <div>
        <span>
          <em>Position</em>
          {holds ? usdFull(heldUsd) : "None"}
          {gain != null ? (
            <b style={{ color: gain >= 0 ? UP : DOWN }}>
              {gain >= 0 ? "\u25b2" : "\u25bc"} {pctAbs(gain)}
            </b>
          ) : null}
        </span>
        {holds ? (
          <span>
            <em>Avg. entry</em>
            {entry == null ? "\u2014" : cap != null ? `${usdCompact(cap * (entry / priceNow), 1)} MC` : usdPrice(entry)}
          </span>
        ) : null}
      </div>
      <div>
        {cap != null ? (
          <span>
            <em>Market cap</em>
            {usdCompact3(cap)}
          </span>
        ) : null}
        <span>
          <em>Price</em>
          {usdPrice(priceNow)}
        </span>
      </div>
    </div>
  );
}

/** Whether a drawer's orders are drawn on the chart: its name and the app's
 *  own switch, at the right over the slide. */
interface Drawn {
  /** The drawer's orders are drawn on the chart. */
  drawn: boolean;
  onDrawn: (on: boolean) => void;
}

function ShowOnChart({ id, drawn, onDrawn }: Drawn & { id: string }) {
  return (
    <div className={s.orderShow}>
      <label htmlFor={id} className={s.orderShowName}>
        Show on chart
      </label>
      <FilterSwitch id={id} checked={drawn} onChange={onDrawn} ariaLabel="Show on chart" box="h-9 w-11" />
    </div>
  );
}

/** One limit order's level: its field (name, figure, the unit's small arrows)
 *  over its bar, with the distance from today's price in the box beside it. */
function LimitLevel({
  kind,
  name,
  place,
  onPlace,
  priceNow,
  capNow,
  unit,
  onUnit,
}: {
  kind: LimitKind;
  name: string;
  /** The place the handle is on. */
  place: number;
  onPlace: (place: number) => void;
  /** Today's price: the level is a distance from it. */
  priceNow: number;
  /** Today's market cap, where the token has one: the level can be read as
   *  the market cap its price is. */
  capNow: number | null;
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
}) {
  const steps = LEVEL_STEPS[kind];
  const pct = steps[place];
  const canCap = capNow != null && capNow > 0;
  const inCap = canCap && unit === "mc";
  const figure = levelText(levelAt(kind, priceNow, pct), inCap ? "mc" : "usd", priceNow, capNow);
  const [number, word] = stepWords(kind, pct).split(" ");
  return (
    <div className={s.orderSet}>
      <div className={s.orderField}>
        <span className={s.orderFieldName}>{name}</span>
        <span className={s.orderFieldFigure}>{figure}</span>
        {canCap ? (
          // The thesis drawer's own unit arrows (TradeDone, its Target field).
          <button
            type="button"
            className={s.orderUnit}
            onClick={() => onUnit(inCap ? "usd" : "mc")}
            aria-label={`${name} ${inCap ? "as market cap. Switch to dollars." : "in dollars. Switch to market cap."}`}
          >
            <span>{inCap ? "MC" : "USD"}</span>
            <ChevronsUpDown size={13} strokeWidth={2.4} aria-hidden />
          </button>
        ) : (
          <span className={s.orderFieldName}>USD</span>
        )}
      </div>
      <div className={s.orderSlide}>
        <SlideBar
          label={name}
          count={steps.length}
          index={place}
          onChange={onPlace}
          valueText={`${figure}${inCap ? " market cap" : ""}, ${number} ${word} today's price`}
          ticks={MARKED_STEPS.map((m) => steps.indexOf(m)).filter((i) => i >= 0)}
          tone={ORDER_TONE[kind]}
        />
        <div className={s.orderPct} aria-hidden="true">
          <span className={s.orderPctNumber}>{number}</span>
          <span className={s.orderPctWord}>{word}</span>
        </div>
      </div>
    </div>
  );
}

/** A take profit or a stop, set by the gain: its name with the price and
 *  market cap that gain comes to in small grey print, over its bar, with the
 *  gain in the box beside it. The bar's first place is "Off". */
function GainLevel({
  kind,
  name,
  places,
  place,
  onPlace,
  kept,
  baseUsd,
  priceNow,
  capNow,
}: {
  kind: ExitKind;
  name: string;
  /** The gains the bar offers, in its order (orderMath.gainPlaces). */
  places: readonly number[];
  /** The place the handle is on: 0 is "Off", n is `places[n - 1]`. */
  place: number;
  onPlace: (place: number) => void;
  /** A level kept before and not moved since. It is shown as it was kept, at
   *  its own price and its own gain, not as the bar's nearest place. */
  kept: number | null;
  /** What a gain is counted from (orderMath.gainBase). */
  baseUsd: number;
  priceNow: number;
  capNow: number | null;
}) {
  const level = kept ?? (place > 0 ? gainLevel(baseUsd, places[place - 1]) : null);
  const gain = kept != null ? gainOf(baseUsd, kept) : place > 0 ? places[place - 1] : null;
  const metrics = level != null ? levelMetrics(level, priceNow, capNow) : null;
  return (
    <div className={s.orderSet}>
      <div className={s.orderHead}>
        <span className={s.orderFieldName}>{name}</span>
        {metrics ? <span className={s.orderMetrics}>{metrics}</span> : null}
      </div>
      <div className={s.orderSlide}>
        <SlideBar
          label={name}
          count={places.length + 1}
          index={place}
          onChange={onPlace}
          valueText={gain != null && metrics ? `${gainText(gain)}, ${metrics}` : "Off"}
          ticks={MARKED_GAINS.map((m) => places.indexOf(m)).filter((i) => i >= 0).map((i) => i + 1)}
          tone={ORDER_TONE[kind]}
        />
        <div className={s.orderPct} aria-hidden="true">
          {gain != null ? (
            <span className={s.orderGain} style={{ color: gain > 0 ? UP : gain < 0 ? DOWN : "#fff" }}>
              {gainText(gain)}
            </span>
          ) : (
            <span className={s.orderPctWord}>Off</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** The clock's drawer: a limit buy, or a limit sell of what is held. */
export function LimitOrderDrawer({
  priceNow,
  capNow,
  unit,
  onUnit,
  heldUsd,
  entryUsd,
  drawn,
  onDrawn,
  canSell,
  orders,
  onPlace,
  onCancel,
  onClose,
}: Held &
  Drawn & {
  priceNow: number;
  capNow: number | null;
  /** The unit levels are read in: dollars, or market cap. */
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
  /** Something of the token is held, and it can be sold: Sell is offered. */
  canSell: boolean;
  /** The limit orders already kept for this token. */
  orders: readonly TokenOrder[];
  onPlace: (order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct">) => void;
  onCancel: (id: string) => void;
  onClose: () => void;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const kind: LimitKind = side === "buy" ? "limit-buy" : "limit-sell";
  // Each side keeps the place its own bar was left on.
  const [places, setPlaces] = useState({
    "limit-buy": LEVEL_STEPS["limit-buy"].indexOf(LEVEL_START["limit-buy"]),
    "limit-sell": LEVEL_STEPS["limit-sell"].indexOf(LEVEL_START["limit-sell"]),
  });
  const [usd, setUsd] = useState<number>(BUY_AMOUNTS[2] ?? BUY_AMOUNTS[0]);
  const [share, setShare] = useState<number>(SELL_SHARES[0]);
  const place = places[kind];
  // The level is a distance from the price as the drawer opened: a price that
  // ticks while it is open (the page's is live on LIVE) does not move the
  // figure under the thumb. The small print above still reads the live one.
  const [open] = useState(() => ({ price: priceNow, cap: capNow }));
  const level = levelAt(kind, open.price, LEVEL_STEPS[kind][place]);
  const inCap = capNow != null && capNow > 0 && unit === "mc";
  const words = (o: TokenOrder) => orderWords(o, inCap ? `${levelText(o.priceUsd, "mc", priceNow, capNow)} MC` : undefined);

  return (
    <ChartSheet title="Limit order" onClose={onClose} wide>
      <Standing heldUsd={heldUsd} entryUsd={entryUsd} priceNow={priceNow} capNow={capNow} />
      <div className={s.orderChoice} role="radiogroup" aria-label="Side">
        <button type="button" role="radio" aria-checked={side === "buy"} className={cn(s.orderChoiceItem, side === "buy" && s.orderChoiceUp)} onClick={() => setSide("buy")}>
          Buy
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={side === "sell"}
          disabled={!canSell}
          className={cn(s.orderChoiceItem, side === "sell" && s.orderChoiceDown)}
          onClick={() => setSide("sell")}
        >
          Sell
        </button>
      </div>

      <LimitLevel
        kind={kind}
        name={side === "buy" ? "Buy at" : "Sell at"}
        place={place}
        onPlace={(next) => setPlaces((was) => ({ ...was, [kind]: next }))}
        priceNow={open.price}
        capNow={open.cap}
        unit={unit}
        onUnit={onUnit}
      />

      <div>
        <div className={s.orderLabel}>Amount</div>
        <div className={s.orderChips} role="radiogroup" aria-label="Amount">
          {side === "buy"
            ? BUY_AMOUNTS.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  role="radio"
                  aria-checked={usd === amount}
                  className={cn(s.orderChip, usd === amount && s.orderChipOn)}
                  onClick={() => setUsd(amount)}
                >
                  ${amount}
                </button>
              ))
            : SELL_SHARES.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  role="radio"
                  aria-checked={share === pct}
                  className={cn(s.orderChip, share === pct && s.orderChipOn)}
                  onClick={() => setShare(pct)}
                >
                  {pct}%
                </button>
              ))}
        </div>
      </div>

      <ShowOnChart id="limit-on-chart" drawn={drawn} onDrawn={onDrawn} />

      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <SlideToConfirm
            label="Slide to place order"
            side={side}
            ready
            busy={false}
            onConfirm={() => {
              onPlace(side === "buy" ? { kind, priceUsd: level, usd, pct: null } : { kind, priceUsd: level, usd: null, pct: share });
              onClose();
            }}
          />
        </div>
      </div>

      {orders.length > 0 ? (
        <ul className={s.orderList}>
          {orders.map((o) => (
            <li key={o.id} className={s.orderItem}>
              <span className={s.orderItemDot} style={{ background: ORDER_TONE[o.kind] === "up" ? UP : DOWN }} aria-hidden="true" />
              <span className={s.orderItemWords}>{words(o)}</span>
              <button type="button" className={s.orderItemX} aria-label={`Cancel: ${words(o)}`} onClick={() => onCancel(o.id)}>
                <X size={16} strokeWidth={2.4} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </ChartSheet>
  );
}

/** The "TP/SL" drawer: a take profit and a stop loss, either or both, each
 *  set by the gain it is to sell at. Each sells the whole position. */
export function TakeProfitStopDrawer({
  priceNow,
  capNow,
  heldUsd,
  entryUsd,
  drawn,
  onDrawn,
  takeProfit,
  stopLoss,
  onSave,
  onClose,
}: Held &
  Drawn & {
  priceNow: number;
  capNow: number | null;
  /** The levels already kept, as prices. Null: none. */
  takeProfit: number | null;
  stopLoss: number | null;
  /** What the slide sets, for each level: a price, null for "Off", or
   *  nothing at all for a level that was not moved (it stays as it is kept). */
  onSave: (levels: { takeProfit?: number | null; stopLoss?: number | null }) => void;
  onClose: () => void;
}) {
  // The bars are laid out once, as the drawer opens: what gains are counted
  // from, the gains each bar offers, and the places the kept levels are
  // nearest. A price that ticks while the drawer is open does not move them
  // under the thumb.
  const [open] = useState(() => {
    // Gains are counted from the reader's average entry where they hold the
    // token and it is on record, else from today's price.
    const base = gainBase(heldUsd != null && heldUsd > 0 ? entryUsd : null, priceNow);
    const tpPlaces = gainPlaces("take-profit", base, priceNow);
    const slPlaces = gainPlaces("stop-loss", base, priceNow);
    const start = (places: readonly number[], keptUsd: number | null) => {
      const at = keptUsd != null ? nearestPlace(places, gainOf(base, keptUsd)) : null;
      return at === null ? 0 : at + 1;
    };
    return { base, now: priceNow, cap: capNow, tpPlaces, slPlaces, tpStart: start(tpPlaces, takeProfit), slStart: start(slPlaces, stopLoss) };
  });
  const [tp, setTp] = useState(open.tpStart);
  const [sl, setSl] = useState(open.slStart);
  const tpMoved = tp !== open.tpStart;
  const slMoved = sl !== open.slStart;
  const kept = takeProfit !== null || stopLoss !== null;
  const priceOf = (places: readonly number[], place: number) => (place === 0 ? null : gainLevel(open.base, places[place - 1]));
  // Nothing kept and both bars on Off: there is nothing to set yet.
  const ready = kept || tpMoved || slMoved;

  return (
    <ChartSheet title="TP / SL" onClose={onClose} wide>
      <Standing heldUsd={heldUsd} entryUsd={entryUsd} priceNow={priceNow} capNow={capNow} />
      <GainLevel
        kind="take-profit"
        name="Take profit"
        places={open.tpPlaces}
        place={tp}
        onPlace={setTp}
        kept={tpMoved ? null : takeProfit}
        baseUsd={open.base}
        priceNow={open.now}
        capNow={open.cap}
      />
      <GainLevel
        kind="stop-loss"
        name="Stop loss"
        places={open.slPlaces}
        place={sl}
        onPlace={setSl}
        kept={slMoved ? null : stopLoss}
        baseUsd={open.base}
        priceNow={open.now}
        capNow={open.cap}
      />
      <ShowOnChart id="exit-on-chart" drawn={drawn} onDrawn={onDrawn} />

      <div className={s.orderFoot}>
        {kept ? (
          <button
            type="button"
            className={s.orderClear}
            onClick={() => {
              onSave({ takeProfit: null, stopLoss: null });
              onClose();
            }}
          >
            Clear
          </button>
        ) : null}
        <div className={s.orderSlideTo}>
          <SlideToConfirm
            label={ready ? "Slide to set" : "Set a level"}
            side="buy"
            ready={ready}
            busy={false}
            onConfirm={() => {
              // A level that was not moved is left exactly as it is kept.
              onSave({
                ...(tpMoved ? { takeProfit: priceOf(open.tpPlaces, tp) } : {}),
                ...(slMoved ? { stopLoss: priceOf(open.slPlaces, sl) } : {}),
              });
              onClose();
            }}
          />
        </div>
      </div>
    </ChartSheet>
  );
}
