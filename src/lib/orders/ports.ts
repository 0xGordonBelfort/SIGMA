// Spot orders: the seams. The service (service.ts) is written against these
// interfaces only, so the same code runs against the database, the chains and
// the bell in a route, and against an in-memory store and scripted prices in
// the checks. Types only: nothing here runs.

import type { InShares } from "./evaluate";
import type { HandDeps } from "./hand/ports";
import type { MoveInput, OrderEventType } from "./machine";
import type {
  ExecutorId,
  OrderAsset,
  OrderAssetKind,
  OrderAttention,
  OrderKind,
  OrderRecord,
  OrderSide,
  OrderStatus,
  PriceRead,
  TradeSize,
} from "./types";

// ─────────────────────────── the store ───────────────────────────

/**
 * The networks this deployment trades on. One database serves more than one
 * (the Robinhood test network and its main network; a Solana test cluster and
 * the main one), and an order belongs to the network it was placed on: a
 * watcher looks only at its own, so an order is never judged against another
 * network's chain. A stock is always the main network and is everyone's.
 */
export interface NetworkScope {
  /** The Robinhood network in use, or null when there is none here. */
  evmChainId: number | null;
  /** The Solana cluster in use ("devnet", "mainnet-beta"). */
  cluster: string;
}

/** A new order, before the store gives it an id and its bookkeeping. */
export interface NewOrder {
  userId: string;
  assetKind: OrderAssetKind;
  chain: string;
  evmChainId: number | null;
  cluster: string | null;
  address: string;
  label: string;
  kind: OrderRecord["kind"];
  levelUsd: number;
  sizeUsd: number | null;
  /** Only on a launch's limit buy (types.ts `OrderRecord`). */
  payMostRaw: bigint | null;
  swappedRaw: bigint | null;
  sizePct: number | null;
  /** Set together, and only on an exit that a filled limit buy starts. */
  sizeTokens: number | null;
  parentId: string | null;
  /** Only on a limit buy: the exits it carries. */
  tpPct: number | null;
  slPct: number | null;
  slippageBps: number;
  /** The wallet it is for (types.ts `OrderRecord`). */
  wallet: string | null;
  placedPriceUsd: number;
  /** A stock's only: the shares one token stood for in that price. */
  sharesPerToken: number | null;
  /** When that price was. It is the first reading the order was judged against,
   *  and is kept as such (`lastPriceUsd`, `lastPriceAt`): an older one that a
   *  node behind the others hands over later is no news about this order. */
  placedPriceAt: number;
  executor: ExecutorId;
  expiresAt: number | null;
  /** When its owner asked for it (types.ts `OrderRecord`). */
  askedAt: number;
}

export interface PlaceArgs {
  order: NewOrder;
  /** Already scoped to the account: `${userId}:${the caller's key}`. */
  idempotencyKey: string;
  /** The orders it is to take the place of, as they were looked at a moment
   *  ago: the one a limit order names, or the take profit or the stop that
   *  stands there. And the ones that are only asked about, whose place it does
   *  not take: what the page of a take profit or a stop named, any order that
   *  sells, and one that this very request has found filled before. Left out:
   *  none. */
  replaces?: readonly string[];
  /** Those of them that were being filled then. One that has been let go since
   *  has not had its last look (service.ts, rule 7), and is not replaced
   *  either. */
  sliding?: readonly string[];
  /** Nothing is to be placed now, whatever is found: the request came too late,
   *  or what the last slide of one of those orders did is not known yet. Then
   *  the answer is what IS known of them ("ALREADY_FILLED", "CHANGED_SINCE"),
   *  or else "BUSY". */
  askOnly?: boolean;
  /** The money for it, or what it is to sell, is not there (service.ts). The
   *  LAST thing that is said: where nothing else refuses it the answer is
   *  "BUSY", and nothing has been written. */
  short?: boolean;
  /** Of a launch's limit buy: what its wallet's book is from now on. Where that has
   *  changed since it was read, the answer is "BALANCE_UNAVAILABLE". */
  coin?: { place: CoinPlace; change: BookChange };
  /** `perUser`: live orders to the account. `limitsPerAsset`: limit orders to an
   *  asset, a filled buy that is held among them. */
  caps: { perUser: number; limitsPerAsset: number };
  /** The account's cap is counted over its live orders of THESE networks (and
   *  its stock orders): the same set its lists show it. */
  scope: NetworkScope;
  now: number;
}

export type PlaceOutcome =
  | {
      ok: true;
      order: OrderRecord;
      /** True when this key had already placed an order: that order is
       *  returned and nothing new was written. */
      replayed: boolean;
      /** The order this one took the place of, if any. */
      replaced: OrderRecord | null;
    }
  | {
      ok: false;
      code: "TOO_MANY_ORDERS" | "TOO_MANY_ON_ASSET" | "FILL_IN_PROGRESS" | "ALREADY_FILLED" | "CHANGED_SINCE" | "BUSY" | "BALANCE_UNAVAILABLE";
      /** The kind of the order that has sold everything. */
      by?: OrderKind;
      /** Of "TOO_MANY_ON_ASSET": the filled buys among the orders that take up
       *  the room, oldest first. Whether they are still held is asked of the
       *  wallet next (service.ts). */
      held?: readonly OrderRecord[];
    };

/**
 * What a move must also be true of, beyond the status it starts from. Every
 * field here is compared IN THE WRITE ITSELF, against the row as it is then:
 * a decision made on an older copy of the order loses to whatever changed it
 * since, and is told so.
 */
export interface MoveGuard {
  /** Only this account's order. */
  userId?: string;
  /** Only while this is the fill in flight. */
  claimId?: string;
  /** For a `trigger`: only while the first sighting the decision confirmed is
   *  still the one on the order. (Another look may have dropped it, or made
   *  the order ready and let it go back, in between.) */
  pendingSince?: number | null;
  /** For a `trigger` or a `rearm`: only while the order has become ready as
   *  many times as the decision saw. (A slow look that read an old price must
   *  not send back an order that another look has since made ready again.) */
  triggerCount?: number;
  /** For a `claim`: only while no slide has been made of the order since the
   *  decision read it. (One made and let go in between may have left a trade
   *  that nobody has looked for.) */
  fillAttempts?: number;
  /** For a `hand-back`: only while its owner was last told what the decision
   *  saw (null: never). Two looks at once ring once. */
  notifiedAt?: number | null;
  /** For a `rearm` or a `hand-back`, which may say who fills it from now on: only
   *  while that is whom the decision saw. (Its owner may have turned that off in
   *  between, and what they said stands.) */
  executor?: ExecutorId;
  /** For a `claim`: only while the warning on the order is the one the
   *  decision saw. (A slide taken back and let go in between is not a new one,
   *  and can leave a warning that nobody has read.) */
  attention?: OrderAttention | null;
  /** For a `release`, a `fail`, or a `fill` by a trade the SERVER found: only
   *  while the browser has said no more of this slide than the decision saw
   *  (null: it had said nothing). A report that arrives while the decision is
   *  being made wins. */
  reportedAt?: number | null;
}

export type MoveOutcome =
  | {
      ok: true;
      order: OrderRecord;
      /** For a `fill`, and a `release`: the orders cancelled with it, in the
       *  same transaction: the linked one, the asset's own take profit and stop,
       *  and the exits of a buy that is over. Empty otherwise. */
      cancelledPartners: OrderRecord[];
      /** For the `fill` of a limit buy: the exits it carried, now orders of
       *  their own, kept in the same transaction. Empty otherwise. */
      startedExits: OrderRecord[];
      /** For a move that rings (machine.ts `moveRings`): the bell row written
       *  with it, in the same transaction. Null otherwise. */
      notificationId: string | null;
    }
  /** The order was not where the move starts from (or the guard did not
   *  hold): someone else moved it first. `current` is the order as it is
   *  now, or null when there is no such order for this guard.
   *  `tradeUsed`: a `fill` was refused because ANOTHER order is already
   *  filled by this trade. One trade proves one order. */
  | { ok: false; current: OrderRecord | null; tradeUsed?: true };

export type PutAwayOutcome =
  /** `cancelledExits`: its exits that were cancelled with it. */
  | { ok: true; order: OrderRecord; cancelledExits: OrderRecord[] }
  /** Not a limit buy that was ever held (exits.ts `wasBought`). `current`: the
   *  order as it is, or null when this account has no such order. */
  | { ok: false; current: OrderRecord | null };

export interface ListFilter {
  /** Only this deployment's networks (and every stock). */
  scope: NetworkScope;
  asset?: OrderAsset;
  statuses?: readonly OrderStatus[];
  /** Only the limit buys that have filled and are still held (exits.ts
   *  `isHeld`). */
  held?: true;
  /** The latest to have ENDED first, whenever it was placed (one that has not
   *  ended comes after them all). Without it, the latest to have been placed. */
  latest?: "ended";
  limit: number;
}

export interface OrderStore {
  get(id: string): Promise<OrderRecord | null>;
  /** The order a key has already placed, if any (`${userId}:${key}`). */
  getByKey(idempotencyKey: string): Promise<OrderRecord | null>;
  /** One account's orders, newest first (`latest`). */
  listForUser(userId: string, filter: ListFilter): Promise<OrderRecord[]>;
  /** The orders this deployment's watcher is responsible for (open,
   *  triggered, filling; of this network only), in the order of their ids,
   *  `limit` at a time: `afterId` is the last id of the page before. A look
   *  walks every page, so every live order is looked at in every look. */
  listLive(limit: number, scope: NetworkScope, afterId?: string | null): Promise<OrderRecord[]>;

  /**
   * Place an order. ONE transaction under one lock per account, so that two
   * placements at once cannot both pass a cap, both become "the" take profit,
   * or both be the first use of a key. Inside it, in this order:
   *   1. a key already used returns its order (`replayed`), writing nothing;
   *   2. the one it will replace is found: for a take profit or a stop loss
   *      the live one of its kind on this asset, and for a limit order the
   *      live limit order here, a buy or a sell, that is named (`replaces`).
   *      One that is
   *      mid-fill refuses the placement, and so does one that was when it was
   *      looked at (`sliding`). So does a limit order that is named and has
   *      FILLED since; and, for a take profit or a stop, a named order that has
   *      ended, where one of the account's has sold everything since that one
   *      was placed, and no buy outlives that sale ("ALREADY_FILLED"; a named
   *      limit sell answers for itself alone). That one is said first; then
   *      that its owner has asked for something else SINCE this one was asked
   *      for (rules.ts `askedAgain`, `changedSince`: "CHANGED_SINCE"); and then
   *      nothing more is done where the store was only asked (`askOnly`).
   *      "This asset" is the chain, the address AND the network (evmChainId,
   *      cluster): the same address on another network is another asset. An
   *      exit that a limit buy carried (`parentId`) is that buy's own: it is
   *      not replaced here, nor paired in 4;
   *   3. the caps are counted, less the one about to be replaced (a
   *      replacement adds nothing): the account's over its LIVE orders of
   *      `scope`, and then, for a limit order that takes no other's place, the
   *      asset's over the limit orders there that are live and the limit buys
   *      that have filled and are held. Nothing more is done where the money is
   *      not there (`short`), nor where its wallet's book has changed since it
   *      was read (`coin`). Then the one that is replaced is cancelled
   *      (`replaced`), and the book is kept;
   *   4. a take profit and a stop loss on one asset share a link, so that one
   *      filling cancels the other;
   *   5. the order and its "placed" history line are written.
   * An order with a `parentId` is never placed: a fill keeps those (`move`),
   * and one handed in here is thrown back.
   */
  place(args: PlaceArgs): Promise<PlaceOutcome>;

  /**
   * Make one move (machine.ts). A compare-and-set on the order's status and
   * the guard, with its history line, in one transaction. Also, in that same
   * transaction: a move that rings (machine.ts `moveRings`) writes the
   * owner's bell row; and a `fill`
   *   • cancels every other live order that shares the order's link (but for
   *     one placed after this one's slide was over: a trade that turns up
   *     hours later says nothing about a stop set since);
   *   • of a LIMIT BUY, keeps the exits it carried as orders of their own
   *     (exits.ts `exitsOf`), linked to each other. No cap refuses them;
   *   • of an EXIT, ends the buy that carried it; and of a sell that left
   *     nothing (`soldAll`), ends every buy of the account still held on this
   *     asset that filled before that sale was made, and cancels the asset's
   *     own take profit and stop if they were placed before it and no buy
   *     outlives it (exits.ts `overWith`, `outlives`). A buy that ends is put
   *     away as `putAway` does it.
   * That buy may be one that is still being made, and then it is not known yet
   * whether it does. So the fill or the release of a buy, and the fill of a sell
   * that left nothing, ask once more about the sales that were written since
   * that slide began (exits.ts `salesToAskAgain`), and cancel the two then.
   * And a `release` ends the order where there is nothing left for it to do
   * (machine.ts `endsWithSlide`): `order` is then cancelled or expired, and no
   * bell row was written. A partner counts as filled when it filled after this
   * order was placed, and so does a sale that left this one nothing and was
   * written during its slide (exits.ts `overMeanwhile`).
   *
   * Those two and a `cancel` wait behind the account's lock, as a placement
   * does: none of them comes between what another reads and what it writes.
   *
   * A `fill` writes the trade that proves it, and no two orders may hold one
   * trade. A fill whose trade another order already holds is not made: the
   * answer is `{ ok: false, tradeUsed: true }`, and nothing is written.
   */
  move(id: string, input: MoveInput, now: number, guard?: MoveGuard): Promise<MoveOutcome>;

  /**
   * Put a filled limit buy away: it is no longer shown as a trade that is held
   * (`putAwayAt`), and the exits it started end with it. One transaction,
   * behind the account's lock. An exit that waits or is ready is cancelled
   * ("partner-filled"). ONE THAT IS MID-SLIDE IS LEFT TO FINISH, because its
   * trade may be on its way, and is given an end date of now: if that slide
   * comes to nothing the order ends then, and is never left armed with its
   * buy gone. Putting away what is put away already is ok, and writes nothing.
   */
  putAway(id: string, userId: string, now: number): Promise<PutAwayOutcome>;

  /** Start the count on an open order (the first sighting of its level).
   *  False when the order was no longer open, or has been judged against a
   *  reading newer than this sighting since (`lastPriceAt` after `since`): a
   *  slow look's old sighting must not be laid over what a newer one saw. */
  setPending(id: string, since: number, priceUsd: number, now: number): Promise<boolean>;
  /** Drop the count on these open orders, on a reading taken at `observedAt`
   *  that showed the price away from the level. A count started by a NEWER
   *  sighting is kept: this reading is older than what it would undo. */
  clearPending(ids: readonly string[], now: number, observedAt: number): Promise<void>;
  /** Record that these orders were looked at, and against which fresh price
   *  (null: looked at with no usable price, so the older price stays). An
   *  order already judged against a NEWER reading is left as it is. Named with
   *  others, only an order that waits or is ready is stamped: one mid-fill is
   *  another transaction's, and waiting for it while holding the others' rows
   *  could lock the two of them out of each other. */
  stampChecked(
    ids: readonly string[],
    now: number,
    price: { priceUsd: number; observedAt: number } | null
  ): Promise<void>;

  /** The stock of this order has split: keep its figures in the new shares
   *  (evaluate.ts `splitInto`), with the reading that showed it, as the last
   *  one the order was judged against. The count of sightings starts again,
   *  and the order's history has a line of it. One write, and only on an order
   *  that waits or is ready, is still in `was` shares to the token, and has not
   *  been judged against a newer reading. The order as it is then; null when
   *  it was not so any more. */
  putInShares(
    id: string,
    was: number,
    next: InShares,
    price: { priceUsd: number; observedAt: number },
    now: number
  ): Promise<OrderRecord | null>;

  /** Record that the trade of this order's last slide, which was let go, has
   *  just been looked for (`fillSearchedAt`). Only an order that waits or is
   *  ready is marked: one that moved meanwhile has its own story. `nothing`: and that
   *  this slide of it (`fillAttempts`) is known now to have traded nothing, which
   *  ends its `attention`, unless there has been another since. */
  stampSearched(id: string, now: number, nothing?: number): Promise<void>;

  /**
   * Keep what the browser said of the slide in flight: that a trade went out
   * (`fillReportedAt`), and the name it gave for it, if any
   * (`fillReportedRef`; a report with no name leaves a name kept earlier).
   * A CLAIM, not a proof: it holds nothing, and it is never refused for being
   * another order's. False when this is no longer the fill in flight.
   *
   * `unsent`: the trade is Sigma's own and has not gone out yet (hand/hand.ts):
   * false as well where the order's end has come, which is how an exit ends whose
   * buy its owner has just put away, and where it does not fill by itself any
   * more, which is what turning that off does.
   */
  keepReport(id: string, claimId: string, ref: string | null, now: number, unsent?: boolean): Promise<boolean>;

  /**
   * These orders of this account's are filled by `to` from now on, of those
   * that are live and that `from` fills. Not a move: nothing has become of them.
   * A permission makes orders its own with this, and hands them back
   * (permit/service.ts). Each gets a history line. How many there were.
   */
  handTo(userId: string, ids: readonly string[], from: ExecutorId, to: ExecutorId, now: number): Promise<number>;

  // ── What the coin in a wallet is for (book.ts) ──

  /** The book of one wallet: the first page of one that nobody has written in is
   *  turn 0, with nothing in it. */
  readBook(place: CoinPlace, now: number): Promise<CoinBook>;
  /** ... and all that an account has in this scope. */
  listBooks(userId: string, scope: NetworkScope, now: number): Promise<{ place: CoinPlace; book: CoinBook }[]>;
  /** This account's orders of `scope` that are over and may have left some of their
   *  chain's coin, and are not in the book yet (`bookedAt`): the buys that some was
   *  swapped for, and the sales that Sigma made. The ones that ended first come first. */
  listUnbooked(userId: string, scope: NetworkScope, limit: number): Promise<OrderRecord[]>;
  /** Write in it, behind the account's lock: all of it, or nothing where anything has
   *  been written there since (`turn`). Answers with the swap that begins, if one does;
   *  false where nothing was written. */
  keepBook(place: CoinPlace, change: BookChange, now: number): Promise<CoinSwap | null | false>;
  /** What came of these swaps of the account's (book.ts `endedAs`). One that is not its
   *  own, or that is known already, changes nothing. */
  endSwaps(userId: string, ends: readonly { key: string; units: bigint }[], now: number): Promise<void>;

  /** A history line that is not a move (the browser's report). */
  note(id: string, type: OrderEventType, detail: string | null, now: number): Promise<void>;

  /** The order of this account's, of that kind and on that asset, that has this
   *  line in its history and has sold all there was. Null: there is none. */
  soldAllSince(userId: string, of: OrderAsset & { kind: OrderKind }, detail: string): Promise<string | null>;
}

/** One wallet, on one network, for one account's orders. */
export interface CoinPlace {
  userId: string;
  chain: string;
  /** The Solana cluster, or the Robinhood network's number. */
  network: string;
  wallet: string;
}

/** A swap between an owner's dollars and their chain's coin, that their page was asked
 *  to make. */
export interface CoinSwap {
  /** What the app knows it by. */
  key: string;
  /** Out of the coin and into dollars. */
  back: boolean;
  /** How much of the coin: what was missing, or what goes. */
  units: bigint;
  /** Of one into the coin: how much of it the order needed then, all in all, and the
   *  placement that asked. */
  needs: bigint | null;
  askKey: string | null;
  begunAt: number;
  /** When it was told what came of it, and how much of the coin came in, or went. */
  endedAt: number | null;
  moved: bigint | null;
}

export interface CoinBook {
  /** Goes up with everything that is written here, and with every buy that is placed
   *  on this wallet: what was worked out from an older one is not written. */
  turn: number;
  /** Of what was made of dollars, or brought in by a sale of Sigma's: what no order
   *  has, and is not on its way back. It is less than nothing while an order has some of a
   *  swap of which nobody has said yet what came of it (funds.ts `canPay`). As soon as
   *  somebody has, the two come out even; or the latest of the orders that wait have so much
   *  less (book.ts `countCoin`). */
  rest: bigint;
  /** The swaps of which nobody has said yet what came of them, and the ones of the last
   *  minutes of which it is known. The first to begin comes first. */
  swaps: readonly CoinSwap[];
}

export interface BookChange {
  /** As it was read. */
  turn: number;
  rest: bigint;
  /** The orders that are over whose leavings are in that now. */
  booked: readonly string[];
  /** The ones that have less of dollars than was counted for them, with what they have of it
   *  (`OrderRecord.swappedRaw`): they wait, or may have traded without anybody knowing it. */
  lowered?: readonly { id: string; swappedRaw: bigint }[];
  begins?: Pick<CoinSwap, "back" | "units" | "needs" | "askKey">;
}

// ─────────────────────────── assets ───────────────────────────

/** What the server knows an asset to be, read when an order is placed. */
export type ResolvedAsset =
  | {
      kind: "launch";
      chain: "solana" | "robinhood";
      address: string;
      evmChainId: number | null;
      cluster: string | null;
      /** The launch's ticker. */
      label: string;
      /** The launch's own state. Only "live" and "graduated" trade. */
      state: "pending" | "live" | "graduated" | "failed";
      /** Paired against another token instead of SOL or ETH. */
      paired: boolean;
      /** May the account asking buy it where it trades now? False only on a
       *  curve that sells to a list of buyers, to an account not on it. */
      mayBuy: boolean;
    }
  | {
      kind: "stock";
      chain: "solana" | "base" | "robinhood";
      address: string;
      evmChainId: null;
      cluster: null;
      /** The stock's symbol. */
      label: string;
      /** Can it be bought from Sigma here? False where this deployment moves
       *  no money on its chain (a test network): the buy would be refused. */
      mayBuy: boolean;
    }
  /** A real address that is neither a Sigma launch nor a registry stock. */
  | { kind: "outside"; chain: string; address: string }
  /** A Robinhood launch recorded on the other network. */
  | { kind: "wrong-network"; chain: "robinhood"; address: string };

export interface AssetResolver {
  /** The asset in its stored form (an EVM address lower-cased, a `chain:`
   *  prefix refused), or null when the pair is not a chain and an address. */
  normalize(asset: OrderAsset): OrderAsset | null;
  /** What this asset is, to this account. Throws when the database cannot be
   *  read. */
  resolve(asset: OrderAsset, userId: string): Promise<ResolvedAsset>;
}

// ─────────────────────────── prices ───────────────────────────

/** What a price read needs to know of an asset; an order carries all of it. */
export interface PricedAsset {
  assetKind: OrderAssetKind;
  chain: string;
  evmChainId: number | null;
  cluster: string | null;
  address: string;
}

export interface PriceReader {
  /** One read per asset, keyed by assetKey. NEVER throws: an asset that
   *  could not be priced is in the map with the reason. `fresh`: the caller is
   *  about to act on the figure, so no kept answer is served. */
  read(assets: readonly PricedAsset[], opts?: { fresh?: boolean }): Promise<Map<string, PriceRead>>;
  /** How many shares one token of this stock stands for, by the TOKEN's own
   *  word: read from its chain, and not what this process or another remembers
   *  of it. Null where it cannot be read, and for what is not a stock. NEVER
   *  throws. */
  sharesPerToken(asset: PricedAsset): Promise<number | null>;
}

// ─────────────────────────── what a wallet has ───────────────────────────

/** What there is to buy an asset with, or to sell of it, in one reading. */
export interface Purse {
  /** When that was so, by the chain's own clock (a stock's balance: by the
   *  server's), and never later than it was asked for. A node can be a little
   *  behind, and then a trade that is known already is not in it. */
  at: number;
  /** A launch is paid for out of its owner's wallet, in its chain's own coin. */
  coin: CoinHeld | null;
  /** A stock out of the account's balance, in dollars. */
  balance: { usd: number } | null;
  /** Whole tokens of the asset that the wallet holds. Null where the trade is a
   *  buy: then nobody asked. */
  tokens: number | null;
}

/** So much of its chain's coin in a wallet, in base units. */
export interface CoinHeld {
  units: bigint;
  /** What one of it is worth, in dollars. */
  usd: number;
  /** How much of it stays behind for the network fee of the trade. The operator's to
   *  set, and 0 where Sigma pays it (server/switches.ts). */
  keep: bigint;
}

export interface PurseReader {
  /** Read now, and never an answer that was kept. `wallet`: the one that trades,
   *  null for a stock. Null where any of it could not be read. NEVER throws. */
  read(userId: string, asset: PricedAsset, wallet: string | null, side: OrderSide): Promise<Purse | null>;
  /** ... of a wallet's coin alone. `keep`: what stays of it as the rest goes back. */
  coin(chain: string, wallet: string): Promise<(CoinHeld & { at: number }) | null>;
  /** An account's balance once more, where it is too little: what earlier trades of theirs
   *  have reserved and never spent is in it by then. Null as above. NEVER throws. */
  freed(userId: string): Promise<Purse["balance"]>;
  /** What the trade of one limit buy costs its owner's wallet beside what it pays, in base
   *  units of its chain's coin: as much of it is kept there for each that waits. 0 where
   *  Sigma pays for every one. */
  each(chain: string): bigint;
}

// ─────────────────────────── proof of a fill ───────────────────────────

export interface EvidenceOrder {
  id: string;
  userId: string;
  assetKind: OrderAssetKind;
  chain: string;
  evmChainId: number | null;
  cluster: string | null;
  address: string;
  side: OrderSide;
  /** When the slide was accepted. A trade from before it is not its trade. */
  fillStartedAt: number;
  /** The last moment the slide's own trade can have been made. For a SEARCH
   *  only: nobody named the trade, and one the owner makes by hand long after
   *  the slide must not be taken for it. A trade the browser named is held to
   *  no such moment. */
  notAfter?: number;
  /** The block that a SEARCH has to have got to, where one is known. A node short
   *  of it that lists nothing has said nothing. */
  reaches?: bigint;
  /** The one trade that its browser has named, for a SEARCH: it looks at that
   *  one and at nothing else that is listed there. */
  named?: string;
}

/** A trade a search has met, as far as is needed to say whose it is. */
export interface MetTrade {
  ref: string;
  /** Every name it goes by, where there are others. */
  names?: readonly string[];
  /** When it was MADE: the chain's own time for it, or when a stock buy was
   *  begun (a buy settles, and is proved, minutes later). */
  madeAt: number;
  size: TradeSize | null;
  /** The owner's wallet that made it, where its venue names one. */
  wallet?: string | null;
  /** It is still on its way and settles by itself. */
  settling?: true;
}

/**
 * Whose trade the service makes of it.
 *   take       this order's.
 *   theirs     another order's for certain: as if it were not there.
 *   unlikely   not taken: it is another size, it came from another wallet than
 *              the one this slide named, or it fits another of the owner's
 *              orders better. It could be this slide's all the same (a buy that
 *              finishes a curve is cut short), so where nothing is taken the
 *              order keeps a note of it (types.ts `OrderAttention`).
 *   unclear    it may well be this order's and that cannot be told yet:
 *              nothing is concluded while it stands there.
 */
export type TradeVerdict = "take" | "theirs" | "unlikely" | "unclear";

export type EvidenceResult =
  /** A trade by one of the owner's wallets, on this asset, on this side, made
   *  after the slide, that succeeded. */
  | {
      state: "confirmed";
      /** The trade's one name, by which an order holds it. */
      ref: string;
      /** Every name it goes by, where there are others: a stock buy is kept
       *  under its own record, and a browser names it by its transaction. */
      names?: readonly string[];
      at: number;
      /** When it was made, where that is not `at` (a stock buy is dated when
       *  it settled). */
      madeAt?: number;
      tokensRaw: bigint | null;
      quoteRaw: bigint | null;
      /** How much was traded, as far as the source can say. A trade found by
       *  a search fills an order only if this fits the order's size. */
      size?: TradeSize | null;
      /** The owner's wallet that made it, as its venue recorded it. Null (or
       *  left out) for a trade no wallet of theirs is named in, and for one
       *  that names more than one. */
      wallet?: string | null;
      /** From a search: an older trade could not be read or judged, or was not
       *  listed. That one may be the slide's own, so this one is not taken if
       *  another of the owner's orders has a claim on it. */
      pastDoubt?: true;
    }
  /** The trade exists and is not this order's fill (it failed, it is someone
   *  else's, it is another asset or side, or it is older than the slide).
   *  `traded`: a trade of this asset DID go through after the slide and could
   *  not be tied to a wallet on the owner's record (a wallet that is not
   *  linked yet). The order is ready again, with a note of it (types.ts
   *  `OrderAttention`).
   *  `block`: the one it is in, on Robinhood's chain. What the same account sent
   *  before it is in that block or in an earlier one. */
  | { state: "rejected"; why: string; traded?: boolean; block?: bigint }
  /** The source answered and has no such trade (yet). */
  | { state: "not-found" }
  /** Nothing can be concluded. Either the source could not be read, or it
   *  could and shows a trade since the slide that cannot be judged yet
   *  (listed and not shown, a stock buy still on its way, a sale whose size
   *  nobody could read): `maybe`. The two are not the same to a NEW slide: a
   *  source that is down holds nobody up, and nothing is traded on top of a
   *  trade that is there. */
  | {
      state: "unavailable";
      why: string;
      maybe?: true;
      /** The trade that cannot be judged, where its own record already says
       *  what it is of and how much. */
      met?: MetTrade;
      /** It settles by itself before long (a stock buy on its way). */
      settling?: true;
      /** The source itself did not answer: the chain's node, the database. (A
       *  node that is behind, and lists nothing, has not either.) So nothing at
       *  all has been learned, and it may be there again at any moment. Not said
       *  of one that answered with what cannot be judged. */
      unread?: true;
      /** It does answer, and has not got to the block that the search has to
       *  reach (`reaches`). Before long it has. */
      notReached?: true;
    };

export interface FillEvidence {
  /** Is `ref` this order's fill? Never throws. */
  check(order: EvidenceOrder, ref: string): Promise<EvidenceResult>;
  /**
   * With no trade named: is there one that is this slide's? Never throws. A
   * source that cannot search answers "not-found".
   *
   * `accept` is the service's own word on whose a trade is (by its size, its
   * time, and what the owner's other orders were told). The search goes
   * through the trades that would prove this order, oldest first, and answers
   * with the first one `accept` takes; one it does not take is passed over,
   * not answered with. (A small buy the owner made by hand seconds before
   * the slide would otherwise hide the slide's own trade for good.) When
   * nothing is taken the answer is "unavailable" if any of them could not be
   * read or is "unclear", a `traded` rejection if a trade went through that is
   * not on the owner's record or is "unlikely", and "not-found" otherwise.
   */
  discover(order: EvidenceOrder, accept?: (met: MetTrade) => Promise<TradeVerdict>): Promise<EvidenceResult>;
  /**
   * Would a trade that `wallet` signs be known for this order's? False only
   * where it is certain that it would not: the wallet is not on the owner's
   * record, so its trade could land, prove nothing, and leave the order on
   * offer for a second one. True where the wallet decides nothing (a stock's
   * buy has a record of its own) and where the record could not be read. Never
   * throws.
   */
  knowsWallet(order: Pick<EvidenceOrder, "userId" | "assetKind" | "chain">, wallet: string): Promise<boolean>;
}

// ─────────────────────────── the executor ───────────────────────────

/** What happens when an order's level is reached (executor.ts). */
export interface OrderExecutor {
  /** Who fills an order as it is placed. */
  readonly id: ExecutorId;
  /** Orders whose owner has allowed it fill by themselves just now. */
  readonly fillsWhileAway: boolean;
  /** What reaching the level writes together with the status change. */
  onTrigger(order: OrderRecord, now: number): { notify: boolean };
  /** After that write has been committed. Never throws. */
  afterTrigger(order: OrderRecord, notificationId: string | null): Promise<void>;
}

// ─────────────────────────── a second look at a stock's price ───────────────────────────

/**
 * Asked before an order for a stock becomes ready: do others that know what the stock
 * costs say the same? A stock's price here is one mark of one feed, and a wrong one
 * must not fill anybody's order. Asked once in a look for all of a stock's orders on
 * one side at one price, beside the rest of the look: nobody else's order waits for the
 * answer, but the look does not end without it. So it comes within a few seconds,
 * whatever happens.
 * Anything but `true` is no: those orders wait for the next look.
 */
export interface StockWitness {
  agrees(asset: PricedAsset, side: OrderSide, priceUsd: number): Promise<boolean>;
}

// ─────────────────────────── the switches ───────────────────────────

export interface OrderSwitches {
  /** New orders may be placed and ready ones filled. */
  placing: boolean;
  /** The watcher may evaluate orders. */
  watching: boolean;
}

// ─────────────────────────── everything the service needs ───────────────────────────

export interface OrderServiceDeps {
  store: OrderStore;
  assets: AssetResolver;
  prices: PriceReader;
  purses: PurseReader;
  evidence: FillEvidence;
  executor: OrderExecutor;
  /** What makes the trade of an order that fills by itself (hand/hand.ts). Left
   *  out: no order does. */
  hand?: HandDeps;
  /** Left out: a stock's orders go by its mark alone. */
  witness?: StockWitness;
  switches: () => OrderSwitches;
  scope: NetworkScope;
  now: () => number;
  /** A random token no one can guess (a fill's claim). */
  newToken: () => string;
  /** How many limit orders there may be to an asset, for a check that runs
   *  several side by side. Left out, as every route leaves it: the one number
   *  (constants.ts `MAX_LIMIT_ORDERS_PER_ASSET`). */
  limitsPerAsset?: number;
}
