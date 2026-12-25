// What the search for a token to link finds, and in which order (LinkToken).
// Pure: no React, no fetch; the lists are handed in.
//
//   nothing typed   what traded most in a day, across every list
//   a name          ranked as the desktop's Create Thesis ranks its own search
//                   (lib/thesis/math rankResults)
//   an address      that token, on whichever chain: also one the board folds
//                   behind a bigger token with the same ticker

import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import { toLaunch } from "@/components/feed/creators/boardLaunch";
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { EquityMarks } from "@/lib/stocks/equityFixture";
import { EVM_STOCK_TOKENS, stockTokenFor } from "@/lib/stocks/spotEquities";
import { matchRank, rankResults } from "@/lib/thesis/math";

export interface Found {
  /** The row, as the token's own list draws it. */
  row: BoardToken;
  /** A stock's headline is its price, as on the Stocks list. */
  figure?: "price";
  /** What opens its page, as its own list opens it (useOpenTokenSemi). */
  open: () => { launch: FakeSigmaLaunch; opts: OpenTokenSemiOpts };
}

/** A row of the market feed, or a registry stock's. `opened` is the token its
 *  page opens on, where that is not the row itself: a stock's sample figures
 *  never leave the list. */
export const foundRow = (row: BoardToken, opened: BoardToken = row): Found => ({
  row,
  figure: stockTokenFor(row.chain, row.tokenAddress) ? "price" : undefined,
  open: () => ({ launch: toLaunch(opened), opts: { favoriteKey: row.key, aggregated: !row.key.startsWith("sample:") } }),
});

/** The registry's stocks on Base and Robinhood Chain. The Stocks list has none
 *  of them and the market feed only some, so these stand behind the feed's. */
export const evmStocks = (marks: EquityMarks): Found[] =>
  EVM_STOCK_TOKENS.map((s) => {
    const mark = typeof marks === "string" ? undefined : marks.get(s.address);
    return foundRow({
      key: `${s.chain}:${s.address}`,
      chain: s.chain,
      chainLabel: s.chain === "base" ? "Base" : "Robinhood",
      tokenAddress: s.address,
      symbol: s.symbol,
      name: s.name,
      imageUrl: null,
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
export const foundLaunch = (row: BoardToken, launch: FakeSigmaLaunch): Found => ({ row, open: () => ({ launch, opts: {} }) });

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
  launches: readonly Found[];
  stocks: readonly Found[];
  /** The market feed, one row per ticker, as the board shows it. */
  board: readonly Found[];
  /** Every row the feed has. */
  every: readonly Found[];
}

export function linkable(query: string, lists: Lists): Found[] {
  // One row per token: a launch before the feed's copy of it, and a stock's
  // own row before the feed's.
  const seen = new Set<string>();
  const all: Found[] = [];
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
    assetClass: f.figure === "price" ? ("STOCK" as const) : ("MEME" as const),
  });
  const ranked = rankResults(q, all.map(asked), SHOWN).map((r) => r.f);
  // A pasted address the board folds away under a bigger token's ticker.
  if (q.length < 8) return ranked;
  const folded = lists.every.filter((f) => !seen.has(idOf(f)) && matchRank(q, { ticker: "", name: "", key: `${f.row.chain}:${f.row.tokenAddress}` }) === 0);
  return [...folded, ...ranked];
}
