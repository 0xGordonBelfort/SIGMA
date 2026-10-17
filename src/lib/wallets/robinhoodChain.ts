import { defineChain } from "viem";

import { CHAINS, ROBINHOOD_IS_TESTNET } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";

/**
 * Robinhood Chain (4663) as a viem `Chain`.
 *
 * ── WHY THIS FILE EXISTS ──
 * Every other EVM chain Sigma supports has a `viem/chains` export — base, bsc,
 * mainnet, hyperEvm — so `supportedChains` in PrivySdkHost could just import
 * them. Robinhood has none, and the consequence was not cosmetic: Privy needs a
 * chain DECLARED to sign or send on it, so with 4663 missing the app could not
 * produce a Robinhood transaction at all. An ERC-721 deployed to 4663 and a
 * fully written mint adapter would both still have been dead, because nothing
 * could sign for them. That was the second of the two independent blockers on
 * Robinhood NFT launch; this closes it.
 *
 * ── SINGLE SOURCE, NOT A SECOND ONE ──
 * The id, name and explorer are read from `CHAINS.robinhood`
 * (src/lib/wallets/chains.ts) and the RPC from `evmRpcUrl("robinhood")` rather
 * than retyped here. A hand-typed 4663 in a second file is exactly the drift
 * that registry exists to prevent — and a wrong chain id does not fail loudly,
 * it signs for the wrong network.
 *
 * ── FACTS, VERIFIED AGAINST THE CHAIN ──
 * Arbitrum Orbit L2, mainnet since 2026-07-01. Native currency is ETH with 18
 * decimals and NO token of its own, which is why `nativeCurrency` below is ETH
 * rather than a chain-specific symbol. `eth_chainId` returns 0x1237 = 4663
 * (the probe is recorded at src/lib/wallets/chains.ts:124-131).
 *
 * ⚠️ WITHDRAWALS TO L1 CARRY ARBITRUM'S 7-DAY FRAUD-PROOF CHALLENGE PERIOD.
 * That is a property of the rollup, not of this definition, and it has real
 * consequences for any surface that presents a Robinhood balance as instantly
 * spendable elsewhere. See the note in src/lib/ledger/assets.ts.
 */
export const robinhoodChain = defineChain({
  id: CHAINS.robinhood.evmChainId as number,
  // True under NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet (chains.ts). Wallet UIs
  // read it; nothing in the app branches on it — the registry already did.
  testnet: ROBINHOOD_IS_TESTNET,
  name: CHAINS.robinhood.label,
  nativeCurrency: {
    name: "Ether",
    symbol: CHAINS.robinhood.nativeSymbol,
    decimals: 18,
  },
  rpcUrls: {
    default: { http: [evmRpcUrl("robinhood")] },
  },
  blockExplorers: {
    default: {
      name: "Robinhood Explorer",
      // CHAINS.robinhood.explorerTxUrl is the ".../tx/" prefix the app appends
      // hashes to; viem wants the site root, so trim the trailing segment
      // rather than keeping a second literal that could drift from it.
      url: CHAINS.robinhood.explorerTxUrl.replace(/\/tx\/$/, ""),
    },
  },
});
