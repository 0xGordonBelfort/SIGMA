"use client";
// Client side of TESTNET execution. Talks only to this app's own
// /api/perps/testnet routes; no key and no signature ever reaches the browser.
import { useCallback, useEffect, useState } from "react";
import { PERPS_TESTNET_EXECUTION } from "./config";

/** The slider's ceiling, whatever a market allows. The server refuses more
 *  than the same number (server/testnet.ts MAX_LEVERAGE); keep the two in step. */
export const MAX_LEVERAGE = 40;
/** Where the slider starts for a market with nothing stored and nothing known
 *  from the account (clamped to the market's own maximum). */
export const DEFAULT_LEVERAGE = 10;

export interface TestnetPosition {
  coin: string;
  /** Signed, in coin: negative is a short. */
  size: number;
  entryPx: number;
  unrealizedPnl: number;
  positionValue: number;
  /** Unrealised PNL over the margin in use, as a fraction. */
  returnOnEquity: number;
  liquidationPx: number | null;
  marginUsed: number;
  leverage: { type: string; value: number };
  /** The venue's sign: funding PAID since the position opened. */
  cumFundingSinceOpen: number;
}

/** One line of the close route's answer. */
export interface TestnetCloseResult {
  coin: string;
  ok: boolean;
  status?: "filled";
  size?: string;
  price?: string;
  avgPx?: string;
  error?: string;
  /** Leftover Take Profit / Stop Loss triggers of this market the server
   *  removed after the close; absent when there were none. */
  triggersCancelled?: number;
  /** Set when they could not be removed and are still resting. */
  triggerCancelError?: string;
}

export interface TestnetAccount {
  user: string;
  accountValue: number;
  withdrawable: number;
  positions: TestnetPosition[];
  orders: {
    coin: string;
    oid: number;
    side: "buy" | "sell";
    price: number;
    size: number;
    at: number;
    /** Set when the order is a Take Profit or Stop Loss trigger. */
    trigger?: { kind: "tp" | "sl"; price: number } | null;
    /** A resting order's own Take Profit / Stop Loss, held until it fills. */
    attached?: { kind: "tp" | "sl"; price: number }[];
  }[];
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
  /** The server has answered at least once. Until then `enabled: false`
   *  means "not known yet", not "off". */
  loaded: boolean;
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
  loaded: false,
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
          loaded: true,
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
    /** `confirmed: true` is only ever sent from the ticket's trade(). */
    place: async (order: {
      coin: string;
      side: "buy" | "sell";
      type: "limit" | "market";
      price: number | null;
      sizeUsd: number;
      /** Trigger prices sent WITH the order, as reduce-only orders for the
       *  same size. Left out, none is attached. */
      takeProfit?: number;
      stopLoss?: number;
    }) => {
      const r = await post("order", { ...order, confirmed: true });
      refresh();
      return r;
    },
    /** Close every open position. Carries NO size, side or market: the
     *  server reads the positions itself and sends reduce-only orders for
     *  them. `confirmed: true` is only ever sent from the position strip's
     *  second ("Confirm close") press. */
    closeAll: async () => {
      const r = await post("close", { confirmed: true });
      refresh();
      return r;
    },
    /** Set the account's leverage for one market (cross margin). Only ever
     *  called from the leverage slider's commit, after the user lets go.
     *  Never throws. `unknown: true` means no answer written by this app's
     *  route came back — the network failed, or something in between replied
     *  with an error page — so the change may or may not have been made. It
     *  is kept apart from a refusal (`ok: false` with the route's `error`)
     *  because the slider must not say "not set" about a change that may
     *  have landed. */
    setLeverage: async (
      coin: string,
      leverage: number
    ): Promise<{ ok: boolean; error?: string; unknown?: boolean }> => {
      let out: { ok: boolean; error?: string; unknown?: boolean } = { ok: false, unknown: true };
      try {
        const res = await fetch("/api/perps/testnet/leverage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ coin, leverage }),
        });
        const d = (await res.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null;
        // The route answers 200, 400, 403 or 422, always with a boolean
        // `ok`. Anything else did not come from it.
        if (res.status < 500 && d && typeof d.ok === "boolean") {
          out = { ok: d.ok, error: typeof d.error === "string" ? d.error : undefined };
        }
      } catch {
        // Stays unknown.
      }
      refresh();
      return out;
    },
    /** What the account's leverage for one market is right now, or null when
     *  it could not be read. A read: it sends nothing to the venue's exchange. */
    readLeverage: async (coin: string): Promise<number | null> => {
      try {
        const res = await fetch(`/api/perps/testnet/leverage?coin=${encodeURIComponent(coin)}`, {
          cache: "no-store",
        });
        const d = (await res.json()) as { ok?: boolean; leverage?: { value?: unknown } };
        const v = d.ok ? d.leverage?.value : null;
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      } catch {
        return null;
      }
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
