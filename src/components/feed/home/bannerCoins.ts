// Which coins stand on the front page's banners. Pure; homeBanners.check.ts holds it.
//
// The rail's ten, without those that nobody has a price for. A tile is small and can say
// "— MC"; a banner is as wide as the screen and has nothing else to say, and a launch that
// never traded is not what trends. The places that leaves go to the most traded coins of
// the market board, in that board's own order, but for the ones that lead it every day:
// the networks' own coins, and the stocks, which have a list of their own.

import { byTrending, type DexRow } from "@/components/launchpad/dexScreenerData";
import type { TerminalEntry } from "@/components/launchpad/terminalData";
import type { TrendingCategory } from "@/components/launchpad/TrendingCueRail";
import { NETWORK_COINS } from "@/lib/marketTokens/chainSign";
import { companyFor } from "@/lib/stocks/spotEquities";

/** As many as the rail has tiles. */
const TEN = 10;
/** What these two rank is trading. The others name a kind of coin, and another kind is no
 *  substitute. */
const BY_TRADING: readonly TrendingCategory[] = ["trending", "volume"];

export const isPriced = ({ launch }: Pick<TerminalEntry, "launch">): boolean => Number.isFinite(launch.marketCapUsd) && launch.marketCapUsd > 0;

/** A market row is keyed "chain:address", a launch of ours by its address alone. */
const addressOf = (key: string): string => key.slice(key.indexOf(":") + 1);
const tickerOf = ({ launch }: Pick<TerminalEntry, "launch">): string => launch.ticker.trim().toUpperCase();

/** Is it news that this one is traded a lot? */
function isNews({ launch }: DexRow): boolean {
  const [chain] = launch.mint.split(":");
  return !NETWORK_COINS.has(tickerOf({ launch })) && !/\bwrapped\b/i.test(launch.name) && !companyFor(chain, addressOf(launch.mint));
}

export function bannerCoins(rail: readonly TerminalEntry[], category: TrendingCategory, market: readonly DexRow[], entryOf: (row: DexRow) => TerminalEntry): TerminalEntry[] {
  const ours = rail.filter(isPriced);
  if (ours.length >= TEN || !BY_TRADING.includes(category)) return ours.slice(0, TEN);
  const has = new Set(ours.map(({ launch }) => addressOf(launch.mint)));
  // One coin on two networks is one banner.
  const named = new Set(ours.map(tickerOf));
  const more: DexRow[] = [];
  for (const row of [...market].sort(byTrending("24h"))) {
    if (ours.length + more.length === TEN) break;
    if (!isPriced(row) || !isNews(row) || has.has(addressOf(row.launch.mint)) || named.has(tickerOf(row))) continue;
    named.add(tickerOf(row));
    more.push(row);
  }
  return [...ours, ...more.map(entryOf)];
}
