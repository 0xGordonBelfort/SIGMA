// Spot orders: the store, on the database. Every sentence of `OrderStore`
// (ports.ts) as statements against the four orders tables, and the only file
// in the app that writes them (scripts/verify-orders.ts pins that).
//
// The in-memory store (memoryStore.ts) is the reference for what a store
// answers: the checks prove the service against that one. This one has to
// give the same answers with other requests running beside it, through a
// pooler, on a database that promises READ COMMITTED and no more. How:
//
// 1. A MOVE IS ONE GUARDED UPDATE, AND ITS ROW COUNT IS THE VERDICT.
//    The order is read, the move is checked and its patch computed
//    (machine.ts), and then ONE statement writes the patch WHERE the order is
//    still where the move starts from. PostgreSQL judges that WHERE against
//    the committed row, after waiting for anyone who is writing it, so of two
//    moves that race one finds the row and the other finds none. No row is
//    never an error: it is "someone else moved it", answered with the order
//    as it stands now. The read before it only decides what to try.
//    (This rests on `updateMany` being one UPDATE that carries its own WHERE,
//    which it is while the filter names columns of this table only:
//    prisma-engines 5.22, sql-query-connector update.rs,
//    `update_many_from_filter`. A filter that reaches through a relation is
//    sent another way, ids first; none here does, and none should.)
//
// 2. WHAT GOES WITH A MOVE GOES IN ITS TRANSACTION, AND A THROW UNDOES ALL OF
//    IT. The history line, the bell row of an order that became ready, the
//    cancelling of a filled order's partner, the take profit and the stop that
//    a filled limit buy carried. A bell row that cannot be written throws, and
//    the order does not become ready with nobody told; and there is no moment
//    in which such a buy has filled and its stop does not exist.
//    Leaving a transaction by RETURNING commits what it wrote (rule 1 of
//    src/lib/ledger/postTransfer.ts), so every return below that refuses
//    comes before the first write; after one, a refusal is thrown.
//
// 3. ONE LOCK PER ACCOUNT FOR WHAT NO SINGLE ROW CAN GUARD. A cap is a count
//    of rows, "the" take profit is a rule about a set of them, and the first
//    use of a key is a row that is not there yet. Placing takes
//    pg_advisory_xact_lock on the account before it reads any of that. A fill
//    takes the same lock before it cancels its partner, so a take profit
//    placed while its stop is being proved is either cancelled with it or
//    placed after it, never missed between the two. A slide let go takes it,
//    to end where a partner has filled or a sale has left it nothing; putting
//    a filled buy away does, because its exits end with it; and an order's own
//    cancel does, because it is what its owner asked for last, and a placement
//    asked for before it reads that. The XACT form only: the app reaches the
//    database through PgBouncer in transaction mode, where a session lock would
//    outlive this transaction on a connection that is handed to someone else.
//    A wallet's book (book.ts) is written behind it too, and only by who read it as it
//    still is: its `turn` says so.
//
// 4. READ COMMITTED, SAID OUT LOUD. Rules 1 and 3 both need every statement
//    to see what was committed before IT began. That is READ COMMITTED, and
//    a stricter level does not give it: there the lock would be waited for
//    and the counts then taken from a snapshot older than the wait. It is
//    this database's default, and it is named on every transaction anyway so
//    that nothing here rests on a default.
//
// 5. ONE STATEMENT AT A TIME. A transaction is one pooled connection; nothing
//    below runs two statements on it at once.
//
// 6. AFTER A STATEMENT FAILS, THE TRANSACTION IS OVER. PostgreSQL refuses
//    every later statement in it. So a write the table refuses (a trade that
//    already fills another order, a key used a moment ago) is never caught
//    inside: it leaves the transaction and is read outside it.
//
// Nothing here retries. A move that lost a race has its answer, and a
// statement that failed is the caller's to see: the watcher looks again in
// seconds, and an owner's tap says so. (That covers a deadlock too. A fill that
// ends several orders holds one row while it waits for the next, and so does
// the watcher's stamp on many: should the two ever stop each other, the
// database ends one of them whole, and it is made again at the next look.)

import "server-only";

import { randomUUID } from "node:crypto";

import type { Prisma, SpotOrder } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { endedAs } from "../book";
import { splitLine } from "../evaluate";
import { exitKey, exitsOf, outlives, wasBought, type ExitKind } from "../exits";
import { MOVE_EVENT, canMove, endsWithSlide, isLate, movePatch, moveRings, type MoveInput } from "../machine";
import type { BookChange, CoinBook, CoinPlace, CoinSwap, MoveGuard, MoveOutcome, OrderStore, PlaceArgs, PlaceOutcome, PutAwayOutcome } from "../ports";
import { changedSince } from "../rules";
import { ONE_PER_ASSET, type OrderRecord } from "../types";
import {
  HELD_ROWS,
  KIND_FROM_ROW,
  KIND_TO_ROW,
  LIMIT_ROW_KINDS,
  LIVE_ROW_STATUSES,
  MAY_OUTLIVE,
  STATUS_FROM_ROW,
  STATUS_TO_ROW,
  WATCHED_ROW_STATUSES,
  askedSince,
  assetWhere,
  booksWhere,
  buysEndedBy,
  checkedRow,
  eventRow,
  exactRaw,
  inSharesRow,
  isTime,
  keepable,
  moveLine,
  moveStartsFrom,
  moveWhere,
  newOrderRow,
  noPendingRow,
  notNewerThan,
  pairEndedBy,
  partnerKinds,
  patchToRow,
  pendingRow,
  placeRow,
  rawOf,
  rowStatuses,
  rowToRecord,
  rowToSwap,
  rowsToBook,
  salesAskedAgain,
  salesThatEnded,
  salesThatTook,
  scopeWhere,
  sharesText,
  swapsWhere,
  takeOf,
  timeOf,
  uniqueViolation,
  violatesUnique,
} from "./prismaRows";

/** The orders table by name, for whoever asks whether it is there yet
 *  (ready.ts). Said here so that this stays the one file that names it. */
export const SPOT_ORDER_TABLE = "SpotOrder";

type Tx = Prisma.TransactionClient;

/** Rule 4, and how long a transaction may wait for a connection and then
 *  run. Each one below is a handful of small statements; one that has not
 *  finished in fifteen seconds is stuck behind something, and ending it gives
 *  its locks back. (That limit is the client's: it takes effect when the
 *  statement under way returns, so none may wait for ever: `boundWaits`.) */
const TRANSACTION: { maxWait: number; timeout: number; isolationLevel: Prisma.TransactionIsolationLevel } = {
  maxWait: 5_000,
  timeout: 15_000,
  isolationLevel: "ReadCommitted",
};

const OLDEST_FIRST: Prisma.SpotOrderOrderByWithRelationInput[] = [{ createdAt: "asc" }, { id: "asc" }];
const NEWEST_FIRST: Prisma.SpotOrderOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];
const LAST_ENDED_FIRST: Prisma.SpotOrderOrderByWithRelationInput[] = [{ closedAt: { sort: "desc", nulls: "last" } }, ...NEWEST_FIRST];
const FIRST_ENDED_FIRST: Prisma.SpotOrderOrderByWithRelationInput[] = [{ closedAt: "asc" }, { id: "asc" }];
const FIRST_BEGUN_FIRST: Prisma.SpotOrderSwapOrderByWithRelationInput[] = [{ begunAt: "asc" }, { id: "asc" }];

/** The most ids one statement names. A look hands over at most a thousand
 *  orders; this only keeps a longer list from one day meeting the limit on a
 *  statement's parameters. */
const IDS_PER_STATEMENT = 1_000;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Raised inside a placement's transaction to undo whatever it has written
 *  and refuse by name (rule 2). Never leaves this file. */
class PlacementRefused extends Error {
  constructor(readonly code: "FILL_IN_PROGRESS" | "BALANCE_UNAVAILABLE") {
    super(`spot orders: placement refused (${code})`);
    this.name = "PlacementRefused";
  }
}

/** The first statement of every transaction here: nothing in it waits longer
 *  than this for a lock somebody else holds. So no transaction of this file
 *  can hold a row for long, and the watcher's single writes, which wait for
 *  such a row like any other, are never held up for long either. */
const LOCK_WAIT = "5s";
async function boundWaits(tx: Tx): Promise<void> {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_WAIT}, true)`;
}

/** Rule 3. Held until the transaction ends, whichever way it ends. Its own
 *  name, so that it never queues behind another route's lock on the same
 *  account. */
async function lockAccount(tx: Tx, userId: string): Promise<void> {
  const lockKey = `orders:place:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
}

/** The moves of one order that are also about the rest of its account's. */
const LOCKS_ACCOUNT: readonly MoveInput["type"][] = ["fill", "release", "cancel"];

/** The order as it stands now, for a move that did not happen. Someone
 *  else's order is no order at all: the same answer as an id that does not
 *  exist, so a caller can learn nothing from the difference. */
async function standing(tx: Tx, id: string, guard: MoveGuard): Promise<OrderRecord | null> {
  const row = await tx.spotOrder.findUnique({ where: { id } });
  if (!row || (guard.userId !== undefined && row.userId !== guard.userId)) return null;
  return rowToRecord(row);
}

/** An order that was just written, read back as the table has it. */
async function written(tx: Tx, id: string): Promise<SpotOrder> {
  const row = await tx.spotOrder.findUnique({ where: { id } });
  // Nothing deletes an order, so one that was written a statement ago and is
  // not there now means this file is wrong about something. Throwing undoes
  // the write instead of answering from a guess.
  if (!row) throw new Error(`spot orders: order ${id} was written and cannot be read back`);
  return row;
}

/** Whose key is it? A replay hands back the order the key placed, and the
 *  key is made from the account, so this cannot fail; it is checked because
 *  the other answer would be one account holding another's order. */
function replayOf(row: SpotOrder, userId: string): PlaceOutcome {
  if (row.userId !== userId) throw new Error("spot orders: this key placed another account's order");
  return { ok: true, order: rowToRecord(row), replayed: true, replaced: null };
}

/**
 * Take down the take profit or stop loss a new one is replacing. The order
 * was read as cancellable a statement ago; the write is the same guarded one
 * every move is (rule 1). Null when it was already gone by the time of the
 * write: there was nothing left to replace.
 */
async function takeDown(tx: Tx, row: SpotOrder, now: number): Promise<OrderRecord | null> {
  const cancel = { type: "cancel", reason: "replaced" } as const;
  const old = rowToRecord(row);
  const taken = await tx.spotOrder.updateMany({
    where: moveWhere(row.id, "cancel", {}, old),
    data: patchToRow(movePatch(old, cancel, now)),
  });
  if (taken.count === 0) {
    // It moved between the read and the write. If it is still live it cannot
    // be cancelled, which means its owner slid on it: its trade may be on its
    // way, and a second one of its kind must not be written beside it. Thrown,
    // not returned: this placement may already have written.
    const after = await tx.spotOrder.findUnique({ where: { id: row.id } });
    if (after && LIVE_ROW_STATUSES.includes(after.status)) throw new PlacementRefused("FILL_IN_PROGRESS");
    return null;
  }
  await tx.spotOrderEvent.create({ data: eventRow(row.id, MOVE_EVENT.cancel, now, moveLine(cancel)) });
  return rowToRecord(await written(tx, row.id));
}

/** Of these sales of everything, by one account on one asset, the ones that
 *  left its owner nothing at all, no buy of theirs outliving them (exits.ts
 *  `outlives`). */
async function leftNone(tx: Tx, sales: readonly SpotOrder[]): Promise<SpotOrder[]> {
  if (sales.length === 0) return [];
  const rows = await tx.spotOrder.findMany({ where: { userId: sales[0].userId, ...assetWhere(sales[0]), AND: [MAY_OUTLIVE] } });
  const buys = rows.map(rowToRecord);
  return sales.filter((sale) => !buys.some((buy) => outlives(buy, rowToRecord(sale))));
}

/**
 * A filled order cancels every other order that shares its link and can
 * still be cancelled; and a sale that left nothing at all, the asset's own take
 * profit and stop (`pairEndedBy`). One that is itself mid-fill is left alone
 * (its own trade may be on its way, and only proof ends a fill), and so is one
 * that moved between this read and this write: its owner got there first. And
 * one that was placed after the slide was over is no part of what was sold.
 */
async function cancelPartners(tx: Tx, filled: SpotOrder, now: number): Promise<OrderRecord[]> {
  const which: Prisma.SpotOrderWhereInput[] = [];
  if (filled.linkId !== null) {
    which.push({ linkId: filled.linkId, ...(filled.fillEndedAt === null ? {} : { createdAt: { lte: filled.fillEndedAt } }) });
  }
  const over = pairEndedBy(rowToRecord(filled));
  if (over !== null && (await leftNone(tx, [filled])).length > 0) which.push(over);
  return cancelBeside(tx, filled, which, now);
}

/** What a slide that is over had kept from being said of the sales that were
 *  written while it went on (exits.ts `salesToAskAgain`): one of them that left
 *  nothing after all ends the asset's own take profit and stop now. */
async function askAgain(tx: Tx, slid: SpotOrder, now: number): Promise<OrderRecord[]> {
  const which = salesAskedAgain(rowToRecord(slid));
  if (which === null) return [];
  const sales = await tx.spotOrder.findMany({ where: { userId: slid.userId, id: { not: slid.id }, ...which }, orderBy: OLDEST_FIRST });
  return cancelBeside(
    tx,
    slid,
    (await leftNone(tx, sales)).flatMap((sale) => pairEndedBy(rowToRecord(sale)) ?? []),
    now
  );
}

/** The account's other orders that are one of these and can still be cancelled
 *  end with what this one's trade has sold, or another's. */
async function cancelBeside(tx: Tx, order: SpotOrder, which: Prisma.SpotOrderWhereInput[], now: number): Promise<OrderRecord[]> {
  if (which.length === 0) return [];
  const cancel = { type: "cancel", reason: "partner-filled" } as const;
  const partners = await tx.spotOrder.findMany({
    where: {
      // A link is a random id made for one account's pair, so of those this
      // line can change nothing. It is here so that no fill can ever reach
      // across to another account's order, whatever a link turns out to hold.
      userId: order.userId,
      id: { not: order.id },
      status: { in: moveStartsFrom("cancel") },
      OR: which,
    },
    orderBy: OLDEST_FIRST,
  });
  const cancelled: OrderRecord[] = [];
  for (const row of partners) {
    const partner = rowToRecord(row);
    const taken = await tx.spotOrder.updateMany({
      where: moveWhere(row.id, "cancel", {}, partner),
      data: patchToRow(movePatch(partner, cancel, now)),
    });
    if (taken.count === 0) continue;
    await tx.spotOrderEvent.create({ data: eventRow(row.id, MOVE_EVENT.cancel, now, moveLine(cancel)) });
    cancelled.push(rowToRecord(await written(tx, row.id)));
  }
  return cancelled;
}

/** Has the other order of this pair filled since this one was placed, by a
 *  slide that was not over by then (machine.ts `endsWithSlide`)? Or has any
 *  sale of the account's left it nothing to sell meanwhile? */
async function partnerHasFilled(tx: Tx, order: OrderRecord): Promise<boolean> {
  const others: Prisma.SpotOrderWhereInput = { userId: order.userId, id: { not: order.id } };
  if (order.linkId !== null) {
    const partner = await tx.spotOrder.findFirst({
      where: {
        ...others,
        linkId: order.linkId,
        status: STATUS_TO_ROW.filled,
        closedAt: { gt: timeOf(order.createdAt) },
        OR: [{ fillEndedAt: null }, { fillEndedAt: { gte: timeOf(order.createdAt) } }],
      },
    });
    if (partner !== null) return true;
  }
  const sales = salesThatEnded(order);
  return sales !== null && (await leftNone(tx, await tx.spotOrder.findMany({ where: { ...others, ...sales }, orderBy: OLDEST_FIRST }))).length > 0;
}

/**
 * Held buys of one account on one asset are over: they are put away, and the
 * exits they started end with them (ports.ts `putAway`). Behind the account's
 * lock, like everything that ends a buy or a slide. An exit that is mid-slide
 * is left alone but for its end date: a slide begun between the read and the
 * write below is one too, and finds the same end.
 *
 * As many statements for a hundred buys as for one: a sale of everything ends
 * however many there are, in the one transaction that writes its own fill.
 */
async function endBuys(tx: Tx, buys: readonly SpotOrder[], now: number): Promise<OrderRecord[]> {
  const cancelled: OrderRecord[] = [];
  for (const some of chunks(buys, IDS_PER_STATEMENT)) {
    const ids = some.map((b) => b.id);
    await tx.spotOrder.updateMany({
      where: { id: { in: ids }, AND: [HELD_ROWS] },
      data: patchToRow({ putAwayAt: now, updatedAt: now }),
    });
    await tx.spotOrderEvent.createMany({ data: ids.map((id) => eventRow(id, "put-away", now)) });

    const [{ userId, chain, address }] = some;
    const exits = await tx.spotOrder.findMany({
      where: { userId, chain, address, status: { in: LIVE_ROW_STATUSES }, parentId: { in: ids } },
      orderBy: OLDEST_FIRST,
    });
    if (exits.length === 0) continue;
    const these = { id: { in: exits.map((e) => e.id) } };
    const cancel = { type: "cancel", reason: "partner-filled" } as const;
    // What a cancel writes is the same for every one of them.
    const waiting = exits.map(rowToRecord).find((e) => canMove(e.status, "cancel"));
    if (waiting) {
      await tx.spotOrder.updateMany({
        where: { ...these, status: { in: moveStartsFrom("cancel") } },
        data: patchToRow(movePatch(waiting, cancel, now)),
      });
    }
    await tx.spotOrder.updateMany({
      where: { ...these, status: STATUS_TO_ROW.filling },
      data: patchToRow({ expiresAt: now, updatedAt: now }),
    });
    // The ones taken down here: not one its owner took down a moment ago, nor
    // one that another request did for this very reason, which has its line of
    // history already.
    const closed = await tx.spotOrder.findMany({
      where: { ...these, status: STATUS_TO_ROW.cancelled, closeReason: cancel.reason },
      orderBy: OLDEST_FIRST,
    });
    const told = await tx.spotOrderEvent.findMany({ where: { orderId: these.id, type: MOVE_EVENT.cancel }, select: { orderId: true } });
    const down = closed.filter((e) => !told.some((line) => line.orderId === e.id));
    if (down.length === 0) continue;
    await tx.spotOrderEvent.createMany({ data: down.map((e) => eventRow(e.id, MOVE_EVENT.cancel, now, moveLine(cancel))) });
    cancelled.push(...down.map(rowToRecord));
  }
  return cancelled;
}

/** The buys this fill has sold, ended with it. */
async function endSoldBuys(tx: Tx, filled: SpotOrder, now: number): Promise<OrderRecord[]> {
  const which = buysEndedBy(rowToRecord(filled));
  if (which === null) return [];
  return endBuys(tx, await tx.spotOrder.findMany({ where: { userId: filled.userId, AND: [which] }, orderBy: OLDEST_FIRST }), now);
}

/** Has what this buy brought in been sold already, by an order whose fill was
 *  written first? */
async function alreadySold(tx: Tx, bought: OrderRecord): Promise<boolean> {
  const which = salesThatTook(bought);
  return which !== null && (await tx.spotOrder.findFirst({ where: { userId: bought.userId, AND: [which] } })) !== null;
}

/** The exits a limit buy starts as it fills, as their rows. */
function exitRows(filled: OrderRecord, now: number): Prisma.SpotOrderUncheckedCreateInput[] {
  const exits = exitsOf(filled);
  const linkId = exits.length > 1 ? randomUUID() : null;
  return exits.map((exit) => newOrderRow(exit, exitKey(filled.id, exit.kind as ExitKind), linkId, now));
}

/** A new order's row, with its first history line. */
async function keep(tx: Tx, row: Prisma.SpotOrderUncheckedCreateInput, placedPriceUsd: number, now: number): Promise<OrderRecord> {
  const created = await tx.spotOrder.create({ data: row });
  await tx.spotOrderEvent.create({ data: eventRow(created.id, "placed", now, { priceUsd: placedPriceUsd }) });
  return rowToRecord(created);
}

/** Where one wallet's book is. */
const bookAt = (place: CoinPlace): Prisma.SpotOrderCoinWhereUniqueInput => ({ userId_chain_network_wallet: placeRow(place) });

/** Write in it, behind the account's lock (rule 3): all of it, or nothing where it is not
 *  as it was read. */
async function keepIn(tx: Tx, place: CoinPlace, change: BookChange, now: number): Promise<CoinSwap | null | false> {
  const data = { turn: change.turn + 1, restRaw: exactRaw(change.rest) ?? "0", updatedAt: timeOf(now) };
  if (change.turn === 0) {
    if (await tx.spotOrderCoin.findUnique({ where: bookAt(place) })) return false;
    await tx.spotOrderCoin.create({ data: { ...placeRow(place), ...data, createdAt: timeOf(now) } });
  } else {
    const kept = await tx.spotOrderCoin.updateMany({ where: { ...placeRow(place), turn: change.turn }, data });
    if (kept.count === 0) return false;
  }
  if (change.booked.length > 0) {
    await tx.spotOrder.updateMany({
      where: { id: { in: [...change.booked] }, userId: place.userId, status: { notIn: LIVE_ROW_STATUSES }, bookedAt: null },
      data: patchToRow({ bookedAt: now, updatedAt: now }),
    });
  }
  for (const { id, swappedRaw } of change.lowered ?? []) {
    // (None of it is null: the table's own rule.)
    const has = { swappedRaw: swappedRaw > 0n ? exactRaw(swappedRaw) : null, updatedAt: timeOf(now) };
    await tx.spotOrder.updateMany({ where: { id, userId: place.userId }, data: has });
  }
  if (!change.begins) return null;
  const { back, units, needs, askKey } = change.begins;
  const row = { back, unitsRaw: exactRaw(units) ?? "0", needsRaw: exactRaw(needs), askKey, begunAt: timeOf(now) };
  return rowToSwap(await tx.spotOrderSwap.create({ data: { ...placeRow(place), ...row } }));
}

export function createPrismaOrderStore(): OrderStore {
  return {
    async get(id) {
      const row = await prisma.spotOrder.findUnique({ where: { id } });
      return row ? rowToRecord(row) : null;
    },

    async getByKey(idempotencyKey) {
      const row = await prisma.spotOrder.findUnique({ where: { idempotencyKey } });
      return row ? rowToRecord(row) : null;
    },

    async listForUser(userId, filter) {
      const take = takeOf(filter.limit);
      if (take === 0) return [];
      const rows = await prisma.spotOrder.findMany({
        where: {
          userId,
          // Under AND, so that the scope's own OR can never be widened or
          // replaced by a condition written beside it.
          AND: [scopeWhere(filter.scope), ...(filter.held ? [HELD_ROWS] : [])],
          ...(filter.asset ? { chain: filter.asset.chain, address: filter.asset.address } : {}),
          ...(filter.statuses ? { status: { in: rowStatuses(filter.statuses) } } : {}),
        },
        orderBy: filter.latest === "ended" ? LAST_ENDED_FIRST : NEWEST_FIRST,
        ...(take === null ? {} : { take }),
      });
      return rows.map(rowToRecord);
    },

    async listLive(limit, scope, afterId = null) {
      const take = takeOf(limit);
      if (take === 0) return [];
      const rows = await prisma.spotOrder.findMany({
        where: {
          status: { in: LIVE_ROW_STATUSES },
          AND: [scopeWhere(scope)],
          ...(afterId === null ? {} : { id: { gt: afterId } }),
        },
        // By id, and the next page starts after the last one's: a walk over
        // the pages meets every order once, however much is written between
        // two of them. (Ordered by when each was last looked at, which every
        // look rewrites, a page could repeat some orders and miss others.)
        orderBy: { id: "asc" },
        ...(take === null ? {} : { take }),
      });
      return rows.map(rowToRecord);
    },

    async place(args: PlaceArgs): Promise<PlaceOutcome> {
      const { order, idempotencyKey, replaces = [], sliding = [], askOnly = false, short = false, coin, caps, scope, now } = args;
      // Settled before anything is asked of the database: an order whose
      // figures cannot be kept takes no lock and writes nothing.
      const row = newOrderRow(order, idempotencyKey, null, now);
      if (order.parentId !== null) throw new Error("spot orders: a limit buy's own exit is kept by that buy's fill, and is never placed");
      try {
        return await prisma.$transaction(async (tx): Promise<PlaceOutcome> => {
          await boundWaits(tx);
          await lockAccount(tx, order.userId);

          // 1. A key already used returns its order and writes nothing,
          //    whatever else has changed since: a retry is the same order.
          const before = await tx.spotOrder.findUnique({ where: { idempotencyKey } });
          if (before) return replayOf(before, order.userId);

          const mine: Prisma.SpotOrderWhereInput = { userId: order.userId, status: { in: LIVE_ROW_STATUSES } };
          const here: Prisma.SpotOrderWhereInput = { ...mine, ...assetWhere(order) };
          // The asset's own take profit and stop: an exit a limit buy carried
          // is that buy's, and is neither replaced nor paired here.
          const own: Prisma.SpotOrderWhereInput = { ...here, parentId: null };

          // 2. A take profit or a stop loss takes the place of the live one
          //    of its kind on this asset, and a limit order that of the one it
          //    names, a buy or a sell. A limit order that has filled since it was
          //    looked at is not replaced. Neither is a take profit or a stop placed where the
          //    one that is named has ended and one of the account's orders has
          //    sold everything since that one was placed: itself, the one that
          //    took its place, the other of the pair, or any other; unless a buy
          //    outlives that sale. (Or as it ended: a sale is dated from before
          //    its proof was looked for. And a limit sell says so of itself
          //    alone: a sale of everything leaves it standing.) And one that
          //    cannot be cancelled is mid-fill, or was when it was looked at: the
          //    new one is refused. All of them are looked at before any is
          //    touched, so this refusal has written nothing.
          const onePer = ONE_PER_ASSET[order.kind];
          const named: Prisma.SpotOrderWhereInput = { id: { in: [...replaces] } };
          const over =
            replaces.length > 0
              ? await tx.spotOrder.findMany({
                  where: { ...named, userId: order.userId, status: { notIn: LIVE_ROW_STATUSES } },
                  orderBy: OLDEST_FIRST,
                })
              : [];
          for (const old of over) {
            if (!onePer) {
              if (old.status === STATUS_TO_ROW.filled) return { ok: false, code: "ALREADY_FILLED" };
              continue;
            }
            const since = ONE_PER_ASSET[KIND_FROM_ROW[old.kind]] ? [{ closedAt: { gt: old.createdAt } }, ...(old.closedAt === null ? [] : [{ closedAt: { gte: old.closedAt } }])] : [];
            const sales = await tx.spotOrder.findMany({
              where: { userId: order.userId, ...assetWhere(order), status: STATUS_TO_ROW.filled, soldAll: true, OR: [{ id: old.id }, ...since] },
              orderBy: OLDEST_FIRST,
            });
            const [by] = await leftNone(tx, sales);
            if (by) return { ok: false, code: "ALREADY_FILLED", by: KIND_FROM_ROW[by.kind] };
          }
          // (And what its owner has asked for since this one is the later word.)
          const again = onePer
            ? (await tx.spotOrder.findFirst({ where: { userId: order.userId, ...askedSince(order) } })) !== null
            : over.some((old) => changedSince(order, rowToRecord(old)));
          if (again) return { ok: false, code: "CHANGED_SINCE" };
          if (askOnly) return { ok: false, code: "BUSY" };
          const olds =
            onePer || replaces.length > 0
              ? await tx.spotOrder.findMany({
                  where: { ...own, ...(onePer ? { kind: KIND_TO_ROW[order.kind] } : { kind: { in: LIMIT_ROW_KINDS }, ...named }) },
                  orderBy: OLDEST_FIRST,
                })
              : [];
          if (olds.some((old) => sliding.includes(old.id) || !canMove(STATUS_FROM_ROW[old.status], "cancel"))) {
            return { ok: false, code: "FILL_IN_PROGRESS" };
          }

          // 3. The caps, over the LIVE orders the account's own lists show it
          //    (this scope's: an account is never told it has fifty orders by
          //    a deployment that lists none of them), less the ones about to
          //    be replaced, because a replacement adds nothing. All of it is
          //    counted before the first write.
          const counted: Prisma.SpotOrderWhereInput = {
            AND: [scopeWhere(scope)],
            ...(olds.length > 0 ? { id: { notIn: olds.map((old) => old.id) } } : {}),
          };
          if ((await tx.spotOrder.count({ where: { ...mine, ...counted } })) >= caps.perUser) {
            return { ok: false, code: "TOO_MANY_ORDERS" };
          }
          //    Then the asset's, over the limit orders here and the limit buys
          //    that have filled and are held. (One that takes another's place
          //    adds none, whatever a fill that came late has left there.)
          if (!onePer && olds.length === 0) {
            const limits = await tx.spotOrder.count({ where: { ...here, kind: { in: LIMIT_ROW_KINDS } } });
            const held = await tx.spotOrder.findMany({
              where: { userId: order.userId, ...assetWhere(order), AND: [HELD_ROWS] },
              orderBy: OLDEST_FIRST,
            });
            if (limits + held.length >= caps.limitsPerAsset) {
              return { ok: false, code: "TOO_MANY_ON_ASSET", ...(limits < caps.limitsPerAsset ? { held: held.map(rowToRecord) } : {}) };
            }
          }
          if (short) return { ok: false, code: "BUSY" };

          let replaced: OrderRecord | null = null;
          let linkId: string | null = null;
          for (const old of olds) replaced = (await takeDown(tx, old, now)) ?? replaced;
          // (Only while its wallet's book is still as it was read, or nothing is written.)
          if (coin && (await keepIn(tx, coin.place, coin.change, now)) === false) throw new PlacementRefused("BALANCE_UNAVAILABLE");
          if (ONE_PER_ASSET[order.kind]) {
            // 4. A take profit and a stop loss on one asset share a link. The
            //    live partner's is the one kept, so a second take profit still
            //    cancels with the stop the first was paired with; a partner
            //    that has none yet is given the new one too.
            const partner = await tx.spotOrder.findFirst({
              where: { ...own, kind: { in: partnerKinds(order.kind) } },
              orderBy: OLDEST_FIRST,
            });
            if (partner) {
              linkId = partner.linkId;
              if (linkId === null) {
                linkId = randomUUID();
                const linked = await tx.spotOrder.updateMany({
                  where: { id: partner.id, linkId: null },
                  data: { linkId, updatedAt: timeOf(now) },
                });
                // Only a placement writes a link and this account's are all
                // behind the lock, so the partner cannot have gained one in
                // between. If it has, that one is the pair's, not this one.
                if (linked.count === 0) linkId = (await written(tx, partner.id)).linkId ?? linkId;
              }
            }
          }

          // 5. The order and its first history line.
          const placed = await keep(tx, { ...row, linkId }, order.placedPriceUsd, now);
          return { ok: true, order: placed, replayed: false, replaced };
        }, TRANSACTION);
      } catch (e) {
        if (e instanceof PlacementRefused) return { ok: false, code: e.code };
        // The lock puts one account's placements in a line, so the second use
        // of a key normally meets the first at step 1. The key's unique index
        // is what holds if they ever meet outside that line (rule 4 of
        // postTransfer.ts: idempotency is an index, not a lookup). Whichever
        // unique rule spoke, the question is the same and is asked of the
        // table: is there an order under this key now? If so, this request
        // was a replay of it. If not, the refusal was about something else
        // and is not this file's to explain away.
        if (uniqueViolation(e) === null) throw e;
        const existing = await prisma.spotOrder.findUnique({ where: { idempotencyKey } });
        if (!existing) throw e;
        return replayOf(existing, order.userId);
      }
    },

    async move(id, input, now, guard = {}): Promise<MoveOutcome> {
      try {
        return await prisma.$transaction(async (tx): Promise<MoveOutcome> => {
          await boundWaits(tx);
          const found = await tx.spotOrder.findUnique({ where: { id } });
          if (!found || (guard.userId !== undefined && found.userId !== guard.userId)) {
            return { ok: false, current: null };
          }
          // Not where the move starts from, no longer the fill in flight, or
          // decided on a copy of the order that has changed since: someone
          // moved it first. Its owner is shown where it stands. (Asked here to
          // save a write that cannot land; the write's own WHERE is what
          // decides, rule 1.)
          const order = rowToRecord(found);
          const late = isLate(input);
          if (!canMove(order.status, input.type, late)) return { ok: false, current: order };
          if (guard.claimId !== undefined && order.fillClaimId !== guard.claimId) return { ok: false, current: order };
          if (guard.pendingSince !== undefined && order.pendingSince !== guard.pendingSince) return { ok: false, current: order };
          if (guard.triggerCount !== undefined && order.triggerCount !== guard.triggerCount) return { ok: false, current: order };
          if (guard.fillAttempts !== undefined && order.fillAttempts !== guard.fillAttempts) return { ok: false, current: order };
          if (guard.attention !== undefined && order.attention !== guard.attention) return { ok: false, current: order };
          if (guard.reportedAt !== undefined && order.fillReportedAt !== guard.reportedAt) return { ok: false, current: order };
          if (guard.notifiedAt !== undefined && order.lastNotifiedAt !== guard.notifiedAt) return { ok: false, current: order };
          if (guard.executor !== undefined && order.executor !== guard.executor) return { ok: false, current: order };

          // Rule 3: before this move writes anything, so that the lock always
          // comes before a row's own. A fill cancels its partners and leaves
          // alone one that is mid-slide; a slide let go is closed if its
          // partner has filled. Behind one lock, whichever is second sees
          // what the first one did, and no stop is left standing beside its
          // filled take profit. Nor does a cancel come between what a placement
          // reads and what it writes: an order that takes this one's place is
          // there before it, or is refused.
          if (LOCKS_ACCOUNT.includes(input.type)) await lockAccount(tx, found.userId);

          // Rule 1.
          const kept = keepable(input, now);
          const patch = movePatch(order, kept, now);
          const gone = kept.type === "fill" && (await alreadySold(tx, { ...order, ...patch }));
          const moved = await tx.spotOrder.updateMany({
            where: moveWhere(id, input.type, guard, order, late),
            data: patchToRow(patch),
          });
          if (moved.count === 0) return { ok: false, current: await standing(tx, id, guard) };

          // Read back, not put together from the patch: the watcher may have
          // stamped the row, or a placement linked it, since the first read.
          const after = await written(tx, id);

          // A slide let go of an order that has nothing left to do: it ends.
          const freed = rowToRecord(after);
          const end = input.type === "release" ? endsWithSlide(freed, await partnerHasFilled(tx, freed), now) : null;

          // The bell row is written with the status change or not at all.
          // Which moves ring is machine.ts's one rule (`moveRings`).
          // recipient == actor, as a price alert's is: an order has no other
          // party, a notification needs an actor, and there is no system user.
          // createNotification() is not used: it refuses self-notification.
          // Nothing is broadcast here: the executor does that after the commit.
          let notificationId: string | null = null;
          if (end === null && moveRings(input, order)) {
            const bell = await tx.notification.create({
              data: { recipientId: found.userId, actorId: found.userId, type: "SPOT_ORDER" },
              select: { id: true },
            });
            notificationId = bell.id;
          }
          await tx.spotOrderEvent.create({
            data: eventRow(id, MOVE_EVENT[input.type], now, { ...moveLine(input), notificationId }),
          });
          if (end !== null) {
            // The row has been this transaction's own since the write above.
            const ended = await tx.spotOrder.updateMany({
              where: moveWhere(id, end.type, {}, freed),
              data: patchToRow(movePatch(freed, end, now)),
            });
            if (ended.count === 0) throw new Error(`spot orders: order ${id} was let go and cannot be ended`);
            await tx.spotOrderEvent.create({ data: eventRow(id, MOVE_EVENT[end.type], now, moveLine(end)) });
            return { ok: true, order: rowToRecord(await written(tx, id)), cancelledPartners: [], startedExits: [], notificationId };
          }

          // What a fill ends, and what it starts.
          const cancelledPartners: OrderRecord[] = [];
          const startedExits: OrderRecord[] = [];
          if (kept.type === "fill") {
            cancelledPartners.push(...(await cancelPartners(tx, after, now)), ...(await endSoldBuys(tx, after, now)));
            // (Who fills them is who fills this one NOW: `handTo` may have been
            // here since the first read.)
            const exits = gone ? [] : exitRows({ ...order, ...patch, executor: freed.executor }, now);
            for (const row of exits) startedExits.push(await keep(tx, row, Number(row.placedPriceUsd), now));
            // (It has started none, so this only puts it away.)
            if (gone) await endBuys(tx, [after], now);
          }
          if (kept.type === "fill" || kept.type === "release") cancelledPartners.push(...(await askAgain(tx, after, now)));
          return { ok: true, order: rowToRecord(gone ? await written(tx, id) : after), cancelledPartners, startedExits, notificationId };
        }, TRANSACTION);
      } catch (e) {
        // ONE TRADE PROVES ONE ORDER, and this is where it is held. Only a
        // fill writes "fillRef", so its unique index sees filled orders and
        // nothing else: a refusal here means this trade already fills another
        // order. The transaction is over and has written nothing (rule 6), so
        // the answer is read outside it. (The exits a buy starts are kept under
        // keys made of its own id, and an order fills once. So no other unique
        // rule has anything to say in a fill, and a refusal that names nothing
        // is this one.)
        if (input.type !== "fill" || !violatesUnique(e, "fillRef")) throw e;
        const row = await prisma.spotOrder.findUnique({ where: { id } });
        const theirs = !row || (guard.userId !== undefined && row.userId !== guard.userId);
        return { ok: false, current: theirs ? null : rowToRecord(row), tradeUsed: true };
      }
    },

    async putAway(id, userId, now): Promise<PutAwayOutcome> {
      return prisma.$transaction(async (tx): Promise<PutAwayOutcome> => {
        await boundWaits(tx);
        await lockAccount(tx, userId);
        const row = await tx.spotOrder.findUnique({ where: { id } });
        if (!row || row.userId !== userId) return { ok: false, current: null };
        const order = rowToRecord(row);
        if (!wasBought(order)) return { ok: false, current: order };
        // Put away already is the answer that was wanted.
        const cancelledExits = order.putAwayAt === null ? await endBuys(tx, [row], now) : [];
        return { ok: true, order: rowToRecord(await written(tx, id)), cancelledExits };
      }, TRANSACTION);
    },

    async putInShares(id, was, next, price, now) {
      const data = inSharesRow(next, price, now);
      return prisma.$transaction(async (tx): Promise<OrderRecord | null> => {
        await boundWaits(tx);
        const put = await tx.spotOrder.updateMany({
          where: {
            id,
            status: { in: WATCHED_ROW_STATUSES },
            sharesPerToken: sharesText(was),
            AND: [notNewerThan(price.observedAt)],
          },
          data,
        });
        if (put.count === 0) return null;
        const detail = splitLine(was, next.sharesPerToken as number);
        await tx.spotOrderEvent.create({ data: eventRow(id, "split", now, { priceUsd: next.levelUsd, detail }) });
        return rowToRecord(await written(tx, id));
      }, TRANSACTION);
    },

    // The three below are the watcher's bookkeeping. Each is ONE statement
    // guarded on the status, never a read and then a write: a count started
    // on an order that became ready a moment ago, or a stamp on one its owner
    // just took down, simply finds no row.

    async setPending(id, since, priceUsd, now) {
      const set = await prisma.spotOrder.updateMany({
        where: { id, status: STATUS_TO_ROW.open, AND: [notNewerThan(since)] },
        data: pendingRow(since, priceUsd, now),
      });
      return set.count > 0;
    },

    async clearPending(ids, now, observedAt) {
      for (const some of chunks(ids, IDS_PER_STATEMENT)) {
        await prisma.spotOrder.updateMany({
          where: {
            id: { in: some },
            status: STATUS_TO_ROW.open,
            // Only where there is a count to drop: an order with none is not
            // written at all.
            OR: [{ pendingSince: { not: null } }, { pendingPriceUsd: { not: null } }],
            // And only a count no newer than the reading that drops it.
            ...(isTime(observedAt)
              ? { AND: [{ OR: [{ pendingSince: null }, { pendingSince: { lte: new Date(observedAt) } }] }] }
              : {}),
          },
          data: noPendingRow(now),
        });
      }
    },

    async stampChecked(ids, now, price) {
      const data = checkedRow(now, price);
      for (const some of chunks(ids, IDS_PER_STATEMENT)) {
        await prisma.spotOrder.updateMany({
          where: {
            id: { in: some },
            // Named with others, one mid-fill is left alone (ports.ts).
            status: { in: ids.length > 1 ? WATCHED_ROW_STATUSES : LIVE_ROW_STATUSES },
            ...(price && isTime(price.observedAt) ? { AND: [notNewerThan(price.observedAt)] } : {}),
          },
          data,
        });
      }
    },

    async stampSearched(id, now, nothing) {
      const where = { id, status: { in: WATCHED_ROW_STATUSES } };
      const looked = { fillSearchedAt: now, updatedAt: now };
      // (One guarded statement: a slide since then keeps what is noted of it.)
      const known =
        nothing === undefined
          ? { count: 0 }
          : await prisma.spotOrder.updateMany({ where: { ...where, fillAttempts: nothing }, data: patchToRow({ ...looked, attention: null }) });
      if (known.count === 0) await prisma.spotOrder.updateMany({ where, data: patchToRow(looked) });
    },

    async keepReport(id, claimId, ref, now, unsent = false) {
      // A claim, kept as one. One guarded statement, on a column no unique
      // rule covers: whatever another order was told, this one can be told it
      // too. A report holds nothing.
      const kept = await prisma.spotOrder.updateMany({
        where: {
          id,
          status: STATUS_TO_ROW.filling,
          fillClaimId: claimId,
          ...(unsent ? { executor: "signer", OR: [{ expiresAt: null }, { expiresAt: { gt: timeOf(now) } }] } : {}),
        },
        data: {
          fillReportedAt: timeOf(now),
          // A report with no name leaves the name an earlier one gave.
          ...(ref === null ? {} : { fillReportedRef: ref }),
          updatedAt: timeOf(now),
        },
      });
      return kept.count > 0;
    },

    async handTo(userId, ids, from, to, now) {
      if (ids.length === 0) return 0;
      return prisma.$transaction(async (tx): Promise<number> => {
        await boundWaits(tx);
        const its = { userId, status: { in: LIVE_ROW_STATUSES }, executor: from };
        const found = await tx.spotOrder.findMany({ where: { id: { in: [...ids] }, ...its } });
        let handed = 0;
        for (const { id } of found) {
          // (Its own guard once more: one that moved since is left as it is.)
          const did = await tx.spotOrder.updateMany({ where: { id, ...its }, data: patchToRow({ executor: to, updatedAt: now }) });
          if (did.count === 0) continue;
          await tx.spotOrderEvent.create({ data: eventRow(id, "handed", now, { detail: to }) });
          handed += 1;
        }
        return handed;
      }, TRANSACTION);
    },

    async readBook(place, now): Promise<CoinBook> {
      // Its page first and its swaps after: one that is written in between came with a
      // later turn, and what is worked out from this is not written then.
      const row = await prisma.spotOrderCoin.findUnique({ where: bookAt(place) });
      if (row === null) return rowsToBook(null, []);
      return rowsToBook(row, await prisma.spotOrderSwap.findMany({ where: { ...placeRow(place), ...swapsWhere(now) }, orderBy: FIRST_BEGUN_FIRST }));
    },

    async listBooks(userId, scope, now) {
      const rows = await prisma.spotOrderCoin.findMany({ where: { userId, ...booksWhere(scope) } });
      if (rows.length === 0) return [];
      const swaps = await prisma.spotOrderSwap.findMany({ where: { userId, ...swapsWhere(now) }, orderBy: FIRST_BEGUN_FIRST });
      const name = (p: CoinPlace) => [p.chain, p.network, p.wallet].join(" ");
      return rows
        .sort((a, b) => (name(a) < name(b) ? -1 : 1))
        .map((row) => ({ place: placeRow(row), book: rowsToBook(row, swaps.filter((s) => name(s) === name(row))) }));
    },

    async listUnbooked(userId, scope, limit) {
      const take = takeOf(limit);
      if (take === 0) return [];
      const rows = await prisma.spotOrder.findMany({
        where: {
          userId,
          status: { notIn: LIVE_ROW_STATUSES },
          bookedAt: null,
          AND: [scopeWhere(scope)],
          OR: [{ swappedRaw: { not: null } }, { filledAway: true, kind: { not: KIND_TO_ROW["limit-buy"] } }],
        },
        orderBy: FIRST_ENDED_FIRST,
        ...(take === null ? {} : { take }),
      });
      return rows.map(rowToRecord);
    },

    async keepBook(place, change, now) {
      return prisma.$transaction(async (tx) => {
        await boundWaits(tx);
        await lockAccount(tx, place.userId);
        return keepIn(tx, place, change, now);
      }, TRANSACTION);
    },

    async endSwaps(userId, ends, now) {
      if (ends.length === 0) return;
      await prisma.$transaction(async (tx) => {
        await boundWaits(tx);
        await lockAccount(tx, userId);
        for (const { key, units } of ends) {
          const swap = await tx.spotOrderSwap.findUnique({ where: { id: key } });
          if (!swap || swap.userId !== userId) continue;
          const book = await tx.spotOrderCoin.findUnique({ where: bookAt(swap) });
          const is = book && endedAs(rowToSwap(swap), units, rawOf(book.restRaw) ?? 0n);
          if (!book || !is) continue;
          await tx.spotOrderSwap.update({ where: { id: key }, data: { endedAt: timeOf(now), movedRaw: exactRaw(is.moved) } });
          await tx.spotOrderCoin.update({ where: bookAt(swap), data: { turn: book.turn + 1, restRaw: exactRaw(is.rest) ?? "0", updatedAt: timeOf(now) } });
        }
      }, TRANSACTION);
    },

    async note(id, type, detail, now) {
      // A history line belongs to an order: the table's foreign key refuses
      // one for an order that does not exist, and that refusal is thrown.
      await prisma.spotOrderEvent.create({ data: eventRow(id, type, now, { detail }) });
    },

    async soldAllSince(userId, of, detail) {
      const line = await prisma.spotOrderEvent.findFirst({
        where: { detail, order: { userId, chain: of.chain, address: of.address, kind: KIND_TO_ROW[of.kind], soldAll: true } },
        select: { orderId: true },
      });
      return line?.orderId ?? null;
    },
  };
}
