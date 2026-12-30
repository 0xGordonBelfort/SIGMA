"use client";

// ONE TAP TRADES, wherever the lightning bolt is lit: Buy on a token's page and on an
// NFT's, Long and Short on a perps market's, Yes and No on a thesis market's, and every
// amount in the Quick trades drawer. Founder, 2026-12-29: "If quick buy lightning bolt is highlighted/
// enabled than it just [buys] with however much the quick buy amount is set to",
// "Instantly buys on quick buy", and "No secondary asks beyond the slide to buy or slide
// to sell".
//
// Nothing is asked after it, so a tap has to have been meant for it. The second half of a
// double tap was not: its first half closed a drawer or the after-trade screen, or opened
// this page from a row, and the button came up under the thumb. That one is let go.

import { useCallback, useRef, useState } from "react";
import { toast } from "@/lib/ui/toast";

const DOUBLE_MS = 400;
let before = -Infinity;
let latest = -Infinity;
if (typeof window !== "undefined") {
  // Whatever loaded this file was a tap as well.
  latest = performance.now();
  window.addEventListener(
    "pointerdown",
    () => {
      before = latest;
      latest = performance.now();
    },
    { capture: true, passive: true }
  );
}

/** The tap in hand is the second half of a double tap. */
export function secondOfTwo(): boolean {
  // A key pressed on the button has no pointer of its own.
  return performance.now() - latest < 1_000 && latest - before < DOUBLE_MS;
}

/** Something has to happen first (signing in, a deposit): it is done, or said. */
export function stoppedBy(gate: { label: string; act?: () => void; notice?: string } | null): boolean {
  if (!gate) return false;
  if (gate.act) gate.act();
  else toast(gate.notice ?? gate.label);
  return true;
}

export interface QuickTap<T> {
  /** What is on its way, whichever control it was tapped on. */
  busy: T | null;
  tap: (what: T) => void;
}

/** One trade at a time, from the bar and from the drawer alike. */
export function useQuickTap<T>(trade: (what: T) => Promise<void>): QuickTap<T> {
  const [busy, setBusy] = useState<T | null>(null);
  const going = useRef(false);
  const now = useRef(trade);
  now.current = trade;
  const tap = useCallback((what: T) => {
    if (going.current || secondOfTwo()) return;
    going.current = true;
    setBusy(what);
    void now.current(what).finally(() => {
      going.current = false;
      setBusy(null);
    });
  }, []);
  return { busy, tap };
}
