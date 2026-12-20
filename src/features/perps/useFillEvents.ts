"use client";
// The account's NEW fills, handed to one listener (fillEvents.ts holds the
// rule and its check). Each caller keeps its own memory of what it has seen,
// so two readers of the same account share nothing: one of them failing or
// unmounting cannot keep a fill from the other.
//
// It reads what the page already polls (`account.fills`, the venue's own list
// of the account's trades). It makes no request and sends nothing.
import { useEffect, useRef } from "react";
import { NO_FILL_WATCH, watchFills, type PerpsFillEvent } from "./fillEvents";
import type { TestnetAccount } from "./useTestnet";

/** Calls `onFill` once for each fill event of `account` that was not in the
 *  list before, oldest first. The first list read for an account is history
 *  and calls `onFill` for nothing; `onBaseline`, when given, is called once
 *  then with the account (again after a switch to another account). A list
 *  that could not be read (`fillsKnown: false`) is no list: it is neither
 *  the baseline nor news. Either callback may change between renders: the
 *  latest one is called. */
export function useFillEvents(
  account: TestnetAccount | null,
  onFill: (event: PerpsFillEvent) => void,
  onBaseline?: (user: string) => void
): void {
  const watch = useRef(NO_FILL_WATCH);
  const listener = useRef(onFill);
  const baselineListener = useRef(onBaseline);
  useEffect(() => {
    listener.current = onFill;
    baselineListener.current = onBaseline;
  });
  const user = account?.user ?? null;
  const fills = account?.fillsKnown === false ? null : account?.fills;
  useEffect(() => {
    const next = watchFills(watch.current, user, fills);
    watch.current = next.watch;
    if (next.baseline && user) baselineListener.current?.(user);
    for (const event of next.events) listener.current(event);
  }, [user, fills]);
}
