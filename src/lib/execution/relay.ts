// Relay Protocol (Uneven Labs) as a cross-chain route provider.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY A SECOND RAIL, MEASURED RATHER THAN ASSUMED
// ══════════════════════════════════════════════════════════════════════════
// deBridge DLN charges a FIXED native-token protocol fee per order. That fee
// does not shrink with the trade, so it dominates small ones. Measured live on
// the route this app actually executes — Solana USDC to Base USDC:
//
//     size     deBridge DLN            Relay            ratio
//     $2       (below our minimum)     $0.0214  1.07%
//     $5       $1.0781  17.75%         $0.0221  0.44%     40x
//     $25      $1.0938   4.20%         $0.0266  0.11%     39x
//     $100     $1.1538   1.14%         $0.0435  0.04%     26x
//     $500     $1.4738   0.29%         $0.1335  0.03%     11x
//
// Relay is an escrow-and-solver intent system: the user's funds sit in on-chain
// escrow on the origin chain and a solver fronts destination liquidity, so
// there is no lock-and-mint message and no fixed per-message protocol charge.
// Quoted settlement was 3 seconds.
//
// This does NOT delete the deBridge provider. The router scores every eligible
// provider by netMicroUsd and picks the best, with a per-provider circuit
// breaker; keeping both means an outage or a repricing on either rail degrades
// to the other instead of taking cross-chain buys down. Relay should simply
// win on price nearly always.
//
// ── SIGMA'S FEE ──
// An order that is paid for on Solana carries the fee in its own transaction
// (feeLeg.ts). One that is paid for on another network can't. There Relay takes it
// out of the order for us (its "app fee", TradeIntent.railFee), and only if the order
// goes through. It is ours from then on, in dollars, and waits at Relay until the
// wallet it was named for asks for it.

import {
  AddressLookupTableAccount,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { readJupiterRouteArgs } from "@/lib/execution/solana/jupiterRoute";
import { withFee, type FeeLeg } from "@/lib/execution/feeLeg";
import { assertSpendBounded } from "@/lib/execution/solana/spendBound";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuildOptions,
  type BuiltRoute,
  type EvmCall,
  type IntentStatus,
  type RouteProvider,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";

const RELAY_API = "https://api.relay.link";

/**
 * Where an offer is asked for, and with which key.
 *
 * Relay closes its older doors on 23 February 2027. Until then they answer without a key
 * too, but turn away whoever asks more than about five times in ten minutes, and for Relay
 * that is everybody who trades here together. With RELAY_API_KEY it is the new one. The
 * older one stands behind it for an answer in a form that isn't known here, and the one
 * without a key behind both, for a key that is refused.
 */
function doors(): { path: string; key?: string }[] {
  const key = process.env.RELAY_API_KEY;
  return [...(key ? [{ path: "/quote/v3", key }, { path: "/quote/v2", key }] : []), { path: "/quote" }];
}

/** Relay's own contracts, the same on every EVM network it serves (read from its answers on
 *  Base, BNB, Ethereum, HyperEVM and Robinhood, 2027-01-01). Only these may be given a coin. */
const RELAY_CONTRACTS = new Set([
  "0x5567954cd026cebfe486062cb75848e0f1c12e58",
  "0xccc88a9d1b4ed6b0eaba998850414b24f1c315be",
  "0x0729e2a4716d9f7dd17858d5d504426d228697f7",
  "0xb92fe925dc43a0ecde6c8b1a2709c170ec4fff4f",
  "0x4cd00e387622c35bddb9b4c962c136462338bc31",
]);

/** Legacy SPL-Token and Token-2022 program ids — the sell mint is owned by one.
 *
 *  ⚠️ FROM THE LIBRARY, NEVER TYPED. Two of these three were hand-typed literals
 *  that were WRONG (da4ef431): an "ATokenGPvbd…b6hRvQoHN5…" and a
 *  "TokenzQd…VvEQ3cB8…" lookalike (scripts/verify-stock-spot-buy.ts §4 pins
 *  them out). Both are valid 32-byte
 *  keys, so nothing threw — the ATA below was simply derived under a program
 *  that does not exist, read as an empty account, and EVERY Relay build from
 *  Solana was refused as INSUFFICIENT_CUSTODY_ON_CHAIN ("that wallet holds
 *  $0.00"). The canonical ids are ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL
 *  and TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb, which is what Relay's own
 *  instructions name. */
const SPL_TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID;
const TOKEN_2022_PROGRAM = TOKEN_2022_PROGRAM_ID;
const ASSOCIATED_TOKEN_PROGRAM = ASSOCIATED_TOKEN_PROGRAM_ID;

const JUPITER_V6_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
/** Jupiter v6 `route` — the ONLY Jupiter instruction a same-chain build may
 *  carry. Every one of the 194 measured routes used it (exact-in); the
 *  exact-out and token-ledger variants decide their spend at execution time,
 *  which a build-time simulation cannot bound. */
const JUPITER_ROUTE_DISCRIMINATOR = "e517cb977ae3ad2a";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/**
 * Same-chain swaps only: refuse any top-level instruction outside the shape
 * Relay actually builds for a Solana swap.
 *
 * MEASURED, not assumed: across 194 live same-chain quotes (65 stocks, two
 * sizes, 2026-11-24) every transaction was exactly — Associated Token
 * Create / CreateIdempotent, an SPL Token Transfer (Relay's fee, from the
 * user's USDC), a Jupiter v6 `route`, a System Transfer (0 lamports) and a
 * Memo carrying the request id. Anything else — an Approve that would hand a
 * delegate the user's tokens, a SetAuthority, an unknown program, a Jupiter
 * variant whose spend is set at execution time — is refused before the user
 * is asked to sign. Refusing is the safe direction: the cost is a
 * ROUTE_REFUSED on a route Relay reshaped, never a signature over bytes
 * nobody inspected.
 *
 * The route's own arguments are checked too, because they are what the chain
 * enforces after the simulation is long gone: `route` ends in a fixed tail —
 * in_amount u64, quoted_out_amount u64, slippage_bps u16, platform_fee_bps u8
 * — and the tail must not take a platform fee, must not widen the slippage
 * past the order's, must not spend more than the order, and must not quote an
 * output below the order's own floor (a quoted_out of 1 would make the
 * on-chain minimum worthless).
 */
function assertSameChainSwapShape(
  instructions: TransactionInstruction[],
  intent: TradeIntent,
  floorOutRaw: bigint
): void {
  for (const ix of instructions) {
    const program = ix.programId.toBase58();
    const op = ix.data.length > 0 ? ix.data[0] : null;
    if (program === MEMO_PROGRAM || program === COMPUTE_BUDGET_PROGRAM) continue;
    if (program === JUPITER_V6_PROGRAM) {
      const d = ix.data;
      if (d.length < 8 + 19 || d.subarray(0, 8).toString("hex") !== JUPITER_ROUTE_DISCRIMINATOR) {
        throw new UnsafeRouteError(
          "same-chain Relay route uses a Jupiter instruction other than `route` — refused"
        );
      }
      // The arguments are read WHERE ANCHOR READS THEM — after the walked
      // route_plan — and nothing may follow them. Reading the last 19 bytes
      // instead let real zero-floor arguments hide behind an appended
      // harmless copy (see jupiterRoute.ts).
      let args: ReturnType<typeof readJupiterRouteArgs>;
      try {
        args = readJupiterRouteArgs(d);
      } catch (e) {
        throw new UnsafeRouteError(
          `Jupiter route could not be read exactly (${e instanceof Error ? e.message : String(e)})`
        );
      }
      // platform_fee_account is Anchor's "None" (the program id itself) on
      // every route Relay builds; anything else is a fee leg nobody agreed to.
      const feeAccount = ix.keys[6]?.pubkey.toBase58();
      if (feeAccount !== JUPITER_V6_PROGRAM) {
        throw new UnsafeRouteError("Jupiter route names a platform-fee account — refused");
      }
      const inAmount = args.inAmount;
      const quotedOut = args.quotedOutAmount;
      const slippageBps = args.slippageBps;
      const platformFeeBps = args.platformFeeBps;
      if (platformFeeBps !== 0) {
        throw new UnsafeRouteError(`Jupiter route takes a ${platformFeeBps} bps platform fee`);
      }
      if (slippageBps > intent.slippageBps) {
        throw new UnsafeRouteError(
          `Jupiter route allows ${slippageBps} bps slippage, more than the order's ${intent.slippageBps}`
        );
      }
      if (inAmount > intent.sell.amountRaw) {
        throw new UnsafeRouteError(
          `Jupiter route spends ${inAmount}, more than the order's ${intent.sell.amountRaw}`
        );
      }
      if (quotedOut < floorOutRaw) {
        throw new UnsafeRouteError(
          `Jupiter route quotes ${quotedOut} out, below the order's floor of ${floorOutRaw}`
        );
      }
      continue;
    }
    if (program === ASSOCIATED_TOKEN_PROGRAM.toBase58()) {
      // Create (empty data or 0) and CreateIdempotent (1).
      if (op === null || op === 0 || op === 1) continue;
    }
    if (
      program === SPL_TOKEN_PROGRAM_ID.toBase58() ||
      program === TOKEN_2022_PROGRAM.toBase58()
    ) {
      // Transfer (3) and TransferChecked (12) only — never Approve (4/13),
      // SetAuthority (6), CloseAccount (9) or anything else.
      if (op === 3 || op === 12) continue;
    }
    if (program === SYSTEM_PROGRAM) {
      // System instructions are a u32 LE discriminant; Transfer is 2.
      if (ix.data.length >= 4 && ix.data.readUInt32LE(0) === 2) continue;
    }
    throw new UnsafeRouteError(
      `same-chain Relay route carries an instruction we do not sign ` +
        `(program ${program}, op ${op ?? "none"})`
    );
  }
}

/**
 * Relay's own chain ids. Solana's is 792703809 — NOT the EVM-style id, and NOT
 * deBridge's 7565164 for the same chain. Every id below was read from
 * GET /chains rather than transcribed.
 */
const RELAY_CHAIN_ID: Record<SigmaChain, number> = {
  solana: 792703809,
  base: 8453,
  bsc: 56,
  robinhood: 4663,
  ethereum: 1,
  // ⚠️⚠️ 999, NOT 1337. Relay serves TWO Hyperliquid chains and the wrong
  // one is a fund-loss trap. Read live from GET /chains on 2026-08-28:
  //     id 999   name "hyperevm"     vmType evm     currency HYPE  18dp
  //     id 1337  name "hyperliquid"  vmType hypevm  currency USDC   8dp
  // 1337 is HyperCore's PERPS venue — different chain, different asset,
  // different decimals. Our SigmaChain slug is deliberately "hyperevm" so
  // nobody reaches for the name Relay attaches to 1337. Nothing downstream
  // would catch the mistake: supports() below tests key PRESENCE, there is
  // no Relay assertChainIds(), and settlement never compares the rail's
  // echoed destination against the intent's buyCaip2.
  hyperevm: 999,
};

type RelayCurrency = {
  amount?: string;
  amountUsd?: string | number;
  currency?: { decimals?: number; symbol?: string };
};
type RelayQuoteResponse = {
  requestId?: string;
  /** The older doors pack what is to be signed into `items`; the new one writes each as a
   *  step of its own. */
  steps?: Array<{
    kind?: string;
    requestId?: string;
    data?: RelayStepData;
    items?: Array<{ data?: RelayStepData }>;
  }>;
  fees?: Record<string, { amountUsd?: string | number; usd?: string | number }>;
  details?: {
    currencyIn?: RelayCurrency;
    currencyOut?: RelayCurrency;
    /** What comes along of the destination's own coin. */
    currencyGasTopup?: RelayCurrency;
    timeEstimate?: number;
  };
};
type RelayStepData = {
  /** SVM: raw instructions, NOT a serialized transaction. */
  instructions?: Array<{
    programId: string;
    keys: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
    /** HEX, without a 0x prefix. */
    data: string;
  }>;
  addressLookupTableAddresses?: string[];
  /** EVM: a normal transaction request. */
  from?: string;
  to?: string;
  value?: string;
  data?: string;
  chainId?: number;
  gas?: string;
};

/** What Relay offers for an order, whichever door it came through. */
interface Offer {
  requestId: string | null;
  /** What is to be signed for it, one after the other. */
  steps: { kind: string; data: RelayStepData }[];
  currencyIn: RelayCurrency;
  currencyOut: RelayCurrency & { amount: string };
  topUp?: RelayCurrency;
  /** What it takes for Sigma. */
  app?: string | number;
  seconds: number;
  /** When it was asked for. */
  at: number;
}

/** Null: not an offer, in any form that is known here. */
function offerOf(body: RelayQuoteResponse | null, at: number): Offer | null {
  const out = body?.details?.currencyOut;
  if (!body?.details || !out?.amount || !Array.isArray(body.steps)) return null;
  const app = body.fees?.app;
  return {
    requestId: body.requestId ?? body.steps.find((s) => s.requestId)?.requestId ?? null,
    steps: body.steps.flatMap(({ kind, data, items }) =>
      (items ?? [{ data }]).map((item) => ({ kind: kind ?? "", data: item.data ?? {} }))
    ),
    currencyIn: body.details.currencyIn ?? {},
    currencyOut: { ...out, amount: out.amount },
    topUp: body.details.currencyGasTopup,
    app: app?.amountUsd ?? app?.usd,
    seconds: body.details.timeEstimate ?? 30,
    at,
  };
}

/**
 * Relay's USD figure in micro-USD, or null when the rail did not price it.
 *
 * This used to be `BigInt(Math.round(Number(v ?? 0) * 1_000_000))`, which
 * turned "the rail told us nothing" into "the rail told us zero" — a
 * fabricated valuation, indistinguishable downstream from a measured one.
 * It also threw on a present-but-non-numeric value, since BigInt(NaN) throws.
 *
 * Both now return null, and quote() refuses. That matches deBridge, which
 * already gets this right (debridge.ts:251-255): "Refuse rather than guess:
 * without a value for the destination we cannot tell a fair fill from a
 * catastrophic one." Two rails, the same question, opposite answers — and the
 * one that guessed was the one that won the comparison.
 */
const usdToMicro = (v: string | number | undefined): bigint | null => {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return BigInt(Math.round(n * 1_000_000));
};

/**
 * Decode Relay's bare-hex instruction data, refusing anything that is not hex.
 *
 * Separate from useSignAndSubmit's hexToBytes on purpose: that one governs the
 * BuiltRoute.payload contract (0x-prefixed), this one governs Relay's own wire
 * format (no prefix). Conflating them is how a prefix convention drifts.
 */
function relayHexToBytes(hex: unknown): Buffer {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new UnsafeRouteError(
      `Relay instruction data is not bare hex (got ${
        typeof hex === "string" ? `${hex.length} chars` : typeof hex
      }) — refusing to build an instruction from bytes we cannot decode`
    );
  }
  return Buffer.from(hex, "hex");
}

/* ── UPSTREAM TIMEOUTS ────────────────────────────────────────────
 * Every HTTP fetch this file makes ITSELF is a money path with a user
 * or the intent watcher waiting behind it. Without a signal, a hung
 * TCP connection holds the request until the platform's own limit —
 * an unbounded wait on a third party we do not control.
 *
 * ⚠️ "Every fetch on this rail" would be too strong, and this header
 * used to say it. build() also makes Solana RPC calls through
 * @solana/web3.js — getAddressLookupTable, once per entry in
 * `addressLookupTableAddresses`, and getLatestBlockhash — and those
 * carry no signal, because the bound would have to be threaded
 * through the Connection rather than a fetch call. They are still
 * unbounded: that takes a Connection with a `fetch` of its own.
 *
 * Sizing is from the in-repo precedents, NOT from estLatencyMs:
 * that value is `(timeEstimate ?? 30) * 1000`, the BRIDGE FILL time,
 * which is minutes and has nothing to do with an HTTP round trip.
 * Precedents: settlement's stillLandable 8s, pool discovery 12s,
 * dexscreener 15s. Interactive quote/build are kept tight; the
 * watcher's status polls get the longer budget, since a slow answer
 * there is better than a retry storm.
 *
 * A timeout makes fetch REJECT. That is not a new failure mode —
 * fetch already rejects on DNS failure, connection refused and TLS
 * errors, so every one of these sites could already throw today.
 * It is a new trigger for a path that already exists and is already
 * handled: advance() is wrapped by its caller (intent-watcher.ts:195)
 * precisely so one broken row cannot block the queue, and a thrown
 * quote is now attributed to the right provider and counted by its
 * breaker (see router.ts).
 */
const QUOTE_TIMEOUT_MS = 8_000;
/** How long an offer that was scored is still the one to sign. */
const FRESH_MS = 15_000;
/** How long a payment that was made may take to be named. */
const NAMED_MS = 60_000;
/** What one packet on Solana holds. */
const MAX_TX_BYTES = 1_232;
const STATUS_TIMEOUT_MS = 15_000;

export class RelayProvider implements RouteProvider {
  readonly id = "RELAY" as const;

  supports(from: SigmaChain, to: SigmaChain): boolean {
    // ── SAME CHAIN IS A SWAP, NOT A BRIDGE — AND ONLY SOLANA IS OPENED ──
    // Relay serves same-chain requests as operation "swap": one transaction
    // step, the user signs it, no solver, no escrow. Verified 2026-11-24
    // against the live API (USDC -> NVDAx on Solana: create-ATA, a Jupiter
    // route, a relayer fee leg and a memo carrying the request id), and its
    // /intents/status answers "success" for such requests with
    // originChainId === destinationChainId. The dispatcher only ever sends
    // Solana here (router.ts dispatchFor: a registry stock, or a coin Sigma
    // makes no market in), and only once Jupiter had no way, so that is the
    // only one this opens.
    if (from === to) return from === "solana";
    return from in RELAY_CHAIN_ID && to in RELAY_CHAIN_ID;
  }

  /** Null: nobody answered, which the router's breaker counts. */
  private async ask(intent: TradeIntent): Promise<Offer | null> {
    const { railFee, topUpMicroUsd } = intent;
    const body = JSON.stringify({
      user: intent.sender,
      recipient: intent.recipient,
      // What can't be delivered comes back to the wallet that paid for it.
      refundTo: intent.sender,
      originChainId: RELAY_CHAIN_ID[intent.sell.chain],
      destinationChainId: RELAY_CHAIN_ID[intent.buy.chain],
      originCurrency: intent.sell.token,
      destinationCurrency: intent.buy.token,
      amount: intent.sell.amountRaw.toString(),
      // EXACT_INPUT: we are spending a known number of dollars. The output is
      // whatever the route delivers, which is what minReceiveRaw then floors.
      tradeType: "EXACT_INPUT",
      // ── TELL THE RAIL OUR TOLERANCE, OR IT PICKS ITS OWN ──
      // This was omitted, so intent.slippageBps never reached Relay and
      // buyMinRaw was a floor only Sigma computed. types.ts calls that field
      // "Floor enforced ON CHAIN, not merely advertised"; for this provider
      // it was merely advertised.
      //
      // MEASURED against the live API on a Base->BSC USDC quote: with the
      // field omitted Relay returns slippageTolerance.total = "200" (2.00%);
      // sending "100" returns exactly "100" (1.00%). So a trade quoted at 1%
      // was executable by the solver anywhere inside 2%, and every fill in
      // that band is "success" to Relay — settled here as clean revenue with
      // buyFilledRaw null and no PARTIAL row anywhere.
      slippageTolerance: String(intent.slippageBps),
      ...(railFee ? { appFees: [{ recipient: railFee.to, fee: String(railFee.bps) }] } : {}),
      ...(topUpMicroUsd ? { topupGas: true, topupGasAmount: topUpMicroUsd.toString() } : {}),
    });

    for (const { path, key } of doors()) {
      const at = Date.now();
      // Only the TRANSPORT is caught here: a timeout or a dead socket is a
      // MISSING offer. A malformed body is a different thing and throws, so it
      // reaches the router labelled with the right provider.
      let res: Response;
      try {
        res = await fetch(`${RELAY_API}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}) },
          cache: "no-store",
          signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS),
          body,
        });
      } catch {
        return null;
      }
      if (res.ok) {
        const offer = offerOf((await res.json()) as RelayQuoteResponse, at);
        if (offer) return offer;
        console.error(`[relay] ${path} answered in a form that isn't known here`);
        continue;
      }
      const said = (await res.json().catch(() => null)) as { message?: unknown; errorCode?: unknown } | null;
      if (key && (res.status === 401 || res.status === 403)) {
        console.error("[relay] RELAY_API_KEY was refused: prices are asked for without it");
        continue;
      }
      // A door that is gone says nothing about a route. Another one closed on 24 November 2026
      // without anybody here noticing, so it is said.
      if ((res.status === 404 || res.status === 410) && !said?.errorCode) {
        console.error(`[relay] ${path} is closed`);
        continue;
      }
      // The new door is stricter about the form of a question than the one behind it.
      if (path === "/quote/v3" && said?.errorCode === "INVALID_REQUEST_PARAMS") continue;
      // ── A 4xx IS RELAY ANSWERING, NOT RELAY BEING DOWN ──
      // Measured 2026-11-24: an unsupported token comes back 400 with
      // {"message":"Unsupported currency"}; thin or unroutable sizes answer
      // the same way with their own message. That is a "no route", and it
      // must not feed the breaker (see NoRouteError). 429 and 5xx stay `null`
      // — those ARE the rail failing to answer, which is what the breaker is
      // for.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        const message = typeof said?.message === "string" && said.message ? said.message : `HTTP ${res.status}`;
        throw new NoRouteError(message.slice(0, 200));
      }
      return null;
    }
    return null;
  }

  async quote(intent: TradeIntent): Promise<RouteQuote | null> {
    const offer = await this.ask(intent);
    if (!offer) return null;

    const { currencyIn: inC, currencyOut: outC } = offer;
    const outRaw = BigInt(outC.amount);
    const inRaw = BigInt(inC.amount ?? intent.sell.amountRaw.toString());
    if (outRaw <= 0n) return null;

    // The rail's OWN decimals for the destination token. Never a client-supplied
    // value: minReceiveRaw is derived from it, so a wrong figure is a
    // power-of-ten error in the on-chain floor — an unprotected swap that looks
    // protected.
    const buyDecimals = outC.currency?.decimals;
    if (typeof buyDecimals !== "number") return null;

    // ── AN UNPRICED LEG IS NOT A ZERO-VALUE LEG ──
    // netMicroUsd is `out - in`, and routeIntent sorts on it descending, so a
    // fabricated zero does not merely lose information — it moves this rail up
    // the ranking. Measured against a realistic competing quote ($100 in,
    // $99.10 out, net -$0.90):
    //   both legs absent      net 0        beats it (0 > -0.90)
    //   input leg absent      net +$99.30  beats it overwhelmingly — the route
    //                                      appears to CREATE value out of thin
    //                                      air, and wins every comparison
    //   output leg absent     net -$100    loses
    // So two of the three partial cases select the rail that knows least.
    // Refusing costs one route on a quote the rail could not price anyway.
    const outUsdMicro = usdToMicro(outC.amountUsd);
    const inUsdMicro = usdToMicro(inC.amountUsd);
    if (outUsdMicro === null || inUsdMicro === null) return null;

    // The network's own coin that comes along is theirs, and what is taken for Sigma is no
    // cost of the route.
    const railFeeMicroUsd = intent.railFee ? (usdToMicro(offer.app) ?? 0n) : undefined;
    const worth = outUsdMicro + (usdToMicro(offer.topUp?.amountUsd) ?? 0n) + (railFeeMicroUsd ?? 0n);

    // Relay deducts its fee from the OUTPUT rather than inflating the input, so
    // inRaw equals what was asked for. netMicroUsd is still (value out) minus
    // (value spent) so it stays comparable with deBridge, which does the
    // opposite — see RouteQuote.netMicroUsd.
    const costBps =
      inUsdMicro > 0n
        ? Number(((inUsdMicro - worth) * 10_000n) / inUsdMicro)
        : 0;

    return {
      provider: this.id,
      estimatedOutRaw: outRaw,
      netMicroUsd: worth - inUsdMicro, // negative = the route costs value
      feesMicroUsd: inUsdMicro > worth ? inUsdMicro - worth : 0n,
      requiredInRaw: inRaw,
      buyDecimals,
      outUsdMicro,
      inUsdMicro,
      costBps,
      ...(railFeeMicroUsd !== undefined ? { railFeeMicroUsd } : {}),
      estLatencyMs: offer.seconds * 1000,
      // Relay quotes are short-lived; the intent layer's own TTL is what the
      // user actually sees.
      expiresAt: new Date(Date.now() + 60_000),
      payload: offer,
    };
  }

  async build(intent: TradeIntent, quote: RouteQuote, { fee: asked }: BuildOptions = {}): Promise<BuiltRoute> {
    // The bytes that are signed come from the same answer as the amounts we lock
    // against: the deBridge path learned this as actualInRaw vs requiredInRaw drift.
    // That is the answer that was scored, while it is fresh. An older one is asked for
    // again, and a "no route" then keeps the shape build() has for it (UnsafeRouteError
    // -> ROUTE_REFUSED, nothing locked).
    let offer: Offer | null = quote.payload as Offer;
    if (Date.now() - offer.at > FRESH_MS) {
      try {
        offer = await this.ask(intent);
      } catch (e) {
        if (e instanceof NoRouteError) {
          throw new UnsafeRouteError(`Relay would not re-quote this route (${e.railMessage})`);
        }
        throw e;
      }
      // No answer says nothing about the route.
      if (!offer) throw new RoutePreflightUnavailableError("Relay did not answer the re-quote");
    }

    const outRaw = BigInt(offer.currencyOut.amount);
    const inRaw = BigInt(offer.currencyIn.amount ?? intent.sell.amountRaw.toString());
    // ── THE RESPONSE MAY NOT SIZE THE ORDER ──
    // inRaw sizes BOTH the spend bound below and the ledger lock
    // (actualInRaw). An EXACT_INPUT order spends exactly what was asked, so a
    // response claiming MORE — say $500 in for a $5 order, with a matching
    // transfer out of the user's USDC — would pass a bound it set itself.
    // It is refused, never believed. (Measured: Relay echoes the requested
    // amount exactly, on both same-chain and cross-chain routes.)
    if (inRaw > intent.sell.amountRaw) {
      throw new UnsafeRouteError(
        `Relay re-quote spends ${inRaw}, more than the ${intent.sell.amountRaw} ordered`
      );
    }
    const slippageDen = 10_000n;
    const minReceiveRaw =
      (outRaw * (slippageDen - BigInt(intent.slippageBps))) / slippageDen;

    // The floor the user was SHOWN — from the scored quote, never from a later
    // one that a response could shade down.
    const floorOutRaw =
      (quote.estimatedOutRaw * (slippageDen - BigInt(intent.slippageBps))) / slippageDen;

    if (CHAINS[intent.sell.chain].chainType !== "SOLANA") {
      if (outRaw < floorOutRaw) throw new UnsafeRouteError(`Relay offers ${outRaw} now, below the order's floor of ${floorOutRaw}`);
      const calls = evmCalls(offer, intent, inRaw);
      return {
        provider: this.id,
        kind: "evm-tx",
        payload: calls[calls.length - 1].data,
        calls,
        providerOrderId: offer.requestId,
        minReceiveRaw,
        actualInRaw: inRaw,
        lastValidBlockHeight: null,
      };
    }

    const step = offer.steps.find((s) => s.kind === "transaction");
    if (!step) throw new UnsafeRouteError("Relay returned no transaction step");
    const { data } = step;

    // ── SVM: Relay hands back INSTRUCTIONS, not a transaction ──
    // So the message is compiled here, against a blockhash fetched now. The
    // deBridge path had the mirror-image problem (a placeholder blockhash that
    // had to be replaced); here there is simply none to begin with, which is
    // the more honest shape.
    const connection = new Connection(solanaRpcUrl(), "confirmed");
    const instructions = (data.instructions ?? []).map(
      (ix) =>
        new TransactionInstruction({
          programId: new PublicKey(ix.programId),
          keys: ix.keys.map((k) => ({
            pubkey: new PublicKey(k.pubkey),
            isSigner: k.isSigner,
            isWritable: k.isWritable,
          })),
          // Relay encodes instruction data as HEX with no 0x prefix.
          //
          // VALIDATED, not assumed. Buffer.from(x, "hex") decodes the leading
          // valid pairs and silently stops — it never throws. So if Relay ever
          // changed encoding, added a 0x prefix, or returned an odd-length
          // string, this would quietly build an instruction with TRUNCATED OR
          // EMPTY data, compile it into a transaction, and hand it to the user
          // to sign. Truncated instruction data usually just fails on chain,
          // but "usually" is not a property to rely on for bytes someone signs
          // with their own key. The sibling bug — this provider emitting
          // base64 where every decoder expected hex — went unnoticed for
          // exactly this reason.
          data: relayHexToBytes(ix.data),
        })
    );
    if (instructions.length === 0) {
      throw new UnsafeRouteError("Relay returned an empty instruction set");
    }

    const lookupTables: AddressLookupTableAccount[] = [];
    for (const addr of data.addressLookupTableAddresses ?? []) {
      const acc = await connection.getAddressLookupTable(new PublicKey(addr));
      // A missing table means the compiled message would reference accounts it
      // cannot resolve. Refuse rather than emit bytes that fail at broadcast.
      if (!acc.value) {
        throw new UnsafeRouteError(`Relay lookup table ${addr} not found on chain`);
      }
      lookupTables.push(acc.value);
    }

    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");
    const sender = new PublicKey(intent.sender);
    /** Relay's instructions, and Sigma's fee behind them (feeLeg.ts). */
    const compile = (leg: FeeLeg | null): VersionedTransaction => {
      const message = new TransactionMessage({
        payerKey: sender,
        recentBlockhash: blockhash,
        instructions: [...instructions, ...(leg?.instructions ?? [])],
      }).compileToV0Message(lookupTables);
      const tx = new VersionedTransaction(message);
      let length = Infinity; // web3.js cannot even write down more than one packet holds
      try {
        length = tx.serialize().length;
      } catch {}
      if (length > MAX_TX_BYTES) throw new UnsafeRouteError("Relay's transaction is too long to send");
      return tx;
    };

    // The user signs these bytes as their Quick Buy, and the ledger debits
    // `inRaw`. Relay's instructions were never inspected, so a bad or
    // compromised response could move more of the user's funds than the
    // lock covers — or hand control of them away. Simulate and bound
    // everything of the user's the bytes touch before handing them over
    // (spendBound.ts); a same-chain swap (a Solana stock buy) is
    // also held to the instruction shape Relay is measured to build, and must
    // deliver the stock.
    const sameChain = intent.sell.chain === intent.buy.chain;
    if (sameChain) assertSameChainSwapShape(instructions, intent, floorOutRaw);
    const { built: tx, fee } = await withFee(sender, asked, async (leg) => {
      const bytes = compile(leg);
      await assertSpendBounded(
        connection,
        bytes,
        {
          owner: intent.sender,
          sell: { token: intent.sell.token, raw: inRaw },
          buy: sameChain
            ? { token: intent.buy.token, raw: floorOutRaw, recipient: intent.recipient }
            : null,
          fee: leg?.raw,
        },
        lookupTables
      );
      return bytes;
    });

    return {
      provider: this.id,
      kind: "solana-tx",
      // 0x-HEX, NOT base64.
      //
      // Every consumer of this field parses hex: the quote route
      // (quote/route.ts strips an optional 0x then Buffer.from(_, "hex")),
      // the client (useSignAndSubmit's hexToBytes), and the submit route
      // (same helper). deBridge already emits `0x${hex}` (debridge.ts:377).
      // This provider was the lone outlier emitting base64, and nothing
      // caught it because BOTH decoders fail silently rather than throwing:
      // Buffer.from(<base64>, "hex") truncates at the first non-hex character,
      // and hexToBytes' parseInt returns NaN which a Uint8Array stores as 0.
      // So a Relay-built Solana transaction became a short or zero-filled
      // buffer and died at deserialize with no hint of the real cause.
      //
      // types.ts used to document base64 for this field; the docstring was
      // wrong about its own pipeline and has been corrected rather than
      // preserved. Do not "restore" base64 here without changing all three
      // decoders in the same commit.
      payload: `0x${Buffer.from(tx.serialize()).toString("hex")}`,
      providerOrderId: offer.requestId,
      minReceiveRaw,
      actualInRaw: inRaw,
      lastValidBlockHeight: BigInt(lastValidBlockHeight),
      fee,
    };
  }

  /**
   * What became of an order on two networks. One on Solana alone is never asked about here:
   * the landed swap is its fill (advanceIntent.ts).
   */
  async status(providerOrderId: string): Promise<IntentStatus> {
    let body: {
      status?: string;
      /** What it paid out with. */
      txHashes?: string[];
      updatedAt?: number;
      refundFailReason?: string | null;
    };
    try {
      const res = await fetch(
        `${RELAY_API}/intents/status/v3?requestId=${encodeURIComponent(providerOrderId)}`,
        { cache: "no-store", signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
      );
      if (!res.ok) return { state: "BRIDGE_PENDING" };
      body = await res.json();
    } catch {
      // Could not ask. Not an answer, and specifically not a failure.
      return { state: "BRIDGE_PENDING" };
    }
    switch ((body.status ?? "").toLowerCase()) {
      case "success": {
        const destTxIds = (body.txHashes ?? []).filter((hash) => typeof hash === "string" && hash);
        // It is done once the payment is named too. That is waited for a little, and then
        // the word alone counts.
        if (destTxIds.length === 0 && Date.now() - (body.updatedAt ?? 0) < NAMED_MS) return { state: "DEST_PENDING", raw: body };
        // How much arrived is not said, and never guessed: whoever settles it reads the payment.
        return { state: "FILLED", filledRaw: null, destTxId: destTxIds[destTxIds.length - 1] ?? null, destTxIds, raw: body };
      }
      case "refund":
        return { state: "REFUNDED", raw: body };
      case "failure":
        // Mostly on its way to a refund. It is the end only where that can't be made either.
        return body.refundFailReason && body.refundFailReason !== "N/A"
          ? { state: "FAILED", raw: body }
          : { state: "BRIDGE_PENDING", raw: body };
      case "waiting":
      case "depositing":
      case "pending":
      case "submitted":
        return { state: "BRIDGE_PENDING", raw: body };
      default:
        // Treating a word that isn't known as an end would settle a trade that has not
        // happened, so it stays pending and is logged.
        console.warn(`[relay] unrecognised status ${JSON.stringify(body.status)} on ${providerOrderId}`);
        return { state: "BRIDGE_PENDING", raw: body };
    }
  }
}

/**
 * What the wallet signs for an order that is paid for on an EVM network, and nothing that
 * Relay could slip in beside it: the permission for exactly this many of this coin, to one
 * of Relay's own contracts, and the order itself to that same one. Neither takes any of the
 * network's own coin along. So it can cost them this order, and never anything else of theirs.
 */
function evmCalls(offer: Offer, intent: TradeIntent, inRaw: bigint): EvmCall[] {
  const { steps } = offer;
  const order = steps[steps.length - 1]?.data.to?.toLowerCase() ?? "";
  const allow = `0x095ea7b3${order.slice(2).padStart(64, "0")}${inRaw.toString(16).padStart(64, "0")}`;
  const coin = intent.sell.token.toLowerCase();
  const safe =
    RELAY_CONTRACTS.has(order) &&
    steps.length <= 2 &&
    (steps.length < 2 || (steps[0].data.to?.toLowerCase() === coin && steps[0].data.data?.toLowerCase() === allow)) &&
    steps.every(
      ({ kind, data }) =>
        kind === "transaction" &&
        data.chainId === CHAINS[intent.sell.chain].evmChainId &&
        (data.from ?? intent.sender).toLowerCase() === intent.sender.toLowerCase() &&
        BigInt(data.value ?? "0") === 0n &&
        /^0x([0-9a-f]{2})+$/i.test(data.data ?? "")
    );
  if (!safe) throw new UnsafeRouteError("Relay asks the wallet for something else than this order");
  return steps.map(({ data }) => ({
    to: data.to as `0x${string}`,
    data: data.data as `0x${string}`,
    value: "0",
    chainId: data.chainId as number,
    ...(data.gas && /^[0-9]+$/.test(data.gas) ? { gas: data.gas } : {}),
  }));
}
