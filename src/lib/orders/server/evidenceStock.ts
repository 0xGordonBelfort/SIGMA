// Spot orders: proof of a fill on a registry stock. The reading; the judging
// is evidenceMatch.ts `judgeStockIntent` and `judgeStockCandidates`.
//
// ── THE PROOF IS THE BUY'S OWN RECORD ON THE RAIL ──
// A stock is bought through the intent rail (CrossChainIntent): the server
// prices and builds the buy, the owner signs it, and the rail's settlement
// (src/lib/execution/advanceIntent.ts) decides what became of it. That is the
// only thing that marks a buy FILLED, after it has matched the transaction
// that landed to the one the server built and measured what was delivered.
// So a stock's fill is proved by the row, for this account and this stock,
// made after the slide and marked FILLED; nothing a browser sends can make
// one. (A stock that is sold by hand has a row too. No order sells one.)
//
// WHO ASKS FOR THAT SETTLEMENT: the page that made the buy, for some minutes, and
// both readers here, before they read (stockRail.ts). So an order whose owner closed
// the app right after the slide is settled as well, by the orders' own watcher, and
// needs no other. A buy that is still on its way after that is never called a fill
// early, and never called "no such trade" either.
//
// ── ONE BUY, SEVERAL NAMES ──
// A browser names a buy by its transaction; the server, finding it by
// itself, names it by its record. One buy must still prove one order, so
// before a buy is offered as proof every FILLED order is searched for it
// under every name it has, and a confirmed fill is always kept under the
// record's own name (evidenceMatch.ts says why).
//
// ── WITH NOTHING REPORTED (`discover`) ──
// The account's buys of this stock begun while the slide can have been going
// on, oldest first. The answer is the first that settled and that the service
// takes for this order (evidenceMatch.ts `firstTaken`).
//
// Nothing here throws, and nothing here writes (what is asked of the rail is written
// in its own books, by itself).

import "server-only";
import { prisma } from "@/lib/prisma";
import { SIGMA_CHAINS, caip2For, type SigmaChain } from "@/lib/wallets/chains";
import { FILL_EVIDENCE_SKEW_MS } from "../constants";
import { parseFillRef } from "../fill";
import type { EvidenceOrder, EvidenceResult } from "../ports";
import {
  SOURCE_UNREAD,
  isSought,
  judgeStockCandidates,
  judgeStockIntent,
  stockIntentNames,
  type AcceptTrade,
  type StockIntentLike,
} from "./evidenceMatch";
import { settleStockBuys } from "./stockRail";

const DATABASE_UNREAD: EvidenceResult = { ...SOURCE_UNREAD, why: "the database could not be read" };

/** The buys looked at for one slide: an account's buys of one stock since
 *  one slide are one or two. */
const MAX_CANDIDATES = 20;
/** The rows read for one reported transaction. There should be one. */
const SAME_TRANSACTION_ROWS = 5;

const INTENT = {
  id: true,
  userId: true,
  state: true,
  failureCode: true,
  buyCaip2: true,
  buyToken: true,
  buyFilledRaw: true,
  buyDecimals: true,
  notionalMicroUsd: true,
  feeMicroUsd: true,
  sourceTxId: true,
  destTxId: true,
  createdAt: true,
  updatedAt: true,
  terminalAt: true,
} as const;

/** The network the order's stock lives on, as the rail names it. */
function buyCaip2Of(order: EvidenceOrder): string | null {
  return (SIGMA_CHAINS as readonly string[]).includes(order.chain) ? caip2For(order.chain as SigmaChain) : null;
}

/** This account's buys of this stock begun since the slide, as the rail keeps them. Null
 *  with no network or no slide time: there is nothing to look by then. */
function buysSince(order: EvidenceOrder, buyCaip2: string | null) {
  if (!buyCaip2 || !Number.isFinite(order.fillStartedAt)) return null;
  return {
    userId: order.userId,
    buyCaip2,
    // An EVM address is the same address in any case; a Solana mint is not.
    buyToken: buyCaip2.startsWith("eip155:") ? { equals: order.address, mode: "insensitive" as const } : order.address,
    createdAt: {
      gte: new Date(order.fillStartedAt - FILL_EVIDENCE_SKEW_MS),
      // The buys the owner makes by hand afterwards are not read at all:
      // enough of them would hide the slide's own among those left out.
      ...(order.notAfter === undefined ? {} : { lte: new Date(order.notAfter) }),
    },
  };
}

/**
 * Of these buys, the ids of those that already FILL another order, under any
 * name. Asked of `fillRef` alone, which nothing but a fill writes: what a
 * browser only SAID of its slide is kept in a column of its own and counts
 * for nothing here, or anybody could keep an owner's buy from being found by
 * reporting it against an order of theirs.
 */
async function heldElsewhere(order: EvidenceOrder, intents: readonly StockIntentLike[]): Promise<Set<string>> {
  const owner = new Map<string, string>();
  for (const intent of intents) for (const name of stockIntentNames(intent)) owner.set(name, intent.id);
  if (owner.size === 0) return new Set();
  const held = await prisma.spotOrder.findMany({
    where: { id: { not: order.id }, fillRef: { in: [...owner.keys()] } },
    select: { fillRef: true },
  });
  const out = new Set<string>();
  for (const h of held) {
    const id = h.fillRef === null ? undefined : owner.get(h.fillRef);
    if (id !== undefined) out.add(id);
  }
  return out;
}

/** Is the reported trade this order's fill? */
export async function checkStock(order: EvidenceOrder, ref: string): Promise<EvidenceResult> {
  const named = parseFillRef(ref);
  if (!named) return { state: "rejected", why: "that is not a trade's name" };
  const buyCaip2 = buyCaip2Of(order);
  const buys = buysSince(order, buyCaip2);
  if (buys) await settleStockBuys(buys);

  let intent: StockIntentLike | null;
  let held = false;
  try {
    if (named.kind === "intent") {
      intent = await prisma.crossChainIntent.findUnique({ where: { id: named.value }, select: INTENT });
    } else {
      // By either of its transactions, among THIS account's buys: the
      // account's own rows are few and found by an index, and another
      // account's buy is simply not there. A hash is the same hash in any
      // case; a Solana signature is not.
      const id = named.kind === "tx" ? { equals: named.value, mode: "insensitive" as const } : named.value;
      const rows = await prisma.crossChainIntent.findMany({
        where: { userId: order.userId, OR: [{ sourceTxId: id }, { destTxId: id }] },
        select: INTENT,
        orderBy: { createdAt: "desc" },
        take: SAME_TRANSACTION_ROWS,
      });
      // A transaction is one buy's. Where more than one row names it (a
      // browser can hand the rail a signature that is not its buy's), the
      // settled one is the row the rail itself matched to it.
      intent = rows.find((r) => r.state === "FILLED") ?? rows[0] ?? null;
    }
    if (intent) held = (await heldElsewhere(order, [intent])).has(intent.id);
  } catch {
    return DATABASE_UNREAD;
  }
  return judgeStockIntent({ intent, order, buyCaip2, heldByAnotherOrder: held });
}

/** With nothing reported: is there a buy that is this slide's? */
export async function discoverStock(order: EvidenceOrder, accept?: AcceptTrade): Promise<EvidenceResult> {
  const buyCaip2 = buyCaip2Of(order);
  let intents: StockIntentLike[] = [];
  let held = new Set<string>();
  try {
    // With nothing to search by, the judge says what is missing.
    const buys = buysSince(order, buyCaip2);
    if (buys) {
      await settleStockBuys(buys);
      intents = await prisma.crossChainIntent.findMany({
        where: buys,
        select: INTENT,
        orderBy: { createdAt: "asc" },
        // One more than are judged, to know when there were more.
        take: MAX_CANDIDATES + 1,
      });
      held = await heldElsewhere(order, intents);
    }
  } catch {
    return DATABASE_UNREAD;
  }
  return judgeStockCandidates({
    intents: intents.slice(0, MAX_CANDIDATES).filter((i) => isSought(order, stockIntentNames(i))),
    held,
    order,
    buyCaip2,
    accept,
    partial: intents.length > MAX_CANDIDATES,
  });
}
