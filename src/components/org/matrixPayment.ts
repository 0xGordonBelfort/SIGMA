// A payment for the $18 plan that has left the wallet and is not on the account
// yet, kept on the phone it was made on. A page closed on it (a locked phone, a
// swipe away) would otherwise forget the one thing the plan is claimed with.
// Light on purpose: a page asks here before it loads anything that signs.

const KEY = "sigma:matrix-payment";

export interface KeptPayment {
  signature: string;
  wallet: string;
  /** The last block it can still land in. */
  lastBlock: number;
}

/** The one kept here; with a wallet, only if that wallet made it. */
export function keptPayment(wallet?: string): KeptPayment | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as KeptPayment | null;
    if (!kept || typeof kept.signature !== "string" || typeof kept.lastBlock !== "number") return null;
    return wallet === undefined || kept.wallet === wallet ? kept : null;
  } catch {
    // Storage is off, or holds something else: nothing is kept.
    return null;
  }
}

export function keepPayment(kept: KeptPayment | null): void {
  try {
    if (kept) window.localStorage.setItem(KEY, JSON.stringify(kept));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage is off: the page it was paid on still follows it to its end.
  }
}
