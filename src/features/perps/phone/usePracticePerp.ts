"use client";

// DEVELOPMENT ONLY: what a practice run holds on Perps.
//
// A practice run (components/token/phone/practice.ts) walks every step of the
// phone's Perps screens and sends nothing: no order, no leverage, no level.
// What it "holds" is what it opened on this run, kept for this browser tab's
// session only, as a token's practice position is (usePracticePosition). Its
// figures are worked out by perpMath from the real market's own price, so a
// practice trade moves as a real one would. A limit order waits here too, one for
// each market, and is filled at its own price after a short while (usePhonePerp).
//
// Nothing here is read by a production build, and nothing here is sent.

import { useCallback, useEffect, useState } from "react";
import { marginOf, marginWaiting, maintenanceRate, profitAt, signOf, sideOfSize, withTrade, type PerpSide } from "./perpMath";
import type { PerpLimit } from "./perpSent";

const KEY = "sigma:practice:perps";
/** What a run starts with: the balance of the approved drawings. */
const START_USD = 1_240;
/** How long a limit order waits, as a token's does on a practice run
 *  (PhoneTokenPage). */
export const PRACTICE_FILL_MS = 30_000;

interface Kept {
  /** Signed: under zero a short. */
  coins: number;
  entry: number;
  leverage: number;
  takeProfit: number | null;
  stopLoss: number | null;
}
interface Book {
  cash: number;
  held: Record<string, Kept>;
  waits: Record<string, PerpLimit>;
}
const EMPTY: Book = { cash: START_USD, held: {}, waits: {} };

const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const levelled = (v: unknown) => v === null || (number(v) && v > 0);
const without = <T,>(rows: Record<string, T>, coin: string): Record<string, T> => Object.fromEntries(Object.entries(rows).filter(([c]) => c !== coin));

function readBook(): Book {
  try {
    const v: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
    if (!v || typeof v !== "object") return EMPTY;
    const { cash, held, waits } = v as Partial<Book>;
    if (!number(cash) || !held || typeof held !== "object") return EMPTY;
    const sound = Object.entries(held).filter(([, k]) => k && number(k.coins) && k.coins !== 0 && number(k.entry) && k.entry > 0 && number(k.leverage));
    const waiting = Object.entries(waits ?? {}).filter(
      ([, o]) =>
        o &&
        (o.side === "long" || o.side === "short") &&
        [o.oid, o.priceUsd, o.coins, o.usd, o.leverage, o.at].every((n) => number(n) && n > 0) &&
        levelled(o.takeProfitUsd) &&
        levelled(o.stopLossUsd)
    );
    return { cash, held: Object.fromEntries(sound), waits: Object.fromEntries(waiting) };
  } catch {
    // Storage blocked, or not JSON: the run starts afresh.
    return EMPTY;
  }
}

/** A trade made at a price, and what the run holds after it. One that opens or
 *  adds brings its own levels; those of a trade still on the same side stay. */
function traded(
  was: Book,
  coin: string,
  trade: { side: PerpSide; usd: number; price: number; leverage: number; takeProfit?: number | null; stopLoss?: number | null }
): Book {
  const mine = was.held[coin] ?? null;
  const { held: next, realized } = withTrade(mine, trade);
  const rest = without(was.held, coin);
  const cash = was.cash + realized;
  if (!next) return { ...was, cash, held: rest };
  const same = mine !== null && sideOfSize(mine.coins) === sideOfSize(next.coins);
  const grew = sideOfSize(next.coins) === trade.side;
  const takeProfit = (grew ? trade.takeProfit : null) ?? (same ? mine.takeProfit : null);
  const stopLoss = (grew ? trade.stopLoss : null) ?? (same ? mine.stopLoss : null);
  return { ...was, cash, held: { ...rest, [coin]: { ...next, takeProfit, stopLoss } } };
}

export interface PracticePerp {
  held: Kept | null;
  accountValue: number;
  availableUsd: number;
  /** What its trades in other markets are kept open on, at their entries. */
  otherMaintenance: number;
  trade: (side: PerpSide, usd: number, leverage: number) => void;
  /** Close a share of it, 0 to 1. */
  close: (share: number) => void;
  setLevels: (levels: { takeProfit?: number | null; stopLoss?: number | null }) => void;
  /** The limit order that waits here. */
  waits: PerpLimit | null;
  /** Sets one, in place of the one before it; null takes it off. */
  wait: (order: PerpLimit | null) => void;
  /** Its price was reached: it trades there, and is gone. */
  fill: () => void;
}

export function usePracticePerp(coin: string, price: number | null, maxLeverage: number, on: boolean): PracticePerp {
  const [book, setBook] = useState<Book>(EMPTY);
  useEffect(() => {
    if (on) setBook(readBook());
  }, [on]);
  const write = useCallback((change: (was: Book) => Book) => {
    setBook((was) => {
      const next = change(was);
      try {
        window.sessionStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage blocked: the run is kept for as long as the page is open.
      }
      return next;
    });
  }, []);

  const held = on ? (book.held[coin] ?? null) : null;
  const others = Object.entries(book.held).filter(([c]) => c !== coin);
  const accountValue = book.cash + (held && price != null ? profitAt(held.coins, held.entry, price) : 0);
  const marginIn = (k: Kept) => marginOf(Math.abs(k.coins) * k.entry, k.leverage);
  const keptBack = Object.entries(book.waits).reduce((sum, [c, o]) => {
    const open = book.held[c];
    return sum + marginWaiting(o, open ? { side: sideOfSize(open.coins) } : null);
  }, 0);
  const inUse = others.reduce((sum, [, k]) => sum + marginIn(k), (held ? marginIn(held) : 0) + keptBack);

  const trade = useCallback(
    (side: PerpSide, usd: number, leverage: number) => {
      if (price != null) write((was) => traded(was, coin, { side, usd, price, leverage }));
    },
    [coin, price, write]
  );
  const wait = useCallback(
    (order: PerpLimit | null) => write((was) => ({ ...was, waits: { ...without(was.waits, coin), ...(order ? { [coin]: order } : {}) } })),
    [coin, write]
  );
  const fill = useCallback(
    () =>
      write((was) => {
        const order = was.waits[coin];
        if (!order) return was;
        const { side, usd, priceUsd, leverage, takeProfitUsd, stopLossUsd } = order;
        return { ...traded(was, coin, { side, usd, price: priceUsd, leverage, takeProfit: takeProfitUsd, stopLoss: stopLossUsd }), waits: without(was.waits, coin) };
      }),
    [coin, write]
  );
  const close = useCallback(
    (share: number) => {
      if (!held || price == null) return;
      const side = sideOfSize(-signOf(sideOfSize(held.coins)));
      trade(side, Math.abs(held.coins) * price * Math.min(1, Math.max(0, share)), held.leverage);
    },
    [held, price, trade]
  );
  const setLevels = useCallback(
    (levels: { takeProfit?: number | null; stopLoss?: number | null }) =>
      write((was) => {
        const mine = was.held[coin];
        if (!mine) return was;
        return {
          ...was,
          held: {
            ...was.held,
            [coin]: {
              ...mine,
              takeProfit: levels.takeProfit === undefined ? mine.takeProfit : levels.takeProfit,
              stopLoss: levels.stopLoss === undefined ? mine.stopLoss : levels.stopLoss,
            },
          },
        };
      }),
    [coin, write]
  );

  return {
    held,
    accountValue,
    availableUsd: Math.max(0, accountValue - inUse),
    otherMaintenance: others.reduce((sum, [, k]) => sum + Math.abs(k.coins) * k.entry * maintenanceRate(maxLeverage), 0),
    trade,
    close,
    setLevels,
    waits: on ? (book.waits[coin] ?? null) : null,
    wait,
    fill,
  };
}
