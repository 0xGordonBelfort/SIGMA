import "server-only";

// Somebody's own cash-outs, as their own requests look at them, and what a page is told.
//
// Apart from advanceWithdrawal.ts because that one is loaded by a plain Node job too,
// which reads no setting of the app's.

import { after } from "next/server";
import type { Withdrawal, WithdrawalState } from "@prisma/client";
import { Connection } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { bringWithdrawalUpToDate, catchUpWithdrawals, isOvertaken, seeThrough } from "@/lib/execution/advanceWithdrawal";
import { Look } from "@/lib/execution/evmPast";
import { sameWish, type Wish } from "@/lib/execution/withdrawalSettlement";

/** The preview signs a developer in as somebody else, on the real database. Looking at
 *  their pages must not settle or close what is theirs. */
export const onlyLooking = () => process.env.NODE_ENV === "development" && process.env.SIGMA_DEV_PREVIEW_SESSION === "1";

/** One chain read each, because the page asks again anyway: a busy node is not asked five
 *  times over inside one request. */
const mainnet = () => new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true });

/** The questions of one look that an order or a cash-out waits for. It goes on where the
 *  last one stopped. */
const FEW = 12;

/** Waited for so long, or null. What takes longer goes on behind the answer, and `after`
 *  keeps the process for it: one that is stopped in the middle of a database transaction
 *  leaves its rows locked. */
async function waitedFor<T>(look: Promise<T>, ms: number): Promise<T | null> {
  after(() => look);
  return Promise.race([look, new Promise<null>((done) => setTimeout(() => done(null), ms))]);
}

/** Everything of theirs that is still open, and how many of them have ended by that. Never
 *  throws. `withinMs`: for a request that has to go on. */
export async function catchUpOwn(userId: string, withinMs?: number, questions = FEW): Promise<number> {
  if (onlyLooking()) return 0;
  const look = catchUpWithdrawals(userId, mainnet(), questions);
  return withinMs === undefined ? look : ((await waitedFor(look, withinMs)) ?? 0);
}

/** One of theirs after a look at the chain, and whether that says it can still arrive. */
async function lookedAt(w: Withdrawal, withinMs: number, questions?: Look): Promise<[now: Withdrawal, canArrive: boolean]> {
  if (onlyLooking()) return [w, false];
  const look = bringWithdrawalUpToDate(w, mainnet(), questions).catch((e) => {
    // The chain could not be asked, which says nothing about it: what the books say
    // stands, and whoever waits for the end of it asks again.
    console.warn(`[withdrawals] ${w.id} could not be brought up to date:`, e);
    return false;
  });
  const canArrive = (await waitedFor(look, withinMs)) ?? false;
  return [(await prisma.withdrawal.findUnique({ where: { id: w.id } })) ?? w, canArrive];
}

export const broughtUpToDate = async (w: Withdrawal): Promise<Withdrawal> => (await lookedAt(w, 6_000))[0];

/** One that has just been handed in, seen to its end behind the answer. */
export async function seeOwnThrough(id: string): Promise<void> {
  if (!onlyLooking()) await seeThrough(id, mainnet());
}

/** So long after it arrived, the same again may be a second try of somebody who never heard
 *  of it. No page has one built for a slide that is older than that. */
const JUST_SENT_MS = 30 * 60_000;

/** One that young is on its way, whatever a node says: it is looked after by its own page,
 *  and ends by itself. On Solana that takes until its last block is well past. */
const isYoung = (w: Withdrawal) => Date.now() - w.createdAt.getTime() < (w.caip2.startsWith("solana:") ? 5 : 2) * 60_000;

/**
 * The same wish from before this slide, on another device or on this one: nothing in a
 * slide says whether it is a second try or a second payment. Each that is still open is
 * looked at first, so that what has arrived or come to nothing is not taken for it.
 *
 *   open     it can still arrive, or it won't and that is known, so this slide is that one
 *   unclear  the nodes don't say whether it can
 *   sent     they have arrived just now, the last one first, and the page that asks doesn't
 *            know of them (`known`: the ids that it has told the person about)
 */
export async function earlierOnes(wish: Wish, known: readonly string[]): Promise<{ is: "open"; it: Withdrawal } | { is: "unclear" } | { is: "sent"; them: Withdrawal[] } | null> {
  const since = new Date(Date.now() - JUST_SENT_MS);
  const same = () => prisma.withdrawal.findMany({ where: sameWish(wish, since), orderBy: { createdAt: "desc" }, take: 20 });
  const questions = new Look(FEW);
  for (const w of await same()) {
    if (w.state === "CONFIRMED") continue;
    const [it, canArrive] = await lookedAt(w, 4_000, questions);
    const { sent, overtaken } = answerFor(it);
    if (sent === null) return canArrive || isYoung(it) || overtaken ? { is: "open", it } : { is: "unclear" };
  }
  const them = (await same()).filter((w) => w.state === "CONFIRMED" && !known.includes(w.id));
  return them.length > 0 ? { is: "sent", them } : null;
}

/** What a page is told about a cash-out. */
export interface CashOutAnswer {
  withdrawalId: string;
  state: WithdrawalState;
  /** The transaction's own id, from its signed bytes. */
  txId: string | null;
  /** It arrived: true. It did not go out, and never will: false. Null: neither yet. */
  sent: boolean | null;
  /** Its dollars are not held any more, and they never left. */
  balanceReleased: boolean;
  /** Neither yet, and it won't arrive: its dollars come back within a quarter of an hour. */
  overtaken?: true;
}

export function answerFor(w: Pick<Withdrawal, "id" | "state" | "txId"> & Partial<Withdrawal>): CashOutAnswer {
  const sent = w.state === "CONFIRMED" ? true : w.state === "FAILED" || w.state === "EXPIRED" ? false : null;
  const overtaken = sent === null && w.caip2 && w.payload && isOvertaken({ caip2: w.caip2, payload: w.payload });
  return { withdrawalId: w.id, state: w.state, txId: w.txId, sent, balanceReleased: sent === false, ...(overtaken ? { overtaken } : {}) };
}
