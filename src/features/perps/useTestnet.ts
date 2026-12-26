"use client";
// Client side of TESTNET execution on the SHARED test wallet. Talks only to
// this app's own /api/perps/testnet routes; no key and no signature ever
// reaches the browser. DEV ONLY: those routes refuse production builds, and a
// signed-in tester never comes here — useActivePerps picks this hook only in a
// development build with nobody signed in. Each tester's own account is
// useTesterPerps.ts. Both hand the UI the same contract, PerpsSource.
import { useCallback, useEffect, useState } from "react";
import { PERPS_TESTNET_EXECUTION } from "./config";
import { MAX_LEVERAGE } from "./hl/exec";
import type { ForwardFeeQuote } from "./hl/deposit";
import { visiblePoll } from "./visiblePoll";

/** The slider's ceiling, whatever a market allows: the execution core's own
 *  MAX_LEVERAGE (hl/exec.ts), which both send paths enforce. */
export { MAX_LEVERAGE };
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
  /** When this read of it began, on this device's clock: whatever was done
   *  before then is in it. Absent from the shared wallet's. */
  readAt?: number;
  accountValue: number;
  withdrawable: number;
  /** The maintenance margin the cross account's positions need, USD. Absent
   *  from a state built before the account read carried it. */
  maintenanceMargin?: number;
  /** The positions' total notional, USD. Absent likewise. */
  totalNotional?: number;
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
    /** Only ever shrinks a position. */
    reduceOnly?: boolean;
    /** A position-level Take Profit / Stop Loss. */
    positionTpsl?: boolean;
    /** A resting order's own Take Profit / Stop Loss, held until it fills. The
     *  venue lists each of them beside it as well, with the same id. */
    attached?: { kind: "tp" | "sl"; price: number; oid?: number }[];
  }[];
  fills: {
    coin: string;
    side: "buy" | "sell";
    price: number;
    size: number;
    at: number;
    builderFee: number | null;
    /** The venue's id of this one trade, its order's id, the venue's wording
     *  of the direction and the position's signed size before it. Absent from
     *  a state built before the account read carried them (fillEvents.ts). */
    tid?: number;
    oid?: number;
    dir?: string;
    startPosition?: number;
    /** The venue marked the row as this account being liquidated. */
    forced?: boolean;
  }[];
  /** False while the venue's list of fills is unread: its last read failed
   *  and it has not been read since. It is asked for again after a few
   *  seconds, further apart each time, up to a minute, except while the
   *  venue is refusing this address's reads for rate (a turn that falls in a
   *  stand-down is not sent and counts as failed: useTesterPerps.ts). In a
   *  browser that cannot reach the venue, or that the venue goes on
   *  refusing (its balance, positions and open orders then come through
   *  this app's server: hl/accountFallback.ts), that is for as long as the
   *  page is open. `fills` is then empty for want of an answer. Absent (a
   *  state built before the read said) counts as known. */
  fillsKnown?: boolean;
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
  /** The account is on screen but its fills (read with its agents) could
   *  not be read on the latest try: an empty fills list is then "not known",
   *  never "no fills". Only a tester's own account sets it: a browser that
   *  cannot reach the venue gets its balance, positions and open orders
   *  through this app's server (hl/accountFallback.ts) and nothing else. */
  listsUnread?: boolean;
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

/** Any send's reply, as the UI reads it. */
export type PerpsReply = { ok: boolean; error?: string; [k: string]: unknown };

export interface PlaceInput {
  coin: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  sizeUsd: number;
  /** Trigger prices sent WITH the order, as reduce-only orders for the
   *  same size. Left out, none is attached. */
  takeProfit?: number;
  stopLoss?: number;
  /** Only ever shrinks an open position: closing part of one (the phone's
   *  Close screen). It takes no Take Profit or Stop Loss. */
  reduceOnly?: boolean;
}

/** A position's Take Profit and Stop Loss as the card's editor saves them. */
export interface TpslLevels {
  takeProfit: number | null;
  stopLoss: number | null;
}

/** The ids of the trigger orders a position card showed: a Save replaces
 *  only those (and the venue's position-level ones), never one the user has
 *  not seen (hl/exec.ts PositionTpslInput.replace). */
export type ShownTriggers = readonly number[];

/** Where a signed-in tester's own trading stands. */
export type TesterStatus =
  | "needs-sign-in"
  | "checking"
  | "needs-funding"
  | "needs-enable"
  | "enabling"
  | "enabled"
  | "expired"
  | "error";

export interface TesterControls {
  status: TesterStatus;
  /** The tester's own address (their embedded wallet), lowercase; null
   *  until known. */
  address: string | null;
  /** Approve this browser to trade the tester's account (one or two wallet
   *  confirmations). Never throws. */
  enable: () => Promise<{ ok: boolean; error?: string }>;
  /** Opens the app's sign-in. */
  signIn: () => void;
  /** A settled refusal the ticket shows on its result line when it has
   *  nothing newer to say (the region fence: "Trading isn't available in
   *  your region."). Null otherwise. */
  notice?: string | null;
  /** Deposit and withdraw on the tester's own TEST-network account. */
  funds?: TesterFunds;
}

/** What the deposit sheet reads before it lets a deposit go: the wallet's
 *  dollars and test gas on the source chain, and the forwarding fee. */
export interface DepositQuote {
  gasWei: bigint;
  usdcUnits: bigint;
  /** Circle's fee row; the fee for an amount is depositMaxFee(units, fee). */
  fee: ForwardFeeQuote;
  sponsored: boolean;
}

export interface TesterFunds {
  /** Withdraw `amount` dollars to the tester's own wallet. Never throws. */
  withdraw: (amount: string) => Promise<{ ok: boolean; error?: string }>;
  /** Deposit `amount` dollars into the tester's own perps account, refused
   *  when the live fee is above `shownMaxFeeUnits` (the fee displayed).
   *  Never throws. */
  deposit: (amount: string, shownMaxFeeUnits: bigint) => Promise<{ ok: boolean; error?: string }>;
  /** Throws when the source chain cannot be read. */
  readDeposit: () => Promise<DepositQuote>;
  /** Card / Apple Pay for `amount` dollars into the tester's own wallet on
   *  the deposit's source chain (mainnet only; hl/onramp.ts). Never throws. */
  buyWithCard: (amount: string) => Promise<{ ok: boolean; error?: string }>;
}

/** What the Perps UI reads, from whichever source is active. */
export interface PerpsSource {
  state: TestnetState;
  refresh: () => void;
  place: (order: PlaceInput) => Promise<PerpsReply>;
  closeAll: () => Promise<PerpsReply>;
  /** Close ONE market's open position, through the same core as closeAll
   *  (reduce-only, size and side read at send time). A market with no open
   *  position comes back as a failure, never an empty success. */
  close: (coin: string) => Promise<PerpsReply>;
  /** Set or clear one open position's Take Profit and Stop Loss (null =
   *  none). Only the market and the two prices are sent: the position's
   *  size and side are read at send time (hl/exec.ts setPositionTpsl). */
  setTpsl: (coin: string, levels: TpslLevels, replace: ShownTriggers) => Promise<PerpsReply>;
  setLeverage: (coin: string, leverage: number) => Promise<{ ok: boolean; error?: string; unknown?: boolean }>;
  readLeverage: (coin: string) => Promise<number | null>;
  cancel: (coin: string, oid: number) => Promise<PerpsReply>;
  kill: () => Promise<PerpsReply>;
  resume: () => Promise<PerpsReply>;
  /** Null on the shared test wallet; set on a tester's own account. */
  tester: TesterControls | null;
}

/** `active: false` (another source is in use) polls nothing at all. */
export function useTestnet(active: boolean = true): PerpsSource {
  const [state, setState] = useState<TestnetState>(OFF);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!PERPS_TESTNET_EXECUTION || !active) return;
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
    // Now, then 3 s after each answer, only while the tab is in view
    // (visiblePoll.ts). Each call makes the dev server read the venue
    // (server/testnet.ts accountState says how much, and how it is kept down).
    const stop = visiblePoll(load, 3000);
    return () => {
      alive = false;
      stop();
    };
  }, [tick, active]);

  return {
    state,
    refresh,
    tester: null,
    /** `confirmed: true` is only ever sent from the ticket's trade(). */
    place: async (order: PlaceInput) => {
      const r = await post("order", { ...order, confirmed: true });
      refresh();
      return r;
    },
    /** Close every open position. Carries NO size, side or market: the
     *  server reads the positions itself and sends reduce-only orders for
     *  them. `confirmed: true` is only ever sent from the positions block's
     *  second ("Confirm close") press. */
    closeAll: async () => {
      const r = await post("close", { confirmed: true });
      refresh();
      return r;
    },
    /** Close one market's position: the market name is the only thing sent
     *  besides `confirmed: true`, which is only ever sent from the chart's
     *  close chip's second ("Confirm close") press. */
    close: async (coin: string) => {
      const r = await post("close", { confirmed: true, coin });
      refresh();
      return r;
    },
    /** A position's Take Profit / Stop Loss. `confirmed: true` is only ever
     *  sent from a position card's Save. */
    setTpsl: async (coin: string, levels: TpslLevels, replace: ShownTriggers) => {
      const r = await post("tpsl", { coin, ...levels, replace: [...replace], confirmed: true });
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

/** The name every Perps component already uses for the active source. */
export type Testnet = PerpsSource;
