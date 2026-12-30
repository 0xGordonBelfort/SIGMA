// Spot orders: the service. Placing, listing, cancelling, watching and
// filling, written against the seams in ports.ts and nothing else: no
// database client, no chain client, no environment. The routes hand it the
// real ones (server/runtime.ts); service.check.ts hands it an in-memory store
// and scripted prices and runs the races.
//
// docs/spot-orders-design-2026-12-23.md walks through every path below.
//
// ── THE SHAPE OF EVERY PATH ──
// 1. Decide from what was READ (the order, a fresh price, proof of a trade).
// 2. Make ONE guarded move through the store (machine.ts). If the order was
//    not where the move starts from, someone else moved it first: read what
//    it is now and answer from that. Nothing here writes a status directly.
// 3. Only after the move is committed, do what cannot be undone (the bell's
//    live nudge).
//
// ── WHO CAN DO WHAT ──
// Every entry point but `sweep` takes the caller's account and touches that
// account's orders only; an order that is someone else's is "not found", the
// same answer as one that does not exist. The most a caller can do to an order
// is move their own. `sweep` is the watcher's and is reached only through the
// cron route's own auth. A fill is the owner's slide, signed in the owner's
// browser. Or, of an order whose owner has allowed it, Sigma's own trade: made by
// the hand (hand/hand.ts), from `sweep` and from nowhere else, so that no
// request of anybody's can make any account trade.

import { countCoin, goesBack, inPassing, networkIn, swappedFor, type Counted } from "./book";
import { assetRefusal, exitsRefusal, gapRefusal } from "./capability";
import {
  BOOKED_AT_ONCE,
  FILL_CHECK_EVERY_MS,
  FILL_CLAIM_TTL_MS,
  FILL_DISCOVER_EVERY_MS,
  FILL_DISCOVER_SKEW_MS,
  FILL_OTHER_WITHIN_MS,
  FILL_EVIDENCE_WINDOW_MS,
  FILL_LANDING_MS,
  FILL_LONGEST_MS,
  FILL_SETTLING_CAP_MS,
  FILL_SHOWN_WITHIN_MS,
  FILL_UNKNOWN_CAP_MS,
  OVER_FIT_STEPS,
  FOUND_BUY_MAX_RATIO,
  FOUND_BUY_MIN_RATIO,
  FOUND_COUNT_WITHIN,
  FOUND_TRADE_MAX_RATIO,
  FOUND_TRADE_MIN_RATIO,
  FOUND_TRADE_SHARE_PART,
  FOUND_TRADE_SHARE_POINTS,
  HAND_BUDGET_MS,
  JUDGE_BUDGET_MS,
  JUDGE_LEAST_MS,
  LAST_LOOK_BEFORE_MS,
  LOOK_AGAIN_MOST_MS,
  MAX_LIMIT_ORDERS_PER_ASSET,
  MAX_LIVE_ORDERS_PER_USER,
  MAX_SLIDES_IN_FLIGHT,
  NUDGES_AT_ONCE,
  NUDGE_FOR_MS,
  ORDER_SLIPPAGE_BPS,
  PLACE_ANSWER_WITHIN_MS,
  PRIOR_SLIDE_SEARCH_MS,
  PRIOR_SLIDE_WAIT_MS,
  SAME_COUNT_STEP,
  SAME_FIT_STEP,
  SAME_TOKENS,
  SEARCHES_PER_MINUTE,
  SETTLES_PER_ACCOUNT,
  SETTLE_BUDGET_MS,
  SETTLE_ROOM_MS,
  SOLD_BY_HAND_AFTER_MS,
  STOCKS_ASKED_AT_ONCE,
  STOCKS_ASKED_FOR_MS,
  STOCK_ASKED_FOR_MS,
  SWAPS_AT_ONCE,
  SWEEP_EVERY_MS,
  SWEEP_MAX_ORDERS,
  SWEEP_PAGE,
  TRANSFER_CUT_MOST,
} from "./constants";
import {
  BUY_IS_OPEN,
  CHANGED_BEFORE,
  FUNDS_COPY,
  LEVEL_LEFT_WAITING,
  SLIDE_CHECKING,
  SLIDE_PAUSED,
  SLIDE_TOO_MANY,
  WALLET_NOT_YOURS,
  refusal,
  soldBefore,
} from "./copy";
import { evaluateOrder, inShares, isSplit, levelReached, nearerTo, splitInto, usablePrice } from "./evaluate";
import { boughtBy, boughtTokens, carriedExits, countOf, leftNothing, ofEverything, sellsAll, setAside } from "./exits";
import { makeFillRef, metOf, paysUsd, planFill, tokensOf } from "./fill";
import { canPay, canPayFee, cannotPay, cannotSell, ownTokens, type Short } from "./funds";
import { wasTold } from "./hand/decide";
import { runHand } from "./hand/hand";
import type { HandCalls, HandJob, OwnLeft } from "./hand/ports";
import { isOwnClaim } from "./machine";
import type {
  CoinBook,
  CoinPlace,
  CoinSwap,
  EvidenceOrder,
  EvidenceResult,
  ListFilter,
  MetTrade,
  MoveGuard,
  NetworkScope,
  NewOrder,
  OrderServiceDeps,
  PlaceArgs,
  PricedAsset,
  Purse,
  TradeVerdict,
} from "./ports";
import {
  askedAgain,
  asksForExits,
  asksForSameExits,
  asksForSize,
  checkPlacement,
  checkSide,
  isPlacementKey,
  readAsset,
  readCoinWords,
  readKind,
  walletOn,
  type CoinSaid,
} from "./rules";
import {
  LIVE_STATUSES,
  ONE_PER_ASSET,
  ORDER_KINDS,
  ORDER_SIDE,
  ORDER_STATUSES,
  assetKey,
  isLive,
  placeOf,
  type FillPlan,
  type FillSizing,
  type OrderAsset,
  type OrderAttention,
  type OrderKind,
  type OrderRecord,
  type OrderRefusal,
  type OrderSide,
  type OrderStatus,
  type OrderSystemView,
  type PriceObservation,
  type PriceRead,
  type SpotOrderView,
  type SwapAsked,
  type SwapOpen,
  type TradeSize,
} from "./types";
import { systemView, toView as viewOf } from "./view";

export type Result<T> = { ok: true; value: T } | { ok: false; refusal: OrderRefusal };

const yes = <T>(value: T): Result<T> => ({ ok: true, value });
const no = <T>(r: OrderRefusal): Result<T> => ({ ok: false, refusal: r });

export interface PlacedOrder {
  order: SpotOrderView;
  /** This key had already placed this order; nothing new was written. */
  replayed: boolean;
  /** The order this one took the place of. */
  replacedId: string | null;
}

export interface BegunFill {
  /** Proves the holder is the one slide in flight. Sent back with the report. */
  claimId: string;
  plan: FillPlan;
  /** After this the server stops waiting for the report and looks for the
   *  trade itself. */
  claimExpiresAt: string;
  order: SpotOrderView;
}

export interface CoinsBack {
  /** So much of the coin in one of the account's wallets is to be made dollars now. */
  swap: SwapAsked | null;
  /** The swaps of which nobody has said yet what came of them. */
  open: SwapOpen[];
  /** There may be more in a minute or two. */
  later: boolean;
}

export interface SweepResult {
  /** The watcher is switched off: nothing was looked at. */
  paused: boolean;
  scanned: number;
  assets: number;
  /** Orders judged against a fresh price. */
  priced: number;
  /** Orders that had no usable price this look. */
  blind: number;
  /** Of those, the ones whose price's SOURCE could not be read (the chain's
   *  node, the dollar rate). A look where every order is one of these has
   *  watched nothing, and its job must not report itself well. */
  unread: number;
  triggered: number;
  rearmed: number;
  expired: number;
  filled: number;
  released: number;
  failed: number;
  errors: number;
  /** 1 when this look ran out of time, or of the orders one look may go
   *  through, with more left (a count, so that a run's looks add up). Orders
   *  are then looked at less often. */
  capped: number;
  /** Where the next look is to go on (its `after`), when this one was cut
   *  short; null: from the start. */
  next: string | null;
  /** Slides whose proof was due and was left for the next look (this one's
   *  time for them, or their account's share of it, was used up), and orders
   *  that fill by themselves, or whose stock others were to be asked about,
   *  and were left the same way. */
  deferred: number;
  /** Trades of Sigma's own that were sent, for orders that fill by themselves. */
  sent: number;
  /** Of those orders, the ones whose owner was told after all, and why the first
   *  of them was: a key that no wallet takes is told by nothing else. */
  handedBack: number;
  because: string | null;
  /** What the first error of this look said, for the job's log; null when
   *  nothing failed. A count alone hid a system that could tell nobody. */
  trouble: string | null;
}

export interface OrderService {
  /** What the SWITCHES say. The routes send `systemNow` (server/alive.ts),
   *  which also knows whether the watcher is really running. */
  system(): OrderSystemView;
  /** `watched: false`: the caller knows that the watcher is not running just
   *  now (server/alive.ts). A new order is then refused, as it is while the
   *  watcher is switched off; a retry of one already placed is answered. */
  place(userId: string, body: unknown, opts?: { watched?: boolean }): Promise<Result<PlacedOrder>>;
  list(userId: string, filter?: { asset?: OrderAsset; liveOnly?: boolean }): Promise<Result<SpotOrderView[]>>;
  get(userId: string, id: string): Promise<Result<SpotOrderView>>;
  /** `askedAt`: when its owner asked for that, by the server's clock. Null:
   *  now. */
  cancel(userId: string, id: string, askedAt?: number | null): Promise<Result<SpotOrderView>>;
  /** Put a limit buy that HAS FILLED away: it is no longer shown as a trade
   *  that is held, and its own take profit and stop end with it. Its own entry
   *  point, and never what `cancel` does by itself: a cancel meant for an order
   *  that waits, and that filled a moment before, must not take the stop of
   *  what was just bought down with it. */
  putAway(userId: string, id: string): Promise<Result<SpotOrderView>>;
  /** Look at this account's orders on one asset right now (an open page asks
   *  this so that it need not wait for the watcher's next look). Answers with
   *  what stands there after it: the live orders, and the buys that have
   *  filled and are still held. */
  check(userId: string, asset: OrderAsset): Promise<Result<SpotOrderView[]>>;
  /** The kinds of order this account can place on this asset right now (none
   *  for an asset no order can be placed on). So a screen offers only what the
   *  server would keep. */
  placeable(userId: string, asset: OrderAsset): Promise<OrderKind[]>;
  /** `body.claimId`, when the browser sends one, is the token it made for
   *  this slide: asking again with the same token (its first answer was lost
   *  on the way) is the same slide, never a second one. */
  beginFill(userId: string, id: string, body?: unknown): Promise<Result<BegunFill>>;
  reportFill(userId: string, id: string, body: unknown): Promise<Result<SpotOrderView>>;
  /** What of the coin in this account's wallets no order has, and is to go back into
   *  dollars now (book.ts). `came`: what has come of the swaps that its page was asked
   *  for. `onlyLooks`: what is gone of it is written down, and nothing goes back yet. */
  back(userId: string, came?: CoinSaid["came"], onlyLooks?: boolean): Promise<CoinsBack>;
  /** How much of its chain's coin in this wallet waits for this account's limit buys, or
   *  is on its way for one, in base units: what is bought by hand is to leave that alone.
   *  `but`: one of them that is being paid for right now. */
  aside(userId: string, chain: string, wallet: string, but?: string | null): Promise<bigint>;
  /** One look at every live order. The watcher's. `withinMs`: it has about
   *  this long. `after`: where the last look stopped (its `next`). */
  sweep(opts?: { withinMs?: number; after?: string | null }): Promise<SweepResult>;
}

/** Work that goes on beside what is in hand: at most `most` of it at the same time, in the
 *  order that it was given in. Nothing waits for it but `done`: a function that returns
 *  with some of it still on its way may have it cut off. What fails is over. */
interface Beside {
  /** `whose`: somebody who can wait for theirs alone. `since`: what has waited the longest
   *  comes first. */
  add(work: () => Promise<void>, how?: { whose?: string; since?: number }): void;
  /** Waits for all of it, what is given in the meantime too, while `on` says so. */
  done(on?: () => boolean): Promise<void>;
  /** ... or for somebody's own. It begins at once: they wait for nobody else's. */
  doneFor(whose: string): Promise<void>;
}
function beside(most: number): Beside {
  const waiting: { work: () => Promise<void>; whose?: string; since: number }[] = [];
  const going = new Map<Promise<void>, string | undefined>();
  const begin = ({ work, whose }: (typeof waiting)[number]) => {
    const one: Promise<void> = work()
      .catch(() => {})
      .finally(() => {
        going.delete(one);
        next();
      });
    going.set(one, whose);
  };
  const next = () => {
    while (going.size < most && waiting.length > 0) begin(waiting.shift() as (typeof waiting)[number]);
  };
  return {
    add(work, { whose, since = 0 } = {}) {
      const later = waiting.findIndex((w) => w.since > since);
      waiting.splice(later < 0 ? waiting.length : later, 0, { work, whose, since });
      next();
    },
    async done(on = () => true) {
      while (going.size > 0 && on()) await Promise.race(going.keys());
    },
    async doneFor(whose) {
      const theirs = waiting.filter((w) => w.whose === whose);
      for (const one of theirs) waiting.splice(waiting.indexOf(one), 1);
      theirs.forEach(begin);
      await Promise.all([...going].filter(([, its]) => its === whose).map(([one]) => one));
    },
  };
}

export const LIST_LIMIT = 200;
/** The buys an account is shown as still held. Its own figure, and a large one:
 *  a trade that is held must not be missing because there are many of them. */
const HELD_LIMIT = 1_000;
/** Of the fills on one asset, as many of the latest as can have come in while a
 *  wallet was read. */
const LAST_FILLS = 10;
const ENDED_STATUSES: readonly OrderStatus[] = ORDER_STATUSES.filter((s) => !isLive(s));

/** A slide's token as a browser may send it: long, and nothing but the
 *  characters a random id is made of. */
const CLAIM_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

function pricedAsset(o: Pick<OrderRecord, "assetKind" | "chain" | "evmChainId" | "cluster" | "address">): PricedAsset {
  return { assetKind: o.assetKind, chain: o.chain, evmChainId: o.evmChainId, cluster: o.cluster, address: o.address };
}

/** How long orders have gone unlooked: since the longest-waiting of them was looked at. One
 *  never looked at has waited since it was PLACED, not for ever, or assets that keep
 *  getting new orders would go first in every look and the rest in none. A slide in flight
 *  is not judged and does not count. */
const unlooked = (g: readonly OrderRecord[]) =>
  g.reduce((t, o) => (o.status === "filling" ? t : Math.min(t, o.lastCheckedAt ?? o.createdAt)), Number.POSITIVE_INFINITY);

function evidenceOrder(o: OrderRecord): EvidenceOrder {
  return {
    id: o.id,
    userId: o.userId,
    assetKind: o.assetKind,
    chain: o.chain,
    evmChainId: o.evmChainId,
    cluster: o.cluster,
    address: o.address,
    side: ORDER_SIDE[o.kind],
    fillStartedAt: o.fillStartedAt ?? o.updatedAt,
  };
}

/** The money for an order is there, and this much of its chain's coin is the order's: then
 *  this is what its wallet's book is from now on. Or it is not, and `lacks` says how much
 *  of that coin is missing for it. */
type Money =
  | { ok: true; payMostRaw: bigint | null; swappedRaw: bigint | null; coin?: PlaceArgs["coin"] }
  | { ok: false; refusal: OrderRefusal; lacks?: Pick<Short, "missing" | "needs"> & NonNullable<PlaceArgs["coin"]> & { book: CoinBook } };

/** The swaps of which nobody has said yet what came of them: the last ones, as many as a
 *  page tells of at a time. */
const openOf = (book: CoinBook, now: number, askKey: string | null = null): SwapOpen[] =>
  book.swaps
    .filter((s) => s.moved === null)
    .slice(-SWAPS_AT_ONCE)
    .map((s) => ({ key: s.key, ago: Math.max(0, now - s.begunAt), ...(askKey !== null && s.askKey === askKey ? { its: true } : {}) }));
const askedOf = ({ chain, wallet }: CoinPlace, s: CoinSwap): SwapAsked => ({ key: s.key, chain, wallet, units: s.units.toString() });

/** Is this a buy whose money is still to be spent? One whose trade has gone out has been
 *  paid for already. */
const toPay = (o: OrderRecord): boolean => ORDER_SIDE[o.kind] === "buy" && !(o.status === "filling" && o.fillReportedAt !== null);

/** When an order's last slide was over, as far as the record can say. One
 *  whose browser has said nothing was over when the server stopped waiting for
 *  it, however much later that was found out. */
const slideOver = (o: OrderRecord): number =>
  o.fillEndedAt ?? o.fillReportedAt ?? (o.fillStartedAt ?? o.updatedAt) + FILL_CLAIM_TTL_MS;

/** The last moment that slide's own trade can have been made. */
const lastMoment = (o: OrderRecord): number => slideOver(o) + FILL_LANDING_MS[o.assetKind];
/** ... and may it still be there, with nobody having seen it? */
const mayTurnUp = (o: OrderRecord, now: number): boolean => now <= lastMoment(o) + FILL_SHOWN_WITHIN_MS;

/** The server let this order's last slide go without learning what became of
 *  it, and a search still reaches back to it ... */
const slideUnknown = (o: OrderRecord, now: number): boolean =>
  o.attention !== null && o.fillStartedAt !== null && now - o.fillStartedAt <= PRIOR_SLIDE_SEARCH_MS;
/** What stays in doubt of an order as a slide of it is let go: what is not known of that
 *  one (`its`), and what was not known before it. */
const doubtAfter = (o: OrderRecord, its: OrderAttention | null): OrderAttention | null =>
  o.attention === "earlier-attempt" ? o.attention : (its ?? o.attention);
/** The answer that settles it: there is no such trade. (A trade that is there and could
 *  not be told to be this order's settles nothing.) */
const isNone = (r: EvidenceResult): boolean => r.state === "not-found" || (r.state === "rejected" && r.traded !== true);
const NO_TRADE: EvidenceResult = { state: "not-found" };
/** ... and the order stands. */
const unsettled = (o: OrderRecord, now: number): boolean => (o.status === "open" || o.status === "triggered") && slideUnknown(o, now);
/** Is another of these being slid on, to buy or to sell the same? Until that one
 *  is over, nobody can say whose of the two a trade is. */
const besideASlide = (o: OrderRecord, among: readonly OrderRecord[]): boolean =>
  among.some((x) => x.id !== o.id && x.status === "filling" && ORDER_SIDE[x.kind] === ORDER_SIDE[o.kind] && x.chain === o.chain && x.address === o.address);
/** An order that may have traded without anybody knowing it yet: it is being slid
 *  on, or was let go like that and its trade may still turn up. */
const inDoubt = (o: OrderRecord, among: readonly OrderRecord[], now: number): boolean =>
  o.status === "filling" || (unsettled(o, now) && (mayTurnUp(o, now) || besideASlide(o, among)));

/** ... and its end date has passed: it ends after one more look for that
 *  slide's trade (`endAfterLook`), and not before. */
const endsUnsettled = (o: OrderRecord, now: number): boolean => o.expiresAt !== null && now >= o.expiresAt && unsettled(o, now);

/** When that trade is looked for the last time. */
const lastLookAt = (o: OrderRecord): number => (o.fillStartedAt ?? slideOver(o)) + PRIOR_SLIDE_SEARCH_MS - LAST_LOOK_BEFORE_MS;

/** When that trade is to be looked for again: one, two, four, eight ... minutes
 *  after the slide was over, and every half hour from then on, for as long as a
 *  search reaches back: some sixteen looks in six hours. (Twice as far apart
 *  each time without end, a trade was found hours after the chain could be read
 *  again, or never.) Counted on from the last look that was MADE
 *  (`fillSearchedAt`): one put off, because others had the time, is still due.
 *  And the last of them is made as those hours end, not up to half an hour
 *  before. */
const nextLookAt = (o: OrderRecord): number => {
  const over = slideOver(o);
  const since = Math.max((o.fillSearchedAt ?? 0) - over, 0);
  const next =
    since >= LOOK_AGAIN_MOST_MS
      ? over + since + LOOK_AGAIN_MOST_MS
      : over + 60_000 * 2 ** (Math.floor(Math.log2(Math.max(since / 60_000, 0.5))) + 1);
  const last = lastLookAt(o);
  return over + since < last ? Math.min(next, last) : next;
};

/** Was a trade made from another wallet than this order's slide was? (Null:
 *  one of the two is not known.) */
const elsewhere = (o: OrderRecord, wallet: string | null | undefined): boolean => o.fillWallet !== null && !!wallet && wallet !== o.fillWallet;

/** Does it go with a plan: a limit buy that carries a take profit or a stop, or one of
 *  the two that such a buy has started? */
const planned = (o: OrderRecord): boolean => o.parentId !== null || carriedExits(o).length > 0;
/** A sell that is no buy's own: it sells of the rest of what is held. */
const ofTheRest = (o: OrderRecord): boolean => ORDER_SIDE[o.kind] === "sell" && o.parentId === null;
/** ... how many, where so many of them are its owner's to sell. */
const shareOf = (order: OrderRecord, own: number, priceUsd: number): number | null =>
  countOf(order.sizeUsd !== null ? Math.min(own, order.sizeUsd / priceUsd) : (own * (order.sizePct ?? 100)) / 100);
/** The orders that stand beside this one: on the same coin, and for the same wallet as
 *  far as that is known of both. */
const isBeside =
  (order: OrderRecord, wallet: string | null) =>
  (o: OrderRecord): boolean =>
    o.id !== order.id && o.chain === order.chain && o.address === order.address && (wallet === null || o.wallet === null || o.wallet === wallet);

/** An address as the chain's record spells it: an EVM one in lower case, and a
 *  Solana one as it is, where the case counts. */
const asRecorded = (address: string): string => (/^0x/i.test(address) ? address.toLowerCase() : address);

/** The order as a trade NAMED for it is held against it: from the start of its
 *  last slide, the only one whose time is on the record. But a name that came
 *  `late`, after the server had stopped waiting, may be any earlier slide's;
 *  none of them traded before the order was placed. (A slide that was taken
 *  back keeps the time it was let go at. One in flight has none.) */
const asNamed = (o: OrderRecord, late = o.fillEndedAt !== null): EvidenceOrder =>
  late && o.fillAttempts > 1 ? { ...evidenceOrder(o), fillStartedAt: o.createdAt } : evidenceOrder(o);

/**
 * Is this launch another network's, or no known network's? An order belongs
 * to the network it is placed on, and a deployment lists and watches only its
 * own. "None" never matches "none": a launch whose network was not recorded,
 * on a deployment that has no such network, would be kept where no list and
 * no look could ever find it.
 */
function launchIsElsewhere(
  launch: { chain: "solana" | "robinhood"; evmChainId: number | null; cluster: string | null },
  scope: NetworkScope
): boolean {
  if (launch.chain === "robinhood") return launch.evmChainId === null || launch.evmChainId !== scope.evmChainId;
  return launch.cluster === null || launch.cluster !== scope.cluster;
}

/** Why an order that is not where a caller needs it cannot do what was asked. */
function stateRefusal(o: OrderRecord): OrderRefusal {
  switch (o.status) {
    case "open":
      // Reached before and gone back is not "hasn't been reached yet".
      return refusal("NOT_READY", o.triggerCount > 0 ? { message: LEVEL_LEFT_WAITING } : {});
    case "triggered":
      // Only reached when a move lost a race to another move that ended here.
      return refusal("BUSY");
    case "filling":
      return refusal("FILL_IN_PROGRESS");
    case "filled":
      return refusal("ALREADY_FILLED");
    case "failed":
    case "cancelled":
    case "expired":
      return refusal("CLOSED");
  }
}

/** An order's claim on a trade that nobody named. */
interface Claim {
  order: OrderRecord;
  /** How far the trade is off the order's size, as a part of it. */
  off: number;
  /** Its slide was let go with nothing proved, or is about to be: its browser
   *  has just said that nothing was sent. */
  letGo: boolean;
}

/** How a search is to go about it (`search`). */
interface SearchHow {
  sentNothing?: boolean;
  ending?: boolean;
  lastCall?: boolean;
  madeBy?: number;
  reaches?: bigint;
}

/** What one search has found out on its way. */
interface SoFar {
  /** The trades that some other order has a claim on too. */
  contested: Set<string>;
  /** The orders that a trade was left to. */
  served: Set<string>;
  /** A trade was met that somebody else may still name, or is about to be
   *  given. Nothing made after it is taken until that is settled. */
  waiting: boolean;
  /** One of this order's size is on its way still, after all this time. It
   *  stands in front of nothing that has settled. */
  onItsWay: boolean;
}

/** Why a search was not made: this account has had its share of them. */
const SEARCHED_TOO_OFTEN = "this account's trades were searched too often just now";
/** ... and why one concluded nothing: a trade that fits is there, and another
 *  of the owner's slides, still in flight, may be the one that made it. */
const ANOTHERS_SLIDE = "the trade may be another slide's, still in flight";

function emptySweep(paused: boolean): SweepResult {
  return {
    paused,
    scanned: 0,
    assets: 0,
    priced: 0,
    blind: 0,
    unread: 0,
    triggered: 0,
    rearmed: 0,
    expired: 0,
    filled: 0,
    released: 0,
    failed: 0,
    errors: 0,
    capped: 0,
    next: null,
    deferred: 0,
    sent: 0,
    handedBack: 0,
    because: null,
    trouble: null,
  };
}

/** Count a failure, and keep what the first one said. */
function troubled(tally: SweepResult, e: unknown): void {
  tally.errors += 1;
  tally.trouble ??= e instanceof Error ? e.message || e.name : String(e);
}

export function createOrderService(deps: OrderServiceDeps): OrderService {
  const { store, assets, prices, purses, evidence, executor } = deps;
  const toView = (o: OrderRecord): SpotOrderView => viewOf(o, executor.fillsWhileAway);

  /** The freshest usable price in a read, or null. */
  function priceOf(read: PriceRead | undefined, now: number): { priceUsd: number; observedAt: number } | null {
    if (!read || !read.ok) return null;
    const p = usablePrice(read.observation, now);
    return p.ok ? { priceUsd: p.priceUsd, observedAt: p.observedAt } : null;
  }

  /** A waiting or ready order, and a reading of its price, in the same shares
   *  (evaluate.ts, rule 6): the reading is taken in the order's. Where the two
   *  differ by a split the token is asked, and if that is its word too, the
   *  order is put into the new shares first. Null when the order was moved
   *  meanwhile. */
  async function inTheSameShares(order: OrderRecord, obs: PriceObservation, now: number): Promise<{ order: OrderRecord; obs: PriceObservation } | null> {
    const its = inShares(obs, order.sharesPerToken);
    if (its === obs || !usablePrice(obs, now).ok) return { order, obs: its };
    const next = splitInto(order, await prices.sharesPerToken(pricedAsset(order)));
    const told = next && inShares(obs, next.sharesPerToken);
    const price = usablePrice(told, now);
    // (A reading older than the last one it was judged against is no news.)
    if (!next || !told || !price.ok || (order.lastPriceAt !== null && price.observedAt < order.lastPriceAt)) return { order, obs: its };
    const put = await store.putInShares(order.id, order.sharesPerToken as number, next, price, now);
    return put && { order: put, obs: told };
  }

  /** A reading's price as this order counts the shares: a stock may have split
   *  since a slide on it began, and what is written of its fill is read beside
   *  its level. */
  const priceFor = (order: OrderRecord, obs: PriceObservation | null | undefined): number | null =>
    obs ? inShares(obs, order.sharesPerToken).priceUsd : null;

  /** Back to waiting; and one that was its owner's to slide this once fills by
   *  itself again (types.ts `ExecutorId`). Only as the order was read: a slow look
   *  that read an old price must not send back one that has been made ready since. */
  const rearm = (order: OrderRecord, now: number, guard: MoveGuard = {}) =>
    store.move(order.id, { type: "rearm", ...(order.executor === "handed" ? { executor: "signer" } : {}) }, now, {
      ...guard,
      triggerCount: order.triggerCount,
      executor: order.executor,
    });

  // ─────────────────────────── watching ───────────────────────────

  /**
   * Judge the waiting and ready orders of ONE asset against one read of its
   * price, and write what follows. Every order here shares the asset, so they
   * share the read. False: the time was up before the last of them. `ready` is
   * given those that fill by themselves and are at their level, and `asking` what is to
   * be asked of others first.
   */
  async function judge(
    orders: readonly OrderRecord[],
    read: PriceRead | undefined,
    now: number,
    tally: SweepResult,
    asking: Asking,
    until: number,
    ready: HandJob[]
  ): Promise<boolean> {
    const told = read && read.ok ? read.observation : null;
    const fresh = priceOf(read, now);
    // By the price each was judged at: two orders on one stock may be kept in
    // different shares of it.
    const seenAt = new Map<number, string[]>();
    const see = (id: string, priceUsd: number) => {
      const ids = seenAt.get(priceUsd);
      if (ids) ids.push(id);
      else seenAt.set(priceUsd, [id]);
    };
    const blind: string[] = [];
    const dropCount: string[] = [];
    let whole = true;
    // A ready one stays so a little past its level (evaluate.ts). And one that was to
    // fill by itself when it got there, and is its owner's now, is one that nobody has
    // told them of.
    const isDue = (o: OrderRecord, priceUsd: number | null): boolean =>
      o.status === "triggered" && (o.executor === "signer" || !wasTold(o)) && priceUsd !== null && levelReached(o.kind, priceUsd, o.levelUsd);
    /** The orders on a stock whose level was seen reached twice. */
    const sighted: Sighted[] = [];

    for (const listed of orders) {
      if (listed.status !== "open" && listed.status !== "triggered") continue;
      if (deps.now() >= until) {
        whole = false;
        break;
      }
      try {
        const same = told ? await inTheSameShares(listed, told, now) : { order: listed, obs: null };
        if (!same || (same.order.status !== "open" && same.order.status !== "triggered")) continue;
        const { order } = same;
        const d = evaluateOrder({ ...order, status: same.order.status }, same.obs, now);
        switch (d.type) {
          case "none":
            see(order.id, d.priceUsd);
            if (isDue(order, d.priceUsd)) ready.push({ order, priceUsd: d.priceUsd });
            break;
          case "unpriced":
            blind.push(order.id);
            // (At its level when that was last read: its owner is to hear of it, hand.ts
            // rule 4. A little past it, a slide would be refused.)
            if (isDue(order, order.lastPriceUsd)) ready.push({ order, priceUsd: null });
            break;
          case "pending":
            await store.setPending(order.id, d.since, d.priceUsd, now);
            see(order.id, d.priceUsd);
            break;
          case "clear-pending":
            dropCount.push(order.id);
            see(order.id, d.priceUsd);
            break;
          case "trigger": {
            if (order.assetKind === "stock" && deps.witness) {
              sighted.push({ order, priceUsd: d.priceUsd });
              break;
            }
            const is = await reached(order, d.priceUsd, now, tally);
            if (is?.executor === "signer") ready.push({ order: is, priceUsd: d.priceUsd });
            see(order.id, d.priceUsd);
            break;
          }
          case "rearm": {
            const out = await rearm(order, now);
            if (out.ok) tally.rearmed += 1;
            see(order.id, d.priceUsd);
            break;
          }
          case "expire": {
            // (One whose last slide is not settled ends in `settleAll`.)
            if (unsettled(order, now)) break;
            const out = await store.move(order.id, { type: "expire" }, now);
            if (out.ok) {
              tally.expired += 1;
              nudge(out.order, out.notificationId);
            }
            break;
          }
        }
      } catch (e) {
        // One order's write failing must not stop the others being looked at.
        troubled(tally, e);
      }
    }

    try {
      if (dropCount.length && fresh) await store.clearPending(dropCount, now, fresh.observedAt);
      if (fresh) for (const [priceUsd, ids] of seenAt) await store.stampChecked(ids, now, { priceUsd, observedAt: fresh.observedAt });
      if (blind.length) await store.stampChecked(blind, now, null);
    } catch (e) {
      troubled(tally, e);
    }
    // Once for all of a stock's orders on one side, and beside the look: whatever
    // others take to say it, nobody else's order waits for them. Those that were left out
    // last time come first, whichever page they are on.
    for (const side of ["buy", "sell"] as const) {
      const its = sighted.filter(({ order }) => ORDER_SIDE[order.kind] === side);
      if (!told || !fresh || its.length === 0) continue;
      const ask = () => borneOut(its, side, { priceUsd: told.priceUsd, observedAt: fresh.observedAt }, now, tally, asking, Math.min(asking.until - STOCK_ASKED_FOR_MS, now + STOCKS_ASKED_FOR_MS));
      asking.add(ask, { since: unlooked(its.map(({ order }) => order)) });
    }
    for (const ids of [...seenAt.values(), sighted]) tally.priced += ids.length;
    tally.blind += blind.length;
    if (!read || (!read.ok && (read.gap === "unreachable" || read.gap === "no-rate"))) tally.unread += blind.length;
    return whole;
  }

  /** An order on a stock at its level, by the price that it was judged at. */
  type Sighted = { order: OrderRecord; priceUsd: number };
  /** What one look asks of others, beside it; what they said to each question; and until
   *  when it goes on with that at the latest. */
  type Asking = Beside & { said: Map<string, Promise<boolean>>; until: number };
  const askingUntil = (until: number): Asking => ({ ...beside(STOCKS_ASKED_AT_ONCE), said: new Map(), until });

  /** These are ready, if others that know what the stock costs say so (ports.ts
   *  `StockWitness`). Not borne out, they stay sighted, and are asked about at the next
   *  look. The ones there is no time left for have not been looked at, and come first
   *  then. One question is asked once in a look, whichever of its pages the orders are on. */
  async function borneOut(its: readonly Sighted[], side: OrderSide, read: { priceUsd: number; observedAt: number }, now: number, tally: SweepResult, asking: Asking, askedUntil: number) {
    const question = `${assetKey(its[0].order)} ${side} ${read.priceUsd}`;
    if (!asking.said.has(question)) {
      if (deps.now() >= askedUntil) return void (tally.deferred += its.length);
      asking.said.set(question, deps.witness!.agrees(pricedAsset(its[0].order), side, read.priceUsd).then((yes) => yes === true, () => false));
    }
    const is = await asking.said.get(question);
    const looked = new Map<number, string[]>();
    for (const { order, priceUsd } of its) {
      if (is && deps.now() >= asking.until) {
        tally.deferred += 1;
        continue;
      }
      try {
        if (is) await reached(order, priceUsd, now, tally);
      } catch (e) {
        troubled(tally, e);
      }
      looked.set(priceUsd, [...(looked.get(priceUsd) ?? []), order.id]);
    }
    try {
      for (const [priceUsd, ids] of looked) await store.stampChecked(ids, now, { priceUsd, observedAt: read.observedAt });
    } catch (e) {
      troubled(tally, e);
    }
  }

  /** An order's level is reached, and it is ready. Null where it is not after all.
   *
   *  Guarded on the first sighting that this look confirmed. The order was read at the
   *  start of the look; if another look has since dropped that sighting, or made the order
   *  ready and let it go back, this is about an order that no longer exists in that state,
   *  and the store refuses it. */
  async function reached(order: OrderRecord, priceUsd: number, now: number, tally: SweepResult): Promise<OrderRecord | null> {
    const { notify } = executor.onTrigger(order, now);
    const out = await store.move(order.id, { type: "trigger", priceUsd, notify }, now, {
      pendingSince: order.pendingSince,
      triggerCount: order.triggerCount,
    });
    if (!out.ok) return null;
    tally.triggered += 1;
    // Only after the write is committed.
    nudge(out.order, out.notificationId);
    return out.order;
  }

  // ── The bell's live nudges ──
  // Sent as soon as a move is committed, beside everything else: a slow one must not
  // hold up the orders still to be judged, or traded. At most NUDGES_AT_ONCE at the
  // same time (a market-wide move makes many orders ready together). Whoever asked for
  // something waits for their own before they are answered, and the watcher for
  // everybody's, until its next look is due. A nudge that fails, or is cut off, is only
  // a bell that rings a little later: the row is written, and the bell also asks by
  // itself.
  const bells = beside(NUDGES_AT_ONCE);
  const nudge = (order: OrderRecord, notificationId: string | null) => bells.add(() => executor.afterTrigger(order, notificationId), { whose: order.userId });
  const nudgesDone = bells.doneFor;

  // ─────────────────────────── settling a fill ───────────────────────────
  //
  // THE RULES OF THIS SECTION, each one learned from a way it went wrong:
  //
  // 1. An order is FILLED only from proof, never from what a browser says.
  // 2. What the browser says is KEPT (that a trade went out, and the name it
  //    gave) but HOLDS nothing. Only the fill itself writes the name that no
  //    other order may hold.
  // 3. A trade the server FINDS BY ITSELF must fit the order's size and have
  //    been made while its slide can have been going on. A small sale the
  //    owner made by hand while a slide was in flight is not that slide's
  //    trade, nor is one made ten minutes after a slide that sent nothing, and
  //    neither may fill a take profit and cancel its stop. Where nobody could
  //    read how much was traded, nothing is concluded: it is not "no trade".
  //    And one that several of the owner's orders have a claim on goes to one
  //    of them, and is never left to nobody (`whose`). (Two limit buys slid
  //    seconds apart: giving the first one the second one's trade would put
  //    the second up for a slide it had already made.)
  //    A trade the browser NAMED needs no such test: it was named.
  // 4. A slide is LET GO (ready again) only when the proof's source has
  //    answered that there is no such trade, and not before that trade can no
  //    longer turn up. While the source cannot be read nothing is concluded;
  //    past a cap, which goes by what stands in the way (`pastCap`), the order
  //    ends as unconfirmed.
  // 5. Every decision to let go or give up is made on a copy of the order,
  //    and the write compares what that copy saw of the browser's report: a
  //    report that arrives while the decision is being made wins.
  // 6. A trade that turns up AFTER its slide was let go is not thrown away:
  //    the server goes on looking for it for hours (`nextLookAt`), takes the slide
  //    back and settles it like any other, and tells the owner. One that is
  //    named after its order has ENDED fills it all the same.
  // 7. An order does not end over a slide nobody has settled. Its end date and
  //    its owner's cancel are preceded by one more look (`lastLook`). Where a
  //    sale of everything ends it, or the end of its buy, that look comes right
  //    after (`lookAfter`): what stands over nothing is ended first.

  /** What a decision about a slide saw of it, for the store to compare. */
  const sawOf = (o: OrderRecord) => ({ claimId: o.fillClaimId ?? undefined, reportedAt: o.fillReportedAt });

  async function release(order: OrderRecord, attention: OrderAttention | null, why: string, now: number, tally?: SweepResult, until?: number) {
    // The owner is told, here and only here: they slid, may have closed the
    // app since, and may believe the order filled. (A slide their own browser
    // reports as over is let go in reportFill, with them looking at it. And of a
    // trade that Sigma was making nobody has been told, hand/hand.ts rule 4.)
    const endedAt = Math.min(now, slideOver(order));
    const out = await store.move(
      order.id,
      { type: "release", attention: doubtAfter(order, attention), endedAt, notify: !isOwnClaim(order) },
      now,
      sawOf(order)
    );
    if (!out.ok) return;
    if (tally) tally.released += 1;
    await store.note(order.id, "released", why, now).catch(() => {});
    // (Not of one that ended with its slide: machine.ts `endsWithSlide`.)
    if (out.order.status === "triggered") nudge(out.order, out.notificationId);
    await lookAfter(out.cancelledPartners, now, tally, until);
  }

  /** Rule 4's cap: the order ends as unconfirmed, its owner is told, and its
   *  linked partner is NOT cancelled. */
  async function giveUp(order: OrderRecord, now: number, tally?: SweepResult) {
    const endedAt = Math.min(now, slideOver(order));
    const out = await store.move(order.id, { type: "fail", reason: "unconfirmed", endedAt }, now, sawOf(order));
    if (!out.ok) return;
    if (tally) tally.failed += 1;
    nudge(out.order, out.notificationId);
  }

  /**
   * Rule 4's cap. Has this slide been waited for as long as it may be? It goes
   * by what stands in the way: a stock buy that is on its way settles by
   * itself; a source that does not answer has the answer when it is back, and
   * so has this account's own next minute of searches; and of a trade that is
   * there and cannot be judged, another look says nothing more. `waited`: how
   * long there has been something to wait for (`settle`).
   */
  function pastCap(order: OrderRecord, r: Extract<EvidenceResult, { state: "unavailable" }>, waited: number, now: number): boolean {
    const since = now - (order.fillStartedAt ?? now);
    if (r.settling) return since > FILL_SETTLING_CAP_MS;
    if (r.unread || r.why === SEARCHED_TOO_OFTEN) return since > FILL_LONGEST_MS;
    return waited > FILL_UNKNOWN_CAP_MS;
  }

  /**
   * Rule 3. Does a trade the server found by itself fit this order's size,
   * and how far off is it, as a part of that size?
   * A buy: it spent the order's dollars, give or take what the coin's rate has
   * moved since. A dollar-sized sell: it brought in between half and one and a
   * half times the order. A sell of so many tokens: it sold as many, give or take a
   * tenth (its slide was told how many; and what its owner sells by hand a minute
   * after one that they declined is another trade). Either of the two, where it was
   * less: it left nothing, which is the whole of what that slide could sell. A share-sized
   * sell: the share of the owner's holding that was sold is within a quarter of
   * the order's own, and never more than fifteen points off.
   * "unknown": the source could not say how much was traded. Where it gives
   * tokens and no dollars, those are worked out at the price the asset trades
   * at, which can bear a trade out and can never rule one out: a large buy on
   * a small curve moves that price by itself.
   */
  function fitOf(order: OrderRecord, size: TradeSize | null, priceUsd: number | null): { fit: "fits" | "other" | "unknown"; off: number } {
    const unknown = { fit: "unknown", off: Number.POSITIVE_INFINITY } as const;
    const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
    if (!size) return unknown;
    /** Everything there was, and that was less than the order is for. */
    const allThereWas = ORDER_SIDE[order.kind] === "sell" && known(size.shareLeft) && leftNothing(size.shareLeft);
    // So many tokens before anything else: where the server counted them out,
    // that is what the slide was told, whatever the order's own size.
    const count = tokensOf(order);
    if (count !== null) {
      if (!known(size.tokens)) return unknown;
      const ratio = size.tokens / count;
      // How far off, to the token. Some tokens keep a cut of every transfer: the
      // venue writes down what reached it, and what the order was for is what LEFT
      // the wallet. (Where more left than such a cut explains, a tax was paid
      // beside the sale, and the venue's figure is the one.)
      const left = known(size.shareSold) && size.shareSold > 0 && known(size.shareLeft) ? (1 - size.shareLeft) / size.shareSold : 1;
      const sold = left > 1 && left <= 1 / (1 - TRANSFER_CUT_MOST) ? ratio * left : ratio;
      const off = Math.abs(sold - 1);
      // All there was is a step off at the most: before any other size, and after
      // an order whose count it is to the token.
      if (allThereWas && sold < 1) return { fit: "fits", off: Math.min(off, SAME_COUNT_STEP) };
      return { fit: Math.abs(ratio - 1) <= FOUND_COUNT_WITHIN ? "fits" : "other", off };
    }
    if (order.sizeUsd !== null) {
      const at = priceUsd ?? order.triggeredPriceUsd ?? order.levelUsd;
      const usd = known(size.usd) ? size.usd : known(size.tokens) ? size.tokens * at : null;
      if (!known(usd)) return unknown;
      // (What a buy pays can be less than its dollars: `payMostRaw`.)
      const coinUsd = known(size.usd) && known(size.coins) && size.coins > 0 ? size.usd / size.coins : undefined;
      const ratio = usd / paysUsd(order, coinUsd);
      if (allThereWas && ratio < 1) return { fit: "fits", off: 0 };
      const off = Math.abs(ratio - 1);
      const [least, most] =
        ORDER_SIDE[order.kind] === "buy"
          ? [FOUND_BUY_MIN_RATIO, FOUND_BUY_MAX_RATIO]
          : [FOUND_TRADE_MIN_RATIO, FOUND_TRADE_MAX_RATIO];
      if (ratio >= least && ratio <= most) return { fit: "fits", off };
      return known(size.usd) ? { fit: "other", off } : unknown;
    }
    if (!known(size.shareSold)) return unknown;
    const pct = order.sizePct ?? 100;
    const points = Math.abs(size.shareSold * 100 - pct);
    const fit = points <= Math.min(FOUND_TRADE_SHARE_POINTS, pct * FOUND_TRADE_SHARE_PART) ? "fits" : "other";
    return { fit, off: points / pct };
  }

  /**
   * A trade the browser NAMED needs no such test, but for one case: a sell that
   * sold less than half of the tokens, or of the share, that its order is for,
   * and left some. That is not what the order was placed to do (a page that
   * remembered an old balance sold a share of that one), and calling it filled
   * would take a stop down over what is still held. Nothing left in ANOTHER
   * wallet than the slide's says nothing of that. Where nobody can say what was
   * left, the trade was named and is the order's.
   */
  function soldTooLittle(order: OrderRecord, { size, wallet }: Extract<EvidenceResult, { state: "confirmed" }>): boolean {
    const count = tokensOf(order);
    if (ORDER_SIDE[order.kind] !== "sell" || (count === null && order.sizeUsd !== null) || !size) return false;
    const [sold, asked] = count !== null ? [size.tokens, count] : [size.shareSold, (order.sizePct ?? 100) / 100];
    if (typeof sold !== "number" || typeof size.shareLeft !== "number") return false;
    if (leftNothing(size.shareLeft) && !elsewhere(order, wallet)) return false;
    return sold < asked * FOUND_TRADE_MIN_RATIO;
  }

  /** The asset's price right now, or null: for sizing a found trade when its
   *  source cannot say what it was worth. */
  async function priceNow(order: OrderRecord): Promise<number | null> {
    if (order.sizeUsd === null || tokensOf(order) !== null) return null;
    try {
      const read = (await prices.read([pricedAsset(order)])).get(assetKey(order));
      return read?.ok && priceOf(read, deps.now()) ? priceFor(order, read.observation) : null;
    } catch {
      return null;
    }
  }

  /**
   * What came of an order's last slide. Where that was one of Sigma's own it is asked
   * for by its trade's name, and only else searched for (`search`).
   */
  async function whatCameOf(order: OrderRecord, priceUsd: number | null, how: SearchHow = {}): Promise<EvidenceResult> {
    const own = await ownLast(order);
    return own === "nothing" ? NO_TRADE : (own ?? search(order, priceUsd, how));
  }

  /**
   * What came of an order's last slide, where that was one of Sigma's own: told by the
   * name of its trade, which the hand has written down (hand/ports.ts `Try`). Where
   * its chain does not show it by that, it is searched for as one that a browser named
   * is, that one alone. (A search for whatever fits meets what its owner sells by hand,
   * too.) "nothing": the hand has written down that it traded nothing. Null: it was its
   * owner's slide, or nobody has the name.
   */
  async function ownLast(o: OrderRecord): Promise<EvidenceResult | "nothing" | null> {
    let ref: string | null | undefined;
    try {
      ref = (await ownAmong([o])).get(o.id);
    } catch {
      return { state: "unavailable", why: "whose slide that was could not be read", maybe: true };
    }
    if (!ref) return ref === null ? "nothing" : null;
    let is = await evidence.check(evidenceOrder(o), ref);
    if ((is.state === "not-found" || is.state === "unavailable") && deps.now() - (o.fillStartedAt ?? 0) <= PRIOR_SLIDE_SEARCH_MS) {
      is = await search({ ...o, fillReportedRef: ref, fillEndedAt: null }, null);
    }
    return is.state === "confirmed" && (await fillsAnother(o, is.ref)) ? { state: "rejected", why: "it fills another order" } : is;
  }
  /** Those of these whose last slide was one of Sigma's own: the name of its trade, or
   *  null where it is known that there is none. (Under way, and nothing named: nothing
   *  has been sent. hand.ts, rule 2.) */
  async function ownAmong(orders: readonly OrderRecord[]): Promise<Map<string, string | null>> {
    const its = new Map<string, string | null>();
    const over: OrderRecord[] = [];
    for (const o of orders) {
      if (o.status !== "filling") over.push(o);
      else if (isOwnClaim(o) && o.fillReportedRef === null) its.set(o.id, null);
    }
    const slid = over.filter((o) => o.fillAttempts > 0);
    if (!deps.hand || slid.length === 0) return its;
    const kept = await deps.hand.tries.of(slid.map((o) => o.id));
    for (const o of slid) {
      const t = kept.get(o.id);
      if (t?.slide === o.fillAttempts && (t.settled || t.sent !== null)) its.set(o.id, t.sent?.ref ?? null);
    }
    return its;
  }

  /**
   * Rule 3: the server's own search for a slide's trade. The ONLY place a
   * search is made, so nothing it finds can fill an order without having been
   * asked about (`whose`): the source passes over what is not this order's (a
   * small buy made by hand seconds before the slide must not hide the slide's
   * own trade), and what it answers with was taken there or is asked about
   * here. Never throws: a search that failed is "could not be read".
   *
   * `sentNothing`: the slide's own browser has just said so. It was at it
   * until this moment, however long ago the server would have stopped waiting.
   * `ending`: the order is about to end, and nothing is made on top of it.
   * `lastCall`: a new slide waits no longer for what cannot be told. A trade
   * in hand is then taken, though an older one was never read and it could be
   * another order's: that one is at worst left with the older, and a new slide
   * would be made on top of this one. One still on its way after all this time
   * stands in front of nothing that has settled, and is said to be there.
   * `madeBy`: what was made after that cannot be this slide's.
   * `reaches`: a source that has not got to that block has not answered.
   *
   * For a slide in flight whose browser NAMED its trade the search is for that
   * one alone, and nothing else that is met says anything. It is looked for as
   * it is checked (`asNamed`), as far back and however late it was made. (Looked
   * for from the start of the LAST slide, one that was an earlier slide's was
   * not there, and the order was slid on again over a trade that had landed.)
   */
  async function search(
    order: OrderRecord,
    priceUsd: number | null,
    { sentNothing = false, ending = false, lastCall = false, madeBy, reaches }: SearchHow = {}
  ): Promise<EvidenceResult> {
    if (!maySearch(order.userId)) return { state: "unavailable", why: SEARCHED_TOO_OFTEN };
    const taken = new Set<string>();
    const soFar: SoFar = { contested: new Set(), served: new Set(), waiting: false, onItsWay: false };
    const accept = async (met: MetTrade): Promise<TradeVerdict> => {
      // This slide's browser has NAMED its trade: it is that one, whatever its
      // size and whichever wallet made it, and no other.
      if (order.fillReportedRef !== null) {
        if (!isNamedBy(order, met)) return "theirs";
        if (met.settling) return "unclear";
        taken.add(met.ref);
        return "take";
      }
      if (lastCall && met.settling) {
        // (One that another order's browser has NAMED is that order's.)
        const others = await othersOf(order).catch(() => []);
        if (others.some((o) => isNamedBy(o, met))) return "theirs";
        soFar.onItsWay ||= fitOf(order, met.size, priceUsd).fit !== "other";
        return "unlikely";
      }
      const verdict = await whose(order, met, priceUsd, { sentNothing, ending }, soFar);
      if (verdict === "take") taken.add(met.ref);
      return verdict;
    };
    const sought: EvidenceOrder =
      order.fillReportedRef === null
        ? { ...evidenceOrder(order), reaches, notAfter: madeBy ?? Math.max(lastMoment(order), sentNothing ? deps.now() : 0) }
        : { ...asNamed(order), named: order.fillReportedRef };
    try {
      const r = await evidence.discover(sought, accept);
      if (r.state !== "confirmed") {
        if (soFar.waiting && r.state === "unavailable") return { ...r, why: ANOTHERS_SLIDE };
        return soFar.onItsWay ? { state: "unavailable", why: "a trade that may be this order's is still on its way", maybe: true, settling: true } : r;
      }
      const verdict = taken.has(r.ref) ? "take" : await accept(metOf(r));
      // An older one is likelier to be this order's own. Where whose that is
      // will be known before long, it is waited for. Where it could not be
      // read or judged, this one is taken unless it could be another order's.
      const tooSoon = soFar.waiting || (!lastCall && r.pastDoubt === true && soFar.contested.has(r.ref));
      if (verdict === "take" && !tooSoon) return r;
      if (verdict === "take" || verdict === "unclear") {
        return { state: "unavailable", why: soFar.waiting ? ANOTHERS_SLIDE : "the trade may be this order's", maybe: true };
      }
      return { state: "rejected", why: "the trade is not this order's", traded: verdict === "unlikely" };
    } catch {
      return { state: "unavailable", why: "the search failed", unread: true };
    }
  }

  /** Has its last slide been heard of within half an hour? */
  const heardOfLately = (o: OrderRecord, now: number): boolean =>
    now - Math.max(o.fillStartedAt ?? now, o.fillReportedAt ?? 0) <= PRIOR_SLIDE_WAIT_MS;

  /** Does another slide wait for this one? For half an hour from the last that
   *  was heard of it, and then no longer: its source is down, and a stop must
   *  not be held up for hours. */
  const waitedFor = (o: OrderRecord, now: number): boolean => o.status === "filling" && heardOfLately(o, now);

  /** One look, now, at an order's last slide, where another slide has to count
   *  with its trade: one that is under way, or one that was let go before anybody
   *  learned what became of it. True where nobody can say yet. It has gone out
   *  and is not proved, or a trade is there that cannot be told. Or, for as long
   *  as its own can still turn up, the look could not be made; or it met a trade
   *  that does not fit a buy whose browser has said nothing (one that took all
   *  there was got less than it asked for). False where this look settles it,
   *  where nothing has traded so far, and where it is waited for no more. */
  async function stillOut(order: OrderRecord, others: readonly OrderRecord[], now: number): Promise<boolean> {
    const waits = heardOfLately(order, now);
    const flying = order.status === "filling";
    const priceUsd = await priceNow(order);
    if (flying && order.fillReportedAt !== null) await settle(order, priceUsd, now).catch(() => {});
    else {
      const found = await whatCameOf(order, priceUsd, { lastCall: !waits });
      if (found.state !== "confirmed") {
        if (found.state !== "unavailable") {
          return flying && ORDER_SIDE[order.kind] === "buy" && mayTurnUp(order, now) && found.state === "rejected" && found.traded === true;
        }
        return mayTurnUp(order, now) || (waits && (found.maybe === true || found.why === SEARCHED_TOO_OFTEN || besideASlide(order, others)));
      }
      if (!flying) await takeBack(order, null, found, now).catch(() => null);
      else if ((await finish(order, found, priceUsd, now).catch(() => null)) === "used") return false;
    }
    return waits && (await store.get(order.id))?.status === "filling";
  }

  /** Has an order of this account traded this asset since that reading of its
   *  wallet, or at its very moment? Then what the wallet held is not what is there
   *  now: its node is a little behind, or the trade landed as it was being asked. */
  async function tradedSince(purse: Purse, o: Pick<OrderRecord, "userId" | "chain" | "address">): Promise<boolean> {
    return (await lastFills(o)).some((x) => x.filledAt !== null && x.filledAt >= purse.at);
  }
  const lastFills = (o: Pick<OrderRecord, "userId" | "chain" | "address">): Promise<OrderRecord[]> =>
    store.listForUser(o.userId, { scope: deps.scope, asset: { chain: o.chain, address: o.address }, statuses: ["filled"], latest: "ended", limit: LAST_FILLS });
  /** Is this trade another order's already? */
  const fillsAnother = async (o: OrderRecord, ref: string): Promise<boolean> => (await lastFills(o)).some((x) => x.id !== o.id && x.fillRef === ref);

  // How many searches each account has caused in the last minute, in this
  // process. One search reads the owner's recent trades from the chain, a
  // dozen calls; without this, one account could spend everybody's share.
  const searched = new Map<string, number[]>();
  function maySearch(userId: string): boolean {
    const now = deps.now();
    const recent = (searched.get(userId) ?? []).filter((t) => now - t < 60_000 && t <= now);
    if (recent.length >= SEARCHES_PER_MINUTE) return false;
    recent.push(now);
    searched.set(userId, recent);
    if (searched.size > 5_000) {
      for (const [id, at] of searched) if (at.every((t) => now - t >= 60_000)) searched.delete(id);
    }
    return true;
  }

  /** What the account has standing on this order's asset, the order itself among it. */
  const liveOn = (o: OrderRecord): Promise<OrderRecord[]> =>
    store.listForUser(o.userId, { scope: deps.scope, asset: { chain: o.chain, address: o.address }, statuses: LIVE_STATUSES, limit: LIST_LIMIT });

  /** The owner's other orders on this asset and this side that a trade could be
   *  for. */
  const othersOf = async (order: OrderRecord): Promise<OrderRecord[]> => {
    const all = await store.listForUser(order.userId, {
      scope: deps.scope,
      asset: { chain: order.chain, address: order.address },
      statuses: ["filling", "failed", "triggered", "open"],
      limit: LIST_LIMIT,
    });
    return all.filter((o) => o.id !== order.id && ORDER_SIDE[o.kind] === ORDER_SIDE[order.kind]);
  };
  /** Has that order's browser named this very trade? */
  const isNamedBy = (o: OrderRecord, met: MetTrade): boolean =>
    o.fillReportedRef !== null && (o.fillReportedRef === met.ref || met.names?.includes(o.fillReportedRef) === true);

  /**
   * Rule 3's second half: a trade that proves, and that nobody has named for
   * this order. Whose is it?
   *
   * First its wallet: one made from another than the slide named is passed over
   * (`unlikely`, and not `theirs`: which wallet it was is only what the browser
   * said). Then its size. Not this order's: passed over too (a buy that
   * finishes a curve is cut short by it, so the order is marked if nothing
   * better turns up). Not to be read: `unclear`. If it fits, every other order
   * of the owner's on this asset and side is asked after. One whose browser
   * NAMED this trade: it is `theirs`. One that named another wants no other.
   * The rest have a claim, if the trade fits their wallet, their time and their
   * size too:
   *
   *   While a browser of the two may still name it, nobody takes it, whatever
   *   its size: a buy cut short by its curve's end is its own slide's all the
   *   same. `unclear`.
   *
   *   One whose last slide was Sigma's own has no claim: that trade has its name, and
   *   is known by it.
   *
   *   Then it goes to the order it fits best (`better`). That order takes it at
   *   its own next look or before its own next slide, and the others look on
   *   past it. AN ORDER OWNS ONE TRADE: one that a trade was left to is out of
   *   the running for the next (`served`), or it would be left them all.
   *
   *   But an order that was LET GO does not pass over a trade that fits it as
   *   well as it fits any other: its owner may be about to slide on it again,
   *   and the other may already have found one of its own. If a slide in flight
   *   fits it as well, that one is settled within moments and is waited for
   *   (`unclear`). If only other let-go orders do, the first to ask takes it,
   *   and the next finds the next: two trades, two orders, and never a third.
   *   (Unless it is about to END: then the trade is the better one's after all.
   *   Taken by the order its owner is cancelling, it was gone from the one they
   *   are keeping, and that one was offered for a second buy.)
   *
   * Unanswerable: `unclear`. An answer that could be wrong is not acted on.
   */
  async function whose(
    order: OrderRecord,
    met: MetTrade,
    priceUsd: number | null,
    { sentNothing, ending }: { sentNothing: boolean; ending: boolean },
    soFar: SoFar
  ): Promise<TradeVerdict> {
    if (elsewhere(order, met.wallet)) return "unlikely";
    const mine = fitOf(order, met.size, priceUsd);
    if (mine.fit === "other") return "unlikely";
    if (mine.fit === "unknown") return "unclear";
    let others: OrderRecord[];
    let own: Map<string, string | null>;
    try {
      others = await othersOf(order);
      own = await ownAmong(others);
    } catch {
      return "unclear";
    }
    const now = deps.now();
    const me: Claim = { order, off: mine.off, letGo: order.status !== "filling" || sentNothing };
    const wasLetGo = order.status !== "filling";
    let wait = false;
    let leftTo: Claim | null = null;
    for (const o of others) {
      if (isNamedBy(o, met) || own.get(o.id) === met.ref) return "theirs";
      if (o.fillReportedRef !== null || own.has(o.id)) continue;
      if (o.fillStartedAt === null || soFar.served.has(o.id) || elsewhere(o, met.wallet)) continue;
      if (met.madeAt < o.fillStartedAt - FILL_DISCOVER_SKEW_MS || met.madeAt > lastMoment(o)) continue;
      const theirs = fitOf(o, met.size, priceUsd);
      const them: Claim = { order: o, off: theirs.off, letGo: o.status !== "filling" };
      const naming = mayStillName(them, now);
      if (theirs.fit === "other" && !naming) continue;
      soFar.contested.add(met.ref);
      if (naming || mayStillName(me, now)) wait = true;
      else if (wasLetGo && !them.letGo) wait ||= !clearly(me, them, met.madeAt);
      else if (wasLetGo && !ending ? clearly(them, me, met.madeAt) : better(them, me, met.madeAt)) {
        if (leftTo === null || better(them, leftTo, met.madeAt)) leftTo = them;
      }
    }
    if (wait) {
      soFar.waiting = true;
      return "unclear";
    }
    if (leftTo === null) return "take";
    soFar.served.add(leftTo.order.id);
    return "unlikely";
  }

  /** Can this slide's browser still name its trade? Only while it has said
   *  nothing of it, and only for as long as it is waited for. */
  const mayStillName = (c: Claim, now: number): boolean =>
    !c.letGo && c.order.fillReportedAt === null && now - (c.order.fillStartedAt ?? now) <= FILL_CLAIM_TTL_MS;

  /**
   * Is the trade clearly the first one's, and not the second's? By size: but one
   * whose slide was over before the trade was made has to fit it better by a
   * good deal. (A slide was declined in the wallet, the next one on another
   * order traded, and its tab closed: that trade is the second one's, though it
   * came out a shade nearer to the first one's size.)
   */
  function clearly(a: Claim, b: Claim, madeAt: number): boolean {
    const over = (c: Claim) => c.letGo && c.order.status !== "filling" && madeAt > slideOver(c.order);
    const step = (c: Claim) => (tokensOf(c.order) === null ? SAME_FIT_STEP : SAME_COUNT_STEP);
    const steps = (c: Claim) => Math.round(c.off / step(c)) + (over(c) ? OVER_FIT_STEPS : 0);
    return steps(a) < steps(b);
  }

  /**
   * Does a trade nobody named fit the first of two claims better? By `clearly`;
   * where that is as good as the same, a slide still in flight before one that
   * was let go (that one's browser said that nothing was sent, or was waited
   * for in vain); then one that was accepted before the trade was made (its own
   * can only SEEM to be older, by what two clocks differ); then the slide it
   * was made nearest to; then the ids, so that no two orders can ever both be
   * the better one.
   */
  function better(a: Claim, b: Claim, madeAt: number): boolean {
    if (clearly(a, b, madeAt) || clearly(b, a, madeAt)) return clearly(a, b, madeAt);
    if (a.letGo !== b.letGo) return b.letGo;
    const after = (c: Claim) => madeAt - (c.order.fillStartedAt ?? 0);
    if ((after(a) >= 0) !== (after(b) >= 0)) return after(a) >= 0;
    if (after(a) !== after(b)) return Math.abs(after(a)) < Math.abs(after(b));
    return a.order.id < b.order.id;
  }

  /**
   * Rule 1 and rule 2 together: the fill, written with the trade that proves
   * it. "filled": done. "used": this trade already fills ANOTHER order, so it
   * is that order's and never this one's; nothing was written. "moved": the
   * order was no longer this slide's to fill, or, for a trade the server found
   * by itself, the browser has said more of the slide since (rule 5): it may
   * just have named the slide's own. (An order that has ended is filled by a
   * trade that comes late all the same, rule 6.)
   */
  async function finish(
    order: OrderRecord,
    proof: Extract<EvidenceResult, { state: "confirmed" }>,
    priceUsd: number | null,
    now: number,
    tally?: SweepResult,
    until?: number
  ): Promise<"filled" | "used" | "moved"> {
    const late = !isLive(order.status);
    const away = await madeAway(order, proof);
    const out = await store.move(
      order.id,
      {
        type: "fill",
        ref: proof.ref,
        at: proof.at,
        priceUsd,
        tokensRaw: proof.tokensRaw,
        quoteRaw: proof.quoteRaw,
        tokens: proof.size?.tokens ?? null,
        usd: proof.size?.usd ?? null,
        wallet: proof.wallet ?? null,
        ...(sellsAll(order, proof.size) ? { soldAll: true as const } : {}),
        ...(away ? { away: true as const } : {}),
        ...(late ? { late: true as const } : {}),
      },
      now,
      late ? { userId: order.userId } : order.fillReportedRef === null ? sawOf(order) : { claimId: order.fillClaimId ?? undefined }
    );
    if (out.ok) {
      if (tally) tally.filled += 1;
      if (out.notificationId !== null) nudge(out.order, out.notificationId);
      await lookAfter(out.cancelledPartners, now, tally, until);
      return "filled";
    }
    return out.tradeUsed ? "used" : "moved";
  }

  /** Did Sigma make this trade of the order's? The hand writes down the name of each of
   *  its own before it is sent, on the order and beside it (hand/hand.ts, rule 2). Where
   *  neither says so, it did not. (Where that cannot be read just now, nothing is written
   *  down of the fill either: this throws.) */
  async function madeAway(order: OrderRecord, proof: Extract<EvidenceResult, { state: "confirmed" }>): Promise<boolean> {
    const names = [proof.ref, ...(proof.names ?? [])];
    if (isOwnClaim(order) && order.fillReportedRef !== null && names.includes(order.fillReportedRef)) return true;
    if (!deps.hand || order.fillAttempts === 0) return false;
    const sent = (await deps.hand.tries.of([order.id])).get(order.id)?.sent;
    return !!sent && names.includes(sent.ref);
  }

  /**
   * Rule 7, for orders that have just ended with another one's sale, with their
   * buy, or with the slide that had kept such a sale from ending them. One of
   * them whose last slide nobody has settled may have traded before that: one
   * look for its trade, the last anybody makes, and found, it fills the order
   * that has ended, whose owner is told. A few of them, and none begun after
   * `until`: what the watcher's look has left of its time, and for a request as
   * long as a look may take. Never throws.
   */
  async function lookAfter(ended: readonly OrderRecord[], now: number, tally?: SweepResult, until = deps.now() + SETTLE_BUDGET_MS) {
    for (const o of ended.filter((e) => slideUnknown(e, now)).slice(0, SETTLES_PER_ACCOUNT)) {
      if (deps.now() >= until) return;
      const found = await whatCameOf(o, await priceNow(o), { ending: true, lastCall: true });
      if (found.state === "confirmed") await finish(o, found, null, now, tally, until).catch(() => {});
    }
  }

  /** When is this slide's proof to be looked for again? A search costs a dozen
   *  calls to the chain and a named trade one or two, so each has its pace. (A
   *  named trade that has not been shown in its time is searched for as well.)
   *  The order's own "last looked at" stamp keeps it, across processes. */
  function settleAt(order: OrderRecord): number {
    if (order.lastCheckedAt === null) return 0;
    const inItsTime = order.lastCheckedAt - waitingSince(order) <= FILL_EVIDENCE_WINDOW_MS[order.assetKind];
    return order.lastCheckedAt + (order.fillReportedRef && inItsTime ? FILL_CHECK_EVERY_MS : FILL_DISCOVER_EVERY_MS);
  }

  /** Since when there has been something to wait for: since the browser last
   *  said something new of the slide, or since the slide itself. */
  const waitingSince = (order: OrderRecord): number => Math.max(order.fillStartedAt ?? 0, order.fillReportedAt ?? 0);

  /**
   * Bring one fill in flight to its end if it can be: proved, shown not to be
   * a fill, or given up on. Whether it is due is the caller's question
   * (`settleAt`); a report that says something new is settled at once. `until`:
   * when the watcher's look has no more time to begin anything.
   */
  async function settle(order: OrderRecord, priceUsd: number | null, now: number, tally?: SweepResult, until?: number) {
    if (order.status !== "filling" || order.fillStartedAt === null) return;
    // Sigma's own trade is seen to by the hand that made it, which has its bytes
    // and knows until when it can land. Here it is written down where it is
    // proved, and nothing else is concluded.
    if (deps.hand && isOwnClaim(order)) {
      const r = order.fillReportedRef === null ? null : await evidence.check(asNamed(order), order.fillReportedRef);
      if (r?.state === "confirmed") await finish(order, r, priceUsd, now, tally, until);
      return;
    }
    // How long that is. And past the longest, whatever has been said since:
    // `Infinity` is past them all.
    const waited = now - order.fillStartedAt > FILL_LONGEST_MS ? Number.POSITIVE_INFINITY : now - waitingSince(order);

    // ── The browser NAMED a trade: that trade is checked ──
    if (order.fillReportedRef) {
      const shown = await evidence.check(asNamed(order), order.fillReportedRef);
      const inItsTime = waited <= FILL_EVIDENCE_WINDOW_MS[order.assetKind];
      // (A wallet's own screen can send a second time for one slide on Robinhood,
      // and gives back the last one's name. That it failed is believed after one
      // look for the one before it. On Solana what is sent again is the same one.)
      const other = shown.state === "rejected" && !shown.traded && order.chain === "robinhood" && order.assetKind === "launch";
      // (Where a search is due and this look has no time left for one, it has
      // not been looked at, and is not marked so: it goes first in the next.)
      if (((shown.state === "not-found" && !inItsTime) || other) && deps.now() >= (until ?? Number.POSITIVE_INFINITY)) {
        if (tally) tally.deferred += 1;
        return;
      }
      await store.stampChecked([order.id], now, null).catch(() => {});
      // The source answers and has never seen it. Past the window it did not
      // land, if the search for it says so too. (A chain's address is many
      // nodes, and the trade may have been asked of one that is behind, and the
      // time of one that is not. A search is held to one point of the chain.
      // Let go on the first word alone, the order was changed for another one,
      // and that one bought a second time.)
      if (shown.state === "not-found" && inItsTime) return;
      const r = shown.state === "not-found" ? await whatCameOf(order, priceUsd) : shown;
      if (r.state === "confirmed") {
        if (soldTooLittle(order, r)) return release(order, "unconfirmed-attempt", "the reported trade sold too little to be this order's", now, tally, until);
        const did = await finish(order, r, priceUsd, now, tally, until);
        // Named, real, and already another order's fill: not this one's. What
        // this slide itself did is then not known.
        if (did === "used") await release(order, "unconfirmed-attempt", "the reported trade already fills another order", now, tally, until);
        return;
      }
      // Rule 4: nothing can be concluded.
      if (r.state === "unavailable") {
        if (pastCap(order, r, waited, now)) await giveUp(order, now, tally);
        return;
      }
      // The named trade is real and is not this order's fill (it failed on
      // chain, or it is another trade): ready again. Where a trade DID go
      // through and only its wallet is not on the owner's record, the order is
      // marked, and looked into once more before a second slide.
      if (shown.state === "rejected") {
        const by = (order.fillReportedAt ?? now) + FILL_OTHER_WITHIN_MS;
        const met = other ? await search({ ...order, fillReportedRef: null }, priceUsd, { madeBy: by, reaches: shown.block }) : shown;
        if (met.state === "confirmed" && (await finish(order, met, priceUsd, now, tally, until)) !== "used") return;
        // (A node that has not got to that block is asked again, for a minute. After
        // that none which calls itself up to date is short of it. A source that is
        // down is not waited for here.)
        if (met.state === "unavailable" && met.notReached && waited < FILL_SHOWN_WITHIN_MS) return;
        const unsure = met.state === "unavailable" || (met.state === "rejected" && met.traded === true);
        return release(order, unsure ? "unconfirmed-attempt" : null, shown.why, now, tally, until);
      }
      return release(order, "unconfirmed-attempt", "the reported trade was never found", now, tally, until);
    }

    // ── No trade was named: the server searches for one that is this order's ──
    const r = await whatCameOf(order, priceUsd);
    await store.stampChecked([order.id], now, null).catch(() => {});
    if (r.state === "confirmed") {
      const did = await finish(order, r, priceUsd, now, tally, until);
      if (did !== "used") return;
      // That trade is another order's fill: for this one, nothing was found.
    }

    // Rule 4: the source could not be read, or a trade is there and cannot be
    // judged yet (still on its way, of a size nobody could read, or perhaps
    // another slide's, whose browser may be about to name it). Never let go on
    // that; give up only at the cap.
    if (r.state === "unavailable") {
      if (!pastCap(order, r, waited, now)) return;
      // One last look before that. A trade in hand is taken now, though an
      // older one never arrived or could never be read: an order does not end
      // as unconfirmed over a trade that proves it.
      const last = await whatCameOf(order, priceUsd, { lastCall: true });
      const did = last.state === "confirmed" ? await finish(order, last, priceUsd, now, tally, until) : "used";
      if (did === "used") await giveUp(order, now, tally);
      return;
    }
    // The source answered, and there is no trade that fits. What is waited
    // for now is only time: until this slide's own can no longer turn up. One
    // that has said nothing may have a wallet prompt open for as long as its
    // browser has to answer it, and what is signed at the end of that still has
    // to land and to be shown. (Let go before, the order was ready for a second
    // slide while the first one's trade was landing.)
    if (mayTurnUp(order, now) && Number.isFinite(waited)) return;
    return release(
      order,
      "unconfirmed-attempt",
      order.fillReportedAt !== null ? "a trade was reported and never found" : "the slide ended with nothing reported and no trade found",
      now,
      tally,
      until
    );
  }

  /**
   * Rule 6. A slide that was let go is taken back because its trade has
   * turned up: a report came late and named it (`named`), or the search
   * before the next slide found it. With `proof` the fill follows at once.
   * Without it (the trade was named and its source has not shown it yet), or
   * if the fill's write fails, or if this process ends in between, the order
   * is a slide in flight again, under the time it really began and the name
   * it was given, and the watcher's next look settles it by the usual rules.
   * What it is NOT is ready: nobody can slide a second time on top of it.
   * Returns the order as it stands after; null when someone moved it first.
   * (Where a PROVED trade is in hand that is no reason to drop it: another
   * request, whose own look came a moment too early to see it, has ended the
   * order or let its owner slide again, and nobody looks for that trade any
   * more. It fills the order as it is by then, as it does in `namedLate`. But
   * not one that a search FOUND, where the slide in flight has named another
   * since: that one is this order's own, and this one may have been made by
   * hand.)
   */
  async function takeBack(
    order: OrderRecord,
    named: string | null,
    proof: Extract<EvidenceResult, { state: "confirmed" }> | null,
    now: number,
    until?: number
  ): Promise<OrderRecord | null> {
    const claimId = deps.newToken();
    const back = await store.move(order.id, { type: "recover", claimId, ref: named }, now, { userId: order.userId });
    if (!back.ok) {
      const is = back.current;
      if (!proof || !is || is.status === "open" || is.status === "triggered" || is.status === "filled") return null;
      if (named === null && is.status === "filling" && is.fillReportedRef !== null && !isNamedBy(is, metOf(proof))) return null;
      return (await finish(is, proof, null, now, undefined, until).catch(() => null)) === "filled" ? store.get(order.id) : null;
    }
    if (proof) {
      const did = await finish(back.order, proof, null, now, undefined, until).catch(() => "failed" as const);
      if (did === "used") {
        // Another order's fill after all: this one is let go as it was. (That
        // other order may be its own partner. Then it ends: machine.ts
        // `endsWithSlide`.) A trade its own browser named for it is another's:
        // what this slide did is still not known.
        const attention = doubtAfter(order, named === null ? null : "unconfirmed-attempt");
        const out = await store
          .move(order.id, { type: "release", attention, endedAt: slideOver(order) }, now, { claimId })
          .catch(() => null);
        if (out?.ok) await lookAfter(out.cancelledPartners, now, undefined, until);
        // A slide is let go to "ready". One that was taken back from waiting
        // goes back to waiting.
        if (order.status === "open" && out?.ok && out.order.status === "triggered") {
          await store.move(order.id, { type: "rearm" }, now).catch(() => {});
        }
      }
    }
    return store.get(order.id);
  }

  /**
   * Rule 6, for a report: a trade NAMED after its slide was let go (a wallet
   * prompt approved late, a phone that slept). It is checked (`asNamed`),
   * whichever slide of the order made it.
   *   Proved: this order has traded, and is filled by it, as it would have
   *     been in time, whatever the price or its owner has done since. Proved is
   *     proved: an order that moved while its trade was being looked up (slid on
   *     again, let go, cancelled, ended) is filled as it is by then. With
   *     ANOTHER slide in flight it fills there and then. (Left to go back to
   *     ready, it was slid a third time over a trade nobody looks for again: a
   *     search starts from the last slide.)
   *   Not shown yet, or the source cannot be read: a READY order's slide is
   *     taken back and settled like any other, so that nobody slides on top of
   *     a trade that may be landing. Any other is left exactly as it is (a
   *     waiting one is armed, and taking it back would stop the watcher
   *     looking at it), and the browser is asked to say it again.
   *   Shown to be something else, or not shown for too long: nothing changes.
   * Resolves with the order as it stands once the trade is taken up; "again"
   * while this is not the last word on it; null when it changes nothing.
   */
  async function namedLate(order: OrderRecord, ref: string, now: number): Promise<OrderRecord | "again" | null> {
    // Slid on before, by a slide that is over. (One that was taken back is in
    // flight again under another name, and is over all the same.)
    const mayTake = (o: OrderRecord) =>
      o.fillStartedAt !== null && o.status !== "filled" && (o.status !== "filling" || o.fillAttempts > 1 || o.fillEndedAt !== null);
    if (order.fillStartedAt === null || !mayTake(order)) return null;
    const late = await evidence.check(asNamed(order, true), ref).catch(() => null);
    if (late?.state === "rejected" || (late?.state === "confirmed" && soldTooLittle(order, late))) return null;
    if (late?.state !== "confirmed") {
      // A source that answers has shown a trade within minutes or never does.
      const long = late?.state === "not-found" ? PRIOR_SLIDE_WAIT_MS : PRIOR_SLIDE_SEARCH_MS;
      if (now - order.fillStartedAt > long) return null;
      return (order.status === "triggered" ? await takeBack(order, ref, null, now) : null) ?? "again";
    }
    let held: OrderRecord | null = order;
    for (let tries = 0; tries < 3; tries += 1) {
      if (held === null || !mayTake(held)) return null;
      if (held.status === "triggered" || held.status === "open") {
        const after = await takeBack(held, ref, late, now);
        if (after) return after;
      } else {
        const did = await finish(held, late, null, now);
        if (did === "used") return null;
        if (did === "filled") return store.get(order.id);
      }
      held = await store.get(order.id);
    }
    return "again";
  }

  /**
   * Rule 7. An order whose last slide the server let go without learning what
   * became of it is about to END. One more look for that slide's trade, the
   * last anybody makes (`lastCall`): found, it fills the order. Resolves with
   * the order as it stands then (another look may have found it at the same
   * moment, and be the one that filled it); null when the source answered that
   * there is nothing; and when that cannot be said:
   *   "soon"    but will be before long. A trade that may be this order's IS
   *             there: on its way still, or one that a slide in flight may be
   *             about to name (for half an hour at most), or one its chain lists
   *             and cannot show (for as long as this slide's own could still
   *             turn up). Or only this account's searches for the minute are
   *             used up. Nobody ends the order till then, its owner neither: it
   *             would say that it had not traded.
   *   "unread"  nobody knows. The source does not answer, or not of all there
   *             is. No reason to keep an order its owner does not want; and none
   *             to end one by itself.
   */
  async function lastLook(order: OrderRecord, priceUsd: number | null, now: number, until?: number): Promise<OrderRecord | "soon" | "unread" | null> {
    if (!unsettled(order, now)) return null;
    const found = await whatCameOf(order, priceUsd, { ending: true, lastCall: true });
    if (found.state === "confirmed") return (await takeBack(order, null, found, now, until)) ?? store.get(order.id);
    if (found.state !== "unavailable") return null;
    if (found.why === SEARCHED_TOO_OFTEN) return "soon";
    if (found.settling || found.why === ANOTHERS_SLIDE) return now - (order.fillStartedAt ?? now) <= PRIOR_SLIDE_WAIT_MS ? "soon" : "unread";
    return found.maybe && mayTurnUp(order, now) ? "soon" : "unread";
  }

  /** Rule 6: that trade is looked for while the order stands, too, waiting or
   *  ready (`nextLookAt`). Without it the order said that it had not bought for
   *  as long as its owner believed it, and the stop that buy was to have did
   *  not exist. (A look that this account had no more searches for was not
   *  made, and is still due. So is one that met a trade which another slide's
   *  browser may be about to name: whose it is, is known in minutes, and the look
   *  after that may be half an hour away.) */
  async function lookAgain(order: OrderRecord, priceUsd: number | null, now: number, tally: SweepResult, until: number) {
    const own = await ownLast(order);
    const found = own === "nothing" ? NO_TRADE : (own ?? (await search(order, priceUsd)));
    if (found.state === "unavailable" && (found.why === SEARCHED_TOO_OFTEN || found.why === ANOTHERS_SLIDE)) return;
    // (The last of these looks says for good that there is none, where it does: that
    // slide is explained then, and in the way of nothing that Sigma does by itself,
    // `begin`. And so does the first one that asks for a trade by its name, once that
    // can no longer turn up.)
    const forGood = order.attention !== "earlier-attempt" && isNone(found) && (found === own ? !mayTurnUp(order, now) : now >= lastLookAt(order));
    await store.stampSearched(order.id, now, forGood ? order.fillAttempts : undefined).catch(() => {});
    if (found.state === "confirmed" && (await takeBack(order, null, found, now, until))?.status === "filled") tally.filled += 1;
  }

  /** An order's end date has passed, and its last slide is not settled. (While
   *  that cannot be said, the next look asks again: `unsettled` ends it in its
   *  own time.) */
  async function endAfterLook(order: OrderRecord, priceUsd: number | null, now: number, tally: SweepResult, until: number) {
    const found = await lastLook(order, priceUsd, now, until);
    if (found === "soon" || found === "unread") return void (await store.stampChecked([order.id], now, null));
    if (found?.status === "filled") tally.filled += 1;
    if (found && found.status !== "open" && found.status !== "triggered") return;
    const out = await store.move(order.id, { type: "expire" }, now);
    if (!out.ok) return;
    tally.expired += 1;
    nudge(out.order, out.notificationId);
  }

  /**
   * Judge the waiting and ready orders of a set, one price read per asset.
   * `seen`: the fresh price read for each asset (null: none), for settling
   * this look's slides against. `ready` and `asking`: as `judge` gives them. `done`:
   * false when the time was up first. The
   * assets longest unlooked are judged first, so what is left over is not the
   * same ones the next time; and there is always a little time for it, however
   * long the prices took, so that no look gets nowhere.
   *
   * The clock is read AFTER the prices are: a reading is stamped when it was
   * taken, and a slow read judged against a time from before it began would
   * look like a reading from the future and be thrown away.
   */
  async function judgeAll(
    orders: readonly OrderRecord[],
    tally: SweepResult,
    asking: Asking,
    until = Number.POSITIVE_INFINITY,
    ready: HandJob[] = []
  ): Promise<{ seen: Map<string, PriceObservation | null>; done: boolean }> {
    const groups = new Map<string, OrderRecord[]>();
    for (const o of orders) {
      const key = assetKey(o);
      const g = groups.get(key);
      if (g) g.push(o);
      else groups.set(key, [o]);
    }
    tally.assets += groups.size;
    const reads = await prices.read([...groups.values()].map((g) => pricedAsset(g[0])));
    const now = deps.now();
    const seen = new Map<string, PriceObservation | null>();
    for (const key of groups.keys()) {
      const read = reads.get(key);
      seen.set(key, read?.ok && priceOf(read, now) ? read.observation : null);
    }

    const line = [...groups].map(([key, group]) => ({ key, group, since: unlooked(group) })).sort((a, b) => a.since - b.since);
    const stopAt = Math.max(until, now + JUDGE_LEAST_MS);
    for (const { key, group } of line) {
      try {
        if (!(await judge(group, reads.get(key), now, tally, asking, stopAt, ready))) return { seen, done: false };
      } catch (e) {
        troubled(tally, e);
      }
    }
    return { seen, done: true };
  }

  /**
   * Bring the slides in flight among these to their ends. ALWAYS AFTER every
   * order of the look has been judged: a source that is slow to answer about
   * one owner's trade must not hold up another owner's stop.
   *
   * It is also all that runs while the watcher is switched off: a pause stops
   * orders becoming ready, but a slide the owner already made is still proved
   * or let go, so no order is left "filling" by a pause, and the trade of one
   * that was let go is still looked for. (And here, while it is on, an order
   * ends whose end date came with its last slide not settled.)
   */
  async function settleAll(
    orders: readonly OrderRecord[],
    seen: ReadonlyMap<string, PriceObservation | null>,
    tally: SweepResult,
    latest = Number.POSITIVE_INFINITY
  ) {
    // WITHIN A BUDGET, and shared out: whoever has been due the longest goes
    // first; a few to an account in one look, so that one account's slides
    // cannot use up everybody's time; and none started once the time is up.
    // What is left over is counted, and goes first in the next look because it
    // is then the longest waiting. (Nothing else may come before the waiting:
    // named trades fall due again at every look, and put first as a class they
    // kept a landed, unnamed one from ever being looked for.)
    const ends = (o: OrderRecord) => !tally.paused && endsUnsettled(o, deps.now());
    const dueAt = (o: OrderRecord): number => {
      if (o.status === "filling" || ends(o)) return settleAt(o);
      if (!unsettled(o, deps.now())) return Number.POSITIVE_INFINITY;
      // One that was let go, with another of its owner's being slid on there,
      // goes LAST. Its look may have to wait for that one, and is due all the same
      // (`lookAgain`): as the longest waiting it came first in every look, and in
      // front of the very slide it waited for. (One that has named its trade is
      // waited for by nobody: `whose`.)
      const next = nextLookAt(o);
      const nameless = orders.filter((x) => x.userId === o.userId && x.fillReportedRef === null);
      return next <= deps.now() && besideASlide(o, nameless) ? deps.now() : next;
    };
    const due = orders
      .map((o) => ({ o, at: dueAt(o) }))
      .filter(({ at }) => at <= deps.now())
      .sort((a, b) => a.at - b.at)
      .map(({ o }) => o);
    const until = Math.min(deps.now() + SETTLE_BUDGET_MS, latest);
    const share = new Map<string, number>();
    for (const o of due) {
      const had = share.get(o.userId) ?? 0;
      if (had >= SETTLES_PER_ACCOUNT || deps.now() >= until) {
        tally.deferred += 1;
        continue;
      }
      share.set(o.userId, had + 1);
      try {
        const priceUsd = priceFor(o, seen.get(assetKey(o)));
        if (o.status === "filling") await settle(o, priceUsd, deps.now(), tally, until);
        else if (ends(o)) await endAfterLook(o, priceUsd, deps.now(), tally, until);
        else await lookAgain(o, priceUsd, deps.now(), tally, until);
      } catch (e) {
        troubled(tally, e);
      }
    }
  }

  // What was said about an order that has ended, or late about a slide that is
  // over, goes in its history: a few lines to an order, once each. (Kept per
  // process, so that a browser that repeats itself does not fill the table.)
  const written = new Map<string, Set<string>>();
  async function noteOnce(id: string, detail: string, now: number) {
    const said = written.get(id) ?? new Set<string>();
    if (said.has(detail) || said.size >= 5) return;
    said.add(detail);
    if (written.size > 2_000) written.clear();
    written.set(id, said);
    await store.note(id, "reported", detail, now).catch(() => {});
  }

  /**
   * An account's live orders, and whatever `more` asks for beside them, newest
   * first. EVERY live order, always: one that can still ring its owner's bell
   * must never be missing because two hundred newer ones have ended. And of the
   * ended ones the latest to END: a stop kept for a year that has just filled
   * is news, however many were placed since.
   *
   * An order that moves between two of these reads is in both, and is given as
   * it was read last. It may have been a buy that filled and started its exits:
   * so where one did move, the live ones are read once more.
   */
  async function readOut(
    userId: string,
    which: Pick<ListFilter, "scope" | "asset">,
    ...more: Pick<ListFilter, "statuses" | "held" | "latest">[]
  ): Promise<SpotOrderView[]> {
    const part = (filter: Pick<ListFilter, "statuses" | "held" | "latest">) =>
      store.listForUser(userId, { ...which, ...filter, limit: filter.held ? HELD_LIMIT : LIST_LIMIT });
    const live = await part({ statuses: LIVE_STATUSES });
    const rows = new Map(live.map((o) => [o.id, o]));
    for (const filter of more) for (const o of await part(filter)) rows.set(o.id, o);
    if (live.some((o) => rows.get(o.id) !== o)) {
      for (const o of await part({ statuses: LIVE_STATUSES })) if (!rows.has(o.id)) rows.set(o.id, o);
    }
    return shown([...rows.values()].sort((a, b) => b.createdAt - a.createdAt));
  }

  /** As their owner's screen has them. (Of a pair neither fills by itself while a slide
   *  on the other is not explained, or has been under way for longer than one takes, but
   *  for one that is for everything.) */
  function shown(orders: readonly OrderRecord[], among = orders): SpotOrderView[] {
    const now = deps.now();
    const inTheDark = (o: OrderRecord) => o.attention !== null || (o.status === "filling" && now - (o.fillStartedAt ?? now) > FILL_CLAIM_TTL_MS);
    const doubted = new Set(among.flatMap((o) => (isLive(o.status) && o.linkId !== null && inTheDark(o) ? [o.linkId] : [])));
    return orders.map((o) => {
      const its = toView(o);
      return o.linkId !== null && doubted.has(o.linkId) && !ofEverything(o) ? { ...its, fillsItself: false } : its;
    });
  }

  /** Is that this order's level? As it is kept (eighteen places), or a very
   *  small level sent again would not be the same order as itself. A stock
   *  that split since has its level in other shares: as far from the one that
   *  was sent as a split puts it, and never by less. */
  function sameLevel(level: unknown, before: OrderRecord): boolean {
    if (typeof level !== "number" || !Number.isFinite(level) || !(level > 0)) return false;
    if (Math.abs(Number(level.toFixed(18)) - before.levelUsd) <= Math.abs(before.levelUsd) * 1e-9) return true;
    return before.sharesPerToken !== null && isSplit(level / before.levelUsd);
  }

  /** For the same wallet? (Which one is named with a stock says nothing.) */
  function sameWallet(body: { wallet?: unknown }, before: OrderRecord): boolean {
    return before.assetKind === "stock" || (typeof body.wallet === "string" && walletOn(before.chain, body.wallet.trim()) === before.wallet);
  }

  /** Is this the order that the same key placed before? Its asset, its kind, its
   *  level, its size, its exits and its wallet, each as it is kept. */
  function sameOrder(body: object, before: OrderRecord): boolean {
    const named = readAsset(body);
    const asked = named ? assets.normalize(named) : null;
    return (
      asked !== null &&
      asked.chain === before.chain &&
      asked.address === before.address &&
      readKind(body) === before.kind &&
      sameLevel((body as { levelUsd?: unknown }).levelUsd, before) &&
      asksForSize(body, before) &&
      asksForSameExits(body, before) &&
      sameWallet(body, before)
    );
  }

  /** What the coin in one wallet is for (book.ts), by its chain, its book and these of the
   *  account's orders. */
  function countIn(
    place: CoinPlace,
    held: { units: bigint; at: number },
    book: CoinBook,
    live: readonly OrderRecord[],
    over: readonly OrderRecord[],
    now: number
  ): Counted {
    const its = (o: OrderRecord) => o.assetKind === "launch" && o.chain === place.chain && o.wallet === place.wallet;
    const buys = live.filter((o) => its(o) && ORDER_SIDE[o.kind] === "buy");
    return countCoin(held, purses.each(place.chain), book, buys, over.filter(its), (o) => inDoubt(o, live, now), now);
  }

  /**
   * Is the money for this order there, and how much of it is the order's; or what it
   * is to sell? What the account's other orders are to spend or to sell of the same
   * is not (funds.ts), less the ones whose place this one takes. `askKey`: this very
   * placement, for which some of the coin may have been swapped (book.ts `swappedFor`).
   */
  async function moneyFor(
    o: Pick<OrderRecord, "userId" | "kind" | "assetKind" | "chain" | "address" | "levelUsd" | "sizeUsd" | "wallet">,
    askKey: string,
    purse: Purse | null,
    replaces: readonly OrderRecord[],
    now: number
  ): Promise<Money> {
    const not = (r: OrderRefusal): Money => ({ ok: false, refusal: r });
    const fine: Money = { ok: true, payMostRaw: null, swappedRaw: null };
    if (!purse) return not(refusal("BALANCE_UNAVAILABLE"));
    const { userId, chain, wallet } = o;
    const { coin, balance, tokens } = purse;
    const buying = ORDER_SIDE[o.kind] === "buy";
    const network = networkIn(chain, deps.scope);
    const place = coin && wallet !== null && network !== null ? { userId, chain, network, wallet } : null;
    // (The book before the orders: whatever is written there after this has a later turn,
    // and then nothing that rests on this is.)
    const book = place && (await store.readBook(place, now));
    const standing = () => store.listForUser(userId, { scope: deps.scope, statuses: LIVE_STATUSES, limit: LIST_LIMIT });
    const live = await standing();
    // One of those may have traded with nobody knowing it yet (`inDoubt`). What it
    // sold, or spent, is out of the wallet then, and still set aside. Where that is
    // all that stands in the way, it is known in a moment.
    const soon = refusal("BUSY", { message: SLIDE_CHECKING });
    const doubted = (w: OrderRecord) => inDoubt(w, live, now);
    if (!buying) {
      const onIt = live.filter((w) => w.chain === chain && w.address === o.address);
      const why = cannotSell(tokens ?? 0, o, setAside(onIt, wallet));
      if (why) {
        const theirs = new Set(onIt.filter(doubted).map((w) => w.parentId));
        const without = onIt.filter((w) => !theirs.has(w.parentId));
        if (!cannotSell(tokens ?? 0, o, setAside(without, wallet))) return not(soon);
        return not((await tradedSince(purse, o)) ? soon : why);
      }
    }
    if (balance) {
      const waits = (all: readonly OrderRecord[]) => all.filter((w) => toPay(w) && w.assetKind === o.assetKind && !replaces.some((r) => r.id === w.id));
      if (!cannotPay(balance, o, waits(live))) return fine;
      // A purchase that was quoted and never signed keeps its dollars for a while. (To look
      // for it takes seconds, and another order may have been placed by then.)
      const has = (await purses.freed(userId)) ?? balance;
      const stand = await standing();
      const why = cannotPay(has, o, waits(stand));
      return why ? not(cannotPay(has, o, waits(stand).filter((w) => !inDoubt(w, stand, now))) ? why : soon) : fine;
    }
    if (!coin || !place || !book) return not(refusal("BALANCE_UNAVAILABLE"));

    // (After the ones that stand: one that ends in between is in both, and stands.)
    const ended = await store.listForUser(userId, { scope: deps.scope, statuses: ENDED_STATUSES, latest: "ended", limit: LIST_LIMIT });
    const over = ended.filter((e) => !live.some((w) => w.id === e.id));
    const without = (gone: readonly OrderRecord[]) => countIn(place, { units: coin.units, at: purse.at }, book, live.filter((w) => !gone.includes(w)), [...over, ...gone], now);
    const counted = without(live.filter((w) => replaces.some((r) => r.id === w.id)));
    const changeTo = ({ rest, booked, lowered }: Counted) => ({ turn: book.turn, rest, booked, lowered });
    const lacks = ({ missing, needs, soon: which, message }: Short): Money => {
      const mayBePaid = which === "doubt" || which === "perhaps";
      const why = mayBePaid ? soon : which !== null ? refusal("BALANCE_UNAVAILABLE") : refusal("NOT_ENOUGH_FUNDS", { message });
      if (which === "doubt" || which === "moved") return not(why);
      // (Until it is placed, the one whose place it takes stands.)
      return { ok: false, refusal: why, lacks: { missing, needs, place, change: changeTo(without([])), book } };
    };
    if (!buying) {
      const fee = canPayFee(coin, counted);
      return fee.ok ? fine : lacks(fee);
    }
    const paid = canPay(coin, { chain, sizeUsd: o.sizeUsd ?? 0 }, counted, swappedFor(askKey, book, now));
    if (!paid.ok) return lacks(paid);
    const { payMostRaw, swappedRaw } = paid;
    return { ok: true, payMostRaw, swappedRaw: swappedRaw || null, coin: { place, change: changeTo({ ...counted, rest: counted.rest - swappedRaw }) } };
  }

  /**
   * An order is not placed, for its wallet has too little of its chain's coin; and its page
   * can make that of its owner's dollars. It is told how much, and that is written down
   * first: whichever page is there next can find out what came of it (book.ts). But while
   * nobody has said what came of an earlier one, that is found out before another begins.
   * `left`: the ones of which its page cannot say so yet. (What they may bring in is still
   * not this order's.)
   */
  async function asksForCoin(money: Extract<Money, { ok: false }>, askKey: string, left: readonly string[]): Promise<OrderRefusal> {
    if (!money.lacks) return money.refusal;
    const { missing, needs, place, change, book } = money.lacks;
    const now = deps.now();
    const open = openOf(book, now, askKey).filter((s) => !left.includes(s.key));
    if (open.length > 0) return { ...money.refusal, open };
    const begins = { back: false, units: missing, needs, askKey };
    const swap = await store.keepBook(place, { ...change, begins }, now);
    return swap ? { ...money.refusal, swap: askedOf(place, swap) } : refusal("BALANCE_UNAVAILABLE");
  }

  /**
   * The buys that have filled and keep a new limit order from its place: are
   * they still held? A page that sells one by hand puts it away right after.
   * Where that second word never came (the app was closed in between) the wallet
   * says it: there is none of the token in it any more. "ended" where one of
   * them was put away here, and "unread" where a wallet could not be read.
   */
  async function endSoldBuys(held: readonly OrderRecord[], now: number): Promise<"ended" | "held" | "unread"> {
    let ended = false;
    let unread = false;
    for (const buy of held) {
      const wallet = boughtBy(buy);
      if (wallet === null || now - (buy.closedAt ?? now) < SOLD_BY_HAND_AFTER_MS) continue;
      const left = (await purses.read(buy.userId, pricedAsset(buy), wallet, "sell"))?.tokens ?? null;
      const bought = boughtTokens(buy);
      unread ||= left === null;
      if (left === null || !(left === 0 || (bought !== null && leftNothing(left / bought)))) continue;
      const out = await store.putAway(buy.id, buy.userId, now);
      if (!out.ok) continue;
      ended = true;
      await lookAfter(out.cancelledExits, now);
      await nudgesDone(buy.userId);
    }
    return ended ? "ended" : unread ? "unread" : "held";
  }

  /**
   * Take a ready order up for ONE trade: its owner's slide, or Sigma's own of an
   * order that fills by itself. Everything that keeps an order from trading twice
   * is in here, and there is no other way to take one up.
   *   token    what the slide is to be known by; null: the server makes one
   *   wallet   the one it is made from; "" where the browser did not say
   *   own      of Sigma's own only: what is left for a buy's own exit to sell
   *            (hand/ports.ts `OwnLeft`)
   */
  async function begin(
    userId: string,
    id: string,
    { token, wallet, own = null }: { token: string | null; wallet: string; own?: OwnLeft | null }
  ): Promise<Result<{ claimId: string; plan: FillPlan; began: number; order: OrderRecord }>> {
    if (!deps.switches().placing) return no(refusal("ORDERS_DISABLED", { message: SLIDE_PAUSED }));
    const now = deps.now();
    const order = await store.get(id);
    if (!order || order.userId !== userId) return no(refusal("NOT_FOUND"));

    // THE SAME SLIDE, ASKED FOR AGAIN. The first answer was lost on the way
    // back (a phone between two networks), so the browser never learned its
    // claim. Asking again with the same token is answered with the same
    // claim: the order is not held with nobody able to report on it, and no
    // second slide is made of it.
    if (token && order.status === "filling" && order.fillClaimId === token) {
      // (What its money comes to by now, if that can be read: `payMostRaw`.)
      const is = order.payMostRaw === null ? undefined : (await prices.read([pricedAsset(order)])).get(assetKey(order));
      const plan = planFill(order, order.triggeredPriceUsd ?? order.levelUsd, is?.ok ? is.observation.coinUsd : undefined);
      return yes({ claimId: token, plan, began: order.fillStartedAt ?? now, order });
    }
    if (order.status !== "triggered") return no(stateRefusal(order));
    // A trade from a wallet that is not on the account's record would prove
    // nothing here: it would land, and the order would be offered again.
    if (wallet && !(await evidence.knowsWallet(order, wallet))) return no(refusal("WALLET_NOT_LINKED"));
    // And an order trades from the wallet it is for: the one that was looked
    // into as it was placed, or, for a buy's own exit, the one that bought.
    // From another one a sell would sell whatever that one holds of the
    // token, end the pair, and leave what it was for with no stop.
    if (wallet && order.wallet !== null && order.wallet !== wallet) return no(refusal("OTHER_WALLET"));

    // ONE MORE LOOK FOR THE LAST SLIDE'S TRADE, BEFORE A NEW ONE IS MADE.
    // The moment that can turn an unproved trade into two trades is this
    // one. If an earlier slide of this order left no proved trade, the server
    // searches for that trade now, held against that slide's own time (one of
    // many hours ago aside). Found: the order is filled by it and there is
    // no second slide. A trade that is there and cannot be judged yet (a
    // stock buy still on its way, a sale the chain lists and cannot show,
    // one that may be another slide's still in flight): the slide waits. And
    // when the last slide left a warning and the search cannot be made at
    // all, the slide waits: nothing is traded on top of a trade nobody could
    // look for. (A market trade from the ticket is always there for an owner
    // in a hurry; this only keeps THIS ORDER from being filled twice.) With
    // no warning, a source that is down holds nobody up; but where it is
    // only this account's own searches that are used up, the slide waits all
    // the same: that is over within a minute. After a while a trade in hand
    // is taken though an older one was never read (`lastCall`), and a SELL
    // waits no more for what could not be told till then: it can sell nothing
    // that is not there any more, and a stop must not be held up for hours.
    // (One of Sigma's own that could sell only what the last one left is not held
    // up at all.) A second BUY would be paid for, and waits for as long as there
    // is anything to search. Nobody ever slides past a trade that another
    // order's slide, still in flight, may be given: that slide is settled
    // before long, and then it is known.
    //
    // AND A PAIR SELLS ONCE. The take profit and the stop of one pair sell
    // the same position, and one that fills ends the other. So a slide on
    // either waits for one in flight on the other, and looks for the trade of
    // the other's last slide as it does for its own. As long as for its own,
    // too: where the source has said nothing for half an hour of the one in
    // flight, a last look is made for it, and the stop is no longer held up.
    let warning: OrderAttention | null = order.attention;
    let unread = false;
    /** After this look nobody can say of one of the two what came of its last slide. */
    let unexplained = false;
    /** ... and when the trade of such a slide was last looked for. What there is of it had
     *  been made by then. */
    let lookedFor = 0;
    const from = wallet || order.wallet;
    /** Could this one sell only what an earlier one has left? So it is with one that is
     *  for everything. (Beside a plan it is told how many of what is there are not the
     *  plan's, below.) And with a buy's own exit, where that wallet never held others, or
     *  holds just what the buy brought in: nothing has been sold of that. (Where there is
     *  less, the buy's own may be what was sold, and the rest others of its owner's.)
     *  Null: the wallet cannot be read. */
    const ofWhatIsLeft = async (): Promise<boolean | null> => {
      if (own?.alone) return true;
      if (order.parentId === null || order.sizeTokens === null) return ofEverything(order);
      const held = (await purses.read(userId, pricedAsset(order), from, "sell"))?.tokens ?? null;
      return held === null ? null : Math.abs(held - order.sizeTokens) <= order.sizeTokens * SAME_TOKENS;
    };
    const pair =
      order.linkId === null
        ? []
        : (await liveOn(order)).filter((o) => o.id !== id && o.linkId === order.linkId);
    if (pair.some((o) => waitedFor(o, now))) return no(refusal("BUSY", { message: SLIDE_CHECKING }));
    for (const one of [order, ...pair]) {
      let o = one;
      if (o.status === "filling") {
        await settle(o, await priceNow(o), now).catch(() => {});
        await nudgesDone(userId);
        const after = await store.get(id);
        if (!after || !isLive(after.status)) return no(after ? stateRefusal(after) : refusal("NOT_FOUND"));
        const is = await store.get(o.id);
        if (is?.status !== "triggered" && is?.status !== "open") {
          unexplained = true;
          continue;
        }
        // (That look has let it go. Then it is looked into like any other.)
        o = is;
      }
      const since = o.fillAttempts > 0 && o.fillStartedAt !== null ? now - o.fillStartedAt : null;
      // (Sigma's own last trade of it: by its name, however long ago that was. What is
      // known to have come to nothing explains nothing of a slide before it.)
      //
      // And a slide of its owner's that left no mark is known to have made nothing: its
      // page said so and the look was clean, or its chain did. Sigma asks no more after
      // that one. A search could only meet what they have sold by hand since: their take
      // profit "filled" by that, and the stop went with it, just as its price had come.
      // (They themselves may slide on a page that is wrong about it: that one looks.)
      const its = await ownLast(o);
      if (since === null || its === "nothing" || (its === null && (since > PRIOR_SLIDE_SEARCH_MS || (own && o.attention === null)))) {
        unexplained ||= o.attention !== null;
        // (A try of its own since then has written over when that slide was looked for. It
        // was before this one was let go.)
        if (own && o.attention !== null) lookedFor = Math.max(lookedFor, o.fillSearchedAt ?? 0);
        continue;
      }
      const long = since > PRIOR_SLIDE_WAIT_MS;
      const earlier = its ?? (await search(o, await priceNow(o), { lastCall: long }));
      if (earlier.state === "confirmed") {
        await takeBack(o, null, earlier, now);
        await nudgesDone(userId);
        const after = await store.get(id);
        return no(after && !isLive(after.status) ? stateRefusal(after) : refusal("BUSY", { message: SLIDE_CHECKING }));
      }
      if (earlier.state === "unavailable") {
        const known = earlier.why === ANOTHERS_SLIDE || earlier.why === SEARCHED_TOO_OFTEN;
        const cannotTell = earlier.maybe || o.attention !== null || earlier.why === SEARCHED_TOO_OFTEN;
        const waits = known || ((!long || ORDER_SIDE[o.kind] === "buy") && !(own && (await ofWhatIsLeft())));
        if (cannotTell && waits) return no(refusal("BUSY", { message: SLIDE_CHECKING }));
      }
      // The answer that settles a warning is "there is no such trade". A
      // trade that is there and could not be told to be this order's leaves
      // one, as it would have at that slide's own end; a look that could not
      // be made leaves what was there. It stands through the slide that
      // begins now. (And one about a slide before that is settled by no look.)
      const seen = earlier.state === "unavailable" ? earlier.maybe === true : earlier.state === "rejected" && earlier.traded === true;
      const left = seen ? doubtAfter(o, "unconfirmed-attempt") : earlier.state === "unavailable" || o.attention === "earlier-attempt" ? o.attention : null;
      unexplained ||= left !== null;
      if (left !== null && its === null) lookedFor = Math.max(lookedFor, o.fillSearchedAt ?? 0);
      if (o.id !== id) continue;
      unread = earlier.state === "unavailable";
      warning = left;
    }

    // Asked after that look (rule 7), and no end where that look could not
    // be made: the watcher ends the order after one that can.
    if (order.expiresAt !== null && now >= order.expiresAt) {
      if (unread && unsettled(order, now)) return no(refusal("BUSY", { message: SLIDE_CHECKING }));
      await store.move(id, { type: "expire" }, now, { userId });
      return no(refusal("CLOSED"));
    }

    // The level must be reached NOW, on the server's own fresh reading. The
    // order was ready a moment ago; the price may have gone back since. (If
    // the watcher has judged the order against a newer reading than this
    // one, a node being behind, the newer one is the price.)
    const read = (await prices.read([pricedAsset(order)], { fresh: true })).get(assetKey(order));
    if (!read || !read.ok || !priceOf(read, deps.now())) return no(refusal("PRICE_UNAVAILABLE"));
    // (A stock may have split since the last look.)
    const same = await inTheSameShares(order, read.observation, deps.now());
    if (!same) return no(refusal("BUSY"));
    const { order: today, obs } = same;
    const got = priceOf({ ok: true, observation: obs }, deps.now());
    if (!got) return no(refusal("PRICE_UNAVAILABLE"));
    const newer = today.lastPriceAt !== null && today.lastPriceUsd !== null && today.lastPriceAt > got.observedAt;
    const fresh = newer ? { priceUsd: today.lastPriceUsd as number, observedAt: today.lastPriceAt as number } : got;
    if (!levelReached(order.kind, fresh.priceUsd, today.levelUsd)) {
      // Whether it goes back to waiting is the watcher's one rule, asked
      // of the evaluator and not decided here a second way: past the band,
      // and ready for at least a minute. (Sent back sooner, an order whose
      // bell has just rung could be made ready again inside that bell's
      // quiet minute, and ring nothing.) Otherwise it stays ready, and is
      // told only that the price is not at its level right now.
      let waiting = false;
      const d = evaluateOrder({ ...today, status: order.status }, obs, deps.now());
      if (d.type === "rearm") {
        const back = await rearm(order, now, { userId });
        waiting = back.ok;
      }
      return no(refusal("LEVEL_NOT_REACHED", { priceUsd: fresh.priceUsd, ...(waiting ? { message: LEVEL_LEFT_WAITING } : {}) }));
    }

    // ONE slide in flight. A second tab, a second device or a double tap
    // loses this compare-and-set and is told a fill is in progress; a
    // cancel that got there first wins and no trade is prepared. And a few to
    // an account; one whose source has said nothing for half an hour has no
    // place among them any more, or five trades made as a node went down
    // would keep their owner from every other order until it is back.
    // (Its own trades Sigma knows by their names, and searches for none of them.)
    const flying = (await store.listForUser(userId, { scope: deps.scope, statuses: ["filling"], limit: LIST_LIMIT })).filter((o) => waitedFor(o, now));
    if (!own && flying.filter((o) => !isOwnClaim(o)).length >= MAX_SLIDES_IN_FLIGHT) return no(refusal("BUSY", { message: SLIDE_TOO_MANY }));
    if (order.linkId !== null && flying.some((o) => o.linkId === order.linkId)) return no(refusal("BUSY", { message: SLIDE_CHECKING }));

    // EACH PLAN SELLS ONLY ITS OWN TOKENS. What a limit buy brought in is for
    // the take profit and the stop it carried, for as long as one of them
    // stands. So a sell that is no buy's own sells its share of the REST of
    // what is in the wallet, counted here and now. It is handed to the slide
    // as so many tokens and never as a share: what such a buy brings in
    // between this count and the trade would be sold with it. (Where none
    // stands there and none waits, the order's own size says it.)
    //
    // And it can only be counted where it is known what has traded. A slide
    // under way on such a buy, or on an exit of one, is looked at first, and so
    // is one that was let go before anybody learned what became of it. What it
    // bought is not set aside before it is proved, and what it sold is set
    // aside until it is. While nobody can say yet, it is waited for. Where
    // nothing has gone out it is counted as it stands, and holds nobody up: an
    // owner may have left it lying. (Another sell that is no buy's own was
    // given its share of the same rest, and is waited for as well.)
    //
    // The wallet is read BEFORE those looks. A trade that lands after it is not
    // in the reading, and need not be known. One that turns out to be no older
    // than the reading is met below: the slide is asked to come again.
    //
    // And the other way round: a buy with such a plan waits for a sell that was
    // handed its share of ALL there is, before there was any such buy. It would
    // sell what this one brings in.
    const beside = isBeside(order, from);
    if (carriedExits(order).length > 0 && flying.some((o) => beside(o) && ofTheRest(o) && o.fillTokens === null)) {
      return no(refusal("BUSY", { message: SLIDE_CHECKING }));
    }
    let tokens: number | null = null;
    if (ofTheRest(order)) {
      const standing = async () => (await liveOn(order)).filter(beside);
      const others = await standing();
      if (others.some(planned)) {
        const purse = await purses.read(userId, pricedAsset(order), from, "sell");
        let out = false;
        for (const o of others.filter((o) => o.status === "filling" || (planned(o) && unsettled(o, now)))) {
          out ||= planned(o) ? await stillOut(o, others, now) : ofTheRest(o) && waitedFor(o, now);
        }
        await nudgesDone(userId);
        if (out) return no(refusal("BUSY", { message: SLIDE_CHECKING }));
        const stand = await standing();
        const aside = setAside(stand, from);
        const held = purse?.tokens ?? null;
        // (Beside a buy that only waits, a wallet that cannot be read holds
        // nobody up: the order's own size says it, as if there were none.)
        if (held === null && (aside > 0 || stand.some((o) => o.status === "filling" && planned(o)))) return no(refusal("BALANCE_UNAVAILABLE"));
        if (purse !== null && held !== null) {
          if (purse.at < lookedFor || (await tradedSince(purse, order))) return no(refusal("BUSY", { message: SLIDE_CHECKING }));
          tokens = shareOf(order, ownTokens(held, aside), fresh.priceUsd);
          if (tokens === null) return no(refusal("NOTHING_TO_SELL", aside > 0 ? { message: FUNDS_COPY.allPlanned } : {}));
        }
      }
    } else if (own && own.most !== null && order.sizeTokens !== null && own.most < order.sizeTokens) {
      // What is left of what its buy brought in. (On the order, so that this trade is
      // known again by its size.)
      tokens = countOf(own.most);
      if (tokens === null) return no(refusal("NOTHING_TO_SELL"));
    }

    // WHERE NOBODY SLIDES, NOBODY SAYS THAT A SECOND TRADE IS MEANT. An owner whose
    // last slide could not be explained slides again if they want to. Sigma does not
    // trade on top of it: the order is theirs from here. But for one that can sell only
    // what the last one left.
    if (own && unexplained) {
      const left = await ofWhatIsLeft();
      if (left === null) return no(refusal("BALANCE_UNAVAILABLE"));
      // (A chain that has not said what else that wallet held is asked again, however long
      // that takes and whatever its owner has been told: a stop is not given up over a
      // node's silence.)
      if (!left) return no(refusal(own.alone === null ? "BUSY" : "YOURS_TO_FILL"));
    }

    const claimId = token ?? deps.newToken();
    // Its time is NOW, not when this request came in: what was looked up
    // above can take seconds, and a trade the owner made by hand meanwhile
    // must not fall inside the slide. But a launch's trade is dated by its
    // chain, and a chain's clock may run behind this one: then "now" is what
    // the newest reading of that chain says, or the slide's own trade would
    // look as if it came before the slide.
    const at = deps.now();
    const began = order.assetKind === "launch" ? Math.min(at, fresh.observedAt) : at;
    // And only on the order as it was read above: a slide made and let go
    // since then (on another device) may have left a trade, and this one has
    // not looked for it. A warning left since then is one it has not seen.
    // (What stands of the last slide is of one before the last from now on.)
    const earlier: OrderAttention | null = warning === null ? null : "earlier-attempt";
    const out = await store.move(id, { type: "claim", claimId, attention: earlier, startedAt: began, wallet: wallet || order.wallet, tokens }, at, {
      userId,
      fillAttempts: order.fillAttempts,
      attention: order.attention,
    });
    if (!out.ok) return no(out.current ? stateRefusal(out.current) : refusal("NOT_FOUND"));
    return yes({ claimId, plan: planFill(out.order, fresh.priceUsd, read.observation.coinUsd), began, order: out.order });
  }

  // ─────────────────────────── filling by itself ───────────────────────────

  /** What a trade of it would pay if it were taken up now, for the hand to ask a price
   *  of before it writes anything: a sell that is no buy's own counts out its share of
   *  the rest (`begin`), and it is another price that a whole wallet is sold at. Null:
   *  there is nothing there that is its own to sell. */
  async function sizeNow(order: OrderRecord): Promise<FillSizing | null> {
    const priceUsd = order.lastPriceUsd ?? order.levelUsd;
    const asPlaced = planFill({ ...order, fillTokens: null }, priceUsd).sizing;
    const others = ofTheRest(order) ? (await liveOn(order)).filter(isBeside(order, order.wallet)) : [];
    if (!others.some(planned)) return asPlaced;
    const held = (await purses.read(order.userId, pricedAsset(order), order.wallet, "sell"))?.tokens ?? null;
    if (held === null) return asPlaced;
    const tokens = shareOf(order, ownTokens(held, setAside(others, order.wallet)), priceUsd);
    return tokens === null ? null : { tokens };
  }

  /** What the hand (hand/hand.ts) may do to an order. Each is the same guarded move
   *  that a slide makes, and what it did is counted with the look's. */
  function handCalls(tally: SweepResult, until: number): HandCalls {
    return {
      now: deps.now,
      newToken: deps.newToken,
      get: (id) => store.get(id),
      sizeNow,
      async begin(order, claimId, own) {
        const r = await begin(order.userId, order.id, { token: claimId, wallet: order.wallet ?? "", own });
        return r.ok ? { ok: true, order: r.value.order, plan: r.value.plan } : { ok: false, refusal: r.refusal };
      },
      async name(order, claimId, ref) {
        const now = deps.now();
        // In one write with what it depends on: it is this claim's still, it
        // still fills by itself, and its end has not come (its owner may have
        // turned that off, or put its buy away, meanwhile).
        if (!(await store.keepReport(order.id, claimId, ref, now, true))) return null;
        await store.note(order.id, "reported", null, now).catch(() => {});
        return store.get(order.id);
      },
      check: (order, ref) => evidence.check(asNamed(order), ref),
      fill: (order, proof, priceUsd) => finish(order, proof, priceUsd, deps.now(), tally, until),
      letGo: (order, why, unsure) => release(order, unsure ? "unconfirmed-attempt" : null, why, deps.now(), tally, until),
      giveUp: (order) => giveUp(order, deps.now(), tally),
      async tell(order, to, why) {
        const guard = { triggerCount: order.triggerCount, notifiedAt: order.lastNotifiedAt, executor: order.executor };
        const out = await store.move(order.id, { type: "hand-back", executor: to, notify: !wasTold(order), why }, deps.now(), guard);
        if (out.ok) nudge(out.order, out.notificationId);
        return out.ok;
      },
      async putAway(exit) {
        const now = deps.now();
        const out = exit.parentId === null ? null : await store.putAway(exit.parentId, exit.userId, now);
        if (out?.ok) await lookAfter(out.cancelledExits, now, tally, until);
      },
    };
  }

  // ─────────────────────────── the entry points ───────────────────────────

  return {
    system() {
      return systemView(deps.switches(), executor);
    },

    async place(userId, body, opts = {}) {
      if (!body || typeof body !== "object") return no(refusal("INVALID_BODY"));
      const now = deps.now();
      // Kept whatever becomes of the order: what of the coin was made of dollars.
      const said = readCoinWords((body as { coin?: unknown }).coin);
      if (said && said.came.length > 0) await store.endSwaps(userId, said.came, now);

      // A key that already placed an order answers with that order, whatever
      // the price has done since: a retry is the same order, never a second.
      // The SAME order: a key sent again with a different order in it is a
      // mistake in the caller, and answering "ok" with some other order (one
      // on another token, or long cancelled) would hide it.
      const key = (body as { idempotencyKey?: unknown }).idempotencyKey;
      if (!isPlacementKey(key)) return no(refusal("INVALID_KEY"));
      {
        const before = await store.getByKey(`${userId}:${key}`);
        // The caller's own, or it is not a replay at all: an order is never
        // shown to another account, whatever two keys happen to spell.
        if (before && before.userId === userId) {
          if (!sameOrder(body, before)) return no(refusal("INVALID_KEY"));
          return yes({ order: toView(before), replayed: true, replacedId: null });
        }
      }

      // Asked AFTER the replay: an order that was placed a moment before
      // orders were paused was placed, and a retry of it must not be told
      // that nothing was. And refused while nothing is watching: an order is
      // only kept where it can be watched.
      const on = deps.switches();
      if (!on.placing || !on.watching || opts.watched === false) return no(refusal("ORDERS_DISABLED"));

      const named = readAsset(body);
      const asset = named ? assets.normalize(named) : null;
      if (!asset) return no(refusal("INVALID_ASSET"));
      const kind = readKind(body);
      if (!kind) return no(refusal("INVALID_KIND"));

      // What the asset IS, from the server's own records, and whether this
      // kind of order can be filled on it at all.
      const resolved = await assets.resolve(asset, userId);
      const cannot = assetRefusal(resolved, kind) ?? (asksForExits(body) ? exitsRefusal(resolved) : null);
      if (cannot) return no(cannot);
      if (resolved.kind !== "launch" && resolved.kind !== "stock") return no(refusal("UNKNOWN_ASSET"));
      // An order belongs to the network it is placed on, and this deployment
      // lists and watches only its own (ports.ts NetworkScope). A launch that
      // is another network's would be kept where nobody could see it.
      if (resolved.kind === "launch") {
        if (launchIsElsewhere(resolved, deps.scope)) return no(refusal("WRONG_NETWORK"));
      }

      const checked = checkPlacement({ ...(body as object), asset }, resolved.kind, now);
      if (!checked.ok) return no(checked.refusal);
      const p = checked.value;
      // The wallet it is for is one of its account's own, by the server's record.
      if (p.wallet !== null && !(await evidence.knowsWallet({ userId, assetKind: resolved.kind, chain: resolved.chain }, p.wallet))) {
        return no(refusal("WALLET_NOT_LINKED", { message: WALLET_NOT_YOURS }));
      }

      // The price the level is judged against is read here, by the server, and
      // for this order: its owner is looking at the chart, and an answer kept
      // from before may be a minute old for a stock.
      const priced: PricedAsset = {
        assetKind: resolved.kind,
        chain: resolved.chain,
        evmChainId: resolved.evmChainId,
        cluster: resolved.cluster,
        address: resolved.address,
      };
      // (And beside it, so that nobody waits twice: what there is to pay for the
      // order with, or for it to sell.)
      const [answers, purse] = await Promise.all([
        prices.read([priced], { fresh: true }),
        purses.read(userId, priced, p.wallet, ORDER_SIDE[p.kind]),
      ]);
      const read = answers.get(assetKey(priced));
      if (!read) return no(refusal("PRICE_UNAVAILABLE"));
      if (!read.ok) return no(gapRefusal(read));
      // Judged against the clock as it is after the read (see `look`).
      // A level is in the shares of the chart it was set on. Another process
      // may have drawn that one, and only one of the two know yet that the stock
      // has split: then what that chart showed is a split away from the price
      // here, and the token is asked. If it was this process that did not know,
      // the order is in the chart's shares. If it was the chart, its owner was
      // looking at a price that is over, and is to look again. (Where the page
      // does not say what it showed, the level itself is gone by: it is taken to
      // be in the shares that put it the nearer.)
      let told = read.observation;
      const shown = p.seenPriceUsd ?? p.levelUsd;
      if (resolved.kind === "stock" && isSplit(shown / told.priceUsd)) {
        const other = inShares(told, await prices.sharesPerToken(priced));
        if (nearerTo(shown, told.priceUsd, other.priceUsd) === "b") told = other;
      }
      const fresh = priceOf({ ok: true, observation: told }, deps.now());
      if (!fresh) return no(refusal("PRICE_UNAVAILABLE"));
      if (resolved.kind === "stock" && p.seenPriceUsd !== null && isSplit(p.seenPriceUsd / fresh.priceUsd)) {
        return no(refusal("PRICE_MOVED", { priceUsd: fresh.priceUsd }));
      }
      const wrongSide = checkSide(p.kind, p.levelUsd, fresh.priceUsd);
      if (wrongSide) return no(wrongSide);

      // ── The one whose place it takes ──
      // A take profit or a stop takes the place of the one that stands there,
      // and a limit order that of the one it names, a buy or a sell. That one
      // ENDS by it, so it has its last look first (rule 7), and one that has
      // traded is not replaced, or its owner would trade twice: a limit order is
      // done, and a take profit or a stop that sold all there was leaves nothing
      // for a new one. (A new one of those asked for once more is placed: they may hold
      // some elsewhere. But THIS request come again, because its answer was lost
      // on the way, is not asking once more, and is told the same. The one that
      // stands is marked with it BEFORE that look, for two tries of one request
      // can be here at the same time. So is one that is being filled right now:
      // it may have sold everything by the time the new one is written. Let go
      // by then, it has not had that look, and is not replaced: `sliding`.)
      // What a take profit or a stop NAMES is what its page showed: the one of
      // its kind, or else another order that sells, whose place it does not
      // take. It is looked into all the same, for its last slide may be what sold
      // everything. What has become of each of them by then, and whether there is
      // anything left to sell, is the store's to say, as it writes.
      const onePer = ONE_PER_ASSET[p.kind];
      const its = { chain: resolved.chain, address: resolved.address };
      const former = p.replaces === null ? null : await store.get(p.replaces);
      if (p.replaces !== null) {
        const isOne =
          former !== null &&
          former.userId === userId &&
          (placeOf(former.kind) === placeOf(p.kind) || (onePer && ORDER_SIDE[former.kind] === "sell")) &&
          assetKey(former) === assetKey(its) &&
          former.evmChainId === resolved.evmChainId &&
          former.cluster === resolved.cluster;
        if (!isOne) return no(refusal("NOT_FOUND"));
      }
      const standing = onePer
        ? (
            await store.listForUser(userId, { scope: deps.scope, asset: its, statuses: LIVE_STATUSES, limit: LIST_LIMIT })
          ).filter((o) => o.kind === p.kind && o.parentId === null)
        : [];
      const olds = former === null || standing.some((o) => o.id === former.id) ? standing : [former, ...standing];
      const asked = `a new one is asked for: ${p.idempotencyKey}`;
      let soon = false;
      const sliding: string[] = [];
      for (const o of olds) {
        if (onePer && (o.status === "filling" || unsettled(o, now))) await store.note(o.id, "reported", asked, now).catch(() => {});
        const found = await lastLook(o, fresh.priceUsd, now);
        if (found === "soon") soon = true;
        const is = found === null || found === "soon" || found === "unread" ? o : found;
        if (is.status === "filling") sliding.push(o.id);
      }
      await nudgesDone(userId);
      const sold = onePer ? await store.soldAllSince(userId, { ...its, kind: p.kind }, asked) : null;

      const asks = {
        userId,
        assetKind: resolved.kind,
        chain: resolved.chain,
        evmChainId: resolved.evmChainId,
        cluster: resolved.cluster,
        address: resolved.address,
        label: resolved.label,
        kind: p.kind,
        levelUsd: p.levelUsd,
        sizeUsd: p.sizeUsd,
        sizePct: p.sizePct,
        sizeTokens: null,
        parentId: null,
        tpPct: p.tpPct,
        slPct: p.slPct,
        slippageBps: ORDER_SLIPPAGE_BPS,
        wallet: p.wallet,
        placedPriceUsd: fresh.priceUsd,
        placedPriceAt: fresh.observedAt,
        sharesPerToken: resolved.kind === "stock" ? (told.sharesPerToken ?? null) : null,
        executor: executor.id,
        expiresAt: p.expiresAt,
        // Not before there were clocks, and not later than it is.
        askedAt: Math.max(0, Math.min(now, p.askedAt ?? p.sentAt ?? now)),
      };
      const judge = () => moneyFor(asks, p.idempotencyKey, purse, olds, now);
      let money = await judge();
      const inCoin = p.kind === "limit-buy" && resolved.kind === "launch";
      // Nobody waits for this answer any more (PLACE_ANSWER_WITHIN_MS).
      const late = () => deps.now() - Math.min(now, p.sentAt ?? now) > PLACE_ANSWER_WITHIN_MS;
      const write = () => {
        // (Where the money is not there, the order is asked about and not written.)
        const { payMostRaw, swappedRaw, coin } = money.ok ? money : { payMostRaw: inCoin ? 1n : null, swappedRaw: null, coin: undefined };
        const order: NewOrder = { ...asks, payMostRaw, swappedRaw };
        return store.place({
          order,
          idempotencyKey: `${userId}:${p.idempotencyKey}`,
          replaces: [...olds.map((o) => o.id), ...(sold === null ? [] : [sold])],
          sliding,
          askOnly: soon || late(),
          short: !money.ok,
          coin,
          caps: { perUser: MAX_LIVE_ORDERS_PER_USER, limitsPerAsset: deps.limitsPerAsset ?? MAX_LIMIT_ORDERS_PER_ASSET },
          scope: deps.scope,
          now,
        });
      };
      let out = await write();
      if (!out.ok && out.held) {
        const buys = await endSoldBuys(out.held, now);
        if (buys === "unread") return no(refusal("BALANCE_UNAVAILABLE"));
        if (buys === "ended") out = await write();
      }
      if (!out.ok && out.code === "BALANCE_UNAVAILABLE") {
        // (Something else was written of its wallet's coin meanwhile: another order.)
        money = await judge();
        out = await write();
      }
      if (!out.ok) {
        if (out.code === "BUSY" && !soon && !money.ok) return no(p.coin && !late() ? await asksForCoin(money, p.idempotencyKey, p.coin.left) : money.refusal);
        const message =
          out.code === "ALREADY_FILLED" && onePer
            ? soldBefore(out.by ?? p.kind)
            : out.code === "BUSY" && soon
              ? SLIDE_CHECKING
              : out.held
                ? BUY_IS_OPEN
                : null;
        return no(refusal(out.code, message === null ? {} : { message }));
      }
      // The key was used while this one was being judged.
      if (out.replayed && !sameOrder(body, out.order)) return no(refusal("INVALID_KEY"));
      return yes({ order: toView(out.order), replayed: out.replayed, replacedId: out.replaced ? out.replaced.id : null });
    },

    async list(userId, filter = {}) {
      let asset: OrderAsset | undefined;
      if (filter.asset) {
        const a = assets.normalize(filter.asset);
        if (!a) return no(refusal("INVALID_ASSET"));
        asset = a;
      }
      const which = { scope: deps.scope, asset };
      if (filter.liveOnly) return yes(await readOut(userId, which));
      // Every buy that is still held, however long ago it filled: its own take
      // profit and stop are shown on it. Then the latest to have ended.
      return yes(await readOut(userId, which, { held: true }, { statuses: ENDED_STATUSES, latest: "ended" }));
    },

    async get(userId, id) {
      const o = await store.get(id);
      if (!o || o.userId !== userId) return no(refusal("NOT_FOUND"));
      return yes(shown([o], o.linkId !== null && isLive(o.status) ? await liveOn(o) : [o])[0]);
    },

    // Cancelling is never switched off: an owner can always take an order
    // down, whatever else is paused.
    async cancel(userId, id, askedAt = null) {
      const now = deps.now();
      const takeDown = { type: "cancel", reason: "user", askedAt: Math.min(now, askedAt ?? now) } as const;
      // Cancelling what is already cancelled is the answer the caller wanted.
      // But another one may be in its place by then, which their page did not
      // show yet: what they had CHANGED it for, which stands or has filled, or
      // a take profit or a stop that was set anew, and stands. "Cancelled" would
      // be untrue of that.
      const already = async (o: OrderRecord): Promise<Result<SpotOrderView>> => {
        const own = ONE_PER_ASSET[o.kind] && o.parentId === null;
        let instead = o;
        if (own || o.closeReason === "replaced") {
          const statuses = [...LIVE_STATUSES, "cancelled", "filled"] as const;
          const theirs = await store.listForUser(userId, { scope: deps.scope, asset: { chain: o.chain, address: o.address }, statuses, limit: LIST_LIMIT });
          // (The one that was placed as it ended, or what that was changed for in
          // its turn. And of a take profit or a stop one stands, whichever it is.)
          for (const x of theirs.reverse()) {
            if (placeOf(x.kind) !== placeOf(o.kind) || x.parentId !== null || x.id === instead.id) continue;
            if ((own && isLive(x.status)) || (instead.closeReason === "replaced" && x.createdAt === instead.closedAt)) instead = x;
          }
        }
        if (!askedAgain(takeDown, instead)) {
          if (isLive(instead.status)) return no(refusal("CHANGED_SINCE", { message: CHANGED_BEFORE }));
          if (instead.status === "filled") return no(stateRefusal(instead));
        }
        return yes(toView(o));
      };
      // Rule 7. (Nothing found, or its chain cannot be read: it is taken down.)
      const before = await store.get(id);
      if (before && before.userId === userId) {
        const found = await lastLook(before, unsettled(before, now) ? await priceNow(before) : null, now);
        await nudgesDone(userId);
        if (found === "soon") return no(refusal("BUSY", { message: SLIDE_CHECKING }));
        if (found && found !== "unread" && (found.status === "filled" || found.status === "filling")) return no(stateRefusal(found));
      }
      let out = await store.move(id, takeDown, now, { userId });
      // Sigma's own trade is being made for it, and none has been sent: its owner's
      // word comes first. (That trade is written down before it is sent, on the
      // very claim that ends here: hand/hand.ts, rule 2.)
      const made = out.ok ? null : out.current;
      if (made && made.userId === userId && made.status === "filling" && isOwnClaim(made) && made.fillReportedRef === null) {
        await release(made, null, "its owner took it down before anything was sent", now);
        out = await store.move(id, takeDown, now, { userId });
      }
      if (out.ok) return yes(toView(out.order));
      if (!out.current) return no(refusal("NOT_FOUND"));
      if (out.current.status === "cancelled") return already(out.current);
      if (out.current.status === "open" || out.current.status === "triggered") {
        // Lost a race to a move that left it cancellable: once more.
        const again = await store.move(id, takeDown, now, { userId });
        if (again.ok) return yes(toView(again.order));
        if (!again.current) return no(refusal("NOT_FOUND"));
        if (again.current.status === "cancelled") return already(again.current);
        // Still cancellable and still not cancelled: it is changing under us.
        if (again.current.status === "open" || again.current.status === "triggered") return no(refusal("BUSY"));
        return no(stateRefusal(again.current));
      }
      return no(stateRefusal(out.current));
    },

    // Never switched off either, and for the same reason.
    async putAway(userId, id) {
      const now = deps.now();
      const out = await store.putAway(id, userId, now);
      if (!out.ok) return no(refusal(out.current ? "NOT_HELD" : "NOT_FOUND"));
      await lookAfter(out.cancelledExits, now);
      await nudgesDone(userId);
      return yes(toView(out.order));
    },

    // Switched off, this goes on: it is about orders that are over.
    async back(userId, came = [], onlyLooks = false) {
      const now = deps.now();
      if (came.length > 0) await store.endSwaps(userId, came, now);
      // Which orders have left something comes before the books: what another page books in
      // between is in one of the two. Then the wallets, and the orders themselves last. What
      // is written in a book after it was read has a later turn, and what an order has traded
      // since its wallet was is known.
      const unbooked = await store.listUnbooked(userId, deps.scope, BOOKED_AT_ONCE);
      const books = await store.listBooks(userId, deps.scope, now);
      const all: CoinsBack = { swap: null, open: books.flatMap(({ book }) => openOf(book, now)), later: false };
      if (books.length === 0 && unbooked.length === 0) return all;
      const which = { scope: deps.scope, limit: LIST_LIMIT };
      const standing = () => store.listForUser(userId, { ...which, statuses: LIVE_STATUSES });
      const isOn = ({ chain, wallet }: CoinPlace) => (o: OrderRecord) => o.chain === chain && o.wallet === wallet;
      for (const { chain, wallet } of unbooked) {
        const network = networkIn(chain, deps.scope);
        if (wallet === null || network === null || books.some(({ place }) => place.chain === chain && place.wallet === wallet)) continue;
        books.push({ place: { userId, chain, network, wallet }, book: { turn: 0, rest: 0n, swaps: [] } });
      }
      // (Its owner may have spent what an order that waits was swapped for: that wallet is
      // looked at too.)
      const some = [...unbooked, ...(await standing()).filter((o) => o.swappedRaw !== null)];
      const due = books.filter(({ place, book }) => book.rest > 0n || some.some(isOn(place)));
      if (due.length === 0) return all;
      const has = await Promise.all(due.map(({ place }) => purses.coin(place.chain, place.wallet)));
      const live = await standing();
      const ended = await store.listForUser(userId, { ...which, statuses: ENDED_STATUSES, latest: "ended" });
      const older = await Promise.all(unbooked.filter((o) => !ended.some((e) => e.id === o.id)).map((o) => store.get(o.id)));
      const over = [...ended, ...older.flatMap((o) => o ?? [])].filter((o) => !live.some((w) => w.id === o.id));
      // (Another page has just seen to one of them: what it was asked to make of that, the
      // books may not have said yet.)
      all.later = over.some((o) => o.bookedAt !== null && unbooked.some((u) => u.id === o.id));
      for (const [i, { place, book }] of due.entries()) {
        const held = has[i];
        if (!held) {
          all.later = true;
          continue;
        }
        const counted = countIn(place, held, book, live, over, now);
        const { units, later } = goesBack(counted, held, book, place.chain, now);
        all.later ||= later;
        // (One at a time: the page asks again once it can say what came of it.)
        const begins = units > 0n && all.swap === null && !onlyLooks ? { back: true, units, needs: null, askKey: null } : undefined;
        const { rest, booked, lowered } = counted;
        if (!begins && booked.length === 0 && lowered.length === 0 && rest === book.rest) continue;
        const change = { turn: book.turn, rest: rest - (begins ? units : 0n), booked, lowered, begins };
        const swap = await store.keepBook(place, change, now);
        if (swap === false) all.later = true;
        else if (swap) all.swap = askedOf(place, swap);
      }
      return all;
    },

    async aside(userId, chain, wallet, but = null) {
      const now = deps.now();
      const network = networkIn(chain, deps.scope);
      const book = network === null ? null : await store.readBook({ userId, chain, network, wallet }, now);
      const live = await store.listForUser(userId, { scope: deps.scope, statuses: LIVE_STATUSES, limit: LIST_LIMIT });
      const its = live.filter((o) => toPay(o) && o.assetKind === "launch" && o.chain === chain && o.wallet === wallet && o.id !== but);
      return its.reduce((sum, o) => sum + (o.payMostRaw ?? 0n) + purses.each(chain), book ? inPassing(book, now) : 0n);
    },

    async check(userId, asset) {
      const a = assets.normalize(asset);
      if (!a) return no(refusal("INVALID_ASSET"));
      const which = { scope: deps.scope, asset: a };
      const live = await store.listForUser(userId, { ...which, statuses: LIVE_STATUSES, limit: LIST_LIMIT });
      if (live.length > 0) {
        // Switched off: no level is judged and no price is read. A fill already
        // in flight is still brought to its end.
        const watching = deps.switches().watching;
        const tally = emptySweep(!watching);
        const asking = askingUntil(Number.POSITIVE_INFINITY);
        const seen = watching ? (await judgeAll(live, tally, asking)).seen : new Map<string, PriceObservation | null>();
        await settleAll(live, seen, tally);
        await asking.done();
        await nudgesDone(userId);
      }
      return yes(await readOut(userId, which, { held: true }));
    },

    async placeable(userId, asset) {
      const a = assets.normalize(asset);
      if (!a) return [];
      const resolved = await assets.resolve(a, userId);
      if (resolved.kind === "launch" && launchIsElsewhere(resolved, deps.scope)) return [];
      return ORDER_KINDS.filter((kind) => assetRefusal(resolved, kind) === null);
    },

    async beginFill(userId, id, body) {
      // The browser's own token for this slide, if it sent one. Only its
      // holder can report against the slide, so it has to be long enough that
      // nobody else can guess it; one that is not is ignored and the server
      // makes its own.
      const said = (body && typeof body === "object" ? body : {}) as { claimId?: unknown; wallet?: unknown };
      const token = typeof said.claimId === "string" && CLAIM_TOKEN.test(said.claimId) ? said.claimId : null;
      const r = await begin(userId, id, { token, wallet: typeof said.wallet === "string" ? asRecorded(said.wallet.trim()) : "" });
      if (!r.ok) return r;
      const { claimId, plan, began, order } = r.value;
      return yes({ claimId, plan, claimExpiresAt: new Date(began + FILL_CLAIM_TTL_MS).toISOString(), order: toView(order) });
    },

    async reportFill(userId, id, body) {
      const now = deps.now();
      const b = (body && typeof body === "object" ? body : {}) as {
        claimId?: unknown;
        outcome?: unknown;
        txId?: unknown;
        detail?: unknown;
      };
      if (typeof b.claimId !== "string" || !b.claimId) return no(refusal("INVALID_BODY"));
      if (b.outcome !== "sent" && b.outcome !== "nothing-sent") return no(refusal("INVALID_BODY"));
      const detail = typeof b.detail === "string" ? b.detail.slice(0, 200) : null;
      const reported = typeof b.txId === "string" ? b.txId.trim() : "";

      const order = await store.get(id);
      if (!order || order.userId !== userId) return no(refusal("NOT_FOUND"));

      /** What is said of a slide that is not, or no longer, the one in flight.
       *  `o`: the order as it stands. */
      const overAlready = async (o: OrderRecord): Promise<Result<SpotOrderView>> => {
        const ref = b.outcome === "sent" && reported ? makeFillRef(o.chain, reported, o.assetKind) : null;
        // A second report of a fill that has since been proved is not an
        // error. One that names ANOTHER trade is written down: the owner may
        // have traded twice, and the order's history is where that shows.
        if (o.status === "filled") {
          if (ref && ref !== o.fillRef && o.fillRef?.startsWith("intent:") !== true) {
            await noteOnce(id, `after the fill, another trade was reported: ${ref}`, now);
          }
          return yes(toView(o));
        }
        // A REPORT THAT ARRIVES AFTER THE SERVER STOPPED WAITING, and names a
        // trade, is not thrown away with the claim (`namedLate`). "BUSY" is no
        // last word, and the browser says it again; "CLAIM_MISMATCH" is one.
        if (b.outcome === "sent" && reported) {
          if (!ref) return no(refusal("INVALID_FILL_REF"));
          const after = await namedLate(o, ref, now);
          await nudgesDone(userId);
          if (after !== null && after !== "again" && after.userId === userId) return yes(toView(after));
          await noteOnce(id, `an earlier slide's trade was reported late: ${ref}`, now);
          if (after === "again") return no(refusal("BUSY"));
        }
        return no(refusal("CLAIM_MISMATCH"));
      };
      if (order.status !== "filling" || order.fillClaimId !== b.claimId) return overAlready(order);

      if (b.outcome === "nothing-sent") {
        // A slide that has NAMED its trade did send one: that trade is looked
        // up until it is known, whatever is said after it.
        if (order.fillReportedRef !== null) {
          await noteOnce(id, "its browser named a trade and then said that nothing was sent", now);
          return yes(toView(order));
        }
        // The browser says nothing left the wallet. Believed, after one look:
        // an engine can report a failure for a trade that landed anyway (a
        // confirmation that timed out). If a trade that is THIS ORDER'S has
        // landed since the slide, the slide did trade, and the order fills on
        // that proof instead of being offered for a second slide.
        const at = await priceNow(order);
        const landed = await whatCameOf(order, at, { sentNothing: true });
        if (landed.state === "confirmed") {
          const did = await finish(order, landed, at, now).catch(() => "moved" as const);
          if (did !== "used") {
            // A trade landed. Whatever became of the write that records it,
            // this order is NOT put back to ready here: if the write failed,
            // the order stays as it is and the watcher's next look proves it.
            const proved = await store.get(id);
            if (!proved || proved.userId !== userId) return no(refusal("NOT_FOUND"));
            return yes(toView(proved));
          }
        }
        // Ready again. Warned, where nothing was learned either way: the look
        // could not be made (the source was down), it found a trade that may
        // be this order's and cannot be judged, or one of this asset that DID
        // go through and could not be tied to a wallet on the owner's record,
        // or to this order rather than another.
        const unsure = landed.state === "unavailable" || (landed.state === "rejected" && landed.traded === true);
        const out = await store.move(
          id,
          // A clean end of this slide settles nothing about the one before it.
          { type: "release", attention: doubtAfter(order, unsure ? "unconfirmed-attempt" : null), endedAt: now },
          now,
          { userId, ...sawOf(order) }
        );
        if (!out.ok) return no(refusal("CLAIM_MISMATCH"));
        await store.note(id, "released", detail ?? "nothing was sent", now).catch(() => {});
        await lookAfter(out.cancelledPartners, now);
        await nudgesDone(userId);
        return yes(toView(out.order));
      }

      // Something was sent, or may have been. What the browser says is a
      // CLAIM. It is kept, so the proof can be looked for; it holds nothing,
      // and it is never itself the proof.
      let ref: string | null = null;
      if (reported) {
        ref = makeFillRef(order.chain, reported, order.assetKind);
        if (!ref) return no(refusal("INVALID_FILL_REF"));
      }
      // Only NEWS is kept: that a trade went out, the first time it is said,
      // and a name not given before. The same thing said again changes
      // nothing: it does not start the waiting over, and it does not send the
      // server searching.
      const news = order.fillReportedAt === null || (ref !== null && ref !== order.fillReportedRef);
      if (!news && ref === null) return yes(toView(order));
      if (news) {
        if (!(await store.keepReport(id, b.claimId, ref, now))) {
          // Let go in this very moment. What it names is still this order's.
          const since = await store.get(id);
          return since && since.userId === userId ? overAlready(since) : no(refusal("NOT_FOUND"));
        }
        await store.note(id, "reported", detail ?? (ref ? null : "sent, no id given"), now).catch(() => {});
      }

      // Look for the proof now; if it is not there yet, the watcher looks again.
      // (A NAME said again is looked up again. The browser says it as soon as
      // the network has the trade, and once more when the network has confirmed
      // it: there was nothing to find the first time, and there is now.)
      const held = await store.get(id);
      if (held && held.userId === userId) await settle(held, null, now).catch(() => {});
      await nudgesDone(userId);

      const after = await store.get(id);
      if (!after || after.userId !== userId) return no(refusal("NOT_FOUND"));
      return yes(toView(after));
    },

    async sweep(opts = {}) {
      // Switched off: open and ready orders are kept exactly as they are and
      // NOT looked at. Nothing is cancelled by a pause, and nothing becomes
      // ready during one; when the watcher is back on, each order is judged
      // against the price then. The one thing a pause does not stop is
      // settling a slide the owner already made (settleAll).
      //
      // EVERY live order is looked at in EVERY look, a page at a time. (A
      // look that only took "the thousand longest unchecked" looked at each
      // order less and less often as orders grew, until two looks at one
      // order were further apart than a sighting stays good for, and then
      // nothing could ever become ready, silently.) A look has a time limit
      // all the same, because its job has: one that runs out says so in
      // `capped`, its route logs it, and the next look goes on from the page
      // after the one it stopped in (`next`). What it left in that page is
      // the first thing judged when the page comes round again. So no order
      // is one that is never reached.
      const watching = deps.switches().watching;
      const tally = emptySweep(!watching);
      const began = deps.now();
      const within = Math.max(0, opts.withinMs ?? Number.POSITIVE_INFINITY);
      const judgeUntil = began + Math.min(JUDGE_BUDGET_MS, within / 2);
      const latest = began + within - SETTLE_ROOM_MS;
      const asking = askingUntil(began + within - NUDGE_FOR_MS);
      try {
        const slides: OrderRecord[] = [];
        const ready: HandJob[] = [];
        const seen = new Map<string, PriceObservation | null>();
        let after = opts.after ?? null;
        for (;;) {
          const page = await store.listLive(SWEEP_PAGE, deps.scope, after);
          if (page.length === 0) {
            // The rest of the last look's orders have ended: from the start.
            if (after === null || tally.scanned > 0) break;
            after = null;
            continue;
          }
          tally.scanned += page.length;
          slides.push(...page.filter((o) => o.status === "filling" || unsettled(o, began)));
          let cut = false;
          if (watching) {
            const look = await judgeAll(page, tally, asking, judgeUntil, ready);
            for (const [key, obs] of look.seen) seen.set(key, obs);
            cut = !look.done;
          }
          // The last page: the next look starts at the beginning again.
          const more = page.length === SWEEP_PAGE;
          after = more ? page[page.length - 1].id : null;
          if (cut || (more && (tally.scanned >= SWEEP_MAX_ORDERS || deps.now() >= judgeUntil))) {
            tally.capped = 1;
            tally.next = after;
            break;
          }
          if (!more) break;
        }
        // What fills by itself is traded at once: the price is there now. Settled last.
        // What is asked of others, and the bells, go on beside both. (Of its own trades
        // the hand sees to those that are under way too, whatever is switched off by then.)
        if (deps.hand) {
          const flying = slides.filter((o) => o.status === "filling" && isOwnClaim(o));
          const jobs = [...flying.map((order) => ({ order, priceUsd: priceFor(order, seen.get(assetKey(order))) })), ...ready];
          const until = Math.min(deps.now() + HAND_BUDGET_MS, latest);
          try {
            const did = await runHand(deps.hand, handCalls(tally, until), jobs, until);
            tally.sent += did.sent;
            tally.handedBack += did.told;
            tally.because ??= did.because;
            tally.deferred += did.waited;
            tally.errors += did.errors;
            tally.trouble ??= did.trouble;
          } catch (e) {
            troubled(tally, e);
          }
        }
        await settleAll(deps.hand ? slides.filter((o) => o.status !== "filling" || !isOwnClaim(o)) : slides, seen, tally, latest);
      } finally {
        // (Where it failed in the middle too: what it had begun would be cut off.)
        await asking.done();
        const until = Math.min(Math.max(deps.now() + NUDGE_FOR_MS, began + SWEEP_EVERY_MS), began + within);
        await bells.done(() => deps.now() < until);
      }
      return tally;
    },
  };
}
