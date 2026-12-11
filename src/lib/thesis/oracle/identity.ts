// Which price path a thesis subject takes — decided by IDENTITY, never by
// ticker. A mint or contract address is matched exactly against a registry;
// anything in none of them is refused, not guessed at. (Tickers are not
// identities: the token sync carries two rows symbolled "SOL", neither of them
// Solana — see src/lib/predictions/oracle/resolvers.ts.)

import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { HL_EQUITY_COINS, STOCK_UNDERLYING_BY_TOKEN } from "./stocks";
import type { Refusal, SigmaAsset, ThesisAsset } from "./types";

/** The Pyth feeds the prediction escrow's price markets settle on — the same
 *  two ids the perps theses route links (src/app/api/perps/theses/route.ts). */
export const MAJOR_PYTH_FEEDS: Readonly<Record<string, string>> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
};

/** Wrapped SOL — the one token identity that IS a major. */
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

/** The registry key form: Solana case-significant, EVM lowercased. */
export function tokenKey(chain: string, address: string): string {
  return chain === "solana" ? `solana:${address}` : `${chain}:${address.toLowerCase()}`;
}

/** What the caller's TokenLaunch lookup returns for a Sigma launch. */
export type SigmaLaunchLookup = (chain: string, address: string) => Promise<SigmaAsset | null>;

export type Classified = { ok: true; asset: ThesisAsset } | Refusal;

/** A token subject → its price path. Order: major, stock, Sigma launch. */
export async function classifyThesisToken(
  subject: { chain: string; address: string },
  sigmaLaunch: SigmaLaunchLookup
): Promise<Classified> {
  const { chain, address } = subject;
  if (!chain || !address) {
    return { ok: false, code: "NO_SUBJECT", detail: "The thesis names no token." };
  }

  if (chain === "solana" && address === WRAPPED_SOL_MINT) {
    return { ok: true, asset: { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.SOL!, label: "SOL" } };
  }

  const underlying = STOCK_UNDERLYING_BY_TOKEN[tokenKey(chain, address)];
  if (underlying) {
    return {
      ok: true,
      asset: { category: "STOCK", underlying, hlCoin: HL_EQUITY_COINS[underlying], label: underlying },
    };
  }
  const stock = stockTokenFor(chain, address);
  if (stock) {
    return {
      ok: false,
      code: "STOCK_NO_MARKET",
      detail: `${stock.symbol} is a registry stock, but no verified Hyperliquid equity market prices its share.`,
    };
  }

  const launch = await sigmaLaunch(chain, address);
  if (launch) return { ok: true, asset: launch };

  return {
    ok: false,
    code: "UNSUPPORTED_ASSET",
    detail: "Real-money thesis markets cover Pyth majors, Sigma-launched tokens and stocks with a Hyperliquid equity market.",
  };
}

/** A perps coin subject (a Hyperliquid coin name, unique on that venue) → its
 *  major, or null when no Pyth feed settles it. */
export function majorForPerpsCoin(coin: string): ThesisAsset | null {
  const label = coin.toUpperCase();
  const feed = MAJOR_PYTH_FEEDS[label];
  return feed ? { category: "MAJOR", pythFeedId: feed, label } : null;
}
