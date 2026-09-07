import "server-only";

import { platformFeeTotal } from "@/lib/ledger/accounts";
import { nativeToMicroUsd } from "@/lib/gas/usdQuote";
import { CHAINS } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";

/**
 * The treasury, both chains, in ONE USD number.
 *
 * ── WHY THIS IS THREE NUMBERS AND NOT ONE BALANCE ──
 * Sigma's treasury income arrives in three different states and conflating them
 * would overstate what is actually spendable:
 *
 *   BOOKED    — already in the USD ledger (LedgerAccount PLATFORM_FEE). This is
 *               the cross-chain intent fee, posted by settlement.ts.
 *   UNCLAIMED — earned on chain and sitting in a contract's `claimable` mapping
 *               or a Solana treasury wallet, not yet swept. Real, but it has
 *               not moved.
 *   TOTAL     — the sum, which is the honest "what has Sigma earned" figure.
 *
 * ── IT FAILS CLOSED ──
 * Every native figure is converted through nativeToMicroUsd, which returns
 * `ok:false` when the rate is unavailable. When any leg cannot be priced the
 * whole report is marked `degraded` and that leg is `null` — NOT zero. A zero
 * would read as "no revenue" on a dashboard, which is the one wrong answer that
 * looks like a right one. This is the product's fail-closed rule applied to the
 * revenue surface rather than only to trading.
 *
 * ── FIRST CONSUMER OF platformFeeTotal() ──
 * That function has carried a comment saying it had no callers and warning that
 * the first revenue dashboard is exactly where the single-shard mistake gets
 * made (FEE_SHARDS is 16, so reading one row under-reports by up to 16x while
 * looking plausible). This is that first caller, and it imports rather than
 * re-derives — which is what the warning asked for.
 */

export type TreasuryLeg = {
  chain: "solana" | "robinhood";
  /** Unclaimed on-chain balance in micro-USD, or null when unpriceable. */
  unclaimedMicroUsd: bigint | null;
  /** Why it is null. Present only when it is. */
  reason?: string;
};

export type TreasuryReport = {
  bookedMicroUsd: bigint;
  legs: TreasuryLeg[];
  /** booked + every priceable leg. null when ANY leg failed — a partial total
   *  presented as a total is the same lie as a zero. */
  totalMicroUsd: bigint | null;
  degraded: boolean;
};

const CLAIMABLE_ABI = [
  {
    type: "function",
    name: "claimable",
    stateMutability: "view",
    inputs: [{ name: "who", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

/** Unclaimed EVM treasury wei across the contracts that credit it. */
async function evmUnclaimedWei(treasury: `0x${string}`): Promise<bigint | null> {
  const curve = launchpadAddress();
  if (!curve) return null;
  try {
    const { createPublicClient, http } = await import("viem");
    const meta = CHAINS.robinhood;
    const client = createPublicClient({
      chain: {
        id: meta.evmChainId as number,
        name: meta.label,
        nativeCurrency: { name: meta.nativeSymbol, symbol: meta.nativeSymbol, decimals: 18 },
        rpcUrls: { default: { http: [evmRpcUrl("robinhood")] } },
      },
      transport: http(),
    });
    // Only the curve today. Pools are per-token and enumerating them needs an
    // index this does not have — stated here rather than silently under-
    // reporting: pool-side treasury fees are NOT included in this figure.
    return await client.readContract({
      address: curve,
      abi: CLAIMABLE_ABI,
      functionName: "claimable",
      args: [treasury],
    });
  } catch {
    // A failed read is NOT zero. Returning null propagates to `degraded`.
    return null;
  }
}

export async function treasuryReport(): Promise<TreasuryReport> {
  const booked = await platformFeeTotal();
  const legs: TreasuryLeg[] = [];

  // ── Robinhood ──
  const evmTreasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM;
  if (evmTreasury && /^0x[0-9a-fA-F]{40}$/.test(evmTreasury)) {
    const wei = await evmUnclaimedWei(evmTreasury as `0x${string}`);
    if (wei === null) {
      legs.push({
        chain: "robinhood",
        unclaimedMicroUsd: null,
        reason: "Could not read the on-chain claim (RPC unavailable, or the launchpad is not deployed).",
      });
    } else {
      const priced = await nativeToMicroUsd("ROBINHOOD", wei);
      legs.push(
        priced.ok
          ? { chain: "robinhood", unclaimedMicroUsd: priced.microUsd }
          : { chain: "robinhood", unclaimedMicroUsd: null, reason: "ETH/USD rate unavailable." }
      );
    }
  } else {
    legs.push({
      chain: "robinhood",
      unclaimedMicroUsd: null,
      reason: "NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set.",
    });
  }

  // ── Solana ──
  // The treasury is a plain wallet, so its unclaimed balance IS its lamport
  // balance — the program pays it directly rather than accruing a claim. It is
  // read through the same conversion so both chains land in one unit.
  const solTreasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY;
  if (!solTreasury) {
    legs.push({
      chain: "solana",
      unclaimedMicroUsd: null,
      reason: "NEXT_PUBLIC_PLATFORM_TREASURY is not set.",
    });
  } else {
    try {
      const { Connection, PublicKey } = await import("@solana/web3.js");
      const rpc = process.env.SOLANA_MAINNET_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
      if (!rpc) throw new Error("no Solana RPC configured");
      const lamports = await new Connection(rpc, "confirmed").getBalance(new PublicKey(solTreasury));
      const priced = await nativeToMicroUsd("SOLANA", BigInt(lamports));
      legs.push(
        priced.ok
          ? { chain: "solana", unclaimedMicroUsd: priced.microUsd }
          : { chain: "solana", unclaimedMicroUsd: null, reason: "SOL/USD rate unavailable." }
      );
    } catch (e) {
      legs.push({
        chain: "solana",
        unclaimedMicroUsd: null,
        reason: `Could not read the treasury balance: ${(e as Error).message}`,
      });
    }
  }

  const degraded = legs.some((l) => l.unclaimedMicroUsd === null);
  const totalMicroUsd = degraded
    ? null
    : booked + legs.reduce((a, l) => a + (l.unclaimedMicroUsd ?? 0n), 0n);

  return { bookedMicroUsd: booked, legs, totalMicroUsd, degraded };
}
