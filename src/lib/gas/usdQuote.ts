import "server-only";

// Gas → USD, folded invisibly into the price the user sees.
//
// ── THE PRODUCT RULE THIS IMPLEMENTS ──
//   The user pays their own gas. We do not eat it. What they never do is SEE
//   it: no separate line item, no native token to acquire, no chain named. The
//   figure on screen is one USD number that already contains the gas, and the
//   platform fronts the native cost through the fee-payer / paymaster and
//   recovers it inside that number.
//
// ── HOW THAT DIFFERS FROM src/lib/gas/policy.ts ──
//   policy.ts answers "is sponsorship switched on for this deployment", and its
//   `gasModeFor` reports "sponsored" meaning THE PLATFORM PAYS. That is the
//   older model. Under the current rule sponsorship is a PLUMBING detail — who
//   signs the fee — not an economic one: the cost still lands on the user, in
//   dollars. Both are true at once and they are not in conflict, but do not
//   read `gasModeFor(chain) === "sponsored"` as "free". It means "the user does
//   not need a native balance", which is a statement about their wallet, not
//   about who bears the cost.
//
// ── WHY A BUFFER EXISTS, AND WHY IT IS NOT OPTIONAL ──
//   Gas is not knowable at quote time. We quote, the user signs, and the
//   transaction lands some seconds later at whatever the network charges then.
//   With no buffer, any upward move between those two moments is absorbed by
//   the platform — which is the one outcome the rule forbids. The buffer is
//   what makes "never eaten" true in the ordinary case; GasLedger.marginImpact
//   is how you find out when it was not.
//
//   The default is deliberately conservative rather than tuned. It is a
//   commercial decision, not a technical one, and it belongs to the founder —
//   raise it and users overpay slightly, lower it and the platform eats spikes.
//
// ── FAIL CLOSED ──
//   Every function here returns a discriminated result and NEVER a fallback
//   number. If the native/USD rate is unavailable the quote fails, the caller
//   disables its action, and nothing is priced. A gas figure invented from a
//   stale or hardcoded rate is worse than no figure: it is a wrong number the
//   user cannot see is wrong, and it lands inside a total they authorise.

import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { priceTokenInUsd } from "@/lib/execution/priceEvmToken";
import { EVM_NATIVE_TOKENS } from "@/lib/wallets/chains";
import {
  isEvmMintChain,
  toSigmaChain,
  type MintChain,
} from "@/lib/mint/chains";
import {
  ATA_RENT_LAMPORTS,
  SOLANA_BASE_FEE_LAMPORTS,
} from "@/lib/gas/policy";

/** Headroom added to the estimate before it is charged, in basis points.
 *
 *  2500 bps = +25%. Chosen to cover ordinary block-to-block variance rather
 *  than a congestion event; a spike beyond it shows up as a negative
 *  marginImpact in GasLedger, which is exactly the signal to raise this.
 *  Override per deployment with GAS_BUFFER_BPS. */
export const DEFAULT_GAS_BUFFER_BPS = 2500;

export function gasBufferBps(): number {
  const raw = Number(process.env.GAS_BUFFER_BPS);
  return Number.isFinite(raw) && raw >= 0 && raw <= 20_000
    ? raw
    : DEFAULT_GAS_BUFFER_BPS;
}

/** A typical ERC-721 mint. Deliberately generous — under-estimating gas costs
 *  the platform money, over-estimating costs the user pennies. */
export const ERC721_MINT_GAS_LIMIT = 180_000n;
/** An ERC-721 transfer / list approval. */
export const ERC721_TRANSFER_GAS_LIMIT = 85_000n;

/** Why a gas quote could not be produced. Shared by GasQuote and PricedTotal
 *  so a caller can branch on one union rather than stringly-typed reasons. */
export type GasQuoteFailure = "RATE_UNAVAILABLE" | "NO_ESTIMATE" | "UNSUPPORTED";

export type GasQuote =
  | {
      ok: true;
      /** What to fold into the user's total. Micro-USD, buffer applied. */
      gasMicroUsd: bigint;
      /** Pre-buffer, for the ledger and for debugging a surprising figure. */
      rawGasMicroUsd: bigint;
      /** Raw chain units the estimate was built from — wei or lamports. */
      nativeUnits: bigint;
      bufferBps: number;
    }
  | {
      ok: false;
      /** RATE_UNAVAILABLE — the native/USD rate could not be read. Transient.
       *  NO_ESTIMATE     — the chain could not be asked for a gas price.
       *  UNSUPPORTED     — no adapter for this chain. */
      reason: GasQuoteFailure;
      detail?: string;
    };

function applyBuffer(microUsd: bigint, bps: number): bigint {
  return (microUsd * BigInt(10_000 + bps)) / 10_000n;
}

/** Lamports → micro-USD at the live SOL rate. */
async function solanaGasMicroUsd(
  lamports: bigint
): Promise<{ ok: true; microUsd: bigint } | { ok: false; detail: string }> {
  let solUsd: number;
  try {
    solUsd = await fetchSolUsd();
  } catch (e) {
    // fetchSolUsd THROWS on every failure path and never returns a fallback
    // constant (solUsdOracle.ts:129-141), so this catch is the whole failure
    // surface — there is no stale value to accidentally use.
    return { ok: false, detail: (e as Error).message };
  }
  // lamports → SOL → USD → micro-USD, in integer maths. Doing it as
  // (lamports * usdMicros) / 1e9 keeps the division last so a sub-cent gas
  // cost does not floor to zero on the way through.
  const usdMicrosPerSol = BigInt(Math.round(solUsd * 1_000_000));
  return { ok: true, microUsd: (lamports * usdMicrosPerSol) / 1_000_000_000n };
}

/**
 * Which chain to ASK for a native-gas price.
 *
 * Usually the chain itself. ROBINHOOD is the exception, and it is not a
 * shortcut: Robinhood Chain uses ETH as its gas token and has no token of its
 * own — the registry says so at src/lib/wallets/chains.ts:129 ("Gas is ETH,
 * not a native token", nativeSymbol "ETH"). Its gas is therefore the SAME
 * ASSET as Ethereum's, so Ethereum's ETH price is the correct price, not an
 * approximation of one.
 *
 * The practical reason this matters: priceTokenInUsd prices a native token by
 * quoting its WRAPPED form on that chain's DEX, and chain 4663 has no
 * WRAPPED_NATIVE entry and no configured exchange. Without this the quote
 * fails RATE_UNAVAILABLE and every Robinhood mint is unquotable — verified,
 * that was the behaviour before this mapping existed.
 */
function gasPricingChain(chain: MintChain): MintChain {
  return chain === "ROBINHOOD" ? "ETHEREUM" : chain;
}

/** Wei → micro-USD via the native token's price. */
async function evmGasMicroUsd(
  chain: MintChain,
  wei: bigint
): Promise<{ ok: true; microUsd: bigint } | { ok: false; detail: string }> {
  // priceTokenInUsd handles the native sentinel itself (it quotes the wrapped
  // form) and NEVER rejects — it returns a typed failure instead, which is why
  // there is no try/catch here.
  const est = await priceTokenInUsd({
    chain: toSigmaChain(gasPricingChain(chain)),
    token: EVM_NATIVE_TOKENS[0],
    amountRaw: wei,
  });
  if (!est.ok) return { ok: false, detail: est.reason };
  return { ok: true, microUsd: est.estimateMicroUsd };
}

/**
 * Convert raw native units (lamports / wei) to micro-USD at the live rate.
 *
 * Separate from the gas quote on purpose: this is used for PRICES too — a
 * mint price stored in lamports, a listing stored in wei — and reusing the gas
 * function for that would read as "the price is gas" at every call site, and
 * would silently apply the gas BUFFER to a price that should not carry one.
 * No buffer here: a price is exact, only gas is estimated.
 */
export async function nativeToMicroUsd(
  chain: MintChain,
  nativeUnits: bigint
): Promise<{ ok: true; microUsd: bigint } | { ok: false; reason: GasQuoteFailure }> {
  const priced = isEvmMintChain(chain)
    ? await evmGasMicroUsd(chain, nativeUnits)
    : await solanaGasMicroUsd(nativeUnits);
  return priced.ok
    ? { ok: true, microUsd: priced.microUsd }
    : { ok: false, reason: "RATE_UNAVAILABLE" };
}

/**
 * Reference notional for a SPOT rate: large enough not to round away, small
 * enough that a single-pool quote's price impact is negligible. 0.01 ETH.
 */
const SPOT_REFERENCE_WEI = 10n ** 16n;

/**
 * Convert raw native units to micro-USD at a SIZE-INDEPENDENT rate.
 *
 * ⚠️ USE THIS FOR VALUATION. nativeToMicroUsd above is not a rate at all on the
 * EVM side: it routes to priceTokenInUsd, whose own header says "the quote is
 * taken at the user's ACTUAL position size, so it includes price impact", and
 * whose value is a single-pool quoteExactInputSingle NET OF THE POOL'S FEE
 * TIER. That is exactly right for gas — what you would actually get selling it
 * — and wrong for anything asking "what is this worth":
 *
 *   • every Robinhood USD figure came out low by at least the winning fee tier
 *     (100–10000 bps candidates), and by impact on top;
 *   • the treasury's whole ETH balance was quoted THROUGH ONE POOL IN ONE HOP,
 *     so a large balance reported materially under spot with degraded: false —
 *     a confident, understated revenue headline;
 *   • and a 200-ETH day and a 2-ETH day converted at different effective rates,
 *     so volume figures were not comparable to each other even though the board
 *     sorts on them.
 *
 * Pricing a fixed small reference and scaling removes the size dependence. It
 * is still a DEX quote, so it still fails closed when there is no route — the
 * caller gets RATE_UNAVAILABLE and must show "—" rather than a number.
 *
 * Solana is unaffected either way: solanaGasMicroUsd reads an oracle, which is
 * already a spot rate, so this delegates for it unchanged.
 */
export async function nativeSpotToMicroUsd(
  chain: MintChain,
  nativeUnits: bigint
): Promise<{ ok: true; microUsd: bigint } | { ok: false; reason: GasQuoteFailure }> {
  if (!isEvmMintChain(chain)) return nativeToMicroUsd(chain, nativeUnits);
  if (nativeUnits === 0n) return { ok: true, microUsd: 0n };

  const ref = await evmGasMicroUsd(chain, SPOT_REFERENCE_WEI);
  if (!ref.ok) return { ok: false, reason: "RATE_UNAVAILABLE" };
  // A reference that prices to nothing is not a rate — refuse rather than
  // divide by it and report $0.00 for a real balance.
  if (ref.microUsd === 0n) return { ok: false, reason: "RATE_UNAVAILABLE" };

  // Multiply BEFORE dividing so the reference's own micro-USD precision is not
  // thrown away on small inputs.
  return { ok: true, microUsd: (ref.microUsd * nativeUnits) / SPOT_REFERENCE_WEI };
}

/**
 * Quote the gas for one action, in micro-USD, ready to be folded into a total.
 *
 * `nativeUnitsOverride` lets a caller that has already estimated on-chain
 * (a real eth_estimateGas, a real getFeeForMessage) pass the true number
 * instead of the table constants below. Prefer it wherever it is available —
 * the constants are a floor for surfaces that cannot estimate before the user
 * has committed to anything.
 */
export async function quoteGasMicroUsd(args: {
  chain: MintChain;
  /** What the user is doing. Selects the gas table entry. */
  action: "mint" | "transfer" | "swap";
  /** Real chain units when the caller has them (wei / lamports). */
  nativeUnitsOverride?: bigint;
  /** EVM gas price in wei. Required for an EVM quote without an override. */
  gasPriceWei?: bigint;
  /** Solana: does this action create an ATA? Rent is a native cost too, and
   *  sponsorship that covers the fee but not the rent still strands a new
   *  user — see gas/policy.ts. */
  createsAta?: boolean;
  /** Solana: signatures on the transaction. */
  signatures?: number;
}): Promise<GasQuote> {
  const bps = gasBufferBps();

  let nativeUnits: bigint;
  if (args.nativeUnitsOverride != null) {
    nativeUnits = args.nativeUnitsOverride;
  } else if (isEvmMintChain(args.chain)) {
    if (args.gasPriceWei == null || args.gasPriceWei <= 0n) {
      return { ok: false, reason: "NO_ESTIMATE", detail: "no gas price" };
    }
    const limit =
      args.action === "mint"
        ? ERC721_MINT_GAS_LIMIT
        : ERC721_TRANSFER_GAS_LIMIT;
    nativeUnits = limit * args.gasPriceWei;
  } else if (args.chain === "SOLANA") {
    const sigs = BigInt(Math.max(1, args.signatures ?? 1));
    nativeUnits =
      SOLANA_BASE_FEE_LAMPORTS * sigs +
      (args.createsAta ? ATA_RENT_LAMPORTS : 0n);
  } else {
    return { ok: false, reason: "UNSUPPORTED" };
  }

  const priced = isEvmMintChain(args.chain)
    ? await evmGasMicroUsd(args.chain, nativeUnits)
    : await solanaGasMicroUsd(nativeUnits);

  if (!priced.ok) {
    return { ok: false, reason: "RATE_UNAVAILABLE", detail: priced.detail };
  }

  return {
    ok: true,
    rawGasMicroUsd: priced.microUsd,
    gasMicroUsd: applyBuffer(priced.microUsd, bps),
    nativeUnits,
    bufferBps: bps,
  };
}

export type PricedTotal =
  | {
      ok: true;
      /** THE number the user sees. Price + gas, micro-USD. */
      totalMicroUsd: bigint;
      /** The components — for the ledger and for internal display only.
       *  Never render these separately; that is the line item the rule
       *  forbids. */
      priceMicroUsd: bigint;
      gasMicroUsd: bigint;
    }
  | { ok: false; reason: GasQuoteFailure };

/**
 * Fold a gas quote into a price. The ONLY way a user-facing total should be
 * produced for a chain-native action.
 *
 * Returns a failure rather than the bare price when gas could not be priced —
 * the caller must then disable its action. Silently showing the price alone
 * would understate what the user is about to be charged, which is the same
 * defect as showing a stale rate.
 */
export function foldGasIntoTotal(
  priceMicroUsd: bigint,
  gas: GasQuote
): PricedTotal {
  if (!gas.ok) return { ok: false, reason: gas.reason };
  return {
    ok: true,
    totalMicroUsd: priceMicroUsd + gas.gasMicroUsd,
    priceMicroUsd,
    gasMicroUsd: gas.gasMicroUsd,
  };
}
