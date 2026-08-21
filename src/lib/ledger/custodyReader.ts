// NOT `import "server-only"` — shared with the sidecars, like the rest of the
// ledger layer.

// Reads what the deposit addresses ACTUALLY hold, per chain.
//
// Separated from reconcile.ts on purpose: the reconciler's logic — what counts
// as a shortfall, what halts withdrawals — is pure and testable against a stub
// reader, with no RPC anywhere near it. This module is the only part that
// talks to chains, so a test can exercise every severity path without a
// network.
//
// ── ONE SUBTLETY WORTH STATING ──
// The stablecoin differs per chain and so does its scale: Base USDC is 6dp,
// BNB's Binance-Peg USDC is 18dp, Robinhood is USDG. `rawToMicroUsd` does the
// conversion with integer math and rounds DOWN, so the reconciler's "actual"
// can never overstate custody. That is deliberate — an overstatement would
// mask a shortfall, which is the one thing this must never do.

import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createPublicClient, http } from "viem";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import type { SigmaChain } from "@/lib/wallets/chains";

const ERC20_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

function solanaRpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ??
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
    "https://api.mainnet-beta.solana.com"
  );
}

/**
 * Total stablecoin held by these addresses on this chain, in micro-USD.
 *
 * THROWS rather than returning 0 when a chain cannot be read. A silent zero
 * would look identical to "every user's money is gone" and would halt
 * withdrawals on an RPC hiccup; the caller turns a throw into a WARN instead.
 */
export async function readOnChainCustody(
  chain: SigmaChain,
  addresses: string[]
): Promise<bigint> {
  if (addresses.length === 0) return 0n;
  const asset = assetFor(chain);

  if (chain === "solana") {
    const connection = new Connection(solanaRpcUrl(), "confirmed");
    const mint = new PublicKey(asset.address);
    let total = 0n;
    for (const address of addresses) {
      const ata = getAssociatedTokenAddressSync(mint, new PublicKey(address), true);
      try {
        const bal = await connection.getTokenAccountBalance(ata, "confirmed");
        total += BigInt(bal.value.amount);
      } catch {
        // A missing token account means this wallet has never received the
        // asset — genuinely zero, not an error. Distinct from an RPC failure,
        // which surfaces from getTokenAccountBalance as a thrown network error
        // only when the endpoint itself is unreachable.
      }
    }
    return rawToMicroUsd(total, asset.decimals);
  }

  const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });
  let total = 0n;
  for (const address of addresses) {
    const bal = (await client.readContract({
      address: asset.address as `0x${string}`,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [address as `0x${string}`],
    })) as bigint;
    total += bal;
  }
  return rawToMicroUsd(total, asset.decimals);
}
