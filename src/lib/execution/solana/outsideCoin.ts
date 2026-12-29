// Whose market is this Solana coin's?
//
// A coin launched here trades on its own curve and then in its own pool, with
// its fee split, its golden hour and Sigma's liquidity. Sent to an outside
// venue, the same trade would pay somebody else's makers and skip all of it. So
// the one answer that lets a trade leave is given only after looking in every
// place a launch leaves a trace, and a question that could not be asked throws:
// it is never a "no".

import { PublicKey, type Connection } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { USDC_MINT } from "@/lib/execution/solana/venues";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import { deriveSigmaMarket, SIGMA_PROGRAM_ID } from "@/lib/solana/programs";

export type CoinMarket =
  /** It was launched on Sigma, or has a pool with us. */
  | "sigma"
  /** Neither. */
  | "outside"
  /** Not the address of anything that could be bought: the dollars themselves,
   *  or no address at all. */
  | "none";

/**
 * `connection` is the network the dollars are on.
 *
 * The chain is asked as well as the database. The launch's row is written after
 * the coin exists, by a request of its own that can fail; the curve is made with
 * the coin, in the same transaction.
 */
export async function marketOf(mint: string, connection: Connection): Promise<CoinMarket> {
  let coin: PublicKey;
  try {
    coin = new PublicKey(mint);
  } catch {
    return "none";
  }
  if (mint === USDC_MINT) return "none";

  // Without its program's address nobody can tell whether a curve or a pool of
  // ours is there.
  if ([SIGMA_PROGRAM_ID, DEX_PROGRAM_ID].some((p) => p.equals(PublicKey.default))) {
    throw new Error("Sigma's launchpad or DEX has no address on this network, so no coin can be told to be outside");
  }
  const [launch, accounts] = await Promise.all([
    prisma.tokenLaunch.findUnique({ where: { mint }, select: { id: true } }),
    connection.getMultipleAccountsInfo([deriveSigmaMarket(coin)[0], deriveDexPool(coin)[0]], "confirmed"),
  ]);
  // Anybody can send SOL to an address; only the program can own what is there.
  const [curve, pool] = accounts;
  return launch || curve?.owner.equals(SIGMA_PROGRAM_ID) || pool?.owner.equals(DEX_PROGRAM_ID)
    ? "sigma"
    : "outside";
}
