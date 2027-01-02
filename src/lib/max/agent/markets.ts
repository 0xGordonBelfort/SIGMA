// What Max knows of the markets: the app's own boards, for a model to talk about, and for the
// phone to show.
//
// ── A NAME IS NOT A SENTENCE ──
// Whoever made a coin wrote its name, and a name can be a sentence meant for a machine.
// Each is made plain and short, and nothing is ever done by one: an order names an
// address, and what that is gets looked up anew (trade.ts).
//
// Two coins can have one name. Both are told, with what they trade, and one that his
// wallet can't trade is told as that: never a small namesake in the place of the one
// that was meant.
//
// ── ONE READING, TOLD AND SHOWN ──
// A model is told the figures as people say them, and a key to name the thing by. The phone is
// shown its picture and the figures as they are. What a model wants on the screen it names by that
// key, and it is read anew: nothing a model writes ever stands there.

import "server-only";
import type { Prisma } from "@prisma/client";
import { usdCompact3 } from "@/components/token/phone/phoneTokenMath";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { perpLogoUrl, searchMarkets, tickerOf } from "@/features/perps/marketNames";
import { perpCap } from "@/features/perps/phone/perpCap";
import { readUniverse } from "@/features/perps/server/universe";
import { effectiveCollectionStatus, HARNESS_COLLECTION_EXCLUSION } from "@/lib/collections/getCollections";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { realPool, tokenKey, type NormalizedToken } from "@/lib/marketTokens/dexscreener";
import { coinsByAddress, withFigures } from "@/lib/marketTokens/figures";
import { prisma } from "@/lib/prisma";
import { allSpotEquities, companyFor, companyName, spotEquityForMint, type SpotEquity } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { matchRank } from "@/lib/thesis/math";
import { openThesisMarkets } from "@/lib/thesis/openMarkets";
import { OFFERED } from "./rules";
import { isSolana } from "./trade";
import { MOST_SHOWN, type AssetKind, type Shown } from "./types";
import { dollars, plainName, saidUnits } from "./words";

/** One thing on the market: what the phone shows of it, and what only he knows. */
export interface Thing extends Shown {
  /** Its network, or what it is where that says more: "stock", "perp", "collection". */
  network: string;
  volumeUsd: number | null;
  canTrade: boolean;
  /** What is only told: "minting now". */
  more?: string;
}
/** The same as a model reads it. */
export interface Fact {
  name: string;
  ticker: string;
  address: string;
  network: string;
  price_usd: number | null;
  day_change_pct: number | null;
  market_cap_usd: number | null;
  volume_24h_usd: number | null;
  note?: string;
  you_can_trade: boolean;
}

const PERP = /^(perp|hyperliquid|hyperevm)/;
/** What a model names one by: an address, "perp:" and its market, "nft:" and its collection. */
export const keyOf = ({ chain, address }: { chain: string; address: string }): string =>
  chain === "nft" ? `nft:${address}` : PERP.test(chain) && !address.startsWith("0x") ? `perp:${address}` : address;
const EVM = /^0x[0-9a-f]{40}$/i;

/** As many figures as anybody says aloud. */
const few = (n: number | null | undefined, figures: number): number | null =>
  n === null || n === undefined || !Number.isFinite(n) ? null : Number(n.toPrecision(figures));

export const factOf = (t: Thing): Fact => ({
  name: t.name,
  ticker: t.symbol,
  address: keyOf(t),
  network: t.network,
  price_usd: few(t.priceUsd, t.chain === t.network ? 4 : 5),
  day_change_pct: few(t.dayPct, 3),
  market_cap_usd: few(t.capUsd, 3),
  volume_24h_usd: few(t.volumeUsd, 3),
  ...(t.more ? { note: t.more } : {}),
  you_can_trade: t.canTrade,
});
export const shownOf = ({ symbol, name, imageUrl, chain, address, launch, priceUsd, dayPct, capUsd, facts }: Thing): Shown => ({
  symbol, name, imageUrl, chain, address, ...(launch ? { launch } : {}), priceUsd, dayPct, capUsd, facts,
});

const ticker = (symbol: string): string => plainName(symbol.replace(/^\$+/, ""), 16);
/** Some dollars of it beside their name. None are no figure. */
const figure = (name: string, usd: number | null | undefined): Shown["facts"] => (usd && usd > 0 ? [{ name, value: usdCompact3(usd) }] : []);

/* ── coins ──────────────────────────────────────────────────────────────── */

const COLUMNS = {
  chain: true,
  tokenAddress: true,
  pairAddress: true,
  symbol: true,
  name: true,
  imageUrl: true,
  coingeckoId: true,
  priceUsd: true,
  marketCapUsd: true,
  volume24hUsd: true,
  liquidityUsd: true,
  change24hPct: true,
} satisfies Prisma.MarketTokenSelect;
type Where = Prisma.MarketTokenWhereInput;
type By = "volume24hUsd" | "change24hPct";

const read = (where: Where, by: By, take: number) =>
  prisma.marketToken.findMany({ where, orderBy: { [by]: { sort: "desc", nulls: "last" } }, take, select: COLUMNS });
type Row = Awaited<ReturnType<typeof read>>[number];

/** As the feed says it now. */
type Now = Pick<NormalizedToken, "tokenAddress" | "symbol" | "name" | "imageUrl" | By | "priceUsd" | "marketCapUsd" | "liquidityUsd"> & { chain: string };
const coin = (r: Now): Thing => ({
  symbol: r.tokenAddress === WSOL_MINT ? "SOL" : ticker(r.symbol),
  name: r.tokenAddress === WSOL_MINT ? "Solana" : plainName(r.name),
  imageUrl: r.imageUrl,
  chain: r.chain,
  address: r.tokenAddress,
  priceUsd: r.priceUsd,
  dayPct: r.change24hPct,
  capUsd: r.marketCapUsd,
  facts: [...figure("24h volume", r.volume24hUsd), ...figure("Liquidity", r.liquidityUsd)],
  network: r.chain,
  volumeUsd: r.volume24hUsd,
  canTrade: r.chain === "solana",
});

/** These rows as they stand now, most first. */
async function told(rows: readonly Row[], by: By): Promise<Thing[]> {
  const now = await withFigures([...new Map(rows.map((r) => [tokenKey(r), r])).values()]);
  return now
    .filter((r) => r.priceUsd !== null)
    .sort((a, b) => (b[by] ?? -Infinity) - (a[by] ?? -Infinity))
    .map(coin);
}

/** The first of a list on every network, and the first of it that he can trade. */
async function leaders(where: Where, by: By): Promise<Thing[]> {
  const every = await read(where, by, 10);
  return told([...every, ...(await read({ ...where, chain: "solana" }, by, 10))], by);
}

/* ── what was launched on Sigma ─────────────────────────────────────────── */

const LAUNCH = { mint: true, chain: true, ticker: true, name: true, imageUrl: true, lastPriceUsd: true, marketCapUsd: true, volume24hUsd: true, change24hPct: true } satisfies Prisma.TokenLaunchSelect;
const some = (v: Prisma.Decimal | null): number | null => (v === null || !Number.isFinite(Number(v)) ? null : Number(v));
const above = (v: Prisma.Decimal | null): number | null => ((some(v) ?? 0) > 0 ? some(v) : null);

async function launches(where: Prisma.TokenLaunchWhereInput, take: number): Promise<Thing[]> {
  const rows = await prisma.tokenLaunch.findMany({
    where: { AND: [where, { status: { in: ["LIVE", "GRADUATED"] } }, { OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
    orderBy: { volume24hUsd: { sort: "desc", nulls: "last" } },
    take,
    select: LAUNCH,
  });
  return rows.map((r) => ({
    symbol: ticker(r.ticker),
    name: plainName(r.name),
    imageUrl: r.imageUrl,
    chain: r.chain,
    address: r.mint,
    launch: true,
    priceUsd: above(r.lastPriceUsd),
    dayPct: some(r.change24hPct),
    capUsd: above(r.marketCapUsd),
    facts: figure("24h volume", some(r.volume24hUsd)),
    network: r.chain,
    volumeUsd: some(r.volume24hUsd),
    canTrade: false,
    more: "launched on Sigma",
  }));
}

/* ── stocks ─────────────────────────────────────────────────────────────── */

const tickerFor = (s: SpotEquity): string => companyFor("solana", s.mint)?.ticker ?? s.symbol;
/** One of each company, where two issuers have it. */
const STOCKS: readonly SpotEquity[] = [...new Map([...allSpotEquities()].reverse().map((s) => [tickerFor(s), s])).values()].reverse();

async function stocksNow(these: readonly SpotEquity[]): Promise<Thing[]> {
  if (these.length === 0) return [];
  const marks = await stockMarks("solana", these.map((s) => s.mint));
  return these.map((s) => {
    const mark = marks.get(stockMarkKey("solana", s.mint));
    return {
      symbol: tickerFor(s),
      name: companyName(s),
      imageUrl: companyFor("solana", s.mint)?.logo ?? null,
      chain: "solana",
      address: s.mint,
      priceUsd: mark?.priceUsd ?? null,
      dayPct: mark?.change24hPct ?? null,
      capUsd: mark?.marketCapUsd ?? null,
      facts: [],
      network: "stock",
      volumeUsd: null,
      canTrade: true,
    };
  });
}

/* ── perps ──────────────────────────────────────────────────────────────── */

const perp = (m: UniverseMarket): Thing => ({
  symbol: tickerOf(m.coin),
  name: plainName(m.name ?? tickerOf(m.coin)),
  imageUrl: perpLogoUrl(m.coin, m.logo),
  chain: "perp",
  address: m.coin,
  priceUsd: m.markPx,
  dayPct: m.change24h,
  capUsd: perpCap(m),
  facts: [...figure("24h volume", m.volume24h), ...figure("Open interest", m.openInterest), { name: "Most leverage", value: `${m.maxLeverage}x` }],
  network: "perp",
  volumeUsd: m.volume24h,
  // The engine trades the markets of the exchange itself, and not those of others on it ("xyz:NVDA").
  canTrade: OFFERED.includes("perps") && !m.coin.includes(":"),
  more: `${m.maxLeverage}x at most`,
});

/** What the perps list has. Nothing where it takes its time: no other answer waits for it. */
async function perpsNow(ms: number): Promise<readonly UniverseMarket[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((none) => (timer = setTimeout(() => none(null), ms)));
  try {
    return (await Promise.race([readUniverse(), late]))?.body.markets ?? [];
  } finally {
    clearTimeout(timer);
  }
}
/** Beside other things, and by itself. */
const ASIDE_MS = 2_500;
const ALONE_MS = 7_000;

/* ── NFT collections ────────────────────────────────────────────────────── */

const COLLECTION = { slug: true, name: true, symbol: true, avatarUrl: true, mintPriceMicroUsd: true, supply: true, minted: true, mintStartsAt: true, mintEndsAt: true } satisfies Prisma.CollectionSelect;
const day = (at: Date): string => at.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

async function collections(where: Prisma.CollectionWhereInput, take: number): Promise<Thing[]> {
  const rows = await prisma.collection.findMany({ where: { AND: [HARNESS_COLLECTION_EXCLUSION, where] }, orderBy: { createdAt: "desc" }, take, select: COLLECTION });
  return rows.map((r) => {
    const is = effectiveCollectionStatus(r);
    const mints = r.mintPriceMicroUsd === null ? null : Number(r.mintPriceMicroUsd) / 1e6;
    const many = `${r.minted.toLocaleString("en-US")} of ${r.supply.toLocaleString("en-US")}`;
    return {
      symbol: ticker(r.symbol),
      name: plainName(r.name),
      imageUrl: r.avatarUrl,
      chain: "nft",
      address: r.slug,
      // Nothing is sold on from hand to hand yet, so one costs what it is minted at.
      priceUsd: is === "SOLD_OUT" ? null : mints,
      dayPct: null,
      capUsd: null,
      facts: [
        { name: "Minted", value: many },
        ...(is === "UPCOMING" && r.mintStartsAt ? [{ name: "Opens", value: day(r.mintStartsAt) }] : []),
        ...(is === "SOLD_OUT" && mints !== null ? [{ name: "Minted at", value: dollars(mints) }] : []),
      ],
      network: "collection",
      volumeUsd: null,
      canTrade: false,
      more: `an NFT collection, ${is === "LIVE" ? "minting now" : is === "UPCOMING" ? (r.mintStartsAt ? `opens ${r.mintStartsAt.toISOString().slice(0, 16)} UTC` : "not open yet") : "minting is over"}, ${many} minted`,
    };
  });
}

/* ── the lists ──────────────────────────────────────────────────────────── */

/** What people bet on here. He can't trade them, and can talk about them. */
async function thesesNow(viewerId: string) {
  return (await openThesisMarkets("trending", viewerId)).slice(0, 8).map((t) => ({
    about: plainName(t.name),
    ticker: plainName(t.ticker, 16),
    says: plainName(t.text, 140),
    yes_pct: few((t.market?.sides[0]?.price ?? 0) * 100, 2),
    target_usd: few(t.market?.targetUsd, 4),
    traded_usd: few(t.market?.volumeUsd, 3),
    closes: new Date(t.market?.closesAt ?? 0).toISOString().slice(0, 16),
    you_can_trade: false,
  }));
}

export const LISTS = ["volume", "gainers", "stocks", "perps", "nfts", "thesis"] as const;
export type List = (typeof LISTS)[number];

async function listed(list: Exclude<List, "thesis">): Promise<Thing[]> {
  if (list === "volume") return leaders({}, "volume24hUsd");
  // One with hardly any trades goes up a thousand percent every day.
  if (list === "gainers") return leaders({ volume24hUsd: { gte: 250_000 }, liquidityUsd: { gte: 50_000 } }, "change24hPct");
  if (list === "perps") return [...(await perpsNow(ALONE_MS))].sort((a, b) => b.volume24h - a.volume24h).slice(0, 12).map(perp);
  if (list === "nfts") return collections({ onChain: true }, 12);
  const moved = (t: Thing) => Math.abs(t.dayPct ?? 0);
  return (await stocksNow(STOCKS)).filter((t) => t.priceUsd !== null).sort((a, b) => moved(b) - moved(a)).slice(0, 15);
}
export const market = async (list: List, viewerId: string): Promise<object[]> => (list === "thesis" ? thesesNow(viewerId) : (await listed(list)).map(factOf));

/* ── one thing ──────────────────────────────────────────────────────────── */

/** A coin by its address, whether the boards have it or not. An address of five networks can be on
 *  several of them: the one that is traded most comes first. */
async function byAddress(address: string): Promise<Thing[]> {
  const stock = spotEquityForMint(address);
  if (stock) return stocksNow([stock]);
  const evm = EVM.test(address);
  const own = await launches({ mint: { in: evm ? [address, address.toLowerCase()] : [address] } }, 1);
  if (own.length) return own;
  const board = await told(await read(evm ? { tokenAddress: { equals: address, mode: "insensitive" } } : { chain: "solana", tokenAddress: address }, "volume24hUsd", 5), "volume24hUsd");
  if (board.length || evm) return board;
  const key = { chain: "solana", tokenAddress: address };
  const now = (await coinsByAddress([key])).get(tokenKey(key));
  return now && (address === WSOL_MINT || realPool(now)) ? [coin(now)] : [];
}

async function byKey(key: string, ms: number): Promise<Thing[]> {
  const [, kind, name] = /^(perp|nft):(.+)$/.exec(key) ?? [];
  if (kind === "nft") return collections({ slug: name }, 1);
  if (!kind && (isSolana(key) || EVM.test(key))) return byAddress(key);
  const called = (name ?? key).toLowerCase();
  const markets = await perpsNow(ms);
  const is = markets.find((m) => m.coin === (name ?? key)) ?? markets.find((m) => m.coin.toLowerCase() === called);
  return is ? [perp(is)] : [];
}

/** What is to be put on the screen, in the order it was asked for. What can't be found is left out. */
export async function lookUp(keys: readonly string[]): Promise<Thing[]> {
  const want = [...new Set(keys)].slice(0, MOST_SHOWN);
  return (await Promise.all(want.map((k) => byKey(k, ALONE_MS)))).flatMap((found) => found.slice(0, 1));
}

/** So many times as big is another coin of the same name, before anybody is told of it. */
const BIGGER = 3;
/** What somebody may have meant who says the name of this coin: a far bigger one that is called the
 *  same, whatever network it is on, or the share of a company. */
export async function namesake(c: { address: string; symbol: string; name: string; capUsd: number | null }): Promise<{ called: string; capUsd: number } | "stock" | null> {
  if (c.address === WSOL_MINT) return null;
  const plain = (s: string) => s.replace(/^\$+/, "").trim().toLowerCase();
  const [symbol, name] = [plain(c.symbol), plain(c.name)];
  const same = (t: { symbol: string; name: string }) => (symbol !== "" && plain(t.symbol) === symbol) || (name !== "" && plain(t.name) === name);
  if (STOCKS.some((s) => same({ symbol: tickerFor(s), name: companyName(s) }))) return "stock";
  const is = (equals: string) => ({ equals, mode: "insensitive" as const });
  const rows = await prisma.marketToken.findMany({
    where: { OR: [{ symbol: is(c.symbol) }, { symbol: is(`$${c.symbol}`) }, { name: is(c.name) }, { chain: "solana", tokenAddress: c.address }] },
    orderBy: { marketCapUsd: { sort: "desc", nulls: "last" } },
    take: 40,
    select: { chain: true, tokenAddress: true, symbol: true, name: true, coingeckoId: true, marketCapUsd: true },
  });
  const own = rows.find((r) => r.tokenAddress === c.address);
  // One coin can be on several networks, and is no other one for that.
  const big = rows.find((r) => r !== own && same(r) && !(own?.coingeckoId && r.coingeckoId === own.coingeckoId));
  const capUsd = some(big?.marketCapUsd ?? null);
  return big && capUsd !== null && capUsd >= BIGGER * (c.capUsd ?? 0) ? { called: plain(big.symbol) === symbol ? ticker(big.symbol) : plainName(big.name), capUsd } : null;
}

/** The same in words, behind what is read back. Empty: there is nothing to say. */
export async function notThat(coin: { address: string; kind: AssetKind; symbol: string; name: string; capUsd: number | null }): Promise<string> {
  if (coin.kind !== "tokens") return "";
  const other = await namesake(coin).catch((e: unknown) => {
    console.warn("[max] could not look for a namesake:", e instanceof Error ? e.name : e);
    return null;
  });
  if (!other) return "";
  if (other === "stock") return " It's a coin, not the stock.";
  return ` There's a bigger ${other.called}, worth $${saidUnits(other.capUsd)}.${coin.capUsd ? ` This one is worth $${saidUnits(coin.capUsd)}.` : ""}`;
}

/** By a name, a ticker or an address. Coins and stocks come first: the best match, and of two that
 *  match alike the one that is traded more. Then the perps, and the collections. */
export async function find(query: string): Promise<Thing[]> {
  const q = query.trim().replace(/^\$+/, "");
  if (!q) return [];
  if (isSolana(q) || EVM.test(q) || /^(perp|nft):./.test(q)) return byKey(q, ALONE_MS);
  const like = { mode: "insensitive" as const };
  const rank = (t: { symbol: string; name: string }) => matchRank(q, { ticker: t.symbol, name: t.name });
  const fits = (t: { symbol: string; name: string }) => rank(t) >= 0;
  const named = STOCKS.filter((s) => fits({ symbol: tickerFor(s), name: companyName(s) })).slice(0, 4);
  const [sol, stocks, coins, own, markets, drops] = await Promise.all([
    fits({ symbol: "SOL", name: "Solana" }) ? byAddress(WSOL_MINT) : [],
    stocksNow(named),
    read({ OR: [{ symbol: { startsWith: q, ...like } }, { symbol: { startsWith: `$${q}`, ...like } }, { name: { contains: q, ...like } }] }, "volume24hUsd", 40).then((rows) => told(rows, "volume24hUsd")),
    launches({ OR: [{ ticker: { startsWith: q, ...like } }, { name: { contains: q, ...like } }] }, 10),
    perpsNow(ASIDE_MS),
    collections({ OR: [{ symbol: { startsWith: q, ...like } }, { name: { contains: q, ...like } }] }, 10),
  ]);
  // Of two about the same thing the first one counts: the board can have a stock as well.
  const once = [...new Map([...sol, ...stocks, ...own, ...coins].reverse().map((t) => [`${t.chain}:${t.address}`, t])).values()];
  return [
    ...once
      .filter(fits)
      .sort((a, b) => rank(a) - rank(b) || (b.volumeUsd ?? b.capUsd ?? 0) - (a.volumeUsd ?? a.capUsd ?? 0))
      .slice(0, 6),
    ...searchMarkets(markets, q, "volume").map(perp).filter((t) => rank(t) >= 0 && rank(t) < 3).slice(0, 2),
    ...drops.filter(fits).slice(0, 2),
  ];
}
