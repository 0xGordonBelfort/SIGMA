"use client";
// DEV-ONLY MOCK DOOR over whichever Perps source is active (useActivePerps:
// the shared test wallet or a signed-in tester's own account): with
// ?perpsMock=position in the URL, the account shows ONE fake open position —
// on ?perpsMockCoin=<market> (default SOL): long 2 at 70, a Take Profit
// trigger at 80 and a Stop Loss at 60 — so the position chrome (the chart's
// chips, the position cards) can be looked at while the preview account is
// flat. Nobody may trade to test it, so in this mode EVERY send of the source
// is refused with MOCK_REFUSAL and makes no network call; the state poll goes
// on as usual for everything else. It cannot exist in a production build:
// every path below is behind `process.env.NODE_ENV !== "production"`, which
// the build replaces with a constant (the same gate as ?perpsMobile=1).
import { useEffect, useState } from "react";
import type { PerpsReply, PerpsSource, TestnetAccount, TestnetState } from "./useTestnet";

export const MOCK_REFUSAL: PerpsReply & { unknown?: boolean } = {
  ok: false,
  error: "Mock position: nothing is sent.",
};

/** The mocked market, or null (always null in production). Read after
 *  mount, so the server render and the first client render agree. */
export function useDevMockCoin(): string | null {
  const [coin, setCoin] = useState<string | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("perpsMock") !== "position") return;
    const want = (q.get("perpsMockCoin") ?? "SOL").toUpperCase();
    setCoin(/^[A-Z0-9]{1,16}$/.test(want) ? want : "SOL");
  }, []);
  return process.env.NODE_ENV === "production" ? null : coin;
}

/** The polled state with the fake position (and its two triggers) in place
 *  of anything real on that market. Trading reads as enabled so the controls
 *  can be opened; whatever they send is refused (MOCK_REFUSAL). */
export function withMockPosition(state: TestnetState, coin: string): TestnetState {
  if (process.env.NODE_ENV === "production") return state;
  const real = state.account;
  const at = 1_700_000_000_000;
  const trigger = (oid: number, kind: "tp" | "sl", price: number): TestnetAccount["orders"][number] => ({
    coin,
    oid,
    side: "sell",
    price,
    size: 2,
    at,
    trigger: { kind, price },
    reduceOnly: true,
    positionTpsl: true,
  });
  const account: TestnetAccount = {
    user: real?.user ?? "0x0000000000000000000000000000000000000000",
    accountValue: real?.accountValue ?? 1_000,
    withdrawable: real?.withdrawable ?? 986,
    positions: [
      ...(real?.positions ?? []).filter((p) => p.coin !== coin),
      {
        coin,
        size: 2,
        entryPx: 70,
        unrealizedPnl: 0,
        positionValue: 140,
        returnOnEquity: 0,
        liquidationPx: 36.5,
        marginUsed: 14,
        leverage: { type: "cross", value: 10 },
        cumFundingSinceOpen: 0,
      },
    ],
    orders: [
      ...(real?.orders ?? []).filter((o) => o.coin !== coin),
      trigger(900_000_001, "tp", 80),
      trigger(900_000_002, "sl", 60),
    ],
    fills: real?.fills ?? [],
    // Whether that list is known at all: a list that could not be read is
    // not "no fills" (fillEvents.ts). Absent with no real account, which
    // counts as known.
    fillsKnown: real?.fillsKnown,
    agentApproved: real?.agentApproved ?? true,
    builderFeeApproved: real?.builderFeeApproved ?? 0,
  };
  return { ...state, flagged: true, loaded: true, enabled: true, reason: null, account };
}

/** The source with the fake position in its state and EVERY send refused
 *  without a network call — trades, closes, TP / SL, leverage, cancels, the
 *  kill switch, and a tester's enable and money moves (reads — the poll,
 *  readLeverage, the deposit quote — go on). The
 *  source itself in a production build. */
export function withMockSource(source: PerpsSource, coin: string | null): PerpsSource {
  if (process.env.NODE_ENV === "production" || !coin) return source;
  return refusingSource({ ...source, state: withMockPosition(source.state, coin) }, MOCK_REFUSAL);
}

/** The source with EVERY send answered by `refusal`, and no network call made
 *  for any of them. Shared by the two dev-only mock doors (this file's and
 *  devMockFill.ts), so neither can leave a send open. The source itself in a
 *  production build. */
export function refusingSource(source: PerpsSource, refusal: PerpsReply & { unknown?: boolean }): PerpsSource {
  if (process.env.NODE_ENV === "production") return source;
  const refuse = async () => refusal;
  return {
    ...source,
    place: refuse,
    closeAll: refuse,
    close: refuse,
    setTpsl: refuse,
    setLeverage: refuse,
    cancel: refuse,
    kill: refuse,
    resume: refuse,
    // A tester's own account: its enable and money moves are refused too.
    tester: source.tester && {
      ...source.tester,
      enable: refuse,
      funds: source.tester.funds && {
        ...source.tester.funds,
        withdraw: refuse,
        deposit: refuse,
        buyWithCard: refuse,
      },
    },
  };
}
