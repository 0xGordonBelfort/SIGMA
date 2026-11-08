// Thesis markets (founder 2026-10-23, beta item 26; correction 2026-10-23):
// binary yes/no conviction bets on a TOKEN. "Thesis markets are not
// prediction markets … reuse that same card and flow — rebrand, don't
// rebuild": they live on PredictionMarket rows (engine AMM, tokenMint set),
// are read by src/lib/predictions/getOpenMarkets.ts getThesisMarketCards in
// the prediction card's own shape, and the card's chrome names the token.
// This module resolves that token — a Sigma launch by mint, or an indexed
// pair by "chain:address" (or a bare address, deepest pool).
import { prisma } from "@/lib/prisma";
import { splitMint } from "@/lib/communities/externalCommunity";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

export interface ThesisToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** The pair's chain for an indexed token; null for a Sigma launch. */
  chain: string | null;
  sigma: boolean;
}

/** One query per kind. Mints nothing carries are simply absent. */
export async function resolveThesisTokens(mints: string[]): Promise<Map<string, ThesisToken>> {
  const out = new Map<string, ThesisToken>();
  const unique = [...new Set(mints)];
  if (unique.length === 0) return out;
  // Network-filtered like every other launch reader (verify-robinhood-network):
  // a Robinhood launch from the OTHER EVM network (testnet vs mainnet) must not
  // resolve as this deployment's Sigma launch. Solana rows always pass.
  const launches = await prisma.tokenLaunch.findMany({
    where: { mint: { in: unique }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
    select: { mint: true, ticker: true, name: true, imageUrl: true },
  });
  for (const l of launches) {
    out.set(l.mint, { mint: l.mint, ticker: l.ticker, name: l.name, imageUrl: l.imageUrl, chain: null, sigma: true });
  }
  const rest = unique.filter((m) => !out.has(m));
  if (rest.length === 0) return out;
  const parts = rest.map((m) => ({ mint: m, ...splitMint(m) }));
  const tokens = await prisma.marketToken.findMany({
    where: {
      OR: parts.map((p) =>
        p.chain ? { chain: p.chain, tokenAddress: p.address } : { tokenAddress: p.address }
      ),
    },
    orderBy: { liquidityUsd: "desc" },
    select: { chain: true, tokenAddress: true, symbol: true, name: true, imageUrl: true },
  });
  for (const p of parts) {
    const t = tokens.find((x) => x.tokenAddress === p.address && (!p.chain || x.chain === p.chain));
    if (t) out.set(p.mint, { mint: p.mint, ticker: t.symbol, name: t.name, imageUrl: t.imageUrl, chain: t.chain, sigma: false });
  }
  return out;
}

/** Where the market's token is traded: a Sigma launch's full view, or the
 *  DEX's trading modal for an indexed pair. Never /prediction-markets. */
export function thesisTokenHref(tokenMint: string, sigma: boolean): string {
  return sigma ? `/trade-view-v2/${tokenMint}` : `/launchpad?tab=dex&v2=${encodeURIComponent(tokenMint)}`;
}
