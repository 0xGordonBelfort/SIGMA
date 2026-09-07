import { CHAINS } from "@/lib/wallets/chains";

/**
 * Where the EVM bonding-curve launchpad lives, and whether it exists yet.
 *
 * ── WHY A SEPARATE MODULE FROM THE SOLANA ONE ──
 * src/lib/solana/programs.ts resolves a PROGRAM ID and gates on a sentinel
 * pubkey. An EVM deployment is a contract ADDRESS on a specific chain id, and
 * the two cannot share a resolver without one of them pretending to be the
 * other. Keeping them apart also means a missing EVM address can never
 * accidentally disable the Solana launchpad, which is the failure mode a shared
 * "isConfigured" boolean invites.
 *
 * ── FAIL CLOSED ──
 * `launchpadAddress()` returns null when unset or malformed rather than a zero
 * address. A zero address is a valid-looking value that produces a transaction
 * which reverts at the user's expense; null lets the create flow refuse before
 * anything is signed, which is what the chain picker consumes.
 */

/** Deployed by `npm run deploy:evm:launchpad -- --execute`, then set here. */
const RAW = process.env.NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM;

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** The launchpad contract address, or null when this deployment has none. */
export function launchpadAddress(): `0x${string}` | null {
  if (!RAW || !ADDRESS_RE.test(RAW)) return null;
  // Never the zero address: that is what an unset .env line looks like after a
  // careless default, and it would sail through a regex check.
  if (/^0x0{40}$/.test(RAW)) return null;
  return RAW as `0x${string}`;
}

/** True when a Robinhood token launch can actually be created. */
export function isEvmLaunchpadConfigured(): boolean {
  return launchpadAddress() !== null;
}

/** The chain the EVM launchpad is deployed on. Read from the registry so the
 *  id cannot drift from src/lib/wallets/chains.ts. */
export const EVM_LAUNCHPAD_CHAIN_ID = CHAINS.robinhood.evmChainId as number;

/** Why the EVM launchpad is unavailable, or null when it is available. */
export function evmLaunchpadUnavailableReason(): string | null {
  if (isEvmLaunchpadConfigured()) return null;
  return (
    "Robinhood launches need the bonding-curve contract deployed on chain " +
    `${EVM_LAUNCHPAD_CHAIN_ID}. Deploy it with ` +
    "`npm run deploy:evm:launchpad -- --execute` and set " +
    "NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM to the address it prints."
  );
}
