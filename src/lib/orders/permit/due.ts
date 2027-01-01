// Spot orders: when this browser last saw to the permission of whoever is signed in
// (permit/browser.ts). It is made to last anew while its owner comes by, and they
// come by whatever page of the app they open: where the screens with orders are not
// opened for days, the app's shell sees to it (usePermission.ts `renewPermission`).
//
// Only an account that this browser has seen agree has a mark, so nothing is loaded
// or asked for anybody else. It goes by the account's wallets: others can have signed
// in here too, and what one of them says is nothing to the rest. A small file of its
// own, for the shell to read it with.

import type { PermitState } from "./types";

/** (The wallet kit and the server do not spell an address the same way.) */
const markOf = (address: string) => `sigma:orders:permission:seen:${address.toLowerCase()}`;
/** How long after the last time it is seen to again. */
export const SEE_TO_IT_EVERY_MS = 24 * 60 * 60_000;

/** What the server has just said of the account with these wallets. (That orders do
 *  not fill by themselves here right now is not its owner's word: the marks stay.) */
export function heardThat(state: PermitState, wallets: readonly string[]): void {
  try {
    for (const mark of wallets.map(markOf)) {
      if (state === "on") localStorage.setItem(mark, String(Date.now()));
      else if (state !== "none") localStorage.removeItem(mark);
    }
  } catch {
    // (A browser that keeps nothing: it is seen to on the screens with orders.)
  }
}

/** Is it time, for the account with these wallets? Says so once, and then not before
 *  the next time, whatever comes of it: there are months for it. */
export function dueNow(wallets: readonly string[]): boolean {
  try {
    const its = wallets.map(markOf).filter((mark) => localStorage.getItem(mark) !== null);
    if (its.length === 0 || its.some((mark) => Math.abs(Date.now() - Number(localStorage.getItem(mark))) < SEE_TO_IT_EVERY_MS)) return false;
    for (const mark of its) localStorage.setItem(mark, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}
