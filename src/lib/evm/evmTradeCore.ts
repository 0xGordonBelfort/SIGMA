/**
 * Robinhood (EVM) trading, curve AND pool: the pure, hook-free half.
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
 * PHASE 2 (pool): once a market has graduated and migrated, `resolveVenue`
 * returns its SigmaPool and the same two flows run against the pool instead:
 * quoteSwapQuoteForToken / swapQuoteForToken for a buy, quoteSwapTokenForQuote
 * / approve-THE-POOL / swapTokenForQuote for a sell. Only native-ETH pools are
 * traded (every pool the shared curve deploys is one: SigmaBondingCurve
 * `_deployPool` calls factory.create, which passes quote = address(0)); an
 * ERC-20-quoted pool is refused with a sentence, never routed around.
 *
 * A simulation runs before every signature so a revert the chain would raise
 * (slippage, paused, Bagwork wall, not open) is a sentence before the user
 * signs, not a failed transaction after.
 *
 * A trade ends one of two ways: its receipt, or a sentence that says why it did
 * not happen. A send whose answer got lost is neither, so it is looked up on
 * chain until it is one of them (`landTrade`).
 *
 * ── INTEGER MATH ONLY ──
 * Slippage is converted to whole bps once and applied in bigint. A float
 * multiply on an 18-decimal amount loses precision past 2^53 and can round a
 * floor ABOVE the quote, which turns every trade into SlippageExceeded.
 */

import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  decodeErrorResult,
  decodeEventLog,
  encodeFunctionData,
  type Log,
  type PublicClient,
  type TransactionReceipt,
} from "viem";

import {
  ALL_TRADE_ERRORS_ABI,
  CURVE_TRADE_ABI,
  CURVE_TRADE_ABI_WITH_ERRORS,
  ERC20_TRADE_ABI,
  ERC20_TRADE_ABI_WITH_ERRORS,
  POOL_EVENTS_ABI,
  POOL_FACTORY_EVENTS_ABI,
  POOL_TRADE_ABI,
  POOL_TRADE_ABI_WITH_ERRORS,
} from "@/lib/evm/tradeAbi";
import { CURVE_TRADE_EVENT, POOL_SWAP_EVENT } from "@/lib/evm/poolEvents";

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
  /** Migrated into its SigmaPool (address = markets(token).pool). Tradable
   *  when `quoteAsset` is the zero address (native ETH) and `seeded`; an
   *  ERC-20-quoted or unseeded pool is refused by venueRefusal. */
  | { kind: "pool"; address: Address; quoteAsset: Address; seeded: boolean }
  /** Undeployed env, unknown market, not yet open (reason says when). */
  | { kind: "unavailable"; reason: string };

/** A trade that did not happen, as a sentence. */
export class EvmTradeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EvmTradeError";
    this.code = code;
  }
}

/**
 * A send nobody answered for: the transaction may be on chain or not.
 *
 * Not an ending, which is why it is no EvmTradeError and carries no sentence:
 * nobody is ever shown it. The chain knows, so `landTrade` goes and looks.
 */
export class NoAnswer extends Error {
  constructor() {
    super("the send got no answer");
    this.name = "NoAnswer";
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

/** A transaction that was broadcast. `another`: a second one may be out too
 *  (the wallet screen's Retry), so this hash is not the whole story. */
export interface SentTx {
  hash: Hex;
  another?: boolean;
}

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

/* ─────────────────────────── pool reads ─────────────────────────── */

/** A SigmaPool's live state. Raw integers only: wei and token base units. */
export interface PoolState {
  address: Address;
  /** The pool's token (must equal the market's). */
  token: Address;
  /** address(0) = native ETH; anything else is an ERC-20 quote. */
  quoteAsset: Address;
  seeded: boolean;
  /** Quote reserve, wei on a native pool. */
  reserveQuote: bigint;
  /** Token reserve, base units. */
  reserveToken: bigint;
}

/**
 * The pool's quote asset: address(0) for native ETH.
 *
 * ⚠️ THE TESTNET POOL PREDATES `quote()`. The SigmaPoolFactory live on 46630
 * (0xB4D08a34…) deploys the pre-quote-generic SigmaPool: its bytecode has
 * swapQuoteForToken(uint256,address,uint256), swapTokenForQuote(…,uint256),
 * both quotes, reserves and seeded(), but NOT quote(), priceScale(),
 * swapExactQuoteForToken or the factory's createWithQuote. That build is
 * native-ETH only by construction, so a pool whose quote() REVERTS (the
 * missing selector hits no function) is read as native. Only a revert counts:
 * a network failure still throws, so an unreachable RPC is never read as
 * "ETH pool". Immutable on the pool, so cached per address.
 */
const poolQuoteCache = new Map<string, Address>();
export async function readPoolQuoteAsset(client: PublicClient, pool: Address): Promise<Address> {
  const key = pool.toLowerCase();
  const hit = poolQuoteCache.get(key);
  if (hit) return hit;
  let q: Address;
  try {
    q = await client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName: "quote" });
  } catch (e) {
    const reverted =
      e instanceof BaseError &&
      e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError) !== null;
    if (!reverted) throw e;
    q = ZERO;
  }
  poolQuoteCache.set(key, q);
  return q;
}

export async function readPoolState(client: PublicClient, pool: Address): Promise<PoolState> {
  const read = <F extends "reserveQuote" | "reserveToken" | "seeded" | "token">(functionName: F) =>
    client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName });
  const [reserveQuote, reserveToken, seeded, quoteAsset, token] = await Promise.all([
    read("reserveQuote") as Promise<bigint>,
    read("reserveToken") as Promise<bigint>,
    read("seeded") as Promise<boolean>,
    readPoolQuoteAsset(client, pool),
    read("token") as Promise<Address>,
  ]);
  return { address: pool, token, quoteAsset, seeded, reserveQuote, reserveToken };
}

/** 1e18 fixed point, the pool's own price scale on a native pool. */
export const PRICE_SCALE = 10n ** 18n;

/**
 * Spot price as reserveQuote / reserveToken, scaled by 1e18 and floored:
 * wei per token base unit × 1e18 (the same number SigmaPool's
 * `_spotPriceX18` reports on ETH). For an 18-decimal token that is also wei
 * per WHOLE token. null when the pool is empty or unseeded: there is no price
 * to show, and none is invented.
 */
export function poolSpotPriceX18(state: Pick<PoolState, "reserveQuote" | "reserveToken" | "seeded">): bigint | null {
  if (!state.seeded || state.reserveToken === 0n || state.reserveQuote === 0n) return null;
  return (state.reserveQuote * PRICE_SCALE) / state.reserveToken;
}

/** Spot sizing on the pool: tokens worth `weiIn` at reserveToken/reserveQuote.
 *  For a USD-sized sell; the real proceeds come from quoteSwapTokenForQuote. */
export function tokensForWeiAtPoolSpot(state: Pick<PoolState, "reserveQuote" | "reserveToken">, weiIn: bigint): bigint {
  if (state.reserveQuote === 0n || weiIn <= 0n) return 0n;
  return (weiIn * state.reserveToken) / state.reserveQuote;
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
    // Migrated: the curve is closed for good and this pool is the venue. The
    // pool is the one the curve RECORDED (markets(token).pool, written by
    // _migrateInto for both migrate paths), never one found by a log search.
    const [quoteAsset, seeded] = await Promise.all([
      readPoolQuoteAsset(client, market.pool),
      client.readContract({ address: market.pool, abi: POOL_TRADE_ABI, functionName: "seeded" }),
    ]);
    return { kind: "pool", address: market.pool, quoteAsset, seeded };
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
      if (venue.quoteAsset.toLowerCase() !== ZERO) {
        // Not reachable from the shared curve (its pools are all native ETH);
        // refused rather than half-supported: the ticket sizes, balances and
        // prices everything in ETH, and an ERC-20 pool would need the quote
        // token's own balance, approval and price feed.
        return new EvmTradeError(
          "POOL_QUOTE_UNSUPPORTED",
          "This token's pool is priced in another token rather than ETH. Sigma's Robinhood ticket only trades ETH pools so far, so it can't be traded here."
        );
      }
      if (!venue.seeded) {
        return new EvmTradeError("NotSeeded", ERROR_COPY.NotSeeded);
      }
      return null;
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
  /** Pool only: the figure the pool checks the floor against, when it is
   *  below `weiOut` (a Gold pool's waived share). Absent = `weiOut`. */
  floorBase?: bigint;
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

/* ── pool quotes ── */

/** Tokens the buyer RECEIVES from the pool for `weiIn` (net of the 1.3% fee
 *  and any token transfer tax): what swapQuoteForToken holds the floor
 *  against. A pool has no snipe tax and no refund. */
export async function quotePoolBuy(client: PublicClient, pool: Address, weiIn: bigint): Promise<BuyQuote> {
  const [tokensOut, fee] = await client.readContract({
    address: pool,
    abi: POOL_TRADE_ABI,
    functionName: "quoteSwapQuoteForToken",
    args: [weiIn],
  });
  return { tokensOut, fee, snipeTax: 0n, refund: 0n };
}

/** SWAP_FEE_BPS / BPS_DENOMINATOR are constants on the pool; cached per pool. */
const poolFeeCache = new Map<string, { feeBps: bigint; denom: bigint }>();
async function readPoolFee(client: PublicClient, pool: Address): Promise<{ feeBps: bigint; denom: bigint }> {
  const key = pool.toLowerCase();
  const hit = poolFeeCache.get(key);
  if (hit) return hit;
  const [feeBps, denom] = await Promise.all([
    client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName: "SWAP_FEE_BPS" }),
    client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName: "BPS_DENOMINATOR" }),
  ]);
  const v = { feeBps: BigInt(feeBps), denom: BigInt(denom) };
  poolFeeCache.set(key, v);
  return v;
}

/**
 * Wei the seller receives from the pool for `tokensRaw`.
 *
 * `weiOut` is the quote's `out`: what lands, INCLUDING a Gold pool's waived
 * holders share inside the Golden Hour. But swapTokenForQuote checks
 * `minQuoteOut` against the net BEFORE that waiver is added (SigmaPool.sol
 * :690 vs :698), so a floor taken off `weiOut` could exceed what the pool
 * checks and refuse a fair trade. `floorBase` is that checked figure,
 * recovered exactly in integers: out + fee == gross on the view (the waiver
 * moves between them), and the swap's fee is ceil(gross × SWAP_FEE_BPS / BPS).
 */
export async function quotePoolSell(client: PublicClient, pool: Address, tokensRaw: bigint): Promise<SellQuote> {
  const [[out, fee], { feeBps, denom }] = await Promise.all([
    client.readContract({ address: pool, abi: POOL_TRADE_ABI, functionName: "quoteSwapTokenForQuote", args: [tokensRaw] }),
    readPoolFee(client, pool),
  ]);
  const gross = out + fee;
  const fullFee = (gross * feeBps + denom - 1n) / denom;
  const floorBase = gross > fullFee ? gross - fullFee : 0n;
  return { weiOut: out, fee, floorBase: floorBase < out ? floorBase : out };
}

/* ── venue dispatch: the hook quotes through these ── */

/** The address a quote is read from, or the venue's refusal. Quotes follow the
 *  SELL refusal (a buy pause does not stop a quote or a sale). */
function quotableVenue(venue: EvmVenue | null): Extract<EvmVenue, { kind: "curve" | "pool" }> {
  const refusal = venueRefusal(venue, "sell");
  if (refusal) throw refusal;
  return venue as Extract<EvmVenue, { kind: "curve" | "pool" }>;
}

export async function quoteBuyOnVenue(
  client: PublicClient,
  venue: EvmVenue | null,
  token: Address,
  weiIn: bigint,
  buyer: Address
): Promise<BuyQuote> {
  const v = quotableVenue(venue);
  return v.kind === "pool" ? quotePoolBuy(client, v.address, weiIn) : quoteBuy(client, v.address, token, weiIn, buyer);
}

export async function quoteSellOnVenue(
  client: PublicClient,
  venue: EvmVenue | null,
  token: Address,
  tokensRaw: bigint
): Promise<SellQuote> {
  const v = quotableVenue(venue);
  return v.kind === "pool" ? quotePoolSell(client, v.address, tokensRaw) : quoteSell(client, v.address, token, tokensRaw);
}

export async function tokensForWeiOnVenue(
  client: PublicClient,
  venue: EvmVenue | null,
  token: Address,
  weiIn: bigint
): Promise<bigint> {
  const v = quotableVenue(venue);
  if (v.kind === "pool") return tokensForWeiAtPoolSpot(await readPoolState(client, v.address), weiIn);
  return tokensForWei(client, v.address, token, weiIn);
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

/** A pool buy: native ETH in, `minTokensOut` held against what arrives. */
export function buildPoolBuy(pool: Address, weiIn: bigint, minTokensOut: bigint, deadlineSec: bigint): TxRequest {
  return {
    to: pool,
    data: encodeFunctionData({
      abi: POOL_TRADE_ABI,
      functionName: "swapQuoteForToken",
      args: [minTokensOut, ZERO, deadlineSec],
    }),
    value: weiIn,
  };
}

/** A pool sell. The POOL pulls the tokens (transferFrom), so it is the spender
 *  the approval must name. */
export function buildPoolSell(pool: Address, tokensRaw: bigint, minWeiOut: bigint, deadlineSec: bigint): TxRequest {
  return {
    to: pool,
    data: encodeFunctionData({
      abi: POOL_TRADE_ABI,
      functionName: "swapTokenForQuote",
      args: [tokensRaw, minWeiOut, ZERO, deadlineSec],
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
 * 249,510, an approve 46,054, a sell 154,055; on the migrated pool (phase 2,
 * same proof) a buy 210,696, an approve 46,042, a sell 107,771, so the curve
 * budgets cover the pool too. Budgeted at roughly 2x so a Gold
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
    "This token has left its bonding curve (it sold out or graduated), so the curve no longer trades it. It trades on its pool once the pool is live.",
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
  // SigmaPool (:134-158)
  NotSeeded: "This token's pool hasn't been funded yet, so it can't trade. Try again shortly.",
  ZeroAmount: "That trade is too small for the pool to fill. Try a larger amount.",
  QuoteDeliveryMismatch: "The pool received a different amount than was sent, so it refused the trade. Nothing was traded.",
  QuoteInvalid: "This pool's quote token isn't usable, so it can't trade. Nothing was traded.",
};

/** Decode revert data hex against the roster, or null. */
function decodeRevertData(data: string | undefined): string | null {
  if (!data || !/^0x[0-9a-fA-F]{8,}$/.test(data)) return null;
  try {
    return decodeErrorResult({ abi: ALL_TRADE_ERRORS_ABI, data: data as Hex }).errorName;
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
    return new EvmTradeError("NO_ANSWER", "The network didn't answer in time. Nothing was traded; try again.");
  }
  return new EvmTradeError("TRADE_FAILED", "The trade couldn't be completed. Nothing was traded; try again.");
}

/* ─────────────────────────── the send itself ─────────────────────────── */

/** What is known about a send beyond the error it threw. */
export interface SendFacts {
  /** Confirms on the wallet's own screen that came back without a hash
   *  (EvmSendReport.failed). 0 = the person never confirmed. Absent = one
   *  plain send with no screen in between. */
  failed?: number;
  /** Privy's server sends it and pays the gas. */
  sponsored?: boolean;
}

/** The node has this transaction, or one with its nonce: an earlier send of
 *  the same trade got there. */
const NODE_HAS_IT =
  /already known|already imported|\bknown transaction|nonce too low|nonce has already been used|replacement transaction|transaction underpriced/i;

/** The node read the transaction and turned it away. */
const NODE_REFUSED =
  /execution reverted|less than block base fee|higher than max fee|intrinsic gas too|exceeds block gas limit|transaction type not|rate limit|too many requests|exceeds defined limit/i;

/** HTTP answers that mean the request was turned away unread. Not 408 or 5xx:
 *  a gateway can say those after it passed the transaction on. */
const HTTP_REFUSED = new Set([400, 401, 402, 403, 404, 405, 413, 422, 429]);

interface ErrorLink {
  name?: unknown;
  message?: unknown;
  details?: unknown;
  status?: unknown;
  cause?: unknown;
}

/** An error and everything it was caused by, outermost first. */
function errorChain(err: unknown): ErrorLink[] {
  const chain: ErrorLink[] = [];
  let e = err;
  while (e && typeof e === "object" && chain.length < 8 && !chain.includes(e as ErrorLink)) {
    chain.push(e as ErrorLink);
    e = (e as ErrorLink).cause;
  }
  return chain;
}

/**
 * What a failed SEND means, which is a different question from why it failed.
 *
 * It is a refusal (an EvmTradeError) only when that is known: the person never
 * confirmed, or the node or its gateway answered this very send with a no.
 * Anything else may have landed all the same, and comes back as NoAnswer.
 *
 * Privy's screen has a Retry button and rejects with the LAST thing that
 * happened on it, so one confirm whose answer was lost can end as "The user
 * rejected the request". `failed` (its events, counted) is what tells the two
 * apart; with one failed confirm the error counts only if it is that send's
 * own answer, and with two nothing about the first is known.
 *
 * Sponsored, Privy's server does the sending and its client repeats a lost
 * request by itself, up to three times. "Insufficient funds" can then be the
 * second attempt speaking after the first one spent them, so only an answer
 * that rejects the caller outright is a refusal.
 */
export function decodeSendError(err: unknown, facts: SendFacts = {}): EvmTradeError | NoAnswer {
  if (err instanceof EvmTradeError || err instanceof NoAnswer) return err;
  const { failed, sponsored = false } = facts;

  const chain = errorChain(err);
  const text = chain.length ? chain.map((e) => `${e.message ?? ""} ${e.details ?? ""}`).join(" ") : String(err ?? "");
  // Privy gives this answer while its screen stays up with a Retry button on
  // it: a trade can still go out after we have been told it failed.
  if (/unable to connect to wallet/i.test(text)) return new NoAnswer();
  if (failed === 0) return decodeTradeError(err);
  if (failed !== undefined && failed > 1) return new NoAnswer();

  const known = decodeTradeError(err);
  if (known.code === "USER_REJECTED" || known.code === "WALLET_NOT_READY") return failed === undefined ? known : new NoAnswer();

  const refused = () => (known.code === "NO_ANSWER" ? decodeTradeError(null) : known);
  const status = chain.map((e) => e.status).find((s): s is number => typeof s === "number");
  if (sponsored) {
    return status === 401 || status === 403 || /cannot sponsor|sponsoring is only supported/i.test(text) ? refused() : new NoAnswer();
  }
  // Paid by the user: Privy only signs, and the send is the last step after it.
  if (chain.some((e) => e.name === "PrivyApiError") || /unable to sign transaction/i.test(text)) return refused();
  if (NODE_HAS_IT.test(text)) return new NoAnswer();
  if (failed === 1 && !/eth_send(?:Raw)?Transaction/.test(text)) return new NoAnswer();
  if (known.code !== "TRADE_FAILED" && known.code !== "NO_ANSWER") return known;
  if (NODE_REFUSED.test(text) || (status !== undefined && HTTP_REFUSED.has(status))) return refused();
  return new NoAnswer();
}

/** Send one transaction. It throws a refusal, or NoAnswer. */
async function sendOne(send: ExecuteContext["send"], tx: TxRequest): Promise<SentTx> {
  try {
    const sent = await send(tx);
    return typeof sent === "string" ? { hash: sent } : sent;
  } catch (e) {
    throw decodeSendError(e);
  }
}

/* ─────────────────────────── simulate / receipts ─────────────────────────── */

/** Dry-run a transaction from `account`; throws a decoded EvmTradeError on revert. */
export type SimKind = "curve" | "pool" | "erc20";

export async function simulateTx(client: PublicClient, account: Address, tx: TxRequest, kind: SimKind): Promise<void> {
  try {
    await client.call({ account, to: tx.to, data: tx.data, value: tx.value });
  } catch (e) {
    throw decodeTradeErrorWithAbi(e, kind);
  }
}

/** `client.call` reverts carry raw data; decode with the right roster first. */
function decodeTradeErrorWithAbi(e: unknown, kind: SimKind): EvmTradeError {
  if (e instanceof BaseError) {
    const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: string } | null;
    const data = withData?.data;
    if (data && /^0x[0-9a-fA-F]{8,}$/.test(data)) {
      try {
        const { errorName } = decodeErrorResult({
          abi:
            kind === "erc20"
              ? ERC20_TRADE_ABI_WITH_ERRORS
              : kind === "pool"
                ? POOL_TRADE_ABI_WITH_ERRORS
                : CURVE_TRADE_ABI_WITH_ERRORS,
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

/** Gas buffer over the estimate, as a fraction (12/10 = ×1.2). */
export const GAS_BUFFER_NUM = 12n;
export const GAS_BUFFER_DEN = 10n;

/**
 * Fixed gas added on top of the ×1.2 estimate: the writes an estimate can
 * leave out, measured on an anvil fork of 46630 (2026-11-14; the fork proof
 * pins every case below). On Nitro "pending" is the LATEST block, so the
 * estimate runs in the last trade's second — and on a quiet chain possibly in
 * a pool's own seed block, minutes old (chainDeadline then takes the device
 * clock, so the trade does not expire). What a mined trade can add:
 *   first cumulative write after seed/create (slot 0→nonzero)  +25.5k pool, +27.9k curve
 *   first 30-minute TWAP rotation (two slots 0→nonzero)         +49.5k pool
 *   the routine once-per-second cumulative write                 +8.4k
 *   the once-per-block reserve snapshot (_touch) — Nitro only,
 *   where block.number is the L1 block; anvil's pending block
 *   advances it, so the fork already counts this one             +8.0k
 * Measured worst cases at ×1.2 alone vs gas needed (needed runs ~4k above
 * gasUsed: the lock refund and the 63/64 rule):
 *   pool first rotation       limit 125,589  used 157,560  → out of gas
 *   pool first write + first rotation, 30 min after a seed-block estimate:
 *                             limit 228,189  used 260,160  → out of gas
 * With 80,000 on top both land with ≥ ~20k to spare on Nitro (after its
 * extra _touch skip); 60,000 left the rotation case ~14k and a pool SELL's
 * smaller ×1.2 cushion thinner still. It is a client-side gas LIMIT, not gas
 * policy: unused gas is never charged, and the wallet's gas reserve
 * (gasReserveWei) does not read it.
 */
export const TRADE_GAS_HEADROOM = 80_000n;

/**
 * The gas limit to SEND a trade with: eth_estimateGas against the PENDING
 * block, × 1.2, plus TRADE_GAS_HEADROOM (80k).
 *
 * ── WHY NOT THE WALLET'S OWN ESTIMATE ──
 * The curve and SigmaPool both make writes that run at most once per block or
 * per second (SigmaPool `_touch` :1288 snapshots two reserves on the first
 * mutating call of a block; `_twapAccumulate` :1302 writes the cumulative
 * price, its timestamp and the TWAP rotation once per second; the curve keeps
 * a per-timestamp observation the same way). An estimate taken in a
 * block/second that already made those writes leaves them out, and the mined
 * transaction — in a NEW block or second — makes them. On the fork that was
 * viem's 190,423 for a sellout buy that used ~212k: out of gas, after an
 * eth_call that passed, with the fee still paid. The send path passes this
 * figure explicitly so it never rests on how the wallet provider estimates.
 *
 * ── WHY "pending" × 1.2 IS NOT ENOUGH ON ITS OWN ──
 * On Robinhood's chain (Arbitrum Nitro) "pending" IS the latest block — same
 * timestamp, and block.number is the L1 block (~12 s) — so the estimate still
 * runs inside the last trade's second and block. The ROUTINE skipped writes
 * (~16.4k) fit inside 20%, but the FIRST ones do not: the first cumulative
 * write after a pool is seeded or a curve market is created fills a slot from
 * zero (+25.5k pool, +27.9k curve), and a pool's first 30-minute TWAP
 * rotation fills two (+49k). Main's CI hit the first of these on 2026-11-14
 * (run 43573229751: limit 125,589, needed 130,182 → out of gas). Hence the
 * fixed headroom on top; the fork proof pins these cases deterministically.
 *
 * A revert here is decoded like the simulation's (it IS one).
 */
export async function estimateTradeGas(client: PublicClient, from: Address, tx: TxRequest, kind: SimKind): Promise<bigint> {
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
  return (est * GAS_BUFFER_NUM + GAS_BUFFER_DEN - 1n) / GAS_BUFFER_DEN + TRADE_GAS_HEADROOM;
}

const reverted = () =>
  new EvmTradeError(
    "TX_REVERTED",
    "The transaction was included but reverted on chain, so nothing was traded. Only the network fee was spent."
  );

/** Wait for a transaction's receipt. Throws EvmTradeError if it reverted, and
 *  NoAnswer if no receipt could be read in time. */
export async function waitForTrade(
  client: PublicClient,
  hash: Hex,
  opts: { timeoutMs?: number } = {}
): Promise<TransactionReceipt> {
  let receipt: TransactionReceipt;
  try {
    receipt = await client.waitForTransactionReceipt({ hash, timeout: opts.timeoutMs ?? 90_000 });
  } catch {
    throw new NoAnswer();
  }
  // Where another one took its place, viem hands over the receipt of that one.
  if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) throw new NoAnswer();
  if (receipt.status !== "success") throw reverted();
  return receipt;
}

/* ─────────────────────────── finding a trade on chain ─────────────────────────── */

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** One trade that is about to be sent, as the chain will show it. */
interface TradeToLand {
  venue: Extract<EvmVenue, { kind: "curve" | "pool" }>;
  isBuy: boolean;
  tx: TxRequest;
  /** The chain's last block before the send: the trade can only be after it. */
  since: bigint;
  /** The trade's own deadline. The contract refuses it in any later block. */
  until: bigint;
  /** What is left of it, by the chain's own clock, and when that was read
   *  (Date.now). On a quiet chain no new block comes to show the time, so it is
   *  the time that has PASSED since then that counts. What the device's clock
   *  is set to does not matter. */
  leftMs: number;
  readAt: number;
}

/** Passed on top of `leftMs` before a quiet chain counts as past a deadline. */
const QUIET_CHAIN_MARGIN_MS = 20_000;

/** The last things read before a trade is built: its deadline, and where the
 *  chain is. */
async function beforeSend(ctx: ExecuteContext): Promise<Pick<TradeToLand, "since" | "until" | "leftMs" | "readAt">> {
  const readAt = Date.now();
  const [until, head] = await Promise.all([chainDeadline(ctx.client, ctx.nowSec), ctx.client.getBlock({ blockTag: "latest" })]);
  return { until, since: head.number, leftMs: Number(until - head.timestamp) * 1000, readAt };
}

/** This wallet's trades at the venue in this direction, after `since` and up to
 *  `upTo`: the curve's and the pool's own records, which name the trader. */
async function walletTrades(ctx: ExecuteContext, t: TradeToLand, upTo: bigint): Promise<Hex[]> {
  if (upTo <= t.since) return [];
  const range = { address: t.venue.address, fromBlock: t.since + 1n, toBlock: upTo, strict: true } as const;
  if (t.venue.kind === "curve") {
    const logs = await ctx.client.getLogs({ ...range, event: CURVE_TRADE_EVENT, args: { token: ctx.token, trader: ctx.account } });
    return logs.filter((l) => l.args.isBuy === t.isBuy).map((l) => l.transactionHash);
  }
  const logs = await ctx.client.getLogs({ ...range, event: POOL_SWAP_EVENT, args: { trader: ctx.account } });
  return logs.filter((l) => l.args.quoteIn === t.isBuy).map((l) => l.transactionHash);
}

/**
 * What became of a trade whose send got no answer: its receipt, or null once it
 * can no longer happen.
 *
 * Both answers are the chain's. A trade that happened left a record under the
 * wallet's address, and it is this one if that transaction carries this trade's
 * own call data (which holds its deadline and its floor, so no other trade has
 * the same; a sponsor's transaction wraps the same bytes). A trade that is not
 * there when the chain is past its deadline never will be: the contract refuses
 * it from then on. Most are found within a second or two; the wait to say no is
 * the deadline's, two minutes at most.
 *
 * The chain not answering says nothing about the trade, so it is asked again
 * for as long as that takes.
 */
async function findTrade(ctx: ExecuteContext, t: TradeToLand, hash?: Hex): Promise<TransactionReceipt | null> {
  const { client } = ctx;
  const call = t.tx.data.slice(2).toLowerCase();
  let over = 0;
  for (let turn = 0; ; turn++) {
    if (turn > 0) await pause(turn < 20 ? 1_000 : 2_000);
    try {
      if (hash) {
        const receipt = await client.getTransactionReceipt({ hash }).catch(() => null);
        if (receipt?.status === "success") return receipt;
        if (receipt) throw reverted();
      }
      const head = await client.getBlock({ blockTag: "latest" });
      const late =
        head.timestamp > t.until ||
        // A fork runs on its own clock (nowSec): time passing here means nothing.
        (ctx.nowSec === undefined && Date.now() - t.readAt > t.leftMs + QUIET_CHAIN_MARGIN_MS);
      for (const found of await walletTrades(ctx, t, head.number)) {
        const { input } = await client.getTransaction({ hash: found });
        // A sponsor may pack its transaction so the call cannot be read in it.
        // The wallet did trade here in this window, so that is not a no.
        if (input.toLowerCase().includes(call) || (late && ctx.sponsored)) {
          return await client.getTransactionReceipt({ hash: found });
        }
      }
      // Read twice: nodes behind one address are not always at the same block.
      if (late && ++over >= 2) return null;
    } catch (e) {
      if (e instanceof EvmTradeError) throw e;
    }
  }
}

/** Send a trade and come back with its receipt, or with the reason there is
 *  none and never will be. */
async function landTrade(ctx: ExecuteContext, t: TradeToLand): Promise<TransactionReceipt> {
  let sent: SentTx | null = null;
  try {
    sent = await sendOne(ctx.send, t.tx);
    return await waitForTrade(ctx.client, sent.hash);
  } catch (e) {
    // With a second send out too, one that reverted is not the whole story.
    if (!(e instanceof NoAnswer) && !sent?.another) throw e;
  }
  const receipt = await findTrade(ctx, t, sent?.another ? undefined : sent?.hash);
  if (receipt) return receipt;
  throw new EvmTradeError("NOT_LANDED", "The network didn't take the trade in time. Nothing was traded; try again.");
}

/** Approve exactly `amount`. An approval trades nothing, and the token itself
 *  says whether it went through, so a lost answer is settled by asking it. */
async function landApproval(ctx: ExecuteContext, spender: Address, amount: bigint): Promise<Hex | null> {
  const approve = buildApprove(ctx.token, spender, amount);
  await simulateTx(ctx.client, ctx.account, approve, "erc20");
  let hash: Hex | null = null;
  try {
    hash = (await sendOne(ctx.send, approve)).hash;
    await waitForTrade(ctx.client, hash);
    return hash;
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
  }
  for (let turn = 0; turn < 30; turn++) {
    if (!(await needsApproval(ctx.client, ctx.token, ctx.account, spender, amount).catch(() => true))) return hash;
    await pause(1_000);
  }
  throw new EvmTradeError("NO_ANSWER", "The network didn't answer in time. Nothing was sold; try again.");
}

/* ─────────────────────────── orchestration ─────────────────────────── */

export interface ExecuteContext {
  client: PublicClient;
  curve: Address | null;
  token: Address;
  account: Address;
  /** A `SendTx`, or one that can also say a second send may be out. */
  send: (tx: TxRequest) => Promise<Hex | SentTx>;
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
  /** Where it traded: "curve" or "pool" (additive). */
  venueKind: "curve" | "pool";
  /** The contract the trade was sent to (curve or pool). */
  venueAddress: Address;
}

export async function executeBuy(ctx: ExecuteContext, weiIn: bigint, slippagePct: number): Promise<BuyResult> {
  const { client, token, account } = ctx;
  if (weiIn <= 0n) throw new EvmTradeError("TRADE_TOO_SMALL", "Enter an amount to buy.");
  try {
    // Always re-resolved against the chain: a venue the UI cached before a
    // migration must not send a curve buy to a closed curve (or vice versa).
    const venue = await resolveVenue(client, ctx.curve, token);
    const refusal = venueRefusal(venue, "buy");
    if (refusal) throw refusal;
    const v = venue as Extract<EvmVenue, { kind: "curve" | "pool" }>;
    const target = v.address;

    const [balance, reserve, minBuy] = await Promise.all([
      client.getBalance({ address: account }),
      gasReserveWei(client, { sponsored: ctx.sponsored }),
      // The pool has no minimum buy (only ZeroAmount, decoded below).
      v.kind === "curve" ? readMinBuyQuote(client, target) : Promise.resolve(0n),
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
    const quote = v.kind === "pool" ? await quotePoolBuy(client, target, weiIn) : await quoteBuy(client, target, token, weiIn, account);
    if (quote.tokensOut === 0n) {
      throw v.kind === "pool"
        ? new EvmTradeError("ZeroAmount", ERROR_COPY.ZeroAmount)
        : new EvmTradeError("InsufficientCurveTokens", ERROR_COPY.InsufficientCurveTokens);
    }
    const floor = minOut(quote.tokensOut, slippagePct);
    const start = await beforeSend(ctx);
    const tx = v.kind === "pool" ? buildPoolBuy(target, weiIn, floor, start.until) : buildBuy(target, token, weiIn, floor, start.until);
    await simulateTx(client, account, tx, v.kind);
    const receipt = await landTrade(ctx, { venue: v, isBuy: true, tx, ...start });
    return { hash: receipt.transactionHash, quote, minTokensOut: floor, receipt, venueKind: v.kind, venueAddress: target };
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
  /** Where it traded: "curve" or "pool" (additive). */
  venueKind: "curve" | "pool";
  /** The contract the trade was sent to, and the approval's spender. */
  venueAddress: Address;
}

export async function executeSell(ctx: ExecuteContext, tokensRaw: bigint, slippagePct: number): Promise<SellResult> {
  const { client, token, account } = ctx;
  if (tokensRaw <= 0n) throw new EvmTradeError("TRADE_TOO_SMALL", "Enter an amount to sell.");
  try {
    const venue = await resolveVenue(client, ctx.curve, token);
    const refusal = venueRefusal(venue, "sell");
    if (refusal) throw refusal;
    const v = venue as Extract<EvmVenue, { kind: "curve" | "pool" }>;
    // The spender is the contract that pulls the tokens: the curve on the
    // curve, the POOL on the pool (swapTokenForQuote's transferFrom).
    const target = v.address;

    const held = await readTokenBalance(client, token, account);
    if (tokensRaw > held) throw new EvmTradeError("ERC20InsufficientBalance", ERROR_COPY.ERC20InsufficientBalance);
    const quote = v.kind === "pool" ? await quotePoolSell(client, target, tokensRaw) : await quoteSell(client, target, token, tokensRaw);
    if (quote.weiOut === 0n) {
      throw v.kind === "pool"
        ? new EvmTradeError("ZeroAmount", ERROR_COPY.ZeroAmount)
        : new EvmTradeError("TradeTooSmall", ERROR_COPY.TradeTooSmall);
    }
    const floor = minOut(quote.floorBase ?? quote.weiOut, slippagePct);

    let approveHash: Hex | null = null;
    if (await needsApproval(client, token, account, target, tokensRaw)) {
      approveHash = await landApproval(ctx, target, tokensRaw);
    }

    // The deadline is taken AFTER the approve landed (a fresh block read), so a
    // slow approval does not eat the sell's 120 s.
    const start = await beforeSend(ctx);
    const tx = v.kind === "pool" ? buildPoolSell(target, tokensRaw, floor, start.until) : buildSell(target, token, tokensRaw, floor, start.until);
    await simulateTx(client, account, tx, v.kind);
    const receipt = await landTrade(ctx, { venue: v, isBuy: false, tx, ...start });
    return { hash: receipt.transactionHash, approveHash, quote, minWeiOut: floor, receipt, venueKind: v.kind, venueAddress: target };
  } catch (e) {
    throw decodeTradeError(e);
  }
}

/* ─────────────────────────── pool events (indexing) ─────────────────────────── */

export interface PoolCreatedEvent {
  pool: Address;
  token: Address;
  launchpad: Address;
  factory: Address;
  blockNumber: bigint | null;
  transactionHash: Hex | null;
}

export interface PoolSwapEvent {
  /** The emitting pool: the token is the pool's (Swap has no token field). */
  pool: Address;
  trader: Address;
  /** true = a buy (ETH in, tokens out); false = a sell. */
  quoteIn: boolean;
  /** Buy: wei charged net of a waived Gold leg. Sell: tokens the pool received. */
  amountIn: bigint;
  /** Buy: tokens sent (before a token transfer tax). Sell: wei paid. */
  amountOut: bigint;
  fee: bigint;
  blockNumber: bigint | null;
  transactionHash: Hex | null;
  logIndex: number | null;
}

const sameAddr = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/** PoolCreated logs from `factory` among `logs` (a receipt's, or getLogs'). */
export function decodePoolCreatedLogs(logs: readonly Log[], factory: Address): PoolCreatedEvent[] {
  const out: PoolCreatedEvent[] = [];
  for (const log of logs) {
    if (!sameAddr(log.address, factory)) continue;
    try {
      const ev = decodeEventLog({ abi: POOL_FACTORY_EVENTS_ABI, data: log.data, topics: log.topics });
      if (ev.eventName !== "PoolCreated") continue;
      out.push({
        pool: ev.args.pool,
        token: ev.args.token,
        launchpad: ev.args.launchpad,
        factory,
        blockNumber: log.blockNumber ?? null,
        transactionHash: log.transactionHash ?? null,
      });
    } catch {
      /* not a PoolCreated */
    }
  }
  return out;
}

/** Swap logs emitted by `pool` among `logs`. Logs from any other address are
 *  ignored: a Swap is only this token's if THIS pool emitted it. */
export function decodePoolSwapLogs(logs: readonly Log[], pool: Address): PoolSwapEvent[] {
  const out: PoolSwapEvent[] = [];
  for (const log of logs) {
    if (!sameAddr(log.address, pool)) continue;
    try {
      const ev = decodeEventLog({ abi: POOL_EVENTS_ABI, data: log.data, topics: log.topics });
      if (ev.eventName !== "Swap") continue;
      out.push({
        pool,
        trader: ev.args.trader,
        quoteIn: ev.args.quoteIn,
        amountIn: ev.args.amountIn,
        amountOut: ev.args.amountOut,
        fee: ev.args.fee,
        blockNumber: log.blockNumber ?? null,
        transactionHash: log.transactionHash ?? null,
        logIndex: log.logIndex ?? null,
      });
    } catch {
      /* Seeded or another pool event */
    }
  }
  return out;
}

// No RPC log readers here. Ranged PoolCreated / Swap reads live in
// src/lib/evm/poolEvents.ts (`scanPoolCreated`, `scanSwaps`): chunked under the
// RPC's 10M-block span cap and filtered on the LAUNCHPAD topic as well as the
// token (the factory is permissionless). An unchunked, launchpad-blind copy
// here would be the first thing a new src/ caller reached for. The decoders
// above only read logs the caller already has (a receipt's).
