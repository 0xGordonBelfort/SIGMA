"use client";

// Spot orders across the whole ACCOUNT: every order the signed-in account
// holds, on any asset, for an account-level view (a list of what is waiting,
// what is ready, and what has lately ended). Data only: no component, no
// styling, nothing kept in the browser.
//
// The same rule as useSpotOrders (the founder's, pinned by
// scripts/verify-honest-actions.ts: "wired to the real server path (success
// only after it answers ok) or hidden until it can be"):
//
//   available   false until the first list has answered ok; false while the
//               server says orders are not on offer; and false while no order
//               can be placed (`placing` or `watching` false in `system`)
//               unless the account still has an order that stands, which its
//               owner must be able to see and take down. A view that offers anything
//               to do with orders hides it while this is false. Once a list
//               has answered, "not on offer" must be heard three times in a
//               row to be believed, as there; until then what was read stays,
//               with the reason in `error`.
//   orders      only what the server sent; live ones first, then the buys that
//               have filled and are held. (A take profit and a stop that a
//               limit buy carried name it: `parentId`.)
//   cancel, putAway
//               resolve `ok: true` only after the server answered ok, and as
//               soon as it did: the server's own copy is laid in, and the list
//               is read again behind the answer. As there, `cancel` never
//               touches a buy that has filled, and `putAway` is for that one.
//   watched(o)  false for an order nothing has priced lately, whatever its
//               status says; of a buy that is held, asked of its exits.
//   permission  the owner's, for their orders to fill by themselves: the same
//               as there (usePermission.ts).
//
// With `opts.dollars` what an order that is over leaves goes back into its owner's
// dollars, as there (dollars.ts).
//
// It does not ask the server to LOOK (that is per asset, and the page showing
// the asset's chart does it): it reads the list again, gently, while the tab
// is visible, so a view left open follows the watcher; and once a minute, or
// less where orders are not on offer, while nothing is live. Whatever a slide
// on another page still owes the server is sent meanwhile (fillFlow.ts, WHAT
// IS OWED).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { asOrdersError, cancelOrder, listOrders, notDone, putAwayOrder, sendUntilAnswered, serverNow, tapTime, type OrdersError } from "./client";
import type { DollarSwaps } from "./dollars";
import { changedElsewhere, usePageVisible } from "./errand";
import { isLive, type OrderSystemView, type SpotOrderView } from "./types";
import { useDollars } from "./useDollars";
import { usePermission, type OrderPermission } from "./usePermission";
import {
  NO_PAUSE,
  NO_REFUSALS,
  NOT_ON_OFFER_TIMES,
  QUIET_EVERY_MS,
  QUIET_SLOWEST_MS,
  leftOf,
  liveIds,
  notOnOffer,
  refusedAgain,
  sawFill,
  sendOwed,
  stands,
  useJustFilled,
  useOwed,
  useSeenTo,
  type CancelResult,
  type Pause,
  type Refusals,
} from "./useSpotOrders";
import { isDrawnWatched, laysAlone } from "./view";

/** How often an open account view reads the list again, unless told otherwise. */
export const ACCOUNT_ORDERS_POLL_MS = 30_000;
/** Never faster than this. */
export const ACCOUNT_ORDERS_MIN_POLL_MS = 10_000;
const MAX_BACKOFF_MS = 120_000;
const FIRST_AGAIN_MS = 5_000;
const WATCH_TICK_MS = 15_000;

export interface AccountOrders {
  available: boolean;
  system: OrderSystemView | null;
  permission: OrderPermission;
  /** The first read has not ended yet. */
  loading: boolean;
  /** Why the last read failed, in a sentence; null when it did not, and null
   *  while orders are simply not on offer. */
  error: string | null;
  /** Every order the server sent: `live`, then `held`, then `ended`. */
  orders: readonly SpotOrderView[];
  /** Those that can still act: ready first, then being filled, then waiting;
   *  newest first within each. */
  live: readonly SpotOrderView[];
  /** The limit buys that have filled and are still held, the latest first. */
  held: readonly SpotOrderView[];
  /** Those that have ended (filled, cancelled, ended by date, given up on),
   *  the most recently ended first. */
  ended: readonly SpotOrderView[];
  /** As useSpotOrders gives them, over every asset. */
  justFilled: readonly SpotOrderView[];
  sawFill: (orderId: string) => void;
  watched: (order: { id: string }) => boolean;
  cancel: (orderId: string) => Promise<CancelResult>;
  putAway: (orderId: string) => Promise<CancelResult>;
  refresh: () => Promise<void>;
}

interface View {
  orders: readonly SpotOrderView[];
  system: OrderSystemView | null;
  /** A list has answered ok. */
  listed: boolean;
  settled: boolean;
  /** The server said orders are not on offer to this viewer. */
  off: boolean;
  refusals: Refusals;
  error: string | null;
}

const NONE: readonly SpotOrderView[] = [];
const blank = (settled: boolean): View => ({ orders: NONE, system: null, listed: false, settled, off: false, refusals: NO_REFUSALS, error: null });

const LIVE_RANK: Record<string, number> = { triggered: 0, filling: 1, open: 2 };
const time = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const liveOrder = (a: SpotOrderView, b: SpotOrderView) =>
  (LIVE_RANK[a.status] ?? 9) - (LIVE_RANK[b.status] ?? 9) || time(b.createdAt) - time(a.createdAt);
const endedAt = (o: SpotOrderView) => time(o.closed.at) || time(o.fill.filledAt) || time(o.createdAt);
const endedOrder = (a: SpotOrderView, b: SpotOrderView) => endedAt(b) - endedAt(a);

interface Scope {
  alive: boolean;
  ctl: AbortController;
}

export function useAccountOrders(opts: { enabled?: boolean; pollMs?: number; dollars?: DollarSwaps } = {}): AccountOrders {
  const enabled = opts.enabled ?? true;
  const every = Math.max(ACCOUNT_ORDERS_MIN_POLL_MS, opts.pollMs ?? ACCOUNT_ORDERS_POLL_MS);

  const [view, setView] = useState<View>(() => blank(!enabled));
  // The server's time, as near as its answers tell it (client.ts `serverNow`).
  const [now, setNow] = useState(() => serverNow());
  const visible = usePageVisible();

  const scopeRef = useRef<Scope | null>(null);
  // Reads go one after another; one list waits at a time.
  const lineRef = useRef<Promise<unknown>>(Promise.resolve());
  const queuedRef = useRef<Promise<boolean> | null>(null);
  const pauseRef = useRef<Pause>(NO_PAUSE);
  /** How many answers other than a read's have been laid into the list. A read
   *  that was asked for before one of them is older than what is shown. */
  const laidRef = useRef(0);

  /** A READ failed. (A refused cancel is that cancel's own answer.) */
  const failed = useCallback((scope: Scope, error: OrdersError) => {
    if (!scope.alive) return;
    if (error.code === "RATE_LIMITED" && error.retryAfterMs !== null) pauseRef.current = { from: Date.now(), ms: error.retryAfterMs };
    setView((prev) => {
      if (!notOnOffer(error)) return { ...prev, settled: true, error: error.message };
      const refusals = refusedAgain(prev.refusals);
      if (prev.listed && refusals.times < NOT_ON_OFFER_TIMES) return { ...prev, settled: true, refusals, error: error.message };
      return { ...blank(true), off: true };
    });
  }, []);

  /** The server's own copy of one order, laid into the list, where it can be
   *  by itself (view.ts `laysAlone`). Whoever does asks for the list next: a
   *  read that was out meanwhile is dropped. */
  const patch = useCallback((scope: Scope, order: SpotOrderView, putAway = false) => {
    if (!scope.alive) return;
    laidRef.current += 1;
    // The exits of a buy that is put away went with it.
    const stays = (o: SpotOrderView) => o.id !== order.id && !(putAway && o.parentId === order.id);
    setView((prev) => (prev.listed && laysAlone(order, prev.orders) ? { ...prev, orders: [order, ...prev.orders.filter(stays)] } : prev));
    setNow(serverNow());
  }, []);

  const read = useCallback(
    async (scope: Scope): Promise<boolean> => {
      if (!scope.alive) return false;
      const laid = laidRef.current;
      try {
        const answer = await listOrders({}, { signal: scope.ctl.signal });
        if (!scope.alive) return false;
        // An order was changed while this was on its way, and it would put it
        // back as it was. It is dropped: whoever changed it has asked for the
        // list behind it.
        if (laid !== laidRef.current) return true;
        setView({ orders: answer.orders, system: answer.system, listed: true, settled: true, off: false, refusals: NO_REFUSALS, error: null });
        setNow(serverNow());
        return true;
      } catch (e) {
        const error = asOrdersError(e);
        if (scope.alive && error.code !== "ABORTED") failed(scope, error);
        return false;
      }
    },
    [failed]
  );

  const requestList = useCallback(
    (scope: Scope): Promise<boolean> => {
      if (queuedRef.current) return queuedRef.current;
      const job = () => {
        queuedRef.current = null;
        return read(scope);
      };
      const queued = lineRef.current.then(job, job);
      lineRef.current = queued.catch(() => undefined);
      queuedRef.current = queued;
      return queued;
    },
    [read]
  );

  /** Send what slides still owe the server. Never waited for by a read. */
  const flushOwed = useCallback(
    async (scope: Scope | null, everything = true): Promise<void> => {
      const { orders, answered } = await sendOwed(everything);
      if (!scope?.alive || answered === 0) return;
      for (const order of orders) patch(scope, order);
      void requestList(scope);
    },
    [patch, requestList]
  );

  useEffect(() => {
    if (!enabled) {
      scopeRef.current = null;
      setView(blank(true));
      return;
    }
    const scope: Scope = { alive: true, ctl: new AbortController() };
    scopeRef.current = scope;
    queuedRef.current = null;
    pauseRef.current = NO_PAUSE;
    setView(blank(false));
    void requestList(scope);
    void flushOwed(scope);
    return () => {
      scope.alive = false;
      scope.ctl.abort();
      if (scopeRef.current === scope) scopeRef.current = null;
    };
  }, [enabled, requestList, flushOwed]);

  const hasLive = view.orders.some((o) => isLive(o.status));
  const firstAgain = enabled && view.settled && !view.listed;
  const looking = hasLive || view.error !== null;

  // Read again, gently, while the tab is visible: at the view's own pace where
  // there is a live order or a read to make good, and quietly otherwise.
  useEffect(() => {
    if (!enabled || !visible) return;
    const scope = scopeRef.current;
    if (!scope) return;
    let stopped = false;
    let timer: number | null = null;
    let failures = 0;
    const pace = looking ? every : Math.max(every, QUIET_EVERY_MS);
    const slowest = looking ? MAX_BACKOFF_MS : QUIET_SLOWEST_MS;
    const plan = (ms: number) => {
      timer = window.setTimeout(() => void tick(), Math.max(ms, leftOf(pauseRef.current)));
    };
    const tick = async () => {
      timer = null;
      const ok = await requestList(scope);
      if (stopped) return;
      failures = ok ? 0 : failures + 1;
      plan(ok ? pace : Math.min(slowest, pace * 2 ** Math.min(failures, 3)));
    };
    plan(firstAgain ? FIRST_AGAIN_MS : pace);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled, visible, looking, firstAgain, every, requestList]);

  const sendDue = useCallback(() => void flushOwed(scopeRef.current, false), [flushOwed]);
  useOwed(enabled && visible, sendDue);

  // Back on screen: read again, once.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const was = wasVisible.current;
    wasVisible.current = visible;
    if (!visible || was) return;
    setNow(serverNow());
    const scope = scopeRef.current;
    if (!scope?.alive) return;
    void requestList(scope);
    void flushOwed(scope);
  }, [visible, requestList, flushOwed]);

  // `watched` goes false with time alone.
  useEffect(() => {
    if (!enabled || !visible || !hasLive) return;
    const timer = window.setInterval(() => setNow(serverNow()), WATCH_TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, visible, hasLive]);

  const screen = { visible, follows: enabled ? "every asset" : null, live: view.listed ? liveIds(view.orders) : null };
  const permission = usePermission(view.system?.fillsWhileAway ?? null, screen);
  useDollars(opts.dollars, screen);
  const readAgain = useCallback(() => {
    if (scopeRef.current?.alive) void requestList(scopeRef.current);
  }, [requestList]);
  useSeenTo(permission.busy, readAgain);

  /** One order changed, by the server's word. That is said as soon as it has
   *  answered; its own copy is laid in, and the list is read again behind it. */
  const change = useCallback(
    async (run: () => Promise<SpotOrderView>, putAway: boolean): Promise<CancelResult> => {
      const sent = await sendUntilAnswered(run);
      const scope = scopeRef.current;
      if (scope?.alive) {
        if (sent.ok) patch(scope, sent.value, putAway);
        void requestList(scope);
      } else changedElsewhere();
      return sent.ok ? { ok: true, order: sent.value } : notDone(sent);
    },
    [patch, requestList]
  );
  const cancel = useCallback(
    (orderId: string) => {
      const askedAt = tapTime(null);
      return change(() => cancelOrder(orderId, { askedAt }), false);
    },
    [change]
  );
  const putAway = useCallback((orderId: string) => change(() => putAwayOrder(orderId), true), [change]);

  const refresh = useCallback(async (): Promise<void> => {
    const scope = scopeRef.current;
    if (scope?.alive) await requestList(scope);
  }, [requestList]);

  const all = view.orders;
  const { live, held, ended, orders } = useMemo(() => {
    const liveNow: readonly SpotOrderView[] = all.filter((o) => isLive(o.status)).sort(liveOrder);
    const heldNow: readonly SpotOrderView[] = all.filter((o) => o.held).sort(endedOrder);
    const over: readonly SpotOrderView[] = all.filter((o) => !stands(o)).sort(endedOrder);
    return { live: liveNow, held: heldNow, ended: over, orders: [...liveNow, ...heldNow, ...over] as readonly SpotOrderView[] };
  }, [all]);
  const justFilled = useJustFilled(all, now);

  const system = view.system;
  const watched = useCallback(
    (order: { id: string }) => (system ? isDrawnWatched(order.id, all, system, now) : false),
    [all, system, now]
  );

  return {
    // Readable, and either a new order can be placed (and watched) or there is
    // one of the owner's that stands, to show and take down.
    available: view.listed && ((system?.placing === true && system.watching === true) || live.length > 0 || held.length > 0),
    system,
    permission,
    loading: enabled && !view.settled,
    error: view.error,
    orders,
    live,
    held,
    ended,
    justFilled,
    sawFill,
    watched,
    cancel,
    putAway,
    refresh,
  };
}
