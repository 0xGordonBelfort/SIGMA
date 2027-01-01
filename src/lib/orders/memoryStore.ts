// Spot orders: the store, kept in memory. It is what the checks run the whole
// service against (service.check.ts), and nothing else: no route is ever
// handed this one.
//
// ── IT IS THE REFERENCE FOR WHAT A STORE DOES ──
// The database store (server/prismaStore.ts) must answer every call the way
// this one does, because the checks can only prove the service against this
// one. So nothing here is a convenience: each method is the sentence written
// for it in ports.ts, every move is `movePatch` behind `MOVES[move].from`
// (machine.ts), and what the table itself refuses
// (prisma/sql/2026-12-23-spot-orders.sql) is refused here too, the way the
// database refuses it, by failing the call:
//   • one trade proves one order: a second order can never keep, or be filled
//     by, a trade another order already names (the unique index on the trade);
//   • one live take profit and one live stop loss per account per asset (the
//     exits a limit buy carried are that buy's own, and beside them);
//   • a history line can only be written for an order that exists;
//   • an order whose figures the table's own checks would turn away (a level
//     that is not over zero, a size that does not fit its kind, an exit on
//     anything but a limit buy) is not kept.
//
// Where ports.ts leaves a choice open, the two stores made the same one, and
// each is said at its line: the account's cap is asked before the asset's; a
// look is recorded on live orders only; with no Robinhood network here a
// Robinhood order is nobody's; a proof with no usable time is kept with the
// time it was found.
//
// ── WHAT "ONE TRANSACTION" MEANS HERE ──
// Each method reads and writes in one synchronous stretch, with no await
// inside it, so nothing can come between a compare and its set. That is the
// whole of what a transaction and a row lock give the database store, and it
// is why a race in the checks (two slides at once, a cancel against a slide)
// ends here exactly as it must end there: one wins, the other is told.
//
// What a call returns is a COPY, frozen. A caller that kept an order from
// before a move still holds the order as it was, as a caller of the database
// does, and a caller that tried to change one in place would throw.
//
// No clock and no timer: time is always the `now` a call is given.

import { endedAs, networkIn, swapsSince, toBook } from "./book";
import { splitLine } from "./evaluate";
import { exitKey, exitsOf, goneWith, isHeld, outlives, overMeanwhile, overWith, salesToAskAgain, wasBought, type ExitKind } from "./exits";
import { MOVE_EVENT, canMove, endsWithSlide, isLate, movePatch, moveRings, placedAfterSlide, type MoveInput, type MoveName, type OrderEventType } from "./machine";
import type {
  BookChange,
  CoinBook,
  CoinPlace,
  CoinSwap,
  ListFilter,
  MoveGuard,
  MoveOutcome,
  NetworkScope,
  NewOrder,
  OrderStore,
  PlaceArgs,
  PlaceOutcome,
  PutAwayOutcome,
} from "./ports";
import { askedAgain, changedSince } from "./rules";
import { ONE_PER_ASSET, isLive, placeOf, type OrderRecord } from "./types";

/** One line of an order's history, as the checks read it. */
export interface MemoryEvent {
  orderId: string;
  type: OrderEventType;
  detail: string | null;
  at: number;
  /** The price the line was written at, where the move had one. */
  priceUsd: number | null;
  /** The bell row written with this line, if it wrote one. */
  notificationId: string | null;
  /** The move this line records. Null for a line that is not a move: the
   *  placement, and anything written through `note`. The service writes a
   *  "released" note next to a release's own line, so the name alone cannot
   *  tell the two apart. */
  move: MoveName | null;
}

/** One bell row: the owner was told an order is ready, or that a fill of it
 *  could not be confirmed. */
export interface MemoryNotification {
  id: string;
  userId: string;
  orderId: string;
  at: number;
}

export type MemoryMethod = keyof OrderStore;

export interface MemoryOrderStore extends OrderStore {
  /** Every order, in the order they were placed. Copies. */
  all(): OrderRecord[];
  /** Every swap of a wallet's coin, oldest first. Copies. */
  swapsOf(wallet: string): CoinSwap[];
  /** Every history line, oldest first. */
  readonly events: readonly MemoryEvent[];
  /** Every bell row, oldest first. */
  readonly notifications: readonly MemoryNotification[];
  /**
   * Make the next call of `method` fail before it writes anything, as a
   * database that dropped the statement would. With `orderId`, only a call
   * that names that order fails (one in a list of ids counts); with `times`,
   * that many calls fail. This is how a check proves that one order's failing
   * write does not stop the others.
   */
  failNext(method: MemoryMethod, opts?: { orderId?: string; times?: number }): void;
  /**
   * Run `fn` once, just before the next call of `method` does its work: what
   * another request did in between. The call then meets the order as `fn`
   * left it, which is how a check puts a cancel between a slide's read and
   * its claim without leaving it to timing.
   */
  beforeNext(method: MemoryMethod, fn: () => void | Promise<void>, opts?: { orderId?: string }): void;
  /** Failures and in-betweens that were armed and have not happened yet. A
   *  check that armed one and never reached it proved nothing. */
  armed(): number;
  /** Forget whatever was armed and has not happened, so that it cannot lie in
   *  wait for a later call it was never meant for. */
  disarm(): void;
}

/** Is this order one this deployment's networks own? A stock always is. A
 *  Robinhood order only on this Robinhood network, a Solana launch only on
 *  this cluster; an order on any other chain belongs to nobody here. With no
 *  Robinhood network here at all, a Robinhood order is nobody's, even one
 *  whose own network was never recorded: "none" is not a network two rows can
 *  share. */
function inScope(o: OrderRecord, scope: NetworkScope): boolean {
  if (o.assetKind === "stock") return true;
  if (o.chain === "robinhood") return scope.evmChainId !== null && o.evmChainId === scope.evmChainId;
  if (o.chain === "solana") return o.cluster === scope.cluster;
  return false;
}

/** How many a list may hand back: a whole number, never under zero, and
 *  nothing at all for a limit that is not a number. */
function takeOf(limit: number): number {
  return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
}

/** A time a column could keep. */
function isTime(ms: unknown): ms is number {
  // To the end of the year 9999, as the column's own test has it.
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 && ms <= 253_402_300_799_999;
}

/**
 * What the table's own checks turn away, turned away here the same way: by
 * throwing, before anything is read or written. The service never sends such
 * an order (rules.ts bounds every figure first); this is what stands behind
 * that, so a caller that skipped the rules meets the same wall on both stores.
 */
function refuseUnkeepable(n: NewOrder): void {
  const positive = (v: number | null): v is number => v !== null && Number.isFinite(v) && v > 0;
  const share = (v: number | null) => positive(v) && v <= 100;
  // Tokens are the size of an exit that a limit buy carried, and of nothing
  // else; that exit has no other size.
  const carried = n.parentId !== null;
  const sized =
    n.kind === "limit-buy"
      ? positive(n.sizeUsd) && n.sizePct === null && n.sizeTokens === null && !carried
      : n.kind === "limit-sell"
        ? (n.sizeUsd === null) !== (n.sizePct === null) &&
          (n.sizeUsd === null ? share(n.sizePct) : positive(n.sizeUsd)) &&
          n.sizeTokens === null &&
          !carried
        : n.sizeUsd === null &&
          (carried ? n.sizePct === null && positive(n.sizeTokens) : share(n.sizePct) && n.sizeTokens === null);
  const exits =
    (n.tpPct === null || (n.kind === "limit-buy" && positive(n.tpPct))) &&
    (n.slPct === null || (n.kind === "limit-buy" && n.slPct > -100 && n.slPct < 0));
  if (!positive(n.levelUsd)) throw new Error(`memory store: a level of ${String(n.levelUsd)} cannot be kept`);
  if (!sized) throw new Error(`memory store: a ${n.kind} cannot be kept with that size`);
  if (!exits) throw new Error(`memory store: a ${n.kind} cannot be kept with those exits`);
  const buys = n.kind === "limit-buy";
  const setAside = n.payMostRaw === null ? n.swappedRaw === null && !(buys && n.assetKind === "launch") : buys && n.payMostRaw > 0n && (n.swappedRaw === null || (n.swappedRaw > 0n && n.swappedRaw <= n.payMostRaw));
  if (!setAside) throw new Error(`memory store: a ${n.kind} cannot be kept with that much set aside`);
  if (!positive(n.placedPriceUsd)) throw new Error(`memory store: an order is placed against a price, and ${String(n.placedPriceUsd)} is not one`);
  if (n.assetKind === "stock" ? !positive(n.sharesPerToken) : n.sharesPerToken !== null) {
    throw new Error("memory store: a stock's order says how many shares a token stands for, and no other does");
  }
  if (!isTime(n.placedPriceAt)) throw new Error("memory store: the price an order is placed against was read at some time");
  if (!isTime(n.askedAt)) throw new Error("memory store: an order was asked for at some time");
  if (!Number.isInteger(n.slippageBps) || n.slippageBps < 0) throw new Error("memory store: that slippage cannot be kept");
  // The table reads "no network" and a network of 0 (or of "") as one asset;
  // neither is a network, and a resolver that hands one over has a bug.
  if (n.evmChainId === 0 || n.cluster === "") throw new Error("memory store: an order's network is a real one or none at all");
}

/** "This asset" is the chain, the address AND the network: the same address
 *  on another network is another asset. */
function sameAsset(a: Pick<OrderRecord, "chain" | "address" | "evmChainId" | "cluster">, b: NewOrder | OrderRecord): boolean {
  return a.chain === b.chain && a.address === b.address && a.evmChainId === b.evmChainId && a.cluster === b.cluster;
}

/** What a history line says beyond its name. Never the claim: that token is
 *  the one thing only the slide's holder may know. */
function moveDetail(input: MoveInput): string | null {
  switch (input.type) {
    case "cancel":
    case "fail":
      return input.reason;
    case "fill":
    case "recover":
      return input.ref;
    case "release":
      return input.attention;
    case "hand-back":
      return `${input.executor}: ${input.why}`;
    case "trigger":
    case "rearm":
    case "claim":
    case "expire":
      return null;
  }
}

export function createMemoryOrderStore(): MemoryOrderStore {
  /** In the order they were placed; an order's place in it never changes. */
  const rows: OrderRecord[] = [];
  const byId = new Map<string, OrderRecord>();
  /** `${userId}:${key}` to the order it placed. */
  const byKey = new Map<string, string>();
  const events: MemoryEvent[] = [];
  const notifications: MemoryNotification[] = [];
  /** What is written of each wallet's coin, and of the swaps there. */
  const books = new Map<string, { place: CoinPlace; turn: number; rest: bigint; swaps: CoinSwap[] }>();
  let serial = 0;

  const failures: { method: MemoryMethod; orderId?: string; times: number }[] = [];
  const betweens: { method: MemoryMethod; orderId?: string; fn: () => void | Promise<void> }[] = [];

  const nextId = (prefix: string) => `${prefix}_${String((serial += 1)).padStart(4, "0")}`;
  const copy = (o: OrderRecord): OrderRecord => Object.freeze({ ...o });

  /**
   * The start of every call: first what another request did in between, then
   * the failure, if either was armed for this call. Both come BEFORE the
   * call's own read, so a failed call has written nothing and a call that
   * follows an in-between sees its result.
   */
  async function enter(method: MemoryMethod, names: readonly string[]): Promise<void> {
    const b = betweens.findIndex((x) => x.method === method && (x.orderId === undefined || names.includes(x.orderId)));
    if (b !== -1) {
      // Taken off the list before it runs: what it does may call this method.
      const [between] = betweens.splice(b, 1);
      await between.fn();
    }
    const f = failures.findIndex((x) => x.method === method && (x.orderId === undefined || names.includes(x.orderId)));
    if (f !== -1) {
      failures[f].times -= 1;
      if (failures[f].times <= 0) failures.splice(f, 1);
      throw new Error(`memory store: ${method} was made to fail`);
    }
  }

  /** Apply one move that was already found legal, with its history line. */
  function apply(o: OrderRecord, input: MoveInput, now: number, notificationId: string | null): void {
    Object.assign(o, movePatch(o, input, now));
    events.push({
      orderId: o.id,
      type: MOVE_EVENT[input.type],
      detail: moveDetail(input),
      at: now,
      priceUsd: input.type === "trigger" || input.type === "fill" ? input.priceUsd : null,
      notificationId,
      move: input.type,
    });
  }

  function holderOf(ref: string, exceptId: string): OrderRecord | undefined {
    return rows.find((o) => o.id !== exceptId && o.fillRef === ref);
  }

  /** Did this sale of everything leave its owner nothing at all, no buy of
   *  theirs outliving it? */
  function leftNone(sale: OrderRecord): boolean {
    return !rows.some((buy) => buy.userId === sale.userId && sameAsset(buy, sale) && outlives(buy, sale));
  }

  const placeKey = (p: CoinPlace) => [p.userId, p.chain, p.network, p.wallet].join(" ");

  function read(place: CoinPlace, now: number): CoinBook {
    const { turn, rest, swaps } = books.get(placeKey(place)) ?? { turn: 0, rest: 0n, swaps: [] };
    const known = swaps.filter((s) => s.endedAt === null || s.endedAt > swapsSince(now));
    return { turn, rest, swaps: known.map((s) => Object.freeze({ ...s })) };
  }

  /** Write in it, or nothing where it is not as it was read. */
  function keepIn(place: CoinPlace, change: BookChange, now: number): CoinSwap | null | false {
    const book = books.get(placeKey(place)) ?? { place: { ...place }, turn: 0, rest: 0n, swaps: [] };
    if (book.turn !== change.turn) return false;
    // (The table's own checks.)
    if (change.begins && change.begins.units <= 0n) throw new Error("memory store: a swap is of some of the coin");
    Object.assign(book, { turn: book.turn + 1, rest: change.rest });
    books.set(placeKey(place), book);
    for (const o of rows) {
      if (!change.booked.includes(o.id) || o.userId !== place.userId || isLive(o.status) || o.bookedAt !== null) continue;
      Object.assign(o, { bookedAt: now, updatedAt: now });
    }
    for (const { id, swappedRaw } of change.lowered ?? []) {
      const o = rows.find((o) => o.id === id && o.userId === place.userId);
      if (o) Object.assign(o, { swappedRaw: swappedRaw > 0n ? swappedRaw : null, updatedAt: now });
    }
    if (!change.begins) return null;
    const swap: CoinSwap = { key: nextId("swp"), ...change.begins, begunAt: now, endedAt: null, moved: null };
    book.swaps.push(swap);
    return Object.freeze({ ...swap });
  }

  /** Keep a new order, with its first history line. */
  function keep(n: NewOrder, idempotencyKey: string, linkId: string | null, now: number): OrderRecord {
    const order: OrderRecord = {
      id: nextId("ord"),
      userId: n.userId,
      assetKind: n.assetKind,
      chain: n.chain,
      evmChainId: n.evmChainId,
      cluster: n.cluster,
      address: n.address,
      label: n.label,
      kind: n.kind,
      levelUsd: n.levelUsd,
      sizeUsd: n.sizeUsd,
      sizePct: n.sizePct,
      sizeTokens: n.sizeTokens,
      tpPct: n.tpPct,
      slPct: n.slPct,
      parentId: n.parentId,
      slippageBps: n.slippageBps,
      wallet: n.wallet,
      payMostRaw: n.payMostRaw,
      swappedRaw: n.swappedRaw,
      placedPriceUsd: n.placedPriceUsd,
      sharesPerToken: n.sharesPerToken,
      status: "open",
      executor: n.executor,
      linkId,
      expiresAt: n.expiresAt,
      pendingSince: null,
      pendingPriceUsd: null,
      lastCheckedAt: null,
      lastPriceUsd: n.placedPriceUsd,
      lastPriceAt: n.placedPriceAt,
      triggeredAt: null,
      triggeredPriceUsd: null,
      triggerCount: 0,
      lastNotifiedAt: null,
      fillClaimId: null,
      fillWallet: null,
      fillTokens: null,
      fillStartedAt: null,
      fillEndedAt: null,
      fillAttempts: 0,
      fillReportedAt: null,
      fillReportedRef: null,
      fillSearchedAt: null,
      fillRef: null,
      attention: null,
      filledAt: null,
      filledPriceUsd: null,
      filledTokensRaw: null,
      filledQuoteRaw: null,
      filledTokens: null,
      filledUsd: null,
      filledWallet: null,
      soldAll: false,
      filledAway: false,
      putAwayAt: null,
      bookedAt: null,
      closedAt: null,
      closeReason: null,
      askedAt: n.askedAt,
      createdAt: now,
      updatedAt: now,
    };
    rows.push(order);
    byId.set(order.id, order);
    byKey.set(idempotencyKey, order.id);
    events.push({
      orderId: order.id,
      type: "placed",
      detail: null,
      at: now,
      priceUsd: n.placedPriceUsd,
      notificationId: null,
      move: null,
    });
    return order;
  }

  /** The exits a filled limit buy carried, now orders of their own. */
  function startExits(buyId: string, exits: readonly NewOrder[], now: number): OrderRecord[] {
    const linkId = exits.length > 1 ? nextId("lnk") : null;
    return exits.map((n) => keep(n, exitKey(buyId, n.kind as ExitKind), linkId, now));
  }

  /** Filled buys are over: they are put away, and the exits they started end
   *  with them (ports.ts `putAway`). Answers with the ones cancelled here. */
  function endBuys(buys: readonly OrderRecord[], now: number): OrderRecord[] {
    for (const buy of buys) {
      buy.putAwayAt = now;
      buy.updatedAt = now;
      events.push({ orderId: buy.id, type: "put-away", detail: null, at: now, priceUsd: null, notificationId: null, move: null });
    }
    const cancelled: OrderRecord[] = [];
    for (const exit of rows) {
      if (!buys.some((buy) => exit.parentId === buy.id && exit.userId === buy.userId)) continue;
      if (exit.status === "open" || exit.status === "triggered") {
        apply(exit, { type: "cancel", reason: "partner-filled" }, now, null);
        cancelled.push(copy(exit));
      } else if (exit.status === "filling") {
        exit.expiresAt = now;
        exit.updatedAt = now;
      }
    }
    return cancelled;
  }

  const store: MemoryOrderStore = {
    async get(id) {
      await enter("get", [id]);
      const o = byId.get(id);
      return o ? copy(o) : null;
    },

    async getByKey(idempotencyKey) {
      await enter("getByKey", []);
      const id = byKey.get(idempotencyKey);
      const o = id === undefined ? undefined : byId.get(id);
      return o ? copy(o) : null;
    },

    async listForUser(userId, filter: ListFilter) {
      await enter("listForUser", []);
      const { scope, asset, statuses, held, latest, limit } = filter;
      const endedAt = (o: OrderRecord) => (latest === "ended" ? (o.closedAt ?? -Infinity) : 0);
      return rows
        .map((o, placed) => ({ o, placed }))
        .filter(
          ({ o }) =>
            o.userId === userId &&
            inScope(o, scope) &&
            (!asset || (o.chain === asset.chain && o.address === asset.address)) &&
            (!statuses || statuses.includes(o.status)) &&
            (!held || isHeld(o))
        )
        // Newest first; two placed in the same millisecond, the later first.
        .sort((a, b) => {
          const [x, y] = [endedAt(a.o), endedAt(b.o)];
          return x !== y ? (x < y ? 1 : -1) : b.o.createdAt - a.o.createdAt || b.placed - a.placed;
        })
        .slice(0, takeOf(limit))
        .map(({ o }) => copy(o));
    },

    async listLive(limit, scope, afterId = null) {
      await enter("listLive", []);
      return rows
        .filter((o) => isLive(o.status) && inScope(o, scope) && (afterId === null || o.id > afterId))
        // By id, so that a walk over the pages meets every order once however
        // much is written between two of them.
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, takeOf(limit))
        .map(copy);
    },

    async place(args: PlaceArgs): Promise<PlaceOutcome> {
      await enter("place", []);
      const { order: n, idempotencyKey, replaces = [], sliding = [], askOnly = false, short = false, coin, caps, scope, now } = args;
      refuseUnkeepable(n);
      if (n.parentId !== null) throw new Error("memory store: a limit buy's own exit is kept by that buy's fill, and is never placed");

      // 1. A key already used returns its order and writes nothing, whatever
      //    else has changed since: a retry is the same order.
      const before = byKey.get(idempotencyKey);
      if (before !== undefined) {
        const placed = byId.get(before) as OrderRecord;
        // The key is made from the account, so this cannot happen. It is
        // asked because the other answer would be one account handed
        // another's order, and that is refused out loud, never answered.
        if (placed.userId !== n.userId) throw new Error("memory store: this key placed another account's order");
        return { ok: true, order: copy(placed), replayed: true, replaced: null };
      }

      const live = rows.filter((o) => o.userId === n.userId && isLive(o.status));
      const here = live.filter((o) => sameAsset(o, n));
      // The asset's own take profit and stop: an exit a limit buy carried is
      // that buy's, and is neither replaced nor paired here.
      const own = here.filter((o) => o.parentId === null);

      // 2. A take profit or a stop loss takes the place of the live one of
      //    its kind on this asset, and a limit order that of the one it names,
      //    a buy or a sell.
      //    A limit order that has filled since it was looked at is not
      //    replaced. Neither is a take profit or a stop placed where the one
      //    that is named has ended and one of the account's orders has sold
      //    everything since that one was placed: itself, the one that took its
      //    place, the other of the pair, or any other; unless a buy outlives
      //    that sale. (Or as it ended: a sale is dated from before its proof was
      //    looked for. And a limit sell says so of itself alone: a sale of
      //    everything leaves it standing.) And one that is mid-fill cannot be
      //    taken down (its trade may be on its way), nor one that was when it was
      //    looked at. Then the new one is refused, and nothing has been
      //    written.
      const onePer = ONE_PER_ASSET[n.kind];
      for (const o of rows.filter((r) => replaces.includes(r.id) && r.userId === n.userId && !isLive(r.status))) {
        if (!onePer) {
          if (o.status === "filled") return { ok: false, code: "ALREADY_FILLED" };
          continue;
        }
        const since = (p: OrderRecord) => ONE_PER_ASSET[o.kind] && p.closedAt !== null && (p.closedAt > o.createdAt || (o.closedAt !== null && p.closedAt >= o.closedAt));
        const by = rows.find((p) => p.userId === n.userId && sameAsset(p, n) && p.status === "filled" && p.soldAll && (p.id === o.id || since(p)) && leftNone(p));
        if (by) return { ok: false, code: "ALREADY_FILLED", by: by.kind };
      }
      // (And what its owner has asked for since this one is the later word.)
      const again = onePer
        ? rows.some((r) => r.userId === n.userId && sameAsset(r, n) && r.kind === n.kind && r.parentId === null && askedAgain(n, r))
        : rows.some((r) => r.userId === n.userId && replaces.includes(r.id) && changedSince(n, r));
      if (again) return { ok: false, code: "CHANGED_SINCE" };
      if (askOnly) return { ok: false, code: "BUSY" };
      const standing = own.filter((o) => placeOf(o.kind) === placeOf(n.kind) && (onePer || replaces.includes(o.id)));
      if (standing.some((o) => o.status === "filling" || sliding.includes(o.id))) return { ok: false, code: "FILL_IN_PROGRESS" };

      // 3. The caps, over the LIVE orders the account's own lists show it
      //    (this scope's), less the one about to be replaced: a replacement
      //    adds nothing. The account's cap is asked first, so an account over
      //    both is told about the one that cancelling on this asset alone
      //    might not mend. Only then is the old one taken down.
      const counts = (o: OrderRecord) => inScope(o, scope) && !standing.includes(o);
      if (live.filter(counts).length >= caps.perUser) return { ok: false, code: "TOO_MANY_ORDERS" };
      //    Then the asset's, over the limit orders here and the limit buys that
      //    have filled and are held. (One that takes another's place adds none,
      //    whatever a fill that came late has left there.)
      if (!onePer && standing.length === 0) {
        const limits = here.filter((o) => !ONE_PER_ASSET[o.kind]).length;
        const held = rows.filter((o) => o.userId === n.userId && sameAsset(o, n) && isHeld(o));
        if (limits + held.length >= caps.limitsPerAsset) {
          return { ok: false, code: "TOO_MANY_ON_ASSET", ...(limits < caps.limitsPerAsset ? { held: held.map(copy) } : {}) };
        }
      }
      if (short) return { ok: false, code: "BUSY" };
      if (coin && (books.get(placeKey(coin.place))?.turn ?? 0) !== coin.change.turn) return { ok: false, code: "BALANCE_UNAVAILABLE" };
      for (const old of standing) apply(old, { type: "cancel", reason: "replaced" }, now, null);
      const replaced = standing.length > 0 ? copy(standing[standing.length - 1]) : null;
      if (coin) keepIn(coin.place, coin.change, now);

      // 4. A take profit and a stop loss on one asset share a link. The live
      //    partner's link is the one kept (so a second take profit still
      //    cancels with the stop the first was paired with); a partner that
      //    has none yet is given the new one too.
      let linkId: string | null = null;
      if (ONE_PER_ASSET[n.kind]) {
        const partner = own.find((o) => ONE_PER_ASSET[o.kind] && o.kind !== n.kind);
        if (partner) {
          if (partner.linkId === null) {
            partner.linkId = nextId("lnk");
            partner.updatedAt = now;
          }
          linkId = partner.linkId;
        }
      }

      // 5. The order and its first history line.
      const order = keep(n, idempotencyKey, linkId, now);
      return { ok: true, order: copy(order), replayed: false, replaced };
    },

    async move(id, input: MoveInput, now, guard: MoveGuard = {}): Promise<MoveOutcome> {
      await enter("move", [id]);
      const o = byId.get(id);
      // Someone else's order is no order at all: the same answer as an id
      // that does not exist, so a caller can learn nothing from the difference.
      if (!o || (guard.userId !== undefined && o.userId !== guard.userId)) return { ok: false, current: null };
      // Not where the move starts from, or no longer the fill in flight:
      // someone moved it first. The owner is shown where it stands now.
      if (!canMove(o.status, input.type, isLate(input))) return { ok: false, current: copy(o) };
      if (guard.claimId !== undefined && o.fillClaimId !== guard.claimId) return { ok: false, current: copy(o) };
      // Decided on an older copy of the order: whatever changed it wins.
      if (guard.pendingSince !== undefined && o.pendingSince !== guard.pendingSince) return { ok: false, current: copy(o) };
      if (guard.triggerCount !== undefined && o.triggerCount !== guard.triggerCount) return { ok: false, current: copy(o) };
      if (guard.fillAttempts !== undefined && o.fillAttempts !== guard.fillAttempts) return { ok: false, current: copy(o) };
      if (guard.attention !== undefined && o.attention !== guard.attention) return { ok: false, current: copy(o) };
      if (guard.notifiedAt !== undefined && o.lastNotifiedAt !== guard.notifiedAt) return { ok: false, current: copy(o) };
      if (guard.executor !== undefined && o.executor !== guard.executor) return { ok: false, current: copy(o) };
      if (guard.reportedAt !== undefined && o.fillReportedAt !== guard.reportedAt) return { ok: false, current: copy(o) };

      // One trade proves one order. Only a filled order holds a trade, so
      // this asks: is another order already filled by it?
      // The table refuses it too (a filled order has its proof).
      if (input.type === "fill" && input.ref === "") throw new Error("memory store: a trade with no name fills nothing");
      if (input.type === "fill" && holderOf(input.ref, o.id)) {
        return { ok: false, current: copy(o), tradeUsed: true };
      }

      // A proved trade whose proof gives no usable time is still a proved
      // trade: it is kept with the time the proof was found. Refusing it
      // would leave the order filling on every later look, its partner armed.
      const kept: MoveInput = input.type === "fill" && !isTime(input.at) ? { ...input, at: now } : input;
      // What the fill of a limit buy starts, checked before anything is
      // written: nothing, where what it brought in was sold before it could be
      // proved.
      const filled = kept.type === "fill" ? { ...o, ...movePatch(o, kept, now) } : null;
      const gone =
        filled !== null && wasBought(filled) && rows.some((r) => r.userId === o.userId && r.status === "filled" && sameAsset(r, o) && goneWith(filled, r));
      const exits = filled === null || gone ? [] : exitsOf(filled);
      exits.forEach(refuseUnkeepable);
      // A link is made for one account's pair, so the account can change
      // nothing here. It is asked anyway: no fill may ever reach across to
      // another account's order, whatever a link turns out to hold.
      const paired = (p: OrderRecord) => o.linkId !== null && p.id !== o.id && p.linkId === o.linkId && p.userId === o.userId;
      const beside = (p: OrderRecord) => p.id !== o.id && p.userId === o.userId && sameAsset(p, o);
      // A slide let go of an order that has nothing left to do: it ends.
      const soldIt = (p: OrderRecord) =>
        p.status === "filled" &&
        ((paired(p) && p.closedAt !== null && p.closedAt > o.createdAt && !placedAfterSlide(o, p)) || (beside(p) && overMeanwhile(o, p) && leftNone(p)));
      const end = input.type === "release" ? endsWithSlide(o, rows.some(soldIt), now) : null;
      // The bell row is written with the status change or not at all: its id
      // goes on the move's own history line, and the row follows the move.
      const notificationId = end === null && moveRings(input, o) ? nextId("ntf") : null;
      apply(o, kept, now, notificationId);
      if (notificationId !== null) notifications.push({ id: notificationId, userId: o.userId, orderId: o.id, at: now });
      if (end !== null) apply(o, end, now, null);

      // A fill cancels every other order that shares its link and can still
      // be cancelled, unless it was placed after this one's slide was over; and
      // the asset's own take profit and stop, if it left nothing for them
      // (exits.ts `overWith`, `outlives`). One that is itself mid-fill is left
      // alone: its own trade may be on its way, and only proof ends a fill.
      const cancelledPartners: OrderRecord[] = [];
      const cancelBeside = (over: (p: OrderRecord) => boolean) => {
        for (const p of rows) {
          if ((p.status !== "open" && p.status !== "triggered") || !over(p)) continue;
          apply(p, { type: "cancel", reason: "partner-filled" }, now, null);
          cancelledPartners.push(copy(p));
        }
      };
      if (input.type === "fill") {
        cancelBeside((p) => (paired(p) && !placedAfterSlide(p, o)) || (beside(p) && overWith(p, o) && leftNone(o)));
      }
      // An exit that filled has sold its buy, and a sell that left nothing has
      // sold every buy that was in the same wallet before it (exits.ts).
      if (kept.type === "fill") {
        const sold = (b: OrderRecord) => b.id === o.parentId || (sameAsset(b, o) && goneWith(b, o));
        cancelledPartners.push(...endBuys(rows.filter((b) => b.userId === o.userId && isHeld(b) && sold(b)), now));
      }
      if (gone) endBuys([o], now);
      // What this slide kept from being said of the sales that were written
      // while it went on (exits.ts `salesToAskAgain`).
      const since = input.type === "fill" || input.type === "release" ? salesToAskAgain(o) : null;
      if (since !== null) {
        const sales = rows.filter((r) => beside(r) && r.status === "filled" && r.soldAll && r.closedAt !== null && r.closedAt >= since && leftNone(r));
        cancelBeside((p) => beside(p) && sales.some((sale) => overWith(p, sale)));
      }
      const startedExits = startExits(o.id, exits, now).map(copy);
      return { ok: true, order: copy(o), cancelledPartners, startedExits, notificationId };
    },

    async putAway(id, userId, now): Promise<PutAwayOutcome> {
      await enter("putAway", [id]);
      const o = byId.get(id);
      if (!o || o.userId !== userId) return { ok: false, current: null };
      if (!wasBought(o)) return { ok: false, current: copy(o) };
      const cancelledExits = o.putAwayAt === null ? endBuys([o], now) : [];
      return { ok: true, order: copy(o), cancelledExits };
    },

    async setPending(id, since, priceUsd, now) {
      await enter("setPending", [id]);
      const o = byId.get(id);
      if (!o || o.status !== "open") return false;
      // A newer reading has judged it since: this sighting is old news.
      if (o.lastPriceAt !== null && o.lastPriceAt > since) return false;
      o.pendingSince = since;
      o.pendingPriceUsd = priceUsd;
      o.updatedAt = now;
      return true;
    },

    async clearPending(ids, now, observedAt) {
      await enter("clearPending", ids);
      for (const id of ids) {
        const o = byId.get(id);
        // Only a waiting order has a count to drop. One that became ready in
        // between dropped its own.
        if (!o || o.status !== "open") continue;
        if (o.pendingSince === null && o.pendingPriceUsd === null) continue;
        // A newer sighting than the reading this was decided on.
        if (o.pendingSince !== null && isTime(observedAt) && o.pendingSince > observedAt) continue;
        o.pendingSince = null;
        o.pendingPriceUsd = null;
        o.updatedAt = now;
      }
    },

    async stampChecked(ids, now, price) {
      await enter("stampChecked", ids);
      for (const id of ids) {
        const o = byId.get(id);
        // Only an order that can still act is "looked at": a stamp that
        // arrives after its owner took the order down finds nothing to mark.
        if (!o || !isLive(o.status)) continue;
        // Named with others, one mid-fill is left alone (ports.ts says why).
        if (ids.length > 1 && o.status === "filling") continue;
        // Already judged against a newer reading: a slower look's older one
        // is not laid over it.
        if (price && isTime(price.observedAt) && o.lastPriceAt !== null && o.lastPriceAt > price.observedAt) continue;
        o.lastCheckedAt = now;
        o.updatedAt = now;
        // Looked at with no usable price: the older price and its time stay,
        // so a screen can still say how long the order has gone unwatched.
        // The figure and its time are written together or not at all.
        if (price && isTime(price.observedAt)) {
          o.lastPriceUsd = price.priceUsd;
          o.lastPriceAt = price.observedAt;
        }
      }
    },

    async putInShares(id, was, next, price, now) {
      await enter("putInShares", [id]);
      const o = byId.get(id);
      if (!o || (o.status !== "open" && o.status !== "triggered") || o.sharesPerToken !== was) return null;
      if (o.lastPriceAt !== null && o.lastPriceAt > price.observedAt) return null;
      // Refused as a placement with these figures would be.
      refuseUnkeepable({ ...o, ...next, placedPriceAt: price.observedAt });
      Object.assign(o, next, {
        pendingSince: null,
        pendingPriceUsd: null,
        lastPriceUsd: price.priceUsd,
        lastPriceAt: price.observedAt,
        updatedAt: now,
      });
      events.push({ orderId: id, type: "split", detail: splitLine(was, next.sharesPerToken as number), at: now, priceUsd: next.levelUsd, notificationId: null, move: null });
      return copy(o);
    },

    async stampSearched(id, now, nothing) {
      await enter("stampSearched", [id]);
      const o = byId.get(id);
      if (!o || (o.status !== "open" && o.status !== "triggered")) return;
      o.fillSearchedAt = now;
      if (nothing === o.fillAttempts) o.attention = null;
      o.updatedAt = now;
    },

    async keepReport(id, claimId, ref, now, unsent = false) {
      await enter("keepReport", [id]);
      const o = byId.get(id);
      if (!o || o.status !== "filling" || o.fillClaimId !== claimId) return false;
      if (unsent && (o.executor !== "signer" || (o.expiresAt !== null && now >= o.expiresAt))) return false;
      // A claim, kept as one: it holds nothing, so it is never compared with
      // what another order was told. A report with no name leaves the name an
      // earlier one gave.
      o.fillReportedAt = now;
      if (ref !== null) o.fillReportedRef = ref;
      o.updatedAt = now;
      return true;
    },

    async handTo(userId, ids, from, to, now) {
      await enter("handTo", ids);
      const its = rows.filter((o) => ids.includes(o.id) && o.userId === userId && isLive(o.status) && o.executor === from);
      for (const o of its) {
        o.executor = to;
        o.updatedAt = now;
        events.push({ orderId: o.id, type: "handed", detail: to, at: now, priceUsd: null, notificationId: null, move: null });
      }
      return its.length;
    },

    async readBook(place, now) {
      await enter("readBook", []);
      return read(place, now);
    },

    async listBooks(userId, scope, now) {
      await enter("listBooks", []);
      return [...books.values()]
        .map((b) => b.place)
        .filter((p) => p.userId === userId && p.network === networkIn(p.chain, scope))
        .sort((a, b) => (placeKey(a) < placeKey(b) ? -1 : 1))
        .map((place) => ({ place: { ...place }, book: read(place, now) }));
    },

    async listUnbooked(userId, scope, limit) {
      await enter("listUnbooked", []);
      return rows
        .filter((o) => o.userId === userId && inScope(o, scope) && !isLive(o.status) && toBook(o))
        .sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0) || (a.id < b.id ? -1 : 1))
        .slice(0, takeOf(limit))
        .map(copy);
    },

    async keepBook(place, change, now) {
      await enter("keepBook", change.booked);
      return keepIn(place, change, now);
    },

    async endSwaps(userId, ends, now) {
      await enter("endSwaps", []);
      for (const { key, units } of ends) {
        const book = [...books.values()].find((b) => b.place.userId === userId && b.swaps.some((s) => s.key === key));
        const swap = book?.swaps.find((s) => s.key === key);
        const is = book && swap ? endedAs(swap, units, book.rest) : null;
        if (!book || !swap || !is) continue;
        Object.assign(swap, { moved: is.moved, endedAt: now });
        Object.assign(book, { turn: book.turn + 1, rest: is.rest });
      }
    },

    async note(id, type, detail, now) {
      await enter("note", [id]);
      // A history line belongs to an order (the table's foreign key).
      if (!byId.has(id)) throw new Error(`memory store: no order ${id} to write a history line for`);
      events.push({ orderId: id, type, detail, at: now, priceUsd: null, notificationId: null, move: null });
    },

    async soldAllSince(userId, of, detail) {
      await enter("soldAllSince", []);
      const line = events.find((e) => {
        const o = e.detail === detail ? byId.get(e.orderId) : undefined;
        return o !== undefined && o.userId === userId && o.soldAll && o.kind === of.kind && o.chain === of.chain && o.address === of.address;
      });
      return line?.orderId ?? null;
    },

    all() {
      return rows.map(copy);
    },
    swapsOf(wallet) {
      return [...books.values()].flatMap((b) => (b.place.wallet === wallet ? b.swaps.map((s) => ({ ...s })) : []));
    },
    get events() {
      return events;
    },
    get notifications() {
      return notifications;
    },
    failNext(method, opts = {}) {
      failures.push({ method, orderId: opts.orderId, times: Math.max(1, opts.times ?? 1) });
    },
    beforeNext(method, fn, opts = {}) {
      betweens.push({ method, orderId: opts.orderId, fn });
    },
    armed() {
      return failures.length + betweens.length;
    },
    disarm() {
      failures.length = 0;
      betweens.length = 0;
    },
  };

  return store;
}
