// Spot orders: a limit order and a take profit / stop loss on anything Sigma
// can trade from a chart. The shapes every other file in this folder speaks.
// Pure and client-safe: no React, no fetch, no Prisma, no clock.
//
// docs/spot-orders-design-2026-12-23.md is the design: what an order is, who
// watches the price, what happens when a level is reached, and what is and is
// not real for each kind of asset.
//
// ── WHAT AN ORDER IS HERE ──
// A level in dollars, kept on the ACCOUNT, for one asset named by its chain
// and its address (never by its ticker: two tokens can share one). The server
// watches the price. When the level is reached the order becomes READY, and
// one of two things happens.
//   • The owner is told, and ONE SLIDE FILLS IT through the same engine a
//     market trade uses, signed in the owner's own browser by their own wallet.
//   • Or IT FILLS BY ITSELF, with a trading key of Sigma's that its owner has
//     allowed to make that one trade and nothing else (permit/types.ts). It is
//     off unless its own switch is on (server/switches.ts), and what the key may
//     sign is a list kept beside the wallet's own key, which only the owner can
//     write.
//
// The four kinds are the phone chart's own (src/components/token/phone/
// orderMath.ts `OrderKind`), spelled the same so the two map without a table.

export type OrderKind = "limit-buy" | "limit-sell" | "take-profit" | "stop-loss";

export const ORDER_KINDS: readonly OrderKind[] = ["limit-buy", "limit-sell", "take-profit", "stop-loss"];

export type OrderSide = "buy" | "sell";

/** What a kind does when its level is reached. Only a limit buy buys. */
export const ORDER_SIDE: Record<OrderKind, OrderSide> = {
  "limit-buy": "buy",
  "limit-sell": "sell",
  "take-profit": "sell",
  "stop-loss": "sell",
};

/** A level that waits OVER today's price (a limit sell, a take profit) or
 *  under it (a limit buy, a stop loss). The phone's ORDER_ABOVE, and
 *  scripts/verify-orders.ts pins that the two tables agree. */
export const ORDER_WAITS_ABOVE: Record<OrderKind, boolean> = {
  "limit-buy": false,
  "limit-sell": true,
  "take-profit": true,
  "stop-loss": false,
};

/** One take profit and one stop loss per account per asset, each found by its
 *  kind: a new one takes the place of the one that stands. A limit order takes
 *  the place of the one it NAMES, and there are as many as constants.ts
 *  `MAX_LIMIT_ORDERS_PER_ASSET` says. (The two a limit buy carries are that
 *  buy's own and stand beside the asset's: `parentId`.) */
export const ONE_PER_ASSET: Record<OrderKind, boolean> = {
  "limit-buy": false,
  "limit-sell": false,
  "take-profit": true,
  "stop-loss": true,
};

/** The place an order takes on an asset. A limit buy and a limit sell share
 *  theirs, so that the one is changed into the other in one step. The phone's
 *  `placeOf` (orderMath.ts). */
export const placeOf = (kind: OrderKind): "limit" | "take-profit" | "stop-loss" =>
  kind === "take-profit" || kind === "stop-loss" ? kind : "limit";

/**
 * An order's whole life.
 *
 *   open       waiting for its level; the watcher is looking at it
 *   triggered  the level was reached and confirmed; the owner has been told
 *              and one slide fills it. Goes back to `open` if the price
 *              retreats before the owner acts.
 *   filling    the owner slid: a trade was handed to the engine and the server
 *              is waiting for proof of it
 *   filled     proof of the trade was found (never the browser's word alone)
 *   failed     a trade was reported and could not be proved either way in
 *              time; the owner is told that the order has ended
 *   cancelled  by the owner, by a newer order taking its place, or because its
 *              partner filled, or another sale left it nothing
 *   expired    its own end date passed
 */
export type OrderStatus = "open" | "triggered" | "filling" | "filled" | "failed" | "cancelled" | "expired";

export const ORDER_STATUSES: readonly OrderStatus[] = [
  "open",
  "triggered",
  "filling",
  "filled",
  "failed",
  "cancelled",
  "expired",
];

/** The statuses an order can still act from. Everything else is the end. */
export const LIVE_STATUSES: readonly OrderStatus[] = ["open", "triggered", "filling"];

export function isLive(status: OrderStatus): boolean {
  return status === "open" || status === "triggered" || status === "filling";
}

/** Why an order ended, where it did not simply fill. */
export type CloseReason =
  /** The owner cancelled it. */
  | "user"
  /** A newer order took its place: a take profit's or a stop loss's of the same
   *  kind, or the one that a limit order was changed to. */
  | "replaced"
  /** Its partner (the take profit of this stop, or the stop of this take
   *  profit) filled. Or what it was to sell is gone: with another sale of the
   *  account's that left nothing, or with the limit buy that carried it. */
  | "partner-filled"
  /** Its end date passed. */
  | "expired"
  /** A trade was reported and could not be proved in time. */
  | "unconfirmed";

/** What kind of asset an order is on. An outside token has no kind here: no
 *  order can be placed on one (capability.ts). */
export type OrderAssetKind = "launch" | "stock";

/** The asset, by where it lives. `chain` is the app's own chain slug as the
 *  token page has it ("solana", "robinhood", "base"); `address` is the bare
 *  mint or contract address, with no `chain:` prefix, an EVM one in lower
 *  case. */
export interface OrderAsset {
  chain: string;
  address: string;
}

/** `${chain}:${address}`: one asset's key in every map in this folder. */
export function assetKey(asset: OrderAsset): string {
  return `${asset.chain}:${asset.address}`;
}

/**
 * Who fills an order.
 *   notify   its owner, with one slide, once they have been told.
 *   signer   it fills by itself, on the permission its owner gave
 *            (permit/types.ts). Only a permission that was SEEN to hold what
 *            the order needs makes it so.
 *   handed   it would fill by itself, and this once it is its owner's to slide:
 *            the trade could not be made for them, and they have been told. When
 *            its price goes away and comes back it is `signer` again.
 */
export type ExecutorId = "notify" | "signer" | "handed";

/** How a fill is sized, as the engines take it: dollars, a share of the
 *  position held when the trade is made, or so many whole tokens. */
export type FillSizing = { usd: number } | { pct: number } | { tokens: number };

/**
 * One order as the server keeps it. Money and prices are numbers here; the
 * store turns them into exact decimals at the database's edge and the routes
 * send them as strings (SpotOrderView).
 */
export interface OrderRecord {
  id: string;
  userId: string;
  assetKind: OrderAssetKind;
  chain: string;
  /** The Robinhood network the order was placed on (the testnet and mainnet
   *  share one database). Null on every other chain. */
  evmChainId: number | null;
  /** The Solana cluster a launch's order was placed on (more than one
   *  cluster is served from the same database). Null for a stock, which is
   *  always the main network, and for every order off Solana. */
  cluster: string | null;
  address: string;
  /** The asset's ticker as the SERVER read it when the order was placed.
   *  Display only; never a key, and never taken from the request. */
  label: string;
  kind: OrderKind;
  /** The level, in dollars per token; on a stock, in dollars per SHARE. */
  levelUsd: number;
  /** Dollars: what a buy spends, or what a sell is worth when it is made.
   *  Null when a sell is sized by share. */
  sizeUsd: number | null;
  /** A sell's share of the position, a whole percent from 1 to 100 (what the
   *  engines can sell; rules.ts refuses any other). Null when the
   *  order is sized in dollars. A take profit and a stop sell this share of
   *  whatever is held when they fill (100 unless the owner said less). */
  sizePct: number | null;
  /** Whole tokens: the size of a take profit or a stop that a limit buy
   *  carried, which sells what that buy brought in. Null on every other
   *  order. */
  sizeTokens: number | null;
  /** The take profit and the stop a limit buy carries, as gains in percent on
   *  its own level (+50, -20). They wait with it, and become orders of their
   *  own when it fills (exits.ts). Null where it carries none, and on every
   *  other kind. */
  tpPct: number | null;
  slPct: number | null;
  /** The limit buy that carried this take profit or stop. Null for one its
   *  owner placed by itself. */
  parentId: string | null;
  /** The most the fill may slip from the engine's own quote, in hundredths of
   *  a percent. Sigma's own figure (constants.ts `ORDER_SLIPPAGE_BPS`), as it was
   *  when the order was placed. */
  slippageBps: number;
  /** The account's wallet that the order is for: the one that is to pay for it,
   *  or that holds what it is to sell, and the only one it trades from. Its page
   *  names it, and it was on the account's record then; an EVM address is in
   *  lower case. Null on a stock, which is paid for from the balance. */
  wallet: string | null;
  /** A launch's limit buy: what its dollars came to in its chain's own coin as it
   *  was placed, in base units. So much is set aside for it, and it never pays more:
   *  at its price it pays its dollars, or this where the coin is worth less by
   *  then. Null on every other order. */
  payMostRaw: bigint | null;
  /** ... and how much of that was made of its owner's dollars (book.ts). Null: none. */
  swappedRaw: bigint | null;
  /** What the server saw the asset trade at when the order was placed. */
  placedPriceUsd: number;
  /** A stock's only: how many shares one token stands for, as the level and
   *  the prices on this order have it. When the stock splits they are all put
   *  into the new shares together (evaluate.ts `splitInto`). Null on a
   *  launch. */
  sharesPerToken: number | null;
  status: OrderStatus;
  executor: ExecutorId;
  /** Shared by a take profit and the stop loss it is paired with: when one
   *  fills, every other live order with the same link is cancelled. */
  linkId: string | null;
  /** Milliseconds. Null: good until cancelled. */
  expiresAt: number | null;

  // ── What the watcher knows ──
  /** When the level was first seen reached, while that sighting waits for a
   *  second one to confirm it. Null when nothing is waiting. */
  pendingSince: number | null;
  pendingPriceUsd: number | null;
  /** When the watcher last looked at this order at all. */
  lastCheckedAt: number | null;
  /** The last FRESH price it was judged against, and when that was read. An
   *  order that was looked at with no usable price keeps the older pair. */
  lastPriceUsd: number | null;
  lastPriceAt: number | null;

  // ── Reaching the level ──
  triggeredAt: number | null;
  triggeredPriceUsd: number | null;
  /** How many times it has become ready (it can go back to waiting). */
  triggerCount: number;
  lastNotifiedAt: number | null;

  // ── The fill ──
  /** The one slide in flight: a random token only its holder may report
   *  against. Null when no fill is in flight. */
  fillClaimId: string | null;
  /** The wallet the LAST slide trades with, as its browser named it, spelled
   *  the way the chain's record spells one (an EVM address in lower case). A
   *  claim like every other: it proves nothing, and only says which trades the
   *  server need not take for that slide's. Null where it named none. */
  fillWallet: string | null;
  /** Whole tokens: how many the LAST slide of a sell was to sell, where the
   *  server counted them out: because another plan of its owner's is to sell the
   *  rest (funds.ts `ownTokens`), or because there were fewer left of its own. Null
   *  where the order's own size said it. */
  fillTokens: number | null;
  /** When the LAST slide was accepted. Kept after that slide ends, so that a
   *  trade which turns up late can still be held against the slide it
   *  belongs to; the next slide writes its own time over it. */
  fillStartedAt: number | null;
  /** When that slide was over, as far as anybody knows: kept with its start,
   *  so that a trade the owner makes by hand long afterwards is not taken for
   *  it. Null while the slide may still be going on. */
  fillEndedAt: number | null;
  fillAttempts: number;
  /** When the browser said of the slide in flight that a trade went out, or
   *  may have. Null: nothing has been reported. */
  fillReportedAt: number | null;
  /** The trade the browser NAMED for the slide in flight: `sig:…` (a Solana
   *  signature) or `tx:…` (an EVM hash). A claim, not a proof: it holds
   *  nothing, and two orders may be told the same name. */
  fillReportedRef: string | null;
  /** When the server last looked for the trade of a slide it had let go of.
   *  Null: not since that slide was over. */
  fillSearchedAt: number | null;
  /** The trade that PROVED this order's fill: `sig:…`, `tx:…`, or `intent:…`
   *  for a stock buy. Written only by the fill itself. One trade proves one
   *  order: no two orders hold the same one. */
  fillRef: string | null;
  /** Set while a slide on it is not settled; null normally. */
  attention: OrderAttention | null;
  filledAt: number | null;
  /** What the server saw the asset trade at when the fill was proved. Not
   *  the fill's own price. */
  filledPriceUsd: number | null;
  /** From the proof, in the token's smallest unit, where it gives one. */
  filledTokensRaw: bigint | null;
  /** From the proof, in lamports, wei or micro-dollars, where it gives one: what a buy
   *  paid, or what a sell brought in. */
  filledQuoteRaw: bigint | null;
  /** From the proof, in whole tokens, where it gives them. A buy's are the
   *  ones that arrived. (TOKENS on a stock too; its owner is shown shares,
   *  view.ts.) */
  filledTokens: number | null;
  /** From the proof, in dollars, where it gives them: what a buy spent, or what
   *  a sell brought in. (What went into a stock itself: Sigma's fee on it is in
   *  `filledQuoteRaw` as well.) */
  filledUsd: number | null;
  /** The owner's wallet that made the trade, from the proof. Null where it has
   *  none to name (a stock), or more than one. */
  filledWallet: string | null;
  /** A sell that left nothing of the asset in the wallet it was made from. */
  soldAll: boolean;
  /** Sigma made the trade that filled it (hand/hand.ts), and not a page of its
   *  owner's. */
  filledAway: boolean;
  /** When a limit buy that filled stopped being shown as a trade that is held:
   *  one of its exits sold it, or its owner put it away. Null until then, and
   *  on every other order. */
  putAwayAt: number | null;
  /** When what an order that is over had left of its chain's coin was put in its
   *  wallet's book (book.ts). Null until then. */
  bookedAt: number | null;

  closedAt: number | null;
  closeReason: CloseReason | null;
  /** When its owner last asked for something of it, to have it placed or to
   *  have it taken down, by the server's clock as their page knew it: their
   *  tap, which can be a while before the request arrived. */
  askedAt: number;
  createdAt: number;
  updatedAt: number;
}

/** A slide of it was let go, and what became of its trade was never learned. The
 *  server's own note; its owner is told nothing of it.
 *    unconfirmed-attempt   its last slide. The server goes on looking for that trade,
 *                          and looks once more before a new slide (service.ts).
 *    earlier-attempt       one before the last. No look reaches back to that any more,
 *                          and nothing that is learned of a later one settles it. */
export type OrderAttention = "unconfirmed-attempt" | "earlier-attempt";

/**
 * One order as a route sends it. Decimals cross the wire as strings (a float
 * would round a sub-cent level into a different order than the one kept);
 * times are ISO strings.
 */
export interface SpotOrderView {
  id: string;
  kind: OrderKind;
  side: OrderSide;
  status: OrderStatus;
  asset: { kind: OrderAssetKind; chain: string; address: string; label: string };
  levelUsd: string;
  sizeUsd: string | null;
  sizePct: number | null;
  sizeTokens: string | null;
  /** The gains a limit buy carries as its own take profit and stop, in
   *  percent. */
  tpPct: number | null;
  slPct: number | null;
  /** The limit buy that carried this take profit or stop. A screen shows the
   *  two on that buy (`chartOrders`), never as the asset's own pair. */
  parentId: string | null;
  /** A limit buy that has filled and is still a trade that is held, as far as
   *  the server knows: none of its exits has sold it and its owner has not
   *  put it away. (A sale made by hand is the page's to see.) */
  held: boolean;
  slippageBps: number;
  placedPriceUsd: string;
  linkId: string | null;
  expiresAt: string | null;
  /** When its owner last asked for something of it (to have it placed, or to
   *  have it taken down), and when it was placed: a request that finds no answer
   *  is sent again, for up to two minutes. */
  askedAt: string;
  createdAt: string;
  /** What the watcher last saw, and when, TO THE MINUTE: enough to say that an
   *  order is being watched, and not when the next look falls. */
  watch: { lastPriceUsd: string | null; lastPriceAt: string | null };
  trigger: { at: string | null; priceUsd: string | null; count: number };
  /** `ref` is the trade that PROVED the fill (set only once the order is
   *  filled), and `tokens` how many it bought or sold, where its proof said
   *  (on a stock, how many SHARES: what a wallet counts, and what a price is
   *  of). `usd` is what it spent or brought in, and `priceUsd` the one over the
   *  other: what it filled AT, per token or per share. (On a stock Sigma's fee is
   *  in the first and not in the second.) Null where its proof could not say.
   *  `reported`: the browser said of the slide in flight that a trade went
   *  out. (What the server could not settle yet about an earlier slide stays
   *  on its own record, `attention`: finding it out is the server's work, and
   *  a screen has nothing to say of it.) */
  fill: {
    startedAt: string | null;
    reported: boolean;
    ref: string | null;
    filledAt: string | null;
    tokens: string | null;
    usd: string | null;
    priceUsd: string | null;
  };
  closed: { at: string | null; reason: CloseReason | null };
  /** Who fills it (`ExecutorId`). */
  executor: ExecutorId;
  /** It fills by itself: nobody has to be there when its price comes, and a
   *  screen asks for no slide. False where nothing does just now; of a ready
   *  order whose owner has been told to slide after all (the bell and the slide
   *  go together); and while nobody knows what came of a slide of theirs on it, or
   *  on the other one of its pair: Sigma makes no trade that could be a second. (One
   *  that is for everything can only sell what is left, and says so still.) */
  fillsItself: boolean;
}

/** What the server will and will not do right now, sent with every list so a
 *  screen never has to guess. */
export interface OrderSystemView {
  /** New orders can be placed and ready ones filled. */
  placing: boolean;
  /** The watcher is evaluating orders. False: open orders are kept and are
   *  NOT being watched. */
  watching: boolean;
  executor: ExecutorId;
  /** Orders whose owner has allowed it fill by themselves here: the switch for
   *  that is on, and Sigma's trading key is set up. */
  fillsWhileAway: boolean;
  /** About how often an order is looked at, in seconds. */
  checkEverySeconds: number;
}

/** What a placement asks for. */
export interface PlaceOrderInput {
  asset: OrderAsset;
  kind: OrderKind;
  levelUsd: number;
  /** The price on the chart as this level was set, where the page says. Used for
   *  a stock: it tells whether that chart counts its shares as the server does,
   *  which for a while after a split it may not. */
  seenPriceUsd?: number | null;
  sizeUsd?: number | null;
  sizePct?: number | null;
  /** A limit buy's own take profit and stop, as gains in percent on its
   *  level: over 0, and between -100 and 0. On a limit buy only. */
  tpPct?: number | null;
  slPct?: number | null;
  /** The account's wallet that this order is for: the one its page trades with.
   *  A launch needs one. A stock is paid for from the balance, and one that is
   *  named there says nothing. */
  wallet?: string | null;
  /** From a page that can swap its owner's dollars for a launch's coin, and back
   *  (dollars.ts). */
  coin?: CoinWords | null;
  /** ISO time or milliseconds. Omitted: a limit order ends by itself after
   *  LIMIT_ORDER_LASTS_MS; a take profit and a stop loss stand until they are
   *  cancelled. */
  expiresAt?: string | number | null;
  /** The id of the order this one takes the place of: how an order is changed.
   *  The old one ends as the new one is kept, in one step, so there is never
   *  none of the two and never both. Where the new one is refused, the old one
   *  stands as it was; and one that has traded by then refuses it. Of the same
   *  place on the same asset (`placeOf`): a limit buy can become a limit sell.
   *  (A take profit or a stop takes the place of the one that stands there
   *  without being told. It names the one its page shows, or
   *  else another order that sells, whose place it does not take: if everything
   *  has been sold since, nothing new is placed.) */
  replaces?: string | null;
  /** When this very request was sent, in milliseconds by the server's own clock
   *  (client.ts `serverNow`). One that comes in after its page has stopped
   *  waiting for the answer is not carried out. Omitted: taken as sent now. */
  sentAt?: number | null;
  /** When its owner ASKED for it, by the same clock: the tap, and the same with
   *  every try. What they have asked for since is the later word: another take
   *  profit or stop in this one's place, or none, or the order that this one was
   *  to change changed or taken down. Then this one is not placed. Omitted:
   *  taken as `sentAt`. */
  askedAt?: number | null;
  /** Made once by the caller for this order, so a retried request is the
   *  same order and never a second one. */
  idempotencyKey: string;
}

/** What came of a swap (book.ts): how many units of the chain's coin came in, or went.
 *  Zero: none, and none will any more. */
export interface SwapEnd {
  key: string;
  units: string;
}

/** What a page says that can swap: what has come of the ones it was told of, and the
 *  ones of which nobody can tell it that yet. */
export interface CoinWords {
  came: readonly SwapEnd[];
  left: readonly string[];
}

/** A swap that is to be made now, by the page of the wallet's owner and once: so many
 *  units of the chain's coin, at the least into the wallet, or at the most out of it. */
export interface SwapAsked {
  key: string;
  chain: string;
  wallet: string;
  units: string;
}

/** ... and one that was, `ago` milliseconds ago, and of which nobody has said yet what
 *  came of it. */
export interface SwapOpen {
  key: string;
  ago: number;
  /** It was asked for by this very placement. */
  its?: boolean;
}

/** A refusal, in a code a caller can branch on and a sentence a person can
 *  read. `status` is the HTTP answer the route gives for it. */
export interface OrderRefusal {
  code: OrderRefusalCode;
  message: string;
  status: number;
  /** Where the refusal is about the level's side, the price it was judged
   *  against, so the screen can say which way to move it. */
  priceUsd?: number;
  /** Where a launch's coin is not there and the page can swap: what it is to swap for it.
   *  Or what it is to find out first: that coin may be on its way. */
  swap?: SwapAsked;
  open?: readonly SwapOpen[];
}

export type OrderRefusalCode =
  // The request itself
  | "INVALID_BODY"
  | "INVALID_ASSET"
  | "INVALID_KIND"
  | "INVALID_LEVEL"
  | "INVALID_SIZE"
  | "INVALID_EXITS"
  | "INVALID_EXPIRY"
  | "INVALID_KEY"
  // The level stands on the wrong side of the price
  | "LEVEL_NOT_UNDER_PRICE"
  | "LEVEL_NOT_OVER_PRICE"
  // ... or was set by a price that is over
  | "PRICE_MOVED"
  // The money, or what is to be sold, is not there
  | "NO_WALLET"
  | "NOT_ENOUGH_FUNDS"
  | "NOTHING_TO_SELL"
  | "BALANCE_UNAVAILABLE"
  // What cannot work yet, by asset
  | "UNKNOWN_ASSET"
  | "OUTSIDE_TOKEN"
  | "STOCK_SELL_NOT_AVAILABLE"
  | "STOCK_BUY_NOT_AVAILABLE"
  | "PAIRED_MARKET"
  | "MARKET_NOT_OPEN"
  | "PRESALE"
  | "BUYERS_LIST"
  | "WRONG_NETWORK"
  // The system
  | "ORDERS_DISABLED"
  | "ORDERS_NOT_READY"
  | "PRICE_UNAVAILABLE"
  | "TOO_MANY_ORDERS"
  | "TOO_MANY_ON_ASSET"
  // An order's own state
  | "NOT_FOUND"
  | "NOT_READY"
  | "NOT_HELD"
  | "WALLET_NOT_LINKED"
  | "OTHER_WALLET"
  | "LEVEL_NOT_REACHED"
  // (Only the hand is told this, hand/hand.ts: the next slide is its owner's.)
  | "YOURS_TO_FILL"
  | "FILL_IN_PROGRESS"
  | "ALREADY_FILLED"
  | "CHANGED_SINCE"
  | "CLOSED"
  | "BUSY"
  | "CLAIM_MISMATCH"
  | "INVALID_FILL_REF";

/**
 * What a proof can say about how much was traded. A trade the server FOUND BY
 * ITSELF must fit the order's size before it may fill it (a small sale the
 * owner made by hand is not a slide's trade); a trade the browser named need
 * not.
 */
export interface TradeSize {
  /** Dollars the trade was worth: a stock buy's own record, or what a launch's
   *  venue recorded in its coin, at that coin's rate. */
  usd: number | null;
  /** A launch's: ... and so many of that coin. */
  coins?: number | null;
  /** Whole tokens bought or sold. */
  tokens: number | null;
  /** For a sell: the share, 0 to 1, of what the owner held just before it
   *  that was sold. Null when the source cannot say. */
  shareSold: number | null;
  /** ... and the share of it that was LEFT just after. Not the rest of the
   *  one above: some launch tokens keep a cut of what is sold, and some sales
   *  also pay a tax in tokens. Null when the source cannot say. */
  shareLeft: number | null;
}

/** A price the watcher read for one asset. */
export interface PriceObservation {
  /** Dollars per whole token, at the venue the asset trades on right now. On a
   *  stock, dollars per SHARE. */
  priceUsd: number;
  /** When the venue's state was read, in milliseconds. */
  observedAt: number;
  source: PriceSource;
  /** A stock's only: how many shares one token stood for when that price was
   *  made. (A pool trades tokens, and one token can be several shares.) */
  sharesPerToken?: number;
  /** A launch's only: what its chain's coin was worth in that price. */
  coinUsd?: number;
  /** The figure rests on a single answer of a single source: the coin's dollar
   *  rate, said once and by nobody else yet. That source keeps an answer for a
   *  minute, so two readings closer than that may both be made with it. */
  oneAnswer?: true;
}

export type PriceSource =
  /** A Solana launch on its bonding curve: the curve's own reserves. */
  | "solana-curve"
  /** A graduated Solana launch: its Sigma pool's reserves. */
  | "solana-pool"
  /** A Robinhood launch on its curve. */
  | "robinhood-curve"
  /** A graduated Robinhood launch: its pool's reserves. */
  | "robinhood-pool"
  /** A registry stock: the deepest pool it trades in, as the market feed
   *  reports it. */
  | "stock-venue";

/** Why there is no price for an asset right now. `permanent` ones refuse a
 *  placement by name; the rest mean "try again", and an order already placed
 *  simply waits. */
export type PriceGap =
  | { gap: "unreachable"; detail: string }
  | { gap: "no-rate"; detail: string }
  | { gap: "no-market" }
  | { gap: "between-venues" }
  | { gap: "not-open-yet" }
  | { gap: "presale" }
  | { gap: "paired-market" }
  /** An order stands on a stock that is no longer on Sigma's list. */
  | { gap: "not-listed" }
  | { gap: "wrong-network" };

export type PriceRead = { ok: true; observation: PriceObservation } | ({ ok: false } & PriceGap);

/** What a fill hands the engine. */
export interface FillPlan {
  side: OrderSide;
  /** Dollars (a buy, always), a share of what is held, or so many whole tokens:
   *  what one buy brought in, or what is there beside the tokens of another
   *  plan. */
  sizing: FillSizing;
  /** Percent, for the engine's own slippage guard. */
  slippagePct: number;
  levelUsd: number;
  /** What the server saw the asset trade at when the slide was accepted. */
  priceUsd: number;
}
