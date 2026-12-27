"use client";

// The two drawers of a chart's orders: Limit order and TP / SL. The clock in the
// page's top row opens the choice of the two, and the expanded chart has a button
// for each (OrderMenu). A perps market's limit order drawer is made of the same
// parts (features/perps/phone/PerpLimitDrawer).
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
// THE LIMIT ORDER DRAWER, AS HE SETTLED IT (2026-12-24, over a picture of it
// with its own take profit and stop, "the reference photo I liked best"):
// "just one limit order per chart. The reason for this is display room ...
// Take away the quick buy usd amount completely from this graphic. Add in the
// quick buy lightning bolt featur[e] [to] the right of the slide button at the
// bottom. If the quick buy is toggled on and it's glowing. Then it's just a
// green set limit order button that fires the amount the[y] have preset in the
// quick buy drawer. If the lightning bolt is dark and not activated it becomes
// a set limit order button that take[s] them to the screen where they choose
// the[i]r usd amount and then they slide to confirm limit order at the
// bottom." So the drawer has everything about the order but its size, and the
// page takes it from there (`onSet`).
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
//   a limit      "TP / SL", the same switch as "Show on chart", brings in the
//   buy's own    two bars of the TP / SL drawer, their gains counted from the
//   exits        price the order would buy at.
//   on the       "Show on chart" and the app's own switch, at the right over
//   chart        the slide: the target chart's "Auto sell" row (FilterSwitch,
//                the trade settings' switch). Each drawer's switch is for its
//                own orders' lines on the chart, and it acts as it is thrown:
//                it is no part of what the slide places.
//   setting it   a limit order: the page's own Buy button and bolt, side by
//                side. The bolt is Quick Buy, the app's one switch. A take
//                profit and a stop: the buy screen's slide bar
//                (SlideToConfirm), in place of a button to tap ("make it a
//                slide to execute market order button").
//   the order    an order already set stands here in place of the form: what
//   once set     it will do and how far off it is, with a pencil and an X.
//                Founder, 2026-12-24: "there should be a way for a user to
//                edit or cancel a limit order that has not filled yet ... an
//                edit button/ pencil icon and there should be a close/ cancel
//                button even if it's and X and then the modal make them slide
//                button to close style action to avoid mistakes. There should
//                be an edit pencil icon inside the TP/SL drawer as well." The
//                pencil opens the order in its form, on its own figures; the
//                X only brings out the slide that cancels it. Once a limit buy
//                has filled there is what it has made and a slide to sell it
//                ("let's bring back the slide to sell bar for that one").
// A level is never typed: a bar cannot be mistyped by three zeros, and its
// places all stand on the side of today's price that order waits on.
//
// WHAT SETTING ONE DOES. The page keeps the order with useTokenOrders and the
// chart draws it as a level. That is the whole of it today: orderMath.ts says,
// in capitals, that nothing fills an order yet and why, and the page offers
// the two buttons on sample tokens only for that reason. This file is
// where a real order is set from once the order system exists: `onSet`,
// `onCancel`, `onSell` and `onSave` are the only things it calls. An edit is a
// `onSet` that names the order it takes the place of (`was`): a real one has to
// be one act on the server, and refused if the order has filled meanwhile.

import { useState } from "react";
import { ChevronsUpDown, Pencil, X, Zap } from "lucide-react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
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
  type GainTerms,
  type LevelUnit,
  type LimitKind,
  type TokenOrder,
} from "./orderMath";
import s from "./phoneToken.module.css";
import { pctAbs, usdCompact, usdCompact3, usdFull, usdPrice } from "./phoneTokenMath";
import t from "./phoneTrade.module.css";
import { perpUsdText } from "./targetPick";
import { SlideBar } from "./SlideBar";
import { SlideToConfirm } from "./SlideToConfirm";

const UP = "#4ade80";
const DOWN = "#fb7185";
/** The gains a limit buy's own take profit and stop open on, once they are
 *  switched on. */
const EXIT_START: Record<ExitKind, number> = { "take-profit": 50, "stop-loss": -20 };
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
  /** What today's price is called, where that is not its price: "Floor". */
  priceName?: string;
}

/** Where the reader stands, small and grey under the drawer's title: their
 *  own position in the token (its value and its gain, and its average entry)
 *  beside today's market cap and price. A perps trade's has the price it would
 *  be liquidated at in place of a market cap. */
export function Standing({ heldUsd, entryUsd, priceNow, capNow, terms, priceName = "Price" }: Held & { priceNow: number; capNow: number | null; terms?: GainTerms }) {
  const holds = heldUsd != null && heldUsd > 0;
  const entry = holds && entryUsd != null && entryUsd > 0 ? entryUsd : null;
  const gain = entry != null ? gainOf(entry, priceNow, terms) : null;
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
            {entry == null ? "\u2014" : cap != null ? `${usdCompact(cap * (entry / priceNow), 1)} MC` : terms ? perpUsdText(entry) : usdPrice(entry)}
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
          <em>{priceName}</em>
          {terms ? perpUsdText(priceNow) : usdPrice(priceNow)}
        </span>
        {terms?.liqUsd != null ? (
          <span>
            <em>Liq.</em>
            {perpUsdText(terms.liqUsd)}
          </span>
        ) : null}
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

export function ShowOnChart({ id, drawn, onDrawn }: Drawn & { id: string }) {
  return (
    <div className={s.orderShow}>
      <label htmlFor={id} className={s.orderShowName}>
        Show on chart
      </label>
      <FilterSwitch id={id} checked={drawn} onChange={onDrawn} ariaLabel="Show on chart" box="h-9 w-11" />
    </div>
  );
}

/** How far a level is from today's price: "5% under", "10% over". */
export function awayWords(priceNow: number, level: number): string {
  const away = gainOf(priceNow, level);
  const far = Math.abs(away) >= 10 ? Math.round(Math.abs(away)) : Math.round(Math.abs(away) * 10) / 10;
  return `${far}% ${away > 0 ? "over" : "under"}`;
}

/** One limit order's level: its field (name, figure, the unit's small arrows)
 *  over its bar, with the distance from today's price in the box beside it. */
export function LimitLevel({
  kind,
  name,
  steps = LEVEL_STEPS[kind],
  place,
  onPlace,
  kept,
  priceNow,
  capNow,
  unit,
  onUnit,
  say,
}: {
  kind: LimitKind;
  name: string;
  /** The distances its bar has, in percent from today's price. */
  steps?: readonly number[];
  /** The place the handle is on. */
  place: number;
  onPlace: (place: number) => void;
  /** The level of an order being edited, while its bar has not been moved: it
   *  is shown as it was set, not as the bar's nearest place. */
  kept: number | null;
  /** Today's price: the level is a distance from it. */
  priceNow: number;
  /** Today's market cap, where the token has one: the level can be read as
   *  the market cap its price is. */
  capNow: number | null;
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
  /** How its price is written, where that is not a token's way. */
  say?: (priceUsd: number) => string;
}) {
  const pct = steps[place];
  const canCap = capNow != null && capNow > 0;
  const inCap = canCap && unit === "mc";
  const level = kept ?? levelAt(kind, priceNow, pct);
  const figure = say ? say(level) : levelText(level, inCap ? "mc" : "usd", priceNow, capNow);
  const [number, word] = (kept != null ? awayWords(priceNow, kept) : stepWords(kind, pct)).split(" ");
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
export function GainLevel({
  kind,
  name,
  places,
  place,
  onPlace,
  kept,
  baseUsd,
  priceNow,
  capNow,
  terms,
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
  terms?: GainTerms;
}) {
  const level = kept ?? (place > 0 ? gainLevel(baseUsd, places[place - 1], terms) : null);
  const gain = kept != null ? gainOf(baseUsd, kept, terms) : place > 0 ? places[place - 1] : null;
  const metrics = level == null ? null : terms ? perpUsdText(level) : levelMetrics(level, priceNow, capNow);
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

/** The pencil and the X of an order that is set. The pencil opens the order in
 *  its form. The X cancels nothing: it brings out the slide that does, and
 *  puts it away again. */
export function OrderTools({ words, ending, onEnding, onEdit }: { words: string; ending: boolean; onEnding: (on: boolean) => void; onEdit: () => void }) {
  return (
    <div className={s.limitTradeTools}>
      <button type="button" className={s.limitTradeTool} aria-label={`Edit: ${words}`} onClick={onEdit}>
        <Pencil size={16} strokeWidth={2.2} />
      </button>
      <button type="button" className={s.limitTradeTool} aria-label={`Cancel: ${words}`} aria-expanded={ending} onClick={() => onEnding(!ending)}>
        <X size={18} strokeWidth={2.4} />
      </button>
    </div>
  );
}

/** The slide the X brings out: nothing is cancelled by a tap. One that has to
 *  be sent somewhere (a perps trade's) waits for its answer. */
export function CancelSlide({ onCancel }: { onCancel: () => void | Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={s.limitTradeSlide}>
      <SlideToConfirm
        label={busy ? "Cancelling\u2026" : "Slide to cancel"}
        side="sell"
        ready={!busy}
        busy={busy}
        onConfirm={() => {
          const sent = onCancel();
          if (!sent) return;
          setBusy(true);
          void sent.finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

/** The limit order, once it is set. Waiting: what it will do and how far
 *  today's price is from it, its pencil and its X. Filled: what it has made,
 *  and the slide that sells it before its take profit or its stop does. */
function LimitTrade({
  order,
  words,
  priceNow,
  onEdit,
  onCancel,
  onSell,
}: {
  order: TokenOrder;
  words: string;
  priceNow: number;
  onEdit: (id: string) => void;
  onCancel: (id: string) => void;
  onSell: (order: TokenOrder) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const filled = order.filledAt != null;
  const gain = gainOf(order.priceUsd, priceNow);
  return (
    <div className={s.limitTrade}>
      <div className={s.limitTradeRow}>
        <span className={s.limitTradeWords}>{words}</span>
        {filled ? (
          <span className={s.limitTradeGain} style={{ color: gain >= 0 ? UP : DOWN }}>
            {gain >= 0 ? "\u25b2" : "\u25bc"} {pctAbs(gain)}
          </span>
        ) : (
          <OrderTools words={words} ending={ending} onEnding={setEnding} onEdit={() => onEdit(order.id)} />
        )}
      </div>
      {!filled || order.tpPct != null || order.slPct != null ? (
        <div className={s.limitTradeExits}>
          {filled ? null : <span>{awayWords(priceNow, order.priceUsd)}</span>}
          {order.tpPct != null ? <span>TP {gainText(order.tpPct)}</span> : null}
          {order.slPct != null ? <span>SL {gainText(order.slPct)}</span> : null}
        </div>
      ) : null}
      {/* Two slides that must never be one: an order can fill under a thumb
          that is sliding to cancel it, and that slide must not end as a sale. */}
      {!filled && ending ? <CancelSlide key="cancel" onCancel={() => onCancel(order.id)} /> : null}
      {filled ? (
        <div key="sell" className={s.limitTradeSlide}>
          <SlideToConfirm
            label={busy ? "Selling\u2026" : "Slide to sell"}
            side="sell"
            ready={!busy}
            busy={busy}
            onConfirm={() => {
              setBusy(true);
              void onSell(order).finally(() => setBusy(false));
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A limit order as its drawer hands it over: all of it but its size, which
 *  is the bolt's preset or the buy screen's figure (PhoneTokenPage). `was` is
 *  the order it takes the place of, where the pencil opened it: that order's
 *  size is kept unless the buy screen changes it. */
export type LimitPlan = Pick<TokenOrder, "priceUsd" | "tpPct" | "slPct"> & { kind: LimitKind; was?: TokenOrder };

/** The form: a new limit order, or (`from`) the one that waits, opened on its
 *  own figures by its pencil. */
function LimitForm({
  from,
  priceNow,
  capNow,
  unit,
  onUnit,
  drawn,
  onDrawn,
  canSell,
  quickOn,
  onQuick,
  onSet,
}: Drawn & {
  from?: TokenOrder;
  priceNow: number;
  capNow: number | null;
  unit: LevelUnit;
  onUnit: (unit: LevelUnit) => void;
  canSell: boolean;
  quickOn: boolean;
  onQuick: (on: boolean) => void;
  onSet: (plan: LimitPlan) => void;
}) {
  const [side, setSide] = useState<"buy" | "sell">(from?.kind === "limit-sell" ? "sell" : "buy");
  const kind: LimitKind = side === "buy" ? "limit-buy" : "limit-sell";
  // The level is a distance from the price as the drawer opened: a price that
  // ticks while it is open (the page's is live on LIVE) does not move the
  // figure under the thumb. The small print above still reads the live one.
  const [open] = useState(() => {
    const at = {
      "limit-buy": LEVEL_STEPS["limit-buy"].indexOf(LEVEL_START["limit-buy"]),
      "limit-sell": LEVEL_STEPS["limit-sell"].indexOf(LEVEL_START["limit-sell"]),
    };
    if (from) {
      const away = gainOf(priceNow, from.priceUsd);
      at[kind] = nearestPlace(LEVEL_STEPS[kind], kind === "limit-buy" ? -away : away) ?? at[kind];
    }
    return { price: priceNow, cap: capNow, at };
  });
  // Each side keeps the place its own bar was left on.
  const [places, setPlaces] = useState(open.at);
  const place = places[kind];
  const kept = from?.kind === kind && place === open.at[kind] ? from.priceUsd : null;
  const level = kept ?? levelAt(kind, open.price, LEVEL_STEPS[kind][place]);
  // A limit buy's own exits: off until switched on. Their gains are counted
  // from the level itself, so the places are the same wherever it stands.
  const carried = from?.tpPct != null || from?.slPct != null;
  const [exits, setExits] = useState(carried);
  const exitPlaces = { "take-profit": gainPlaces("take-profit", level, level), "stop-loss": gainPlaces("stop-loss", level, level) };
  const carriedPct = { "take-profit": from?.tpPct ?? null, "stop-loss": from?.slPct ?? null };
  const [exitStart] = useState(() => {
    const at = (exit: ExitKind) => {
      const own = carriedPct[exit];
      if (!carried) return exitPlaces[exit].indexOf(EXIT_START[exit]) + 1;
      return own == null ? 0 : (nearestPlace(exitPlaces[exit], own) ?? -1) + 1;
    };
    return { "take-profit": at("take-profit"), "stop-loss": at("stop-loss") };
  });
  const [exitAt, setExitAt] = useState(exitStart);
  /** The gain an exit is on: the order's own until its bar is moved. */
  const exitPct = (exit: ExitKind): number | null => {
    if (exitAt[exit] === exitStart[exit] && carriedPct[exit] != null) return carriedPct[exit];
    return exitAt[exit] > 0 ? exitPlaces[exit][exitAt[exit] - 1] : null;
  };
  const withExits = side === "buy" && exits;
  const exitBar = (exit: ExitKind, name: string) => {
    const own = exitAt[exit] === exitStart[exit] ? carriedPct[exit] : null;
    return (
      <GainLevel
        kind={exit}
        name={name}
        places={exitPlaces[exit]}
        place={exitAt[exit]}
        onPlace={(next) => setExitAt((was) => ({ ...was, [exit]: next }))}
        kept={own != null ? gainLevel(level, own) : null}
        baseUsd={level}
        priceNow={open.price}
        capNow={open.cap}
      />
    );
  };

  return (
    <>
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
        kept={kept}
        priceNow={open.price}
        capNow={open.cap}
        unit={unit}
        onUnit={onUnit}
      />

      <div className={s.orderSwitches}>
        {side === "buy" ? (
          <div className={s.orderShow}>
            <label htmlFor="limit-exits" className={s.orderShowName}>
              TP / SL
            </label>
            <FilterSwitch id="limit-exits" checked={exits} onChange={setExits} ariaLabel="Take profit and stop loss" box="h-9 w-11" />
          </div>
        ) : null}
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
          className={cn(s.buy, side === "sell" && s.orderSetSell)}
          onClick={() =>
            onSet({
              kind,
              priceUsd: level,
              ...(withExits ? { tpPct: exitPct("take-profit"), slPct: exitPct("stop-loss") } : {}),
              ...(from?.kind === kind ? { was: from } : {}),
            })
          }
        >
          {from ? "Update limit order" : "Set limit order"}
        </button>
        {/* The page's own bolt, beside its own Buy button: one switch. */}
        <button type="button" className={cn(s.bolt, quickOn && t.boltOn)} aria-label="Quick Buy" aria-pressed={quickOn} onClick={() => onQuick(!quickOn)}>
          <Zap size={20} strokeWidth={0} fill="currentColor" />
        </button>
      </div>
    </>
  );
}

/** The clock's drawer: one limit order, a buy or a sell of what is held, or
 *  the one already set. */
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
  quickOn,
  onQuick,
  onSet,
  onCancel,
  onSell,
  say,
  priceName,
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
  /** The limit order already set for this token, if any. (A list only
   *  because a browser can still hold more than one from before there was
   *  one per chart: each of those can be cancelled here.) */
  orders: readonly TokenOrder[];
  /** Quick Buy is on: the bolt glows, and "Set limit order" fires. */
  quickOn: boolean;
  onQuick: (on: boolean) => void;
  onSet: (plan: LimitPlan) => void;
  onCancel: (id: string) => void;
  /** Sell what a filled limit buy bought. */
  onSell: (order: TokenOrder) => Promise<void>;
  /** An order in words, where it is not for dollars of a token. */
  say?: (order: TokenOrder) => string;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  // An order that fills while it is being edited is not one to edit any more:
  // the drawer goes back to what it has become.
  const from = orders.find((o) => o.id === editing && o.filledAt == null);
  const inCap = capNow != null && capNow > 0 && unit === "mc";
  const words = (o: TokenOrder) => say?.(o) ?? orderWords(o, inCap ? `${levelText(o.priceUsd, "mc", priceNow, capNow)} MC` : undefined);

  return (
    <ChartSheet title={from ? "Edit limit order" : "Limit order"} onClose={onClose} wide>
      <Standing heldUsd={heldUsd} entryUsd={entryUsd} priceNow={priceNow} capNow={capNow} priceName={priceName} />
      {from || orders.length === 0 ? (
        <LimitForm
          key={from?.id ?? "new"}
          from={from}
          priceNow={priceNow}
          capNow={capNow}
          unit={unit}
          onUnit={onUnit}
          drawn={drawn}
          onDrawn={onDrawn}
          canSell={canSell}
          quickOn={quickOn}
          onQuick={onQuick}
          onSet={onSet}
        />
      ) : (
        <>
          {orders.map((o) => (
            <LimitTrade key={o.id} order={o} words={words(o)} priceNow={priceNow} onEdit={setEditing} onCancel={onCancel} onSell={onSell} />
          ))}
          <ShowOnChart id="limit-on-chart" drawn={drawn} onDrawn={onDrawn} />
        </>
      )}
    </ChartSheet>
  );
}

/** The take profit and the stop, once they are set: the gain each sells at and
 *  what it comes to, with one pencil and one X for the two. */
function ExitTrade({
  takeProfit,
  stopLoss,
  baseUsd,
  priceNow,
  capNow,
  terms,
  onEdit,
  onCancel,
}: {
  takeProfit: number | null;
  stopLoss: number | null;
  /** What a gain is counted from (orderMath.gainBase). */
  baseUsd: number;
  priceNow: number;
  capNow: number | null;
  terms?: GainTerms;
  onEdit: () => void;
  onCancel: () => void | Promise<unknown>;
}) {
  const [ending, setEnding] = useState(false);
  const rows = [
    { name: "TP", level: takeProfit },
    { name: "SL", level: stopLoss },
  ].flatMap(({ name, level }) => (level == null ? [] : [{ name, level, gain: gainOf(baseUsd, level, terms) }]));
  return (
    <div className={s.limitTrade}>
      <div className={s.exitTrade}>
        <div className={s.exitTradeRows}>
          {rows.map(({ name, level, gain }) => (
            <div key={name} className={s.exitTradeRow}>
              <span>{name}</span>
              <span style={{ color: gain > 0 ? UP : gain < 0 ? DOWN : "#fff" }}>{gainText(gain)}</span>
              <span className={s.orderMetrics}>{terms ? perpUsdText(level) : levelMetrics(level, priceNow, capNow)}</span>
            </div>
          ))}
        </div>
        <OrderTools words={rows.map(({ name, gain }) => `${name} ${gainText(gain)}`).join(", ")} ending={ending} onEnding={setEnding} onEdit={onEdit} />
      </div>
      {ending ? <CancelSlide onCancel={onCancel} /> : null}
    </div>
  );
}

/** What the TP / SL slide hands over, for each level it moved: null for "Off".
 *  A level it does not name was not moved, and stays as it is kept. */
export interface ExitLevels {
  takeProfit?: number | null;
  stopLoss?: number | null;
}

/** The two bars of the TP / SL drawer and its slide: a new pair, or the one
 *  that is set, opened by its pencil. */
function ExitForm({
  priceNow,
  capNow,
  heldUsd,
  entryUsd,
  drawn,
  onDrawn,
  takeProfit,
  stopLoss,
  terms,
  onSave,
  onClose,
}: Held &
  Drawn & {
  priceNow: number;
  capNow: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
  terms?: GainTerms;
  onSave: (levels: ExitLevels, gains: ExitLevels) => void | Promise<boolean>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // The bars are laid out once, as they are opened: what gains are counted
  // from, the gains each bar offers, and the places the kept levels are
  // nearest. A price that ticks while the drawer is open does not move them
  // under the thumb.
  const [open] = useState(() => {
    // Gains are counted from the reader's average entry where they hold the
    // token and it is on record, else from today's price.
    const base = gainBase(heldUsd != null && heldUsd > 0 ? entryUsd : null, priceNow);
    const tpPlaces = gainPlaces("take-profit", base, priceNow, terms);
    const slPlaces = gainPlaces("stop-loss", base, priceNow, terms);
    const start = (places: readonly number[], keptUsd: number | null) => {
      const at = keptUsd != null ? nearestPlace(places, gainOf(base, keptUsd, terms)) : null;
      return at === null ? 0 : at + 1;
    };
    return { base, now: priceNow, cap: capNow, tpPlaces, slPlaces, tpStart: start(tpPlaces, takeProfit), slStart: start(slPlaces, stopLoss) };
  });
  const [tp, setTp] = useState(open.tpStart);
  const [sl, setSl] = useState(open.slStart);
  const tpMoved = tp !== open.tpStart;
  const slMoved = sl !== open.slStart;
  const kept = takeProfit !== null || stopLoss !== null;
  const priceOf = (places: readonly number[], place: number) => (place === 0 ? null : gainLevel(open.base, places[place - 1], terms));
  // Nothing kept and both bars on Off: there is nothing to set yet.
  const ready = kept || tpMoved || slMoved;

  return (
    <>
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
        terms={terms}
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
        terms={terms}
      />
      <ShowOnChart id="exit-on-chart" drawn={drawn} onDrawn={onDrawn} />

      <div className={s.orderFoot}>
        <div className={s.orderSlideTo}>
          <SlideToConfirm
            label={busy ? "Setting\u2026" : kept ? "Slide to update" : ready ? "Slide to set" : "Set a level"}
            side="buy"
            ready={ready && !busy}
            busy={busy}
            onConfirm={() => {
              // A level that was not moved is left exactly as it is kept.
              const sent = onSave(
                {
                  ...(tpMoved ? { takeProfit: priceOf(open.tpPlaces, tp) } : {}),
                  ...(slMoved ? { stopLoss: priceOf(open.slPlaces, sl) } : {}),
                },
                {
                  ...(tpMoved ? { takeProfit: open.tpPlaces[tp - 1] ?? null } : {}),
                  ...(slMoved ? { stopLoss: open.slPlaces[sl - 1] ?? null } : {}),
                }
              );
              if (!sent) {
                onClose();
                return;
              }
              // One that has to be sent stays open until it is set.
              setBusy(true);
              void sent.then((set) => (set ? onClose() : setBusy(false)));
            }}
          />
        </div>
      </div>
    </>
  );
}

/** The "TP/SL" drawer: a take profit and a stop loss, either or both, each
 *  set by the gain it is to sell at, or the ones already set. Each sells the
 *  whole position. With `terms` it is a perps trade's: the gain is on the
 *  margin, and what it sets is sent (`onSave` and `onCancel` answer). */
export function TakeProfitStopDrawer({
  onCancel,
  onClose,
  ...rest
}: Held &
  Drawn & {
  priceNow: number;
  capNow: number | null;
  /** The levels already kept, as prices. Null: none. */
  takeProfit: number | null;
  stopLoss: number | null;
  terms?: GainTerms;
  /** What the slide sets, as prices and as the gains they are. An answer to
   *  wait for says whether it was set. */
  onSave: (levels: ExitLevels, gains: ExitLevels) => void | Promise<boolean>;
  /** Both of them, cancelled. */
  onCancel: () => void | Promise<unknown>;
  onClose: () => void;
}) {
  const { heldUsd, entryUsd, priceNow, capNow, takeProfit, stopLoss, terms, drawn, onDrawn, priceName } = rest;
  const [editing, setEditing] = useState(false);
  const kept = takeProfit !== null || stopLoss !== null;
  return (
    <ChartSheet title={kept && editing ? "Edit TP / SL" : "TP / SL"} onClose={onClose} wide>
      <Standing heldUsd={heldUsd} entryUsd={entryUsd} priceNow={priceNow} capNow={capNow} terms={terms} priceName={priceName} />
      {editing || !kept ? (
        <ExitForm {...rest} onClose={onClose} />
      ) : (
        <>
          <ExitTrade
            takeProfit={takeProfit}
            stopLoss={stopLoss}
            baseUsd={gainBase(heldUsd != null && heldUsd > 0 ? entryUsd : null, priceNow)}
            priceNow={priceNow}
            capNow={capNow}
            terms={terms}
            onEdit={() => setEditing(true)}
            onCancel={onCancel}
          />
          <ShowOnChart id="exit-on-chart" drawn={drawn} onDrawn={onDrawn} />
        </>
      )}
    </ChartSheet>
  );
}
