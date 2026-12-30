// Spot orders: whoever looks for a stock's fill has the rail settle its buy first.
//
// What became of a buy is the rail's own settlement to say (src/lib/execution/
// advanceIntent.ts), and that runs when it is asked for: by the page that made the buy,
// by the account's next trade, by a watcher that walks all of them. Somebody who slides
// and closes the app has none of the three, and their order would go on waiting for a
// buy that landed long ago. So the order asks for it itself, for this account's buys of
// this stock since the slide, right before it reads them (evidenceStock.ts).
//
// WHAT THAT WRITES IS THE RAIL'S, by the rail's own function and under its guards. Every
// step starts from the state that it finds: asked for twice, or beside the page, the
// second one changes nothing. Nothing of an order is written here.
//
// Never throws, and it is back in time for the reader that asked, whatever a node does.
// What is still going on then ends by itself, and the next look asks again.

import "server-only";
import { Connection } from "@solana/web3.js";
import { OPEN_STATES, bringUpToDate } from "@/lib/execution/advanceIntent";
import { prisma } from "@/lib/prisma";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { settleWithin } from "./pricesDecide";

/** The most that are asked about in one look, the oldest first: the slide's own is among
 *  the first since the slide. */
const AT_ONCE = 5;
/** Well inside what the reader itself is given (evidence.ts), with room to read them again. */
const SETTLED_WITHIN_MS = 4_000;

/** `buys`: which of the rail's records, as the reader asks for them. */
export async function settleStockBuys(buys: {
  userId: string;
  buyCaip2: string;
  buyToken: string | { equals: string; mode: "insensitive" };
  createdAt: { gte: Date; lte?: Date };
}): Promise<void> {
  await settleWithin(async () => {
    const open = await prisma.crossChainIntent.findMany({
      // Waiting for a signature is one of them: it may have been signed and sent
      // without anybody having said so, and the rail finds that out too.
      where: { ...buys, state: { in: [...OPEN_STATES, "SIGNING"] } },
      orderBy: { createdAt: "asc" },
      take: AT_ONCE,
    });
    if (open.length === 0) return;
    const chain = new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true });
    // Each by itself: one that a rail does not answer for holds up none of the others.
    await Promise.allSettled(open.map(async (buy) => bringUpToDate(buy, chain)));
  }, SETTLED_WITHIN_MS);
}
