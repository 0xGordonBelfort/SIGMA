"use client";
// Client side of TESTNET execution. Talks only to this app's own
// /api/perps/testnet routes; no key and no signature ever reaches the browser.
import { useCallback, useEffect, useState } from "react";
import { PERPS_TESTNET_EXECUTION } from "./config";

export interface TestnetAccount {
  user: string;
  accountValue: number;
  withdrawable: number;
  positions: { coin: string; size: number; entryPx: number; unrealizedPnl: number }[];
  orders: { coin: string; oid: number; side: "buy" | "sell"; price: number; size: number; at: number }[];
  fills: {
    coin: string;
    side: "buy" | "sell";
    price: number;
    size: number;
    at: number;
    builderFee: number | null;
  }[];
  agentApproved: boolean;
  builderFeeApproved: number;
}

export interface TestnetState {
  /** The client flag. False → the hook does nothing at all. */
  flagged: boolean;
  /** Every server switch is on. */
  enabled: boolean;
  reason: string | null;
  halted: boolean;
  builder: string | null;
  account: TestnetAccount | null;
  error: string | null;
}

const OFF: TestnetState = {
  flagged: PERPS_TESTNET_EXECUTION,
  enabled: false,
  reason: PERPS_TESTNET_EXECUTION ? "Checking…" : "Testnet execution is switched off.",
  halted: false,
  builder: null,
  account: null,
  error: null,
};

async function post(path: string, body: unknown) {
  const res = await fetch(`/api/perps/testnet/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json().catch(() => ({ ok: false, error: "Couldn't reach Sigma. Try again." }))) as {
    ok: boolean;
    error?: string;
    [k: string]: unknown;
  };
}

export function useTestnet() {
  const [state, setState] = useState<TestnetState>(OFF);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!PERPS_TESTNET_EXECUTION) return;
    let alive = true;
    const load = async () => {
      try {
        const d = await (await fetch("/api/perps/testnet/state", { cache: "no-store" })).json();
        if (!alive) return;
        setState({
          flagged: true,
          enabled: !!d.enabled,
          reason: d.reason ?? null,
          halted: !!d.halted,
          builder: d.builder ?? null,
          account: d.account ?? null,
          error: d.error ?? null,
        });
      } catch {
        if (alive) setState((s) => ({ ...s, error: "Couldn't reach Sigma. Try again." }));
      }
    };
    load();
    const id = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [tick]);

  return {
    state,
    refresh,
    /** `confirmed: true` is only ever sent from the Confirm order button. */
    place: async (order: {
      coin: string;
      side: "buy" | "sell";
      type: "limit" | "market";
      price: number | null;
      sizeUsd: number;
    }) => {
      const r = await post("order", { ...order, confirmed: true });
      refresh();
      return r;
    },
    cancel: async (coin: string, oid: number) => {
      const r = await post("cancel", { coin, oid });
      refresh();
      return r;
    },
    kill: async () => {
      const r = await post("kill", {});
      refresh();
      return r;
    },
    resume: async () => {
      const r = await post("kill", { resume: true });
      refresh();
      return r;
    },
  };
}

export type Testnet = ReturnType<typeof useTestnet>;
