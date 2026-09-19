// Stablecoin registry — which dollar token backs the USD Balance on each chain.
//
// ── READ THIS BEFORE TOUCHING ANY NUMBER IN THIS FILE ──
// Every value below was verified against the chain itself, not a docs page or
// a block explorer. Reproduce with:
//
//   # EVM: decimals() = 0x313ce567, symbol() = 0x95d89b41
//   curl -s -X POST <rpc> -H 'content-type: application/json' \
//     -d '{"jsonrpc":"2.0","id":1,"method":"eth_call",
//          "params":[{"to":"<token>","data":"0x313ce567"},"latest"]}'
//
//   # Solana
//   curl -s -X POST https://api.mainnet-beta.solana.com -H 'content-type: application/json' \
//     -d '{"jsonrpc":"2.0","id":1,"method":"getTokenSupply","params":["<mint>"]}'
//
// A wrong `decimals` here does not throw. It silently multiplies or divides
// every deposit on that chain by a power of ten — 10^12 on BNB. The deposit
// watcher therefore ALSO asserts decimals() at boot (see assertAssetMetadata)
// rather than trusting this file.
//
// ── THE CHAINS DO NOT AGREE, AND THAT IS THE WHOLE POINT ──
// Four issuers (one of them UNCONFIRMED) and two decimal scales:
//   Solana    USDC  6   Circle, native
//   Base      USDC  6   Circle, native
//   Ethereum  USDC  6   Circle, native
//   BNB       USDC  18  BINANCE-PEG — not Circle-issued
//   Robinhood USDG  6   PAXOS — not USDC at all
//   HyperEVM  USDC  6   ISSUER UNCONFIRMED — and not deposit-watched
//
// This table said FOUR rows for some time after ethereum and hyperevm were
// added to STABLE_ASSETS below. It is the registry's documentation: add the row
// here in the SAME change that adds one there.
//
// Treating these as "USDC" everywhere is the single easiest way to corrupt
// this ledger. They are distinct assets that happen to target one dollar.

import type { SigmaChain } from "@/lib/wallets/chains";

export type StableAsset = {
  /** Ticker as the ISSUER calls it. Not always "USDC" — see robinhood. */
  readonly symbol: string;
  /** EVM contract address (lowercase) or Solana mint. */
  readonly address: string;
  /** VERIFIED on-chain. See the header. */
  readonly decimals: number;
  /** Who is actually good for the dollar. Drives the risk note below. */
  // "unknown" is a real, deliberate value: a contract we have NOT confirmed
  // with its purported issuer. It must never be quietly rounded to "circle"
  // to make a Record complete — an unverified stablecoin is exactly the row
  // the reconciler needs to treat as carrying independent depeg risk.
  readonly issuer: "circle" | "binance-peg" | "paxos" | "unknown";
  /**
   * True when the token is redeemable 1:1 with its issuer's reserves and is
   * the issuer's canonical deployment. False means it is a wrapped or pegged
   * claim carrying independent depeg risk, which the reconciler reports
   * separately so a depeg is visible as a per-asset divergence rather than
   * an unexplained global shortfall.
   */
  readonly canonical: boolean;
  readonly riskNote?: string;
};

export const STABLE_ASSETS: Readonly<Record<SigmaChain, StableAsset>> = {
  ethereum: {
    symbol: "USDC",
    address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    // verified: eth_call decimals() -> 6, symbol() -> "USDC",
    // name() -> "USD Coin" (Circle's canonical issuance).
    decimals: 6,
    issuer: "circle",
    canonical: true,
  },
  hyperevm: {
    symbol: "USDC",
    address: "0xb88339cb7199b77e23db6e890353e22632ba630f",
    // verified: eth_call decimals() -> 6, symbol() -> "USDC".
    decimals: 6,
    // ⚠️ name() returns "USDC", NOT "USD Coin" as Circle's own issuance does
    // on Ethereum. That is not proof of anything either way, which is the
    // point: until Circle confirms this contract, it is treated the way
    // Binance-Peg is — a claim carrying independent depeg risk — so the
    // reconciler surfaces a divergence per-asset instead of as an
    // unexplained global shortfall.
    issuer: "unknown",
    canonical: false,
    riskNote:
      "HyperEVM USDC is UNCONFIRMED as Circle-native. Treated as a bridged " +
      "claim until verified; do not promote to spendable on that assumption.",
  },
  solana: {
    symbol: "USDC",
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6, // verified: getTokenSupply -> decimals 6
    issuer: "circle",
    canonical: true,
  },
  base: {
    symbol: "USDC",
    address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    decimals: 6, // verified: eth_call decimals() -> 0x…06
    issuer: "circle",
    canonical: true,
  },
  bsc: {
    symbol: "USDC",
    address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
    decimals: 18, // verified: eth_call decimals() -> 0x…12 == 18. NOT 6.
    issuer: "binance-peg",
    canonical: false,
    riskNote:
      "Binance-Peg USDC is a claim on Binance's custodied reserves, NOT " +
      "Circle-issued and not redeemable 1:1 with Circle. It can depeg " +
      "independently of real USDC. 18 decimals, unlike every other chain here.",
  },
  robinhood: {
    // NOT USDC. Robinhood Chain has no USDC contract; bridged USDC arrives as
    // USDG, the Paxos-issued Global Dollar. Verified: symbol() -> "USDG".
    symbol: "USDG",
    address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
    decimals: 6, // verified: eth_call decimals() -> 0x…06
    issuer: "paxos",
    canonical: false,
    riskNote:
      "USDG (Paxos Global Dollar), not USDC — Robinhood Chain has no USDC " +
      "contract. Separate issuer and separate depeg risk from Circle. " +
      "Exiting the chain relies on deBridge taker liquidity (verified live, " +
      "both directions); the canonical Arbitrum bridge is the fallback and " +
      "carries a 7-day challenge period. See isFastWithdraw.",
  },
} as const;

export function assetFor(chain: SigmaChain): StableAsset {
  return STABLE_ASSETS[chain];
}

/**
 * Can value on this chain be moved off it quickly enough to back a spendable
 * unified balance?
 *
 * ── CORRECTED: ROBINHOOD IS FAST-EXIT AFTER ALL ──
 * An earlier version returned false for Robinhood Chain, on the reasoning that
 * its canonical exit is Arbitrum's 7-day fraud-proof challenge period, so
 * deposits were credited and then HELD unspendable in USER_PENDING.
 *
 * That premise was wrong: the canonical bridge is not the only way out. Chain
 * 4663 is a fully supported deBridge DLN chain, and DLN is an intent network
 * filled by takers who front the destination liquidity — the 7-day window is
 * the TAKER'S problem, not ours. Verified against the live API, both directions:
 *
 *   Solana USDC  100.000000 -> Robinhood USDG 99.920016
 *   Robinhood USDG 100.000000 -> Solana USDC  99.920016
 *
 * So value on Robinhood Chain is mobile on a trading timescale and can back a
 * spendable balance like any other chain.
 *
 * ── THE RESIDUAL RISK, STATED HONESTLY ──
 * A DLN exit depends on a taker being willing to fill. Robinhood Chain is new,
 * so its taker depth is unproven and may be thin for large orders. If takers
 * withdraw, the fallback IS the 7-day canonical bridge. The exposure is
 * therefore a SPREAD (and a delay in the tail case), not a guaranteed 7-day
 * lockup — which is a normal market risk rather than a reason to make the
 * balance unspendable.
 *
 * Monitor fill rates per chain. If Robinhood fills start failing, flipping this
 * back to false is the correct circuit breaker, and it is one line.
 *
 * ── IT DOES NOT READ asset.canonical, AND THAT IS ON PURPOSE ──
 * Two different questions. `canonical` asks "is this token redeemable 1:1 with
 * its issuer" — a DEPEG axis. This asks "can value leave this chain fast enough
 * to back a spendable balance" — a LIQUIDITY axis. Robinhood USDG is
 * canonical:false and fast-exit (DLN, verified live both directions); the two
 * answers are independent, and deriving one from the other would hold a chain
 * for a reason that is not the reason.
 *
 * canonical is not unused: /api/ledger/custody returns it per chain,
 * WithdrawModal renders it as the "not Circle-issued USDC" warning before the
 * user commits, and verify-chain-money-readiness prints it with the riskNote.
 * Wiring it in here instead would flip bsc and robinhood — both depositsWatched
 * and moneyEnabled — to non-promoting, stranding every BNB and Robinhood
 * deposit in USER_PENDING with no release path short of a redeploy. That is a
 * product decision about which chains may back spendable balance, not a code
 * cleanup: make it here, one chain at a time, and say who decided.
 */
export function isFastWithdraw(_chain: SigmaChain): boolean {
  // Kept as a per-chain function rather than a constant precisely so the
  // circuit breaker above is a one-line change.
  //
  // ⚠️ THIS SAID "all four chains are DLN-routable in both directions today",
  // and the four it meant were solana/base/bsc/robinhood — the only ones the
  // live-API verification above covers. ethereum and hyperevm were added to
  // STABLE_ASSETS afterwards and this function returns true for them too,
  // without a re-verification. Do not read the docblock's evidence as covering
  // them; re-run the DLN quote both directions before relying on it.
  return true;
}

/* ────────────────────────── amount conversion ──────────────────────────── */

/** Micro-USD: the ledger's only unit. 1_000_000n == $1.00. */
export const MICRO_USD = 1_000_000n;

/**
 * Convert a raw on-chain token amount to micro-USD.
 *
 * Pure integer math — no Number, no float, at any point. Converting 18-decimal
 * BNB USDC through a JS number loses precision above ~9e15 raw units (0.009
 * USDC), which is exactly the kind of bug that reconciles to "close enough"
 * for months and then does not.
 *
 * Truncates toward zero on sub-micro-USD dust. That is deliberate: rounding up
 * would credit value that was never deposited, and over millions of deposits
 * the ledger would drift positive against real custody.
 */
export function rawToMicroUsd(raw: bigint, decimals: number): bigint {
  if (decimals === 6) return raw;
  if (decimals > 6) return raw / 10n ** BigInt(decimals - 6);
  return raw * 10n ** BigInt(6 - decimals);
}

/** Inverse. Used when paying out — same integer discipline. */
export function microUsdToRaw(microUsd: bigint, decimals: number): bigint {
  if (decimals === 6) return microUsd;
  if (decimals > 6) return microUsd * 10n ** BigInt(decimals - 6);
  return microUsd / 10n ** BigInt(6 - decimals);
}

/** Display only. Never feed the result back into a ledger write. */
export function formatMicroUsd(microUsd: bigint): string {
  const neg = microUsd < 0n;
  const abs = neg ? -microUsd : microUsd;
  const whole = abs / MICRO_USD;
  const frac = (abs % MICRO_USD).toString().padStart(6, "0").slice(0, 2);
  return `${neg ? "-" : ""}$${whole.toLocaleString("en-US")}.${frac}`;
}
