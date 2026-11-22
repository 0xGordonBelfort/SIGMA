"use client";
// Sigma Perps — a signed-in tester trading their OWN test-network account.
//
// Same contract as the shared path (PerpsSource in useTestnet.ts), so the
// ticket, the position strip, the leverage slider and the account menu read
// it unchanged. What differs:
//   - every read is keyed on the tester's own address (their Privy embedded
//     EVM wallet), straight from the browser to the test network;
//   - every send is signed in this browser by an AGENT key this browser made
//     (client/agentStore.ts) and posted straight to the test network. Sigma's
//     server never sees the key and relays nothing;
//   - the execution itself is the shared core (hl/exec.ts): the same cap,
//     oracle band, rounding, TP/SL grouping and builder field the server uses;
//   - "Enable trading" asks the tester's wallet for the two approvals
//     (builder fee, then this browser's agent) through the narrow bridge
//     (hl/approvals.ts) — Privy's confirmation modal shows for each;
//   - the halt is this tester's, in this browser, in every tab.
// Nothing here reads storage, the clock or the window during render: all of
// that happens in effects and handlers, and render reads state only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TransportError, type ExchangeClient } from "@nktkas/hyperliquid";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import {
  BUILDER_ADDRESS,
  BUILDER_FEE_TENTHS_BP,
  PERPS_AGENT_TTL_DAYS,
  PERPS_TESTNET_EXECUTION,
  perTesterBlockedReason,
} from "./config";
import * as exec from "./hl/exec";
import { agentExchange, postTestnetApproval, testnetInfo } from "./hl/testnetClients";
import {
  getAgent,
  getHalted,
  onHaltChange,
  probeWritable,
  putAgent,
  removeAgent,
  setHalted as storeHalted,
  type AgentRecord,
} from "./client/agentStore";
import { crossTabNonce } from "./client/nonce";
import { pickSlot, type VenueAgent } from "./client/slots";
import type {
  PerpsReply,
  PerpsSource,
  PlaceInput,
  TestnetAccount,
  TestnetState,
  TesterStatus,
} from "./useTestnet";

/** Positions, orders and the balance. */
const FAST_MS = 5_000;
/** Fills, agents, the builder approval and the spot balance. */
const SLOW_MS = 30_000;
const DAY = 86_400_000;

/** One shared read client (no key; reads public data by address). */
let sharedInfo: ReturnType<typeof testnetInfo> | null = null;
const info = () => (sharedInfo ??= testnetInfo());
let sharedUniverse: ReturnType<typeof exec.universeCache> | null = null;
const universe = () => (sharedUniverse ??= exec.universeCache(info()));

type AgentState = "unknown" | "none" | "live" | "expired";

interface Reads {
  /** Which address these reads are for. */
  user: string | null;
  loaded: boolean;
  account: TestnetAccount | null;
  agents: VenueAgent[] | null;
  maxFee: number;
  spotUsdc: number;
  error: string | null;
  /** When the venue's agent list read STARTED (ms): an agent approved after
   *  this cannot be in it. */
  at: number;
  /** Consecutive failed reads of the venue's agent list. */
  agentsFailed: number;
}
const NO_READS: Reads = {
  user: null,
  loaded: false,
  account: null,
  agents: null,
  maxFee: 0,
  spotUsdc: 0,
  error: null,
  at: 0,
  agentsFailed: 0,
};

/** After this many failed agent-list reads in a row, "checking" becomes an
 *  error the tester can see, rather than waiting forever. */
const AGENT_READ_FAILURES = 2;
const UNREACHABLE = "Couldn't reach the test network. Try again.";

const REASON: Record<TesterStatus, string | null> = {
  "needs-sign-in": "Not signed in.",
  checking: "Checking…",
  "needs-funding": "No test USDC yet.",
  "needs-enable": "Trading not enabled.",
  enabling: "Enabling…",
  enabled: null,
  expired: "Trading expired.",
  error: null,
};

/** Whether this browser's agent is the venue's, right now. */
function agentStateOf(record: AgentRecord | null, agents: VenueAgent[] | null, now: number): AgentState {
  if (!record) return "none";
  if (record.validUntil <= now) return "expired";
  if (!agents) return "unknown";
  return agents.some((a) => a.address.toLowerCase() === record.agentAddress) ? "live" : "expired";
}

export function useTesterPerps(active: boolean): PerpsSource {
  const snap = usePrivySnapshot();
  const embedded = useMemo(() => findEmbeddedWallet(snap.linkedWallets, "ethereum"), [snap.linkedWallets]);
  const master = snap.authenticated && embedded ? embedded.address.toLowerCase() : null;
  const blocked = perTesterBlockedReason();

  // undefined = not read from this browser yet.
  const [record, setRecord] = useState<AgentRecord | null | undefined>(undefined);
  const [halted, setHaltedState] = useState(false);
  const [reads, setReads] = useState<Reads>(NO_READS);
  const [agentState, setAgentState] = useState<AgentState>("unknown");
  const [enabling, setEnabling] = useState(false);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const masterRef = useRef(master);
  masterRef.current = master;
  const haltedRef = useRef(false);
  const enableLock = useRef(false);
  const clients = useRef(new Map<string, ExchangeClient>());
  const signRef = useRef(snap.signHyperliquidTestnetApproval);
  signRef.current = snap.signHyperliquidTestnetApproval;

  // Sign-out (or a switch to another account) forgets the last tester's agent
  // key in this browser, whether or not this tab is trading: the next person
  // at this browser must not be able to trade their account. Runs regardless
  // of `active` (signed out in a dev build, the shared path is active).
  const lastMaster = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastMaster.current;
    const signedOut = snap.ready && !snap.authenticated;
    if (prev && (signedOut || (master && master !== prev))) {
      void removeAgent(prev).catch(() => {});
      clients.current.clear();
    }
    if (master) lastMaster.current = master;
    else if (signedOut) lastMaster.current = null;
  }, [snap.ready, snap.authenticated, master]);

  // This browser's record and halt for the signed-in tester, and the halt as
  // the other tabs change it.
  useEffect(() => {
    if (!active || !master) {
      setRecord(undefined);
      setHaltedState(false);
      haltedRef.current = false;
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const [r, h] = await Promise.all([getAgent(master), getHalted(master)]);
        if (!alive) return;
        setRecord(r);
        haltedRef.current = h;
        setHaltedState(h);
      } catch {
        if (alive) setRecord(null);
      }
    })();
    const off = onHaltChange(master, (h) => {
      haltedRef.current = h;
      setHaltedState(h);
    });
    return () => {
      alive = false;
      off();
    };
  }, [active, master, tick]);

  // Reads: positions, orders and the balance often; the rest less often.
  useEffect(() => {
    if (!active || !master || blocked || !PERPS_TESTNET_EXECUTION) {
      setReads(NO_READS);
      return;
    }
    let alive = true;
    const user = master as `0x${string}`;
    let slow: {
      fills: Awaited<ReturnType<ReturnType<typeof info>["userFills"]>>;
      agents: VenueAgent[] | null;
      maxFee: number;
      spotUsdc: number;
      at: number;
      agentsFailed: number;
    } | null = null;
    let agentsFailed = 0;
    const readSlow = async () => {
      const i = info();
      // Stamped BEFORE the requests go out: a list that comes back after an
      // approval still counts as older than it.
      const at = Date.now();
      const [fills, agents, maxFee, spot] = await Promise.all([
        i.userFills({ user }).catch(() => []),
        i.extraAgents({ user }).catch(() => null),
        BUILDER_ADDRESS
          ? i.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => 0)
          : Promise.resolve(0),
        i.spotClearinghouseState({ user }).catch(() => null),
      ]);
      const usdc = spot?.balances.find((b) => b.coin === "USDC");
      agentsFailed = agents ? 0 : agentsFailed + 1;
      slow = {
        fills,
        agents: agents ? agents.map((a) => ({ address: a.address.toLowerCase(), name: a.name, validUntil: a.validUntil })) : null,
        maxFee: Number(maxFee),
        spotUsdc: usdc ? Number(usdc.total) : 0,
        at,
        agentsFailed,
      };
    };
    const readFast = async () => {
      const i = info();
      const [state, orders] = await Promise.all([i.clearinghouseState({ user }), i.frontendOpenOrders({ user })]);
      return { state, orders };
    };
    const publish = (fast: Awaited<ReturnType<typeof readFast>>) => {
      if (!alive || !slow) return;
      const { account } = exec.mapAccount(user, fast.state, fast.orders, slow.fills, slow.agents, slow.maxFee);
      setReads({
        user,
        loaded: true,
        account,
        agents: slow.agents,
        maxFee: slow.maxFee,
        spotUsdc: slow.spotUsdc,
        error: slow.agentsFailed >= AGENT_READ_FAILURES ? UNREACHABLE : null,
        at: slow.at,
        agentsFailed: slow.agentsFailed,
      });
    };
    const fail = () => {
      if (alive) setReads((r) => ({ ...r, user, loaded: true, error: UNREACHABLE }));
    };
    const fastLoop = async () => {
      try {
        const fast = await readFast();
        if (!slow) await readSlow();
        publish(fast);
      } catch {
        fail();
      }
    };
    const slowLoop = async () => {
      try {
        await readSlow();
      } catch {
        // The fast loop reports a failed read.
      }
    };
    void fastLoop();
    const f = setInterval(fastLoop, FAST_MS);
    const s = setInterval(slowLoop, SLOW_MS);
    return () => {
      alive = false;
      clearInterval(f);
      clearInterval(s);
    };
  }, [active, master, blocked, tick]);

  // Whether this browser's agent is live, worked out off the render path (it
  // reads the clock), whenever the record or the venue's list changes.
  useEffect(() => {
    if (record === undefined || reads.user !== master) {
      setAgentState("unknown");
      return;
    }
    // An agent approved after the venue's list was read is not in it yet:
    // unknown until the next read, never "expired".
    if (record && reads.at < record.approvedAt) {
      setAgentState("unknown");
      return;
    }
    setAgentState(agentStateOf(record, reads.agents, Date.now()));
  }, [record, reads, master]);

  // ── status ────────────────────────────────────────────────────────────────
  const funded =
    reads.account != null &&
    (reads.account.accountValue > 0 || reads.account.positions.length > 0 || reads.spotUsdc > 0);
  const builderOk = !BUILDER_ADDRESS || reads.maxFee >= BUILDER_FEE_TENTHS_BP;
  let status: TesterStatus;
  // Until the wallet SDK has settled, "signed out" is not known yet: a
  // signed-in tester must not see "Sign in" flash first.
  if (!snap.ready) status = "checking";
  else if (!snap.authenticated) status = "needs-sign-in";
  else if (!master || blocked) status = "error";
  else if (enabling) status = "enabling";
  else if (!reads.loaded || reads.user !== master) status = "checking";
  else if (!reads.account) status = "error";
  else if (!funded) status = "needs-funding";
  else if (agentState === "unknown" && reads.agentsFailed >= AGENT_READ_FAILURES) status = "error";
  else if (agentState === "unknown") status = "checking";
  else if (agentState === "live" && builderOk) status = "enabled";
  else if (agentState === "expired") status = "expired";
  else status = "needs-enable";

  const reason =
    blocked ??
    (!snap.ready
      ? REASON.checking
      : !snap.authenticated
      ? REASON["needs-sign-in"]
      : !master
        ? "No wallet on this account yet."
        : status === "error"
          ? (reads.error ?? UNREACHABLE)
          : REASON[status]);

  const state: TestnetState = {
    flagged: PERPS_TESTNET_EXECUTION,
    // Signed out (or blocked) is a settled answer, not a pending one.
    loaded: (snap.ready && !snap.authenticated) || !!blocked || (snap.authenticated && !master) || reads.loaded,
    enabled: status === "enabled",
    reason: status === "enabled" ? null : reason,
    halted,
    builder: BUILDER_ADDRESS,
    account:
      reads.account && reads.user === master
        ? { ...reads.account, agentApproved: agentState === "live" }
        : null,
    error: reads.user === master ? reads.error : null,
  };

  // ── sends ─────────────────────────────────────────────────────────────────
  /** The context for a send, built only after the agent is re-checked: still
   *  this browser's, not expired, and still listed by the venue. */
  const sendCtx = useCallback(async (): Promise<exec.ExecContext> => {
    const m = masterRef.current;
    if (!m) throw new Error("Not signed in.");
    if (perTesterBlockedReason()) throw new Error(perTesterBlockedReason() as string);
    const rec = await getAgent(m);
    if (!rec) throw new Error("Trading not enabled.");
    const agents = await info().extraAgents({ user: m as `0x${string}` });
    const listed = agents.map((a) => ({ address: a.address.toLowerCase(), name: a.name, validUntil: a.validUntil }));
    const now = Date.now();
    const st = agentStateOf(rec, listed, now);
    if (st !== "live") {
      setAgentState("expired");
      throw new Error("Trading expired.");
    }
    haltedRef.current = await getHalted(m);
    setHaltedState(haltedRef.current);
    let client = clients.current.get(rec.agentAddress);
    if (!client) {
      client = agentExchange(rec.agentKey, crossTabNonce(rec.agentAddress));
      clients.current.set(rec.agentAddress, client);
    }
    const ex = client;
    const u = universe();
    return {
      exchange: () => ex,
      info: info(),
      user: () => m as `0x${string}`,
      isHalted: () => haltedRef.current,
      setHalted: (on) => {
        haltedRef.current = on;
        setHaltedState(on);
        void storeHalted(m, on).catch(() => {});
      },
      universe: u.universe,
      storeUniverse: u.storeUniverse,
    };
  }, []);

  /** Runs one send; an answer from the venue (or our own refusal) is a reply,
   *  a network failure is rethrown so the caller says "not known". */
  const reply = useCallback(
    async (fn: (ctx: exec.ExecContext) => Promise<Omit<PerpsReply, "ok"> | void>): Promise<PerpsReply> => {
      try {
        const ctx = await sendCtx();
        const out = (await fn(ctx)) ?? {};
        return { ok: true, ...out };
      } catch (e) {
        if (e instanceof TransportError) throw e;
        return { ok: false, error: exec.errorMessage(e) };
      } finally {
        refresh();
      }
    },
    [sendCtx, refresh]
  );

  const place = useCallback(
    async (order: PlaceInput): Promise<PerpsReply> => {
      // The same checks the shared path's route makes on its body.
      const levels: { takeProfit: number | null; stopLoss: number | null } = { takeProfit: null, stopLoss: null };
      for (const k of ["takeProfit", "stopLoss"] as const) {
        const v = order[k] ?? null;
        if (v === null) continue;
        if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) {
          return { ok: false, error: `The ${k === "takeProfit" ? "Take Profit" : "Stop Loss"} is not a price.` };
        }
        levels[k] = v;
      }
      if (typeof order.coin !== "string" || typeof order.sizeUsd !== "number") {
        return { ok: false, error: "The order is incomplete." };
      }
      return reply(async (ctx) => ({
        order: await exec.placeOrder(ctx, {
          coin: order.coin,
          side: order.side === "sell" ? "sell" : "buy",
          type: order.type === "limit" ? "limit" : "market",
          price: typeof order.price === "number" ? order.price : null,
          sizeUsd: order.sizeUsd,
          reduceOnly: false,
          slippagePct: null,
          ...levels,
        }),
      }));
    },
    [reply]
  );

  const closeAll = useCallback(async (): Promise<PerpsReply> => {
    let results: exec.CloseResult[];
    try {
      results = await exec.closeAllPositions(await sendCtx());
    } catch (e) {
      if (e instanceof TransportError) throw e;
      return { ok: false, error: exec.errorMessage(e) };
    } finally {
      refresh();
    }
    const failed = results.filter((r) => !r.ok);
    return {
      ok: failed.length === 0,
      results,
      ...(failed.length > 0 ? { error: failed.map((r) => `${r.coin}: ${r.error ?? "not accepted"}`).join(" · ") } : {}),
    };
  }, [sendCtx, refresh]);

  const setLeverage = useCallback(
    async (coin: string, leverage: number): Promise<{ ok: boolean; error?: string; unknown?: boolean }> => {
      try {
        await exec.setLeverage(await sendCtx(), { coin, leverage });
        return { ok: true };
      } catch (e) {
        // No answer from the venue: the change may or may not have landed.
        if (e instanceof TransportError) return { ok: false, unknown: true };
        return { ok: false, error: exec.errorMessage(e) };
      } finally {
        refresh();
      }
    },
    [sendCtx, refresh]
  );

  const readLeverage = useCallback(async (coin: string): Promise<number | null> => {
    const m = masterRef.current;
    if (!m) return null;
    try {
      const u = universe();
      const v = (
        await exec.accountLeverage(
          {
            exchange: () => {
              throw new Error("A read cannot send.");
            },
            info: info(),
            user: () => m as `0x${string}`,
            isHalted: () => haltedRef.current,
            setHalted: () => {},
            universe: u.universe,
            storeUniverse: u.storeUniverse,
          },
          coin
        )
      ).value;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }, []);

  const cancel = useCallback(
    (coin: string, oid: number) => reply((ctx) => exec.cancelOrder(ctx, coin, oid)),
    [reply]
  );

  /** Halts THIS tester in THIS browser (every tab), then cancels every
   *  resting order on their account. It does not retire the agent. */
  const kill = useCallback(async (): Promise<PerpsReply> => {
    const m = masterRef.current;
    if (!m) return { ok: false, error: "Not signed in." };
    try {
      await storeHalted(m, true);
    } catch {
      // The in-memory halt below still holds for this tab.
    }
    haltedRef.current = true;
    setHaltedState(true);
    try {
      const ctx = await sendCtx();
      return { ok: true, halted: true, ...(await exec.killAll(ctx)) };
    } catch (e) {
      return { ok: false, halted: true, error: exec.errorMessage(e) };
    } finally {
      refresh();
    }
  }, [sendCtx, refresh]);

  const resume = useCallback(async (): Promise<PerpsReply> => {
    const m = masterRef.current;
    if (!m) return { ok: false, error: "Not signed in." };
    try {
      await storeHalted(m, false);
    } catch (e) {
      return { ok: false, error: exec.errorMessage(e) };
    }
    haltedRef.current = false;
    setHaltedState(false);
    refresh();
    return { ok: true, halted: false };
  }, [refresh]);

  /** Enable trading: the builder-fee approval when it is missing, then a
   *  brand-new agent for this browser in a fixed slot. Each is one
   *  confirmation in the tester's wallet. The key is stored only after the
   *  venue accepts the approval. */
  const enable = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (enableLock.current) return { ok: false, error: "Already enabling." };
    const m = masterRef.current;
    if (!m) return { ok: false, error: "Not signed in." };
    const blockedNow = perTesterBlockedReason();
    if (blockedNow) return { ok: false, error: blockedNow };
    enableLock.current = true;
    setEnabling(true);
    try {
      // Before any wallet signature: the key must be keepable here, or the
      // approval would make an agent nobody can use (and take a slot).
      try {
        await probeWritable();
      } catch {
        return { ok: false, error: "This browser can't keep the trading key." };
      }
      const user = m as `0x${string}`;
      const i = info();
      const [maxFee, venueAgents, rec] = await Promise.all([
        BUILDER_ADDRESS ? i.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }) : Promise.resolve(0),
        i.extraAgents({ user }),
        getAgent(m),
      ]);
      if (BUILDER_ADDRESS && Number(maxFee) < BUILDER_FEE_TENTHS_BP) {
        const signed = await signRef.current({ address: m, request: { kind: "approveBuilderFee" } });
        await postTestnetApproval(signed);
      }
      const agents = venueAgents.map((a) => ({
        address: a.address.toLowerCase(),
        name: a.name,
        validUntil: a.validUntil,
      }));
      const now = Date.now();
      if (agentStateOf(rec, agents, now) !== "live") {
        const slot = pickSlot(agents, rec ? { slot: rec.slot, agentAddress: rec.agentAddress } : null, now);
        // A brand-new key, every time: an old agent address is never reused.
        const agentKey = generatePrivateKey();
        const agentAddress = privateKeyToAccount(agentKey).address.toLowerCase() as `0x${string}`;
        const validUntil = now + PERPS_AGENT_TTL_DAYS * DAY;
        const signed = await signRef.current({
          address: m,
          request: { kind: "approveAgent", agentAddress, slot, validUntil },
        });
        await postTestnetApproval(signed);
        // After the venue accepted it: any agent list read that started
        // before this moment is older than the agent, so cannot show it.
        const next: AgentRecord = { master: m, agentKey, agentAddress, slot, validUntil, approvedAt: Date.now() };
        await putAgent(next);
        setRecord(next);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: exec.errorMessage(e) };
    } finally {
      enableLock.current = false;
      setEnabling(false);
      refresh();
    }
  }, [refresh]);

  const signIn = useCallback(() => {
    window.location.assign("/login");
  }, []);

  return {
    state,
    refresh,
    place,
    closeAll,
    setLeverage,
    readLeverage,
    cancel,
    kill,
    resume,
    tester: { status, address: master, enable, signIn },
  };
}
