"use client";
// DEV-ONLY RECORDED FILL over whichever Perps source is active: with
// ?perpsMock=fill in the URL the account's fill list is a RECORDED one, and a
// new recorded row joins it three seconds after the account is read, so what
// the page does on a fill (the diamond animation, the post-trade prompt) can
// be looked at WITHOUT AN ORDER. Nobody may trade to test a fill, so in this
// mode EVERY send of the source is refused with MOCK_FILL_REFUSAL and makes
// no network call (devMockPosition.ts refusingSource); the reads go on.
//
//   ?perpsMock=fill                    one recorded fill, as the page draws a
//                                      fill today
//   &perpsMockCoin=<market>            on that market (default BTC)
//   &perpsMockCredit=1                 …drawn as a fill that WAS credited: the
//                                      "+1" and the rank bar's count (this
//                                      session only; nothing is recorded, and
//                                      the server is never asked about a
//                                      recorded fill)
//   window.dispatchEvent(new Event("sigma:perps-mock-fill"))   the next one:
//                                      open long, close long, open short,
//                                      close short, round again
//
// The account's real fills are left out in this mode (its positions, orders
// and balances stay), so a real fill arriving late can never be taken for the
// recorded one. It cannot exist in a production build: every path below is
// behind `process.env.NODE_ENV !== "production"`, which the build replaces
// with a constant (the same gate as ?perpsMock=position).
import { useEffect, useMemo, useRef, useState } from "react";
import { refusingSource } from "./devMockPosition";
import type { PerpsReply, PerpsSource, TestnetAccount } from "./useTestnet";

type Fill = TestnetAccount["fills"][number];

export const MOCK_FILL_REFUSAL: PerpsReply & { unknown?: boolean } = {
  ok: false,
  error: "Mock fill: nothing is sent.",
};
/** Dispatch on window for the next recorded fill. */
export const MOCK_FILL_EVENT = "sigma:perps-mock-fill";
const FIRST_FILL_MS = 3_000;
const NO_FILLS: Fill[] = [];

/** The n-th recorded row: a venue fill as the account read maps it. */
export function recordedFill(coin: string, n: number, at: number): Fill {
  const btc = coin === "BTC";
  const price = btc ? 43_885 : 100;
  const size = btc ? 0.0123 : 5;
  const step = [
    { side: "buy", dir: "Open Long", startPosition: 0 },
    { side: "sell", dir: "Close Long", startPosition: size },
    { side: "sell", dir: "Open Short", startPosition: 0 },
    { side: "buy", dir: "Close Short", startPosition: -size },
  ] as const;
  return { coin, price, size, at, builderFee: null, tid: 900_000_000 + n, oid: 800_000_000 + n, ...step[n % step.length] };
}

/** Whether the recorded-fill door is open. False in a production build.
 *  Read in a handler, never during render. */
export function isDevMockFill(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return new URLSearchParams(window.location.search).get("perpsMock") === "fill";
}

/** Whether the recorded fill is to be drawn as a credited one. False in a
 *  production build and outside the mock door. Read in a handler, never
 *  during render. */
export function devMockFillCredited(): boolean {
  return isDevMockFill() && new URLSearchParams(window.location.search).get("perpsMockCredit") === "1";
}

/** The source with the recorded fills in place of the account's own and every
 *  send refused; the source itself without the door (always, in production). */
export function useDevMockFill(source: PerpsSource): PerpsSource {
  // Read after mount, so the server render and the first client render agree.
  const [coin, setCoin] = useState<string | null>(null);
  const [fills, setFills] = useState<Fill[]>(NO_FILLS);
  const count = useRef(0);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("perpsMock") !== "fill") return;
    const want = (q.get("perpsMockCoin") ?? "BTC").toUpperCase();
    setCoin(/^[A-Z0-9]{1,16}$/.test(want) ? want : "BTC");
  }, []);
  // Wait for the account's first answer (or for there to be none coming):
  // the account's address is settled by then, so the recorded row is news to
  // a reader that has already seen an empty list for it.
  const ready = source.state.loaded || !source.state.flagged;
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !coin || !ready) return;
    const add = () => setFills((list) => [recordedFill(coin, count.current++, Date.now()), ...list].slice(0, 8));
    const timer = setTimeout(add, FIRST_FILL_MS);
    window.addEventListener(MOCK_FILL_EVENT, add);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(MOCK_FILL_EVENT, add);
    };
  }, [coin, ready]);
  return useMemo(() => {
    if (process.env.NODE_ENV === "production" || !coin) return source;
    const real = source.state.account;
    const account: TestnetAccount = {
      user: real?.user ?? "0x0000000000000000000000000000000000000000",
      accountValue: real?.accountValue ?? 1_000,
      withdrawable: real?.withdrawable ?? 986,
      maintenanceMargin: real?.maintenanceMargin,
      totalNotional: real?.totalNotional,
      positions: real?.positions ?? [],
      orders: real?.orders ?? [],
      fills,
      agentApproved: real?.agentApproved ?? true,
      builderFeeApproved: real?.builderFeeApproved ?? 0,
    };
    return refusingSource(
      { ...source, state: { ...source.state, flagged: true, loaded: true, enabled: true, reason: null, account } },
      MOCK_FILL_REFUSAL
    );
  }, [source, coin, fills]);
}
