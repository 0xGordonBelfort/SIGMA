// Where cash can be sent in from. Only the networks whose deposits are counted
// (wallets/chains `depositsWatched`): money that arrives on any other stays in
// the wallet and never becomes their balance.
//
// Pure; deposit.check.ts runs it.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { STABLE_ASSETS } from "@/lib/ledger/assets";
import { CHAINS, DEPOSIT_WATCHED_CHAINS, MONEY_CHAINS, type SigmaChain } from "@/lib/wallets/chains";

export interface DepositNetwork {
  chain: SigmaChain;
  name: string;
  /** The dollar that is counted there: not USDC on every one of them. */
  coin: string;
  plate: DexChain;
}

/** The founder's order (2026-12-24): Robinhood first, then Solana. */
const ORDER: readonly SigmaChain[] = ["robinhood", "solana", "ethereum", "bsc", "base"];

/** Robinhood goes by its name alone, without "Chain" (founder, 2026-12-26). */
export function depositNetworks(every = false): DepositNetwork[] {
  return ORDER.filter((c) => every || (DEPOSIT_WATCHED_CHAINS.includes(c) && MONEY_CHAINS.includes(c))).map((chain) => ({
    chain,
    name: chain === "robinhood" ? "Robinhood" : CHAINS[chain].label,
    coin: STABLE_ASSETS[chain].symbol,
    plate: chain === "bsc" ? "bnb" : (chain as DexChain),
  }));
}

/** What the exchanges in the list send dollars out on (looked up 2026-12-26:
 *  Robinhood, Kraken and Crypto.com say so themselves, the others are from
 *  notices and guides), and the one network more that two of them have. */
const EXCHANGES_SEND: readonly SigmaChain[] = ["solana", "ethereum", "base"];
const THEIR_OWN: Readonly<Record<string, SigmaChain>> = { Robinhood: "robinhood", Binance: "bsc" };

/** The networks an exchange can send on, of those a deposit is counted on. */
export function networksFrom(exchange: string, networks: readonly DepositNetwork[]): DepositNetwork[] {
  return networks.filter((n) => EXCHANGES_SEND.includes(n.chain) || n.chain === THEIR_OWN[exchange]);
}
