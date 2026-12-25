// Where each perps market's logo comes from. Read by api/perps/logo alone: a
// page asks that for the picture (marketNames.ts perpLogoUrl).
//
// Founder, 2026-12-25: "Make sure all the stocks and equities have graphics as
// well." A coin's is the picture the market-cap source has for it, as on the
// desktop (PairLead.tsx), then the venue's own icon. The venue has an icon for
// two in three of its stocks, indexes and commodities; for the rest, in this
// order: the picture named below, the venue's icon of the same ticker on
// another of its markets (io:NVDA is xyz:NVDA), the company's logo from the
// Stocks tab. A market none of them has a picture for shows its letter.

import { COMPANY_LOGOS } from "@/lib/stocks/companyLogos";
import { VENUE_ICON_BASE, baseSymbol, tickerOf, venueIconUrl } from "./marketNames";

const COINGECKO = (path: string) => `https://coin-images.coingecko.com/coins/images/${path}`;
const BACKPACK = (ticker: string) => `https://backpack.exchange/api/stock-logo/${ticker}`;
const XSTOCK = (ticker: string) => `https://xstocks-metadata.backed.fi/logos/tokens/${ticker}x.png`;
const VENUE = (name: string) => `${VENUE_ICON_BASE}${name}.svg`;

/** By ticker: the markets the venue has no icon for under any of its names. */
export const PERP_LOGOS: Readonly<Record<string, string>> = {
  ACN: BACKPACK("ACN"),
  ANDURIL: COINGECKO("69478/large/anduril.png"),
  APP: BACKPACK("APP"),
  ARM: BACKPACK("ARM"),
  BE: BACKPACK("BE"),
  BIRD: COINGECKO("102179277/large/BIRD.png"),
  CIFR: COINGECKO("102179168/large/921f1d48585625dde39570f4e406d9f019e1189be2b92dae5be6a7b7ec540212.png"),
  COPPER: VENUE("flx:COPPER"),
  EBAY: BACKPACK("EBAY"),
  EWT: BACKPACK("EWT"),
  GDX: BACKPACK("GDX"),
  GIGADEV: COINGECKO("102180722/large/gigadev.png"),
  IBIDEN: XSTOCK("IBIDEN"),
  IGV: BACKPACK("IGV"),
  IONQ: BACKPACK("IONQ"),
  KSTR: BACKPACK("KSTR"),
  MELI: BACKPACK("MELI"),
  NU: BACKPACK("NU"),
  NVDL: BACKPACK("NVDL"),
  OPENAI: VENUE("vntl:OPENAI"),
  PURRDAT: COINGECKO("102174833/large/PURR.png"),
  QCOM: BACKPACK("QCOM"),
  SHEIN: XSTOCK("SHEIN"),
  SOFI: BACKPACK("SOFI"),
  TCNT: COINGECKO("102180520/large/tencent.png"),
  TENCENT: COINGECKO("102180520/large/tencent.png"),
  U: BACKPACK("U"),
  URNM: BACKPACK("URNM"),
  XBI: BACKPACK("XBI"),
  XIAOMI: COINGECKO("102180647/large/xiaomi.png"),
  // US government bonds, by their years.
  "2Y": VENUE("km:USBOND"),
  "10Y": VENUE("km:USBOND"),
  "30Y": VENUE("km:USBOND"),
  // Coins the venue has no icon for.
  DRV: COINGECKO("52889/large/Token_Logo.png"),
  PEOPLE: COINGECKO("20612/large/GN_UVm3d_400x400.jpg"),
  PRL: COINGECKO("102172470/large/Symbol_-_Mango_%281%29.png"),
  TREAD: COINGECKO("102174405/large/TREAD_token_mark_500x500_black.png"),
  VAR: COINGECKO("102174412/large/Logo_Black.png"),
};

/** The venue's markets that list the most stocks, in the order they are asked. */
const LISTERS = ["xyz", "io", "para"] as const;

/** Where a market's logo is looked for, in turn. `coinImage`: the market-cap
 *  source's own picture of the coin, "<number>/<file>" (artShape.ts
 *  coinImageKey). */
export function perpLogoSources(coin: string, coinImage: string | null = null): string[] {
  const own = venueIconUrl(coin);
  if (!own) return [];
  const builder = coin.includes(":");
  const ticker = builder ? tickerOf(coin) : baseSymbol(coin).symbol;
  const from = (table: Readonly<Record<string, string>>) => (Object.prototype.hasOwnProperty.call(table, ticker) ? [table[ticker]] : []);
  return [
    ...(coinImage ? [COINGECKO(coinImage.replace("/", "/large/"))] : []),
    ...from(PERP_LOGOS),
    own,
    ...(builder ? [...LISTERS.map((dex) => VENUE(`${dex}:${ticker}`)).filter((url) => url !== own), ...from(COMPANY_LOGOS)] : []),
  ];
}
