"use client";

// The orders a reader has set on one token's chart: limit orders and a take
// profit / stop loss pair (orderMath.ts has what they are, the founder's
// words, and, in capitals, what is behind them today).
//
// ⚠️ THEY ARE KEPT IN THIS BROWSER, AND NOTHING FILLS THEM. The same place the
// token's target levels are kept (useTokenTarget.ts), for the same reason:
// the app has no table for an order and nothing that could act on one. They
// are the reader's own marks on the chart until that is built, and the page
// offers the buttons that make them only where it sends nothing. When a real
// order exists it lives on the account, on the server; this hook is then the
// one place to feed from it, and what is kept here is not migrated: it was
// never an order anywhere but on this screen.

// A PAGE THAT SENDS NOTHING (a practice run in development; with the Demo
// switch on, a sample token and a token Sigma has no market for) keeps its
// orders apart, for the browser tab's session: each visit starts with none, and
// what is set there is never mistaken for a real order.

import { useCallback, useEffect, useState } from "react";
import { ORDER_LINES_ON, soundOrder, withOrder, type LevelUnit, type OrderKind, type OrderLines, type TokenOrder } from "./orderMath";

const KEY = "sigma:token:orders:";
const PRACTICE_KEY = "sigma:practice:orders:";
const SYNC = "sigma:token-orders-change";
const NONE: readonly TokenOrder[] = [];
/** More than a reader would set by hand; only bounds what storage can hold. */
const MOST = 24;

function read(id: string, practice: boolean): readonly TokenOrder[] {
  if (!id) return NONE;
  try {
    const raw = practice ? window.sessionStorage.getItem(PRACTICE_KEY + id) : window.localStorage.getItem(KEY + id);
    if (!raw) return NONE;
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return NONE;
    const out = list.map(soundOrder).filter((o): o is TokenOrder => o !== null);
    return out.length ? out : NONE;
  } catch {
    // Storage blocked, or not JSON: there are simply no orders kept.
    return NONE;
  }
}

function write(id: string, practice: boolean, orders: readonly TokenOrder[]) {
  try {
    const store = practice ? window.sessionStorage : window.localStorage;
    const key = (practice ? PRACTICE_KEY : KEY) + id;
    if (orders.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(orders.slice(0, MOST)));
  } catch {
    // Storage blocked: the orders live for this view only.
  }
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** An order as a drawer hands it over: everything but its id and its time. */
export type OrderDraft = Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct" | "tpPct" | "slPct">;

/** The orders kept for one token (by the page's own name for it). */
export function useTokenOrders(id: string, practice = false): {
  orders: readonly TokenOrder[];
  /** Keep an order. It takes the place of the one of its kind before it. */
  place: (order: OrderDraft) => void;
  cancel: (orderId: string) => void;
  /** Forget the take profit, or the stop. */
  clear: (kind: OrderKind) => void;
  /** The limit order of a page that sends nothing has filled. A buy is
   *  then a trade that is held; a sell is over, and is forgotten. */
  practiceFill: (orderId: string) => void;
} {
  const [orders, setOrders] = useState<readonly TokenOrder[]>(NONE);

  useEffect(() => {
    const sync = () => setOrders(read(id, practice));
    sync();
    window.addEventListener(SYNC, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC, sync);
      window.removeEventListener("storage", sync);
    };
  }, [id, practice]);

  const put = useCallback(
    (next: readonly TokenOrder[]) => {
      write(id, practice, next);
      setOrders(next.length ? next : NONE);
      window.dispatchEvent(new Event(SYNC));
    },
    [id, practice]
  );
  const place = useCallback(
    (order: OrderDraft) => {
      if (!id) return;
      const sound = soundOrder({ ...order, id: newId(), at: Date.now() });
      if (sound) put(withOrder(read(id, practice), sound));
    },
    [id, practice, put]
  );
  const cancel = useCallback(
    (orderId: string) => {
      if (id) put(read(id, practice).filter((o) => o.id !== orderId));
    },
    [id, practice, put]
  );
  const clear = useCallback(
    (kind: OrderKind) => {
      if (id) put(read(id, practice).filter((o) => o.kind !== kind));
    },
    [id, practice, put]
  );
  const practiceFill = useCallback(
    (orderId: string) => {
      if (!id || !practice) return;
      put(read(id, practice).flatMap((o) => (o.id !== orderId ? [o] : o.kind === "limit-buy" ? [{ ...o, filledAt: Date.now() }] : [])));
    },
    [id, practice, put]
  );

  return { orders, place, cancel, clear, practiceFill };
}


const DRAWER_UNIT = "sigma:orders:drawer-unit";
const LINE_UNIT = "sigma:orders:line-unit";

/** A choice between dollars and market cap, kept for the browser. */
function useUnit(key: string, first: LevelUnit): [LevelUnit, (unit: LevelUnit) => void] {
  const [unit, setUnit] = useState<LevelUnit>(first);
  useEffect(() => {
    const sync = () => {
      try {
        const kept = window.localStorage.getItem(key);
        setUnit(kept === "mc" || kept === "usd" ? kept : first);
      } catch {
        // Storage blocked: as it starts.
        setUnit(first);
      }
    };
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, first]);
  const choose = useCallback(
    (next: LevelUnit) => {
      setUnit(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Storage blocked: the choice lives for this view only.
      }
    },
    [key]
  );
  return [unit, choose];
}

/** The unit the Limit order drawer reads a level in: dollars, or market cap
 *  (founder, 2026-12-23: "The user should be able to use price or market
 *  cap"). It is a choice about reading, not about any one order, so it is
 *  kept for the browser and holds from token to token. Dollars to start. */
export const useOrderUnit = () => useUnit(DRAWER_UNIT, "usd");

/** The unit the line along the top of the chart reads in (orderMath.
 *  orderNotes). Market cap to start, and a tap on the line turns it (founder,
 *  2026-12-24: "keep market cap as default and if you tap that eyeline they
 *  change to price"). Its own choice: a tap there changes no drawer. */
export const useLineUnit = () => useUnit(LINE_UNIT, "mc");

const LINES_KEY = "sigma:orders:lines";

function readLines(): OrderLines {
  try {
    const raw = window.localStorage.getItem(LINES_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const kept = v as Record<string, unknown>;
      // Off only where it was turned off.
      return { limit: kept.limit !== false, exit: kept.exit !== false };
    }
  } catch {
    // Storage blocked, or not JSON: drawn, as they are until turned off.
  }
  return ORDER_LINES_ON;
}

/** Whether each drawer's orders are drawn on the chart (founder, 2026-12-23:
 *  "a small toggle ... that determines if you see the text and metrics on the
 *  chart ... on by default and then able to be turned off"). A choice about
 *  the chart, not about any one order, so it is kept for the browser and
 *  holds from token to token. */
export function useOrderLines(): [OrderLines, (which: keyof OrderLines, on: boolean) => void] {
  const [lines, setLines] = useState<OrderLines>(ORDER_LINES_ON);
  useEffect(() => {
    const sync = () => setLines(readLines());
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const choose = useCallback((which: keyof OrderLines, on: boolean) => {
    const next = { ...readLines(), [which]: on };
    setLines(next);
    try {
      window.localStorage.setItem(LINES_KEY, JSON.stringify(next));
    } catch {
      // Storage blocked: the choice lives for this view only.
    }
  }, []);
  return [lines, choose];
}
