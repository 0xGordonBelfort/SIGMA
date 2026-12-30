// Is a payment for the $18 plan still waiting to be put on the account? Light on purpose:
// the dashboard asks here before it loads anything that signs. The payment itself is kept
// where every other one is (lib/payments/keptPayment.ts).

import { anyKept, keep, keyOf } from "@/lib/payments/keptPayment";

export const MATRIX = "matrix";

/** Where one was kept until 2026-12-30, and lost when its owner signed out. */
const OLD = "sigma:matrix-payment";

/** Whoever's: only the wallet that made it can finish it. */
export function keptPayment(): boolean {
  try {
    const old = JSON.parse(window.localStorage.getItem(OLD) ?? "null") as { signature: string; wallet: string; lastBlock: number } | null;
    // It was signed 150 blocks before its last, and a slot's number is never below its block's.
    const moved = old?.signature && old.wallet && keep(keyOf(MATRIX, old.wallet), { ...old, slot: old.lastBlock - 150, bought: { referral: null, quote: null } });
    if (moved || !old?.signature) window.localStorage.removeItem(OLD);
  } catch {
    // Storage is off, or holds something else: nothing is kept there.
  }
  return anyKept(MATRIX);
}
