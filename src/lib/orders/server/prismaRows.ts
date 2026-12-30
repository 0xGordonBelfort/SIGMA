// Spot orders: where an order crosses into the database and comes back out.
// Pure: no database client, no clock, nothing that only a server may load, so
// prismaStore.check.ts runs every line of it under plain tsx. All that is
// taken from "@prisma/client" is types.
//
// prismaStore.ts is the statements and the transactions. What it has to get
// right with no database there to say so is in this file:
//
// 1. NAMES. The table spells a kind LIMIT_BUY and a status OPEN; the code
//    spells them "limit-buy" and "open", the phone chart's own spelling. Each
//    mapping is written out both ways and typed against both sides, so a kind
//    or a status added to one side and not the other fails to compile.
//
// 2. NUMBERS. The service works in JavaScript numbers; the table keeps exact
//    decimals of a fixed size. Two rules, and they pull opposite ways:
//      • What the OWNER asked for (the level, the size) is kept exactly or
//        not at all. A level that does not fit its column is refused here, by
//        name, and never rounded into a different order.
//      • What the WATCHER saw (a price) has no bound, and one absurd reading
//        must never undo the write it rides on. A price the column cannot
//        hold is left out and the move stands. That is the lesson of
//        `storedValue` in src/lib/alerts.ts, where an observed figure too
//        large for its column rolled back the trigger it was recorded with,
//        again on every pass, while the row went on looking healthy.
//    And one rule on the way back: NULL IS NOT ZERO. A column with nothing in
//    it comes back as null, never as 0.
//
// 3. WORDS THE TABLE KEEPS AS TEXT. closeReason, attention and executor are
//    text columns there and typed unions here. Read back, a value this build
//    does not know becomes null (for the executor, "notify": the one that
//    only tells the owner), so one unfamiliar row cannot take a list down.
//
// 4. WHICH ROWS ARE THIS DEPLOYMENT'S (scopeWhere), what a move's guarded
//    write compares (moveWhere), and how the database says "that value is
//    already taken" (uniqueViolation).

import type {
  Prisma,
  SpotOrder,
  SpotOrderAssetKind,
  SpotOrderCoin,
  SpotOrderKind,
  SpotOrderStatus,
  SpotOrderSwap,
} from "@prisma/client";

import { networkIn, swapsSince } from "../book";
import { REQUEST_RUNS_MS } from "../constants";
import type { InShares } from "../evaluate";
import { salesToAskAgain, wasBought } from "../exits";
import { startsFrom, type MoveInput, type MoveName, type OrderEventType } from "../machine";
import type { CoinBook, CoinPlace, CoinSwap, MoveGuard, NetworkScope, NewOrder } from "../ports";
import {
  LIVE_STATUSES,
  ONE_PER_ASSET,
  ORDER_KINDS,
  type CloseReason,
  type ExecutorId,
  type OrderAssetKind,
  type OrderAttention,
  type OrderKind,
  type OrderRecord,
  type OrderStatus,
} from "../types";

// ─────────────────────────── names ───────────────────────────

export const KIND_TO_ROW: Record<OrderKind, SpotOrderKind> = {
  "limit-buy": "LIMIT_BUY",
  "limit-sell": "LIMIT_SELL",
  "take-profit": "TAKE_PROFIT",
  "stop-loss": "STOP_LOSS",
};

export const KIND_FROM_ROW: Record<SpotOrderKind, OrderKind> = {
  LIMIT_BUY: "limit-buy",
  LIMIT_SELL: "limit-sell",
  TAKE_PROFIT: "take-profit",
  STOP_LOSS: "stop-loss",
};

export const STATUS_TO_ROW: Record<OrderStatus, SpotOrderStatus> = {
  open: "OPEN",
  triggered: "TRIGGERED",
  filling: "FILLING",
  filled: "FILLED",
  failed: "FAILED",
  cancelled: "CANCELLED",
  expired: "EXPIRED",
};

export const STATUS_FROM_ROW: Record<SpotOrderStatus, OrderStatus> = {
  OPEN: "open",
  TRIGGERED: "triggered",
  FILLING: "filling",
  FILLED: "filled",
  FAILED: "failed",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
};

export const ASSET_KIND_TO_ROW: Record<OrderAssetKind, SpotOrderAssetKind> = {
  launch: "LAUNCH",
  stock: "STOCK",
};

export const ASSET_KIND_FROM_ROW: Record<SpotOrderAssetKind, OrderAssetKind> = {
  LAUNCH: "launch",
  STOCK: "stock",
};

export function rowStatuses(statuses: readonly OrderStatus[]): SpotOrderStatus[] {
  return statuses.map((s) => STATUS_TO_ROW[s]);
}

/** The statuses an order can still act from, as the table spells them. */
export const LIVE_ROW_STATUSES: SpotOrderStatus[] = rowStatuses(LIVE_STATUSES);
/** The ones the watcher judges: waiting or ready, and not mid-fill. */
export const WATCHED_ROW_STATUSES: SpotOrderStatus[] = rowStatuses(["open", "triggered"]);

/** Where a move may start from, as the table spells it. Read from the
 *  machine's own table every time: the store has no list of its own to fall
 *  out of step with it. */
export function moveStartsFrom(move: MoveName, late = false): SpotOrderStatus[] {
  return rowStatuses(startsFrom(move, late));
}

// The three text columns. Each table is typed against its union, so a reason
// added to types.ts and not here fails to compile.
const CLOSE_REASONS: Record<CloseReason, true> = {
  user: true,
  replaced: true,
  "partner-filled": true,
  expired: true,
  unconfirmed: true,
};
const ATTENTIONS: Record<OrderAttention, true> = { "unconfirmed-attempt": true, "earlier-attempt": true };
const EXECUTORS: Record<ExecutorId, true> = { notify: true, signer: true, handed: true };

/** hasOwnProperty, not `in`: a row that says "constructor" names nothing. */
function known<T extends string>(table: Record<T, true>, value: string | null | undefined): T | null {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(table, value) ? (value as T) : null;
}

export function closeReasonOf(value: string | null | undefined): CloseReason | null {
  return known(CLOSE_REASONS, value);
}

export function attentionOf(value: string | null | undefined): OrderAttention | null {
  return known(ATTENTIONS, value);
}

/** An executor this build has never heard of is read as the one that fills
 *  nothing by itself. A row can then never be taken to mean more than this
 *  build can do with it. */
export function executorOf(value: string | null | undefined): ExecutorId {
  return known(EXECUTORS, value) ?? "notify";
}

// ─────────────────────────── numbers ───────────────────────────

/** A NUMERIC(precision, scale) column: `precision` digits in all, `scale` of
 *  them after the point. */
export interface DecimalColumn {
  precision: number;
  scale: number;
}

/** levelUsd and every price: twelve whole digits and eighteen places. */
export const PRICE_COLUMN: DecimalColumn = { precision: 30, scale: 18 };
/** sizeUsd: dollars to the millionth. */
export const SIZE_USD_COLUMN: DecimalColumn = { precision: 20, scale: 6 };
/** sizePct: a share to the hundredth of a percent. */
export const SIZE_PCT_COLUMN: DecimalColumn = { precision: 5, scale: 2 };
/** sizeTokens and filledTokens: whole tokens, twenty-two whole digits and
 *  eighteen places. */
export const TOKENS_COLUMN: DecimalColumn = { precision: 40, scale: 18 };
/** tpPct and slPct: gains to the hundredth of a percent. */
export const TP_PCT_COLUMN: DecimalColumn = { precision: 9, scale: 2 };
export const SL_PCT_COLUMN: DecimalColumn = { precision: 5, scale: 2 };
/** The two raw amounts: whole numbers as large as a chain's largest. */
export const RAW_COLUMN: DecimalColumn = { precision: 78, scale: 0 };

/**
 * A number as a whole count of the column's smallest unit (10^-scale),
 * rounded half away from zero, which is how PostgreSQL rounds a numeric: what
 * is sent is then exactly what is kept, and the database has nothing left to
 * round. Null when the number is not finite.
 *
 * Read from the number's SHORTEST decimal form (the digits JavaScript prints
 * for it), not from its binary expansion. 0.1 is kept as 0.100000000000000000
 * and never as 0.100000000000000006: the table shows what was asked for, and
 * reading it back gives the same number.
 */
export function toUnits(n: number, scale: number): bigint | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  if (n === 0) return 0n;
  // "1.2345e-7": with no argument, toExponential gives as many digits as it
  // takes to tell this number from its neighbours, and no more.
  const [mantissa, exponent] = Math.abs(n).toExponential().split("e");
  const digits = mantissa.replace(".", "");
  const shift = Number(exponent) - (digits.length - 1) + scale;
  let units: bigint;
  if (shift >= 0) {
    units = BigInt(digits) * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    units = (BigInt(digits) + divisor / 2n) / divisor;
  }
  return n < 0 ? -units : units;
}

/** A count of units as plain decimal text: never an exponent, always the
 *  column's own number of places. */
export function unitsText(units: bigint, scale: number): string {
  const negative = units < 0n;
  const body = (negative ? -units : units).toString().padStart(scale + 1, "0");
  const text = scale === 0 ? body : `${body.slice(0, body.length - scale)}.${body.slice(body.length - scale)}`;
  return negative ? `-${text}` : text;
}

/** Would the column take this many units without overflowing? */
export function fitsColumn(units: bigint, column: DecimalColumn): boolean {
  return (units < 0n ? -units : units) < 10n ** BigInt(column.precision);
}

/**
 * A figure the owner asked for (a level, a size), as the column keeps it.
 * THROWS when it is not a positive number the column can hold: a level that
 * would have to be clipped to fit is a different order from the one asked
 * for, so it is not kept at all. rules.ts already bounds these; this is what
 * stands behind that bound, and it says so in words before the database can
 * answer with a bare overflow.
 */
export function exactFigure(n: number, column: DecimalColumn, what: string): string {
  const units = toUnits(n, column.scale);
  if (units === null || units <= 0n || !fitsColumn(units, column)) {
    throw new Error(`spot orders: ${what} of ${String(n)} cannot be kept exactly, so it is not kept at all`);
  }
  return unitsText(units, column.scale);
}

/**
 * A price the watcher SAW, as the column keeps it, or null when the column
 * cannot hold it (it is not a positive number, it is too large, or it is so
 * small that it would be kept as zero, and a price of zero was never seen).
 * Null loses only the record of the figure. Sending it anyway would raise
 * "numeric field overflow" inside the transaction and take the status change,
 * the bell row and the history line down with it.
 */
export function seenPrice(n: number | null | undefined, column: DecimalColumn = PRICE_COLUMN): string | null {
  if (n === null || n === undefined) return null;
  const units = toUnits(n, column.scale);
  if (units === null || units <= 0n || !fitsColumn(units, column)) return null;
  return unitsText(units, column.scale);
}

/**
 * The price an order was placed against. Its column takes no NULL, so a
 * reading outside the column is kept as the nearest figure the column CAN
 * hold (its largest, or its smallest above zero) and the order is still
 * placed: the level was judged against the real reading before it got here.
 * THROWS only when there is no reading at all (not a positive number): a
 * placement with no price was never judged.
 */
export function placedPrice(n: number, column: DecimalColumn = PRICE_COLUMN): string {
  const units = toUnits(n, column.scale);
  if (units === null || !(n > 0)) {
    throw new Error(`spot orders: an order is placed against a price, and ${String(n)} is not one`);
  }
  const largest = 10n ** BigInt(column.precision) - 1n;
  const kept = units < 1n ? 1n : units > largest ? largest : units;
  return unitsText(kept, column.scale);
}

/** A raw on-chain amount as the column keeps it. Null stays null, and an
 *  amount longer than the column (no chain has one) is left out, as a price
 *  is, so that it cannot undo the fill it came with. */
export function rawAmount(value: bigint | null | undefined): string | null {
  if (typeof value !== "bigint") return null;
  return fitsColumn(value, RAW_COLUMN) ? value.toString() : null;
}

/** What is set aside for an order: exactly, or the order is not kept. */
export function exactRaw(value: bigint | null): string | null {
  const kept = rawAmount(value);
  if (kept === null && value !== null) throw new Error("spot orders: that amount cannot be kept");
  return kept;
}

/** Decimal | null to number | null, WITHOUT turning null into 0. */
export function numberOf(d: Prisma.Decimal | null | undefined): number | null {
  if (d === null || d === undefined) return null;
  const n = Number(d.toString());
  return Number.isFinite(n) ? n : null;
}

/** A column that takes no NULL. Should one ever fail to read, it comes back
 *  as NaN, which every rule downstream refuses to judge, and never as a 0
 *  that would be read as a level. */
function requiredNumber(d: Prisma.Decimal): number {
  return numberOf(d) ?? Number.NaN;
}

/** A whole-number column to a bigint. toFixed, not toString: a long amount
 *  must not come back spelled with an exponent. */
export function rawOf(d: Prisma.Decimal | null | undefined): bigint | null {
  if (d === null || d === undefined) return null;
  const text = d.toFixed();
  return /^-?\d+$/.test(text) ? BigInt(text) : null;
}

// ─────────────────────────── times ───────────────────────────

/** 9999-12-31T23:59:59.999Z. Past it a date no longer prints as the plain
 *  ISO text the client sends. */
const LAST_TIME_MS = 253_402_300_799_999;

/** Milliseconds the table can keep as a time. */
export function isTime(ms: unknown): ms is number {
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 && ms <= LAST_TIME_MS;
}

/** THROWS on what is not a time. Every time the store writes is a clock's
 *  reading that the service already checked; one that is not is a bug, and
 *  writing something else in its place would hide it. */
export function timeOf(ms: number): Date {
  if (!isTime(ms)) throw new Error(`spot orders: ${String(ms)} is not a time`);
  return new Date(ms);
}

function maybeTime(ms: number | null): Date | null {
  return ms === null ? null : timeOf(ms);
}

export function msOf(date: Date | null | undefined): number | null {
  if (!date) return null;
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

// ─────────────────────────── a row, read ───────────────────────────

export function rowToRecord(row: SpotOrder): OrderRecord {
  return {
    id: row.id,
    userId: row.userId,
    assetKind: ASSET_KIND_FROM_ROW[row.assetKind],
    chain: row.chain,
    evmChainId: row.evmChainId,
    cluster: row.cluster,
    address: row.address,
    label: row.label,
    kind: KIND_FROM_ROW[row.kind],
    levelUsd: requiredNumber(row.levelUsd),
    sizeUsd: numberOf(row.sizeUsd),
    sizePct: numberOf(row.sizePct),
    sizeTokens: numberOf(row.sizeTokens),
    tpPct: numberOf(row.tpPct),
    slPct: numberOf(row.slPct),
    parentId: row.parentId,
    slippageBps: row.slippageBps,
    wallet: row.wallet,
    payMostRaw: rawOf(row.payMostRaw),
    swappedRaw: rawOf(row.swappedRaw),
    placedPriceUsd: requiredNumber(row.placedPriceUsd),
    sharesPerToken: numberOf(row.sharesPerToken),
    status: STATUS_FROM_ROW[row.status],
    executor: executorOf(row.executor),
    linkId: row.linkId,
    expiresAt: msOf(row.expiresAt),

    pendingSince: msOf(row.pendingSince),
    pendingPriceUsd: numberOf(row.pendingPriceUsd),
    lastCheckedAt: msOf(row.lastCheckedAt),
    lastPriceUsd: numberOf(row.lastPriceUsd),
    lastPriceAt: msOf(row.lastPriceAt),

    triggeredAt: msOf(row.triggeredAt),
    triggeredPriceUsd: numberOf(row.triggeredPriceUsd),
    triggerCount: row.triggerCount,
    lastNotifiedAt: msOf(row.lastNotifiedAt),

    fillClaimId: row.fillClaimId,
    fillWallet: row.fillWallet,
    fillTokens: numberOf(row.fillTokens),
    fillStartedAt: msOf(row.fillStartedAt),
    fillEndedAt: msOf(row.fillEndedAt),
    fillAttempts: row.fillAttempts,
    fillReportedAt: msOf(row.fillReportedAt),
    fillReportedRef: row.fillReportedRef,
    fillSearchedAt: msOf(row.fillSearchedAt),
    fillRef: row.fillRef,
    attention: attentionOf(row.attention),
    filledAt: msOf(row.filledAt),
    filledPriceUsd: numberOf(row.filledPriceUsd),
    filledTokensRaw: rawOf(row.filledTokensRaw),
    filledQuoteRaw: rawOf(row.filledQuoteRaw),
    filledTokens: numberOf(row.filledTokens),
    filledUsd: numberOf(row.filledUsd),
    filledWallet: row.filledWallet,
    soldAll: row.soldAll,
    filledAway: row.filledAway,
    putAwayAt: msOf(row.putAwayAt),
    bookedAt: msOf(row.bookedAt),

    closedAt: msOf(row.closedAt),
    closeReason: closeReasonOf(row.closeReason),
    askedAt: msOf(row.askedAt) ?? 0,
    createdAt: msOf(row.createdAt) ?? 0,
    updatedAt: msOf(row.updatedAt) ?? 0,
  };
}

// ─────────────────────────── a row, written ───────────────────────────

/** Does the size fit the kind? A buy is sized in dollars; a limit sell in
 *  dollars or as a share, never both; a take profit and a stop loss as a
 *  share, or, where a limit buy carried them, in tokens. Tokens and a parent
 *  come together, and with nothing else. The table's own rule
 *  ("SpotOrder_size_check"), in the same words. */
function sizeFitsKind(order: Pick<NewOrder, "kind" | "sizeUsd" | "sizePct" | "sizeTokens" | "parentId">): boolean {
  if ((order.parentId === null) !== (order.sizeTokens === null)) return false;
  switch (order.kind) {
    case "limit-buy":
      return order.sizeUsd !== null && order.sizePct === null && order.sizeTokens === null;
    case "limit-sell":
      return (order.sizeUsd === null) !== (order.sizePct === null) && order.sizeTokens === null;
    case "take-profit":
    case "stop-loss":
      return order.sizeUsd === null && (order.sizePct === null) !== (order.sizeTokens === null);
  }
}

/** A launch's limit buy says how much of its chain's coin is set aside for it, and
 *  nothing but a buy does; and dollars are made into that coin for nothing else
 *  ("SpotOrder_set_aside_check"). */
function setAsideFitsKind(order: Pick<NewOrder, "assetKind" | "kind" | "payMostRaw" | "swappedRaw">): boolean {
  if (order.payMostRaw === null) return order.swappedRaw === null && !(order.kind === "limit-buy" && order.assetKind === "launch");
  return order.kind === "limit-buy" && order.payMostRaw > 0n && (order.swappedRaw === null || (order.swappedRaw > 0n && order.swappedRaw <= order.payMostRaw));
}

/** Only a limit buy carries a take profit and a stop of its own: a gain, and a
 *  loss of less than all of it ("SpotOrder_exits_check"). */
function exitsFitKind(order: Pick<NewOrder, "kind" | "tpPct" | "slPct">): boolean {
  if (order.tpPct === null && order.slPct === null) return true;
  return (
    order.kind === "limit-buy" &&
    (order.tpPct === null || order.tpPct > 0) &&
    (order.slPct === null || (order.slPct > -100 && order.slPct < 0))
  );
}

/**
 * A new order as its row. Every figure is settled here, before any statement
 * runs, so an order that cannot be kept is refused with nothing written and
 * nothing asked. What the table's own checks would turn away is turned away
 * here first and by name, as the in-memory store turns it away: the service
 * never sends such an order (rules.ts bounds every figure), and a caller that
 * skipped the rules meets the same wall on both stores.
 *
 * The last two times are the service's `now`, written by hand. Left to the database's
 * default and the client's own clock they would be two other clocks, and an
 * order's createdAt would no longer be the moment its level was judged.
 */
export function newOrderRow(
  order: NewOrder,
  idempotencyKey: string,
  linkId: string | null,
  now: number
): Prisma.SpotOrderUncheckedCreateInput {
  // The table's one-live-exit rule reads "no network" and a network of 0 (or
  // of "") as the same asset. The store's own lookups do not, so a row that
  // said either could slip past the lookup and be stopped only by the index.
  // Neither is a network; a resolver that hands one over has a bug.
  if (order.evmChainId === 0 || order.cluster === "") {
    throw new Error("spot orders: an order's network is a real one or none at all");
  }
  if (!sizeFitsKind(order)) throw new Error(`spot orders: a ${order.kind} cannot be kept with that size`);
  if (order.sizePct !== null && !(order.sizePct <= 100)) {
    throw new Error("spot orders: a share is over nothing and at most the whole position");
  }
  if (!setAsideFitsKind(order)) throw new Error(`spot orders: a ${order.kind} cannot be kept with that much set aside`);
  if (!exitsFitKind(order)) throw new Error(`spot orders: a ${order.kind} cannot be kept with those exits`);
  if (!Number.isInteger(order.slippageBps) || order.slippageBps < 0) {
    throw new Error("spot orders: that slippage cannot be kept");
  }
  if ((order.assetKind === "stock") !== (order.sharesPerToken !== null)) {
    throw new Error("spot orders: a stock's order says how many shares a token stands for, and no other does");
  }
  const at = timeOf(now);
  const placed = placedPrice(order.placedPriceUsd);
  return {
    userId: order.userId,
    idempotencyKey,
    assetKind: ASSET_KIND_TO_ROW[order.assetKind],
    chain: order.chain,
    evmChainId: order.evmChainId,
    cluster: order.cluster,
    address: order.address,
    label: order.label,
    kind: KIND_TO_ROW[order.kind],
    levelUsd: exactFigure(order.levelUsd, PRICE_COLUMN, "a level"),
    sizeUsd: order.sizeUsd === null ? null : exactFigure(order.sizeUsd, SIZE_USD_COLUMN, "a size"),
    sizePct: order.sizePct === null ? null : exactFigure(order.sizePct, SIZE_PCT_COLUMN, "a share"),
    sizeTokens: order.sizeTokens === null ? null : exactFigure(order.sizeTokens, TOKENS_COLUMN, "a size in tokens"),
    tpPct: order.tpPct === null ? null : exactFigure(order.tpPct, TP_PCT_COLUMN, "a gain"),
    // A loss is kept as what it is, under zero; its figure is settled like any.
    slPct: order.slPct === null ? null : `-${exactFigure(-order.slPct, SL_PCT_COLUMN, "a loss")}`,
    parentId: order.parentId,
    slippageBps: order.slippageBps,
    wallet: order.wallet,
    payMostRaw: exactRaw(order.payMostRaw),
    swappedRaw: exactRaw(order.swappedRaw),
    placedPriceUsd: placed,
    sharesPerToken: order.sharesPerToken === null ? null : sharesText(order.sharesPerToken),
    // The first reading it has been judged against is the one it was placed on.
    lastPriceUsd: placed,
    lastPriceAt: timeOf(order.placedPriceAt),
    status: STATUS_TO_ROW.open,
    executor: order.executor,
    linkId,
    expiresAt: maybeTime(order.expiresAt),
    askedAt: timeOf(order.askedAt),
    createdAt: at,
    updatedAt: at,
  };
}

type RowPatch = Prisma.SpotOrderUncheckedUpdateManyInput;

/** What an order IS. No move changes these, and a patch that names one is a
 *  bug that must stop here, not reach the table. */
function fixed(field: string): (value: unknown, row: RowPatch) => void {
  return () => {
    throw new Error(`spot orders: a move cannot change an order's ${field}`);
  };
}

/**
 * One writer for EVERY field of an order. The type makes that literal: a
 * field added to OrderRecord without a line here fails to compile. So the
 * day machine.ts gives a move a new field to write, the store either writes
 * it or does not build; it can never drop it in silence and leave the
 * in-memory store, which applies the same patch whole, the only one right.
 */
const PATCH_WRITERS: { [K in keyof OrderRecord]-?: (value: OrderRecord[K], row: RowPatch) => void } = {
  id: fixed("id"),
  userId: fixed("account"),
  assetKind: fixed("asset"),
  chain: fixed("chain"),
  evmChainId: fixed("network"),
  cluster: fixed("network"),
  address: fixed("address"),
  label: fixed("label"),
  kind: fixed("kind"),
  levelUsd: fixed("level"),
  sizeUsd: fixed("size"),
  sizePct: fixed("size"),
  sizeTokens: fixed("size"),
  tpPct: fixed("exits"),
  slPct: fixed("exits"),
  parentId: fixed("parent"),
  slippageBps: fixed("slippage"),
  wallet: fixed("wallet"),
  payMostRaw: fixed("money set aside"),
  swappedRaw: fixed("money swapped for it"),
  placedPriceUsd: fixed("placed price"),
  sharesPerToken: fixed("shares"),
  createdAt: fixed("creation time"),

  status: (v, row) => {
    row.status = STATUS_TO_ROW[v];
  },
  executor: (v, row) => {
    row.executor = v;
  },
  linkId: (v, row) => {
    row.linkId = v;
  },
  expiresAt: (v, row) => {
    row.expiresAt = maybeTime(v);
  },

  pendingSince: (v, row) => {
    row.pendingSince = maybeTime(v);
  },
  pendingPriceUsd: (v, row) => {
    row.pendingPriceUsd = seenPrice(v);
  },
  lastCheckedAt: (v, row) => {
    row.lastCheckedAt = maybeTime(v);
  },
  lastPriceUsd: (v, row) => {
    row.lastPriceUsd = seenPrice(v);
  },
  lastPriceAt: (v, row) => {
    row.lastPriceAt = maybeTime(v);
  },

  triggeredAt: (v, row) => {
    row.triggeredAt = maybeTime(v);
  },
  triggeredPriceUsd: (v, row) => {
    row.triggeredPriceUsd = seenPrice(v);
  },
  triggerCount: (v, row) => {
    row.triggerCount = v;
  },
  lastNotifiedAt: (v, row) => {
    row.lastNotifiedAt = maybeTime(v);
  },

  fillClaimId: (v, row) => {
    row.fillClaimId = v;
  },
  // Exactly or not at all: a slide whose count was left out would be told to
  // sell its share of everything there is, another plan's tokens with it.
  fillTokens: (v, row) => {
    row.fillTokens = v === null ? null : exactFigure(v, TOKENS_COLUMN, "a slide's size in tokens");
  },
  fillWallet: (v, row) => {
    row.fillWallet = v;
  },
  fillStartedAt: (v, row) => {
    row.fillStartedAt = maybeTime(v);
  },
  fillEndedAt: (v, row) => {
    row.fillEndedAt = maybeTime(v);
  },
  fillAttempts: (v, row) => {
    row.fillAttempts = v;
  },
  fillReportedAt: (v, row) => {
    row.fillReportedAt = maybeTime(v);
  },
  fillReportedRef: (v, row) => {
    row.fillReportedRef = v;
  },
  fillSearchedAt: (v, row) => {
    row.fillSearchedAt = maybeTime(v);
  },
  fillRef: (v, row) => {
    row.fillRef = v;
  },
  attention: (v, row) => {
    row.attention = v;
  },
  filledAt: (v, row) => {
    row.filledAt = maybeTime(v);
  },
  filledPriceUsd: (v, row) => {
    row.filledPriceUsd = seenPrice(v);
  },
  filledTokensRaw: (v, row) => {
    row.filledTokensRaw = rawAmount(v);
  },
  filledQuoteRaw: (v, row) => {
    row.filledQuoteRaw = rawAmount(v);
  },
  filledUsd: (v, row) => {
    row.filledUsd = seenPrice(v, SIZE_USD_COLUMN);
  },
  filledTokens: (v, row) => {
    row.filledTokens = seenPrice(v, TOKENS_COLUMN);
  },
  filledWallet: (v, row) => {
    row.filledWallet = v;
  },
  soldAll: (v, row) => {
    row.soldAll = v;
  },
  filledAway: (v, row) => {
    row.filledAway = v;
  },
  putAwayAt: (v, row) => {
    row.putAwayAt = maybeTime(v);
  },
  bookedAt: (v, row) => {
    row.bookedAt = maybeTime(v);
  },

  closedAt: (v, row) => {
    row.closedAt = maybeTime(v);
  },
  closeReason: (v, row) => {
    row.closeReason = v;
  },
  askedAt: (v, row) => {
    row.askedAt = timeOf(v);
  },
  updatedAt: (v, row) => {
    row.updatedAt = timeOf(v);
  },
};

/**
 * What a move writes (machine.ts `movePatch`), as the columns it sets. Only
 * the fields the patch names: a field it leaves out is left alone, and one it
 * sets to null is written as NULL.
 */
export function patchToRow(patch: Partial<OrderRecord>): RowPatch {
  const row: RowPatch = {};
  const writers = PATCH_WRITERS as unknown as Record<string, (value: unknown, row: RowPatch) => void>;
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(writers, field)) {
      throw new Error(`spot orders: a move names "${field}", and no column is written for it`);
    }
    writers[field](value, row);
  }
  return row;
}

/**
 * A move as the table can keep it. One thing only: a fill whose proof gives
 * no usable time is kept with the time the proof was FOUND. The table holds
 * a filled order to having its trade and a time, and a proved trade with a
 * broken timestamp is still a proved trade: refusing it would leave the
 * order "filling" on every later look, with its partner still armed.
 */
export function keepable(input: MoveInput, now: number): MoveInput {
  return input.type === "fill" && !isTime(input.at) ? { ...input, at: now } : input;
}

/** What a move's history line says beyond its name, and the price it was
 *  written at where the move had one. Never the claim: that token is the one
 *  thing only the slide's holder may know. */
export function moveLine(input: MoveInput): { priceUsd: number | null; detail: string | null } {
  switch (input.type) {
    case "trigger":
      return { priceUsd: input.priceUsd, detail: null };
    case "fill":
      return { priceUsd: input.priceUsd, detail: input.ref };
    case "recover":
      return { priceUsd: null, detail: input.ref };
    case "release":
      return { priceUsd: null, detail: input.attention };
    case "cancel":
    case "fail":
      return { priceUsd: null, detail: input.reason };
    case "hand-back":
      return { priceUsd: null, detail: `${input.executor}: ${input.why}` };
    case "rearm":
    case "claim":
    case "expire":
      return { priceUsd: null, detail: null };
  }
}

/** One line of an order's history, as its row. The price is one the watcher
 *  saw, so it follows the watcher's rule: left out if the column cannot hold
 *  it, never allowed to undo the move it is the record of. */
export function eventRow(
  orderId: string,
  type: OrderEventType,
  now: number,
  more: { priceUsd?: number | null; detail?: string | null; notificationId?: string | null } = {}
): Prisma.SpotOrderEventUncheckedCreateInput {
  return {
    orderId,
    type,
    priceUsd: seenPrice(more.priceUsd),
    detail: more.detail ?? null,
    notificationId: more.notificationId ?? null,
    createdAt: timeOf(now),
  };
}

/** Only a row that has not been judged against a reading newer than this one:
 *  a slow look's older reading is never laid over what a newer one saw. */
export function notNewerThan(observedAt: number): Prisma.SpotOrderWhereInput {
  return { OR: [{ lastPriceAt: null }, { lastPriceAt: { lte: timeOf(observedAt) } }] };
}

/** How many shares a token stands for, as the column keeps it. Read back and
 *  sent again it is the same text: a split is written only on an order that is
 *  still in the shares it was read in, and that is asked of the column. */
export const sharesText = (shares: number): string => exactFigure(shares, PRICE_COLUMN, "a count of shares");

/** The figures of an order whose stock has split, in the new shares, with the
 *  reading that showed it. The one write that changes a level: it is the same
 *  level, in other shares. */
export function inSharesRow(next: InShares, price: { priceUsd: number; observedAt: number }, now: number): RowPatch {
  return {
    sharesPerToken: sharesText(next.sharesPerToken ?? Number.NaN),
    levelUsd: exactFigure(next.levelUsd, PRICE_COLUMN, "a level"),
    placedPriceUsd: placedPrice(next.placedPriceUsd),
    triggeredPriceUsd: seenPrice(next.triggeredPriceUsd),
    lastPriceUsd: seenPrice(price.priceUsd),
    lastPriceAt: timeOf(price.observedAt),
    pendingSince: null,
    pendingPriceUsd: null,
    updatedAt: timeOf(now),
  };
}

/** The first sighting of a level: the count starts. */
export function pendingRow(since: number, priceUsd: number, now: number): RowPatch {
  return { pendingSince: timeOf(since), pendingPriceUsd: seenPrice(priceUsd), updatedAt: timeOf(now) };
}

/** The count dropped. */
export function noPendingRow(now: number): RowPatch {
  return { pendingSince: null, pendingPriceUsd: null, updatedAt: timeOf(now) };
}

/**
 * "These orders were looked at." With a price, the pair it was judged
 * against: the figure and when it was read, written together or not at all,
 * so an older figure is never left standing beside a newer time. A figure the
 * column cannot hold is written as NULL beside its time: the order WAS judged
 * against a fresh price, and only the record of the figure is lost.
 */
export function checkedRow(now: number, price: { priceUsd: number; observedAt: number } | null): RowPatch {
  const row: RowPatch = { lastCheckedAt: timeOf(now), updatedAt: timeOf(now) };
  if (price && isTime(price.observedAt)) {
    row.lastPriceUsd = seenPrice(price.priceUsd);
    row.lastPriceAt = timeOf(price.observedAt);
  }
  return row;
}

// ─────────────────────────── which rows ───────────────────────────

/** The asset's own take profits and stops, and not one that a limit buy
 *  carried. */
const OWN_PAIR: Prisma.SpotOrderWhereInput = {
  kind: { in: ORDER_KINDS.filter((k) => ONE_PER_ASSET[k]).map((k) => KIND_TO_ROW[k]) },
  parentId: null,
};

/** The limit orders' kinds, as the table spells them: the ones an asset may have
 *  only so many of (constants.ts `MAX_LIMIT_ORDERS_PER_ASSET`). */
export const LIMIT_ROW_KINDS: SpotOrderKind[] = ORDER_KINDS.filter((k) => !ONE_PER_ASSET[k]).map((k) => KIND_TO_ROW[k]);

/** The limit buys that have filled and are still held: exits.ts `isHeld`, as
 *  the table has it. (`prismaStore.check.ts` holds the two to each other.) */
export const HELD_ROWS: Prisma.SpotOrderWhereInput = {
  kind: KIND_TO_ROW["limit-buy"],
  assetKind: ASSET_KIND_TO_ROW.launch,
  status: STATUS_TO_ROW.filled,
  putAwayAt: null,
};

/** The buys that a sale of everything may have left: the ones that are held,
 *  and the ones that are being made. Of each of them exits.ts `outlives` says
 *  whether it did. */
export const MAY_OUTLIVE: Prisma.SpotOrderWhereInput = {
  kind: KIND_TO_ROW["limit-buy"],
  assetKind: ASSET_KIND_TO_ROW.launch,
  OR: [{ status: STATUS_TO_ROW.filled, putAwayAt: null }, { status: STATUS_TO_ROW.filling }],
};

/** Made from this wallet, as far as both are known. */
const sameWallet = (wallet: string | null): Prisma.SpotOrderWhereInput =>
  wallet === null ? {} : { OR: [{ filledWallet: null }, { filledWallet: wallet }] };

/**
 * Which of an account's held buys does this fill end? The one that carried it,
 * where it is an exit; and for a sell that left nothing every buy on this asset
 * that went with it (exits.ts `goneWith`). Null when it ends none. `filled`: the
 * order as its fill was written.
 */
export function buysEndedBy(
  filled: Pick<OrderRecord, "parentId" | "chain" | "address" | "evmChainId" | "cluster" | "soldAll" | "filledAt" | "filledWallet">
): Prisma.SpotOrderWhereInput | null {
  const sold: Prisma.SpotOrderWhereInput[] = [];
  if (filled.parentId !== null) sold.push({ id: filled.parentId });
  if (filled.soldAll && filled.filledAt !== null) {
    sold.push({ ...assetWhere(filled), filledAt: { lt: timeOf(filled.filledAt) }, ...sameWallet(filled.filledWallet) });
  }
  return sold.length === 0 ? null : { AND: [HELD_ROWS, { OR: sold }] };
}

/** The same rule from the other side: an account's sells that took what this
 *  buy brought in, before anybody could prove the buy. Null where there is
 *  nothing to ask: an order that is not a buy that is held once it fills. */
export function salesThatTook(
  buy: Pick<
    OrderRecord,
    "assetKind" | "kind" | "status" | "chain" | "address" | "evmChainId" | "cluster" | "filledAt" | "filledWallet"
  >
): Prisma.SpotOrderWhereInput | null {
  if (!wasBought(buy) || buy.filledAt === null) return null;
  return {
    ...assetWhere(buy),
    status: STATUS_TO_ROW.filled,
    soldAll: true,
    filledAt: { gt: timeOf(buy.filledAt) },
    ...sameWallet(buy.filledWallet),
  };
}

/** Does this fill leave the asset's own take profit and stop nothing to sell?
 *  Then these are the ones it ends (exits.ts `overWith`), unless a buy outlives
 *  it. Null when it ends none. `filled`: the order as its fill was written. */
export function pairEndedBy(
  filled: Pick<OrderRecord, "chain" | "address" | "evmChainId" | "cluster" | "soldAll" | "filledAt">
): Prisma.SpotOrderWhereInput | null {
  if (!filled.soldAll || filled.filledAt === null) return null;
  return { ...assetWhere(filled), ...OWN_PAIR, createdAt: { lt: timeOf(filled.filledAt) } };
}

/** The same rule from the other side, as this take profit's or stop's slide is
 *  let go: the account's sales that have left it nothing meanwhile (exits.ts
 *  `overMeanwhile`), unless a buy outlives them. Null for any other order. */
export function salesThatEnded(
  order: Pick<OrderRecord, "kind" | "parentId" | "chain" | "address" | "evmChainId" | "cluster" | "createdAt" | "fillStartedAt">
): Prisma.SpotOrderWhereInput | null {
  if (!ONE_PER_ASSET[order.kind] || order.parentId !== null) return null;
  return {
    ...assetWhere(order),
    status: STATUS_TO_ROW.filled,
    soldAll: true,
    filledAt: { gt: timeOf(order.createdAt) },
    closedAt: { gte: timeOf(Math.max(0, (order.fillStartedAt ?? 0) - REQUEST_RUNS_MS)) },
  };
}

/** As a slide comes to its end, whatever became of it: the account's sales of
 *  everything that are to be asked about once more (exits.ts
 *  `salesToAskAgain`). Null: there is nothing to ask. */
export function salesAskedAgain(
  slid: Pick<
    OrderRecord,
    "assetKind" | "kind" | "status" | "soldAll" | "attention" | "fillStartedAt" | "chain" | "address" | "evmChainId" | "cluster"
  >
): Prisma.SpotOrderWhereInput | null {
  const since = salesToAskAgain(slid);
  return since === null ? null : { ...assetWhere(slid), status: STATUS_TO_ROW.filled, soldAll: true, closedAt: { gte: timeOf(since) } };
}

/** What says of a take profit or a stop that its owner has asked for something
 *  else since it was asked for: rules.ts `askedAgain`, of all there are of its
 *  kind, as the table has it. */
export function askedSince(
  order: Pick<OrderRecord, "kind" | "chain" | "address" | "evmChainId" | "cluster" | "askedAt">
): Prisma.SpotOrderWhereInput {
  return { ...assetWhere(order), kind: KIND_TO_ROW[order.kind], parentId: null, askedAt: { gt: timeOf(order.askedAt) } };
}

/**
 * The orders this deployment's networks own. One database serves more than
 * one network, and an order belongs to the network it was placed on.
 *
 *   a stock            always: it is the main network's, and everyone's
 *   a Solana order     only on this cluster
 *   a Robinhood order  only on this Robinhood network
 *   any other chain    nobody's here
 *
 * With no Robinhood network here (`evmChainId` null) the Robinhood arm is
 * left out altogether. Written as `evmChainId: null` it would ask for rows
 * whose network IS NULL and claim a Robinhood order of unknown network as
 * this deployment's; the house rule for such a row is that it is nobody's
 * (src/lib/launchpad/evmNetwork.ts).
 */
export function scopeWhere(scope: NetworkScope): Prisma.SpotOrderWhereInput {
  const arms: Prisma.SpotOrderWhereInput[] = [
    { assetKind: ASSET_KIND_TO_ROW.stock },
    { chain: "solana", cluster: scope.cluster },
  ];
  if (scope.evmChainId !== null) arms.push({ chain: "robinhood", evmChainId: scope.evmChainId });
  return { OR: arms };
}

/** "This asset" is the chain, the address AND the network: the same address
 *  on another network is another asset. A null here asks for IS NULL. */
export function assetWhere(
  asset: Pick<NewOrder, "chain" | "address" | "evmChainId" | "cluster">
): Prisma.SpotOrderWhereInput {
  return { chain: asset.chain, address: asset.address, evmChainId: asset.evmChainId, cluster: asset.cluster };
}

/** The kinds a take profit or a stop loss is paired with: the other kinds
 *  that are one to an asset. None for a limit order. */
export function partnerKinds(kind: OrderKind): SpotOrderKind[] {
  if (!ONE_PER_ASSET[kind]) return [];
  return ORDER_KINDS.filter((k) => ONE_PER_ASSET[k] && k !== kind).map((k) => KIND_TO_ROW[k]);
}

/**
 * The compare half of a move's compare-and-set: the row is written only if
 * it is still the order, still in a status the move starts from, still the
 * guard's, and still as the patch saw it.
 *
 * That last part is the two counters. `movePatch` computes "one more than I
 * read" for the times an order became ready and the slides it has had; if
 * two other moves landed between this move's read and its write and left the
 * status where it began (ready, then waiting again), a write of the stale
 * count would undo one of them. Compared here, that write finds no row and
 * the move is told what every loser of a race is told: someone else moved it.
 *
 * (A slide taken back is held to the count too: the time it writes back is
 * the one it read, and must not be laid over a newer slide's. And a slide let
 * go is held to its own claim, named by the guard or not, for the same reason:
 * the time it ended may be one it read.)
 *
 * The guard's other fields are the same idea for a DECISION made on an older
 * copy of the order: a level confirmed against a sighting that has since been
 * dropped, a slide let go because nothing had been reported when a report has
 * since come in, a new slide begun on an order that has had another, or been
 * given a warning, since it was read. Compared here, in the write, the change
 * wins.
 */
export function moveWhere(
  id: string,
  move: MoveName,
  guard: MoveGuard,
  seen: Pick<OrderRecord, "triggerCount" | "fillAttempts" | "fillClaimId">,
  late = false
): Prisma.SpotOrderWhereInput {
  return {
    id,
    status: { in: moveStartsFrom(move, late) },
    ...(guard.userId !== undefined ? { userId: guard.userId } : {}),
    ...(guard.claimId !== undefined
      ? { fillClaimId: guard.claimId }
      : move === "release"
        ? { fillClaimId: seen.fillClaimId }
        : {}),
    ...(guard.pendingSince !== undefined ? { pendingSince: maybeTime(guard.pendingSince) } : {}),
    ...(guard.triggerCount !== undefined ? { triggerCount: guard.triggerCount } : {}),
    ...(guard.reportedAt !== undefined ? { fillReportedAt: maybeTime(guard.reportedAt) } : {}),
    ...(move === "trigger" ? { triggerCount: seen.triggerCount } : {}),
    ...(guard.fillAttempts !== undefined || move === "claim" || move === "recover"
      ? { fillAttempts: guard.fillAttempts ?? seen.fillAttempts }
      : {}),
    ...(guard.attention !== undefined ? { attention: guard.attention } : {}),
    ...(guard.notifiedAt !== undefined ? { lastNotifiedAt: maybeTime(guard.notifiedAt) } : {}),
    ...(guard.executor !== undefined ? { executor: guard.executor } : {}),
  };
}

/** The largest `take` the client accepts (a 32-bit whole number). */
const MOST_ROWS = 2_147_483_647;

/**
 * A list's size as the client may be handed it: a whole number of rows, or
 * null for "every row". It is the in-memory store's own reading of a limit,
 * case for case: a fraction is cut down, a limit under zero or one that is
 * not a number is nothing at all. Handed to the client as it came, a negative
 * `take` would mean "from the other end", which no caller of a store ever
 * means. The one case that store has no need of: a limit larger than the
 * client can be handed is larger than any table, so it is left off.
 */
export function takeOf(limit: number): number | null {
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return 0;
  return limit > MOST_ROWS ? null : Math.floor(limit);
}

// ─────────────────────────── a wallet's book ───────────────────────────

/** The one wallet, and nothing else of what it is named with. */
export const placeRow = ({ userId, chain, network, wallet }: CoinPlace): CoinPlace => ({ userId, chain, network, wallet });

/** The books of this deployment's networks (`scopeWhere`). */
export function booksWhere(scope: NetworkScope): Prisma.SpotOrderCoinWhereInput {
  return { OR: ["solana", "robinhood"].map((chain) => ({ chain, network: networkIn(chain, scope) })).filter((o): o is { chain: string; network: string } => o.network !== null) };
}

/** The swaps that a book is read with (book.ts). */
export function swapsWhere(now: number): Prisma.SpotOrderSwapWhereInput {
  return { OR: [{ endedAt: null }, { endedAt: { gt: timeOf(swapsSince(now)) } }] };
}

export const rowToSwap = (row: SpotOrderSwap): CoinSwap => ({
  key: row.id,
  back: row.back,
  units: rawOf(row.unitsRaw) ?? 0n,
  needs: rawOf(row.needsRaw),
  askKey: row.askKey,
  begunAt: msOf(row.begunAt) ?? 0,
  endedAt: msOf(row.endedAt),
  moved: rawOf(row.movedRaw),
});

/** Null: nobody has written in it yet. */
export const rowsToBook = (row: SpotOrderCoin | null, swaps: readonly SpotOrderSwap[]): CoinBook => ({
  turn: row?.turn ?? 0,
  rest: rawOf(row?.restRaw) ?? 0n,
  swaps: swaps.map(rowToSwap),
});

// ─────────────────────────── "that value is taken" ───────────────────────────

/** A unique rule refused a write. `names` is what the database said was
 *  taken (columns, or the rule's own name), or null when it did not say. */
export interface UniqueViolation {
  names: string[] | null;
}

const PG_UNIQUE = /duplicate key value violates unique constraint|\bcode:\s*[`"\\]*23505\b/i;

/** The rule's name and the columns of its key, as PostgreSQL's own message
 *  spells them (with or without the backslashes of a debug print). */
function namesIn(text: string): string[] | null {
  const names: string[] = [];
  const rule = /unique constraint \\?"([^"\\]+)\\?"/i.exec(text);
  if (rule) names.push(rule[1]);
  const key = /Key \((.*?)\)=\(/.exec(text);
  if (key) {
    for (const column of key[1].replace(/[\\"]/g, "").split(", ")) if (column) names.push(column);
  }
  return names.length > 0 ? names : null;
}

/**
 * Is this error a unique rule refusing a write? Null when it is anything
 * else.
 *
 * Two of this store's unique rules are indexes written by hand in the SQL
 * file (one live take profit and one live stop loss per asset; one trade
 * proves one order), which the schema cannot declare. That does not change
 * how they are reported: the engine goes by PostgreSQL's error code, not by
 * what the schema knows (prisma-engines 5.22, quaint/src/connector/postgres/
 * error.rs, code 23505), and reads the columns out of the error's own detail
 * line. So for a model call the shape is the first one below. The other two
 * are read as well, because being wrong here means answering "ok" for a
 * trade that already proves another order:
 *
 *   1. a known request error, code P2002. `meta.target` is the list of
 *      columns from the detail line (for an index over an expression, that
 *      line cut at its commas), or a plain string where the engine had a
 *      rule's name, or "(not available)" where it could read neither;
 *   2. a raw statement's P2010, whose `meta.code` is 23505;
 *   3. an error the client could not classify, whose text carries
 *      PostgreSQL's own words or its code.
 *
 * Told apart by shape, not by class: these files load no client, and a class
 * check fails anyway across two copies of the client's runtime.
 */
export function uniqueViolation(e: unknown): UniqueViolation | null {
  if (typeof e !== "object" || e === null) return null;
  const err = e as { code?: unknown; meta?: unknown; message?: unknown };
  const meta = (typeof err.meta === "object" && err.meta !== null ? err.meta : {}) as {
    target?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const text = `${typeof meta.message === "string" ? meta.message : ""}\n${typeof err.message === "string" ? err.message : ""}`;

  if (err.code === "P2002") {
    const target = meta.target;
    if (Array.isArray(target) && target.length > 0) return { names: target.map(String) };
    if (typeof target === "string" && target !== "" && target !== "(not available)") return { names: [target] };
    return { names: namesIn(text) };
  }
  if ((err.code === "P2010" && String(meta.code) === "23505") || PG_UNIQUE.test(text)) {
    return { names: namesIn(text) };
  }
  return null;
}

/**
 * Did a unique rule refuse this write, and was it the rule on `name`? When
 * the database did not say which rule (shape 1 with nothing readable), it is
 * taken to be this one: the callers ask only where no other unique rule can
 * be in play, and the other answer would be a crash on a money path.
 */
export function violatesUnique(e: unknown, name: string): boolean {
  const violation = uniqueViolation(e);
  if (!violation) return false;
  if (violation.names === null) return true;
  return violation.names.some((n) => n.includes(name));
}
