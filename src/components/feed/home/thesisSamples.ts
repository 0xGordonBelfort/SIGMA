// What the homepage's Thesis tab shows with the viewer's Demo switch on while no
// market is open: one sample market on each of a few tokens, stocks and perps
// (token/phone/tabSamples). Made once a visit, so a market is the same one each
// time the list is opened.
//
// Loaded only when it is needed (ThesisBoard).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { listedSample, type SampleToken } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { perpLogoUrl, tickerOf } from "@/features/perps/marketNames";
import { chainSign } from "@/lib/marketTokens/chainSign";
import { companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";

/** A coin of that name would read as the app's own word for a test network. */
const TEST_NET = /\b(test|dev)\s?net/i;

/** The tokens and the perps samples are made on: what traded most in a day, with
 *  a price, a picture and a chain to its name. The timeline's are on them too
 *  (feed/timelineSamples). */
export function sampleTokens(board: readonly BoardToken[], perps: readonly UniverseMarket[]): { spot: SampleToken[]; pairs: SampleToken[] } {
  const priced = board
    .filter((r) => (r.priceUsd ?? 0) > 0 && (r.marketCapUsd ?? 0) > 0 && r.imageUrl && !TEST_NET.test(`${r.symbol} ${r.name}`))
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0));
  const isStock = (r: BoardToken) => stockTokenFor(r.chain, r.tokenAddress) !== null;
  const spot = [
    ...priced.filter((r) => !isStock(r) && chainSign({ chain: r.chain, ticker: r.symbol, address: r.tokenAddress }) !== null).slice(0, 5),
    ...priced.filter(isStock).slice(0, 2),
  ].map((r) => ({
    mint: `${r.chain}:${r.tokenAddress}`,
    name: r.name,
    ticker: r.symbol,
    imageUrl: companyFor(r.chain, r.tokenAddress)?.logo ?? r.imageUrl,
    chain: (r.chain === "bsc" ? "bnb" : r.chain) as DexChain,
    priceUsd: r.priceUsd as number,
    capUsd: r.marketCapUsd as number,
    stock: isStock(r),
  }));
  const pairs = perps
    .filter((m) => !m.coin.includes(":"))
    .sort((a, b) => b.volume24h - a.volume24h)
    .slice(0, 3)
    .map((m) => ({
      mint: m.coin,
      name: m.name ?? tickerOf(m.coin),
      ticker: tickerOf(m.coin),
      imageUrl: perpLogoUrl(m.coin, m.logo),
      chain: "hyperevm" as const,
      priceUsd: m.markPx,
      capUsd: m.markPx,
      perpMax: m.maxLeverage,
    }));
  return { spot, pairs };
}

let made: readonly TokenThesis[] | null = null;

export function sampleMarkets(board: readonly BoardToken[], perps: readonly UniverseMarket[]): readonly TokenThesis[] {
  if (made) return made;
  const now = Date.now();
  const { spot, pairs } = sampleTokens(board, perps);
  // Trending's order, which is not the volume's: the three kinds in turn.
  const turn = (i: number, of: number) => (i + 0.5) / of;
  made = [...spot.map((t, i) => [turn(i, spot.length), t] as const), ...pairs.map((t, i) => [turn(i, pairs.length), t] as const)]
    .sort(([a], [z]) => a - z)
    .map(([, token], i) => listedSample(token, i, now));
  return made;
}
