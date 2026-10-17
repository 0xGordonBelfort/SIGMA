// The one place a reader says "Robinhood rows of MY network".
//
// The chain registry's `robinhood` slug is network-selectable
// (NEXT_PUBLIC_ROBINHOOD_NETWORK — src/lib/wallets/chains.ts): local and beta
// point it at the testnet (46630), production at mainnet (4663). The two share
// one database, and a TokenLaunch row says `chain: "robinhood"` for both, so a
// row written on the testnet-pointed beta would otherwise surface on production
// as a mainnet launch whose addresses have no code there.
//
// The record route stamps `evmChainId` with the active network's id at
// creation; every reader that can return Robinhood rows ANDs one of the two
// fragments below into its `where`. Solana rows carry NULL and pass the mixed
// filter untouched. A Robinhood row with NULL (none exist — the table had zero
// rows when the column landed on 2026-10-17) is excluded everywhere: an
// address of unknown network is not shown as one of ours.
//
// scripts/verify-robinhood-network.ts §4 pins that every `tokenLaunch.findMany`
// which is not already Solana-only references one of these names.
import { EVM_LAUNCHPAD_CHAIN_ID } from "@/lib/evm/launchpadConfig";

/** For a query that mixes chains: every non-Robinhood row, plus the Robinhood
 *  rows of the active network. */
export const ROBINHOOD_NETWORK_FILTER = {
  OR: [{ chain: { not: "robinhood" } }, { chain: "robinhood", evmChainId: EVM_LAUNCHPAD_CHAIN_ID }],
} as const;

/** For a query that is Robinhood-only: the rows of the active network. */
export const ROBINHOOD_ROWS_OF_THIS_NETWORK = {
  chain: "robinhood",
  evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
} as const;

/** What the record route stamps on a new Robinhood row. */
export const ACTIVE_EVM_CHAIN_ID = EVM_LAUNCHPAD_CHAIN_ID;
