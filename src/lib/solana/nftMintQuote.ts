import "server-only";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { mintFeeLamports } from "@/lib/solana/nftCore";

/**
 * The server's USD → lamports for a mint price, at the live oracle rate.
 *
 * The price is USD-denominated (Collection.mintPriceMicroUsd — the display
 * fiction's one honest figure); what the buyer pays is SOL, converted HERE at
 * submit time and locked into the transaction the buyer signs. The same
 * function prices the quote the client builds from and the check the submit
 * route re-runs, so the two can only differ by the rate moving in between —
 * which is what the tolerance is for.
 */
export type MintQuote = {
  priceMicroUsd: bigint;
  priceLamports: bigint;
  feeLamports: bigint;
  feeMicroUsd: bigint;
  solUsd: number;
};

export async function quoteMintLamports(priceMicroUsd: bigint): Promise<MintQuote> {
  if (priceMicroUsd === 0n) return { priceMicroUsd, priceLamports: 0n, feeLamports: 0n, feeMicroUsd: 0n, solUsd: 0 };
  const solUsd = await fetchSolUsd(); // throws when the oracle is down: fail closed
  const usdMicrosPerSol = BigInt(Math.round(solUsd * 1_000_000));
  // micro-USD → lamports: (microUsd * 1e9) / usdMicrosPerSol, division last,
  // rounded UP — the creator must never receive less than the USD price
  // because of integer truncation (the buyer overpays by at most 1 lamport).
  const num = priceMicroUsd * 1_000_000_000n;
  const priceLamports = (num + usdMicrosPerSol - 1n) / usdMicrosPerSol;
  const feeLamports = mintFeeLamports(priceLamports);
  const feeMicroUsd = (feeLamports * usdMicrosPerSol) / 1_000_000_000n;
  return { priceMicroUsd, priceLamports, feeLamports, feeMicroUsd, solUsd };
}

/** How far the lamports a buyer locked in may sit from the rate at submit.
 *  SOL moves; a quote built 60 s before submit should not be refused for a
 *  normal tick, but a client cannot talk the price down by more than this. */
export const MINT_PRICE_TOLERANCE_BPS = 300; // 3%

export function withinTolerance(paid: bigint, expected: bigint): boolean {
  if (expected === 0n) return paid === 0n;
  const diff = paid > expected ? paid - expected : expected - paid;
  return diff * 10_000n <= expected * BigInt(MINT_PRICE_TOLERANCE_BPS);
}

/** The USD price a paid mint charges, or null when the collection has no SOL
 *  leg at all. A null `mintPriceMicroUsd` is NOT "free": it was free only when
 *  the legacy `mintPrice` is zero too (a collection created with a blank
 *  price). A drop priced in DIAMONDS or in legacy lamports has a non-zero
 *  `mintPrice` and no USD figure — treating it as 0 minted it for the network
 *  fee alone (audit F011), so both mint routes refuse it instead. */
export function mintPriceMicroUsdOrNull(c: { mintPriceMicroUsd: bigint | null; mintPrice: bigint }): bigint | null {
  if (c.mintPriceMicroUsd != null) return c.mintPriceMicroUsd;
  return c.mintPrice === 0n ? 0n : null;
}
