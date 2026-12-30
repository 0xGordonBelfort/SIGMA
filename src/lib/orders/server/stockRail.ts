// Spot orders: whoever looks for a stock's fill has the rail settle its buy first; and
// whoever has too few dollars for a stock has it look for what earlier buys have left.
//
// What became of a buy is the rail's own settlement to say (src/lib/execution/
// advanceIntent.ts), and that runs when it is asked for: by the page that made the buy,
// for the minutes that it goes on asking; by the account's next trade; by a watcher that
// walks all of them, where one runs. Somebody who slides and closes the app may have none
// of the three, and their order would go on waiting for a buy that landed long ago. So
// the order asks for it itself, for this account's buys of this stock since the slide,
// right before it reads them (evidenceStock.ts).
//
// WHAT THAT WRITES IS THE RAIL'S, by the rail's own functions and under their guards.
// Every step starts from the state that it finds: asked for twice, or beside the page, the
// second one changes nothing. Nothing of an order is written here.
//
// Never throws, and it is back in time for whoever asked, whatever a node does. What is
// still going on then goes on to its end (`letEnd`), and the next look reads it.

import "server-only";
import { after } from "next/server";
import { Connection } from "@solana/web3.js";
import { OPEN_STATES, bringUpToDate, catchUp } from "@/lib/execution/advanceIntent";
import { prisma } from "@/lib/prisma";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { settleWithin } from "./pricesDecide";

/** The most that are asked about in one look, the oldest first: the slide's own is among
 *  the first since the slide. */
const AT_ONCE = 5;
/** Well inside what the reader itself is given (evidence.ts), with room to read them
 *  again. */
const SETTLED_WITHIN_MS = 4_000;
/** ... and a node has this long for each question. It is slow, but it settles the buy all
 *  the same: nobody waits for that. */
const ANSWERED_WITHIN_MS = 10_000;
/** Once it has taken longer, nobody waits for it for this long: they are asked about all
 *  the same, and what came of it is read at the next look. (A look goes through the slides
 *  one after another, everybody's. With a node that does not answer, or one buy that takes
 *  its time, each slide on a stock would cost the ones after it as much.) */
const UNWAITED_FOR_MS = 30_000;
let waitedFrom = 0;
/** The buys that are being asked about, by all looks together: what nobody waits for adds up.
 *  Each is once at any one time, whoever asks, and has its place for that half minute at the
 *  most. One more than so many is left for a later look. */
const GOING_AT_ONCE = 20;
const going = new Map<string, Promise<unknown>>();

/** The node that the rail itself goes by. An answer that it is busy is an answer. */
const railsNode = () =>
  new Connection(mainnetRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ANSWERED_WITHIN_MS) }),
  });

/** A function that has answered can be stopped at any point, in the middle of what the rail
 *  writes too, with the rows of somebody's balance locked. So it is told to wait. */
function letEnd<T>(work: Promise<T>): Promise<T> {
  try {
    after(work.catch(() => {}));
  } catch {
    // Nobody's request, a check or a script: nothing stops it there.
  }
  return work;
}

/** `buys`: which of the rail's records, as the reader asks for them. */
export async function settleStockBuys(buys: {
  userId: string;
  buyCaip2: string;
  buyToken: string | { equals: string; mode: "insensitive" };
  createdAt: { gte: Date; lte?: Date };
}): Promise<void> {
  const settled = settleWithin(async () => {
    const open = await prisma.crossChainIntent.findMany({
      // Waiting for a signature is one of them: it may have been signed and sent
      // without anybody having said so, and the rail finds that out too.
      where: { ...buys, state: { in: [...OPEN_STATES, "SIGNING"] } },
      orderBy: { createdAt: "asc" },
      take: AT_ONCE,
    });
    if (open.length === 0) return;
    const chain = railsNode();
    // Each by itself: one that a rail does not answer for holds up none of the others.
    await Promise.allSettled(
      open.map((buy) => {
        if (!going.has(buy.id) && going.size < GOING_AT_ONCE) {
          going.set(buy.id, settleWithin(() => letEnd(bringUpToDate(buy, chain)), UNWAITED_FOR_MS).finally(() => going.delete(buy.id)));
        }
        return going.get(buy.id);
      })
    );
  }, SETTLED_WITHIN_MS);
  if (Date.now() < waitedFrom) return;
  const is = await settled;
  if (!is.ok && is.why === "late") waitedFrom = Date.now() + UNWAITED_FOR_MS;
}

/** What earlier buys of this account's have reserved and never spent, and what its sales
 *  have brought in, is its own to spend again: the ticket for a stock does the same before
 *  it says that there are too few dollars (src/app/api/intents/quote/route.ts). */
export async function freeDollars(userId: string): Promise<void> {
  await settleWithin(() => letEnd(catchUp(userId, railsNode())), SETTLED_WITHIN_MS);
}
