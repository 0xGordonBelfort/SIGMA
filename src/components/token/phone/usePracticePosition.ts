"use client";

// What a practice run holds in a token: a page that walks the buy flow and
// sends nothing (PhoneTokenPage, `practice`).
//
// A practice run (PhoneTokenPage.practiceOn) walks the buy flow and sends
// nothing. For an hour on 2026-12-23 it also offered Sell on every token, so
// the sell half could be walked. The founder, the same evening: "The buy and
// sell button only display both when the holder owns this asset otherwise it
// is just a buy button the way we had it before."
//
// So a practice run now behaves as a real one does: Sell appears once there
// is something to sell. What a practice run "holds" is what it has bought on
// this run, less what it has sold: kept here by token, for this browser tab's
// session only (a new session starts with nothing, as a new wallet does). The
// position keeps its cost the way the app keeps a real one's (the average
// cost; a sell leaves the rest entered where it was), so a practice sale's
// profit is worked from the practice buys and from nothing made up.
//
// Nothing here is sent, and a page that trades for real never reads it.

import { useCallback, useEffect, useState } from "react";
import type { TradeSide } from "./phoneTradeMath";

const KEY = "sigma:practice:held";

interface Held {
  /** Whole tokens the run holds. */
  tokens: number;
  /** What those tokens cost the run, in dollars. */
  cost: number;
}
const NONE: Held = { tokens: 0, cost: 0 };

function readBook(): Record<string, Held> {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Held>) : {};
  } catch {
    // Storage blocked, or not JSON: the run holds nothing.
    return {};
  }
}

const sound = (h: Held | undefined): Held =>
  h && Number.isFinite(h.tokens) && Number.isFinite(h.cost) && h.tokens > 0 && h.cost >= 0 ? { tokens: h.tokens, cost: h.cost } : NONE;

export interface PracticePosition {
  /** What the run holds, in dollars at today's price. Zero with nothing held. */
  heldUsd: number;
  /** The run's average entry, as a price. Null with nothing held. */
  entryUsd: number | null;
  /** Count a practice trade of `usd` dollars, at today's price or at the
   *  price a limit order filled at. */
  fill: (side: TradeSide, usd: number, atUsd?: number) => void;
}

export function usePracticePosition(id: string, priceUsd: number | null, on: boolean): PracticePosition {
  const [held, setHeld] = useState<Held>(NONE);
  useEffect(() => {
    setHeld(on && id ? sound(readBook()[id]) : NONE);
  }, [id, on]);

  const fill = useCallback(
    (side: TradeSide, usd: number, atUsd?: number) => {
      if (!on || !id || !(usd > 0) || priceUsd == null || !(priceUsd > 0)) return;
      const at = atUsd != null && atUsd > 0 ? atUsd : priceUsd;
      const book = readBook();
      const was = sound(book[id]);
      let next: Held;
      if (side === "buy") {
        next = { tokens: was.tokens + usd / at, cost: was.cost + usd };
      } else {
        const sold = Math.min(was.tokens, usd / at);
        const left = was.tokens - sold;
        // Under half a cent left is sold out: the position is closed.
        next = left * priceUsd < 0.005 || !(was.tokens > 0) ? NONE : { tokens: left, cost: was.cost * (left / was.tokens) };
      }
      book[id] = next;
      try {
        window.sessionStorage.setItem(KEY, JSON.stringify(book));
      } catch {
        // Storage blocked: the position lives for this view only.
      }
      setHeld(next);
    },
    [id, on, priceUsd]
  );

  const has = held.tokens > 0;
  return {
    heldUsd: has ? (priceUsd != null && priceUsd > 0 ? held.tokens * priceUsd : held.cost) : 0,
    entryUsd: has ? held.cost / held.tokens : null,
    fill,
  };
}
