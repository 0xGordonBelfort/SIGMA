// Spot orders: what happens when an order's level is reached. One of two things,
// and the order itself says which (types.ts `ExecutorId`).
//
//   ITS OWNER FILLS IT. Reaching the level writes a bell row in the same
//   transaction as the status change (the store does that; a crash between the
//   two cannot leave a ready order nobody was told about, or tell someone
//   twice), and the fill is the owner's one slide.
//
//   IT FILLS BY ITSELF. Nobody is told that its level was reached: the hand
//   (hand/hand.ts) makes the trade at this very look, and the bell rings when it
//   is bought or sold. Only an order whose owner has allowed that trade is one of
//   these, and only while `away` says that such orders are filled here.
//
// Nothing in this file signs or trades. Which of the two is on is
// server/switches.ts', and an order that was to fill by itself is its owner's to
// slide wherever that is off: `fillsWhileAway` is sent with every list, so that no
// screen says otherwise.

import { NUDGE_FOR_MS, RENOTIFY_AFTER_MS } from "./constants";
import type { OrderExecutor } from "./ports";
import type { OrderRecord } from "./types";

export interface OrderExecutorDeps {
  /** Bump the owner's bell after the row is committed. May fail quietly, or take its
   *  time: the bell also polls, so a dropped push heals itself. */
  announce: (userId: string, notificationId: string) => Promise<void> | void;
  /** Are orders filled here whose owner has allowed it? Left out: none is. */
  away?: () => boolean;
  renotifyAfterMs?: number;
}

export function orderExecutor(deps: OrderExecutorDeps): OrderExecutor {
  const quietFor = deps.renotifyAfterMs ?? RENOTIFY_AFTER_MS;
  const away = () => deps.away?.() === true;
  return {
    // Its owner's, until a permission has been SEEN to hold what it needs
    // (permit/service.ts).
    id: "notify",
    get fillsWhileAway() {
      return away();
    },
    onTrigger(order: OrderRecord, now: number) {
      if (order.executor === "signer" && away()) return { notify: false };
      // An order can become ready more than once (the price comes back, goes
      // away, comes back), and the bell rings EVERY time: here the bell is the
      // stop, and a real second fall minutes after a first touch must ring too.
      // The quiet period is only a floor of a minute between two rings of one
      // order; an order cannot become ready again sooner than that anyway
      // (evaluate.ts, rule 4).
      const last = order.lastNotifiedAt;
      return { notify: last === null || now - last >= quietFor };
    },
    async afterTrigger(order: OrderRecord, notificationId: string | null) {
      if (!notificationId) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, NUDGE_FOR_MS)));
      try {
        await Promise.race([deps.announce(order.userId, notificationId), late]);
      } catch {
        // The row is written; only the live nudge was lost.
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
