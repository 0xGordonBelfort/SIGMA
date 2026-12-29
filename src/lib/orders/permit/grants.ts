// Spot orders: what each live order needs on its wallet's list, and whether the
// list that is there will still do. Pure. permit/rules.check.ts runs it.
//
// Only figures and addresses come out of here. The rules are made from them by
// rules.ts, in the owner's browser and again on the server.

import {
  MAX_LEVEL_USD,
  PERMIT_COIN_ROOM,
  PERMIT_COIN_ROOM_LEFT,
  PERMIT_COIN_ROOM_OVER,
  PERMIT_ENDS_MARGIN_MS,
  PERMIT_LASTS_MS,
  PERMIT_MOST_BYTES,
  PERMIT_PRICE_WITHIN_BPS,
  PERMIT_RENEW_AFTER_MS,
} from "../constants";
import { COMES } from "../hand/decide";
import { ORDER_SIDE, type OrderRecord, type OrderSide } from "../types";
import { baseUnits } from "../units";
import { listBytes, rulesOf } from "./rules";
import type { Grant, PermitPlaces, PermitWallet } from "./types";

const DAY_MS = 24 * 60 * 60_000;

/** What a coin is right now, as its chain has it. */
export interface CoinFacts {
  /** The coin's own decimal places, and those of what it is paid for in. */
  decimals: number;
  payDecimals: number;
  /** The chain's coin, in dollars. */
  payUsd: number;
  /** Is it still on the launch market? */
  curve: boolean;
  /** Does a buy take no more than the money? (Not on a launch that asks each
   *  buyer for proof that they are on its list.) */
  buys: boolean;
  /** types.ts `Grant.pool` and `Grant.program`. */
  pool: string | null;
  program: string | null;
}

type Granted = Pick<
  OrderRecord,
  "id" | "parentId" | "kind" | "address" | "levelUsd" | "sizeUsd" | "sizeTokens" | "tpPct" | "slPct" | "expiresAt" | "createdAt"
>;

/** The end of the day that is as far away as a permission may last. To the day,
 *  so that a take profit and a stop placed hours apart end together and are one
 *  rule. */
export const longestEnd = (now: number): number => (Math.floor((now + PERMIT_LASTS_MS) / DAY_MS) + 1) * (DAY_MS / 1000);

/** The order that an order's permission is kept under: a carried take profit
 *  and stop share their buy's. */
export const grantedTo = (order: Pick<OrderRecord, "id" | "parentId">): string => order.parentId ?? order.id;

const TIMES = (bps: number) => 1 + bps / 10_000;

/** What one live order needs. */
export function grantsFor(order: Granted, facts: CoinFacts, now: number): Grant[] {
  const longest = longestEnd(now);
  const until = order.expiresAt === null ? longest : Math.min(Math.floor(order.expiresAt / 1000), longest);
  const its = { order: grantedTo(order), token: order.address, curve: facts.curve, pool: facts.pool, program: facts.program };
  if (order.kind === "limit-buy") {
    if (!facts.buys || order.sizeUsd === null || !(facts.payUsd > 0) || !(order.levelUsd > 0) || order.levelUsd >= MAX_LEVEL_USD) return [];
    const buy: Grant = {
      ...its,
      side: "buy",
      most: baseUnits((order.sizeUsd * PERMIT_COIN_ROOM) / facts.payUsd, facts.payDecimals, true).toString(),
      least: baseUnits(order.sizeUsd / (order.levelUsd * TIMES(PERMIT_PRICE_WITHIN_BPS)), facts.decimals).toString(),
      until,
    };
    const carries = order.tpPct !== null || order.slPct !== null;
    // What it will bring in nobody knows yet, and its take profit and its stop
    // must be able to sell it the moment it has.
    return carries ? [buy, { ...its, side: "sell", most: null, least: null, until: longest }] : [buy];
  }
  return [{ ...its, side: "sell", most: mostToSell(order, facts), least: null, until }];
}

/** The most tokens a sell can come to. Known where it is a count, or dollars at
 *  a price that it will not go under; a share of what is held, or a stop in
 *  dollars, may come to any number. */
function mostToSell(order: Granted, facts: CoinFacts): string | null {
  // (A hair over: where next to nothing would be left, all of it is sold.)
  if (order.sizeTokens !== null) return baseUnits(order.sizeTokens * 1.01, facts.decimals, true).toString();
  if (order.sizeUsd === null || order.kind === "stop-loss") return null;
  return baseUnits(order.sizeUsd / (order.levelUsd * 0.9), facts.decimals, true).toString();
}

const keyOf = (g: Pick<Grant, "order" | "side">) => `${g.order}:${g.side}`;

/** One order on this wallet that may be put on its list. */
export interface Askable {
  order: Granted;
  facts: CoinFacts;
}

/**
 * What the wallet's list is to hold for these orders: everything they need, or,
 * where a list cannot be that long, as many of them as fit. `left`: the orders
 * that did not, whose owner fills them. `stays`: what is on it already and stays
 * as it is.
 */
export function listFor(wallet: PermitWallet, places: PermitPlaces, asked: readonly Askable[], now: number, stays: readonly Grant[] = []): { grants: Grant[]; left: string[] } {
  const inTurn = [...asked].sort((a, b) => COMES[a.order.kind] - COMES[b.order.kind] || a.order.createdAt - b.order.createdAt || (a.order.id < b.order.id ? -1 : 1));
  const kept = new Map<string, Grant>(stays.map((g) => [keyOf(g), g]));
  const left: string[] = [];
  for (const { order, facts } of inTurn) {
    const its = grantsFor(order, facts, now).filter((g) => (g.curve || g.pool !== null) && g.until * 1000 > now + PERMIT_ENDS_MARGIN_MS);
    if (its.length === 0) {
      left.push(order.id);
      continue;
    }
    const more = new Map(kept);
    for (const g of its) if (!more.has(keyOf(g))) more.set(keyOf(g), g);
    if (listBytes(rulesOf(wallet, places, [...more.values()])) > PERMIT_MOST_BYTES) {
      left.push(order.id);
      continue;
    }
    for (const [key, g] of more) kept.set(key, g);
  }
  return { grants: [...kept.values()], left };
}

/** Is a list that holds `has` still the right one for what is needed now? Not
 *  when something is missing or no longer needed, and not when what it allows
 *  has drifted from what it should. */
export function stillRight(has: readonly Grant[], needs: readonly Grant[], now: number): boolean {
  if (has.length !== needs.length) return false;
  const by = new Map(has.map((g) => [keyOf(g), g]));
  return needs.every((need) => {
    const g = by.get(keyOf(need));
    return g !== undefined && g.token === need.token && g.program === need.program && reaches(g, need) && rightAmount(g, need) && longEnough(g, need, now);
  });
}

/** It may trade wherever the coin trades now. (That it may also trade where the
 *  coin no longer does allows nothing.) */
const reaches = (g: Grant, need: Grant) => (g.curve || !need.curve) && (need.pool === null || g.pool === need.pool);

function rightAmount(g: Grant, need: Grant): boolean {
  if (g.least !== need.least) return false;
  if (need.side === "sell" || g.most === null || need.most === null) return g.most === need.most;
  // Both in the chain's coin, whose rate moves.
  const most = Number(g.most);
  const now = Number(need.most) / PERMIT_COIN_ROOM;
  return most >= now * PERMIT_COIN_ROOM_LEFT && most <= now * PERMIT_COIN_ROOM * PERMIT_COIN_ROOM_OVER;
}

function longEnough(g: Grant, need: Grant, now: number): boolean {
  if (g.until >= need.until) return true;
  return need.until === longestEnd(now) && g.until >= need.until - PERMIT_RENEW_AFTER_MS / 1000;
}

/** The permission that a trade of this order would be made on, or null: there is
 *  none, or it is about to end. */
export function grantOf(grants: readonly Grant[], order: Pick<OrderRecord, "id" | "parentId" | "kind" | "address">, now: number): Grant | null {
  const side: OrderSide = ORDER_SIDE[order.kind];
  const g = grants.find((x) => x.order === grantedTo(order) && x.side === side && x.token === order.address);
  return g && g.until * 1000 > now + PERMIT_ENDS_MARGIN_MS ? g : null;
}

/** Does this permission still do for a trade of its order, as its coin is now? Not
 *  where the coin has moved to a market that it does not name, and not where the
 *  money comes to more of the chain's coin than it may spend. */
export function doesNow(g: Grant, order: Granted, facts: CoinFacts, now: number): boolean {
  const need = grantsFor(order, facts, now).find((x) => x.side === g.side);
  return need !== undefined && g.program === need.program && reaches(g, need) && (need.side === "sell" || Number(g.most) >= Number(need.most) / PERMIT_COIN_ROOM);
}

/** Grants as they were kept, or null where that is not what they are. */
export function readGrants(kept: unknown): Grant[] | null {
  if (!Array.isArray(kept)) return null;
  const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
  const units = (v: unknown): v is string | null => v === null || (typeof v === "string" && /^\d{1,78}$/.test(v));
  const out: Grant[] = [];
  for (const g of kept as Partial<Grant>[]) {
    if (typeof g !== "object" || g === null) return null;
    if (!text(g.order) || !text(g.token) || (g.side !== "buy" && g.side !== "sell")) return null;
    if (!units(g.most ?? null) || !units(g.least ?? null) || !Number.isSafeInteger(g.until) || typeof g.curve !== "boolean") return null;
    if ((g.pool ?? null) !== null && !text(g.pool)) return null;
    if ((g.program ?? null) !== null && !text(g.program)) return null;
    if (g.side === "buy" && (!g.most || !g.least)) return null;
    out.push({
      order: g.order,
      token: g.token,
      side: g.side,
      most: g.most ?? null,
      least: g.least ?? null,
      until: g.until as number,
      curve: g.curve,
      pool: g.pool ?? null,
      program: g.program ?? null,
    });
  }
  return out;
}
