// The picture of a coin or stock a token can be paired with.
//
// A stock has its company's logo, a coin the market feed's picture of its address. The
// feed has none of the coins below: those have their icon on the perps venue, or
// CoinGecko's (looked up by address, 2027-01-01). One that goes away shows its letter.

import { perpLogoUrl } from "@/features/perps/marketNames";
import type { PairRow } from "@/lib/launchpad/pairTabs";
import { companyOf } from "@/lib/stocks/companies";

/** By symbol: each is one row of the pair list. */
export const VENUE_ART: ReadonlySet<string> = new Set([
  "PAXG", "DOGE", "ARB", "TAO", "MEGA", "CHZ", "SUI", "HYPE", "ZEC", "XRP", "ETH",
  "AAVE", "UNI", "ENA", "MORPHO", "PONS", "CASHCAT", "CHIP", "LIT",
]);
export const GECKO_ART: Readonly<Record<string, string>> = {
  GLDX: "66699/large/Ticker_GLD__Company_Name_Gold__size_200x200_2x.png",
  PEAQ: "51415/large/peaq-token-brand-icon_%281%29.png",
  WBTC: "7598/large/wrapped_bitcoin_wbtc.png",
  hSOL: "37480/large/solana.png",
  PSG: "11620/large/PSG.png",
  AFC: "17661/large/AFC.png",
  SLX: "71128/large/slx.png",
  BILL: "68464/large/billions.png",
  USDG: "51281/large/GDN_USDG_Token_200x200.png",
};

/** Null for the chain's own coin, whose mark the app draws itself. */
export function pairArtUrl(row: PairRow): string | null {
  if (row.address === null) return null;
  if (row.class === "equity") return companyOf(row.symbol)?.logo ?? null;
  const gecko = GECKO_ART[row.symbol];
  if (gecko) return `https://coin-images.coingecko.com/coins/images/${gecko}`;
  if (VENUE_ART.has(row.symbol)) return perpLogoUrl(row.symbol);
  return `https://cdn.dexscreener.com/tokens/${row.chain ?? "solana"}/${row.address}.png?size=lg`;
}
