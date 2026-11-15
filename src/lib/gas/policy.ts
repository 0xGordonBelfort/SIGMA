// Gas abstraction policy — one place that answers "who pays, and on what".
//
// ── THE GOAL AND THE HONEST SCOREBOARD ──
//   Solana : Privy sponsorship (`options.sponsor: true`). Feeless when
//            configured; falls back to the user paying their own ~0.000005 SOL.
//   EVM    : ERC-4337 smart wallet + paymaster. Feeless — the user never needs
//            ETH or BNB on Base, BNB Chain or Robinhood Chain.
//
// ── WHAT IS *NOT* SPONSORED, AND WHY IT MATTERS ──
// Gas is not the only native-token cost on Solana. Creating an Associated
// Token Account costs RENT — 2,039,280 lamports (~0.00204 SOL), paid by
// whoever sends the transaction — and a first-time buyer of any SPL token
// needs one. Sponsorship that covers the fee but not the rent still leaves a
// brand-new user unable to trade, which is the exact moment abstraction is
// supposed to matter. deBridge's Solana source transactions create the ATAs
// they need, so this cost is inside the sponsored transaction rather than a
// separate step — but if a future path builds its own ATA, it must be
// sponsored too or the abstraction leaks.
//
// ── THE PART THAT IS NOT CODE ──
// Neither rail works without dashboard configuration, and both fail at RUNTIME
// rather than at compile time — `tsc` cannot see any of this:
//
//   SOLANA SPONSORSHIP
//     Privy Dashboard → Wallets → Solana → enable gas sponsorship, and fund
//     the sponsor account. An unfunded or disabled sponsor makes
//     `signAndSendTransaction({ options: { sponsor: true } })` fail, which is
//     why the client falls back rather than treating it as fatal.
//
//   EVM PAYMASTER
//     Privy Dashboard → Smart wallets → enable, choose the account type, and
//     set a bundler + paymaster URL FOR EACH CHAIN: 8453 (Base), 56 (BNB),
//     4663 (Robinhood). A chain with no paymaster configured silently falls
//     back to the user paying, or fails outright — there is no partial mode.
//
//     Provider coverage is the constraint here, not our code: Coinbase's
//     paymaster is Base-only and Circle's does not cover BNB, so a single
//     provider spanning all three means Pimlico or Alchemy. Robinhood Chain
//     (4663) is new enough that support must be confirmed per-provider rather
//     than assumed.
//
//     There is NO assertPaymasterCoverage() — an earlier version of this
//     comment pointed at one. It has never existed in any commit, and nothing
//     in this file or its callers verifies that a chain has a paymaster
//     configured before a gas-sponsored path is taken. Confirming coverage is
//     a manual dashboard step, per chain, and the failure mode when it is
//     skipped is the one described two paragraphs up: the user silently pays,
//     or the send fails outright. Written down rather than pointed at, because
//     a named check a reader cannot find reads as a check that already ran.

import { CHAINS, EVM_CHAINS, type SigmaChain } from "@/lib/wallets/chains";

/** Rent for one Associated Token Account, in lamports. */
export const ATA_RENT_LAMPORTS = 2_039_280n;

/** Typical Solana base fee for a single-signature transaction, in lamports. */
export const SOLANA_BASE_FEE_LAMPORTS = 5_000n;

export type GasMode =
  /** The platform pays; the user needs no native token. */
  | "sponsored"
  /** The user pays their own network fee. */
  | "user-pays";

/**
 * Is Solana sponsorship switched on for this deployment?
 *
 * A flag, not a probe — Privy exposes no "is sponsorship configured" query, so
 * the only way to find out is to try. This gates whether we ATTEMPT it; the
 * client still falls back if the attempt fails, because a disabled sponsor and
 * an unfunded one are indistinguishable from the browser.
 */
export function solanaSponsorshipEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SOLANA_SPONSOR === "1";
}

/**
 * Is EVM gas sponsorship switched on for this deployment?
 *
 * ── WHY THIS IS A FLAG AND NOT AN ATTEMPT ──
 * Privy does NOT degrade gracefully here. Passing `sponsor: true` when smart
 * wallets are disabled on the app makes `sendTransaction` REJECT — it does not
 * fall back to the user paying. That cost a live withdrawal attempt: the swap
 * beside it succeeded precisely because it never asked for sponsorship.
 *
 * The Solana flag above can afford to be optimistic because that path catches
 * the failure and retries unsponsored. On EVM the failure surfaces to the user
 * as a dead end, so we only ask when it is actually configured.
 *
 * Verified against the account: GET auth.privy.io/api/v1/apps/<id> reports
 * `smart_wallet_config: {"enabled": false}`. Enabling it is dashboard work —
 * smart wallets ON, plus a bundler and paymaster URL per chain — after which
 * set NEXT_PUBLIC_EVM_SPONSOR=1.
 *
 * NOTE this sponsors the SMART ACCOUNT, which has a different address from the
 * embedded EOA that holds deposits. Turning it on does not make EOA transfers
 * free; that needs the funds to live on the smart account.
 */
export function evmSponsorshipEnabled(): boolean {
  return process.env.NEXT_PUBLIC_EVM_SPONSOR === "1";
}

/**
 * Paymaster context passed to every EVM UserOperation.
 *
 * Shape is provider-specific: Pimlico expects `{ sponsorshipPolicyId }`,
 * Alchemy `{ policyId }`. Left empty when unset so a misconfigured deployment
 * degrades to "no policy" rather than sending a malformed context that the
 * bundler rejects with an opaque error.
 */
export function paymasterContext(): Record<string, unknown> {
  const policy = process.env.NEXT_PUBLIC_PAYMASTER_POLICY_ID;
  const provider = process.env.NEXT_PUBLIC_PAYMASTER_PROVIDER;
  if (!policy) return {};
  return provider === "alchemy"
    ? { policyId: policy }
    : { sponsorshipPolicyId: policy };
}

/** EVM chain ids we expect a paymaster to cover. */
export const SPONSORED_EVM_CHAIN_IDS: number[] = EVM_CHAINS.map(
  (c) => CHAINS[c].evmChainId
).filter((id): id is number => id !== null);

export type CoverageReport = {
  chain: SigmaChain;
  chainId: number;
  /** Null when we have not verified it — NOT the same as "supported". */
  covered: boolean | null;
  note?: string;
};

/**
 * What we actually know about paymaster coverage, per chain.
 *
 * Deliberately reports `null` rather than `true` for anything unverified. A
 * confident "supported" that turns out to be false surfaces as a user's trade
 * failing at signing time with a bundler error, which is the worst place to
 * discover it. Run the probe in `scripts/check-paymaster.ts` against a real
 * bundler URL to turn a null into a boolean.
 */
export function paymasterCoverage(): CoverageReport[] {
  return EVM_CHAINS.map((chain) => {
    const chainId = CHAINS[chain].evmChainId;
    if (chainId === null) return { chain, chainId: 0, covered: false };
    return {
      chain,
      chainId,
      covered: null,
      note:
        chain === "robinhood"
          ? "Chain 4663 launched 2026-07-01; paymaster support must be confirmed with your provider, not assumed."
          : "Confirm the bundler/paymaster URL is set for this chain in the Privy dashboard.",
    };
  });
}

/**
 * What the user is told they will pay.
 *
 * Kept as a function rather than a constant because the honest answer differs
 * per chain and per configuration, and the UI should never claim "free" for a
 * path that is about to ask for SOL.
 */
export function gasModeFor(chain: SigmaChain): GasMode {
  if (chain === "solana") {
    return solanaSponsorshipEnabled() ? "sponsored" : "user-pays";
  }
  // EVM: "sponsored" only when the paymaster path is actually switched on
  // (NEXT_PUBLIC_EVM_SPONSOR=1, the same flag every EVM send reads). Today the
  // embedded EOA signs and pays its own gas in native ETH, so answering
  // "sponsored" unconditionally would let trade copy promise free gas that the
  // send then charges for.
  return evmSponsorshipEnabled() ? "sponsored" : "user-pays";
}
