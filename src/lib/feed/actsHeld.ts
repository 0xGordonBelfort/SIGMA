import "server-only";

// What a trade was in, as a row of the phone's Home names it. A stock, a coin from outside and a
// perps market are a profile's own (profile/book.ts), so that one trade has one name and the same
// figures on both pages. A launch is read by its address here, whoever traded it.

import type { Held } from "@/components/profile/phone/book";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { prisma } from "@/lib/prisma";
import { newestRates, positive } from "@/lib/profile/book";
import type { LaunchNow } from "@/lib/profile/bookMath";

export { coinAs, coinsNow, orNone, perpAs, spellings, stockAs, type CoinNow } from "@/lib/profile/book";

/** These launches as they stand now, by their address. One that is not shown is not there. */
export async function launchesNow(mints: readonly string[]): Promise<Map<string, LaunchNow>> {
  if (mints.length === 0) return new Map();
  const rows = await prisma.tokenLaunch.findMany({
    where: { mint: { in: [...mints] }, status: { in: ["LIVE", "GRADUATED"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
    select: { mint: true, chain: true, name: true, ticker: true, imageUrl: true, lastPriceUsd: true, marketCapUsd: true },
  });
  const chainOf = (robinhood: boolean) => rows.filter((l) => (l.chain === "robinhood") === robinhood).map((l) => l.mint);
  const rates = await newestRates(chainOf(false), chainOf(true));
  return new Map(
    rows.map((l) => {
      const on: Held = {
        assetClass: "MEME",
        name: l.name,
        ticker: l.ticker.replace(/^\$+/, ""),
        imageUrl: l.imageUrl,
        chain: l.chain === "robinhood" ? "robinhood" : "solana",
        marketMint: l.mint,
      };
      return [l.mint, { on, priceUsd: positive(l.lastPriceUsd), capUsd: positive(l.marketCapUsd), newestRate: rates.get(l.mint) ?? null }];
    })
  );
}
