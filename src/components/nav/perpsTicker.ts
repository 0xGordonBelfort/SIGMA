// The Terminal's bottom bar on the Perps tab (founder, 2026-12-06): its
// right-hand end carries four prices there — BTC, ETH, HYPE and SOL — in
// place of the one SOL figure it shows everywhere else.
//
// The figures are the perps market list's own marks (mainnet's universe), so
// the bar reads them from the tab that already holds them instead of opening
// a feed of its own: PerpsTab writes the four here while it is mounted and
// clears them when it unmounts, and the bar goes back to its SOL figure. A
// market whose mark has not arrived is null, and the bar prints "—" for it:
// never a made-up price.
//
// Nothing here is persisted, and nothing here fetches.
import { useSyncExternalStore } from "react";

export interface PerpsTick {
  /** The market's ticker, as the list writes it. */
  coin: string;
  /** Its mark in USD, or null while it is not known. */
  markPx: number | null;
}

let ticks: readonly PerpsTick[] | null = null;
const listeners = new Set<() => void>();

/** PerpsTab's call: the four markets in the bar's order, or null on unmount. */
export function setPerpsTicker(next: readonly PerpsTick[] | null) {
  ticks = next;
  for (const l of listeners) l();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}
const read = () => ticks;
const readServer = () => null;

/** The Perps tab's four prices while that tab is mounted, else null. */
export function usePerpsTicker(): readonly PerpsTick[] | null {
  return useSyncExternalStore(subscribe, read, readServer);
}
