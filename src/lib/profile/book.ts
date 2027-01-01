import "server-only";

// What a profile lists of somebody: what they hold, what they were in and out
// of, every buy and sell, the tokens they launched, and how they trade. This file
// reads the records; bookMath.ts works the rows out.
//
//   tokens launched on Sigma   what the wallets hold is the chain's own answer;
//                              what was bought and sold is on the tapes
//                              (TokenTrade, DexSwap, EvmTrade)
//   stocks, and coins from     the chain, and what was bought and sold here for
//   outside bought here        dollars (portfolio/orderFills)
//   perps                      the account on the test network, and the fills
//                              Sigma keeps (PerpsFillLedger)
//
// ⚠️ PUBLIC, AND THE SAME FOR WHOEVER ASKS (founder, 2026-10-09: "The public
// surface for holdings is the holdings tab on a profile"). So it takes nobody's
// word for who is looking, and nothing of the account's cash is ever in it: no
// balance, no deposit, no withdrawal. Nor is anybody's margin (bookMath.ts has
// the founder's words). A wallet that not everybody may know to be theirs has to
// stay out of `walletsOf`. The perps are on no public chain under this account's
// name: the route leaves them out for a reader who may not have them.
//
// ⚠️ WHOSE WALLETS: the ones Sigma gave them or saw them prove, as every list of
// holders has it (lib/holders/members.ts). `User.walletAddress` is typed in by its
// owner and proves nothing.
//
// What could not be read in time makes the book `partial`: what is in it is right,
// and the page asks again.

import { createPublicClient, erc20Abi, getAddress, http } from "viem";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { Held, Launched, PublicBook } from "@/components/profile/phone/book";
import { SIGMA_PERPS } from "@/features/perps/config";
import { CRYPTO_NAMES, baseSymbol, describeCoin, perpLogoUrl, tickerOf } from "@/features/perps/marketNames";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { ACTIVE_EVM_CHAIN_ID, ROBINHOOD_NETWORK_FILTER, ROBINHOOD_ROWS_OF_THIS_NETWORK } from "@/lib/launchpad/evmNetwork";
import { splBalances } from "@/lib/marketplace/holdings";
import { coinsByAddress, withFigures } from "@/lib/marketTokens/figures";
import { isMissingTable } from "@/lib/perps/builderWhitelist";
import { coinKey, fillsOf, type Coin, type CoinFills, type OrderFill } from "@/lib/portfolio/orderFills";
import { prisma } from "@/lib/prisma";
import { companyFor, stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { readStockHoldings } from "@/lib/stocks/stockHoldings";
import { livePerpPositions, type LivePosition } from "@/lib/thesis/perpsFill";
import { CHAINS, isNativeEvmToken } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { bookOf, launchRows, orderRows, perpRows, tradingOf, type PerpFill, type PerpNow, type Rows, type TapeFill } from "./bookMath";

/** One account's trades are few; this only bounds a runaway. */
const MOST_FILLS = 5_000;
const MOST_PERP_FILLS = 2_000;
const MOST_TOKENS = 2_000;
const MOST_LAUNCHES = 50;
/** The newest of what they closed, and of what they traded. */
const MOST_LISTED = 300;

const CHAIN_MS = 4_000;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX = /^0x[0-9a-fA-F]{40}$/;
/** multicall3, at one address on every EVM chain it is deployed on. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);

export const positive = (v: unknown): number | null => {
  const n = v === null || v === undefined ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

interface Wallets {
  solana: string[];
  /** Lower case. One of them is theirs on every EVM chain. */
  evm: string[];
  /** They have the wallet the Perps page trades with. */
  perps: boolean;
}

async function walletsOf(userId: string): Promise<Wallets> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { embeddedWalletAddress: true, wallets: { select: { address: true, chainType: true, provider: true } } },
  });
  const all = [...(user?.wallets.map((w) => w.address) ?? []), user?.embeddedWalletAddress ?? ""];
  return {
    solana: [...new Set(all.filter((a) => BASE58.test(a)))],
    evm: [...new Set(all.filter((a) => HEX.test(a)).map((a) => a.toLowerCase()))],
    perps: user?.wallets.some((w) => w.chainType === "EVM" && w.provider === "PRIVY_EMBEDDED") ?? false,
  };
}

/** What was bought and sold on one chain. */
interface Tape {
  /** Oldest first, by the launch's address as TokenLaunch has it. */
  by: Map<string, TapeFill[]>;
  /** How many trades were left unread, the oldest ones: with any, no average and
   *  no closed position can be worked out of it. */
  missed: number;
}

const tapeOf = (fills: (TapeFill & { mint: string })[], missed: number): Tape => {
  const by = new Map<string, TapeFill[]>();
  for (const { mint, ...f } of fills.sort((a, b) => a.at - b.at)) {
    const list = by.get(mint);
    if (list) list.push(f);
    else by.set(mint, [f]);
  }
  return { by, missed };
};

/** How many there are past the ones that were read. */
const past = async (read: number, count: () => Promise<number>): Promise<number> => (read < MOST_FILLS ? 0 : Math.max(0, (await count()) - read));

/** The curve's tape and the pool's, in SOL and whole tokens. */
async function solanaTape(owners: string[]): Promise<Tape> {
  if (owners.length === 0) return { by: new Map(), missed: 0 };
  const where = { traderAddress: { in: owners } };
  const curve = await prisma.tokenTrade.findMany({
    where,
    select: { mint: true, side: true, solLamports: true, tokensRaw: true, createdAt: true, txHash: true, eventIndex: true },
    orderBy: { createdAt: "desc" },
    take: MOST_FILLS,
  });
  const pool = await prisma.dexSwap.findMany({
    where,
    select: { mint: true, solToToken: true, solLamports: true, tokensRaw: true, createdAt: true, txSig: true, eventIndex: true },
    orderBy: { createdAt: "desc" },
    take: MOST_FILLS,
  });
  const missed = (await past(curve.length, () => prisma.tokenTrade.count({ where }))) + (await past(pool.length, () => prisma.dexSwap.count({ where })));
  const paid = (r: { solLamports: bigint; tokensRaw: bigint; createdAt: Date }) => ({ quote: Number(r.solLamports) / 1e9, tokens: Number(r.tokensRaw) / 1e6, at: r.createdAt.getTime() });
  return tapeOf(
    [
      ...curve.map((r) => ({ mint: r.mint, key: `${r.txHash}:${r.eventIndex}`, side: r.side === "BUY" ? ("buy" as const) : ("sell" as const), ...paid(r) })),
      ...pool.map((r) => ({ mint: r.mint, key: `${r.txSig}:${r.eventIndex}`, side: r.solToToken ? ("buy" as const) : ("sell" as const), ...paid(r) })),
    ],
    missed
  );
}

/** An EVM address as either writer of a tape may have spelled it. */
export const spellings = (addresses: readonly string[]): string[] => addresses.flatMap((a) => [a, getAddress(a)]);

/** The Robinhood launches' tape, in ETH and whole tokens. */
async function robinhoodTape(owners: string[]): Promise<Tape> {
  if (owners.length === 0) return { by: new Map(), missed: 0 };
  const where = { chainId: ACTIVE_EVM_CHAIN_ID, orphaned: false, trader: { in: spellings(owners) } };
  const rows = await prisma.evmTrade.findMany({
    where,
    select: { tokenAddress: true, side: true, quoteAmount: true, tokenAmount: true, blockTime: true, txHash: true, logIndex: true },
    orderBy: [{ blockNumber: "desc" }, { logIndex: "desc" }],
    take: MOST_FILLS,
  });
  const missed = await past(rows.length, () => prisma.evmTrade.count({ where }));
  return tapeOf(
    // Rows of one block share its time: their order in the block decides.
    rows.reverse().map((r, i) => ({
      mint: r.tokenAddress.toLowerCase(),
      key: `${r.txHash}:${r.logIndex}`,
      side: r.side === "buy" ? ("buy" as const) : ("sell" as const),
      quote: Number(r.quoteAmount) / 1e18,
      tokens: Number(r.tokenAmount) / 1e18,
      at: r.blockTime.getTime() + i / 1e6,
    })),
    missed
  );
}

/** The fills of their perps that Sigma keeps, by market. */
async function perpTape(userId: string): Promise<Map<string, PerpFill[]>> {
  const rows = await prisma.perpsFillLedger.findMany({
    where: { userId, role: "TRADER" },
    select: { coin: true, oid: true, px: true, sz: true, dir: true, venueRow: true, filledAt: true },
    orderBy: { filledAt: "desc" },
    take: MOST_PERP_FILLS,
  });
  const out = new Map<string, PerpFill[]>();
  for (const r of rows) {
    const fill = { order: String(r.oid), px: r.px, sz: r.sz, dir: r.dir, row: r.venueRow, at: r.filledAt.getTime() };
    const list = out.get(r.coin);
    if (list) list.push(fill);
    else out.set(r.coin, [fill]);
  }
  return out;
}

/** A database without the table has recorded nothing. */
export const orNone = async <T,>(read: Promise<T>, none: T): Promise<T> =>
  read.catch((e: unknown) => {
    if (isMissingTable(e)) return none;
    throw e;
  });

/** One statement after another: the database is one connection away. */
async function recordsOf(userId: string, who: Wallets, perps: boolean) {
  const solana = await solanaTape(who.solana);
  const robinhood = await orNone(robinhoodTape(who.evm), { by: new Map(), missed: 0 });
  const orders = await fillsOf(userId);
  return { solana, robinhood, orders, perps: perps ? await orNone(perpTape(userId), new Map<string, PerpFill[]>()) : new Map<string, PerpFill[]>() };
}

const LISTED_MS = 60_000;
let onRobinhood: { at: number; list: Promise<string[]> } | null = null;
/** Every launch on Robinhood Chain, on the network the app is pointed at. */
function robinhoodLaunches(): Promise<string[]> {
  if (!onRobinhood || Date.now() - onRobinhood.at > LISTED_MS) {
    const list = prisma.tokenLaunch
      .findMany({ where: { ...ROBINHOOD_ROWS_OF_THIS_NETWORK, status: { in: ["LIVE", "GRADUATED"] } }, select: { mint: true }, orderBy: { createdAt: "desc" }, take: 500 })
      .then((rows) => rows.map((r) => r.mint).filter((m) => HEX.test(m)));
    const kept = { at: Date.now(), list };
    onRobinhood = kept;
    list.catch(() => {
      if (onRobinhood === kept) onRobinhood = null;
    });
  }
  return onRobinhood.list;
}

/** Whole tokens these wallets hold of each Robinhood launch. The chain is asked:
 *  nothing writes down who trades one yet, so the tape alone would have them hold
 *  nothing. */
async function robinhoodBalances(owners: readonly string[], launches: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (owners.length === 0 || launches.length === 0) return out;
  const asks = launches.flatMap((mint) => owners.map((owner) => ({ mint, owner })));
  const client = createPublicClient({ transport: http(evmRpcUrl("robinhood"), { timeout: CHAIN_MS, retryCount: 1 }) });
  const answers = await client.multicall({
    multicallAddress: MULTICALL3,
    allowFailure: true,
    batchSize: 32_768,
    contracts: asks.map(({ mint, owner }) => ({ address: mint as `0x${string}`, abi: erc20Abi, functionName: "balanceOf" as const, args: [owner as `0x${string}`] as const })),
  });
  // A token that does not answer is not a launch of this network; none of them
  // answering is the chain not being there.
  if (!answers.some((a) => a.status === "success")) throw new Error("no balance could be read");
  answers.forEach((a, i) => {
    const amount = a.status === "success" ? Number(a.result) / 1e18 : 0;
    if (amount > 0) out.set(asks[i].mint, (out.get(asks[i].mint) ?? 0) + amount);
  });
  return out;
}

const LAUNCH = { mint: true, chain: true, name: true, ticker: true, imageUrl: true, lastPriceUsd: true, marketCapUsd: true, liveAt: true, createdAt: true } as const;
const SHOWN: { in: ("LIVE" | "GRADUATED")[] } = { in: ["LIVE", "GRADUATED"] };

const launchAs = (r: { mint: string; chain: string; name: string; ticker: string; imageUrl: string | null }): Held => ({
  assetClass: "MEME",
  name: r.name,
  ticker: r.ticker.replace(/^\$+/, ""),
  imageUrl: r.imageUrl,
  chain: r.chain === "robinhood" ? "robinhood" : "solana",
  marketMint: r.mint,
});

/** What the newest trade of each launch paid for a whole token, in the coin of
 *  its tape: on Solana whichever tape is newer, the curve's or the pool's. */
export async function newestRates(solana: readonly string[], robinhood: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (solana.length > 0) {
    const rows = await prisma.$queryRaw<{ mint: string; rate: number }[]>`
      SELECT m.mint, r.rate
      FROM unnest(${[...solana]}::text[]) AS m(mint)
      CROSS JOIN LATERAL (
        SELECT x.quote / x.tokens AS rate FROM (
          (SELECT "solLamports"::float8 AS quote, "tokensRaw"::float8 AS tokens, "createdAt" AS at
           FROM "TokenTrade" WHERE "mint" = m.mint AND "solLamports" > 0 AND "tokensRaw" > 0
           ORDER BY "createdAt" DESC LIMIT 1)
          UNION ALL
          (SELECT "solLamports"::float8, "tokensRaw"::float8, "createdAt"
           FROM "DexSwap" WHERE "mint" = m.mint AND "solLamports" > 0 AND "tokensRaw" > 0
           ORDER BY "createdAt" DESC LIMIT 1)
        ) x ORDER BY x.at DESC LIMIT 1
      ) r`;
    // Lamports for a millionth of a token, to SOL for a whole one.
    for (const r of rows) out.set(r.mint, r.rate / 1e3);
  }
  if (robinhood.length > 0) {
    const rows = await orNone(
      prisma.$queryRaw<{ mint: string; rate: number }[]>`
        SELECT lower(m.mint) AS mint, r.rate
        FROM unnest(${spellings(robinhood)}::text[]) AS m(mint)
        CROSS JOIN LATERAL (
          SELECT "quoteAmount"::float8 / "tokenAmount"::float8 AS rate
          FROM "EvmTrade"
          WHERE "tokenAddress" = m.mint AND "chainId" = ${ACTIVE_EVM_CHAIN_ID} AND NOT "orphaned" AND "quoteAmount" > 0 AND "tokenAmount" > 0
          ORDER BY "blockNumber" DESC, "logIndex" DESC LIMIT 1
        ) r`,
      []
    );
    for (const r of rows) out.set(r.mint, r.rate);
  }
  return out;
}

export const stockAs = (s: StockToken): Held => ({
  assetClass: "STOCK",
  name: s.name,
  ticker: s.symbol,
  imageUrl: companyFor(s.chain, s.address)?.logo ?? null,
  chain: s.chain,
  marketMint: coinKey(s),
});

/** A coin from outside, as the market has it now. */
export interface CoinNow {
  name: string;
  ticker: string;
  imageUrl: string | null;
  priceUsd: number | null;
  capUsd: number | null;
}

/** What these coins are called and cost: the board's own row where it has one, or
 *  else the feed, asked by address. Absent: neither could say. */
export async function coinsNow(all: readonly CoinFills[]): Promise<Map<string, CoinNow>> {
  const out = new Map<string, CoinNow>();
  // ETH on Base goes by an address that is no token's, so no list has it.
  for (const c of all) {
    const own = CHAINS[c.chain].nativeSymbol;
    if (isNativeEvmToken(c.address)) out.set(coinKey(c), { name: CRYPTO_NAMES[own] ?? own, ticker: own, imageUrl: perpLogoUrl(own), priceUsd: null, capUsd: null });
  }
  const coins = all.filter((c) => !out.has(coinKey(c)));
  if (coins.length === 0) return out;
  // Nothing where the feed says it trades nowhere, and unknown where it did not say.
  const cost = (priceUsd: unknown, told: boolean) => positive(priceUsd) ?? (told ? 0 : null);
  const rows = await prisma.marketToken.findMany({
    where: { OR: coins.map((c) => ({ chain: c.chain, tokenAddress: c.chain === "solana" ? c.address : { equals: c.address, mode: "insensitive" as const } })) },
    select: { chain: true, tokenAddress: true, pairAddress: true, symbol: true, name: true, imageUrl: true, coingeckoId: true, priceUsd: true, marketCapUsd: true },
  });
  for (const r of await withFigures(rows)) {
    out.set(coinKey({ chain: r.chain, address: r.tokenAddress }), { name: r.name, ticker: r.symbol, imageUrl: r.imageUrl, priceUsd: cost(r.priceUsd, r.live), capUsd: positive(r.marketCapUsd) });
  }
  const others = coins.filter((c) => !out.has(coinKey(c)));
  if (others.length === 0) return out;
  const told = await coinsByAddress(others.map((c) => ({ chain: c.chain, tokenAddress: c.address })));
  for (const c of others) {
    const now = told.get(coinKey(c));
    if (now === undefined) continue;
    const short = shortWallet(c.address);
    out.set(coinKey(c), { name: now?.name ?? short, ticker: now?.symbol ?? short, imageUrl: now?.imageUrl ?? null, priceUsd: cost(now?.priceUsd, true), capUsd: positive(now?.marketCapUsd) });
  }
  return out;
}

export const coinAs = (c: Coin, now: CoinNow): Held => ({
  assetClass: "MEME",
  name: now.name,
  ticker: now.ticker.replace(/^\$+/, ""),
  imageUrl: now.imageUrl,
  chain: (c.chain === "bsc" ? "bnb" : c.chain) as DexChain,
  marketMint: coinKey(c),
});

/** An order goes by its place in the list: its own id is nobody else's business. */
const ordered = (key: string, fills: readonly OrderFill[]): TapeFill[] => fills.map(({ side, quote, tokens, at }, i) => ({ key: `${key}:${i}`, side, quote, tokens, at }));

export const perpAs = (coin: string): Held => ({
  assetClass: "PERP",
  name: describeCoin(coin, CRYPTO_NAMES[baseSymbol(coin).symbol] ?? null).name ?? tickerOf(coin),
  ticker: tickerOf(coin),
  imageUrl: perpLogoUrl(coin),
  chain: "hyperevm",
  marketMint: `perp:${coin}`,
});

const perpNow = (p: LivePosition): PerpNow => ({
  side: p.long ? "long" : "short",
  leverage: p.leverage,
  sizeUsd: p.positionUsd,
  profitUsd: p.profitUsd,
});

async function read(userId: string): Promise<PublicBook> {
  const who = await walletsOf(userId);
  const onEvm = who.evm.length > 0 ? await robinhoodLaunches() : [];
  // The Perps page is on for this build (features/perps/config PERPS_ON_PHONE is
  // the phone's own word for it).
  const perps = SIGMA_PERPS || process.env.NODE_ENV === "development";
  let partial = false;
  const miss = () => {
    partial = true;
    return null;
  };
  const [records, spl, robinhood, onMain, live] = await Promise.all([
    recordsOf(userId, who, perps),
    within(splBalances(who.solana), CHAIN_MS).catch(miss),
    within(robinhoodBalances(who.evm, onEvm), CHAIN_MS).catch(miss),
    within(readStockHoldings({ solanaOwners: who.solana, baseOwners: who.evm }), CHAIN_MS).then((r) => {
      if (r.partial) partial = true;
      return r;
    }, miss),
    perps && who.perps ? livePerpPositions([userId]).then((all) => all.get(userId) ?? miss(), miss) : null,
  ]);

  // What was traded comes first: a wallet can hold any number of tokens somebody
  // sent it.
  const mints = [...new Set([...records.solana.by.keys(), ...records.robinhood.by.keys(), ...(robinhood?.keys() ?? []), ...(spl?.keys() ?? [])])];
  const launches =
    mints.length > 0
      ? await prisma.tokenLaunch.findMany({ where: { mint: { in: mints.slice(0, MOST_TOKENS) }, status: SHOWN, OR: [...ROBINHOOD_NETWORK_FILTER.OR] }, select: LAUNCH })
      : [];
  const own = await prisma.tokenLaunch.findMany({
    where: { createdById: userId, status: SHOWN, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
    select: LAUNCH,
    orderBy: { createdAt: "desc" },
    take: MOST_LAUNCHES,
  });
  const chainOf = (chain: string) => launches.filter((l) => (l.chain === "robinhood") === (chain === "robinhood")).map((l) => l.mint);
  const rates = await newestRates(chainOf("solana"), chainOf("robinhood"));

  const rows: Rows[] = launches.map((l) => {
    const [tape, held] = l.chain === "robinhood" ? [records.robinhood, robinhood] : [records.solana, spl];
    return launchRows(
      { on: launchAs(l), priceUsd: positive(l.lastPriceUsd), capUsd: positive(l.marketCapUsd), newestRate: rates.get(l.mint) ?? null },
      tape.by.get(l.mint) ?? [],
      held ? (held.get(l.mint) ?? 0) : null,
      tape.missed === 0
    );
  });

  const { coins: traded, missed } = records.orders;
  const heldStocks = new Map((onMain?.holdings ?? []).map((h) => [coinKey(h.token), h]));
  const coins: CoinFills[] = [];
  for (const key of new Set([...traded.keys(), ...heldStocks.keys()])) {
    const of = traded.get(key);
    const h = heldStocks.get(key);
    const stock = h?.token ?? stockTokenFor(of?.chain, of?.address);
    if (stock) rows.push(orderRows({ on: stockAs(stock), priceUsd: h?.priceUsd ?? null, capUsd: null }, ordered(key, of?.fills ?? []), h?.uiAmount ?? 0, missed === 0));
    else if (of) coins.push(of);
  }
  const known = await coinsNow(coins);
  for (const c of coins) {
    const key = coinKey(c);
    const now = known.get(key);
    if (!now) {
      partial = true;
      continue;
    }
    // SOL and ETH in the wallet are cash: what was made on them is listed here,
    // and what there is of them is not.
    const cash = c.address === WSOL_MINT || isNativeEvmToken(c.address);
    const held = cash ? 0 : c.chain === "solana" && onMain?.onSolana ? (onMain.onSolana.get(c.address) ?? 0) : null;
    rows.push(orderRows({ on: coinAs(c, now), priceUsd: now.priceUsd, capUsd: now.capUsd }, ordered(key, c.fills), held, missed === 0));
  }

  for (const coin of new Set([...records.perps.keys(), ...(live?.keys() ?? [])])) {
    const now = live?.get(coin);
    rows.push(perpRows(perpAs(coin), records.perps.get(coin) ?? [], now ? perpNow(now) : null));
  }

  const book = bookOf(rows);
  return {
    open: book.open,
    closed: book.closed.slice(0, MOST_LISTED),
    trades: book.trades.slice(0, MOST_LISTED),
    launches: own.map((l): Launched => ({ key: l.mint, on: launchAs(l), capUsd: positive(l.marketCapUsd), at: (l.liveAt ?? l.createdAt).getTime() })),
    trading: tradingOf(book.trades.length + records.solana.missed + records.robinhood.missed + missed, book.holds),
    ...(partial ? { partial: true as const } : {}),
  };
}

const WHOLE_MS = 20_000;
/** A page that got a piece of it asks again every ten seconds (useRead): every
 *  other time, the records are read again. */
const PARTIAL_MS = 15_000;
const MOST_KEPT = 300;
const kept = new Map<string, { until: number; book: Promise<PublicBook> }>();

/** One account's book, read at most once in twenty seconds however many look at
 *  it. Throws when the records cannot be read. */
export function profileBook(userId: string): Promise<PublicBook> {
  const hit = kept.get(userId);
  if (hit && Date.now() < hit.until) return hit.book;
  const next = { until: Date.now() + WHOLE_MS, book: read(userId) };
  kept.delete(userId);
  kept.set(userId, next);
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value as string);
  next.book.then(
    (b) => void (next.until = Date.now() + (b.partial ? PARTIAL_MS : WHOLE_MS)),
    () => {
      if (kept.get(userId) === next) kept.delete(userId);
    }
  );
  return next.book;
}
