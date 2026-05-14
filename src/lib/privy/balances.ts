// Balance helpers for the Sigma embedded wallet.
//
// Privy stores the wallet's keypair; we just need the public address
// to query balances. We hit a Solana RPC directly with @solana/web3.js
// + @solana/spl-token rather than going through Privy because:
//   1. Privy's balance API is rate-limited and lacks SPL fidelity
//   2. We already use the same RPC for Super Chat USDC verification
//
// USDC is an SPL token with mint `EPjFWdd5...` — we look up the
// associated token account for the user, then read its uiAmount.
// SOL is read directly via getBalance / lamports → SOL.
//
// All functions are SAFE for parallel calls (the RPC will simply
// queue them) and return null on failure rather than throwing — the
// UI shows "—" for missing data instead of breaking.

import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddress } from "@solana/spl-token";

const SOLANA_RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  "https://api.mainnet-beta.solana.com";

const USDC_MINT_RAW =
  process.env.NEXT_PUBLIC_USDC_MINT ??
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** Lazily-built Connection so we don't open an RPC socket during SSR. */
let _conn: Connection | null = null;
function conn() {
  if (!_conn) _conn = new Connection(SOLANA_RPC_URL, "confirmed");
  return _conn;
}

/** Read the user's SOL balance in whole SOL units (e.g. 1.234). */
export async function fetchSolBalance(
  walletAddress: string
): Promise<number | null> {
  try {
    const lamports = await conn().getBalance(new PublicKey(walletAddress));
    return lamports / LAMPORTS_PER_SOL;
  } catch (err) {
    console.warn("[balances] fetchSolBalance failed", err);
    return null;
  }
}

/** Read the user's USDC balance in dollar-denominated units. Returns 0
 *  when the user has no associated token account yet (which is the
 *  default state for a freshly minted Privy wallet — they haven't
 *  funded it). */
export async function fetchUsdcBalance(
  walletAddress: string
): Promise<number | null> {
  try {
    const owner = new PublicKey(walletAddress);
    const mint = new PublicKey(USDC_MINT_RAW);
    const ata = await getAssociatedTokenAddress(mint, owner);
    const balance = await conn().getTokenAccountBalance(ata);
    // uiAmount is the human-readable decimal (USDC has 6 decimals,
    // so 1.5 USDC reads as 1.5 here).
    return balance.value.uiAmount ?? 0;
  } catch (err) {
    // Most common failure mode: the ATA doesn't exist yet because the
    // user hasn't received any USDC. Treat that as a $0 balance.
    const msg = (err as { message?: string }).message ?? "";
    if (msg.includes("could not find account")) return 0;
    console.warn("[balances] fetchUsdcBalance failed", err);
    return null;
  }
}

/** Convenience that fetches both balances in parallel. */
export async function fetchSigmaWalletBalances(walletAddress: string) {
  const [usdcBalance, solBalance] = await Promise.all([
    fetchUsdcBalance(walletAddress),
    fetchSolBalance(walletAddress),
  ]);
  return { usdcBalance, solBalance };
}
