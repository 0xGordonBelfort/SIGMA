"use client";

// One thing sold out of the reader's wallet, for the window that sells it: what is known of it
// (keptPayment.ts), the button that pays or finishes it (walletPayment.ts), and nothing on screen.

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { getConnection } from "@/lib/solanaConfig";
import { NOTHING, clear, hear, keyOf, look, type KeptPayment, type Standing } from "./keptPayment";
import { finish, press, type Signed, type Till } from "./walletPayment";

/** What is known of one thing sold to one wallet, and told again whenever that changes. */
export function useStanding<B, R>(what: string, wallet: string | null): Standing<B, R> {
  // Before the wallet is known there is still something to say: that it isn't.
  const key = keyOf(what, wallet ?? "");
  return useSyncExternalStore(
    hear,
    () => look<B, R>(key),
    () => NOTHING
  );
}

export function useWalletPayment<B, R>(sale: {
  /** What is sold, told apart from everything else that is: "matrix", "creator:max". */
  what: string;
  wallet: string | null;
  /** Its window is on screen. One that was left is finished as it opens, and it starts afresh
   *  once it has closed. */
  open: boolean;
  record: (kept: KeptPayment<B>) => Promise<R>;
  /** It has just been put on the account. */
  onPaid?: (answer: R) => void;
}): Standing<B, R> & {
  pay: (prepare: () => Promise<Signed<B> | null>) => Promise<void>;
  finish: () => Promise<void>;
  /** The window starts afresh: another can be bought. */
  startOver: () => void;
} {
  const { what, open } = sale;
  const wallet = sale.wallet ?? "";
  const standing = useStanding<B, R>(what, wallet);
  const latest = useRef(sale);
  latest.current = sale;

  const run = useCallback(
    async (work: (till: Till<B, R>) => Promise<void>) => {
      // As they stand now: the window can be about something else by the time it ends, or gone.
      const { record, onPaid } = latest.current;
      const key = keyOf(what, wallet);
      const before = look<B, R>(key).paid;
      await work({ what, wallet, chain: getConnection(), record });
      const { paid } = look<B, R>(key);
      if (paid && paid !== before) onPaid?.(paid.answer);
    },
    [what, wallet]
  );
  const pay = useCallback((prepare: () => Promise<Signed<B> | null>) => run((till) => press(till, prepare)), [run]);
  const finishIt = useCallback(() => run((till) => finish(till)), [run]);
  const startOver = useCallback(() => clear(keyOf(what, wallet)), [what, wallet]);

  useEffect(() => {
    if (!open) return;
    void finishIt();
    return startOver;
  }, [open, finishIt, startOver]);

  return { ...standing, pay, finish: finishIt, startOver };
}
