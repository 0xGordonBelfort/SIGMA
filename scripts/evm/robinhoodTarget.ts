/**
 * Which Robinhood chain a deploy script targets — mainnet by default, the
 * testnet with `--testnet`.
 *
 * The app's chain registry (src/lib/wallets/chains.ts) knows ONE Robinhood
 * chain, mainnet 4663, and the product reads money off it. The testnet is a
 * DEPLOY-TIME target only: it exists here, in scripts/evm, so that nothing in
 * src/ can ever route a user to it, and so that a deploy script can be
 * rehearsed with faucet ETH before it spends real ETH. The two are told apart
 * by chain id — every script asks the node its id and refuses a mismatch.
 *
 * Testnet facts (verified 2026-10-16 by eth_chainId against the RPC):
 *   chain id 46630 · https://rpc.testnet.chain.robinhood.com ·
 *   https://explorer.testnet.chain.robinhood.com — an Arbitrum Orbit chain
 *   like mainnet, gas in test ETH from the public faucets.
 */
import { defineChain, type Chain } from "viem";
import { robinhoodChain } from "../../src/lib/wallets/robinhoodChain";

export const robinhoodTestnetChain: Chain = defineChain({
  id: 46630,
  name: "Robinhood Chain Testnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.ROBINHOOD_TESTNET_RPC_URL ?? "https://rpc.testnet.chain.robinhood.com"] },
  },
  blockExplorers: {
    default: { name: "Robinhood Testnet Explorer", url: "https://explorer.testnet.chain.robinhood.com" },
  },
  testnet: true,
});

export const TESTNET = process.argv.includes("--testnet");

/** The chain this invocation deploys to. Read once; printed by every script.
 *  `--testnet` forces the testnet. Without it the target is whatever the
 *  registry's robinhood entry IS — mainnet unless the shell carries
 *  NEXT_PUBLIC_ROBINHOOD_NETWORK=testnet (chains.ts), in which case the
 *  registry chain is already the testnet. Either way the script prints the
 *  chain and asks the node its id before anything is signed. */
export function targetChain(): Chain {
  return TESTNET ? robinhoodTestnetChain : robinhoodChain;
}
