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
// price as paid at the time (`avgEntryUsd`).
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
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";
import { averageEntry, type EntryFill } from "./averageEntry";

export interface PositionEntry {
  /** Tokens the records leave the account holding, in whole tokens. */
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
    return {
      tokens: pos.tokens,
      avgRatio: null,
      avgEntryUsd: pos.avg,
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
    const [curve, pool, lastCurve, lastPool] = await Promise.all([
      prisma.tokenTrade.findMany({
        where: { mint, traderAddress: { in: owners } },
        select: { side: true, solLamports: true, tokensRaw: true, createdAt: true, txHash: true },
        orderBy: { createdAt: "asc" },
        take: MAX_FILLS,
      }),
      prisma.dexSwap.findMany({
        where: { mint, traderAddress: { in: owners } },
        select: { solToToken: true, solLamports: true, tokensRaw: true, createdAt: true, txSig: true },
        orderBy: { createdAt: "asc" },
        take: MAX_FILLS,
      }),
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
    const fills: EntryFill[] = [
      ...curve.map((t): EntryFill => ({
        side: t.side === "BUY" ? "buy" : "sell",
        quote: Number(t.solLamports),
        tokens: Number(t.tokensRaw),
        at: t.createdAt.getTime(),
      })),
      ...pool.map((s): EntryFill => ({
        side: s.solToToken ? "buy" : "sell",
        quote: Number(s.solLamports),
        tokens: Number(s.tokensRaw),
        at: s.createdAt.getTime(),
      })),
    ];
    const pos = averageEntry(fills);
    // The asset's latest trade, on whichever tape is newer.
    const newest = [lastCurve, lastPool]
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => rate(Number(r.solLamports), Number(r.tokensRaw)))
      .find((r) => r !== null);
    return {
      tokens: pos.tokens / 10 ** SOLANA_DECIMALS,
      avgRatio: pos.avg !== null && newest != null ? pos.avg / newest : null,
      avgEntryUsd: null,
      included: sig !== null && (curve.some((t) => t.txHash === sig) || pool.some((s) => s.txSig === sig)),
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
