// HOW MUCH THE PAGE MAY ASK THE VENUE, and what it does when the venue says
// "too much" (founder, 2026-12-07: "Perps chart fails to load on the MacBook
// 13-inch but renders fine on the Mac Mini").
//
// The venue counts reads per NETWORK ADDRESS, not per browser: 1,200 "weight"
// a minute for everything behind one router, whichever device or tab asked
// (its docs, "Rate limits and user limits", read 2026-12-07: the balance read
// costs 2, most others 20). Past that it answers 429 to whichever request
// comes next. Measured on the live page that day, one open Perps tab spent
// about 584 a minute just standing open (the open orders every 5 s were 240
// of it, the market list 200), so two tabs were the whole allowance, and the
// next device's chart read, which is asked once and not polled, was the one
// that showed as an error.
//
// A development build was worse: with nobody signed in to the wallet SDK the
// page polls this app's own server for the shared test wallet, and the server
// read every list of that account on every call, about 1,640 a minute from
// one open tab, more than the whole allowance, from the developer's own
// network address (server/testnet.ts accountState).
//
// Two rules follow, and this file holds the second:
//   1. Ask less. visiblePoll.ts: nothing while the tab is hidden.
//      accountReads.ts (a tester's own account, and the shared wallet's on
//      the dev server): the open orders and the fills when the account
//      changes, not on a timer. hooks.ts: the market list half as often.
//   2. When the venue does refuse for rate, every poll to that network stands
//      down for a while, longer each time it happens again, instead of asking
//      again a few seconds later and keeping the address refused.
//
// Read-only bookkeeping: nothing here sends, signs or reads a wallet, and no
// order waits on it (a send reads its own price and is never held back by a
// stand-down). The arithmetic is pure, with the clock handed in;
// readBudget.check.ts runs it.

export type VenueNet = "testnet" | "mainnet";

/** How long the polls stand down after a refusal for rate: the first step,
 *  then the next for each refusal that follows soon after. The venue counts
 *  by the minute, so the last step is a whole one. */
export const COOL_STEPS_MS: readonly number[] = [5_000, 10_000, 20_000, 40_000, 60_000];
/** A refusal this long after the last stand-down ended starts from the first
 *  step again. */
export const COOL_FORGET_MS = 120_000;

export interface Cooling {
  /** No poll to the network starts before this (ms). */
  until: number;
  /** Which of COOL_STEPS_MS the latest refusal took; -1 before any. */
  step: number;
}
export const NOT_COOLING: Cooling = { until: 0, step: -1 };

/** The stand-down after a refusal for rate noted at `now`. A refusal that
 *  lands while one is already running (a request that was out when it began)
 *  changes nothing: only a refusal of a request made AFTER a stand-down says
 *  that the stand-down was too short. */
export function afterRefusal(prev: Cooling, now: number): Cooling {
  if (now < prev.until) return prev;
  const fresh = prev.step < 0 || now - prev.until > COOL_FORGET_MS;
  const step = fresh ? 0 : Math.min(prev.step + 1, COOL_STEPS_MS.length - 1);
  return { until: now + COOL_STEPS_MS[step], step };
}

/** How much of a stand-down is left at `now`, in ms; 0 when none is. */
export const coolingLeft = (c: Cooling, now: number): number => Math.max(0, c.until - now);

/** True for an error that says the venue refused a read for rate: this app's
 *  own reads throw `HL_INFO_429` / `HL_MAINNET_INFO_429` (hl/client.ts), and
 *  the venue SDK's carry the response, with a message that starts with its
 *  status. */
export function isRateLimited(err: unknown): boolean {
  if (err == null || typeof err !== "object") return false;
  const o = err as { message?: unknown; response?: unknown };
  const status = (o.response as { status?: unknown } | null | undefined)?.status;
  if (status === 429) return true;
  return typeof o.message === "string" && /^(?:HL_(?:MAINNET_)?INFO_429$|429\b)/.test(o.message);
}

// One stand-down per network for the whole page: the address is refused, not
// the hook that happened to ask.
const cooling: Record<VenueNet, Cooling> = { testnet: NOT_COOLING, mainnet: NOT_COOLING };

/** The venue refused a read to `net` for rate. */
export function noteRateLimited(net: VenueNet, now: number = Date.now()): void {
  cooling[net] = afterRefusal(cooling[net], now);
}

/** How long the polls to `net` still stand down, in ms; 0 when they do not. */
export function rateLimitedMs(net: VenueNet, now: number = Date.now()): number {
  return coolingLeft(cooling[net], now);
}

/** `client` with every refusal for rate noted on its way to the caller. The
 *  venue SDK's client is one object of async methods and has no hook of its
 *  own for a response; its callers catch and drop some failures (a fills read
 *  that fails is kept as "not read" and never thrown), so the refusal is
 *  noted here, where it cannot be dropped. The answer and the error reach
 *  the caller unchanged. */
export function notingRateLimits<T extends object>(client: T, net: VenueNet): T {
  return new Proxy(client, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const out: unknown = (value as (...a: unknown[]) => unknown).apply(target, args);
        if (out == null || typeof (out as { then?: unknown }).then !== "function") return out;
        return (out as Promise<unknown>).catch((err: unknown) => {
          if (isRateLimited(err)) noteRateLimited(net);
          throw err;
        });
      };
    },
  });
}
