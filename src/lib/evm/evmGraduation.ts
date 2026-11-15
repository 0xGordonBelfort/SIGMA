/**
 * Opening a sold-out Robinhood market's pool: graduate, then migrate.
 *
 * ── WHY THE CLIENT SENDS THESE ──
 * Founder decision 2026-11-15: "permissionless migrate, pump.fun standard, no
 * keeper". When a bonding curve sells out it locks, and nothing trades until
 * `graduate(token)` (books the raise) and `migrate(token)` (deploys the pool
 * through the curve's immutable factory and seeds it) have both landed. No
 * Sigma service sends them. The wallet whose buy sold the curve out sends them
 * as a follow-up, and every sold-out token page offers the same two calls to
 * anyone. The caller pays the gas and chooses nothing: the pool, the amounts
 * and the fee recipients all come from the contract's own state.
 *
 * ── TWO KINDS OF DEPLOYMENT ──
 * `migrate` is permissionless on a curve deployed after PR 71. On an older
 * deployment (the testnet curve at the time of writing) it is `onlyAuthority`
 * with the SAME selector, so a stranger's call reverts with NotAuthority.
 * That is not a failure of this code and is never reported as one: the gate is
 * probed with an eth_call BEFORE anything is sent (the modifier runs before
 * the function body, so the probe answers even while the market is still
 * un-graduated), and a gated deployment gets its own sentence. Nobody is asked
 * to pay for a graduate whose migrate they cannot send.
 *
 * ── RACES ARE THE NORMAL CASE ──
 * Several clients can try this at once (the sell-out buyer's follow-up and
 * anyone looking at the page). Both calls are one-shot on chain, so the loser
 * of a race reverts with AlreadyGraduated. That is success from the user's
 * point of view: after any failure the market is read again, and a step that
 * is done on chain is treated as done no matter who sent it.
 *
 * Pure like evmTradeCore.ts: a viem PublicClient and a send callback, no
 * React, no Privy, no env. Proven on a fork by scripts/evm/trade-fork-proof.ts.
 */

import { BaseError, decodeErrorResult, encodeFunctionData, formatEther, type PublicClient } from "viem";

import { CURVE_LIFECYCLE_ABI, CURVE_LIFECYCLE_ERRORS_ABI } from "@/lib/evm/tradeAbi";
import {
  EvmTradeError,
  GAS_BUFFER_DEN,
  GAS_BUFFER_NUM,
  TRADE_GAS_HEADROOM,
  decodeTradeError,
  readMarket,
  waitForTrade,
  type Address,
  type Hex,
  type SendTx,
  type TxRequest,
} from "@/lib/evm/evmTradeCore";

const ZERO: Address = "0x0000000000000000000000000000000000000000";

/**
 * The address the migrate gate is probed from when no wallet is known yet
 * (a signed-out visitor on a sold-out token page). Any address that is not the
 * curve's authority gives the stranger's answer, which is the one the page
 * needs; this one has no key, so it can never BE an authority.
 */
export const GATE_PROBE_ADDRESS: Address = "0x000000000000000000000000000000000000dEaD";

export type GraduationStep = "graduate" | "migrate";

export interface GraduationState {
  /** The curve holds no more tokens to sell: it is locked and can graduate. */
  soldOut: boolean;
  /** graduate() has landed: the raise is booked and waiting to seed the pool. */
  graduated: boolean;
  /** migrate() has landed: the pool exists and is the venue. */
  migrated: boolean;
  /** The pool the curve recorded, once migrated. */
  pool: Address | null;
  /**
   * Who may send migrate() on THIS deployment: true = only the curve's
   * authority (an older deployment), false = anyone, null = not asked or the
   * probe could not reach the network. Only probed while the pool is still
   * unopened; meaningless (null) otherwise.
   */
  authorityOnly: boolean | null;
}

/** True when there is a pool left to open and graduate/migrate can do it. A
 *  market that was swept as stalled is `finalized` without ever selling out;
 *  it has no pool coming, and this is false for it. */
export function poolCanBeOpened(state: Pick<GraduationState, "soldOut" | "graduated" | "migrated"> | null): boolean {
  return !!state && !state.migrated && (state.soldOut || state.graduated);
}

/* ─────────────────────────── calldata ─────────────────────────── */

export function buildGraduate(curve: Address, token: Address): TxRequest {
  return {
    to: curve,
    data: encodeFunctionData({ abi: CURVE_LIFECYCLE_ABI, functionName: "graduate", args: [token] }),
    value: 0n,
  };
}

export function buildMigrate(curve: Address, token: Address): TxRequest {
  return {
    to: curve,
    data: encodeFunctionData({ abi: CURVE_LIFECYCLE_ABI, functionName: "migrate", args: [token] }),
    value: 0n,
  };
}

/* ─────────────────────────── revert decoding ─────────────────────────── */

const LIFECYCLE_ERROR_NAMES = CURVE_LIFECYCLE_ERRORS_ABI.map((e) => e.name);

function decodeLifecycleData(data: string | undefined): string | null {
  if (!data || !/^0x[0-9a-fA-F]{8,}$/.test(data)) return null;
  try {
    return decodeErrorResult({ abi: CURVE_LIFECYCLE_ERRORS_ABI, data: data as Hex }).errorName;
  } catch {
    return null;
  }
}

/**
 * The curve error a graduate/migrate call reverted with, or null when the
 * thrown thing is not a revert this roster knows (a network failure, a wallet
 * rejection, a pool-side error). Looks where evmTradeCore's decoder looks: the
 * RPC error's `data`, then any revert hex or error name a wallet embedded in
 * its message.
 */
export function lifecycleRevertName(err: unknown): string | null {
  if (err instanceof BaseError) {
    const withData = err.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: string } | null;
    const named = decodeLifecycleData(withData?.data);
    if (named) return named;
  }
  const text = err instanceof Error ? `${err.message} ${(err as BaseError).details ?? ""}` : String(err ?? "");
  for (const hex of text.match(/0x[0-9a-fA-F]{8,}/g) ?? []) {
    const named = decodeLifecycleData(hex);
    if (named) return named;
  }
  return LIFECYCLE_ERROR_NAMES.find((n) => new RegExp(`\\b${n}\\b`).test(text)) ?? null;
}

export const POOL_OPEN_AUTHORITY_ONLY = "POOL_OPEN_AUTHORITY_ONLY";
/** The gate probe could not be answered, so nothing was sent. Retryable. */
export const POOL_OPEN_GATE_UNKNOWN = "POOL_OPEN_GATE_UNKNOWN";

const AUTHORITY_ONLY_COPY =
  "This deployment of the launchpad still needs Sigma to open the pool, so your wallet can't do it here. Nothing was sent and no fee was spent. Trading resumes once the pool is live.";

/**
 * Anything thrown while graduating or migrating → one honest sentence.
 *
 * The same curve error means different things per step (AlreadyGraduated is
 * "already graduated" from graduate() and "already migrated" from migrate();
 * NotGraduatable is "not sold out" from one and "not graduated" from the
 * other), which is why this does not go through the trade roster.
 */
export function decodeGraduationError(err: unknown, step: GraduationStep): EvmTradeError {
  if (err instanceof EvmTradeError && err.code !== "TX_REVERTED") return err;

  if (!(err instanceof EvmTradeError)) {
    switch (lifecycleRevertName(err)) {
      case "NotAuthority":
        return new EvmTradeError(POOL_OPEN_AUTHORITY_ONLY, AUTHORITY_ONLY_COPY);
      case "NotGraduatable":
        return step === "graduate"
          ? new EvmTradeError(
              "NOT_SOLD_OUT",
              "This token's bonding curve hasn't sold out yet, so there is no pool to open. It keeps trading on the curve."
            )
          : new EvmTradeError(
              "NOT_GRADUATED",
              "The curve hasn't been graduated yet, so its pool can't be seeded. Try opening the pool again."
            );
      case "AlreadyGraduated":
        // Reached only when the re-read after the failure could not confirm it
        // (the caller treats a confirmed "already done" as success).
        return new EvmTradeError(
          "POOL_STEP_ALREADY_DONE",
          "Someone else just sent this step, so yours wasn't needed. Refresh to see the pool."
        );
      case "NothingToClaim":
        return new EvmTradeError(
          "POOL_NOTHING_TO_SEED",
          "This market has no raise left to seed a pool with, so the launchpad refused to open one."
        );
      case "UnknownMarket":
        return new EvmTradeError("UnknownMarket", "This token isn't a Sigma Robinhood market, so it has no pool to open.");
      case "TransferFailed":
      case "ZeroAddress":
      case "Reentrancy":
        return new EvmTradeError(
          "POOL_OPEN_REFUSED",
          "The launchpad's own safety checks refused to open the pool, so nothing moved. Try again; if it keeps happening, Sigma needs to look at this market."
        );
    }
  }

  const d = decodeTradeError(err);
  switch (d.code) {
    case "USER_REJECTED":
      return new EvmTradeError("USER_REJECTED", "You cancelled the transaction. The pool wasn't opened.");
    case "INSUFFICIENT_FUNDS":
      return new EvmTradeError(
        "INSUFFICIENT_FUNDS",
        "Not enough ETH in your Sigma wallet to pay the network fee for opening the pool."
      );
    case "TX_REVERTED":
      return new EvmTradeError(
        "TX_REVERTED",
        "The transaction was included but reverted on chain, so it didn't open the pool. Only the network fee was spent."
      );
    case "TRADE_FAILED":
      return new EvmTradeError("POOL_OPEN_FAILED", "The pool couldn't be opened this time. Nothing moved; try again.");
    default:
      // WALLET_NOT_READY, TIMEOUT: already sentences that fit this action.
      return d;
  }
}

/* ─────────────────────────── reads ─────────────────────────── */

/**
 * Whether `from` would get past migrate()'s gate on this deployment.
 *
 * `onlyAuthority` is a modifier, so it runs before `_deployPool`'s own guards:
 * a stranger on a gated deployment gets NotAuthority whatever state the market
 * is in, and ANY other revert (NotGraduatable on a sold-out market that has
 * not graduated yet, AlreadyGraduated, …) proves the caller passed the gate.
 * null = the probe did not reach the chain, so nothing is claimed either way.
 */
export async function probeMigrateGate(
  client: PublicClient,
  curve: Address,
  token: Address,
  from: Address
): Promise<"anyone" | "authority" | null> {
  const tx = buildMigrate(curve, token);
  try {
    await client.call({ account: from, to: tx.to, data: tx.data });
    return "anyone";
  } catch (e) {
    const name = lifecycleRevertName(e);
    if (name === "NotAuthority") return "authority";
    return name ? "anyone" : null;
  }
}

/**
 * Where a market stands on the way to its pool, from the same `markets(token)`
 * struct the venue resolver reads. null = not a Sigma market.
 *
 * `probeFrom` also asks who may send migrate() here (see probeMigrateGate);
 * left out, `authorityOnly` stays null. The probe is skipped when there is no
 * pool left to open, so a token on its curve or on its pool costs one read.
 */
export async function readGraduationState(
  client: PublicClient,
  curve: Address,
  token: Address,
  opts: { probeFrom?: Address } = {}
): Promise<GraduationState | null> {
  const m = await readMarket(client, curve, token);
  if (!m) return null;
  const state: GraduationState = {
    soldOut: m.realTokenReserves === 0n,
    graduated: m.graduated,
    migrated: m.migrated,
    pool: m.migrated && m.pool.toLowerCase() !== ZERO ? m.pool : null,
    authorityOnly: null,
  };
  if (opts.probeFrom && poolCanBeOpened(state)) {
    const gate = await probeMigrateGate(client, curve, token, opts.probeFrom);
    state.authorityOnly = gate === null ? null : gate === "authority";
  }
  return state;
}

/* ─────────────────────────── gas ─────────────────────────── */

/**
 * The gas limit to send graduate or migrate with: eth_estimateGas against the
 * pending block × 1.2 + TRADE_GAS_HEADROOM, the trade path's formula, but
 * ESTIMATED PER CALL and never taken from the trade budgets. migrate deploys a
 * whole SigmaPool and seeds it (≈2.76M gas at most in the Foundry suite), five
 * to ten times any trade, so a fixed trade-sized limit would run it out of gas
 * with the fee spent and the market still locked. ×1.2 of that is a ~550k
 * cushion, far more than the once-per-second writes the fixed 80k was sized
 * for. A client-side LIMIT, not gas policy: unused gas is never charged.
 *
 * A revert here throws the raw error; the caller decodes it per step.
 */
export async function estimateLifecycleGas(client: PublicClient, from: Address, tx: TxRequest): Promise<bigint> {
  const est = BigInt(
    (await client.request({
      method: "eth_estimateGas" as never,
      params: [{ from, to: tx.to, data: tx.data, value: "0x0" }, "pending"] as never,
    })) as string
  );
  return (est * GAS_BUFFER_NUM + GAS_BUFFER_DEN - 1n) / GAS_BUFFER_DEN + TRADE_GAS_HEADROOM;
}

/**
 * The gas the graduate step's balance check sets aside for the migrate that
 * must follow it. graduate alone is cheap, migrate deploys and seeds a whole
 * pool, and a wallet that can pay for the first but not the second would spend
 * a fee on a pool it then cannot open. Sized from the fork proof
 * (scripts/evm/trade-fork-proof.ts): migrate used 2,390,617 gas under a
 * 2,967,049 limit, and the Foundry suite's worst case is about 2.76M, whose
 * limit is about 3.39M. A ceiling for a CHECK only: the migrate itself is
 * still sent at its own estimate, and unused gas is never charged.
 */
export const MIGRATE_GAS_CEILING = 3_400_000n;

/**
 * The price per gas the wallet must be able to cover, which is the send's fee
 * CAP rather than the current base fee: an EIP-1559 transaction is refused
 * unless the balance covers gasLimit × maxFeePerGas, and wallets set that cap
 * above the base fee. Where the network gives no 1559 estimate, the legacy gas
 * price × 1.2 stands in for the same margin.
 */
async function feeCapPerGas(client: PublicClient): Promise<bigint> {
  try {
    const fees = await client.estimateFeesPerGas();
    if (typeof fees.maxFeePerGas === "bigint" && fees.maxFeePerGas > 0n) return fees.maxFeePerGas;
  } catch {
    /* not a 1559 chain, or the estimate was refused: fall through */
  }
  return ((await client.getGasPrice()) * 12n) / 10n;
}

/** "0.00123" rather than eighteen decimals: a fee the user can read. */
function shortEth(wei: bigint): string {
  const n = Number(formatEther(wei));
  if (n === 0) return "0";
  return n < 0.000001 ? "<0.000001" : n.toPrecision(3).replace(/\.?0+$/, "");
}

/* ─────────────────────────── orchestration ─────────────────────────── */

export interface GraduateContext {
  client: PublicClient;
  curve: Address | null;
  token: Address;
  account: Address;
  /** Must send as the CALLER PAYS (founder decision 2026-11-15): never
   *  through gas sponsorship, whatever the trade path is doing. The fee check
   *  below therefore always runs. */
  send: SendTx;
  /** Called as each transaction is about to be prepared, for busy text. */
  onStep?: (step: GraduationStep) => void;
}

export interface OpenPoolResult {
  /** null = that step was already done (by this wallet earlier or anyone). */
  graduateHash: Hex | null;
  migrateHash: Hex | null;
  /** The pool the curve recorded. */
  pool: Address;
  state: GraduationState;
}

async function runStep(
  ctx: GraduateContext & { curve: Address },
  step: GraduationStep
): Promise<Hex | null> {
  const { client, curve, token, account } = ctx;
  const tx = step === "graduate" ? buildGraduate(curve, token) : buildMigrate(curve, token);
  ctx.onStep?.(step);
  try {
    // Simulate first, so a revert is a sentence before the wallet is asked to
    // sign rather than a paid-for failure after.
    await client.call({ account, to: tx.to, data: tx.data });
    const gas = await estimateLifecycleGas(client, account, tx);
    // The wallet must be able to cover the whole limit at the fee cap, not
    // just what the call ends up using; said up front, with the figure,
    // instead of as the wallet's own opaque refusal. Before graduate the check
    // also covers the migrate that has to follow, so nobody pays for a
    // graduate whose migrate they cannot afford.
    const [balance, feePerGas] = await Promise.all([client.getBalance({ address: account }), feeCapPerGas(client)]);
    const need = (step === "graduate" ? gas + MIGRATE_GAS_CEILING : gas) * feePerGas;
    if (balance < need) {
      throw new EvmTradeError(
        "INSUFFICIENT_FUNDS",
        `Opening the pool needs up to about ${shortEth(need)} ETH for the network fee (${
          step === "graduate"
            ? "graduating the curve, then deploying and seeding the pool"
            : "the step that deploys and seeds the pool"
        }), and your Sigma wallet holds ${shortEth(balance)} ETH. Add ETH and try again, or let someone else open it.`
      );
    }
    const hash = await ctx.send({ ...tx, gas });
    await waitForTrade(client, hash);
    return hash;
  } catch (e) {
    // Two failures prove nothing of ours was sent and are the caller's own
    // answer, so they are thrown as they are, without the re-read: the fee
    // check above, and a signature the user declined. Carrying on after a
    // declined graduate because someone else happened to land it would ask
    // the same wallet for the far more expensive migrate it just refused.
    if (e instanceof EvmTradeError && e.code === "INSUFFICIENT_FUNDS") throw e;
    if (decodeTradeError(e).code === "USER_REJECTED") throw decodeGraduationError(e, step);
    // Someone else may have landed this step while ours was being simulated,
    // signed or mined. If the chain says it is done, it is done.
    const after = await readGraduationState(client, curve, token).catch(() => null);
    if (after && (after.migrated || (step === "graduate" && after.graduated))) return null;
    throw decodeGraduationError(e, step);
  }
}

/**
 * Open a sold-out market's pool from `ctx.account`: graduate if it has not
 * graduated, then migrate if it has not migrated. Sends only the steps still
 * needed, re-reading the market between them, and resolves (with null hashes)
 * when someone else got there first. Safe to call twice and from two clients.
 *
 * Throws EvmTradeError. POOL_OPEN_AUTHORITY_ONLY means this deployment's
 * migrate is still gated to Sigma's key; it is thrown before any transaction
 * is sent, so it never costs the caller a fee.
 */
export async function executeGraduateAndMigrate(ctx: GraduateContext): Promise<OpenPoolResult> {
  const { client, token, account } = ctx;
  if (!ctx.curve) {
    throw new EvmTradeError(
      "LAUNCHPAD_NOT_DEPLOYED",
      "Robinhood trading isn't available in this environment yet: the launchpad contract isn't deployed here."
    );
  }
  const curve = ctx.curve;
  const full = { ...ctx, curve };
  const read = async (probe: boolean): Promise<GraduationState> => {
    let s: GraduationState | null;
    try {
      s = await readGraduationState(client, curve, token, probe ? { probeFrom: account } : {});
    } catch (e) {
      throw decodeGraduationError(e, "graduate");
    }
    if (!s) throw new EvmTradeError("UnknownMarket", "This token isn't a Sigma Robinhood market, so it has no pool to open.");
    return s;
  };
  const done = (s: GraduationState, graduateHash: Hex | null, migrateHash: Hex | null): OpenPoolResult => {
    if (!s.pool) {
      throw new EvmTradeError(
        "POOL_OPEN_FAILED",
        "The market reads as migrated but the launchpad recorded no pool for it. Sigma needs to look at this market."
      );
    }
    return { graduateHash, migrateHash, pool: s.pool, state: s };
  };

  let state = await read(true);
  if (state.migrated) return done(state, null, null);
  if (!state.soldOut && !state.graduated) {
    throw new EvmTradeError(
      "NOT_SOLD_OUT",
      "This token's bonding curve hasn't sold out yet, so there is no pool to open. It keeps trading on the curve."
    );
  }
  // Refused BEFORE graduate is sent: on a gated deployment a stranger's
  // graduate would land and their migrate could not, so they would pay a fee
  // for a pool they cannot open.
  if (state.authorityOnly === true) throw new EvmTradeError(POOL_OPEN_AUTHORITY_ONLY, AUTHORITY_ONLY_COPY);
  // An UNANSWERED probe is not permission. graduate is the step that costs a
  // fee with nothing to protect it (its own simulate passes for anyone), so it
  // is sent only on an explicit "anyone may migrate". The probe is asked once
  // more, and if the network still gives no answer the caller is told to try
  // again with nothing sent. A market that is already graduated may fall
  // through on null: the only thing left to send is migrate, and its simulate
  // refuses a gated caller before the wallet is asked.
  if (!state.graduated && state.authorityOnly === null) {
    const gate = await probeMigrateGate(client, curve, token, account);
    if (gate === "authority") throw new EvmTradeError(POOL_OPEN_AUTHORITY_ONLY, AUTHORITY_ONLY_COPY);
    if (gate === null) {
      throw new EvmTradeError(
        POOL_OPEN_GATE_UNKNOWN,
        "Couldn't check whether this launchpad lets your wallet open the pool, so nothing was sent and no fee was spent. Try again in a moment."
      );
    }
  }

  let graduateHash: Hex | null = null;
  if (!state.graduated) {
    graduateHash = await runStep(full, "graduate");
    state = await read(false);
    if (state.migrated) return done(state, graduateHash, null);
  }
  const migrateHash = await runStep(full, "migrate");
  state = await read(false);
  if (!state.migrated) {
    // The receipt succeeded (or the step was reported done) yet the market is
    // not migrated: a lagging RPC node. Not claimed as open.
    throw new EvmTradeError(
      "TIMEOUT",
      "The pool transaction went through, but the network hasn't shown the pool yet. Refresh in a moment."
    );
  }
  return done(state, graduateHash, migrateHash);
}
