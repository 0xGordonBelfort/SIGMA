// Spot orders: the executor in use. What happens when an order's level is
// reached is ONE implementation of `OrderExecutor` (ports.ts), and today there
// is exactly one: the owner is told, and the owner fills it.
//
// ── ⚠️ NOTHING IN THIS FILE SIGNS, AND NOTHING HERE MAY ──
// Sigma holds no key that can trade for a user. Every spot trade is signed in
// the user's own browser by the user's own wallet, and the routes that
// broadcast say so in capitals (src/app/api/intents/[id]/submit/route.ts:
// "THERE IS NO SIGNING KEY IN THIS FILE, AND THERE MUST NEVER BE ONE").
// An order that fills while its owner is away needs someone else to sign:
// the wallet provider on the owner's standing permission, a program that
// holds the funds, or a key Sigma keeps. Which of those, if any, is the
// founder's decision (docs/spot-orders-design-2026-12-23.md, "Who signs").
// Until it is made, an executor that fills while the owner is away does
// not exist in this codebase, and scripts/verify-orders.ts fails if this
// folder ever imports a keypair, reads a secret, or registers an executor
// whose `fillsWhileAway` is true.
//
// So `notify` is honest about what it is: reaching the level writes a bell
// row in the same transaction as the status change (the store does that; a
// crash between the two cannot leave a ready order nobody was told about, or
// tell someone twice), and the fill is the owner's one slide. It is not a
// stop loss that sells for a sleeping owner, and no screen may say it is
// (`fillsWhileAway` is sent with every list).

import { RENOTIFY_AFTER_MS } from "./constants";
import type { OrderExecutor } from "./ports";
import type { OrderRecord } from "./types";

export interface NotifyExecutorDeps {
  /** Bump the owner's bell after the row is committed. May fail quietly: the
   *  bell also polls, so a dropped push heals itself. */
  announce: (userId: string, notificationId: string) => Promise<void> | void;
  renotifyAfterMs?: number;
}

/** Tell the owner; the owner fills it. */
export function notifyExecutor(deps: NotifyExecutorDeps): OrderExecutor {
  const quietFor = deps.renotifyAfterMs ?? RENOTIFY_AFTER_MS;
  return {
    id: "notify",
    fillsWhileAway: false,
    onTrigger(order: OrderRecord, now: number) {
      // An order can become ready more than once (the price comes back, goes
      // away, comes back), and the bell rings EVERY time: with this executor
      // the bell is the stop, and a real second fall minutes after a first
      // touch must ring too. The quiet period is only a floor of a minute
      // between two rings of one order; an order cannot become ready again
      // sooner than that anyway (evaluate.ts, rule 4).
      const last = order.lastNotifiedAt;
      return { notify: last === null || now - last >= quietFor };
    },
    async afterTrigger(order: OrderRecord, notificationId: string | null) {
      if (!notificationId) return;
      try {
        await deps.announce(order.userId, notificationId);
      } catch {
        // The row is written; only the live nudge was lost.
      }
    },
  };
}
