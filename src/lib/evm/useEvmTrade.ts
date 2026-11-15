"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPublicClient, http, type PublicClient } from "viem";

import { usePrivySdkStatus, usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { CHAINS } from "@/lib/wallets/chains";
import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "@/lib/evm/launchpadConfig";
import {
  EvmTradeError,
  decodeTradeError,
  estimateTradeGas,
  executeBuy,
  executeSell,
  quoteBuyOnVenue,
  quoteSellOnVenue,
  readPoolState,
  readTokenBalance,
  readTokenDecimals,
  resolveVenue,
  tokensForWeiOnVenue,
  venueRefusal,
  type EvmVenue,
  type TxRequest,
} from "@/lib/evm/evmTradeCore";
import {
  GATE_PROBE_ADDRESS,
  decodeGraduationError,
  executeGraduateAndMigrate,
  poolCanBeOpened,
  readGraduationState,
  type GraduationState,
  type GraduationStep,
} from "@/lib/evm/evmGraduation";

/**
 * Trade a Robinhood bonding-curve token from the user's Sigma embedded EVM
 * wallet, paying native ETH. The React half; the logic is in evmTradeCore.ts
 * (proven against a fork of testnet 46630 by scripts/evm/trade-fork-proof.ts).
 *
 * ── THE EMBEDDED WALLET ONLY ──
 * Same rule as useEvmLaunch: `findEmbeddedWallet(linkedWallets, "ethereum")`,
 * never "the first ethereum wallet" (Privy orders most-recently-connected
 * first, so that would be whichever external wallet was linked last).
 *
 * ── PHASE 2: CURVE OR POOL ──
 * A migrated token resolves to `{ kind: "pool" }` and trades on its SigmaPool
 * (native-ETH pools only; an ERC-20-quoted pool is refused with a sentence).
 * Quotes and sizing follow the polled venue; buy/sell re-resolve the venue
 * against the chain before signing, so a migration between polls cannot send
 * a trade to the closed curve. `poolState` carries the pool's live reserves
 * for the panel, raw integers, refreshed with the venue poll.
 *
 * ── OPENING THE POOL (founder 2026-11-15: permissionless, no keeper) ──
 * A sold-out curve is locked until graduate + migrate land, and no Sigma
 * service sends them. `openPool()` sends them from this wallet (the caller
 * pays the gas), and `buy()` calls it as a follow-up when its own buy was the
 * one that sold the curve out. That follow-up starts only AFTER buy() has
 * returned its hash, and its outcome lives in `openPoolStatus`, never in the
 * buy's result: a bought-and-confirmed trade is not turned into a failure
 * because a later, separate transaction did not go through.
 */

export { EvmTradeError };
export type { EvmVenue };

/**
 * Why `walletAddress` is (or isn't) there, so the ticket never promises a
 * wallet setup that will not finish:
 *  • "ready"       — the embedded EVM wallet is known.
 *  • "loading"     — the Privy SDK is still coming up, or signed in and the
 *                    embedded wallet hasn't been linked yet.
 *  • "signed-out"  — Privy is up and nobody is signed in.
 *  • "unavailable" — the Privy SDK failed to load or is disabled here
 *                    (NEXT_PUBLIC_PRIVY_APP_ID unset): no wallet will arrive.
 */
/** A pool's live state for the panel. Raw integers (wei / token base units);
 *  any price is derived from these, never invented. */
export interface EvmPoolState {
  address: `0x${string}`;
  reserveQuoteWei: bigint;
  reserveTokenRaw: bigint;
  seeded: boolean;
}

export type EvmWalletStatus = "ready" | "loading" | "signed-out" | "unavailable";

export type { GraduationState, GraduationStep };

/** Where an openPool() run stands, for the prompt on a sold-out token. */
export interface EvmOpenPoolStatus {
  /** "graduate" / "migrate" = that transaction is being prepared, signed or
   *  mined right now. "done" = the pool is open (by this run or found open). */
  phase: "idle" | GraduationStep | "done" | "error";
  /** The sentence to show when phase is "error". */
  error: string | null;
  /** The EvmTradeError code behind `error` (POOL_OPEN_AUTHORITY_ONLY, …). */
  errorCode: string | null;
  /** True when this run was the automatic follow-up to a sell-out buy rather
   *  than a click, so the copy can say why a transaction appeared. */
  auto: boolean;
}

const OPEN_POOL_IDLE: EvmOpenPoolStatus = { phase: "idle", error: null, errorCode: null, auto: false };

export interface EvmTrade {
  /** launchpadAddress() non-null in this environment. */
  configured: boolean;
  /** The Sigma embedded EVM wallet, or null. */
  walletAddress: `0x${string}` | null;
  /** Additive to the phase-1 contract: why walletAddress is null, if it is. */
  walletStatus: EvmWalletStatus;
  /** null while loading. */
  venue: EvmVenue | null;
  /** Additive (phase 2): the pool's reserves when the venue is a pool, else
   *  null. Refreshed with the venue poll; null too if the read failed. */
  poolState: EvmPoolState | null;
  nativeBalanceWei: bigint | null;
  tokenBalanceRaw: bigint | null;
  tokenDecimals: number;
  explorerTxUrl: (hash: string) => string;
  refresh: () => void;
  /** Tokens out, net of fees, quoted for this user (creator-aware). */
  quoteBuy: (weiIn: bigint) => Promise<bigint>;
  /** Wei out, net of fees. */
  quoteSell: (tokensRaw: bigint) => Promise<bigint>;
  /** Spot sizing for a USD-sized sell. */
  tokensForWei: (weiIn: bigint) => Promise<bigint>;
  buy: (weiIn: bigint, slippagePct: number) => Promise<{ hash: `0x${string}` }>;
  /** Approves the EXACT amount first when the allowance is short. */
  sell: (tokensRaw: bigint, slippagePct: number) => Promise<{ hash: `0x${string}` }>;
  /** Additive: how far a sold-out market is from its pool, refreshed with the
   *  venue poll. null while loading, on a failed read, and whenever the venue
   *  is not "graduating" (a token on its curve or its pool has nothing to
   *  open). `authorityOnly` is probed for this wallet (or as a stranger when
   *  signed out). */
  graduation: GraduationState | null;
  /** Send graduate and/or migrate (only what is still needed) from the Sigma
   *  wallet, which pays the gas. Resolves when the pool is open, including
   *  when someone else opened it first. Throws EvmTradeError; the same
   *  sentence is kept on `openPoolStatus`. A second call while one is running
   *  joins the running one instead of sending twice. */
  openPool: () => Promise<{ pool: `0x${string}` }>;
  openPoolStatus: EvmOpenPoolStatus;
}

const POLL_MS = 15_000;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** One public client for the app, on the registry's Robinhood RPC. */
let sharedClient: PublicClient | null = null;
function publicClient(): PublicClient {
  if (!sharedClient) {
    sharedClient = createPublicClient({
      chain: robinhoodChain,
      transport: http(evmRpcUrl("robinhood"), { batch: true }),
    }) as PublicClient;
  }
  return sharedClient;
}

export function useEvmTrade(token: { mint: string; ticker?: string | null; enabled: boolean }): EvmTrade {
  const { sendEvmEoaTransaction, linkedWallets, ready: privyReady, authenticated } = usePrivySnapshot();
  const sdkStatus = usePrivySdkStatus();
  const curve = launchpadAddress();
  const configured = curve !== null;
  const enabled = token.enabled;
  const mint = token.mint;
  const tokenAddress = ADDRESS_RE.test(mint) ? (mint as `0x${string}`) : null;

  const walletAddress = useMemo(() => {
    const addr = findEmbeddedWallet(linkedWallets, "ethereum")?.address;
    return addr && ADDRESS_RE.test(addr) ? (addr as `0x${string}`) : null;
  }, [linkedWallets]);

  const walletStatus: EvmWalletStatus = walletAddress
    ? "ready"
    : sdkStatus === "failed" || sdkStatus === "disabled"
      ? "unavailable"
      : sdkStatus === "loading" || !privyReady
        ? "loading"
        : authenticated
          ? "loading"
          : "signed-out";

  const [venue, setVenue] = useState<EvmVenue | null>(null);
  const [poolState, setPoolState] = useState<EvmPoolState | null>(null);
  const [graduation, setGraduation] = useState<GraduationState | null>(null);
  const [openPoolStatus, setOpenPoolStatus] = useState<EvmOpenPoolStatus>(OPEN_POOL_IDLE);
  // The run in flight, keyed by token + wallet, so the automatic follow-up and
  // a click (or two clicks) share ONE pair of transactions, and a run started
  // for a previous token never writes its status onto the next one.
  const openPoolRun = useRef<{ key: string; promise: Promise<{ pool: `0x${string}` }> } | null>(null);
  const runKey = `${mint.toLowerCase()}:${walletAddress?.toLowerCase() ?? ""}`;
  const runKeyRef = useRef(runKey);
  runKeyRef.current = runKey;
  const [nativeBalanceWei, setNativeBalanceWei] = useState<bigint | null>(null);
  const [tokenBalanceRaw, setTokenBalanceRaw] = useState<bigint | null>(null);
  const [tokenDecimals, setTokenDecimals] = useState<number>(18);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Reset when the token or wallet changes so a stale venue/balance from the
  // previous token is never shown against a new one.
  useEffect(() => {
    setVenue(null);
    setPoolState(null);
    setGraduation(null);
    setOpenPoolStatus(OPEN_POOL_IDLE);
    setNativeBalanceWei(null);
    setTokenBalanceRaw(null);
  }, [mint, walletAddress]);

  // Decimals: launch tokens are 18, but read rather than assume.
  useEffect(() => {
    if (!enabled || !tokenAddress || !configured) return;
    let live = true;
    readTokenDecimals(publicClient(), tokenAddress)
      .then((d) => live && setTokenDecimals(d))
      .catch(() => {
        /* keep 18 */
      });
    return () => {
      live = false;
    };
  }, [enabled, tokenAddress, configured]);

  // Venue + balances: on mount, every POLL_MS, and on refresh().
  // The in-flight guard is LOCAL to each effect run: a mint/wallet change or a
  // refresh() starts its own load at once instead of being swallowed by an
  // older run's still-pending poll (whose result `live` then discards).
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let running = false;
    const load = async () => {
      if (running) return;
      running = true;
      const client = publicClient();
      try {
        const [v, nativeBal, tokenBal] = await Promise.all([
          resolveVenue(client, curve, mint).catch(
            (): EvmVenue => ({
              kind: "unavailable",
              reason: "Couldn't reach the Robinhood network to load this market. Retrying.",
            })
          ),
          walletAddress ? client.getBalance({ address: walletAddress }).catch(() => null) : Promise.resolve(null),
          walletAddress && tokenAddress && configured
            ? readTokenBalance(client, tokenAddress, walletAddress).catch(() => null)
            : Promise.resolve(null),
        ]);
        // Pool reserves ride the same poll, read only once the venue is known
        // to be a pool. A failed read clears them (shown as "—"), never keeps
        // a stale figure from an earlier poll.
        let ps: EvmPoolState | null = null;
        if (v.kind === "pool") {
          ps = await readPoolState(client, v.address)
            .then((s) => ({
              address: s.address,
              reserveQuoteWei: s.reserveQuote,
              reserveTokenRaw: s.reserveToken,
              seeded: s.seeded,
            }))
            .catch(() => null);
        }
        // How far a sold-out market is from its pool, and whether this wallet
        // may open it on this deployment. Read only while there is no venue,
        // so a token on its curve or pool costs nothing extra per poll.
        let grad: GraduationState | null = null;
        if (v.kind === "graduating" && curve && tokenAddress) {
          grad = await readGraduationState(client, curve, tokenAddress, {
            probeFrom: walletAddress ?? GATE_PROBE_ADDRESS,
          }).catch(() => null);
        }
        if (!live) return;
        setVenue(v);
        setPoolState(ps);
        setGraduation(grad);
        if (nativeBal !== null) setNativeBalanceWei(nativeBal);
        if (tokenBal !== null) setTokenBalanceRaw(tokenBal);
      } finally {
        running = false;
      }
    };
    void load();
    const id = setInterval(load, POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [enabled, curve, mint, tokenAddress, walletAddress, configured, tick]);

  const explorerTxUrl = useCallback((hash: string) => `${CHAINS.robinhood.explorerTxUrl}${hash}`, []);

  /** The launchpad is deployed and the token is an address, or a decoded
   *  refusal. (The venue, curve or pool, is resolved separately.) */
  const requireCurveToken = useCallback((): { curve: `0x${string}`; token: `0x${string}` } => {
    if (!curve) {
      throw new EvmTradeError(
        "LAUNCHPAD_NOT_DEPLOYED",
        "Robinhood trading isn't available in this environment yet: the launchpad contract isn't deployed here."
      );
    }
    if (!tokenAddress) throw new EvmTradeError("BAD_TOKEN", "This isn't a Robinhood token address.");
    return { curve, token: tokenAddress };
  }, [curve, tokenAddress]);

  const requireWallet = useCallback((): `0x${string}` => {
    if (!walletAddress) {
      throw new EvmTradeError(
        "NO_EVM_WALLET",
        "No Sigma EVM wallet is available yet. Robinhood trades are signed by your Sigma embedded wallet."
      );
    }
    return walletAddress;
  }, [walletAddress]);

  const quoteBuy = useCallback(
    async (weiIn: bigint): Promise<bigint> => {
      const { token: t } = requireCurveToken();
      if (weiIn <= 0n) return 0n;
      // Quote for the real buyer when known (the creator pays no snipe tax on
      // the curve); the zero address quotes as any other buyer. The pool has
      // no snipe tax and ignores the buyer.
      const buyer = walletAddress ?? "0x0000000000000000000000000000000000000000";
      try {
        return (await quoteBuyOnVenue(publicClient(), venue, t, weiIn, buyer)).tokensOut;
      } catch (e) {
        throw decodeTradeError(e);
      }
    },
    [requireCurveToken, walletAddress, venue]
  );

  const quoteSell = useCallback(
    async (tokensRaw: bigint): Promise<bigint> => {
      const { token: t } = requireCurveToken();
      if (tokensRaw <= 0n) return 0n;
      try {
        return (await quoteSellOnVenue(publicClient(), venue, t, tokensRaw)).weiOut;
      } catch (e) {
        throw decodeTradeError(e);
      }
    },
    [requireCurveToken, venue]
  );

  const tokensForWei = useCallback(
    async (weiIn: bigint): Promise<bigint> => {
      const { token: t } = requireCurveToken();
      if (weiIn <= 0n) return 0n;
      try {
        return await tokensForWeiOnVenue(publicClient(), venue, t, weiIn);
      } catch (e) {
        throw decodeTradeError(e);
      }
    },
    [requireCurveToken, venue]
  );

  // Every send carries an explicit gas limit: eth_estimateGas against the
  // PENDING block × 1.2 + a fixed 80k headroom (estimateTradeGas). An estimate
  // can skip the pool's and curve's once-per-block/second writes (on Nitro
  // "pending" is the latest block) and send a trade that passed eth_call and
  // then runs out of gas on chain, fee paid. Not left to
  // the wallet provider's estimate. The roster a revert here decodes against
  // follows the target: the token (approve), the curve, or else the pool.
  //
  // `callerPays` is for the pool-opening calls (graduate, migrate). Founder
  // decision 2026-11-15: whoever opens a pool pays for it, so those two are
  // never sponsored even while trades are. It also keeps their sized limit
  // honest: a sponsored send is estimated by the sponsor and drops the limit
  // passed here, and a ~2.8M-gas migrate sent on an unbuffered estimate is the
  // one call that cannot afford that.
  const send = useCallback(
    (from: `0x${string}`, opts: { callerPays?: boolean } = {}) =>
      async (tx: TxRequest): Promise<`0x${string}`> => {
        const to = tx.to.toLowerCase();
        const kind =
          tokenAddress && to === tokenAddress.toLowerCase()
            ? "erc20"
            : curve && to === curve.toLowerCase()
              ? "curve"
              : "pool";
        // A limit the builder already sized (the pool-opening calls: migrate
        // is ~2.76M gas and is estimated on its own) is used as given.
        const gas = tx.gas ?? (await estimateTradeGas(publicClient(), from, tx, kind));
        return sendEvmEoaTransaction({
          evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
          address: from,
          to: tx.to,
          data: tx.data,
          value: tx.value,
          gas,
          // Ask for sponsorship ONLY when configured: Privy rejects sponsor:true
          // when smart wallets are off rather than falling back to user-pays.
          sponsor: opts.callerPays ? false : evmSponsorshipEnabled(),
        });
      },
    [sendEvmEoaTransaction, tokenAddress, curve]
  );

  const startOpenPool = useCallback(
    (auto: boolean): Promise<{ pool: `0x${string}` }> => {
      // The key is THIS closure's token and wallet, the ones the run below
      // will actually send for, never whatever is on screen when it is called.
      // The post-buy follow-up calls the startOpenPool its buy() captured, so
      // after a navigation or a wallet switch mid-buy the two differ: keyed on
      // the screen, token A's run would report onto token B's prompt and make
      // B's own click join A's run instead of sending anything for B.
      const key = `${mint.toLowerCase()}:${walletAddress?.toLowerCase() ?? ""}`;
      if (openPoolRun.current?.key === key) return openPoolRun.current.promise;
      // Status is written only while this run's token and wallet are still the
      // ones on screen.
      const report = (s: EvmOpenPoolStatus) => {
        if (runKeyRef.current === key) setOpenPoolStatus(s);
      };
      const promise = (async () => {
        try {
          const { curve: c, token: t } = requireCurveToken();
          const from = requireWallet();
          const r = await executeGraduateAndMigrate({
            client: publicClient(),
            curve: c,
            token: t,
            account: from,
            send: send(from, { callerPays: true }),
            onStep: (step) => report({ phase: step, error: null, errorCode: null, auto }),
          });
          report({ phase: "done", error: null, errorCode: null, auto });
          return { pool: r.pool };
        } catch (e) {
          const err = decodeGraduationError(e, "migrate");
          report({ phase: "error", error: err.message, errorCode: err.code, auto });
          throw err;
        } finally {
          if (openPoolRun.current?.key === key) openPoolRun.current = null;
          refresh();
        }
      })();
      openPoolRun.current = { key, promise };
      return promise;
    },
    [mint, walletAddress, requireCurveToken, requireWallet, send, refresh]
  );

  const openPool = useCallback(() => startOpenPool(false), [startOpenPool]);

  const buy = useCallback(
    async (weiIn: bigint, slippagePct: number): Promise<{ hash: `0x${string}` }> => {
      const { curve: c, token: t } = requireCurveToken();
      const from = requireWallet();
      // Refuse a known untradable venue before any read; executeBuy re-resolves
      // against the chain anyway so a stale venue cannot slip through.
      const pre = venue && venueRefusal(venue, "buy");
      if (pre) throw pre;
      try {
        const r = await executeBuy(
          { client: publicClient(), curve: c, token: t, account: from, send: send(from), sponsored: evmSponsorshipEnabled() },
          weiIn,
          slippagePct
        );
        if (r.venueKind === "curve") {
          // Did THIS buy sell the curve out? Then nothing trades until the
          // pool is opened, and no keeper will do it, so this wallet follows
          // up. Deliberately not awaited and wrapped so that nothing in it can
          // throw into the buy: the buy has its receipt and is reported as the
          // success it is; the follow-up reports through openPoolStatus. On a
          // deployment where only Sigma may migrate, it stops before sending
          // anything and that status says so.
          void (async () => {
            try {
              const g = await readGraduationState(publicClient(), c, t);
              if (poolCanBeOpened(g)) await startOpenPool(true);
            } catch {
              /* already on openPoolStatus, or a failed read the poll retries */
            }
          })();
        }
        return { hash: r.hash };
      } finally {
        refresh();
      }
    },
    [requireCurveToken, requireWallet, venue, send, refresh, startOpenPool]
  );

  const sell = useCallback(
    async (tokensRaw: bigint, slippagePct: number): Promise<{ hash: `0x${string}` }> => {
      const { curve: c, token: t } = requireCurveToken();
      const from = requireWallet();
      const pre = venue && venueRefusal(venue, "sell");
      if (pre) throw pre;
      try {
        const r = await executeSell(
          { client: publicClient(), curve: c, token: t, account: from, send: send(from), sponsored: evmSponsorshipEnabled() },
          tokensRaw,
          slippagePct
        );
        return { hash: r.hash };
      } finally {
        refresh();
      }
    },
    [requireCurveToken, requireWallet, venue, send, refresh]
  );

  return {
    configured,
    walletAddress,
    walletStatus,
    venue: enabled ? venue : null,
    poolState: enabled ? poolState : null,
    graduation: enabled ? graduation : null,
    openPool,
    openPoolStatus,
    nativeBalanceWei,
    tokenBalanceRaw,
    tokenDecimals,
    explorerTxUrl,
    refresh,
    quoteBuy,
    quoteSell,
    tokensForWei,
    buy,
    sell,
  };
}
