/**
 * Robinhood (EVM) bonding-curve trading: the pure, hook-free half.
 *
 * Everything here takes a viem PublicClient (and, for sends, a callback that
 * signs and broadcasts one transaction and returns its hash), so the same code
 * runs in the browser behind `useEvmTrade` and in a node script against an
 * anvil fork (scripts/evm/trade-fork-proof.ts). No React, no Privy, no env.
 *
 * ── THE FLOW ──
 * buy:  resolveVenue → balance and gas-reserve check → minBuyQuote →
 *       quoteBuyFor(user) → minOut(slippage) → simulate → send → receipt.
 * sell: resolveVenue → balance → quoteSell → minOut → allowance; if short,
 *       approve EXACTLY tokensIn (simulate, send, receipt) → simulate sell →
 *       send → receipt.
 * A simulation runs before every signature so a revert the chain would raise
 * (slippage, paused, Bagwork wall, not open) is a sentence before the user
 * signs, not a failed transaction after.
 *
 * ── INTEGER MATH ONLY ──
 * Slippage is converted to whole bps once and applied in bigint. A float
 * multiply on an 18-decimal amount loses precision past 2^53 and can round a
 * floor ABOVE the quote, which turns every trade into SlippageExceeded.
 */

import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  encodeFunctionData,
  type PublicClient,
  type TransactionReceipt,
} from "viem";

import {
  CURVE_TRADE_ABI,
  CURVE_TRADE_ABI_WITH_ERRORS,
  ERC20_TRADE_ABI,
  ERC20_TRADE_ABI_WITH_ERRORS,
  TRADE_ERRORS_ABI,
} from "@/lib/evm/tradeAbi";

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

/* ─────────────────────────── shared types ─────────────────────────── */

export type EvmVenue =
  /** On the bonding curve. `buysPaused`: the curve's pause stops BUYS only;
   *  sells ignore it on chain (SigmaBondingCurve.sol :1317), so a paused
   *  market stays a curve venue and a holder can always exit. */
  | { kind: "curve"; address: Address; buysPaused?: boolean }
  /** Sold out, graduated or not yet migrated: there is no venue right now. */
  | { kind: "graduating" }
  /** Migrated into its AMM pool. PHASE 2: buy/sell refuse with POOL_NOT_YET. */
  | { kind: "pool"; address: Address }
  /** Undeployed env, unknown market, not yet open (reason says when). */
  | { kind: "unavailable"; reason: string };

export class EvmTradeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EvmTradeError";
    this.code = code;
  }
}

/** The 18-field `markets(token)` tuple, named. */
export interface MarketState {
  token: Address;
  creator: Address;
  virtualQuote: bigint;
  virtualToken: bigint;
  realQuoteReserves: bigint;
  realTokenReserves: bigint;
  lpReservedTokens: bigint;
  lpFeeReserve: bigint;
  protocolFeeReserve: bigint;
  lpReservedQuote: bigint;
  createdAt: bigint;
  bigRed: Address;
  graduated: boolean;
  finalized: boolean;
  migrated: boolean;
  lastActivityAt: bigint;
  pool: Address;
  tradingStartsAt: bigint;
}

/** One unsigned transaction. `value` is wei. */
export interface TxRequest {
  to: Address;
  data: Hex;
  value: bigint;
}

/** Signs and broadcasts one transaction from the trader, returns its hash. */
export type SendTx = (tx: TxRequest) => Promise<Hex>;

const ZERO: Address = "0x0000000000000000000000000000000000000000";
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const BPS = 10_000n;

/** Seconds a trade may sit in a wallet or mempool before the curve refuses it. */
export const TRADE_DEADLINE_SECONDS = 120;

/* ─────────────────────────── reads ─────────────────────────── */

export async function readMarket(
  client: PublicClient,
  curve: Address,
  token: Address
): Promise<MarketState | null> {
  const r = await client.readContract({
    address: curve,
    abi: CURVE_TRADE_ABI,
    functionName: "markets",
    args: [token],
  });
  const m: MarketState = {
    token: r[0],
    creator: r[1],
    virtualQuote: r[2],
    virtualToken: r[3],
    realQuoteReserves: r[4],
    realTokenReserves: r[5],
    lpReservedTokens: r[6],
    lpFeeReserve: r[7],
    protocolFeeReserve: r[8],
    lpReservedQuote: r[9],
    createdAt: r[10],
    bigRed: r[11],
    graduated: r[12],
    finalized: r[13],
    migrated: r[14],
    lastActivityAt: r[15],
    pool: r[16],
    tradingStartsAt: r[17],
  };
  // An unset mapping slot reads as all zeroes: not a market.
  return m.token.toLowerCase() === ZERO ? null : m;
}

export async function readPaused(client: PublicClient, curve: Address): Promise<boolean> {
  return client.readContract({ address: curve, abi: CURVE_TRADE_ABI, functionName: "paused" });
}

/** `minBuyQuote` is immutable on the curve, so it is cached per address. */
const minBuyCache = new Map<string, bigint>();
export async function readMinBuyQuote(client: PublicClient, curve: Address): Promise<bigint> {
  const key = curve.toLowerCase();
  const hit = minBuyCache.get(key);
  if (hit !== undefined) return hit;
  const v = await client.readContract({ address: curve, abi: CURVE_TRADE_ABI, functionName: "minBuyQuote" });
  minBuyCache.set(key, v);
  return v;
}

export async function readTokenBalance(client: PublicClient, token: Address, owner: Address): Promise<bigint> {
  return client.readContract({ address: token, abi: ERC20_TRADE_ABI, functionName: "balanceOf", args: [owner] });
}

export async function readTokenDecimals(client: PublicClient, token: Address): Promise<number> {
  return Number(await client.readContract({ address: token, abi: ERC20_TRADE_ABI, functionName: "decimals" }));
}

/* ─────────────────────────── venue ─────────────────────────── */

function formatOpenTime(unixSeconds: bigint): string {
  const d = new Date(Number(unixSeconds) * 1000);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * Where this token trades right now. Reads the market, the pause flag and the
 * chain's own clock (the latest block's timestamp, not the device clock: the
 * curve gates on block.timestamp, and a skewed laptop must not unlock a ticket
 * the chain will refuse).
 */
export async function resolveVenue(
  client: PublicClient,
  curve: Address | null,
  token: string
): Promise<EvmVenue> {
  if (!curve) {
    return {
      kind: "unavailable",
      reason: "Robinhood trading isn't available in this environment yet: the launchpad contract isn't deployed here.",
    };
  }
  if (!ADDRESS_RE.test(token)) {
    return { kind: "unavailable", reason: "This isn't a Robinhood token address." };
  }
  const [market, paused, block] = await Promise.all([
    readMarket(client, curve, token as Address),
    readPaused(client, curve),
    client.getBlock({ blockTag: "latest" }),
  ]);
  if (!market) {
    return { kind: "unavailable", reason: "This token isn't a Sigma Robinhood market, so it can't be traded here." };
  }
  if (market.migrated && market.pool.toLowerCase() !== ZERO) {
    return { kind: "pool", address: market.pool };
  }
  // Sold out (sells are locked at sellout, :1337), graduated, or finalized but
  // not yet migrated: the curve refuses both directions and no pool exists.
  if (market.graduated || market.finalized || market.migrated || market.realTokenReserves === 0n) {
    return { kind: "graduating" };
  }
  if (block.timestamp < market.tradingStartsAt) {
    return {
      kind: "unavailable",
      reason: `Trading on this token opens ${formatOpenTime(market.tradingStartsAt)}.`,
    };
  }
  return paused ? { kind: "curve", address: curve, buysPaused: true } : { kind: "curve", address: curve };
}

/** The honest refusal for every non-curve venue, or null for a curve. */
export function venueRefusal(venue: EvmVenue | null, side: "buy" | "sell"): EvmTradeError | null {
  if (!venue) return new EvmTradeError("LOADING", "Still loading this market. Try again in a moment.");
  switch (venue.kind) {
    case "curve":
      if (side === "buy" && venue.buysPaused) {
        return new EvmTradeError(
          "PAUSED",
          "Buys on Sigma's Robinhood launchpad are paused right now. Selling still works."
        );
      }
      return null;
    case "graduating":
      return new EvmTradeError(
        "GRADUATING",
        "This token sold out its bonding curve and is moving to its pool. Trading reopens once the pool is live."
      );
    case "pool":
      return new EvmTradeError(
        "POOL_NOT_YET",
        "This token has graduated to its pool. Pool trading for Robinhood tokens isn't in the app yet, so it can't be traded here for now."
      );
    case "unavailable":
      return new EvmTradeError("UNAVAILABLE", venue.reason);
  }
}

/* ─────────────────────────── quotes ─────────────────────────── */

export interface BuyQuote {
  tokensOut: bigint;
  fee: bigint;
  snipeTax: bigint;
  refund: bigint;
}

/** Tokens the buyer RECEIVES for `weiIn` (net of fee, snipe tax, Bagwork tax).
 *  Creator-aware: quoted for the actual buyer. */
export async function quoteBuy(
  client: PublicClient,
  curve: Address,
  token: Address,
  weiIn: bigint,
  buyer: Address
): Promise<BuyQuote> {
  const [tokensOut, fee, snipeTax, refund] = await client.readContract({
    address: curve,
    abi: CURVE_TRADE_ABI,
    functionName: "quoteBuyFor",
    args: [token, weiIn, buyer],
  });
  return { tokensOut, fee, snipeTax, refund };
}

export interface SellQuote {
  weiOut: bigint;
  fee: bigint;
}

/** Wei the seller RECEIVES for `tokensRaw`, net of the fee. */
export async function quoteSell(
  client: PublicClient,
  curve: Address,
  token: Address,
  tokensRaw: bigint
): Promise<SellQuote> {
  const [weiOut, fee] = await client.readContract({
    address: curve,
    abi: CURVE_TRADE_ABI,
    functionName: "quoteSell",
    args: [token, tokensRaw],
  });
  return { weiOut, fee };
}

/** Spot sizing: tokens worth `weiIn` at the curve's current virtual price.
 *  For turning a USD-typed sell into a token amount; the real proceeds come
 *  from quoteSell on the result. */
export function tokensForWeiAtSpot(market: Pick<MarketState, "virtualQuote" | "virtualToken">, weiIn: bigint): bigint {
  if (market.virtualQuote === 0n || weiIn <= 0n) return 0n;
  return (weiIn * market.virtualToken) / market.virtualQuote;
}

export async function tokensForWei(
  client: PublicClient,
  curve: Address,
  token: Address,
  weiIn: bigint
): Promise<bigint> {
  const [virtualQuote, virtualToken] = await client.readContract({
    address: curve,
    abi: CURVE_TRADE_ABI,
    functionName: "curveSpot",
    args: [token],
  });
  return tokensForWeiAtSpot({ virtualQuote, virtualToken }, weiIn);
}

/** Slippage percent (e.g. 1.5) as whole bps, clamped to [0, 10000]. */
export function slippageBps(slippagePct: number): bigint {
  if (!Number.isFinite(slippagePct) || slippagePct <= 0) return 0n;
  const bps = Math.round(slippagePct * 100);
  return BigInt(Math.min(10_000, Math.max(0, bps)));
}

/** The slippage floor on a quote, integer bps math, rounded DOWN. Never 0 for
 *  a non-zero quote: the curve refuses a zero buy floor (MinTokensOutZero),
 *  and a zero sell floor is a free sandwich. */
export function minOut(quote: bigint, slippagePct: number): bigint {
  if (quote <= 0n) return 0n;
  const floor = (quote * (BPS - slippageBps(slippagePct))) / BPS;
  return floor > 0n ? floor : 1n;
}

/** Unix seconds a trade expires at. `nowSec` defaults to the device clock. */
export function deadline(nowSec: number = Math.floor(Date.now() / 1000)): bigint {
  return BigInt(Math.floor(nowSec) + TRADE_DEADLINE_SECONDS);
}

/**
 * The deadline for a trade about to be signed, on the CHAIN's clock: the curve
 * checks `block.timestamp <= deadline`, so a device clock running slow must not
 * make every trade revert with Expired (and a fast one must not stretch the
 * window). max(latest block, device) + 120 s; an explicit `nowSec` (a fork's
 * block time) wins. If the block read fails, the device clock is the fallback.
 */
export async function chainDeadline(client: PublicClient, nowSec?: number): Promise<bigint> {
  if (nowSec !== undefined) return deadline(nowSec);
  const deviceNow = Math.floor(Date.now() / 1000);
  try {
    const block = await client.getBlock({ blockTag: "latest" });
    return deadline(Math.max(Number(block.timestamp), deviceNow));
  } catch {
    return deadline(deviceNow);
  }
}

/* ─────────────────────────── calldata ─────────────────────────── */

export function buildBuy(curve: Address, token: Address, weiIn: bigint, minTokensOut: bigint, deadlineSec: bigint): TxRequest {
  return {
    to: curve,
    data: encodeFunctionData({
      abi: CURVE_TRADE_ABI,
      functionName: "buy",
      args: [token, minTokensOut, ZERO, deadlineSec],
    }),
    value: weiIn,
  };
}

export function buildSell(curve: Address, token: Address, tokensRaw: bigint, minWeiOut: bigint, deadlineSec: bigint): TxRequest {
  return {
    to: curve,
    data: encodeFunctionData({
      abi: CURVE_TRADE_ABI,
      functionName: "sell",
      args: [token, tokensRaw, minWeiOut, ZERO, deadlineSec],
    }),
    value: 0n,
  };
}

/** Approve EXACTLY `amount` (never max): the user signs for this sale only. */
export function buildApprove(token: Address, spender: Address, amount: bigint): TxRequest {
  return {
    to: token,
    data: encodeFunctionData({ abi: ERC20_TRADE_ABI, functionName: "approve", args: [spender, amount] }),
    value: 0n,
  };
}

export async function needsApproval(
  client: PublicClient,
  token: Address,
  owner: Address,
  spender: Address,
  amount: bigint
): Promise<boolean> {
  const allowance = await client.readContract({
    address: token,
    abi: ERC20_TRADE_ABI,
    functionName: "allowance",
    args: [owner, spender],
  });
  return allowance < amount;
}

/* ─────────────────────────── gas reserve ─────────────────────────── */

/**
 * Gas units budgeted per step. Measured on an anvil fork of testnet 46630
 * (trade-fork-proof.ts prints the live figures, 2026-11-13): a curve buy
 * 249,510, an approve 46,054, a sell 154,055. Budgeted at roughly 2x so a Gold
 * or Big Red market (more storage writes) and an Arbitrum-Orbit L1 data
 * component (not modelled by anvil) both fit.
 */
export const GAS_UNITS = { buy: 500_000n, approve: 100_000n, sell: 350_000n } as const;

/**
 * ETH to keep back so the user can still pay for this buy AND a later approve
 * plus sell. A client-side estimate from the live gas price, doubled for a fee
 * spike; NOT a contract rule (gas policy is never hardcoded on chain). Zero
 * when sponsorship is on, because the user then pays no gas.
 */
export async function gasReserveWei(client: PublicClient, opts: { sponsored?: boolean } = {}): Promise<bigint> {
  if (opts.sponsored) return 0n;
  const gasPrice = await client.getGasPrice();
  return (GAS_UNITS.buy + GAS_UNITS.approve + GAS_UNITS.sell) * gasPrice * 2n;
}

/* ─────────────────────────── errors ─────────────────────────── */

const ERROR_COPY: Record<string, string> = {
  Paused: "Buys on Sigma's Robinhood launchpad are paused right now. Selling still works.",
  NotActive:
    "This token has left its bonding curve (it sold out or graduated). Trading reopens once its pool is live.",
  UnknownMarket: "This token isn't a Sigma Robinhood market, so it can't be traded here.",
  TradeTooSmall: "That trade is below the minimum size. Try a larger amount.",
  TradingNotOpen: "Trading on this token hasn't opened yet.",
  SlippageExceeded:
    "The price moved past your slippage limit, so nothing was traded. Try again or raise your slippage.",
  MinTokensOutZero: "The trade had no slippage floor, so the launchpad refused it. Nothing was traded.",
  InsufficientCurveTokens: "The bonding curve has no tokens left to sell. This token is graduating to its pool.",
  Expired: "The trade took too long to land and expired. Nothing was traded; try again.",
  TransferFailed: "A token transfer inside the trade failed. Nothing was traded.",
  Reentrancy: "The trade was refused by the launchpad's safety check. Try again.",
  MathError: "The launchpad couldn't price that amount. Try a different size.",
  QuoteMismatch: "The pool's quote asset didn't match this market. Nothing was traded.",
  HardWall:
    "This Bagwork token caps how much one wallet can sell in a 24-hour window, and this sale would cross that wall. Try a smaller amount, or wait for the window to reset.",
  ERC20InsufficientBalance: "You don't hold that many tokens.",
  ERC20InsufficientAllowance: "The token approval didn't cover this sale. Try again.",
};

/** Decode revert data hex against the roster, or null. */
function decodeRevertData(data: string | undefined): string | null {
  if (!data || !/^0x[0-9a-fA-F]{8,}$/.test(data)) return null;
  try {
    return decodeErrorResult({ abi: TRADE_ERRORS_ABI, data: data as Hex }).errorName;
  } catch {
    return null;
  }
}

/**
 * Any thrown thing from a read, simulation, wallet or receipt → a friendly
 * EvmTradeError. Never surfaces raw hex or an RPC dump.
 */
export function decodeTradeError(err: unknown): EvmTradeError {
  if (err instanceof EvmTradeError) return err;

  let errorName: string | null = null;
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      errorName = reverted.data?.errorName ?? decodeRevertData(reverted.raw) ?? null;
    }
    if (!errorName) {
      const withData = err.walk((e) => typeof (e as { data?: unknown }).data === "string") as
        | { data?: string }
        | null;
      errorName = decodeRevertData(withData?.data);
    }
  }
  const text = err instanceof Error ? `${err.message} ${(err as BaseError).details ?? ""}` : String(err ?? "");
  if (!errorName) {
    // A wallet (Privy) may hand back a plain Error whose message embeds the
    // revert data or the error name; try both before giving up.
    for (const hex of text.match(/0x[0-9a-fA-F]{8,}/g) ?? []) {
      errorName = decodeRevertData(hex);
      if (errorName) break;
    }
  }
  if (!errorName) {
    const named = Object.keys(ERROR_COPY).find((n) => new RegExp(`\\b${n}\\b`).test(text));
    if (named) errorName = named;
  }
  if (errorName && ERROR_COPY[errorName]) return new EvmTradeError(errorName, ERROR_COPY[errorName]);

  if (/user rejected|rejected the request|user denied|user cancel|cancelled by user|closed modal/i.test(text)) {
    return new EvmTradeError("USER_REJECTED", "You cancelled the transaction. Nothing was traded.");
  }
  if (/insufficient funds|exceeds balance|gas required exceeds/i.test(text)) {
    return new EvmTradeError(
      "INSUFFICIENT_FUNDS",
      "Not enough ETH in your Sigma wallet to cover this trade and its network fee."
    );
  }
  if (/PRIVY_SDK_NOT_MOUNTED/.test(text)) {
    return new EvmTradeError("WALLET_NOT_READY", "Your Sigma wallet is still loading. Try again in a moment.");
  }
  if (/timed? ?out|timeout/i.test(text)) {
    return new EvmTradeError(
      "TIMEOUT",
      "The network didn't confirm in time. Check your wallet activity before trying again."
    );
  }
  return new EvmTradeError("TRADE_FAILED", "The trade couldn't be completed. Nothing was traded; try again.");
}

/* ─────────────────────────── simulate / receipts ─────────────────────────── */

/** Dry-run a transaction from `account`; throws a decoded EvmTradeError on revert. */
export async function simulateTx(client: PublicClient, account: Address, tx: TxRequest, kind: "curve" | "erc20"): Promise<void> {
  try {
    await client.call({ account, to: tx.to, data: tx.data, value: tx.value });
  } catch (e) {
    throw decodeTradeErrorWithAbi(e, kind);
  }
}

/** `client.call` reverts carry raw data; decode with the right roster first. */
function decodeTradeErrorWithAbi(e: unknown, kind: "curve" | "erc20"): EvmTradeError {
  if (e instanceof BaseError) {
    const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: string } | null;
    const data = withData?.data;
    if (data && /^0x[0-9a-fA-F]{8,}$/.test(data)) {
      try {
        const { errorName } = decodeErrorResult({
          abi: kind === "erc20" ? ERC20_TRADE_ABI_WITH_ERRORS : CURVE_TRADE_ABI_WITH_ERRORS,
          data: data as Hex,
        });
        if (ERROR_COPY[errorName]) return new EvmTradeError(errorName, ERROR_COPY[errorName]);
      } catch {
        /* fall through */
      }
    }
  }
  return decodeTradeError(e);
}

/** Gas headroom on top of the pending-block estimate: ×1.2, rounded up. */
export const GAS_BUFFER_NUM = 12n;
export const GAS_BUFFER_DEN = 10n;

/**
 * The gas limit every trade send carries: eth_estimateGas against the PENDING
 * block, ×1.2. A "latest" estimate can skip the curve's once-per-second price
 * observation write that the mined transaction then makes, so a trade that
 * passed eth_call runs out of gas on chain with the fee spent (seen on an
 * anvil fork: a sellout buy estimated 190,423 and used ~212k). Not left to
 * the wallet provider's own estimate. A revert decodes like the simulation.
 */
export async function estimateTradeGas(
  client: PublicClient,
  from: Address,
  tx: TxRequest,
  kind: "curve" | "erc20"
): Promise<bigint> {
  let est: bigint;
  try {
    est = BigInt(
      (await client.request({
        method: "eth_estimateGas" as never,
        params: [{ from, to: tx.to, data: tx.data, value: `0x${tx.value.toString(16)}` }, "pending"] as never,
      })) as string
    );
  } catch (e) {
    throw decodeTradeErrorWithAbi(e, kind);
  }
  return (est * GAS_BUFFER_NUM + GAS_BUFFER_DEN - 1n) / GAS_BUFFER_DEN;
}

/** Wait for a trade's receipt; throws EvmTradeError if it reverted. */
export async function waitForTrade(
  client: PublicClient,
  hash: Hex,
  opts: { timeoutMs?: number } = {}
): Promise<TransactionReceipt> {
  let receipt: TransactionReceipt;
  try {
    receipt = await client.waitForTransactionReceipt({ hash, timeout: opts.timeoutMs ?? 90_000 });
  } catch (e) {
    throw decodeTradeError(e);
  }
  if (receipt.status !== "success") {
    throw new EvmTradeError(
      "TX_REVERTED",
      "The transaction was included but reverted on chain, so nothing was traded. Only the network fee was spent."
    );
  }
  return receipt;
}

/* ─────────────────────────── orchestration ─────────────────────────── */

export interface ExecuteContext {
  client: PublicClient;
  curve: Address | null;
  token: Address;
  account: Address;
  send: SendTx;
  /** Sponsorship on: the user pays no gas, so no reserve is held back. */
  sponsored?: boolean;
  /** Override the clock for the deadline (a fork's block time). */
  nowSec?: number;
  /** Venue already resolved by the caller; re-resolved when omitted. */
  venue?: EvmVenue;
}

export interface BuyResult {
  hash: Hex;
  quote: BuyQuote;
  minTokensOut: bigint;
  receipt: TransactionReceipt;
}

export async function executeBuy(ctx: ExecuteContext, weiIn: bigint, slippagePct: number): Promise<BuyResult> {
  const { client, token, account, send } = ctx;
  if (weiIn <= 0n) throw new EvmTradeError("TRADE_TOO_SMALL", "Enter an amount to buy.");
  const venue = await resolveVenue(client, ctx.curve, token);
  const refusal = venueRefusal(venue, "buy");
  if (refusal) throw refusal;
  const curve = (venue as { address: Address }).address;

  try {
    const [balance, reserve, minBuy] = await Promise.all([
      client.getBalance({ address: account }),
      gasReserveWei(client, { sponsored: ctx.sponsored }),
      readMinBuyQuote(client, curve),
    ]);
    if (weiIn < minBuy) {
      throw new EvmTradeError("TRADE_TOO_SMALL", ERROR_COPY.TradeTooSmall);
    }
    if (weiIn + reserve > balance) {
      throw new EvmTradeError(
        "INSUFFICIENT_FUNDS",
        reserve > 0n
          ? "Not enough ETH in your Sigma wallet for this buy plus the network fees to buy now and sell later. Try a smaller amount."
          : "Not enough ETH in your Sigma wallet for this buy. Try a smaller amount."
      );
    }
    const quote = await quoteBuy(client, curve, token, weiIn, account);
    if (quote.tokensOut === 0n) throw new EvmTradeError("InsufficientCurveTokens", ERROR_COPY.InsufficientCurveTokens);
    const floor = minOut(quote.tokensOut, slippagePct);
    const tx = buildBuy(curve, token, weiIn, floor, await chainDeadline(client, ctx.nowSec));
    await simulateTx(client, account, tx, "curve");
    const hash = await send(tx);
    const receipt = await waitForTrade(client, hash);
    return { hash, quote, minTokensOut: floor, receipt };
  } catch (e) {
    throw decodeTradeError(e);
  }
}

export interface SellResult {
  hash: Hex;
  approveHash: Hex | null;
  quote: SellQuote;
  minWeiOut: bigint;
  receipt: TransactionReceipt;
}

export async function executeSell(ctx: ExecuteContext, tokensRaw: bigint, slippagePct: number): Promise<SellResult> {
  const { client, token, account, send } = ctx;
  if (tokensRaw <= 0n) throw new EvmTradeError("TRADE_TOO_SMALL", "Enter an amount to sell.");
  const venue = await resolveVenue(client, ctx.curve, token);
  const refusal = venueRefusal(venue, "sell");
  if (refusal) throw refusal;
  const curve = (venue as { address: Address }).address;

  try {
    const held = await readTokenBalance(client, token, account);
    if (tokensRaw > held) throw new EvmTradeError("ERC20InsufficientBalance", ERROR_COPY.ERC20InsufficientBalance);
    const quote = await quoteSell(client, curve, token, tokensRaw);
    if (quote.weiOut === 0n) throw new EvmTradeError("TradeTooSmall", ERROR_COPY.TradeTooSmall);
    const floor = minOut(quote.weiOut, slippagePct);

    let approveHash: Hex | null = null;
    if (await needsApproval(client, token, account, curve, tokensRaw)) {
      const approve = buildApprove(token, curve, tokensRaw);
      await simulateTx(client, account, approve, "erc20");
      approveHash = await send(approve);
      await waitForTrade(client, approveHash);
    }

    // The deadline is taken AFTER the approve landed (a fresh block read), so a
    // slow approval does not eat the sell's 120 s.
    const tx = buildSell(curve, token, tokensRaw, floor, await chainDeadline(client, ctx.nowSec));
    await simulateTx(client, account, tx, "curve");
    const hash = await send(tx);
    const receipt = await waitForTrade(client, hash);
    return { hash, approveHash, quote, minWeiOut: floor, receipt };
  } catch (e) {
    throw decodeTradeError(e);
  }
}
