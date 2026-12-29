import "server-only";

// What was bought and sold for dollars: a stock, and a coin Sigma has no market
// for. A launch's trades are on its own tape (positionEntry.ts). These are on the
// orders (CrossChainIntent), and this is the one place that reads an order as a
// trade.
//
//   a purchase   what it took from the balance, Sigma's fee included, and what
//                was delivered
//   a sale       what it put into the balance, Sigma's fee taken out, and what
//                was sold (execution/orderSide.ts says which of the two it is)
//
// Both are in dollars as they were, so nothing here is a ratio to a later price.
// A stock is counted in shares, as it is priced (stocks/stockShares.ts).

import type { Prisma } from "@prisma/client";
import { isConversion } from "@/lib/execution/conversion";
import { isLedgerDollar, orderSide } from "@/lib/execution/orderSide";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { prisma } from "@/lib/prisma";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { caip2For, chainForCaip2, SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { averageEntry, type EntryFill } from "./averageEntry";
import { closedTrades } from "./closedTrades";

/** A coin by its network and its address there. */
export interface Coin {
  chain: string;
  address: string;
}

export interface OrderFill extends EntryFill {
  /** What the trade goes by: the order's own id, and its transactions'. */
  ids: string[];
}

/** One coin of somebody's, and what they did in it, oldest first. */
export interface CoinFills {
  chain: SigmaChain;
  address: string;
  fills: OrderFill[];
}

const COLUMNS = {
  id: true,
  userId: true,
  sellCaip2: true,
  sellToken: true,
  sellDecimals: true,
  sellRaw: true,
  buyCaip2: true,
  buyToken: true,
  buyDecimals: true,
  buyFilledRaw: true,
  notionalMicroUsd: true,
  feeMicroUsd: true,
  sourceTxId: true,
  destTxId: true,
  idempotencyKey: true,
  createdAt: true,
} as const;
type Order = Prisma.CrossChainIntentGetPayload<{ select: typeof COLUMNS }>;

const DONE = { state: "FILLED", buyFilledRaw: { not: null } } as const;
/** Past this many orders a read of one coin is not trusted: an average over a
 *  part of a history is not an average. */
const MOST = 20_000;
/** The newest orders of one person that are read. */
const MOST_OF_ONE = 5_000;

/** The market feed says "bsc" where a board says "bnb". */
const networkOf = (chain: string): SigmaChain | null => SIGMA_CHAINS.find((c) => c === (chain === "bnb" ? "bsc" : chain)) ?? null;

/** One coin, whatever case an EVM address came in. */
export const coinKey = (c: Coin): string => `${c.chain}:${c.chain === "solana" ? c.address : c.address.toLowerCase()}`;

/** An order as a trade in whole tokens. Null for one that only took dollars from
 *  one network to another, and for the step before or after somebody's trade. */
async function tradeOf(o: Order): Promise<(Omit<CoinFills, "fills"> & { fill: OrderFill }) | null> {
  const sold = orderSide(o) === "sell";
  const caip2 = sold ? o.sellCaip2 : o.buyCaip2;
  const address = sold ? o.sellToken : o.buyToken;
  const chain = chainForCaip2(caip2);
  if (!chain || isLedgerDollar(caip2, address) || isConversion(o)) return null;

  const came = o.buyFilledRaw ?? 0n;
  const brought = rawToMicroUsd(came, o.buyDecimals);
  const dollars = sold ? (brought > o.feeMicroUsd ? brought - o.feeMicroUsd : 0n) : o.notionalMicroUsd + o.feeMicroUsd;
  const tokens = sold ? Number(o.sellRaw) / 10 ** o.sellDecimals : Number(came) / 10 ** o.buyDecimals;
  const stock = stockTokenFor(chain, address);
  return {
    chain,
    address,
    fill: {
      side: sold ? "sell" : "buy",
      quote: Number(dollars) / 1e6,
      tokens: stock ? tokens * (await sharesPerToken(stock.chain))(stock.address) : tokens,
      at: o.createdAt.getTime(),
      ids: [o.id, o.sourceTxId, o.destTxId].flatMap((id) => (id ? [id] : [])),
    },
  };
}

/** What each of these people bought and sold of one coin, oldest first, by their
 *  account. Somebody who never did is absent. */
export async function fillsIn(coin: Coin, userIds: readonly string[]): Promise<Map<string, OrderFill[]>> {
  const out = new Map<string, OrderFill[]>();
  const chain = networkOf(coin.chain);
  if (!chain || userIds.length === 0) return out;
  const caip2 = caip2For(chain);
  if (isLedgerDollar(caip2, coin.address)) return out;
  const token = chain === "solana" ? coin.address : { equals: coin.address, mode: "insensitive" as const };
  const orders = await prisma.crossChainIntent.findMany({
    where: {
      ...DONE,
      userId: { in: [...userIds] },
      OR: [
        { buyCaip2: caip2, buyToken: token },
        { sellCaip2: caip2, sellToken: token },
      ],
    },
    select: COLUMNS,
    orderBy: { createdAt: "asc" },
    take: MOST,
  });
  if (orders.length === MOST) throw new Error(`${orders.length} orders in ${coinKey(coin)}: too many to read whole`);
  for (const o of orders) {
    const trade = await tradeOf(o);
    if (!trade) continue;
    const list = out.get(o.userId);
    if (list) list.push(trade.fill);
    else out.set(o.userId, [trade.fill]);
  }
  return out;
}

/** Everything one person bought and sold for dollars, by coin, and how many of
 *  their orders were left unread, the oldest ones. */
export async function fillsOf(userId: string): Promise<{ coins: Map<string, CoinFills>; missed: number }> {
  const where = { ...DONE, userId };
  const orders = await prisma.crossChainIntent.findMany({ where, select: COLUMNS, orderBy: { createdAt: "desc" }, take: MOST_OF_ONE });
  const missed = orders.length < MOST_OF_ONE ? 0 : Math.max(0, (await prisma.crossChainIntent.count({ where })) - orders.length);
  const coins = new Map<string, CoinFills>();
  for (const o of orders.reverse()) {
    const trade = await tradeOf(o);
    if (!trade) continue;
    const { fill, ...coin } = trade;
    const key = coinKey(coin);
    const of = coins.get(key);
    if (of) of.fills.push(fill);
    else coins.set(key, { ...coin, fills: [fill] });
  }
  return { coins, missed };
}

/** What the orders say of one person in one coin, in dollars a token (a stock's,
 *  a share): what they hold by them, and what they got out of. */
export interface OrderRecord {
  open: { tokens: number; entryUsd: number } | null;
  /** Bought and sold out, every time in and out added up (closedTrades.ts). */
  closed: { tokens: number; entryUsd: number; exitUsd: number; closedAt: number } | null;
}

/** The same for each of these people, by their account. */
export async function recordsIn(coin: Coin, userIds: readonly string[]): Promise<Map<string, OrderRecord>> {
  const out = new Map<string, OrderRecord>();
  for (const [id, fills] of await fillsIn(coin, userIds)) {
    const held = averageEntry(fills);
    const shut = closedTrades(fills);
    const open = held.avg !== null && held.avg > 0 ? { tokens: held.tokens, entryUsd: held.avg } : null;
    const closed = shut
      ? { tokens: shut.tokens, entryUsd: shut.cost / shut.tokens, exitUsd: shut.proceeds / shut.tokens, closedAt: shut.closedAt }
      : null;
    if (open || closed) out.set(id, { open, closed });
  }
  return out;
}
