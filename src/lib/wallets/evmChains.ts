import { defineChain, type Chain } from "viem";
import { mainnet, sepolia } from "viem/chains";

import { CHAINS, ETHEREUM_IS_TESTNET } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";

/**
 * Ethereum as a viem `Chain`, following NEXT_PUBLIC_ETHEREUM_NETWORK
 * (src/lib/wallets/chains.ts): viem's `sepolia` when the registry points the
 * `ethereum` slug at Sepolia, viem's `mainnet` otherwise — with the RPC the
 * rest of the app reads (evmRpcUrl("ethereum")) so the browser and the server
 * talk to the same network the registry names.
 *
 * Kept out of chains.ts on purpose: chains.ts is imported by plain Node
 * sidecars and most of src/, and has no viem dependency today.
 */
export const ethereumChain: Chain = defineChain({
  ...(ETHEREUM_IS_TESTNET ? sepolia : mainnet),
  rpcUrls: { default: { http: [evmRpcUrl("ethereum")] } },
});

// The registry and viem must agree, or a signature lands on the wrong network.
if (ethereumChain.id !== CHAINS.ethereum.evmChainId) {
  throw new Error(
    `evmChains: viem ${ethereumChain.name} (${ethereumChain.id}) disagrees with the registry's ethereum entry (${CHAINS.ethereum.evmChainId})`
  );
}

/** The EVM mint chains (Prisma `MintChain`, minus SOLANA). */
export type EvmMintChain = "ROBINHOOD" | "ETHEREUM";

/** MintChain → the viem Chain the NFT contract lives on, on THIS deployment's
 *  network (Robinhood mainnet/testnet, Ethereum mainnet/Sepolia). */
export function evmChainForMintChain(chain: EvmMintChain): Chain {
  return chain === "ROBINHOOD" ? robinhoodChain : ethereumChain;
}

/** The inverse, by chain id: which mint chain a given id is on this
 *  deployment, or null when the id is not one of them. */
export function mintChainForEvmChainId(chainId: number): EvmMintChain | null {
  if (chainId === robinhoodChain.id) return "ROBINHOOD";
  if (chainId === ethereumChain.id) return "ETHEREUM";
  return null;
}
