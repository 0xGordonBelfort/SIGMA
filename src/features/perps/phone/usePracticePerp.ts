"use client";

// DEVELOPMENT ONLY: what a practice run holds on Perps.
//
// A practice run (components/token/phone/practice.ts) walks every step of the
// phone's Perps screens and sends nothing: no order, no leverage, no level.
// What it "holds" is what it opened on this run, kept for this browser tab's
// session only, as a token's practice position is (usePracticePosition). Its
// figures are worked out by perpMath from the real market's own price, so a
// practice trade moves as a real one would.
//
// Nothing here is read by a production build, and nothing here is sent.

import { useCallback, useEffect, useState } from "react";
import { marginOf, maintenanceRate, profitAt, signOf, sideOfSize, withTrade, type PerpSide } from "./perpMath";

const KEY = "sigma:practice:perps";
/** What a run starts with: the balance of the approved drawings. */
const START_USD = 1_240;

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
}
const EMPTY: Book = { cash: START_USD, held: {} };

const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function readBook(): Book {
  try {
    const v: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
    if (!v || typeof v !== "object") return EMPTY;
    const { cash, held } = v as Partial<Book>;
    if (!number(cash) || !held || typeof held !== "object") return EMPTY;
    const sound = Object.entries(held).filter(([, k]) => k && number(k.coins) && k.coins !== 0 && number(k.entry) && k.entry > 0 && number(k.leverage));
    return { cash, held: Object.fromEntries(sound) };
  } catch {
    // Storage blocked, or not JSON: the run starts afresh.
    return EMPTY;
  }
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
  const inUse = others.reduce((sum, [, k]) => sum + marginIn(k), held ? marginIn(held) : 0);

  const trade = useCallback(
    (side: PerpSide, usd: number, leverage: number) => {
      if (price == null) return;
      write((was) => {
        const mine = was.held[coin] ?? null;
        const { held: next, realized } = withTrade(mine, { side, usd, price, leverage });
        const rest = Object.fromEntries(Object.entries(was.held).filter(([c]) => c !== coin));
        // Its levels stay with a trade that is still on the same side.
        const same = mine && next && sideOfSize(mine.coins) === sideOfSize(next.coins);
        return {
          cash: was.cash + realized,
          held: next
            ? { ...rest, [coin]: { ...next, takeProfit: same ? mine.takeProfit : null, stopLoss: same ? mine.stopLoss : null } }
            : rest,
        };
      });
    },
    [coin, price, write]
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
  };
}
