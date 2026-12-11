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

import type { SigmaChain } from "@/lib/wallets/chains";
import type { FeeLegRecord, FeeLegRequest } from "@/lib/execution/feeLeg";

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
  estLatencyMs: number;
  expiresAt: Date;
  /** Opaque provider payload carried to build(). Never interpreted elsewhere. */
  payload: unknown;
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
   *
   * ⚠️ THE ROUTE'S SPEND ONLY — NEVER SIGMA'S FEE LEG. When `feeLeg` below is
   * "embedded", the same bytes also move the fee to the treasury. The lock
   * already reserves the fee ON TOP of this figure (settlement.ts
   * reservedMicroUsd), and settle books THIS figure to EXTERNAL_WORLD — plus
   * the fee, for a row whose leg was embedded (releaseLegsFor), because that
   * fee left custody too. Folding the leg in here would reserve it twice and
   * book it out of custody twice.
   */
  actualInRaw: bigint;
  /**
   * Solana: the last block height at which these bytes can still land.
   * Gates releasing the lock — see CrossChainIntent.lastValidBlockHeight.
   */
  lastValidBlockHeight: bigint | null;
  /**
   * What the build did with a requested fee leg (feeLeg.ts): "embedded" means
   * these exact bytes carry the fee's TransferChecked to the treasury, so
   * landing them collects the fee; "booked" says why they do not. Absent or
   * null when no leg was requested — the case for every caller that passes no
   * BuildOptions, whose bytes are unchanged.
   */
  feeLeg?: FeeLegRecord | null;
};

/** Per-build options. Absent means "build exactly as before this existed". */
export type BuildOptions = {
  /** Collect Sigma's fee inside the same transaction (feeLeg.ts). */
  feeLeg?: FeeLegRequest | null;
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
  /** A provider whose bytes cannot carry a paired instruction may ignore
   *  `opts`; it then returns no `feeLeg`, and the caller books the fee. */
  build(intent: TradeIntent, quote: RouteQuote, opts?: BuildOptions): Promise<BuiltRoute>;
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
