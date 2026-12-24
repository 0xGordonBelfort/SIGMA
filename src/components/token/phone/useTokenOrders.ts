"use client";

// The orders a reader has set on one token's chart: limit orders and a take
// profit / stop loss pair (orderMath.ts has what they are, the founder's
// words, and, in capitals, what is behind them today).
//
// ⚠️ THEY ARE KEPT IN THIS BROWSER, AND NOTHING FILLS THEM. The same place the
// token's target levels are kept (useTokenTarget.ts), for the same reason:
// the app has no table for an order and nothing that could act on one. They
// are the reader's own marks on the chart until that is built, and the page
// offers the buttons that make them in development builds only. When a real
// order exists it lives on the account, on the server; this hook is then the
// one place to feed from it, and what is kept here is not migrated: it was
// never an order anywhere but on this screen.

import { useCallback, useEffect, useState } from "react";
import { ORDER_LINES_ON, soundOrder, withOrder, type LevelUnit, type OrderKind, type OrderLines, type TokenOrder } from "./orderMath";

const KEY = "sigma:token:orders:";
const SYNC = "sigma:token-orders-change";
const NONE: readonly TokenOrder[] = [];
/** More than a reader would set by hand; only bounds what storage can hold. */
const MOST = 24;

function read(id: string): readonly TokenOrder[] {
  if (!id) return NONE;
  try {
    const raw = window.localStorage.getItem(KEY + id);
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

function write(id: string, orders: readonly TokenOrder[]) {
  try {
    if (orders.length === 0) window.localStorage.removeItem(KEY + id);
    else window.localStorage.setItem(KEY + id, JSON.stringify(orders.slice(0, MOST)));
  } catch {
    // Storage blocked: the orders live for this view only.
  }
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The orders kept for one token (by the page's own name for it). */
export function useTokenOrders(id: string): {
  orders: readonly TokenOrder[];
  /** Keep an order. A take profit or a stop takes the place of the one before it. */
  place: (order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct">) => void;
  cancel: (orderId: string) => void;
  /** Forget the take profit, or the stop. */
  clear: (kind: OrderKind) => void;
} {
  const [orders, setOrders] = useState<readonly TokenOrder[]>(NONE);

  useEffect(() => {
    const sync = () => setOrders(read(id));
    sync();
    window.addEventListener(SYNC, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SYNC, sync);
      window.removeEventListener("storage", sync);
    };
  }, [id]);

  const put = useCallback(
    (next: readonly TokenOrder[]) => {
      write(id, next);
      setOrders(next.length ? next : NONE);
      window.dispatchEvent(new Event(SYNC));
    },
    [id]
  );
  const place = useCallback(
    (order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct">) => {
      if (!id) return;
      const sound = soundOrder({ ...order, id: newId(), at: Date.now() });
      if (sound) put(withOrder(read(id), sound));
    },
    [id, put]
  );
  const cancel = useCallback(
    (orderId: string) => {
      if (id) put(read(id).filter((o) => o.id !== orderId));
    },
    [id, put]
  );
  const clear = useCallback(
    (kind: OrderKind) => {
      if (id) put(read(id).filter((o) => o.kind !== kind));
    },
    [id, put]
  );

  return { orders, place, cancel, clear };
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
