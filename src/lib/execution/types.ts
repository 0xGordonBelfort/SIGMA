// Execution layer — the chain-agnostic intent vocabulary.
//
// ── ALL FOUR CHAINS ARE PEERS ──
// Solana, Base, BNB Chain and Robinhood Chain are equal destinations. Nothing
// in these types privileges one, and no provider may hardcode a chain list —
// support is asked for per (from, to) pair via RouteProvider.supports().
//
// The ONE asymmetry is deliberate and lives outside these types: a same-chain
// Solana trade is dispatched to the EXISTING Sigma DEX and never becomes a
// cross-chain intent at all. See router.ts's dispatch note.
//
// Money: raw token units are BigInt in the token's own decimals. USD values are
// integer micro-USD BigInt. The two are never mixed, and neither is ever a
// JS number.

import type { FeeLegRequest, FeeOutcome } from "@/lib/execution/feeLeg";
import type { SigmaChain } from "@/lib/wallets/chains";

/** One side of a trade. */
export type Asset = {
  chain: SigmaChain;
  /** EVM contract address (lowercase) or Solana mint. */
  token: string;
  decimals: number;
};

export type TradeIntent = {
  userId: string;
  /** What the user is spending. Today always the chain's stablecoin. */
  sell: Asset & { amountRaw: bigint };
  /** What they want. Any token on any supported chain. */
  buy: Asset;
  /** Server-side slippage budget. The client may request, never dictate. */
  slippageBps: number;
  /** Destination recipient — the user's own wallet on `buy.chain`. */
  recipient: string;
  /** Sender on the source chain — the user's own wallet on `sell.chain`. */
  sender: string;
  /**
   * One Solana coin against the user's dollars there, and that coin has no
   * market on Sigma. Only the server sets it, and only after having looked
   * (solana/outsideCoin.ts): without it a same-chain Solana trade belongs to
   * Sigma's own curve and pools, whatever the coin.
   */
  outsideCoin?: true;
  /**
   * Sigma's fee on an order that is paid for on another network than Solana: the rail takes
   * it out of what the order brings, for `to`, and only if the order goes through.
   */
  railFee?: { to: string; bps: number };
  /** So much of the buying network's own coin comes along, in micro-USD: what the wallet
   *  pays that network with when it sells again. */
  topUpMicroUsd?: bigint;
};

export type ProviderId = "DEBRIDGE_DLN" | "RELAY" | "LIFI" | "SIGMA_SOLANA";

/** A priced route. Amounts are comparable ACROSS providers — see `netMicroUsd`. */
export type RouteQuote = {
  provider: ProviderId;
  /** Raw units of `buy` the route expects to deliver. */
  estimatedOutRaw: bigint;
  /**
   * The comparable score, in micro-USD: value delivered MINUS every cost the
   * user bears, including any the provider folded into the input rather than
   * the output.
   *
   * ── WHY THIS IS NOT JUST estimatedOut ──
   * Providers disagree about where fees land. deBridge with
   * `prependOperatingExpenses=true` INCREASES the input amount to cover
   * expenses (verified live: asking to sell 100.000000 USDC produced a quote
   * whose srcChainTokenIn.amount was 101.016892), while others deduct from the
   * output. Comparing raw outputs across those two conventions silently favours
   * whichever provider hides its fee on the input side. `netMicroUsd` is always
   * (value out) − (total actually spent), so the comparison is honest.
   */
  netMicroUsd: bigint;
  /** Total cost the user bears, micro-USD. For display, not for scoring. */
  feesMicroUsd: bigint;
  /** What the user must actually part with, raw units of `sell`. */
  requiredInRaw: bigint;
  /**
   * The destination token's TRUE decimals, as reported by the rail.
   *
   * Never trust a client-supplied value here. min-out is NOT computed from it
   * — minReceiveRaw is raw units (estimatedOutRaw minus the slippage bps) in
   * both rails. What this governs is every figure a human reads: the quote
   * panel divides estimatedOutRaw and minReceiveRaw by 10**buyDecimals, and
   * the same number is persisted as Intent.buyDecimals and served by
   * /api/intents/[id]. A caller's guess accepted here therefore shows the user
   * a number the rail never agreed to. Both rails refuse the quote rather than
   * fall back (relay.ts, debridge.ts).
   */
  buyDecimals: number;
  /** USD value of what is delivered, micro-USD. Rail-priced. */
  outUsdMicro: bigint;
  /** USD value of what is spent, micro-USD. Rail-priced. */
  inUsdMicro: bigint;
  /**
   * How much value the round trip costs, in basis points of the input.
   *
   * For a stablecoin destination this is just fees. For a volatile or thin
   * token it also contains price impact, which is the number that actually
   * hurts — surfaced so the UI can warn before the user commits.
   */
  costBps: number;
  /** What the rail takes of it for Sigma, micro-USD (TradeIntent.railFee). */
  railFeeMicroUsd?: bigint;
  /**
   * The slippage the rail will write into the transaction when it wants less
   * than the order allows. The least the user can receive follows from this
   * one, never from the order's own ceiling.
   */
  slippageBps?: number;
  /**
   * What the sender has in SOL, and the least it takes to go this way. Null: it
   * takes none, the rail pays the network for this order. Left out by a rail that
   * has not looked.
   */
  sol?: { have: bigint; need: bigint } | null;
  estLatencyMs: number;
  expiresAt: Date;
  /** Opaque provider payload carried to build(). Never interpreted elsewhere. */
  payload: unknown;
};

/** One transaction that a wallet on an EVM network is asked to sign. */
export type EvmCall = {
  to: `0x${string}`;
  data: `0x${string}`;
  /** Wei of the network's own coin, as an integer string. */
  value: string;
  chainId: number;
  /** What it takes at the most, as the rail reckons it. An order can't be tried out before the
   *  permission ahead of it is on chain. */
  gas?: string;
};

/** A built, ready-to-sign transaction for the source chain. */
export type BuiltRoute = {
  provider: ProviderId;
  /**
   * 0x-prefixed HEX. Solana: a serialized VersionedTransaction. EVM: the tx
   * calldata.
   *
   * This said "base64" and was wrong about every consumer in this repo — the
   * quote route, the submit route and the client all decode hex. relay.ts
   * followed the docstring instead of the pipeline and emitted base64, which
   * both decoders mangled silently. The contract is hex; the doc now matches.
   */
  kind: "solana-tx" | "evm-tx";
  payload: string;
  /** EVM: everything that is signed for it, in this order. The last one is the order. */
  calls?: EvmCall[];
  providerOrderId: string | null;
  /** Floor enforced ON CHAIN, not merely advertised. */
  minReceiveRaw: bigint;
  /**
   * What the BUILT transaction actually spends, raw units of `sell`.
   *
   * NOT the same as RouteQuote.requiredInRaw. That came from an earlier,
   * separate `quote` call; this comes from the `create-tx` response that
   * produced the bytes the user will sign. With deBridge's
   * `prependOperatingExpenses=true` the two can differ if gas moves between
   * the calls — and the ledger must lock and settle what is actually SPENT,
   * or custody drifts by the delta on every trade.
   */
  actualInRaw: bigint;
  /**
   * Solana: the last block height at which these bytes can still land.
   * Gates releasing the lock — see CrossChainIntent.lastValidBlockHeight.
   */
  lastValidBlockHeight: bigint | null;
  /** What became of the fee it was asked to take along. Left out by a rail whose
   *  bytes nothing can be added to. */
  fee?: FeeOutcome | null;
};

export type BuildOptions = {
  /** Sigma's fee, to be paid by the same transaction (feeLeg.ts). */
  fee?: FeeLegRequest;
};

export type IntentStatus = {
  state:
    | "BRIDGE_PENDING"
    | "DEST_PENDING"
    | "FILLED"
    | "PARTIAL"
    | "REFUNDED"
    | "FAILED";
  destTxId?: string | null;
  /** Where the rail names more than one. */
  destTxIds?: string[];
  filledRaw?: bigint | null;
  /** Set when PARTIAL: what the user holds and where. */
  stranded?: { chain: SigmaChain; token: string; raw: bigint } | null;
  raw?: unknown;
};

/**
 * A cross-chain rail.
 *
 * Providers are asked what they support rather than declaring a chain list, so
 * adding a chain is a data change. `supports` must be cheap and synchronous —
 * the router calls it before spending a network round trip on a quote.
 */
export interface RouteProvider {
  readonly id: ProviderId;
  supports(from: SigmaChain, to: SigmaChain): boolean;
  quote(intent: TradeIntent): Promise<RouteQuote | null>;
  build(intent: TradeIntent, quote: RouteQuote, options?: BuildOptions): Promise<BuiltRoute>;
  status(providerOrderId: string, sourceTxId: string): Promise<IntentStatus>;
}

/**
 * Thrown by a provider's quote() when the rail ANSWERED and has no route for
 * this pair at this size — an unsupported token, no liquidity, an amount it
 * will not fill. That is an answer, not an outage: the router records it in
 * `considered` WITHOUT counting it toward the provider's circuit breaker.
 *
 * Why it matters: a board of tokenized stocks has some illiquid names, and
 * every "no route" used to come back as `null`, which the breaker counts as a
 * failure. Five of those in one process opened the breaker and took the rail
 * down for EVERY pair — cross-chain buys included — for 60 seconds.
 */
export class NoRouteError extends Error {
  constructor(readonly railMessage: string) {
    super(`no route: ${railMessage}`);
    this.name = "NoRouteError";
  }
}

/** Thrown when a provider hands back something we will not sign. */
export class UnsafeRouteError extends Error {
  constructor(message: string) {
    super(`unsafe route: ${message}`);
    this.name = "UnsafeRouteError";
  }
}

/**
 * Thrown by a provider's build() when the sender's on-chain sell-token balance
 * cannot cover the order. Not an unsafe route: the bytes are fine, the wallet
 * is short. The quote route maps it to INSUFFICIENT_CUSTODY_ON_CHAIN.
 */
export class InsufficientSellBalanceError extends Error {
  constructor(
    readonly haveRaw: bigint,
    readonly needRaw: bigint
  ) {
    super(`sender holds ${haveRaw} of the sell token, the order needs ${needRaw}`);
    this.name = "InsufficientSellBalanceError";
  }
}

/**
 * Thrown by a provider's build() when a chain read its safety check depends on
 * (RPC account read, simulation call) could not be made. Transient; the quote
 * route maps it to a 503 CUSTODY_PREFLIGHT_UNAVAILABLE.
 */
export class RoutePreflightUnavailableError extends Error {
  constructor(message: string) {
    super(`route preflight unavailable: ${message}`);
    this.name = "RoutePreflightUnavailableError";
  }
}
