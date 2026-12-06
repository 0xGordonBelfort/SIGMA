"use client";
// The order ticket's leverage for each market, as the leverage control
// (LeverageSlider.tsx) shows it, readable from outside that control.
// WHY IT EXISTS (the perps mockup's Round 7, built 2026-12-06): the ticket's
// amount is a MARGIN now, and a margin becomes a position size only through
// the multiple (size = margin × leverage). The multiple lives in the leverage
// control, which owns everything about it — the account's own figure, the
// user's hand, the send to the venue. That control publishes what it shows
// here, and the ticket and its analysis read it; nothing else writes it.
// `known` is the control's own "sure": the multiple on screen is the
// account's, or the user's own choice. While it is not known the control
// reads "—", and a margin cannot be turned into a size (see ticketSizeUsd in
// PerpsTicket.tsx), so nothing is sized on a number nobody has seen.
// This file sends nothing and stores nothing: the control keeps its own
// remembered values (LEVERAGE_KEY).
import { useSyncExternalStore } from "react";
import { DEFAULT_LEVERAGE, MAX_LEVERAGE } from "./useTestnet";

export interface TicketLeverage {
  /** The multiple the control shows. */
  value: number;
  /** False while that multiple is neither the account's nor the user's. */
  known: boolean;
}

const shown = new Map<string, TicketLeverage>();
const listeners = new Set<() => void>();

/** Called by the leverage control, and only by it. */
export function publishTicketLeverage(coin: string, next: TicketLeverage) {
  const cur = shown.get(coin);
  if (cur && cur.value === next.value && cur.known === next.known) return;
  shown.set(coin, next);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// One object per ceiling, so the snapshot is the same reference until the
// control has published.
const fallbacks = new Map<number, TicketLeverage>();
function fallbackFor(maxLeverage: number): TicketLeverage {
  const cap = Math.max(1, Math.min(Math.floor(maxLeverage) || 1, MAX_LEVERAGE));
  let f = fallbacks.get(cap);
  if (!f) {
    f = { value: Math.min(cap, DEFAULT_LEVERAGE), known: false };
    fallbacks.set(cap, f);
  }
  return f;
}

/** The ticket's leverage for `coin`. Before the control has mounted for this
 *  market: its starting value, not known. */
export function useTicketLeverage(coin: string, maxLeverage: number): TicketLeverage {
  return useSyncExternalStore(
    subscribe,
    () => shown.get(coin) ?? fallbackFor(maxLeverage),
    () => fallbackFor(maxLeverage)
  );
}
