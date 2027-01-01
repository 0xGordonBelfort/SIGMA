// Spot orders: every address that is the account's, for proving a fill.
//
// A fill is "a trade by one of the OWNER's wallets", so this list decides
// whose trades can prove an order. Two rules follow from that.
//
// ── EVERY ADDRESS ON THE ACCOUNT, BY KIND OF CHAIN ──
// The Wallet rows (written only by POST /api/wallets/link, after the wallet
// provider has said the wallet is this account's) and the two older columns
// on the account itself. Matched by the ADDRESS and by whether it is a Solana
// or an EVM one, never by the network a row was filed under: a launch trades
// on the app's own cluster while the account's Solana row is filed under the
// main network's name, and one EVM address is the same wallet on every EVM
// chain. `resolveAllWallets` (src/lib/wallets/resolve.ts) answers a different
// question, "which address does Sigma pay", and leaves out rows that proof
// must count.
//
// ── A FAILED READ IS NOT AN EMPTY LIST ──
// An empty list reads as "none of this account's wallets made that trade",
// and that answer lets an order go. So a database error is THROWN, for the
// caller to turn into "could not be read", and is never swallowed into [].

import "server-only";
import { prisma } from "@/lib/prisma";
import { isValidSolana } from "@/lib/wallets";

export interface AccountAddresses {
  /** Base58, exactly as stored: a Solana address is case-significant. */
  solana: string[];
  /** Lower case, as the Wallet table stores them. */
  evm: string[];
}

export async function accountAddresses(userId: string): Promise<AccountAddresses> {
  const [wallets, user] = await Promise.all([
    prisma.wallet.findMany({ where: { userId }, select: { address: true, chainType: true } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { embeddedWalletAddress: true, walletAddress: true },
    }),
  ]);

  const solana = new Set<string>();
  const evm = new Set<string>();
  for (const w of wallets) {
    if (w.chainType === "EVM") evm.add(w.address.toLowerCase());
    else solana.add(w.address);
  }

  // The two older columns are Solana columns (resolve.ts: "the legacy columns
  // only ever held Solana addresses"), and an account from before the Wallet
  // table may have nothing else. Only a real Solana address is taken from
  // them: an EVM address that strayed into one was never confirmed by the
  // wallet provider, and nothing else in the app treats it as the account's.
  for (const legacy of [user?.embeddedWalletAddress, user?.walletAddress]) {
    if (typeof legacy === "string" && isValidSolana(legacy)) solana.add(legacy);
  }

  return { solana: [...solana], evm: [...evm] };
}
