// Spot orders: every refusal, as a code a caller can branch on, the HTTP
// answer a route gives for it, and a sentence a person can read. Pure.
//
// One table, so a route, the browser's fetchers and a screen can never word
// the same refusal three ways. The sentences are for a viewer: plain words,
// no names of tables, routes, settings or chains' plumbing, and "Nothing was
// placed" only where that is true. And only what is certain (the founder's
// rule, 2026-12-24): no sentence says that something may have happened, or
// sends the owner to find out. verify-orders.ts reads every one of them.

import { MAX_LIMIT_ORDERS_PER_ASSET, MAX_LIVE_ORDERS_PER_USER, MAX_ORDER_USD, MIN_ORDER_USD } from "./constants";
import type { OrderKind, OrderRefusal, OrderRefusalCode } from "./types";

/** The four kinds as a sentence names them. One copy: the bell's lines and
 *  anything else that names an order in words read it from here. */
export const ORDER_KIND_WORDS: Record<OrderKind, string> = {
  "limit-buy": "limit buy",
  "limit-sell": "limit sell",
  "take-profit": "take profit",
  "stop-loss": "stop loss",
};

/** What a slide is told while orders are switched off. Its own sentence: the
 *  placement's ("Nothing was placed") would be untrue of a slide. */
export const SLIDE_PAUSED = "Orders are paused right now. Nothing was traded.";

/** What a slide is told while the trade of the last one on the same order is
 *  still being looked for; and an order that is placed, while one in the same
 *  wallet is: whoever made it, its owner or Sigma. */
export const SLIDE_CHECKING = "Still finishing your last trade. Try again in a moment.";
/** Of an order that its owner has changed since the page they cancel it on last
 *  read it: the one in its place stands. */
export const CHANGED_BEFORE = "Your order has changed. Check it and cancel it again.";

/** What a slide is told when its owner has as many in flight as may be. */
export const SLIDE_TOO_MANY = "Several of your orders are being filled right now. Wait for one to finish.";

/** What a slide is told when the price has gone back far enough that the
 *  order is waiting again. (Inside the band it stays ready, and is told only
 *  that the price is not at its level right now.) */
export const LEVEL_LEFT_WAITING = "The price moved back. Your order is waiting again.";

/** What a new limit order is told where it is a filled buy that has its place. */
export const BUY_IS_OPEN = "Your limit buy here has filled and is still open. Close it to set another.";

/** ... and what an order is told whose wallet its account does not have yet. Its
 *  own sentence: the table's is a slide's ("nothing was traded"). */
export const WALLET_NOT_YOURS = "This wallet isn't on your Sigma account yet, so nothing was placed. Try again in a moment.";

/** What a new take profit or stop is told when the one it was to take the place
 *  of turns out to have sold everything. */
export const soldBefore = (kind: OrderKind): string => `Your ${ORDER_KIND_WORDS[kind]} already sold this position, so nothing new was placed.`;

const TABLE: Record<OrderRefusalCode, { status: number; message: string }> = {
  INVALID_BODY: { status: 400, message: "That order could not be read. Nothing was placed." },
  INVALID_ASSET: { status: 400, message: "That isn't a token Sigma can place an order on." },
  INVALID_KIND: { status: 400, message: "That isn't a kind of order." },
  INVALID_LEVEL: { status: 400, message: "Enter a price for the order." },
  INVALID_SIZE: { status: 400, message: "Enter an amount for the order." },
  INVALID_EXITS: { status: 400, message: "That take profit or stop loss can't be used with this order." },
  INVALID_EXPIRY: { status: 400, message: "That end date can't be used for an order." },
  INVALID_KEY: { status: 400, message: "That order could not be read. Nothing was placed." },

  // The phone chart's own two sentences (orderMath.ts levelProblem).
  LEVEL_NOT_UNDER_PRICE: { status: 422, message: "Set it under today's price" },
  LEVEL_NOT_OVER_PRICE: { status: 422, message: "Set it over today's price" },
  PRICE_MOVED: { status: 422, message: "The price has moved since you set this. Check it and set it again." },

  NO_WALLET: { status: 409, message: "Your Sigma wallet is still being set up. Try again in a moment." },
  NOT_ENOUGH_FUNDS: { status: 422, message: "Your wallet doesn't have enough for this order." },
  NOTHING_TO_SELL: { status: 422, message: "Your wallet holds none of this to sell." },
  BALANCE_UNAVAILABLE: { status: 503, message: "Your balance couldn't be read. Try again in a moment." },

  UNKNOWN_ASSET: { status: 404, message: "That isn't a token Sigma can place an order on." },
  OUTSIDE_TOKEN: {
    status: 422,
    message: "Orders for tokens launched outside Sigma aren't live yet. Nothing was placed.",
  },
  STOCK_SELL_NOT_AVAILABLE: {
    status: 422,
    message: "Selling a stock isn't available from Sigma yet, so a sell order can't be placed.",
  },
  STOCK_BUY_NOT_AVAILABLE: {
    status: 422,
    message: "Buying this stock isn't available from Sigma right now, so an order can't be placed.",
  },
  PAIRED_MARKET: { status: 422, message: "Orders on paired markets aren't live yet. Nothing was placed." },
  MARKET_NOT_OPEN: { status: 422, message: "This market isn't open for trading, so an order can't be placed." },
  PRESALE: { status: 422, message: "Orders open when the presale ends and trading starts." },
  BUYERS_LIST: {
    status: 422,
    message: "Only buyers on this launch's list can buy it for now, so a limit buy can't be placed.",
  },
  WRONG_NETWORK: { status: 422, message: "This token isn't on this network." },

  ORDERS_DISABLED: { status: 503, message: "Orders are paused right now. Nothing was placed." },
  ORDERS_NOT_READY: { status: 503, message: "Orders aren't available yet." },
  PRICE_UNAVAILABLE: { status: 503, message: "Live price unavailable. Try again in a moment." },
  TOO_MANY_ORDERS: {
    status: 409,
    message: `You can place up to ${MAX_LIVE_ORDERS_PER_USER} open orders at a time. Cancel some to place another.`,
  },
  TOO_MANY_ON_ASSET: {
    status: 409,
    message:
      MAX_LIMIT_ORDERS_PER_ASSET === 1
        ? "You already have a limit order here. Change it or cancel it to set another."
        : `You already have ${MAX_LIMIT_ORDERS_PER_ASSET} limit orders here. Change one or cancel one to set another.`,
  },

  NOT_FOUND: { status: 404, message: "That order doesn't exist." },
  NOT_READY: { status: 409, message: "This order's price hasn't been reached yet." },
  NOT_HELD: { status: 409, message: "This order isn't a buy that has filled." },
  WALLET_NOT_LINKED: { status: 409, message: "This wallet isn't on your Sigma account yet, so nothing was traded. Try again in a moment." },
  OTHER_WALLET: { status: 409, message: "This order is for your other wallet, so nothing was traded. Switch to that wallet first." },
  LEVEL_NOT_REACHED: { status: 409, message: "The price isn't at your level right now. Slide when it is." },
  YOURS_TO_FILL: { status: 409, message: "This order is ready. Slide to fill it." },
  FILL_IN_PROGRESS: { status: 409, message: "This order is being filled right now." },
  ALREADY_FILLED: { status: 409, message: "This order already filled." },
  CHANGED_SINCE: { status: 409, message: "Your order has changed since you set this. Check it and set it again." },
  CLOSED: { status: 409, message: "This order is closed." },
  BUSY: { status: 409, message: "This order just changed. Try again." },
  CLAIM_MISMATCH: { status: 409, message: "That fill is no longer the one in progress." },
  INVALID_FILL_REF: { status: 400, message: "That trade could not be read." },
};

/** The refusal for a code, with its own sentence unless a truer one is given. */
export function refusal(code: OrderRefusalCode, opts: Partial<Pick<OrderRefusal, "message" | "priceUsd" | "swap" | "open">> = {}): OrderRefusal {
  const row = TABLE[code];
  return {
    code,
    status: row.status,
    message: opts.message ?? row.message,
    ...(opts.priceUsd !== undefined ? { priceUsd: opts.priceUsd } : {}),
    ...(opts.swap !== undefined ? { swap: opts.swap } : {}),
    ...(opts.open !== undefined ? { open: opts.open } : {}),
  };
}

/** Every code, for the gate and for a caller that maps them. */
export const REFUSAL_CODES = Object.keys(TABLE) as OrderRefusalCode[];

const money = (usd: number) =>
  `$${usd.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Dollars with their cents: "$40.02", "$0.30". What is needed is rounded up
 *  and what there is down, or a refusal could name one figure for both. */
const cents = (usd: number, round: (n: number) => number) =>
  `$${(round(Math.round(usd * 1e6) / 1e4) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const needed = (usd: number) => cents(usd, Math.ceil);
const there = (usd: number) => cents(usd, Math.floor);

/** The size sentences that carry a figure. */
export const SIZE_COPY = {
  buyNeedsDollars: "A limit buy is sized in dollars. Enter an amount.",
  sellNeedsOne: "Size a sell in dollars or as a share of your position, not both.",
  exitIsAShare: "A take profit and a stop loss sell a share of your position.",
  tooSmall: `The smallest order is ${money(MIN_ORDER_USD)}.`,
  tooLarge: `The largest order is ${money(MAX_ORDER_USD)}.`,
  badShare: "A share of your position is a whole percent, from 1% to 100%.",
} as const;

/** The sentences about money, and about what there is to sell. */
export const FUNDS_COPY = {
  short: (needs: number, has: number) => `You need ${needed(needs)} for this order with its fee, and you have ${there(has)}.`,
  beside: (others: number, needs: number, has: number) =>
    `Your other limit orders have ${needed(others)} set aside. This one needs ${needed(needs)}, and you have ${there(has)}.`,
  noFee: "Your wallet has too little left for this order's network fee.",
  allPlanned: "Everything you hold here already has its own take profit or stop loss.",
  /** `beside`: some of it is a limit buy's own, and not to be sold by this. */
  lessThanAsked: (worth: number, beside: boolean) =>
    `What you hold here${beside ? ", without your limit buy," : ""} is worth ${there(worth)} at that price. Enter less.`,
} as const;

/** What is said of an order whose dollars could not be swapped for it, where the app says
 *  nothing itself (dollars.ts). */
export const NOT_PLACED = "This order wasn't placed. Try again in a moment.";

/** The sentences about the take profit and the stop a limit buy carries. */
export const EXIT_COPY = {
  buysOnly: "Only a limit buy carries its own take profit and stop loss.",
  badTakeProfit: "A take profit is a gain on the price you buy at.",
  badStopLoss: "A stop loss is a loss on the price you buy at, of less than all of it.",
  notOnStock: (label: string) =>
    `Selling ${label} isn't available from Sigma yet, so its buy can't carry a take profit or a stop loss.`,
} as const;

/** What the bell says of an order that is over and was not filled: its end
 *  date passed, or its last slide could not be settled (design §7). What it
 *  says of the second is what is certain, that the order is over. And of a buy
 *  with a take profit or a stop of its own, that those were not set: they
 *  begin only with a fill that is proved, and its owner must not believe that
 *  a stop is standing. */
export function endedLine(o: { kind: OrderKind; label: string; levelText: string; date?: boolean; carried?: boolean }): string {
  const more = o.date ? " Its end date passed." : o.carried ? " Its take profit and stop loss were not set." : "";
  return `— your ${ORDER_KIND_WORDS[o.kind]} on ${o.label} at ${o.levelText} has ended.${more}`;
}

/** What the bell says when an order's level is reached. The row's own name is
 *  printed before it, so it opens with a dash as the price alert's does. `spent`: it
 *  was to fill by itself, and there was not enough left of what was set aside for it. */
export function readyLine(o: { kind: OrderKind; label: string; levelText: string; spent?: boolean }): string {
  const but = o.spent ? ", but the money set aside for it isn't enough any more" : "";
  return `— your ${ORDER_KIND_WORDS[o.kind]} on ${o.label} reached ${o.levelText}${but}. Slide to fill it.`;
}

/** Why Sigma's own trade of a buy is not made then, as the order's history has it. The
 *  bell's line is told by it (server/notificationOrders.ts). */
export const MONEY_SPENT = "the money set aside for it is not enough any more";
