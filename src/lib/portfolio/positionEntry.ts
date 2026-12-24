import "server-only";

// The signed-in account's AVERAGE ENTRY in one asset, read from the app's own
// trade records. averageEntry.ts has the arithmetic and the founder's words;
// this file knows where each venue keeps its fills.
//
//   a Sigma launch on Solana   TokenTrade (the curve) and DexSwap (the pool
//                              after graduation), by the account's Solana
//                              wallets. Paid in SOL.
//   a launch on Robinhood      EvmTrade (curve and pool), by the account's
//                              EVM wallets. Paid in ETH. Reorged rows are
//                              left out.
//   a registry stock           the account's FILLED buy intents
//                              (CrossChainIntent): dollars out of the USD
//                              balance, tokens delivered.
//
// ── WHAT THE ANSWER IS IN ──
// A stock's fills are recorded in dollars, so its average entry is a dollar
// price as paid at the time (`avgEntryUsd`), for one share: a fill delivers raw
// tokens, and lib/stocks/stockShares.ts says how many shares each stands for.
// A launch's fills are recorded in SOL or ETH, and nothing in the database
// says what a SOL was worth when each landed (the chart route reads the same
// tapes and says the same: "We don't have a SOL/USD oracle inline here").
// So a launch's answer is a RATIO: the average entry over the price of the
// asset's latest trade, both in the venue's own unit (`avgRatio`; 0.8 is an
// entry 20% under the latest trade). The page multiplies its current price
// and market cap by it. That is the same footing the page's chart stands on
// (the tape's shape, scaled to today's market cap), so an "Avg. entry" line
// drawn from it sits where it belongs against the candles. What it is NOT:
// the dollars the account actually spent, if SOL has moved since.
//
// ── WHAT IS NOT HERE ──
//   • A perp: the venue holds a position's entry price itself; nothing on the
//     phone reads it yet (there is no phone perps page).
//   • Tokens that reached a wallet without a recorded buy (sent in, granted,
//     bought on another venue): they have no cost on record, and
//     averageEntry leaves them out.
//   • A token that did not launch on Sigma: it has no trades here.

import { prisma } from "@/lib/prisma";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";
import { averageEntry, averageEntryByOwner, type EntryFill } from "./averageEntry";
import { closedTrades } from "./closedTrades";

export interface PositionEntry {
  /** Tokens the records leave the account holding, in whole tokens; a stock,
   *  in shares. */
  tokens: number;
  /** A launch: average entry ÷ the asset's latest trade price, in the venue's
   *  own unit. Null for a stock, or when the asset has no trade to compare. */
  avgRatio: number | null;
  /** A stock: the average entry in dollars, as paid. Null for a launch. */
  avgEntryUsd: number | null;
  /** The fill named by `sig` is among the ones read. */
  included: boolean;
}

/** One account's fills in one asset are few; this only bounds a runaway. */
const MAX_FILLS = 5_000;
/** sigma-launchpad's TOKEN_DECIMALS, and SigmaLaunchToken's. */
const SOLANA_DECIMALS = 6;
const EVM_DECIMALS = 18;

const NONE: PositionEntry = { tokens: 0, avgRatio: null, avgEntryUsd: null, included: false };

/** quote ÷ tokens of one fill, or null when it cannot price. */
const rate = (quote: number, tokens: number): number | null =>
  Number.isFinite(quote) && Number.isFinite(tokens) && tokens > 0 && quote > 0 ? quote / tokens : null;

/** The price of a Solana launch's latest trade, lamports per raw token, on
 *  whichever tape (the curve's or the pool's) is newer. Null with no trade. */
async function latestSolanaRate(mint: string): Promise<number | null> {
  const [lastCurve, lastPool] = await Promise.all([
    prisma.tokenTrade.findFirst({
      where: { mint },
      select: { solLamports: true, tokensRaw: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.dexSwap.findFirst({
      where: { mint },
      select: { solLamports: true, tokensRaw: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const newest = [lastCurve, lastPool]
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((r) => rate(Number(r.solLamports), Number(r.tokensRaw)))
    .find((r) => r !== null);
  return newest ?? null;
}

/** Every recorded fill of the given wallets in one Solana launch, on both
 *  tapes, with the wallet and the transaction each belongs to. `whole` is
 *  false when a tape returned as many rows as were asked for: the history
 *  may be cut short, and an average over part of one is not an average. */
async function solanaFills(
  mint: string,
  owners: readonly string[],
  cap: number
): Promise<{ fills: (EntryFill & { owner: string; tx: string })[]; whole: boolean }> {
  const [curve, pool] = await Promise.all([
    prisma.tokenTrade.findMany({
      where: { mint, traderAddress: { in: [...owners] } },
      select: { traderAddress: true, side: true, solLamports: true, tokensRaw: true, createdAt: true, txHash: true },
      orderBy: { createdAt: "asc" },
      take: cap,
    }),
    prisma.dexSwap.findMany({
      where: { mint, traderAddress: { in: [...owners] } },
      select: { traderAddress: true, solToToken: true, solLamports: true, tokensRaw: true, createdAt: true, txSig: true },
      orderBy: { createdAt: "asc" },
      take: cap,
    }),
  ]);
  return {
    whole: curve.length < cap && pool.length < cap,
    fills: [
      ...curve.map((t) => ({
        owner: t.traderAddress,
        tx: t.txHash,
        side: t.side === "BUY" ? ("buy" as const) : ("sell" as const),
        quote: Number(t.solLamports),
        tokens: Number(t.tokensRaw),
        at: t.createdAt.getTime(),
      })),
      ...pool.map((s) => ({
        owner: s.traderAddress,
        tx: s.txSig,
        side: s.solToToken ? ("buy" as const) : ("sell" as const),
        quote: Number(s.solLamports),
        tokens: Number(s.tokensRaw),
        at: s.createdAt.getTime(),
      })),
    ],
  };
}

export async function readPositionEntry(
  userId: string,
  asset: { chain: string; address: string; sig?: string | null }
): Promise<PositionEntry> {
  const sig = asset.sig?.trim() || null;

  // ── A registry stock: dollars for tokens ──
  const stock = stockTokenFor(asset.chain, asset.address);
  if (stock) {
    const rows = await prisma.crossChainIntent.findMany({
      where: {
        userId,
        state: "FILLED",
        buyFilledRaw: { not: null },
        buyToken: stock.chain === "solana" ? stock.address : { equals: stock.address, mode: "insensitive" },
      },
      select: {
        id: true,
        notionalMicroUsd: true,
        feeMicroUsd: true,
        buyFilledRaw: true,
        buyDecimals: true,
        sourceTxId: true,
        destTxId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: MAX_FILLS,
    });
    const fills: EntryFill[] = rows.map((r) => ({
      side: "buy",
      // What the buy took from the balance: the order and Sigma's fee on it.
      quote: Number(r.notionalMicroUsd + r.feeMicroUsd) / 1e6,
      tokens: Number(r.buyFilledRaw ?? 0n) / 10 ** r.buyDecimals,
      at: r.createdAt.getTime(),
    }));
    const pos = averageEntry(fills);
    const per = (await sharesPerToken(stock.chain))(stock.address);
    return {
      tokens: pos.tokens * per,
      avgRatio: null,
      avgEntryUsd: pos.avg === null ? null : pos.avg / per,
      included: sig !== null && rows.some((r) => r.id === sig || r.sourceTxId === sig || r.destTxId === sig),
    };
  }

  // ── A launch on Solana: the curve's tape and the pool's ──
  if (asset.chain === "solana") {
    const wallets = await prisma.wallet.findMany({
      where: { userId, caip2: SOLANA_MAINNET_CAIP2 },
      select: { address: true },
    });
    const owners = wallets.map((w) => w.address);
    if (owners.length === 0) return NONE;
    const mint = asset.address;
    // One account's wallets as ONE position, as the portfolio counts them.
    const [{ fills }, newest] = await Promise.all([solanaFills(mint, owners, MAX_FILLS), latestSolanaRate(mint)]);
    const pos = averageEntry(fills);
    return {
      tokens: pos.tokens / 10 ** SOLANA_DECIMALS,
      avgRatio: pos.avg !== null && newest !== null ? pos.avg / newest : null,
      avgEntryUsd: null,
      included: sig !== null && fills.some((f) => f.tx === sig),
    };
  }

  // ── A launch on Robinhood: the persisted EVM tape ──
  if (asset.chain === "robinhood") {
    const wallets = await prisma.wallet.findMany({
      where: { userId, chainType: "EVM" },
      select: { address: true },
    });
    const owners = [...new Set(wallets.map((w) => w.address.toLowerCase()))];
    if (owners.length === 0) return NONE;
    const token = { equals: asset.address, mode: "insensitive" as const };
    const [rows, last] = await Promise.all([
      prisma.evmTrade.findMany({
        where: {
          tokenAddress: token,
          orphaned: false,
          OR: owners.map((address) => ({ trader: { equals: address, mode: "insensitive" as const } })),
        },
        select: { side: true, quoteAmount: true, tokenAmount: true, blockTime: true, txHash: true, logIndex: true },
        orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        take: MAX_FILLS,
      }),
      prisma.evmTrade.findFirst({
        where: { tokenAddress: token, orphaned: false },
        select: { quoteAmount: true, tokenAmount: true },
        orderBy: [{ blockNumber: "desc" }, { logIndex: "desc" }],
      }),
    ]);
    const fills: EntryFill[] = rows.map((t, i) => ({
      side: t.side === "buy" ? "buy" : "sell",
      quote: Number(t.quoteAmount),
      tokens: Number(t.tokenAmount),
      // Rows of one block share its time: their order in the block decides.
      at: t.blockTime.getTime() + i / 1e6,
    }));
    const pos = averageEntry(fills);
    const newest = last ? rate(Number(last.quoteAmount), Number(last.tokenAmount)) : null;
    return {
      tokens: pos.tokens / 10 ** EVM_DECIMALS,
      avgRatio: pos.avg !== null && newest !== null ? pos.avg / newest : null,
      avgEntryUsd: null,
      included: sig !== null && rows.some((t) => t.txHash.toLowerCase() === sig.toLowerCase()),
    };
  }

  return NONE;
}

/** Every listed wallet's fills in one launch are read in one go; past this
 *  many rows on a tape the read is not trusted (see solanaFills). */
const MAX_HOLDER_FILLS = 20_000;

/** The average entry of each of a Solana launch's holders, by wallet, as the
 *  ratio `avgRatio` above is: the wallet's average entry over the price of
 *  the launch's latest trade (0.5 is an entry at half today's price). The
 *  token page's holder rows read it (founder, 2026-12-23: "Build the avg
 *  entry on the holder rows too"): a row's entry market cap is today's cap
 *  times it, and its move since entry is 1 over it, less one.
 *
 *  A wallet is ABSENT when its fills leave nothing held: it never bought
 *  here (the creator's own allocation, tokens sent in or granted), or it sold
 *  what it bought. The page draws an em dash for it.
 *  ⚠️ A wallet that bought some and was SENT more is averaged over what it
 *  bought only; the record has no cost for the rest.
 *
 *  Null (no figures at all) when the launch has no trade to compare with or
 *  a tape was too long to read whole. Each wallet is its own position here:
 *  the list is of wallets, not of accounts. */
export async function readHolderEntryRatios(mint: string, owners: readonly string[]): Promise<Map<string, number> | null> {
  const wallets = [...new Set(owners)];
  if (wallets.length === 0) return new Map();
  const [{ fills, whole }, newest] = await Promise.all([
    solanaFills(mint, wallets, MAX_HOLDER_FILLS),
    latestSolanaRate(mint),
  ]);
  if (!whole || newest === null) return null;
  const out = new Map<string, number>();
  for (const [owner, pos] of averageEntryByOwner(fills)) {
    if (pos.avg !== null) out.set(owner, pos.avg / newest);
  }
  return out;
}

/** One recorded fill of one wallet in a Solana launch, as the token page's
 *  holder drawer lists it and marks it on its chart. */
export interface HolderFill {
  /** The transaction it landed in, and its place among the wallet's fills. */
  id: string;
  side: "buy" | "sell";
  /** Whole tokens bought or sold. */
  tokens: number;
  /** The fill's own price ÷ the price of the launch's latest trade: the same
   *  footing as `avgRatio` above, so the page reads it at today's price and
   *  market cap. Null for a fill that cannot be priced. */
  ratio: number | null;
  /** When, in milliseconds. */
  at: number;
}

/** Every recorded fill of ONE wallet in one Solana launch, oldest first, on
 *  both tapes. The token page's holder drawer reads it (founder, 2026-12-23:
 *  "shows the holders buys and sells in the chart and avg entry as well as
 *  their portfolio/ current position"). The holders list carries the average
 *  these come to (readHolderEntryRatios); this is the run behind it.
 *
 *  What a fill is worth is NOT stored: the ledger keeps SOL and tokens, and
 *  nothing says what a SOL was worth as each landed (see the header). So a
 *  fill carries a ratio to the latest trade, as the average does, and the
 *  page multiplies today's price and market cap by it.
 *
 *  Empty for a wallet with no recorded trade here (tokens sent in or granted,
 *  the creator's own allocation). Null when the wallet's history was too long
 *  to read whole: part of one would list as if it were all of it. */
export async function readHolderFills(mint: string, owner: string): Promise<HolderFill[] | null> {
  const [{ fills, whole }, newest] = await Promise.all([solanaFills(mint, [owner], MAX_FILLS), latestSolanaRate(mint)]);
  if (!whole) return null;
  return fills
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.at - b.f.at || a.i - b.i)
    .map(({ f, i }) => {
      const own = rate(f.quote, f.tokens);
      return {
        id: `${f.tx}:${i}`,
        side: f.side,
        tokens: f.tokens / 10 ** SOLANA_DECIMALS,
        ratio: own !== null && newest !== null && newest > 0 ? own / newest : null,
        at: f.at,
      };
    });
}

/** A position somebody has closed, on the footing every launch figure here
 *  is: prices as ratios to the launch's latest trade, so the page turns them
 *  into dollars and market caps at today's price. */
export interface ClosedRecord {
  /** Whole tokens bought and sold again. */
  tokens: number;
  /** The average they were bought at, and sold at, over the latest trade's
   *  price. The gain is tokens x price x (exit - entry). */
  entryRatio: number;
  exitRatio: number;
  /** When the last of it was sold, in milliseconds. */
  closedAt: number;
}

/** What the ledger knows of one person in one launch. */
export interface LedgerRecord {
  /** Held by the records (bought here and not sold): whole tokens and their
   *  average entry. Null with nothing held. */
  open: { tokens: number; entryRatio: number } | null;
  /** Bought here and sold out, every round trip added up (closedTrades.ts). */
  closed: ClosedRecord | null;
}

function recordOf(fills: readonly EntryFill[], newest: number): LedgerRecord | null {
  const held = averageEntry(fills);
  const shut = closedTrades(fills);
  const open =
    held.avg !== null && held.avg > 0 ? { tokens: held.tokens / 10 ** SOLANA_DECIMALS, entryRatio: held.avg / newest } : null;
  const closed = shut
    ? {
        tokens: shut.tokens / 10 ** SOLANA_DECIMALS,
        entryRatio: shut.cost / shut.tokens / newest,
        exitRatio: shut.proceeds / shut.tokens / newest,
        closedAt: shut.closedAt,
      }
    : null;
  return open || closed ? { open, closed } : null;
}

/** What the ledger knows of each of these people in one Solana launch. A
 *  person is a KEY with one wallet or several (an account's wallets are one
 *  position, as readPositionEntry counts them); somebody with no recorded buy
 *  here is absent. Null when the launch has no trade to compare with, or a
 *  tape was too long to read whole. */
export async function readLedgerRecords(
  mint: string,
  people: ReadonlyMap<string, readonly string[]>
): Promise<Map<string, LedgerRecord> | null> {
  const keyOf = new Map<string, string>();
  for (const [key, wallets] of people) for (const w of wallets) if (!keyOf.has(w)) keyOf.set(w, key);
  if (keyOf.size === 0) return new Map();
  const [{ fills, whole }, newest] = await Promise.all([
    solanaFills(mint, [...keyOf.keys()], MAX_HOLDER_FILLS),
    latestSolanaRate(mint),
  ]);
  if (!whole || newest === null || !(newest > 0)) return null;
  const byKey = new Map<string, EntryFill[]>();
  for (const f of fills) {
    const key = keyOf.get(f.owner);
    if (key === undefined) continue;
    const list = byKey.get(key);
    if (list) list.push(f);
    else byKey.set(key, [f]);
  }
  const out = new Map<string, LedgerRecord>();
  for (const [key, list] of byKey) {
    const record = recordOf(list, newest);
    if (record) out.set(key, record);
  }
  return out;
}

/** The wallets a launch's closed trades are looked for among: those that took
 *  the most SOL out of it, on either tape. */
const CLOSED_CANDIDATES = 200;

/** A launch's closed trades, best gain first: the Closed half of the token
 *  page's Holders list (founder, 2026-12-24). Each wallet once. Null when the
 *  ledger could not be read whole. */
export async function readClosedTrades(mint: string, limit: number): Promise<({ owner: string } & ClosedRecord)[] | null> {
  const [curve, pool] = await Promise.all([
    prisma.tokenTrade.groupBy({
      by: ["traderAddress"],
      where: { mint, side: "SELL" },
      _sum: { solLamports: true },
      orderBy: { _sum: { solLamports: "desc" } },
      take: CLOSED_CANDIDATES,
    }),
    prisma.dexSwap.groupBy({
      by: ["traderAddress"],
      where: { mint, solToToken: false },
      _sum: { solLamports: true },
      orderBy: { _sum: { solLamports: "desc" } },
      take: CLOSED_CANDIDATES,
    }),
  ]);
  const wallets = [...new Set([...curve, ...pool].map((r) => r.traderAddress))];
  if (wallets.length === 0) return [];
  const records = await readLedgerRecords(mint, new Map(wallets.map((w) => [w, [w]])));
  if (!records) return null;
  const gain = (c: ClosedRecord) => c.tokens * (c.exitRatio - c.entryRatio);
  return [...records]
    .flatMap(([owner, r]) => (r.closed ? [{ owner, ...r.closed }] : []))
    .sort((a, b) => gain(b) - gain(a) || b.closedAt - a.closedAt)
    .slice(0, limit);
}
