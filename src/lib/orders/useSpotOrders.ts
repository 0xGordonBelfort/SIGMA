"use client";

// Spot orders on ONE asset, for the screen that shows its chart: the account's
// limit orders and take profit / stop loss on it, as the server keeps them,
// and the only ways a screen may change them. The phone token page's
// `useTokenOrders` is fed from this (orders, place, cancel, clear).
//
// ── WHAT A SCREEN MAY SHOW, AND WHEN ──
// The founder's rule for a control (2026-10-19, pinned by
// scripts/verify-honest-actions.ts): each one is "wired to the real server
// path (success only after it answers ok) or hidden until it can be". Here
// that is:
//
//   available   There is something real to offer here. FALSE until the first
//               list has answered ok; false when the server says orders are
//               not on offer (nobody signed in, the orders tables not there
//               yet); and false while no order can be placed (`placing` or
//               `watching` false in `system`: an order nobody watches is not
//               kept) unless the account already has an order that stands on
//               this asset, which its owner must still be able to see and take
//               down. THE SCREEN HIDES ITS TWO ORDER BUTTONS WHILE THIS IS
//               FALSE. Nothing here guesses that orders work. (The list
//               itself answers whatever is switched off, and says so in
//               `system`.)
//               Once a list has answered, "not on offer" must be heard THREE
//               times in a row, seconds apart, to be believed: a few refused
//               reads (a session being renewed) do not take a live stop off
//               its owner's screen. Until then what was read stays, with the
//               reason in `error`.
//   orders      only what the server sent. Nothing is added before the server
//               answered: there is no order on the chart that the server does
//               not hold. No order is kept in the browser between visits.
//   chart       what the chart draws of them (view.ts `chartOrders`): the ones
//               that can still act, and the limit buys that have filled and
//               are still HELD. A buy and the take profit and stop it carried
//               are one order there.
//   justFilled  the orders that filled a short while ago, or since this browser
//               last saw them standing, and that it has not shown its owner
//               yet: for a screen that says so once. `sawFill` when it has.
//               (Which fills were shown, and which orders were seen standing,
//               is all this hook keeps in the browser.)
//   place, cancel, putAway, clear
//               resolve `ok: true` ONLY after the server answered ok, and as
//               soon as it did: the server's own copy of the order is laid in,
//               and the list is read again behind the answer. A refusal
//               resolves `ok: false` with the server's sentence. While nobody
//               answers they go on asking, for two minutes, and the control
//               goes on saying what it is doing; after that, `unsure`.
//               An order is CHANGED by placing the new one with `replaces`,
//               the id of the old one: one takes the other's place, or the new
//               one is refused and the old one stands. Never a cancel and then
//               a placement: between those two there would be neither.
//               `cancel` takes down an order that waits, and NEVER touches a
//               buy that has filled (it is refused, and its stop stands).
//               `putAway` is for that buy: it is held no longer, and the take
//               profit and stop it carried end with it. Two calls, because one
//               that guessed which was meant could take a new stop down.
//               Each acts on the asset it was drawn for, whatever the page has
//               moved on to since.
//   watched(o)  whether the watcher judged this order against a fresh price
//               lately (of a buy that is held: the exits drawn on it). A screen
//               that draws an order as armed draws this too: a stop that looks
//               armed while nothing is looking at it is the worst case of the
//               rule above. It turns false by itself as time passes with no
//               fresh look.
//   system      what the server will and will not do right now. `placing`
//               false: a new order and a slide are both refused, so a screen
//               offers neither (an order already placed can still be
//               cancelled). `watching` false: nothing is being watched, and a
//               new order is refused; one that is READY can still be slid.
//               `fillsWhileAway` true: an order that says `fillsItself` is
//               filled by Sigma, whoever is on the page, and gets no slide.
//               Every other one is its owner's to slide; and where it is false,
//               so are all of them: nothing trades while the owner is away, and
//               no screen may say it does.
//   permission  what lets an order fill by itself: what its owner has said of
//               that, and the two ways to say it (usePermission.ts).
//   fill        the one slide (fillFlow.ts), for this asset's orders only. Its
//               result is the server's word on the order; an engine's "done"
//               alone never fills one.
//
// ── DOLLARS ──
// With `opts.dollars`, the app's own two swaps, an order is paid for from its owner's
// dollars wherever their wallet has too little of the chain's coin, and what it leaves
// goes back into them (dollars.ts). `place` then takes as long as the swap does, and
// only its answer says that an order stands. Without them, as on a test network, an
// order is paid with what lies in the wallet.
//
// ── WHEN THE SERVER IS ASKED AGAIN ──
// While the page is visible and the asset has a live order, the server is
// asked to look again every `pollMs`, so an open page sees an order become
// ready within seconds. So is the list, after a read that failed. Otherwise a
// page asks only once a minute, and less often where orders are not on offer:
// enough for one that was refused for a moment, or whose owner placed an order
// on another device, to come right by itself. One read at a time, never while
// the tab is hidden, slower after a failure, and stopped when the asset changes
// or the page goes. Whatever a slide still owes the server, on this asset or
// not, is sent meanwhile at a pace of its own (fillFlow.ts, WHAT IS OWED).

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  asOrdersError,
  beginFill,
  cancelOrder,
  checkOrders,
  getOrder,
  listOrders,
  newOrderKey,
  notDone,
  placeOrder,
  putAwayOrder,
  reportFill,
  sendUntilAnswered,
  serverNow,
  stillWanted,
  tapTime,
  type NotDone,
  type OrdersError,
  type OrdersList,
  type PlacedOrderAnswer,
  type Sent,
} from "./client";
import { LIMIT_ORDER_LASTS_MS } from "./constants";
import { refusal } from "./copy";
import type { DollarSwaps } from "./dollars";
import { changedElsewhere, usePageVisible } from "./errand";
import {
  owesReports,
  runFill,
  sendOwedReports,
  subscribeOwed,
  type FillApi,
  type FillResult,
  type RunFillArgs,
  type TradeLike,
} from "./fillFlow";
import {
  ONE_PER_ASSET,
  ORDER_SIDE,
  assetKey,
  isLive,
  placeOf,
  type CoinWords,
  type OrderAsset,
  type OrderKind,
  type OrderSystemView,
  type PlaceOrderInput,
  type SpotOrderView,
} from "./types";
import { placeInDollars, useDollars } from "./useDollars";
import { usePermission, type OrderPermission } from "./usePermission";
import { chartOrders, isDrawnWatched, laysAlone, type ChartOrder } from "./view";

// ─────────────────────────── the figures ───────────────────────────

/** How often an open page asks the server to look, unless told otherwise. */
export const ORDERS_POLL_MS = 10_000;
/** Never faster than this, whatever a caller asks for. */
export const ORDERS_MIN_POLL_MS = 5_000;
/** The slowest it gets after failures. */
const MAX_BACKOFF_MS = 60_000;
/** How soon a page that could not be read at all is tried again, the first time. */
const FIRST_AGAIN_MS = 5_000;
/** How often a page with nothing to follow asks for the list, and the slowest
 *  that gets where there is nothing on offer. */
export const QUIET_EVERY_MS = 60_000;
export const QUIET_SLOWEST_MS = 5 * 60_000;
/** How often a page looks whether something it owes is due to be sent again. */
const OWED_TICK_MS = 2_000;
/** How often `watched` is judged again against the clock. */
const WATCH_TICK_MS = 15_000;
/** How many times in a row "not on offer" is heard before it is believed, once
 *  a list has answered. Two within ORDERS_MIN_POLL_MS are one: every tap reads
 *  the list again, and a few quick ones are the same moment. */
export const NOT_ON_OFFER_TIMES = 3;
/** How long after an order filled a screen may still announce it, where this
 *  browser had not seen it standing. */
export const FILL_NEWS_FOR_MS = 60 * 60_000;

// ─────────────────────────── what the hook gives ───────────────────────────

/** An order as a screen drafts it: the phone chart's own fields
 *  (`useTokenOrders().place`), the wallet it is for, and two a screen may add.
 *  (What it may slip by is no screen's to say: Sigma sets that.) */
export interface OrderDraft {
  kind: OrderKind;
  /** The level, in dollars per token. */
  priceUsd: number;
  /** The price on the chart as that level was set. Worth giving for a stock:
   *  for a while after a split the chart and the server may count its shares
   *  differently, and by this the server knows. */
  seenUsd?: number | null;
  /** Dollars: what a buy spends, or a sell's worth. Null: sized by share. */
  usd: number | null;
  /** A sell's share of the position, a whole percent from 1 to 100. Null with `usd`
   *  null too: all of it. */
  pct: number | null;
  /** The wallet this page trades with (its engine's own address): it is to pay
   *  for the order, or holds what that is to sell, and it is looked into before
   *  the order is taken. Null on a stock, which the balance pays for; and where
   *  there is none yet, which the server answers in words. */
  wallet: string | null;
  /** A limit buy's own take profit and stop: the gains in percent on its level,
   *  one over zero and one under it. They start working when it fills. */
  tpPct?: number | null;
  slPct?: number | null;
  /** Milliseconds. Left out or null: a limit order ends by itself after
   *  LIMIT_ORDER_LASTS_MS, a take profit and a stop loss when cancelled. */
  expiresAt?: number | null;
  /** The id of the order this one takes the place of: how a limit order is
   *  CHANGED, in one step, a buy into a sell too. Refused, the old one stands as
   *  it was. (Not needed for
   *  a take profit or a stop: a new one takes the place of the one there, and
   *  this page names what it shows by itself.) */
  replaces?: string | null;
}

export type PlaceResult =
  /** As it stands now: read its `status`. One that was placed, unheard, can have
   *  been cancelled by the time it is asked for again, or have FILLED: it is
   *  shown as filled then, and no other one was placed. */
  | { ok: true; order: SpotOrderView }
  /** `priceUsd`: the price the SERVER judged the level against, where the
   *  refusal is about which side of it the level stands on. */
  | (NotDone & { priceUsd?: number });

export type CancelResult = { ok: true; order: SpotOrderView } | NotDone;

export type ClearResult = { ok: true; cancelled: number } | NotDone;

export interface SpotOrders {
  /** There is something real to offer on this asset: its orders can be read,
   *  and either a new one can be placed and watched or there is one that stands
   *  to show. The screen hides its order buttons while this is false. */
  available: boolean;
  /** The kinds of order the server keeps on this asset (a limit buy only on a
   *  stock; none on a token no order can be placed on). Empty until a list
   *  has said. */
  placeable: readonly OrderKind[];
  /** Can this kind be placed here right now? False while orders are paused or
   *  nothing is watching them. A screen offers a kind's control only where
   *  this is true. (A READY order can be slid while `system.placing` is true,
   *  whatever this says.) */
  canPlace: (kind: OrderKind) => boolean;
  system: OrderSystemView | null;
  /** Orders that fill by themselves: their owner's permission (usePermission.ts). */
  permission: OrderPermission;
  /** The first read has not ended yet. */
  loading: boolean;
  /** Why the last read failed, in a sentence; null when it did not, and null
   *  while orders are simply not on offer. */
  error: string | null;
  /** This asset's orders as the server sent them, newest first: live ones, the
   *  buys that have filled and are held, and the recent ones that have ended. */
  orders: readonly SpotOrderView[];
  /** The ones that can still act and the buys that are held, in the shape the
   *  chart draws. */
  chart: readonly ChartOrder[];
  /** Orders that filled within FILL_NEWS_FOR_MS, or since this browser last saw
   *  them standing, and that `sawFill` has not been called for in it, newest
   *  first. */
  justFilled: readonly SpotOrderView[];
  sawFill: (orderId: string) => void;
  /** Is this order (of `orders` or of `chart`) being watched right now? False
   *  for one the watcher has not judged against a fresh price lately, whatever
   *  its status says. Of a buy that is held it is asked of the exits drawn on
   *  it. */
  watched: (order: { id: string }) => boolean;
  place: (draft: OrderDraft) => Promise<PlaceResult>;
  /** Take down an order that waits. A buy that has filled is refused, and
   *  stays. */
  cancel: (orderId: string) => Promise<CancelResult>;
  /** Put away a buy that has filled: once what it brought in has been sold by
   *  hand, or is to be followed no longer. The take profit and stop it carried
   *  end with it. An order that has not filled is refused, and stays. */
  putAway: (orderId: string) => Promise<CancelResult>;
  /** Cancel the live order(s) of one kind on this asset: its take profit, or
   *  its stop loss (never one that a limit buy carried: that goes with its
   *  buy). Ok only when the server's own list has none left, but for one that
   *  its owner has asked for since. */
  clear: (kind: OrderKind) => Promise<ClearResult>;
  refresh: () => Promise<void>;
  /** Fill a ready order with one slide, through the page's own trade engine
   *  (an engine for THIS asset). */
  fill: (orderId: string, trade: TradeLike, opts?: { confirmTotal?: RunFillArgs["confirmTotal"] }) => Promise<FillResult>;
}

// ─────────────────────────── shared with the account's view ───────────────────────────

/** For how long the same order, asked for again after nobody answered, is the same
 *  placement (client.ts `NOT_ANSWERED`), counted from when its owner was last told
 *  so. */
export const PLACE_AGAIN_MS = 10 * 60_000;

/** A placement that no one has answered yet. */
interface Asked {
  /** What it goes out under, every time. */
  key: string;
  /** The order its page showed there when it was first asked for, which it
   *  names every time too. (A page that has read its list since shows it no
   *  more. Asked again without the name, a stop that had been refused, because
   *  the position was sold, was placed.) */
  shown: string | null;
  /** When its owner first asked for it. */
  since: number;
  /** When they were last told what became of it. */
  at: number;
  /** When a try of it was last given up on. */
  lostAt: number | null;
  /** The one that stands, on other terms, whose place this one is to take: what
   *  that one went out as, and its order. */
  over: { asked: Asked; id: string } | null;
}
/** What this one was to take the place of stands no more: that one has traded,
 *  or its owner has asked for something else since. */
const standsNoMore = ({ code }: OrdersError): boolean => code === "ALREADY_FILLED" || code === "CHANGED_SINCE";
const newAsk = (since: number, shown: string | null, over: Asked["over"] = null): Asked => ({ key: newOrderKey(), shown, since, at: since, lostAt: null, over });

/** The end date an order is asked for with. */
interface Terms {
  expiresAt?: number;
}
/** Does the order that is kept have that one? One that is left out is the
 *  server's own (`OrderDraft`), and not "whichever": an owner who takes the end
 *  date away asks for that. (A page may count a date from the tap: then two taps
 *  ask for two, as far apart as they were.) */
const onTheseTerms = (kept: SpotOrderView, asked: Terms, since: number): boolean => {
  const ends = kept.expiresAt === null ? null : Date.parse(kept.expiresAt);
  if (asked.expiresAt === undefined && ONE_PER_ASSET[kept.kind]) return ends === null;
  if (ends === null) return false;
  return asked.expiresAt === undefined
    ? Math.abs(ends - Date.parse(kept.createdAt) - LIMIT_ORDER_LASTS_MS) <= 60_000
    : Math.abs(ends - asked.expiresAt) <= Math.abs(Date.now() - since) + 60_000;
};

/** What became of a placement, and what it went out as. */
interface Placed {
  sent: Sent<PlacedOrderAnswer>;
  asked: Asked;
}
/** The call that is placing it now, and what ends the pause that is in. */
interface Placing {
  done: Promise<Placed>;
  wake: () => void;
}

/** Both by what is asked for, and kept for the page, not for one screen of it:
 *  a button tapped twice, or a chart that was left and opened again, asks for
 *  the same order. `unheard` is written BEFORE the first try. */
const unheard = new Map<string, Asked>();
const underway = new Map<string, Placing>();
function askedBefore(same: string): Asked | null {
  // (One that seems to lie ahead, on a clock that was set back, still counts:
  // taken for forgotten, it could be placed twice.)
  for (const [what, { at }] of unheard) if (!underway.has(what) && Date.now() - at > PLACE_AGAIN_MS) unheard.delete(what);
  return unheard.get(same) ?? null;
}

/** The asset and the place of an order: what a tap for one can end is another of
 *  both (client.ts `tapTime`). */
const sortOf = (asset: OrderAsset, kind: OrderKind): string => `${assetKey(asset)}:${placeOf(kind)}`;

/**
 * Place this order ONCE, for everyone who asks for it. `same` is what makes it
 * the same order, `terms` what it is wanted with, `shown` the one this page
 * shows there (`Asked`), `sort` its asset and place, `ends` whether another of
 * that sort may end by it (it takes that one's place), `buys` whether it is a buy,
 * and `send` sends its request under the key it is given, naming the order it is
 * given, and saying what there is to say of the coin that pays for it (dollars.ts),
 * and when it was asked for: this tap, by the server's clock. That stays the same
 * with every try and every step: it is by this that a request held up on its way is
 * told from what its owner has asked for since.
 *
 * ONE call is at it at a time, however often its owner taps. Of two, one could
 * still place what the other had just been refused. So a tap that finds a call
 * at it has that one ask at once, and waits for what becomes of it. That is its
 * own answer too, unless
 *   - another tap of that moment has gone on from it: what becomes of that one
 *     is the later word, and is waited for;
 *   - nobody answered: this tap is the later one, and goes on asking;
 *   - its owner has asked for something between the two taps by which it may
 *     have ended (it was taken down, or another took its place). This one is the
 *     later word: what it places takes the place of whatever is left there;
 *   - what was wrong is in the request itself, which may be the other's terms;
 *   - an order stands, and it is this tap's terms that say whether it will do.
 * One that has traded has, whatever the terms: every tap of that moment is
 * told, and so is one that asks again after nobody answered. (That one wants
 * the order it asked for, and not a second trade. The next one does.)
 *
 * AND ONE THAT STANDS ON OTHER TERMS is not taken down first: the new one takes
 * its place at the server, in one step, or it is refused and the old one stands
 * as it did. (Taken down first, a stop was gone, and the new one refused because
 * the price had just come to it.)
 *
 * WHAT WAS ASKED FOR IS ABOUT NOW: two minutes for all of its steps, not for
 * each of them. (But its dollars may have to be swapped first, dollars.ts.)
 */
async function placeOnce(
  same: string,
  terms: Terms,
  shown: string | null,
  sort: string,
  ends: boolean,
  buys: boolean,
  send: (key: string, named: string | null, askedAt: number | null, coin: CoinWords | null) => Promise<PlacedOrderAnswer>
): Promise<Sent<PlacedOrderAnswer>> {
  const from = Date.now();
  /** Since this was last asked for, its owner has asked for something by which it
   *  may have ended. */
  const anew = !stillWanted(same);
  const askedAt = tapTime(sort, same, ends);
  /** One that stands, as the tap before this one had it placed. */
  let before: Placed | null = null;
  for (let other = underway.get(same); other; other = underway.get(same)) {
    other.wake();
    const { sent, asked } = await other.done;
    if (underway.has(same)) continue;
    if (sent.ok) {
      const { order } = sent.value;
      // (Asked for twice at once, one that has ended since is not placed anew.)
      if (!anew && (!isLive(order.status) || onTheseTerms(order, terms, asked.since))) return sent;
      before = { sent, asked };
    } else {
      const { code } = sent.error;
      if (!sent.unsure && (!asked.over || code === "ALREADY_FILLED") && code !== "CHANGED_SINCE" && !code.startsWith("INVALID_")) return sent;
      before = null;
    }
  }

  let wake = () => {};
  const pause = (ms: number) =>
    new Promise<void>((goOn) => {
      const timer = setTimeout(goOn, ms);
      wake = () => {
        clearTimeout(timer);
        goOn();
      };
    });
  const keep = (asked: Asked) => {
    asked.at = Date.now();
    unheard.set(same, asked);
  };
  const ask = async (asked: Asked): Promise<Sent<PlacedOrderAnswer>> => {
    keep(asked);
    const tell = async (from: number, coin: CoinWords | null) => {
      const sent = await sendUntilAnswered(() => send(asked.key, asked.over?.id ?? asked.shown, askedAt, coin), { from, late: { lostAt: asked.lostAt }, pause });
      if (!sent.ok) asked.lostAt = sent.lostAt;
      return sent;
    };
    const sent = await placeInDollars(from, buys, tell);
    // Its owner is told now. (Counted from the tap, the ten minutes of a phone that
    // slept in between were over before anyone had been told anything.)
    if (!sent.ok) asked.at = Date.now();
    return sent;
  };
  const placeIt = async (): Promise<Placed> => {
    let again = before?.asked ?? askedBefore(same);
    let asked = again ?? newAsk(from, shown);
    let sent = before?.sent ?? (await ask(asked));
    if (again?.over && !sent.ok && !sent.unsure && !standsNoMore(sent.error)) {
      // The change that an earlier tap asked for is not to be had. The one whose
      // place it was to take stands as it did, and may be just what THIS tap
      // asks for.
      again = asked = again.over.asked;
      asked.lostAt ??= Date.now();
      sent = await ask(asked);
    }
    // (One that had been placed and has traded since is what this tap is told.)
    if (again && sent.ok && sent.value.order.status !== "filled") {
      const kept = sent.value.order;
      if (!isLive(kept.status)) {
        // The first one had been placed, and has ended since. This is another,
        // and names that one: a stop that ended because the position was sold
        // leaves nothing for a new one either, and the server can tell.
        sent = await ask((asked = newAsk(from, kept.id)));
      } else if (anew || !onTheseTerms(kept, terms, again.since)) {
        // It stands, on the terms of the first time, or as it was before its
        // owner asked for something by which it ends: one with these takes its
        // place.
        sent = await ask((asked = newAsk(from, shown, { asked: again, id: kept.id })));
      }
    }
    // Kept only while it may have been carried out: a try of it was lost, now or
    // before. (Of a change that never was, a next tap that wants the order as it
    // stands would ask for that.)
    if ((sent.ok || !sent.unsure) && unheard.get(same) === asked) {
      unheard.delete(same);
      // Refused, it has left the other one standing: that one is what the next
      // tap must find. (It IS placed. An answer that says nothing of it does
      // not make it another. But where that one stands no more, its owner has
      // been told, and the next tap asks for a new one.)
      if (!sent.ok && asked.over && !standsNoMore(sent.error)) {
        const { asked: stands } = asked.over;
        stands.lostAt ??= Date.now();
        keep(stands);
      }
    }
    return { sent, asked };
  };
  const done = (async () => {
    try {
      return await placeIt();
    } finally {
      // Before anyone who waits for it goes on.
      underway.delete(same);
    }
  })();
  underway.set(same, { done, wake: () => wake() });
  return (await done).sent;
}

/** Every cancel was answered ok, and one of that kind still stands: another
 *  screen of the owner's placed one meanwhile. */
const STILL_OPEN = "One of these orders is still open. Try again in a moment.";
/** A slide from a page that has no token to trade. */
const NO_TOKEN_HERE = "This order can't be filled from here. Nothing was traded.";

/**
 * Is this the server saying there is nothing to offer here, and not a
 * moment's trouble? Nobody signed in, orders not there yet, and also any
 * other refusal of the read itself (an asset the server cannot take an order
 * for). Being told to slow down, a fault and no answer are the moment's
 * trouble.
 */
export function notOnOffer(error: OrdersError): boolean {
  if (error.unavailable) return true;
  return error.status >= 400 && error.status < 500 && error.code !== "RATE_LIMITED";
}

/** The routes the one slide needs, bound to the browser's fetchers. */
const FILL_API: FillApi = {
  beginFill: (id, claimId, wallet) => beginFill(id, claimId, wallet),
  reportFill: (id, report) => reportFill(id, report),
  getOrder: (id) => getOrder(id),
};

/** Send what is owed, once: all of it, or only what is due. Resolves with the
 *  orders the server sent back and how many reports it answered. */
export const sendOwed = (everything: boolean) => sendOwedReports(FILL_API, Date.now, everything);

/** While `on`, and while this page owes the server the outcome of a slide:
 *  `send` is called every other second, for what is due by then. */
export function useOwed(on: boolean, send: () => void): void {
  const owes = useSyncExternalStore(subscribeOwed, owesReports, () => false);
  useEffect(() => {
    if (!on || !owes) return;
    const timer = window.setInterval(send, OWED_TICK_MS);
    return () => window.clearInterval(timer);
  }, [on, owes, send]);
}

/** How often "not on offer" has been heard since a list last answered, and
 *  when it was last counted. */
export interface Refusals {
  times: number;
  at: number;
}
export const NO_REFUSALS: Refusals = { times: 0, at: 0 };
export function refusedAgain(before: Refusals): Refusals {
  const gone = Date.now() - before.at;
  return before.times > 0 && gone >= 0 && gone < ORDERS_MIN_POLL_MS ? before : { times: before.times + 1, at: Date.now() };
}

/** A pause the server asked for, and when it began. */
export interface Pause {
  from: number;
  ms: number;
}
export const NO_PAUSE: Pause = { from: 0, ms: 0 };
/** What is left of it. Nothing, where it seems to begin later than now: the
 *  device's clock was set back meanwhile. */
export function leftOf(pause: Pause): number {
  const gone = Date.now() - pause.from;
  return gone < 0 ? 0 : Math.max(0, pause.ms - gone);
}

// ── What this browser keeps: which fills it has shown, and which orders it has
// seen standing ──
// Two short lists of ids for every screen of orders, under the app's own
// prefix. Where the browser keeps nothing (a private window) they last as long
// as the page, and a fill may be announced once more on the next.
const SHOWN_KEY = "sigma:orders:fills-shown";
const SHOWN_MOST = 100;
let shownHere: readonly string[] = [];
const shownListeners = new Set<() => void>();
/** An order that filled while this browser was away (a phone that was off for
 *  the night) is news on it however long ago that was: it last showed that order
 *  as waiting. */
const STOOD_KEY = "sigma:orders:stood";
const STOOD_MOST = 200;
let stoodHere: readonly string[] = [];

function readIds(key: string): readonly string[] {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function keepIds(key: string, ids: readonly string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Kept for as long as this page lives.
  }
}

/** This fill has been shown. */
export function sawFill(orderId: string): void {
  if (shownHere.includes(orderId)) return;
  // With what another tab has shown meanwhile.
  shownHere = [...new Set([...readIds(SHOWN_KEY), ...shownHere, orderId])].slice(-SHOWN_MOST);
  keepIds(SHOWN_KEY, shownHere);
  stoodHere = [...new Set([...readIds(STOOD_KEY), ...stoodHere])].filter((id) => id !== orderId);
  keepIds(STOOD_KEY, stoodHere);
  for (const tell of shownListeners) tell();
}

/** These orders are on screen as ones that can still act. */
function sawStanding(ids: readonly string[]): void {
  if (ids.every((id) => stoodHere.includes(id))) return;
  // Those that stand now last, so that the oldest of them is not the first to
  // be forgotten.
  const before = [...readIds(STOOD_KEY), ...stoodHere].filter((id) => !ids.includes(id));
  stoodHere = [...new Set([...before, ...ids])].slice(-STOOD_MOST);
  keepIds(STOOD_KEY, stoodHere);
}

const NONE_SHOWN: readonly string[] = [];
const shownNow = () => shownHere;
const shownOnServer = () => NONE_SHOWN;
function followShown(tell: () => void): () => void {
  const again = () => {
    // (What is kept goes last: it has what another tab has seen since.)
    stoodHere = [...new Set([...stoodHere, ...readIds(STOOD_KEY)])].slice(-STOOD_MOST);
    const kept = readIds(SHOWN_KEY);
    if (kept.some((id) => !shownHere.includes(id))) {
      shownHere = [...new Set([...shownHere, ...kept])].slice(-SHOWN_MOST);
      tell();
    }
  };
  again();
  shownListeners.add(tell);
  window.addEventListener("storage", again);
  // A page that "back" brings back as it was heard nothing meanwhile.
  window.addEventListener("pageshow", again);
  return () => {
    shownListeners.delete(tell);
    window.removeEventListener("storage", again);
    window.removeEventListener("pageshow", again);
  };
}

/** The orders of a list that filled a short while ago, or since this browser
 *  last saw them standing, and have not been shown in it, newest first. `now`:
 *  the server's time. */
export function useJustFilled(orders: readonly SpotOrderView[], now: number): readonly SpotOrderView[] {
  const shown = useSyncExternalStore(followShown, shownNow, shownOnServer);
  useEffect(() => {
    sawStanding(orders.filter((o) => isLive(o.status)).map((o) => o.id));
  }, [orders]);
  return useMemo(() => {
    const at = (o: SpotOrderView) => Date.parse(o.fill.filledAt ?? "");
    return orders
      .filter((o) => o.status === "filled" && !shown.includes(o.id) && (now - at(o) <= FILL_NEWS_FOR_MS || stoodHere.includes(o.id)))
      .sort((a, b) => at(b) - at(a));
  }, [orders, shown, now]);
}

/** The orders that can still act, by their ids. */
export const liveIds = (orders: readonly SpotOrderView[]): string[] => orders.filter((o) => isLive(o.status)).map((o) => o.id);

/** What was being seen to may have made an order one that fills by itself, or its
 *  owner's again: `read` the list once more. */
export function useSeenTo(busy: boolean, read: () => void): void {
  const was = useRef(busy);
  useEffect(() => {
    if (was.current && !busy) read();
    was.current = busy;
  }, [busy, read]);
}

/** Still on the chart: it can act, or it is a buy that filled and is held. */
export const stands = (o: Pick<SpotOrderView, "status" | "held">) => isLive(o.status) || o.held;

const newestFirst = (a: SpotOrderView, b: SpotOrderView) =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** What a draft asks for, as the route takes it. A buy's dollars and a sell's
 *  dollars or share are sent as given (the server refuses what does not fit
 *  the kind, in its own words). A limit sell with neither is all of the
 *  position, as the chart's own order says it; a take profit or a stop loss
 *  with neither sends neither, and the server sells all of it. */
function sizeOf(draft: OrderDraft): Pick<PlaceOrderInput, "sizeUsd" | "sizePct"> {
  const usd = draft.usd ?? null;
  const pct = draft.pct ?? null;
  if (draft.kind === "limit-sell" && usd === null && pct === null) return { sizePct: 100 };
  return { ...(usd !== null ? { sizeUsd: usd } : {}), ...(pct !== null ? { sizePct: pct } : {}) };
}

// ─────────────────────────── the hook ───────────────────────────

interface View {
  key: string | null;
  orders: readonly SpotOrderView[];
  system: OrderSystemView | null;
  /** The kinds of order the server says can be placed on this asset. Null
   *  until a list has said. */
  placeable: readonly OrderKind[] | null;
  /** A list has answered ok. */
  listed: boolean;
  /** The first read has ended, one way or the other. */
  settled: boolean;
  /** The server said orders are not on offer to this viewer. */
  off: boolean;
  refusals: Refusals;
  error: string | null;
}

const NONE: readonly SpotOrderView[] = [];
const NO_KINDS: readonly OrderKind[] = [];
const blank = (key: string | null, settled: boolean): View => ({
  key,
  orders: NONE,
  system: null,
  placeable: null,
  listed: false,
  settled,
  off: false,
  refusals: NO_REFUSALS,
  error: null,
});

/** One asset, for as long as the hook is looking at it. Everything that
 *  answers later checks `alive` first: an answer for an asset the page has
 *  left is dropped. */
interface Scope {
  key: string;
  asset: OrderAsset;
  alive: boolean;
  ctl: AbortController;
}

export function useSpotOrders(asset: OrderAsset | null, opts: { enabled?: boolean; pollMs?: number; dollars?: DollarSwaps } = {}): SpotOrders {
  const enabled = opts.enabled ?? true;
  const every = Math.max(ORDERS_MIN_POLL_MS, opts.pollMs ?? ORDERS_POLL_MS);
  // By its two strings, never by the object: a caller may build a new one on
  // every render.
  const chain = asset?.chain ?? "";
  const address = asset?.address ?? "";
  const key = enabled && chain && address ? `${chain}:${address}` : null;
  /** The asset this is drawn for. A callback below keeps the one it was made
   *  with: a tap on one token's screen is about that token, even if the page has
   *  moved on by the time it is carried out. */
  const own = useMemo<OrderAsset | null>(() => (key === null ? null : { chain, address }), [key, chain, address]);

  const [view, setView] = useState<View>(() => blank(key, key === null));
  // The server's time, as near as its answers tell it (client.ts `serverNow`).
  const [now, setNow] = useState(() => serverNow());
  const visible = usePageVisible();

  // The view as the code below last left it. State is what renders; this is
  // what an answer is merged into, so two answers in a row cannot both start
  // from the same old list.
  const viewRef = useRef<View>(view);
  const scopeRef = useRef<Scope | null>(null);
  // Reads go one after another, in the order they were asked for.
  const lineRef = useRef<Promise<unknown>>(Promise.resolve());
  const queuedListRef = useRef<Promise<boolean> | null>(null);
  /** The server asked for a pause. */
  const pauseRef = useRef<Pause>(NO_PAUSE);
  /** How many answers other than a read's have been laid into the list. A read
   *  that was asked for before one of them is older than what is shown. */
  const laidRef = useRef(0);
  const fillsRef = useRef(new Map<string, Promise<FillResult>>());
  /** Stock totals waiting for the owner's answer. */
  const confirmsRef = useRef(new Map<string, () => Promise<FillResult>>());

  const commit = useCallback((scope: Scope, next: (prev: View) => View) => {
    if (!scope.alive) return;
    viewRef.current = next(viewRef.current);
    setView(viewRef.current);
  }, []);

  const inLine = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const next = lineRef.current.then(job, job);
    lineRef.current = next.catch(() => undefined);
    return next;
  }, []);

  /** Something other than a read's answer, laid into the view. Whoever does
   *  asks for the list next: a read that was out meanwhile is dropped. */
  const lay = useCallback(
    (scope: Scope, next: (prev: View) => View) => {
      if (!scope.alive) return;
      laidRef.current += 1;
      commit(scope, next);
      setNow(serverNow());
    },
    [commit]
  );

  /** The server's own copy of one order, laid into the list, where it can be
   *  by itself (view.ts `laysAlone`). */
  const patch = useCallback(
    (scope: Scope, order: SpotOrderView) =>
      lay(scope, (prev) => {
        const known = prev.orders.some((o) => o.id === order.id);
        const ours = order.asset.chain === scope.asset.chain && order.asset.address.toLowerCase() === scope.asset.address.toLowerCase();
        if ((!known && !ours) || !laysAlone(order, prev.orders)) return prev;
        return { ...prev, orders: [order, ...prev.orders.filter((o) => o.id !== order.id)].sort(newestFirst) };
      }),
    [lay]
  );

  /** A READ failed. (What a write was refused is that write's own answer, and
   *  the list is read behind it.) */
  const failed = useCallback(
    (scope: Scope, error: OrdersError) => {
      if (!scope.alive) return;
      if (error.code === "RATE_LIMITED" && error.retryAfterMs !== null) pauseRef.current = { from: Date.now(), ms: error.retryAfterMs };
      commit(scope, (prev) => {
        // A moment's trouble: what was last read stays, with the reason.
        if (!notOnOffer(error)) return { ...prev, settled: true, error: error.message };
        // Not on offer. At once where nothing has been read yet; otherwise
        // only when it is said again and again, and then nothing is shown
        // that the server would not back.
        const refusals = refusedAgain(prev.refusals);
        if (prev.listed && refusals.times < NOT_ON_OFFER_TIMES) return { ...prev, settled: true, refusals, error: error.message };
        return { ...blank(scope.key, true), off: true };
      });
    },
    [commit]
  );

  /** A list queued behind whatever is being read. One waits at a time: a
   *  second ask before it starts is the same read. */
  const requestListRef = useRef<(scope: Scope) => Promise<boolean>>(() => Promise.resolve(false));

  const read = useCallback(
    async (scope: Scope, mode: "list" | "check"): Promise<boolean> => {
      if (!scope.alive) return false;
      const laid = laidRef.current;
      let answer: OrdersList;
      try {
        answer =
          mode === "check"
            ? await checkOrders(scope.asset, { signal: scope.ctl.signal })
            : await listOrders({ asset: scope.asset }, { signal: scope.ctl.signal });
      } catch (e) {
        const error = asOrdersError(e);
        if (scope.alive && error.code !== "ABORTED") failed(scope, error);
        return false;
      }
      if (!scope.alive) return false;
      // Something was placed, cancelled or slid while this was on its way, and
      // it would take that off the screen again. It is dropped: whoever laid
      // that in has asked for the list behind it.
      if (laid !== laidRef.current) return true;
      if (mode === "list") {
        commit(scope, (prev) => ({
          ...prev,
          orders: answer.orders,
          system: answer.system,
          // Only a list of one asset says this; a look does not, and what the
          // last list said still stands.
          placeable: answer.placeable ?? prev.placeable,
          listed: true,
          settled: true,
          off: false,
          refusals: NO_REFUSALS,
          error: null,
        }));
      } else {
        // A look answers with what STANDS on the asset. One that stood here and
        // is not in the answer has ended: it is taken off at once (it is not
        // armed any more) and the whole list is read to learn how.
        const before = viewRef.current.orders;
        const told = new Set(answer.orders.map((o) => o.id));
        const ended = before.some((o) => stands(o) && !told.has(o.id));
        commit(scope, (prev) => ({
          ...prev,
          orders: [...answer.orders, ...prev.orders.filter((o) => !told.has(o.id) && !stands(o))].sort(newestFirst),
          system: answer.system,
          listed: true,
          settled: true,
          off: false,
          refusals: NO_REFUSALS,
          error: null,
        }));
        if (ended) void requestListRef.current(scope);
      }
      setNow(serverNow());
      return true;
    },
    [commit, failed]
  );

  const requestList = useCallback(
    (scope: Scope): Promise<boolean> => {
      // Nothing is queued for an asset the page has left (a placement made on
      // it may only be answered now): it would hold the one place in the queue
      // that the asset on screen needs.
      if (!scope.alive) return Promise.resolve(false);
      if (queuedListRef.current) return queuedListRef.current;
      const queued = inLine(() => {
        queuedListRef.current = null;
        return read(scope, "list");
      });
      queuedListRef.current = queued;
      return queued;
    },
    [inLine, read]
  );
  useEffect(() => {
    requestListRef.current = requestList;
  }, [requestList]);

  /** Send what slides still owe the server. Not in line with the reads: a
   *  report that hangs must not keep an order from being looked at. */
  const flushOwed = useCallback(
    async (scope: Scope | null, everything = true): Promise<void> => {
      const { orders, answered } = await sendOwed(everything);
      if (!scope?.alive || answered === 0) return;
      for (const order of orders) patch(scope, order);
      void requestList(scope);
    },
    [patch, requestList]
  );

  // ── One asset at a time ──
  useEffect(() => {
    if (!key) {
      scopeRef.current = null;
      viewRef.current = blank(null, true);
      setView(viewRef.current);
      return;
    }
    const scope: Scope = { key, asset: { chain, address }, alive: true, ctl: new AbortController() };
    scopeRef.current = scope;
    // A new asset starts its own line: it never waits behind what was being
    // read for the last one (that request is stopped below, and whatever of
    // it still answers is dropped).
    lineRef.current = Promise.resolve();
    queuedListRef.current = null;
    pauseRef.current = NO_PAUSE;
    viewRef.current = blank(key, false);
    setView(viewRef.current);
    void requestList(scope);
    void flushOwed(scope);
    const confirms = confirmsRef.current;
    return () => {
      scope.alive = false;
      scope.ctl.abort();
      if (scopeRef.current === scope) scopeRef.current = null;
      // A stock total still waiting for its answer: nobody is left to give
      // one. The server is told nothing was sent, so the order is ready again
      // now and not when the claim runs out.
      for (const abandon of [...confirms.values()]) void abandon();
      confirms.clear();
      // What is owed is tried once more now: the next page may have no orders
      // on it, and nothing there would send it.
      void flushOwed(null);
    };
  }, [key, chain, address, requestList, flushOwed]);

  const shown = view.key === key ? view : blank(key, key === null);
  const hasLive = shown.orders.some((o) => isLive(o.status));
  // Something to follow, or a read to make good: what is on screen may be old.
  const looking = hasLive || shown.error !== null;
  // Nothing has been read yet, and the first try has ended.
  const firstAgain = key !== null && shown.settled && !shown.listed;
  // How often otherwise. Seldom where the server keeps no order of any kind.
  const quiet = shown.listed && shown.placeable?.length === 0 ? QUIET_SLOWEST_MS : QUIET_EVERY_MS;

  // ── Asking again ──
  useEffect(() => {
    if (!key || !visible) return;
    const scope = scopeRef.current;
    if (!scope || scope.key !== key) return;
    let stopped = false;
    let timer: number | null = null;
    let failures = 0;
    const pace = looking ? every : quiet;
    const slowest = looking ? MAX_BACKOFF_MS : QUIET_SLOWEST_MS;
    const plan = (ms: number) => {
      timer = window.setTimeout(() => void tick(), Math.max(ms, leftOf(pauseRef.current)));
    };
    const tick = async () => {
      timer = null;
      // The server is asked to LOOK only where there is something to look at,
      // and after a read that failed the plain list is read first: a look that
      // takes too long every time must not be all this page ever asks for.
      const { listed, error, orders } = viewRef.current;
      const look = listed && error === null && orders.some((o) => isLive(o.status));
      // In line with every other read: two never overlap.
      const ok = await inLine(() => read(scope, look ? "check" : "list"));
      if (stopped) return;
      failures = ok ? 0 : failures + 1;
      plan(ok ? pace : Math.min(slowest, pace * 2 ** Math.min(failures, 4)));
    };
    plan(firstAgain ? FIRST_AGAIN_MS : pace);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [key, visible, looking, quiet, firstAgain, every, inLine, read]);

  const sendDue = useCallback(() => void flushOwed(scopeRef.current, false), [flushOwed]);
  useOwed(key !== null && visible, sendDue);

  // ── Back on screen: read everything again, once ──
  const wasVisible = useRef(visible);
  useEffect(() => {
    const was = wasVisible.current;
    wasVisible.current = visible;
    if (!visible || was) return;
    setNow(serverNow());
    const scope = scopeRef.current;
    if (!scope?.alive) return;
    void requestList(scope);
    void flushOwed(scope);
  }, [visible, requestList, flushOwed]);

  // ── `watched` goes false with time alone ──
  useEffect(() => {
    if (!key || !visible || !hasLive) return;
    const timer = window.setInterval(() => setNow(serverNow()), WATCH_TICK_MS);
    return () => window.clearInterval(timer);
  }, [key, visible, hasLive]);

  // ── Orders that fill by themselves ──
  const screen = { visible, follows: key, live: shown.listed ? liveIds(shown.orders) : null };
  const permission = usePermission(shown.system?.fillsWhileAway ?? null, screen);
  useDollars(opts.dollars, screen);
  const readAgain = useCallback(() => {
    if (scopeRef.current) void requestList(scopeRef.current);
  }, [requestList]);
  useSeenTo(permission.busy, readAgain);

  // ─────────────────────────── the ways to change an order ───────────────────────────

  /** The screen these callbacks were made for, if it is still the one shown. */
  const here = useCallback((): Scope | null => {
    const scope = scopeRef.current;
    return scope !== null && scope.alive && scope.key === key ? scope : null;
  }, [key]);

  const place = useCallback(
    async (draft: OrderDraft): Promise<PlaceResult> => {
      if (!own) return { ok: false, code: "ORDERS_NOT_READY", message: refusal("ORDERS_NOT_READY").message };
      const order = {
        asset: own,
        kind: draft.kind,
        levelUsd: draft.priceUsd,
        ...sizeOf(draft),
        ...(draft.wallet ? { wallet: draft.wallet } : {}),
        ...(draft.tpPct !== undefined && draft.tpPct !== null ? { tpPct: draft.tpPct } : {}),
        ...(draft.slPct !== undefined && draft.slPct !== null ? { slPct: draft.slPct } : {}),
        ...(draft.replaces ? { replaces: draft.replaces } : {}),
      };
      const rest = draft.expiresAt !== undefined && draft.expiresAt !== null ? { expiresAt: draft.expiresAt } : {};
      const seen = draft.seenUsd ?? 0;
      const chart = seen > 0 && Number.isFinite(seen) ? { seenPriceUsd: seen } : {};
      // A take profit or a stop takes the place of the one there. The server
      // finds that one by its kind; NAMED, it can tell too that the position has
      // been sold since this page last read its list, and that a new one would
      // stand over nothing. Where none of its kind is shown, another one is
      // named that would have ended with the position, which tells it the same:
      // the other one of the pair, or one that a buy carried, whichever has stood
      // longest (one that is mid-slide outlasts such a sale: it is named last);
      // or else the limit sell of everything that is reached first. (No part of
      // what makes the order the same: once the new one stands, that is the one
      // shown.)
      const sells = ONE_PER_ASSET[draft.kind] && here() ? viewRef.current.orders.filter((o) => o.side === "sell" && isLive(o.status)) : [];
      const exits = sells.filter((o) => ONE_PER_ASSET[o.kind]).reverse();
      const there = exits.find((o) => o.kind === draft.kind && o.parentId === null);
      const its = there ?? exits.find((o) => o.status !== "filling") ?? exits[0] ?? sells.filter((o) => o.sizePct === 100).sort((a, b) => Number(a.levelUsd) - Number(b.levelUsd))[0];
      const shown = draft.replaces || its?.id || null;
      // ONE key for one placement (placeOnce). Every time its request is sent
      // again (after no answer) it carries this same key, so it is the same
      // order. And where nobody ever answered, its owner is told to try again:
      // the same order, asked for again, goes out under the key it went out
      // under then. (What makes it the same is what the server holds a key to,
      // service.ts: its asset, kind, level, size, wallet, take profit and stop.)
      // Not stopped when the page moves on: a placement half sent is the one
      // case where not hearing the answer is worst.
      const ends = ONE_PER_ASSET[draft.kind] || !!draft.replaces;
      const buys = ORDER_SIDE[draft.kind] === "buy";
      const sent = await placeOnce(JSON.stringify(order), rest, shown, sortOf(own, draft.kind), ends, buys, (key, named, askedAt, coin) =>
        placeOrder({
          ...order,
          ...chart,
          ...rest,
          ...(named ? { replaces: named } : {}),
          ...(askedAt === null ? {} : { askedAt }),
          ...(coin === null ? {} : { coin }),
          idempotencyKey: key,
        })
      );
      const scope = here();
      if (!sent.ok) {
        const { error, unsure } = sent;
        // Unless the fault is in the draft itself, the list is read again:
        // whether the order exists after all, and what is still on offer.
        if (scope && (unsure || !/^(INVALID|LEVEL)_/.test(error.code))) void requestList(scope);
        return {
          ...notDone(sent),
          ...(error.priceUsd !== undefined ? { priceUsd: error.priceUsd } : {}),
        };
      }
      // The server answered ok, and that is said now. Its own copy of the
      // order is laid in, and the list is read again behind it.
      const placed = sent.value;
      if (scope) {
        lay(scope, (prev) => {
          const others = prev.orders.filter((o) => o.id !== placed.order.id && o.id !== placed.replacedId);
          // (One that was placed long ago under this key may have filled since.)
          const orders = laysAlone(placed.order, prev.orders) ? [placed.order, ...others].sort(newestFirst) : prev.orders;
          return { ...prev, system: placed.system, orders };
        });
        void requestList(scope);
      } else changedElsewhere();
      return { ok: true, order: placed.order };
    },
    [own, here, lay, requestList]
  );

  const cancel = useCallback(
    async (orderId: string): Promise<CancelResult> => {
      const kind = viewRef.current.orders.find((o) => o.id === orderId)?.kind;
      const askedAt = tapTime(own && kind ? sortOf(own, kind) : null);
      const sent = await sendUntilAnswered(() => cancelOrder(orderId, { askedAt }));
      const scope = here();
      if (scope) {
        if (sent.ok) patch(scope, sent.value);
        void requestList(scope);
      } else changedElsewhere();
      return sent.ok ? { ok: true, order: sent.value } : notDone(sent);
    },
    [own, here, patch, requestList]
  );

  const putAway = useCallback(
    async (orderId: string): Promise<CancelResult> => {
      const sent = await sendUntilAnswered(() => putAwayOrder(orderId));
      const scope = here();
      if (scope) {
        if (sent.ok) {
          // Its exits went with it. (One that is mid-slide is in the list that
          // is read next.)
          lay(scope, (prev) => ({ ...prev, orders: prev.orders.filter((o) => o.parentId !== orderId) }));
          patch(scope, sent.value);
        }
        void requestList(scope);
      } else changedElsewhere();
      return sent.ok ? { ok: true, order: sent.value } : notDone(sent);
    },
    [here, lay, patch, requestList]
  );

  const clear = useCallback(
    async (kind: OrderKind): Promise<ClearResult> => {
      if (!own) return { ok: false, code: "ORDERS_NOT_READY", message: refusal("ORDERS_NOT_READY").message };
      /** Two minutes for all of it, not for each of its steps. */
      const from = Date.now();
      const askedAt = tapTime(sortOf(own, kind));
      /** One that its owner has asked for since: the later word, which stands. */
      const since = (o: SpotOrderView) => askedAt !== null && Date.parse(o.askedAt) > askedAt;
      /** The screen follows, however this ends. */
      const ending = (result: ClearResult): ClearResult => {
        const scope = here();
        if (scope) void requestList(scope);
        else changedElsewhere();
        return result;
      };
      // What is live NOW, as the server has it: the list on screen may be a
      // moment old. And "cleared" is only said of a list with none left on it,
      // read AFTER the cancelling: a request for one that was on its way before
      // this was asked for may have arrived meanwhile. One that is still there
      // is cancelled once more, and after that its owner is told.
      let cancelled = 0;
      for (let round = 0; ; round += 1) {
        const listed = await sendUntilAnswered(() => listOrders({ asset: own, liveOnly: true }), { from });
        // (The first list was only read. After that some were cancelled, and
        // whether any is left is what nobody has said.)
        if (!listed.ok) return ending(notDone({ error: listed.error, unsure: round > 0 }));
        const standing = listed.value.orders.filter((o) => o.kind === kind && !o.parentId && !since(o));
        if (standing.length === 0) return ending({ ok: true, cancelled });
        let first: { error: OrdersError; unsure: boolean } | null = null;
        if (round < 2) {
          for (const order of standing) {
            const sent = await sendUntilAnswered(() => cancelOrder(order.id, { askedAt }), { from });
            if (sent.ok) {
              cancelled += 1;
              const scope = here();
              if (scope) patch(scope, sent.value);
            } else if (sent.error.code !== "CHANGED_SINCE") first ??= sent;
            // (One that was changed meanwhile: what stands in its place is on
            // the next list.)
          }
        }
        // A refusal is the server's own word on that order (it is being
        // filled, nobody is signed in): asking for it again changes nothing.
        if (first && !first.unsure) return ending({ ok: false, code: first.error.code, message: first.error.message });
        if (round >= 2) return ending({ ok: false, code: "BUSY", message: STILL_OPEN });
      }
    },
    [own, here, patch, requestList]
  );

  const refresh = useCallback(async (): Promise<void> => {
    const scope = here();
    if (scope) await requestList(scope);
  }, [here, requestList]);

  const fill = useCallback(
    (orderId: string, trade: TradeLike, o?: { confirmTotal?: RunFillArgs["confirmTotal"] }): Promise<FillResult> => {
      // One slide per order from this page: a second ask while the first is
      // out is the same slide. (Across tabs and devices the server holds the
      // same line: a second claim is refused.)
      const running = fillsRef.current.get(orderId);
      if (running) return running;
      const scope = here();
      if (!scope) {
        // The page has moved on, or is gone, and its engine may have moved with
        // it: what that trades by now is not known here, so it is not handed an
        // order.
        return Promise.resolve({ status: "refused", code: "OTHER_ASSET", message: NO_TOKEN_HERE });
      }

      const took = async (result: FillResult): Promise<FillResult> => {
        if (result.status === "confirm" && !scope.alive) {
          // The page went while the total was on its way: nobody will ever
          // answer it, so the order is let go now and not when its time ends.
          return took(await result.abandon());
        }
        // Where its report did not get through, the order in it is the one the
        // slide began with: laid only over one that has not heard of the slide.
        const before = viewRef.current.orders.find((o) => o.id === orderId);
        const news = !(result.status === "working" && !result.recorded) || before?.status === "triggered" || before?.status === "open";
        if ("order" in result && news) patch(scope, result.order);
        let out = result;
        if (result.status === "confirm") {
          // The total's two answers go through here too, so the list follows
          // whichever is given, and a page that leaves gives "no" (above).
          let ended: Promise<FillResult> | null = null;
          const end = (run: () => Promise<FillResult>): Promise<FillResult> =>
            (ended ??= (async () => {
              confirmsRef.current.delete(orderId);
              return took(await run());
            })());
          const abandon = () => end(result.abandon);
          out = { ...result, confirm: (fresh?: TradeLike) => end(() => result.confirm(fresh)), abandon };
          confirmsRef.current.set(orderId, abandon);
        }
        if (scope.alive) void requestList(scope);
        else changedElsewhere();
        return out;
      };

      // A total asked of the owner inside the flow is answered "no" by a page
      // that is gone, or that goes before they have answered.
      const ask = o?.confirmTotal;
      const confirmTotal: RunFillArgs["confirmTotal"] = ask
        ? (total) =>
            scope.alive
              ? Promise.race([
                  Promise.resolve(ask(total)),
                  new Promise<boolean>((resolve) => scope.ctl.signal.addEventListener("abort", () => resolve(false), { once: true })),
                ])
              : false
        : undefined;

      const slide = runFill({ api: FILL_API, trade, orderId, asset: scope.asset, confirmTotal })
        .then(took)
        .finally(() => {
          fillsRef.current.delete(orderId);
        });
      fillsRef.current.set(orderId, slide);
      return slide;
    },
    [here, patch, requestList]
  );

  const system = shown.system;
  const orders = shown.orders;
  const chart = useMemo<readonly ChartOrder[]>(() => chartOrders(orders), [orders]);
  const justFilled = useJustFilled(orders, now);
  const watched = useCallback(
    (order: { id: string }) => (system ? isDrawnWatched(order.id, orders, system, now) : false),
    [orders, system, now]
  );

  const placeable = shown.placeable ?? NO_KINDS;
  // A new order is taken only while orders are on AND something is watching.
  const taking = system?.placing === true && system.watching === true;
  const canPlace = useCallback((kind: OrderKind) => taking && placeable.includes(kind), [taking, placeable]);

  return {
    // Readable, and either a new order can be placed HERE (one would be taken
    // and watched, and the server keeps at least one kind on this asset) or
    // there is one of the owner's that stands, to show and take down.
    available: shown.listed && ((taking && placeable.length > 0) || orders.some(stands)),
    placeable,
    canPlace,
    system,
    permission,
    loading: key !== null && !shown.settled,
    error: shown.error,
    orders,
    chart,
    justFilled,
    sawFill,
    watched,
    place,
    cancel,
    putAway,
    clear,
    refresh,
    fill,
  };
}
