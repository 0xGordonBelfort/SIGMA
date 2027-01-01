// The pools that hold a company's stock on Robinhood and Solana, out of what the app's
// two price feeds say of them. They are the venues' own pools, not Sigma's: shown,
// charted and swapped by way of, and nobody puts money in one here.
//
// A POOL IS WHAT IS IN IT, each side at what it costs. A feed counts both at the pool's own
// last trade, which in one that is hardly traded can be a fraction of that; its figure is
// taken where the amounts are not told.
//
// ONLY WHAT SOMEBODY CAN VOUCH FOR. Anybody can pair a stock with a coin of their own
// making and have the pool read as big as they like (stockPrices.ts). So against a coin that
// is no dollar, no network's own and no listed stock, a pool counts for twice the stock that
// is really in it, at most. A coin that goes by the name of one of those is left out.
//
// THE FEE is there where a feed states it, which is Robinhood's pools, and so is the APR
// that is worked out from it. Nowhere else is one made up.
//
// Pure: no React, no fetch (stockPoolsRead.ts asks).

import { companyOf } from "./companies";
import { EVM_STOCK_TOKENS, allSpotEquities, companyFor, companyName, stockTokenFor } from "./spotEquities";

/** Robinhood first, as everywhere. */
export const POOL_CHAINS = ["robinhood", "solana"] as const;
export type PoolChain = (typeof POOL_CHAINS)[number];

/** One of the two things a pool holds. */
export interface PoolPart {
  kind: "stock" | "dollar" | "native" | "coin";
  address: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  /** Of one share, or one coin. Null where nobody says. */
  priceUsd: number | null;
  /** How many shares, or coins, are in the pool. Null where the feed doesn't say. */
  amount: number | null;
}

export interface StockPool {
  /** Its network and its address there. */
  id: string;
  chain: PoolChain;
  address: string;
  stock: PoolPart;
  other: PoolPart;
  usd: number;
  /** The last day's trading. */
  volumeUsd: number | null;
  feeBps: number | null;
  /** When it was made, in milliseconds. */
  bornAt: number | null;
}

/** What a share costs, and how many of them one raw token stands for (stockShares.ts). */
export interface StockRate {
  priceUsd: number | null;
  perToken: number;
}

export interface StockPools {
  pools: StockPool[];
  /** By `rateKey`. */
  rates: Record<string, StockRate>;
  /** A feed kept some of it back: worth asking again soon. */
  partial: boolean;
}

/** An address on Robinhood is the same one in any case; on Solana it is not. */
const idOf = (chain: PoolChain, address: string) => (chain === "solana" ? address : address.toLowerCase());
export const rateKey = (chain: PoolChain, address: string) => `${chain}:${idOf(chain, address)}`;

/** Smaller than this, one trade moves it (the floor a stock's price is read at too). */
const MIN_USD = 1_000;
const LONGEST_SYMBOL = 16;

const KNOWN: Record<PoolChain, Readonly<Record<string, readonly ["dollar" | "native", string]>>> = {
  robinhood: {
    "0x5fc5360d0400a0fd4f2af552add042d716f1d168": ["dollar", "USDG"],
    "0x0bd7d308f8e1639fab988df18a8011f41eacad73": ["native", "ETH"],
    "0x0000000000000000000000000000000000000000": ["native", "ETH"],
  },
  solana: {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: ["dollar", "USDC"],
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: ["dollar", "USDT"],
    "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH": ["dollar", "USDG"],
    So11111111111111111111111111111111111111112: ["native", "SOL"],
  },
};

/** Names nothing else goes by here. */
const TAKEN: ReadonlySet<string> = new Set(
  [
    ...POOL_CHAINS.flatMap((chain) => Object.values(KNOWN[chain]).map(([, symbol]) => symbol)),
    ...["USD", "WSOL", "WETH"],
    // A stock's own ticker, and the same as an issuer writes it: "AAPL", "AAPLx".
    ...[...allSpotEquities(), ...EVM_STOCK_TOKENS].flatMap(({ symbol }) => [symbol, ...["", "X"].map((letter) => `${companyOf(symbol)?.ticker ?? symbol}${letter}`)]),
  ].map((one) => one.toUpperCase())
);

/** A pool as one feed tells it, in raw tokens. */
export interface Told {
  address: string;
  base: ToldToken;
  quote: ToldToken;
  usd: number | null;
  volumeUsd: number | null;
  feeBps: number | null;
  bornAt: number | null;
}
interface ToldToken {
  address: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  amount: number | null;
}

type Said = Record<string, unknown>;
const said = (v: unknown): Said => (typeof v === "object" && v !== null ? (v as Said) : {});
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A figure that is one: not below nothing. */
function figure(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}
const some = (n: number | null) => (n !== null && n > 0 ? n : null);

/** DexScreener's: a list of pairs, or that list under `pairs`. */
export function toldByDexScreener(body: unknown): Told[] {
  return list(Array.isArray(body) ? body : said(body).pairs).map((one) => {
    const pair = said(one);
    const liquidity = said(pair.liquidity);
    const priceUsd = some(figure(pair.priceUsd));
    const inQuote = some(figure(pair.priceNative));
    const token = (v: unknown, rest: Pick<ToldToken, "imageUrl" | "priceUsd" | "amount">): ToldToken => ({ address: text(said(v).address), symbol: text(said(v).symbol), name: text(said(v).name), ...rest });
    return {
      address: text(pair.pairAddress),
      // The picture is the first one's alone.
      base: token(pair.baseToken, { imageUrl: text(said(pair.info).imageUrl) || null, priceUsd, amount: figure(liquidity.base) }),
      quote: token(pair.quoteToken, { imageUrl: null, priceUsd: priceUsd && inQuote && priceUsd / inQuote, amount: figure(liquidity.quote) }),
      usd: figure(liquidity.usd),
      volumeUsd: figure(said(pair.volume).h24),
      feeBps: null,
      bornAt: some(figure(pair.pairCreatedAt)),
    };
  });
}

/** CoinGecko's, beside the tokens it was asked about. Its pools say which tokens they
 *  hold by address alone, and their fee, where it knows it, at the end of their name:
 *  "CRCL / USDG 0.3%". */
export function toldByCoinGecko(body: unknown, network: string): Told[] {
  return list(said(body).included).map((one) => {
    const { attributes, relationships } = said(one);
    const a = said(attributes);
    const token = (v: unknown, priceUsd: unknown): ToldToken => {
      const id = text(said(said(v).data).id);
      return { address: id.startsWith(`${network}_`) ? id.slice(network.length + 1) : "", symbol: "", name: "", imageUrl: null, priceUsd: some(figure(priceUsd)), amount: null };
    };
    const fee = some(figure(/ (\d+(?:\.\d+)?)%$/.exec(text(a.name))?.[1]));
    return {
      address: text(a.address),
      base: token(said(relationships).base_token, a.base_token_price_usd),
      quote: token(said(relationships).quote_token, a.quote_token_price_usd),
      usd: figure(a.reserve_in_usd),
      volumeUsd: figure(said(a.volume_usd).h24),
      feeBps: fee && Math.round(fee * 100),
      bornAt: some(figure(Date.parse(text(a.pool_created_at)))),
    };
  });
}

/** Null for something a reader could take for something else. */
function partOf(chain: PoolChain, token: ToldToken, rate: (address: string) => StockRate): PoolPart | null {
  const stock = stockTokenFor(chain, token.address);
  if (stock) {
    const { priceUsd, perToken } = rate(stock.address);
    const logo = companyFor(chain, stock.address)?.logo ?? null;
    return { kind: "stock", address: stock.address, symbol: stock.symbol, name: companyName(stock), imageUrl: logo, priceUsd, amount: token.amount === null ? null : token.amount * perToken };
  }
  const known = KNOWN[chain][idOf(chain, token.address)];
  if (known) {
    const [kind, symbol] = known;
    return { ...token, kind, symbol, name: symbol, imageUrl: null, priceUsd: kind === "dollar" ? 1 : token.priceUsd };
  }
  const { symbol } = token;
  if (symbol === "" || symbol.length > LONGEST_SYMBOL || TAKEN.has(symbol.toUpperCase().replace(/^\$/, ""))) return null;
  return { ...token, kind: "coin", name: token.name || symbol };
}

const worthOf = ({ amount, priceUsd }: PoolPart) => (amount === null || priceUsd === null ? null : amount * priceUsd);

function poolOf(chain: PoolChain, told: Told, rate: (address: string) => StockRate): StockPool | null {
  const sides = [partOf(chain, told.base, rate), partOf(chain, told.quote, rate)];
  // Of two stocks, the one it is priced in the other.
  const stock = sides.find((one) => one?.kind === "stock");
  const other = sides.find((one) => one !== stock);
  if (!stock || !other || told.address === "") return null;
  const [held, facing] = [worthOf(stock), worthOf(other)];
  const inside = held === null || facing === null ? told.usd : held + facing;
  if (inside === null) return null;
  const usd = other.kind === "coin" ? Math.min(inside, 2 * (held ?? 0)) : inside;
  if (usd < MIN_USD) return null;
  const address = idOf(chain, told.address);
  return { id: `${chain}:${address}`, chain, address, stock, other, usd, volumeUsd: told.volumeUsd, feeBps: told.feeBps, bornAt: told.bornAt };
}

/** One network's pools, the biggest first. `told`: every feed's word, the fullest first:
 *  a pool that two of them know is the first one's, with what only the other knew. */
export function stockPoolsOf(chain: PoolChain, told: readonly Told[], rate: (address: string) => StockRate): StockPool[] {
  const by = new Map<string, Told>();
  for (const one of told) {
    const key = idOf(chain, one.address);
    const had = by.get(key);
    by.set(key, had ? { ...had, usd: had.usd ?? one.usd, volumeUsd: had.volumeUsd ?? one.volumeUsd, feeBps: had.feeBps ?? one.feeBps, bornAt: had.bornAt ?? one.bornAt } : one);
  }
  return [...by.values()].flatMap((one) => poolOf(chain, one, rate) ?? []).sort((a, b) => b.usd - a.usd);
}
