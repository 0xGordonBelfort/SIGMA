// Sigma Perps — the card / Apple Pay ON-RAMP into the tester's own embedded
// EVM wallet, on the chain the perps deposit sources from (CCTP_ROUTES). Pure
// and isomorphic; the Privy bridge (PrivySdkHost `fundPerpsWallet`) is the one
// caller, and it opens Privy's EVM fundWallet with exactly what
// buildOnrampRequest returns.
//
// MAINNET ONLY, AND UNREACHABLE TODAY. Privy's card providers (MoonPay,
// Coinbase Onramp) list no testnet chain: for Arbitrum Sepolia (421614) the
// funding screen offers no card or Apple Pay method at all, and Privy's docs
// say testnets are not supported for `chain`. So the request is refused on
// the test network, and config.ts pins PERPS_NETWORK to "testnet": nothing
// here can run until that pin is lifted on the founder's go-ahead.
//
// REFUSALS (each before Privy is asked):
//   - any network but mainnet;
//   - any chain but the pinned one for the network (the deposit's source
//     chain, Arbitrum One 42161): Privy's on-ramp silently falls back to
//     Ethereum mainnet for chains it does not know (PrivySdkHost's bsc /
//     Robinhood caveat), so the chain is never left to it;
//   - a destination that is not the user's own EMBEDDED EVM wallet: the
//     address is resolved from the wallet list here, never taken from the
//     caller, and the caller's expected address must match it;
//   - an amount that is not a plain dollar figure of at least the deposit
//     floor.
// After the funds land in the wallet, the existing Deposit (hl/deposit.ts,
// unchanged) moves them into the perps account.
import { PERPS_NETWORK, type PerpsNetwork } from "../config";
import { CCTP_ROUTES, MIN_DEPOSIT_USD, unitsToUsd, usdToUnits } from "./deposit";

const refuse = (why: string): never => {
  throw new Error(`Refused to fund: ${why}`);
};

/** The one chain the on-ramp may fund on, per network; null = no on-ramp. */
export const ONRAMP_CHAIN_IDS: Record<PerpsNetwork, number | null> = {
  // Privy offers no card methods for Arbitrum Sepolia.
  testnet: null,
  // Where the perps deposit sources from, so what is bought can be deposited.
  mainnet: CCTP_ROUTES.mainnet.chainId,
};

/** The asset the on-ramp buys. Shown to users as dollars. */
export const ONRAMP_ASSET = "USDC" as const;

/** The on-ramp's chain for `network`, or null when there is none. */
export function onrampChainId(network: PerpsNetwork = PERPS_NETWORK): number | null {
  return ONRAMP_CHAIN_IDS[network] ?? null;
}

/** Whether the card / Apple Pay option is open on `network`. */
export function onrampAvailable(network: PerpsNetwork = PERPS_NETWORK): boolean {
  return network === "mainnet" && onrampChainId(network) !== null;
}

/** A wallet as the root (EVM-only) useWallets() lists it. */
export interface OnrampWallet {
  address: string;
  walletClientType?: string;
}

const EMBEDDED = new Set(["privy", "privy-v2"]);
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** The user's own embedded EVM wallet: the FIRST embedded entry, the same one
 *  findEmbeddedWallet picks for the perps account. Refused when there is
 *  none, or when it is not the address the caller expects. */
export function onrampTarget(wallets: readonly OnrampWallet[], expected: string): string {
  const embedded = (wallets ?? []).find((w) => EMBEDDED.has(w?.walletClientType ?? ""));
  if (!embedded) return refuse("there is no embedded wallet.");
  const own = String(embedded.address).toLowerCase();
  if (!ADDRESS.test(own)) return refuse("the embedded wallet is not an address.");
  if (String(expected ?? "").toLowerCase() !== own) return refuse("only your own wallet can be funded.");
  return own;
}

export interface OnrampRequest {
  /** The embedded wallet, lowercase. */
  address: string;
  chainId: number;
  asset: typeof ONRAMP_ASSET;
  /** Dollars as a plain string ("25.5"). */
  amount: string;
}

/** What Privy's fundWallet is opened with, or a refusal. */
export function buildOnrampRequest(args: {
  wallets: readonly OnrampWallet[];
  expected: string;
  chainId: number;
  amount: string;
  network?: PerpsNetwork;
}): OnrampRequest {
  const network = args.network ?? PERPS_NETWORK;
  if (network !== "mainnet") return refuse("card payments are not available on the test network.");
  const pinned = onrampChainId(network);
  if (pinned === null || args.chainId !== pinned) return refuse("that chain is not the pinned one.");
  const address = onrampTarget(args.wallets, args.expected);
  const units = usdToUnits(String(args.amount ?? ""));
  if (units === null) return refuse("the amount is not a plain dollar figure.");
  if (units < BigInt(MIN_DEPOSIT_USD) * 1_000_000n) return refuse(`the smallest amount is $${MIN_DEPOSIT_USD}.`);
  return { address, chainId: pinned, asset: ONRAMP_ASSET, amount: unitsToUsd(units) };
}

/** Privy's answer when funding is switched off in its dashboard. */
export const ONRAMP_NOT_ENABLED = /wallet funding is not enabled/i;
