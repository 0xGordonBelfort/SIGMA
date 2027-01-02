// spotEquities — which Solana mints Sigma will SPOT-BUY as a tokenized stock.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS IS
// ─────────────────────────────────────────────────────────────────────────────
// The allowlist behind the stock spot buy: the router's solana-spot-equity
// dispatch, the quote route's admission and the portfolio's stock leg all key
// on it. The docking station's token ticket and its bolt are the ONLY buy
// surfaces (founder 2026-11-25: "Buy lives inside the dock") — a board row's
// click opens that ticket and nothing more. No control on a board row buys a
// stock: the DEX board's own quick-buy chip stays dimmed on stock rows, as on
// main. A mint on this list is an equity
// wrapper (xStocks by Backed Assets, Backpack Securities) that trades on
// EXTERNAL Solana venues, never on Sigma's own curve or AMM — so a buy of it
// cannot go to useTokenTrade(), which would fail against a bonding curve that
// does not exist for that mint (useCenterDockOpen.tsx's header records exactly
// that failure). It goes to the intent rail instead: USD balance (Solana USDC)
// in, the stock token out, same chain, into the user's own wallet.
//
// ── ONE SOURCE, THE SAME ONE THE BOARDS READ ──
// Built from the two registries the boards already classify stocks with:
// PUMP_PAIRS (the Trenches Stocks board, via equityFixture.ts) and the Solana
// rows of QUOTE_ASSETS (the DEX board's isStockRow, via dexScreenerData.ts).
// An exact MINT match, never a ticker: "AAPL" in a name is not evidence, and a
// symbol collision would buy the wrong asset.
//
// ── WHY AN ALLOWLIST AND NOT "ANY SOLANA MINT" ──
// The Solana dispatch rule (router.ts) sends Solana→Solana trades to Sigma's
// own DEX and refuses to bridge them. Lifting that for EVERY mint would quietly
// route Sigma-launched tokens around Sigma's own pools. Lifting it for a fixed
// set of registry equities — tokens Sigma has no pool for and cannot launch —
// keeps the rule intact everywhere it was written for.

import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { QUOTE_ASSETS } from "@/lib/launchpad/quoteAssets";
import { companyOf, type Company } from "./companies";

export type SpotEquity = {
  /** The Solana mint (base58, case-significant). */
  mint: string;
  symbol: string;
  name: string;
  issuer: string;
  /** Read from the mint account (see pumpPairs.ts). Display only — the rail
   *  reports its own decimals and the server never trusts a client value. */
  decimals: number;
};

const BY_MINT: ReadonlyMap<string, SpotEquity> = (() => {
  const m = new Map<string, SpotEquity>();
  for (const p of PUMP_PAIRS) {
    if (p.class !== "equity" || !p.address) continue;
    m.set(p.address, {
      mint: p.address,
      symbol: p.symbol,
      name: p.name,
      issuer: p.issuer,
      decimals: p.decimals,
    });
  }
  // QUOTE_ASSETS carries no name/issuer; a PUMP_PAIRS row for the same mint
  // (STRCX is in both) wins, so only a quote-asset-only equity lands here.
  for (const a of QUOTE_ASSETS) {
    if (a.chain !== "solana" || a.class !== "equity" || !a.address) continue;
    if (m.has(a.address)) continue;
    m.set(a.address, {
      mint: a.address,
      symbol: a.symbol,
      name: a.symbol,
      issuer: "",
      decimals: a.decimals,
    });
  }
  return m;
})();

/** The registry equity for this Solana mint, or null. Exact match only. */
export function spotEquityForMint(mint: string | null | undefined): SpotEquity | null {
  if (!mint) return null;
  const bare = mint.startsWith("solana:") ? mint.slice("solana:".length) : mint;
  return BY_MINT.get(bare) ?? null;
}

/** True when a Solana mint is a tokenized stock Sigma spot-buys via the rail. */
export function isSpotEquityMint(mint: string | null | undefined): boolean {
  return spotEquityForMint(mint) !== null;
}

/** Every spot-buyable equity, for gates and probes. */
export function allSpotEquities(): readonly SpotEquity[] {
  return [...BY_MINT.values()];
}

/* ═══════════════════════════════════════════════════════════════════════
   EVM STOCK TOKENS — the ones the live boards actually show
   ═══════════════════════════════════════════════════════════════════════ */

// ── WHY THESE EXIST HERE ──
// The DEX's Trending / Top 100 boards and the feed's Trenches > Memes board
// list tokenized stocks that are NOT Solana mints: Base ERC-20s that
// DexScreener prints as NVDAc, SNDKc, GOOGLc, METAc, AAPLc and TTWOc
// (Aerodrome, USDC pools), and Robinhood Chain's own stock tokens. No registry
// listed them. They are listed here by EXACT address, read from their own
// chains on 2026-11-24 (symbol(), name(), decimals() via eth_call) — never
// matched by a company-looking name. The quote route and the portfolio's Base
// stock leg read this list; the boards' row classification does not.
//
// They are bought on the EXISTING cross-chain rail (Solana USDC from the USD
// balance -> the token, landing in the user's own wallet on that chain), so
// they pay the cross-chain schedule, not the same-chain stock tier: a bridge
// is a bridge. Measured 2026-11-24: all six Base tokens quote from Solana USDC
// through Relay at 13-106 bps. Relay refuses both Robinhood tokens
// ("Unsupported currency"), but deBridge DLN quoted CRCL, so where the app's
// Robinhood chain is MAINNET they can route; where it is the testnet, buying
// there is switched off and the quote route refuses it by name.

export type EvmStockToken = {
  chain: "base" | "robinhood";
  /** Checksummed address as read; compared case-insensitively. */
  address: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
  /** Who issued the token: Coinbase on Base, Robinhood its own. */
  issuer: string;
};

export const EVM_STOCK_TOKENS_CHECKED_ON = "2026-11-24";

export const EVM_STOCK_TOKENS: readonly EvmStockToken[] = [
  { chain: "base", address: "0xb20000000000000000000078ee7ce2fE4908108C", symbol: "NVDAc", name: "NVIDIA Corporation", decimals: 8, issuer: "Coinbase" },
  { chain: "base", address: "0xb200000000000000000000397293Cb8cda9a10c5", symbol: "SNDKc", name: "Sandisk Corporation", decimals: 8, issuer: "Coinbase" },
  { chain: "base", address: "0xb2000000000000000000002D0BA3164cc74f58B7", symbol: "GOOGLc", name: "Alphabet Inc.", decimals: 8, issuer: "Coinbase" },
  { chain: "base", address: "0xb2000000000000000000008bC8786B856E61707C", symbol: "METAc", name: "Meta Platforms Inc.", decimals: 8, issuer: "Coinbase" },
  { chain: "base", address: "0xb200000000000000000000C2e324d24d7eEcd1fb", symbol: "AAPLc", name: "Apple Inc.", decimals: 8, issuer: "Coinbase" },
  { chain: "base", address: "0xB200000000000000000000f720C26062Bc3067Da", symbol: "TTWOc", name: "Take-Two Interactive Software, Inc.", decimals: 8, issuer: "Coinbase" },
  { chain: "robinhood", address: "0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5", symbol: "CRCL", name: "Circle Internet Group • Robinhood Token", decimals: 18, issuer: "Robinhood" },
  { chain: "robinhood", address: "0x48E39E56aCdbA37b09020C0b734A613C9a2f100A", symbol: "BB", name: "Blackberry • Robinhood Token", decimals: 18, issuer: "Robinhood" },
];

const EVM_BY_KEY: ReadonlyMap<string, EvmStockToken> = new Map(
  EVM_STOCK_TOKENS.map((t) => [`${t.chain}:${t.address.toLowerCase()}`, t])
);

/** A stock token Sigma can buy, on any chain — what the quote route and the
 *  portfolio's stock leg key on. */
export type StockToken = {
  chain: "solana" | "base" | "robinhood";
  /** Solana: the base58 mint verbatim. EVM: the checksummed address. */
  address: string;
  symbol: string;
  name: string;
  decimals: number;
};

/**
 * The registry stock for (chain, address), or null. Exact match only — a
 * Solana mint is case-significant; an EVM address is compared lowercased.
 * `chain` takes the app's chain slugs ("solana", "base", "robinhood", …);
 * any chain with no registry answers null.
 */
export function stockTokenFor(
  chain: string | null | undefined,
  address: string | null | undefined
): StockToken | null {
  if (!chain || !address) return null;
  if (chain === "solana") {
    const s = spotEquityForMint(address);
    return s
      ? { chain: "solana", address: s.mint, symbol: s.symbol, name: s.name, decimals: s.decimals }
      : null;
  }
  const e = EVM_BY_KEY.get(`${chain}:${address.toLowerCase()}`);
  return e
    ? { chain: e.chain, address: e.address, symbol: e.symbol, name: e.name, decimals: e.decimals }
    : null;
}

/** The company a registry stock is a share of; null for any other token. */
export function companyFor(chain: string | null | undefined, address: string | null | undefined): Company | null {
  const stock = stockTokenFor(chain, address);
  return stock && companyOf(stock.symbol);
}

/** The company alone, for a row that has no room for more: the tokens on Robinhood say
 *  whose they are behind it ("Blackberry • Robinhood Token"). */
export const companyName = (stock: Pick<StockToken, "name">): string => stock.name.split(" • ")[0];

/** What a stock's token is, said once where its facts stand and nowhere else. */
export const STOCK_TOKEN_IS = "A token that follows the share. It is not the share itself.";

/** The registry's word for an issuer where the app says a shorter one. */
const ISSUER_SAID: Readonly<Record<string, string>> = { "Backed Assets (xStocks)": "Backed" };

/** Who issued a registry stock's token, as the app says it; null for any other token. */
export function stockIssuer(chain: string | null | undefined, address: string | null | undefined): string | null {
  if (!chain || !address) return null;
  const issuer = chain === "solana" ? spotEquityForMint(address)?.issuer : EVM_BY_KEY.get(`${chain}:${address.toLowerCase()}`)?.issuer;
  return issuer ? (ISSUER_SAID[issuer] ?? issuer) : null;
}
