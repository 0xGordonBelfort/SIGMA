// What the search for a token to link finds, and in which order (LinkToken).
// Pure: no React, no fetch; the lists are handed in.
//
//   nothing typed   what traded most in a day, across every list
//   a name          ranked as the desktop's Create Thesis ranks its own search
//                   (lib/thesis/math rankResults)
//   an address      that token, on whichever chain: also one the board folds
//                   behind a bigger token with the same ticker
//
// A PERP CAN BE LINKED TOO, and for a thesis an NFT collection, as on the
// desktop (a collection takes no market). They are found by name, and stand
// under the tokens that match as well.

import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import { toLaunch } from "@/components/feed/creators/boardLaunch";
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { EquityMarks } from "@/lib/stocks/equityFixture";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { EVM_STOCK_TOKENS, companyFor, stockTokenFor } from "@/lib/stocks/spotEquities";
import { matchRank, rankResults } from "@/lib/thesis/math";
import type { PromptAsset } from "@/lib/thesis/postTradePrompt";
import { nftAssets, perpAsset } from "@/lib/thesis/searchAssets";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";

interface Shown {
  /** The row, as the token's own list draws it. */
  row: BoardToken;
  /** A stock's headline is its price, as on the Stocks list, and a perp's is.
   *  An NFT collection's row has no figures. */
  figure?: "price" | null;
}

/** A token, a Sigma launch or a stock. */
export interface FoundToken extends Shown {
  /** What opens its page, as its own list opens it (useOpenTokenSemi). */
  open: () => { launch: FakeSigmaLaunch; opts: OpenTokenSemiOpts };
}

/** A perp or an NFT collection. */
export interface FoundAsset extends Shown {
  asset: PromptAsset;
}

export type Found = FoundToken | FoundAsset;

/** What opens a page of its own: a token, or a perp by its coin. */
export type LinkTo = FoundToken | { coin: string };

/** A row of the market feed, or a registry stock's. */
export const foundRow = (row: BoardToken): FoundToken => ({
  row,
  figure: stockTokenFor(row.chain, row.tokenAddress) ? "price" : undefined,
  open: () => ({ launch: toLaunch(row), opts: { favoriteKey: row.key, aggregated: !row.key.startsWith("sample:") } }),
});

/** The registry's stocks on Base and Robinhood Chain. The Stocks list has none
 *  of them and the market feed only some, so these stand behind the feed's. */
export const evmStocks = (marks: EquityMarks): FoundToken[] =>
  EVM_STOCK_TOKENS.map((s) => {
    const mark = typeof marks === "string" ? undefined : marks.get(s.address);
    return foundRow({
      key: `${s.chain}:${s.address}`,
      chain: s.chain,
      chainLabel: s.chain === "base" ? "Base" : "Robinhood",
      tokenAddress: s.address,
      symbol: s.symbol,
      name: s.name,
      imageUrl: companyFor(s.chain, s.address)?.logo ?? null,
      dexUrl: null,
      priceUsd: mark?.priceUsd ?? null,
      marketCapUsd: mark?.marketCapUsd ?? null,
      volume24hUsd: null,
      liquidityUsd: null,
      change24hPct: mark?.change24hPct ?? null,
      pairCreatedAt: null,
      sample: false,
    });
  });

/** A Sigma launch. */
export const foundLaunch = (row: BoardToken, launch: FakeSigmaLaunch): FoundToken => ({ row, open: () => ({ launch, opts: {} }) });

/** The token a thesis's market is on, as its own list opens it. One that is on
 *  no list opens from what the thesis itself keeps, at what it trades at `now`
 *  where that is known, and its page reads the rest. Null for a perp, which has
 *  a page of its own. */
export function foundThesis(
  t: ThesisToken,
  launches: readonly FoundToken[],
  every: readonly BoardToken[],
  now: { priceUsd: number | null; capUsd: number | null } = { priceUsd: null, capUsd: null }
): FoundToken | null {
  const on = marketToken(t);
  if (on === null) return null;
  const { chain, address } = on;
  const id = tokenId(on);
  const listed = launches.find((f) => idOf(f) === id) ?? null;
  if (listed) return listed;
  const row = every.find((r) => tokenId({ chain: r.chain, address: r.tokenAddress }) === id);
  if (row) return foundRow(row);
  const bare: BoardToken = {
    key: `${chain}:${address}`,
    chain,
    chainLabel: "",
    tokenAddress: address,
    symbol: t.ticker,
    name: t.name,
    imageUrl: t.imageUrl,
    dexUrl: null,
    priceUsd: now.priceUsd,
    marketCapUsd: now.capUsd,
    volume24hUsd: null,
    liquidityUsd: null,
    change24hPct: null,
    pairCreatedAt: null,
    sample: false,
  };
  return on.launch ? foundLaunch(bare, toLaunch(bare)) : foundRow(bare);
}
type ThesisToken = Pick<TokenThesis, "marketMint" | "assetClass" | "ticker" | "name" | "imageUrl" | "chain">;

/** The token a thesis's market is filed under (lib/thesis/market
 *  thesisMarketMint): a launch by its bare mint, any other token by its chain
 *  too, in the market feed's own name for it. */
export function marketToken(t: ThesisToken): { chain: string; address: string; launch: boolean } | null {
  const mint = t.marketMint;
  if (mint === null || t.assetClass === "PERP") return null;
  const at = mint.indexOf(":");
  return { chain: feedChain(at > 0 ? mint.slice(0, at) : (t.chain ?? "solana")), address: mint.slice(at + 1), launch: at < 0 };
}

/** The row of something that is not a token. */
const assetRow = (asset: PromptAsset, figures: Partial<BoardToken> = {}): BoardToken => ({
  key: `${asset.assetClass}:${asset.key}`,
  chain: asset.chain ?? "",
  chainLabel: "",
  tokenAddress: asset.key,
  symbol: asset.ticker,
  name: asset.name,
  imageUrl: asset.imageUrl,
  dexUrl: null,
  priceUsd: null,
  marketCapUsd: null,
  volume24hUsd: null,
  liquidityUsd: null,
  change24hPct: null,
  pairCreatedAt: null,
  sample: false,
  ...figures,
});

/** The main venue's perps, busiest first (a builder venue's "xyz:NVDA" takes no
 *  thesis). */
export const foundPerps = (markets: readonly UniverseMarket[]): FoundAsset[] =>
  markets
    .filter((m) => !m.coin.includes(":"))
    .sort((a, b) => (b.volume24h || 0) - (a.volume24h || 0))
    .map((m) => {
      const asset = perpAsset(m.coin, m.name);
      return {
        asset,
        figure: "price",
        row: assetRow(asset, { priceUsd: m.markPx, marketCapUsd: m.marketCap, volume24hUsd: m.volume24h, change24hPct: m.change24h }),
      };
    });

/** GET /api/marketplace/collections → its collections. */
export const foundNfts = (body: unknown): FoundAsset[] => nftAssets(body).map((asset) => ({ asset, figure: null, row: assetRow(asset) }));

/** The market feed's name for a chain. */
const feedChain = (chain: string) => (chain === "bnb" ? "bsc" : chain);

/** One token, whichever list it came from. An EVM address is the same in any
 *  case; a Solana one is not. */
export function tokenId(t: { chain: string; address: string }): string {
  return `${feedChain(t.chain)}:${t.address.startsWith("0x") ? t.address.toLowerCase() : t.address}`;
}
const idOf = (f: Found) => tokenId({ chain: f.row.chain, address: f.row.tokenAddress });

/** How many rows are drawn: enough to scroll through, never the whole feed. */
const SHOWN = 60;

export interface Lists {
  launches: readonly FoundToken[];
  stocks: readonly FoundToken[];
  /** The market feed, one row per ticker, as the board shows it. */
  board: readonly FoundToken[];
  /** Every row the feed has. */
  every: readonly FoundToken[];
  /** The perps and the NFT collections, for a thesis. */
  others?: readonly FoundAsset[];
}

export function linkable(query: string, lists: Lists): Found[] {
  // One row per token: a launch before the feed's copy of it, and a stock's
  // own row before the feed's.
  const seen = new Set<string>();
  const all: FoundToken[] = [];
  for (const f of [...lists.launches, ...lists.stocks, ...lists.board]) {
    const id = idOf(f);
    if (seen.has(id)) continue;
    seen.add(id);
    all.push(f);
  }
  all.sort((a, b) => (b.row.volume24hUsd ?? -1) - (a.row.volume24hUsd ?? -1));

  const q = query.trim();
  if (!q) return all.slice(0, SHOWN);
  const asked = (f: Found) => ({
    f,
    key: `${f.row.chain}:${f.row.tokenAddress}`,
    ticker: f.row.symbol,
    name: f.row.name,
    assetClass: "asset" in f ? f.asset.assetClass : f.figure === "price" ? ("STOCK" as const) : ("MEME" as const),
  });
  const ranked = [...rankResults(q, all.map(asked), SHOWN), ...rankResults(q, (lists.others ?? []).map(asked), SHOWN)]
    .sort((a, b) => matchRank(q, a) - matchRank(q, b))
    .slice(0, SHOWN)
    .map((r) => r.f);
  // A pasted address the board folds away under a bigger token's ticker.
  if (q.length < 8) return ranked;
  const folded = lists.every.filter((f) => !seen.has(idOf(f)) && matchRank(q, { ticker: "", name: "", key: `${f.row.chain}:${f.row.tokenAddress}` }) === 0);
  return [...folded, ...ranked];
}
