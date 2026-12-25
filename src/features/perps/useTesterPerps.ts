"use client";
// Sigma Perps — a signed-in tester trading their OWN test-network account.
//
// Same contract as the shared path (PerpsSource in useTestnet.ts), so the
// ticket, the position cards, the leverage control and the Account card read
// it unchanged. What differs:
//   - every read is keyed on the tester's own address (their Privy embedded
//     EVM wallet), straight from the browser to the test network;
//   - every send is signed in this browser by an AGENT key this browser made
//     (client/agentStore.ts) and posted straight to the test network. Sigma's
//     server never sees the key and relays nothing;
//   - the execution itself is the shared core (hl/exec.ts): the same size
//     check, oracle band, rounding, TP/SL grouping and builder field the server uses;
//   - "Activate Trading" asks the tester's wallet for the two approvals
//     (builder fee, then this browser's agent) through the narrow bridge
//     (hl/approvals.ts) — Privy's confirmation modal shows for each;
//   - the halt is this tester's, in this browser, in every tab;
//   - the region fence and the Beta Whitelist (GET /api/perps/eligibility)
//     are asked before Enable (always fresh) and before every send (an
//     answer at most 30 s old). A refusal leaves Place Order disabled with
//     the one result line "Trading isn't available in your region.".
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
  PERPS_SIGNATURE_CHAIN_ID,
  PERPS_TESTNET_EXECUTION,
  perTesterBlockedReason,
} from "./config";
import { accountMark } from "./accountMark";
import { accountReads } from "./accountReads";
import { AGENT_READ_FAILURES, activationStatus, type AgentState } from "./activationStatus";
import type { Eligibility, EligibilityReason } from "./eligibility";
import { accountStateWithFallback, openOrdersWithFallback } from "./hl/accountFallback";
import { asksSigmaFirst } from "./hl/client";
import * as exec from "./hl/exec";
import { notingRateLimits, rateLimitedMs } from "./hl/readBudget";
import { agentExchange, postTestnetApproval, postTestnetWithdraw, testnetInfo } from "./hl/testnetClients";
import { DEPOSIT_SPONSORED, FUNDS_SAFETY_REFUSAL, fetchForwardFee, fundsRefusalText, readDepositReadiness } from "./hl/deposit";
import { ONRAMP_NOT_ENABLED, onrampChainId } from "./hl/onramp";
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
  ShownTriggers,
  TesterFunds,
  TpslLevels,
  TestnetAccount,
  TestnetState,
  TesterStatus,
} from "./useTestnet";
import { visiblePoll } from "./visiblePoll";

/** How often the account is read while the tab is in view (visiblePoll.ts):
 *  the balance and positions on every pass, the open orders, the fills, the
 *  agents and the builder approval when they are due (accountReads.ts). */
const FAST_MS = 5_000;
/** And how often while the account's reads come from this app's server,
 *  because this browser cannot reach the venue (hl/accountFallback.ts). */
const VIA_SIGMA_MS = 10_000;
const DAY = 86_400_000;

/** One shared read client (no key; reads public data by address). A read the
 *  venue refuses for rate is noted on its way back (hl/readBudget.ts). */
let sharedInfo: ReturnType<typeof testnetInfo> | null = null;
const info = () => (sharedInfo ??= notingRateLimits(testnetInfo(), "testnet"));
let sharedUniverse: ReturnType<typeof exec.universeCache> | null = null;
const universe = () => (sharedUniverse ??= exec.universeCache(info()));

interface Reads {
  /** Which address these reads are for. */
  user: string | null;
  loaded: boolean;
  account: TestnetAccount | null;
  agents: VenueAgent[] | null;
  maxFee: number;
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
  error: null,
  at: 0,
  agentsFailed: 0,
};

/** What the tester is told once the venue's agent list could not be read
 *  AGENT_READ_FAILURES times in a row (activationStatus.ts), and after a pass
 *  that failed. */
const UNREACHABLE = "Couldn't reach the test network. Try again.";

// ── Eligibility (the region fence + the Beta Whitelist) ─────────────────────
/** The longest a send trusts an earlier answer. Enable always asks afresh. */
const ELIGIBILITY_TTL_MS = 30_000;
const REGION_LINE = "Trading isn't available in your region.";
const ELIGIBILITY_FAILED = "Couldn't check eligibility. Try again.";
/** What this hook knows of the server's answer, for the session it asked
 *  about ("failed" = the request itself failed: fail closed, never cached). */
type EligibilityState = { key: string; allowed: boolean; reason: EligibilityReason | "failed" };

function eligibilityError(e: EligibilityState): string {
  if (e.reason === "signed-out") return "Not signed in.";
  if (e.reason === "failed") return ELIGIBILITY_FAILED;
  return REGION_LINE;
}

// ── The wallet, as Enable meets it ──────────────────────────────────────────
/** How long Enable waits for the embedded wallet (or the wallet SDK) to come
 *  up after sign-in before saying so, and how long the ticket shows
 *  "Checking…" rather than "No wallet on this account yet." */
const WALLET_WAIT_MS = 6_000;
const WALLET_LOADING = "Your wallet is still loading. Try again in a moment.";
const WALLET_CANCELLED = "Cancelled in your wallet.";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A refusal Enable reports exactly as worded: no prefix, no state change. */
class EnableRefusal extends Error {}

/** The SDK chunk not mounted yet, or Privy's wallet list lagging the linked
 *  accounts: both clear by themselves within a few seconds of sign-in. */
function walletNotReady(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  return /PRIVY_SDK_NOT_MOUNTED|EVM_EMBEDDED_WALLET_NOT_FOUND/.test(m);
}

/** Privy reports a closed or declined modal as EIP-1193 code 4001 ("The user
 *  rejected the request."), sometimes wrapped one level down. */
function userRejected(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && i < 3; i++) {
    const o = x as { code?: unknown; eipCode?: unknown; message?: unknown; cause?: unknown; error?: unknown };
    if (o.code === 4001 || o.eipCode === 4001) return true;
    if (typeof o.message === "string" && /user rejected|rejected the request|user (closed|exited|cancel)/i.test(o.message)) {
      return true;
    }
    x = o.cause ?? o.error;
  }
  return false;
}

/** The wallet threw on the typed-data request (not a cancel): one short line
 *  with the first sentence of what it said, internal codes dropped. */
function walletFailed(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(/^[A-Z0-9_]+ — /, "").split(/[.\n]/)[0].trim();
  return m ? `Your wallet couldn't sign: ${m.slice(0, 120)}.` : "Your wallet couldn't sign.";
}

/** Dev-only trail of each Enable step for a live test. Never a key, a
 *  signature or a typed-data payload. */
const enableStep =
  process.env.NODE_ENV === "development"
    ? (step: string, detail?: Record<string, unknown>) => console.debug(`[perps:enable] ${step}`, detail ?? "")
    : () => {};

const REASON: Record<TesterStatus, string | null> = {
  "needs-sign-in": "Not signed in.",
  checking: "Checking…",
  "needs-funding": "No test funds yet.",
  "needs-enable": "Trading not activated.",
  enabling: "Activating…",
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
  const [eligibility, setEligibility] = useState<EligibilityState | null>(null);
  /** Signed in with no embedded wallet yet: true for WALLET_WAIT_MS, while
   *  Privy provisions it ("Checking…" rather than an error). */
  const [walletWait, setWalletWait] = useState(true);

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
  const withdrawRef = useRef(snap.signHyperliquidTestnetWithdraw);
  withdrawRef.current = snap.signHyperliquidTestnetWithdraw;
  const depositRef = useRef(snap.depositPerpsTestnet);
  depositRef.current = snap.depositPerpsTestnet;
  const onrampRef = useRef(snap.fundPerpsWallet);
  onrampRef.current = snap.fundPerpsWallet;
  const fundsLock = useRef(false);

  // ── eligibility ───────────────────────────────────────────────────────────
  // The server decides from the session, the whitelist and the request's
  // geo headers; the answer is cached for ELIGIBILITY_TTL_MS per tester.
  const eligCache = useRef<{ key: string; at: number; value: EligibilityState } | null>(null);
  const checkEligibility = useCallback(async (force: boolean): Promise<EligibilityState> => {
    const key = masterRef.current ?? "";
    const c = eligCache.current;
    if (!force && c && c.key === key && Date.now() - c.at < ELIGIBILITY_TTL_MS) return c.value;
    let value: EligibilityState;
    try {
      const res = await fetch("/api/perps/eligibility", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Partial<Eligibility>;
      value = {
        key,
        allowed: body.allowed === true,
        reason: typeof body.reason === "string" ? body.reason : "failed",
      };
      eligCache.current = { key, at: Date.now(), value };
    } catch {
      value = { key, allowed: false, reason: "failed" };
      eligCache.current = null;
    }
    // A slow answer for a tester who has since signed out or switched is dropped.
    if (masterRef.current === (key || null)) setEligibility(value);
    return value;
  }, []);

  /** Throws the refusal line unless the server says this tester may trade. */
  const ensureEligible = useCallback(
    async (force: boolean) => {
      const e = await checkEligibility(force);
      if (!e.allowed) throw new EnableRefusal(eligibilityError(e));
    },
    [checkEligibility]
  );

  // Asked when the tester (or their wallet) appears, then every TTL while the
  // tab is open, so a whitelist add or revoke shows without a reload. The poll
  // forces a fetch: the cache stamp is taken after the request returns, so a
  // non-forced tick at the same period would land on a fresh cache and skip.
  useEffect(() => {
    if (!active || !master || blocked) {
      setEligibility(null);
      eligCache.current = null;
      return;
    }
    void checkEligibility(true);
    const t = setInterval(() => void checkEligibility(true), ELIGIBILITY_TTL_MS);
    return () => clearInterval(t);
  }, [active, master, blocked, checkEligibility]);

  // Right after sign-in Privy may not have provisioned the embedded wallet
  // yet: wait a few seconds before calling it missing.
  const signedInNoWallet = snap.ready && snap.authenticated && !embedded;
  useEffect(() => {
    if (!signedInNoWallet) {
      setWalletWait(true);
      return;
    }
    const t = setTimeout(() => setWalletWait(false), WALLET_WAIT_MS);
    return () => clearTimeout(t);
  }, [signedInNoWallet]);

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

  // Reads: the balance and positions often; the open orders and the rest when
  // the account changes, and at their own longer intervals (the constants at
  // the top of this file).
  useEffect(() => {
    if (!active || !master || blocked || !PERPS_TESTNET_EXECUTION) {
      setReads(NO_READS);
      return;
    }
    let alive = true;
    const user = master as `0x${string}`;
    let slow: {
      /** Null when the list could not be read (mapAccount's `fillsKnown`). */
      fills: Awaited<ReturnType<ReturnType<typeof info>["userFills"]>> | null;
      agents: VenueAgent[] | null;
      maxFee: number;
      at: number;
      agentsFailed: number;
    } | null = null;
    let agentsFailed = 0;
    /** The builder approval's latest read failed; and the last one read. */
    let feeUnread = false;
    let lastFee = 0;
    const readSlow = async () => {
      const i = info();
      // Stamped BEFORE the requests go out: a list that comes back after an
      // approval still counts as older than it.
      const at = Date.now();
      const [fills, agents, maxFee] = await Promise.all([
        // null, not []: a failed read must not look like "no fills".
        i.userFills({ user }).catch(() => null),
        i.extraAgents({ user }).catch(() => null),
        BUILDER_ADDRESS
          ? // null, not 0: a failed read must not look like "not approved".
            i.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => null)
          : Promise.resolve(0),
      ]);
      // A builder approval that could not be read keeps the last one that
      // was: a tester who has activated is not shown "Activate Trading" for
      // one failed read. It still counts as unread (the reader's readSlow
      // below), so it is asked for again before the interval.
      feeUnread = maxFee === null;
      if (maxFee !== null) lastFee = Number(maxFee);
      agentsFailed = agents ? 0 : agentsFailed + 1;
      slow = {
        fills,
        agents: agents ? agents.map((a) => ({ address: a.address.toLowerCase(), name: a.name, validUntil: a.validUntil })) : null,
        maxFee: lastFee,
        at,
        agentsFailed,
      };
    };
    /** The slow list could not be read (its reads fail without throwing). A
     *  failed agents read is null, and so is a failed fills read (never [],
     *  which could not be told from no fills): either is asked for again on
     *  the first pass five seconds or more later (five seconds on; ten while
     *  the reads ask this app's server first) rather than a minute later,
     *  then twice as long each time it fails again, up to that minute
     *  (accountReads.ts). */
    const slowFailed = () => slow === null || slow.agents === null || slow.fills === null;
    // One pass: the balance and positions every time, the open orders and the
    // slow list when they are due (accountReads.ts decides, and says why).
    const readFast = accountReads({
      // The venue, and this app's server where this browser cannot reach it
      // (hl/accountFallback.ts): the balance, the positions and the open
      // orders then show; the rest of the account and every send do not.
      readState: () => accountStateWithFallback(user, () => info().clearinghouseState({ user })),
      readOrders: () => openOrdersWithFallback(user, () => info().frontendOpenOrders({ user })),
      readSlow: async () => {
        // The slow list has no way round the venue: its three reads go
        // straight there. While the venue is refusing this network's reads
        // for rate, they are not sent (hl/readBudget.ts: asking again is what
        // keeps a refusal going), even though the pass itself carries on
        // through this app's server. The one exception is the first read of a
        // start, without which nothing of the account could be published.
        if (slow !== null && rateLimitedMs("testnet") > 0) return false;
        await readSlow();
        // Unread, the builder approval included: asked for again before the
        // interval, further apart each time (accountReads.ts).
        return !slowFailed() && !feeUnread;
      },
      markOf: accountMark,
      now: Date.now,
    });
    const publish = (fast: Awaited<ReturnType<typeof readFast>>, readAt: number) => {
      if (!alive || !slow) return;
      const { account } = exec.mapAccount(user, fast.state, fast.orders, slow.fills, slow.agents, slow.maxFee);
      setReads({
        user,
        loaded: true,
        account: { ...account, readAt },
        agents: slow.agents,
        maxFee: slow.maxFee,
        error: slow.agentsFailed >= AGENT_READ_FAILURES ? UNREACHABLE : null,
        at: slow.at,
        agentsFailed: slow.agentsFailed,
      });
    };
    // A pass that failed keeps what the reads hold only when it is THIS
    // account's. The reads are not cleared when the signed-in address changes
    // from one account straight to another, and stamping this account's
    // address on the last one's balance would draw that balance as this
    // account's until a pass got through.
    const fail = () => {
      if (alive) setReads((r) => ({ ...(r.user === user ? r : NO_READS), user, loaded: true, error: UNREACHABLE }));
    };
    /** When the last pass ended (0 before the first). */
    let passEnded = 0;
    const pass = async () => {
      const began = Date.now();
      try {
        publish(await readFast(), began);
      } catch {
        fail();
      } finally {
        passEnded = Date.now();
      }
    };
    // Now, then FAST_MS after each pass ends, while the tab is in view. A tab
    // that comes back after longer than ORDERS_MS / SLOW_MS finds those reads
    // due by their own clocks, and anything that traded meanwhile has moved
    // the mark; nothing needs resetting when it is shown again.
    // While the reads come from this app's server (the venue is failing this
    // browser), the venue's stand-down is nothing to wait out, and a pass
    // starts VIA_SIGMA_MS after the last: each one is a signed-in request to
    // this app and a read from the server's own allowance.
    const stop = visiblePoll(pass, FAST_MS, {
      hold: () => (asksSigmaFirst("testnet") ? Math.max(0, passEnded + VIA_SIGMA_MS - Date.now()) : rateLimitedMs("testnet")),
    });
    return () => {
      alive = false;
      stop();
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
  // PERPS margin only (2026-11-22). Every way in credits perps: Sigma's
  // in-venue funding (usdSend; the throwaway's 15.0 landed in perps, spot
  // empty) and the CCTP deposit (dex 0). Spot dollars cannot margin an
  // order, so counting them showed "funded" to a tester who could not trade.
  const funded =
    reads.account != null && (reads.account.accountValue > 0 || reads.account.positions.length > 0);
  const builderOk = !BUILDER_ADDRESS || reads.maxFee >= BUILDER_FEE_TENTHS_BP;
  let status: TesterStatus;
  // Until the wallet SDK has settled, "signed out" is not known yet: a
  // signed-in tester must not see "Sign in" flash first.
  const elig = eligibility && eligibility.key === master ? eligibility : null;
  if (!snap.ready) status = "checking";
  else if (!snap.authenticated) status = "needs-sign-in";
  else if (!master && walletWait) status = "checking";
  else if (!master || blocked) status = "error";
  else if (enabling) status = "enabling";
  else if (!elig) status = "checking";
  // Privy is signed in but the app session is not: the same "Sign in".
  else if (elig.reason === "signed-out") status = "needs-sign-in";
  else if (!elig.allowed) status = "error";
  else if (!reads.loaded || reads.user !== master) status = "checking";
  else if (!reads.account) status = "error";
  else if (!funded) status = "needs-funding";
  // The agent, and whether the venue's list of them could be read at all: a
  // browser that cannot read it is never offered "Activate Trading"
  // (activationStatus.ts says why).
  else
    status = activationStatus({
      agentState,
      agentsRead: reads.agents !== null,
      agentsFailed: reads.agentsFailed,
      builderOk,
    });

  const reason =
    blocked ??
    (!snap.ready
      ? REASON.checking
      : !snap.authenticated
      ? REASON["needs-sign-in"]
      : !master
        ? walletWait
          ? REASON.checking
          : "No wallet on this account yet."
        : elig && !elig.allowed && !enabling
          ? eligibilityError(elig)
          : status === "error"
            ? (reads.error ?? UNREACHABLE)
            : REASON[status]);
  /** The fence's one result line, for the ticket. */
  const notice =
    !blocked && !enabling && elig && !elig.allowed && elig.reason !== "signed-out" && elig.reason !== "failed"
      ? REGION_LINE
      : null;

  const state: TestnetState = {
    flagged: PERPS_TESTNET_EXECUTION,
    // Signed out (or blocked) is a settled answer, not a pending one.
    loaded:
      (snap.ready && !snap.authenticated) ||
      !!blocked ||
      (snap.authenticated && !master && !walletWait) ||
      (!!elig && !elig.allowed) ||
      reads.loaded,
    enabled: status === "enabled",
    reason: status === "enabled" ? null : reason,
    halted,
    builder: BUILDER_ADDRESS,
    account:
      reads.account && reads.user === master
        ? { ...reads.account, agentApproved: agentState === "live" }
        : null,
    error: reads.user === master ? reads.error : null,
    // The fills list says for itself whether it was read: a fills read that
    // failed is null, never an empty list, and the account then carries
    // `fillsKnown: false` (hl/exec.ts mapAccount). So this goes by that, not
    // by the agents read with the fills: with the agents alone unread, an
    // empty fills list was still read, and is "no fills".
    listsUnread: reads.user === master && reads.account != null && reads.account.fillsKnown === false,
  };

  // ── sends ─────────────────────────────────────────────────────────────────
  /** The context for a send, built only after the agent is re-checked: still
   *  this browser's, not expired, and still listed by the venue. */
  const sendCtx = useCallback(async (): Promise<exec.ExecContext> => {
    const m = masterRef.current;
    if (!m) throw new Error("Not signed in.");
    if (perTesterBlockedReason()) throw new Error(perTesterBlockedReason() as string);
    // The fence, before anything is signed or sent (an answer ≤ 30 s old).
    await ensureEligible(false);
    const rec = await getAgent(m);
    if (!rec) throw new Error("Trading not activated.");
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
  }, [ensureEligible]);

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
          reduceOnly: order.reduceOnly === true,
          slippagePct: null,
          ...levels,
        }),
      }));
    },
    [reply]
  );

  /** Every position (Close All) or, with `coin`, that market's only: the
   *  same core either way, positions read from the venue at send time. */
  const closeWith = useCallback(async (coin: string | null): Promise<PerpsReply> => {
    if (coin !== null) {
      const parsed = exec.parseCloseCoin(coin);
      if (!parsed.ok) return { ok: false, error: parsed.error };
    }
    let results: exec.CloseResult[];
    try {
      results = await exec.closeAllPositions(await sendCtx(), { coin });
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
  const closeAll = useCallback(() => closeWith(null), [closeWith]);
  const close = useCallback((coin: string) => closeWith(coin), [closeWith]);

  /** A position's Take Profit / Stop Loss, through the shared core: the
   *  position, its size and side are read from the venue at send time. */
  const setTpsl = useCallback(
    async (coin: string, levels: TpslLevels, replace: ShownTriggers): Promise<PerpsReply> => {
      const checked: TpslLevels = { takeProfit: null, stopLoss: null };
      for (const k of ["takeProfit", "stopLoss"] as const) {
        const v = levels[k] ?? null;
        if (v === null) continue;
        if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) {
          return { ok: false, error: `The ${k === "takeProfit" ? "Take Profit" : "Stop Loss"} is not a price.` };
        }
        checked[k] = v;
      }
      if (typeof coin !== "string" || !coin) return { ok: false, error: "Unknown market." };
      if (!Array.isArray(replace) || !replace.every((n) => Number.isSafeInteger(n))) {
        return { ok: false, error: "The orders to replace are not order ids." };
      }
      return reply(async (ctx) => ({ tpsl: await exec.setPositionTpsl(ctx, { coin, ...checked, replace: [...replace] }) }));
    },
    [reply]
  );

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
    if (enableLock.current) return { ok: false, error: "Already activating." };
    enableStep("start", { chain: PERPS_SIGNATURE_CHAIN_ID });
    const blockedNow = perTesterBlockedReason();
    if (blockedNow) return { ok: false, error: blockedNow };
    enableLock.current = true;
    setEnabling(true);
    try {
      // The embedded wallet can lag sign-in by a few seconds: wait for it.
      const until = Date.now() + WALLET_WAIT_MS;
      while (!masterRef.current && Date.now() < until) await sleep(250);
      const m = masterRef.current;
      if (!m) {
        enableStep("no wallet after wait");
        return { ok: false, error: WALLET_LOADING };
      }
      // Always a fresh answer: the fence and the whitelist, before any
      // signature.
      await ensureEligible(true);
      enableStep("eligible");
      // Before any wallet signature: the key must be keepable here, or the
      // approval would make an agent nobody can use (and take a slot).
      try {
        await probeWritable();
      } catch {
        return { ok: false, error: "This browser can't keep the trading key." };
      }
      enableStep("storage ok");
      const user = m as `0x${string}`;
      const i = info();
      const [maxFee, venueAgents, rec] = await Promise.all([
        BUILDER_ADDRESS ? i.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }) : Promise.resolve(0),
        i.extraAgents({ user }),
        getAgent(m),
      ]);
      enableStep("venue read", { builderApproved: !BUILDER_ADDRESS || Number(maxFee) >= BUILDER_FEE_TENTHS_BP, agents: venueAgents.length, localRecord: !!rec });

      /** One wallet confirmation. A wallet that is not up yet is waited for
       *  (until WALLET_WAIT_MS); a cancel, or the wallet throwing, becomes a
       *  short line, and nothing is stored. */
      type SignArgs = Parameters<typeof signRef.current>[0];
      const sign = async (args: SignArgs, label: string) => {
        const deadline = Date.now() + WALLET_WAIT_MS;
        for (;;) {
          enableStep(`${label}: asking the wallet`);
          try {
            const signed = await signRef.current(args);
            enableStep(`${label}: signed`);
            return signed;
          } catch (e) {
            if (walletNotReady(e) && Date.now() < deadline) {
              enableStep(`${label}: wallet not ready, waiting`);
              await sleep(500);
              continue;
            }
            if (walletNotReady(e)) throw new EnableRefusal(WALLET_LOADING);
            if (userRejected(e)) {
              enableStep(`${label}: cancelled`);
              throw new EnableRefusal(WALLET_CANCELLED);
            }
            enableStep(`${label}: wallet error`);
            throw new EnableRefusal(walletFailed(e));
          }
        }
      };
      /** Posts a signed approval. The venue's refusal is shown as it worded
       *  it; no answer at all is "couldn't reach". */
      const post = async (signed: Awaited<ReturnType<typeof sign>>, label: string) => {
        enableStep(`${label}: posting`);
        try {
          await postTestnetApproval(signed);
        } catch (e) {
          enableStep(`${label}: refused`);
          if (e instanceof TransportError) throw new EnableRefusal(UNREACHABLE);
          throw new EnableRefusal(exec.errorMessage(e));
        }
        enableStep(`${label}: accepted`);
      };

      if (BUILDER_ADDRESS && Number(maxFee) < BUILDER_FEE_TENTHS_BP) {
        await post(await sign({ address: m, request: { kind: "approveBuilderFee" } }, "builder fee"), "builder fee");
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
        const signed = await sign(
          { address: m, request: { kind: "approveAgent", agentAddress, slot, validUntil } },
          "agent"
        );
        await post(signed, "agent");
        // After the venue accepted it: any agent list read that started
        // before this moment is older than the agent, so cannot show it.
        const next: AgentRecord = { master: m, agentKey, agentAddress, slot, validUntil, approvedAt: Date.now() };
        await putAgent(next);
        setRecord(next);
        enableStep("stored");
      }
      return { ok: true };
    } catch (e) {
      if (e instanceof EnableRefusal) return { ok: false, error: e.message };
      enableStep("failed");
      return { ok: false, error: exec.errorMessage(e) };
    } finally {
      enableLock.current = false;
      setEnabling(false);
      refresh();
    }
  }, [refresh, ensureEligible]);

  // ── deposit and withdraw ──────────────────────────────────────────────────
  /** One money movement at a time; a cancel, a refusal from our own checks,
   *  or the wallet throwing each become one short line. */
  const moveFunds = useCallback(
    async (run: (m: string) => Promise<void>): Promise<{ ok: boolean; error?: string }> => {
      const m = masterRef.current;
      if (!m) return { ok: false, error: "Not signed in." };
      if (fundsLock.current) return { ok: false, error: "Already in progress." };
      fundsLock.current = true;
      try {
        await run(m);
        return { ok: true };
      } catch (e) {
        if (e instanceof EnableRefusal) return { ok: false, error: e.message };
        if (walletNotReady(e)) return { ok: false, error: WALLET_LOADING };
        if (userRejected(e)) return { ok: false, error: WALLET_CANCELLED };
        const msg = e instanceof Error ? e.message : String(e);
        const refused = /^Refused(?: to (?:sign|deposit))?: (.*)$/.exec(msg);
        if (refused) return { ok: false, error: fundsRefusalText(refused[1]) };
        return { ok: false, error: walletFailed(e) };
      } finally {
        fundsLock.current = false;
        refresh();
      }
    },
    [refresh]
  );

  /** Withdraw to the tester's own wallet. Not fenced: a tester can always
   *  take their own test dollars out. The bridge re-reads `withdrawable`. */
  const withdraw = useCallback(
    (amount: string) =>
      moveFunds(async (m) => {
        const signed = await withdrawRef.current({ address: m, amount });
        try {
          await postTestnetWithdraw(signed);
        } catch (e) {
          if (e instanceof TransportError) {
            throw new EnableRefusal("No reply from the test network, so it is not known whether that went through.");
          }
          throw new EnableRefusal(exec.errorMessage(e));
        }
      }),
    [moveFunds]
  );

  /** Deposit into the tester's own perps account (fenced like Enable). */
  const deposit = useCallback(
    (amount: string, shownMaxFeeUnits: bigint) =>
      moveFunds(async (m) => {
        await ensureEligible(true);
        await depositRef.current({ address: m, amount, shownMaxFeeUnits });
      }),
    [moveFunds, ensureEligible]
  );

  /** Card / Apple Pay into the tester's own wallet on the deposit's source
   *  chain (hl/onramp.ts; mainnet only, so refused while the network is pinned
   *  to the test one). Fenced like Deposit. What arrives waits in the wallet
   *  for Deposit. */
  const buyWithCard = useCallback(
    (amount: string) =>
      moveFunds(async (m) => {
        const chainId = onrampChainId();
        if (chainId === null) throw new EnableRefusal("Card payments aren't available here.");
        await ensureEligible(true);
        let r: { status: "completed" | "cancelled" };
        try {
          r = await onrampRef.current({ expected: m, chainId, amount });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (ONRAMP_NOT_ENABLED.test(msg)) throw new EnableRefusal("Card payments aren't switched on yet.");
          const refused = /^Refused to fund: (.*)$/.exec(msg);
          if (refused) {
            const d = refused[1].trim();
            throw new EnableRefusal(
              /pinned|not an address/i.test(d) ? FUNDS_SAFETY_REFUSAL : d.charAt(0).toUpperCase() + d.slice(1)
            );
          }
          throw e;
        }
        if (r.status !== "completed") throw new EnableRefusal("Cancelled.");
      }),
    [moveFunds, ensureEligible]
  );

  const readDeposit = useCallback(async () => {
    const m = masterRef.current;
    if (!m) throw new Error("Not signed in.");
    const [r, fee] = await Promise.all([readDepositReadiness(m), fetchForwardFee()]);
    return { ...r, fee, sponsored: DEPOSIT_SPONSORED };
  }, []);

  const funds = useMemo<TesterFunds>(
    () => ({ withdraw, deposit, readDeposit, buyWithCard }),
    [withdraw, deposit, readDeposit, buyWithCard]
  );

  const signIn = useCallback(() => {
    window.location.assign("/login");
  }, []);

  return {
    state,
    refresh,
    place,
    closeAll,
    close,
    setTpsl,
    setLeverage,
    readLeverage,
    cancel,
    kill,
    resume,
    tester: { status, address: master, enable, signIn, notice, funds },
  };
}
