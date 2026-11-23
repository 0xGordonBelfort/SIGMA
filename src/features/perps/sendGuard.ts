"use client";
// THE ONE SEND LOCK for every control that sends about open positions: Close
// All and each card's TP / SL Save (PositionCards), and the chart's TP / SL
// chip and close chip (ChartPositionChips). While any of them is out (or
// cooling), every other press is dropped — so a Save can never race a close
// into placing levels for a position that just went flat, and a chip can
// never race the cards.
//
// It lives at module level (one Perps tab per page) and components read it
// through useSyncExternalStore. The lock itself is a plain variable set
// SYNCHRONOUSLY (state lands too late to stop a queued second press), held
// for REARM_MS after the reply. `owner` says which control the send in
// flight belongs to.

import { useSyncExternalStore } from "react";

/** The lock outlives the reply by this long, as Trade's does (PerpsTicket
 *  REARM_MS): the tail of a late double press must not send a second time. */
export const REARM_MS = 800;

interface GuardSnapshot {
  owner: string | null;
  cooling: boolean;
}
const IDLE: GuardSnapshot = { owner: null, cooling: false };

let snapshot: GuardSnapshot = IDLE;
let lock = false;
const listeners = new Set<() => void>();
const publish = (next: GuardSnapshot) => {
  snapshot = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Runs `fn` unless a send is out or cooling; false when it was dropped. */
async function run(who: string, fn: () => Promise<void>): Promise<boolean> {
  if (lock) return false;
  lock = true;
  publish({ owner: who, cooling: false });
  try {
    await fn();
  } finally {
    publish({ owner: null, cooling: true });
    setTimeout(() => {
      lock = false;
      publish(IDLE);
    }, REARM_MS);
  }
  return true;
}
const locked = () => lock;

export function useSendGuard() {
  const s = useSyncExternalStore(subscribe, () => snapshot, () => IDLE);
  return { run, owner: s.owner, busy: s.owner !== null || s.cooling, locked };
}
export type SendGuard = ReturnType<typeof useSendGuard>;
