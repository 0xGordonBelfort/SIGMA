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
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import type { SigmaChain } from "@/lib/wallets/chains";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

const ERC20_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

/** Verified once per process — the genesis hash cannot change under us. */
let clusterChecked = false;

/**
 * Refuse to read custody from the WRONG CHAIN.
 *
 * `.env` pins SOLANA_RPC_URL at DEVNET for the app's own DEX, while the ledger
 * and assets.ts are MAINNET. Pointed at devnet, every lookup of the mainnet
 * USDC mint finds no account and returns a legitimate zero — so this module
 * reported that the platform held NOTHING and owed everything, a CRITICAL
 * shortfall, with no error anywhere to explain it.
 *
 * That is not a read failure the caller can downgrade; it is a successful read
 * of somewhere else. The only safe move is to refuse, which the caller turns
 * into a WARN. The intent watcher already does this before scanning
 * (assertSolanaCluster); custody was reading unguarded.
 */
async function assertMainnet(connection: Connection): Promise<void> {
  if (clusterChecked) return;
  const genesis = await connection.getGenesisHash();
  const expected = SOLANA_MAINNET_CAIP2.split(":")[1];
  if (genesis.slice(0, expected.length) !== expected) {
    throw new Error(
      `custody: SOLANA_RPC_URL is NOT mainnet (genesis ${genesis.slice(0, 12)}…). ` +
        `assets.ts holds mainnet-only addresses, so any balance read here would ` +
        `be a zero from the wrong chain and would look like a total shortfall.`
    );
  }
  clusterChecked = true;
}

// Mainnet RPC comes from @/lib/solana/mainnetRpc — see the import.
//
// This file used to carry its own resolver that ended
// `?? SOLANA_RPC_URL ?? NEXT_PUBLIC_SOLANA_RPC_URL ?? <public mainnet>`.
// That trailing devnet pair is precisely what mainnetRpc.ts exists to forbid:
// .env pins SOLANA_RPC_URL to DEVNET for the app's own launchpad and DEX, so
// on any host where it is set, this money path silently resolved to the wrong
// cluster. Four copies of that resolver had drifted apart; this is one of them.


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
    const connection = new Connection(mainnetRpcUrl(), "confirmed");
    await assertMainnet(connection);
    const mint = new PublicKey(asset.address);
    let total = 0n;
    for (const address of addresses) {
      const ata = getAssociatedTokenAddressSync(mint, new PublicKey(address), true);
      // ── "NO ACCOUNT" AND "COULD NOT ASK" MUST NOT SHARE A BRANCH ──
      // This was one try/catch around getTokenAccountBalance whose catch
      // swallowed everything as "genuinely zero". It throws for BOTH a missing
      // account and a transport failure, so an RPC outage summed to zero across
      // every address and reported that all user funds were missing — the exact
      // outcome this file's own docblock says it exists to prevent.
      //
      // getAccountInfo separates them at the API level: it RETURNS null for an
      // account that does not exist, and THROWS only when the call itself
      // failed. So a throw here propagates, and the caller downgrades it to a
      // WARN instead of a phantom insolvency.
      const info = await connection.getAccountInfo(ata, "confirmed");
      if (info === null) continue; // never received this asset — a real zero
      const bal = await connection.getTokenAccountBalance(ata, "confirmed");
      total += BigInt(bal.value.amount);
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
