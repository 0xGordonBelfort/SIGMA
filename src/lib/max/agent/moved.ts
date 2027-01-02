// What an action has come to, and the small things that everybody needs who carries one out
// (carry.ts, orders.ts, resting.ts).

import "server-only";
import { createHash } from "node:crypto";
import type { Connection, VersionedTransaction } from "@solana/web3.js";
import { chainHead, findLandedByMessageHash } from "@/lib/execution/landedScan";
import { askLater } from "@/lib/solana/askLater";
import { askChain } from "@/lib/solana/landSigned";
import type { inIt } from "./purse";
import { actionOf, finish, planOf, type AgentAction, type AgentWallet, type Built, type Came, type Plan } from "./store";
import type { Job } from "./types";

/** So long one request follows a transaction. Most are through in a few seconds. */
export const FOLLOW_MS = 30_000;
/** Within this, every node still has it in mind (askLater.ts). */
export const YOUNG_MS = 2 * 60_000;
/** After this nobody is waited for any more who might have a record of it: the wallet says what
 *  became of it. It could no longer land nine minutes ago. */
export const LATE_MS = 10 * 60_000;
/** So many blocks past the last one it can be in, a node has written down what was in it. */
export const SETTLED = 32n;

export interface Moved {
  action: AgentAction;
  job: Job | null;
  /** What Max says to it. Null: nothing new. */
  said: string | null;
}
/** A transaction that is ready to be signed, and the hash of its message. */
export type Made = { built: Built; hash: string };

export const still = (action: AgentAction): Moved => ({ action, job: null, said: null });
export const again = async (a: AgentAction): Promise<AgentAction> => (await actionOf(a.userId, a.id)) ?? a;
export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
export async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** It is over, and this is what he says. Somebody else may have said so before. Of what he began
 *  himself the order says it (resting.ts). */
export async function over(a: AgentAction, state: "done" | "failed", said: string, came?: Came): Promise<Moved> {
  const first = await finish(a, state, said.replace(/^Done\. /, ""), came);
  const plan = planOf(a);
  return { action: await again(a), job: null, said: first && !(plan.do === "cancel" && plan.itself) ? said : null };
}

export const jobOf = (a: AgentAction, { transaction }: Pick<Built, "transaction">, w: AgentWallet): Job => ({ do: "sign", action: a.id, address: w.solana, transaction });
export const hashOf = (tx: VersionedTransaction): string => createHash("sha256").update(tx.message.serialize()).digest("hex");
/** The chain could not be asked, or can't tell, which says nothing of it. */
export const notKnown =
  (a: AgentAction) =>
  (e: unknown): null => {
    console.warn(`[max] ${a.id}: not known yet:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
    return null;
  };

/* ── what became of it ──────────────────────────────────────────────────── */

/** Landed, for better or worse; or it never will. */
export type End = { signature: string; failed: boolean } | "never";

/** One look on chain for a transaction that others send. Null: it isn't there, and still can be.
 *  Throws where nobody can tell. */
export async function onChain(a: AgentAction, built: Built, wallet: string, connection: Connection): Promise<End | null> {
  if (!a.txId) {
    // Whoever pays the network signs first, so the id is theirs to tell. Without one the wallet's own
    // history has it, or has not.
    const head = await chainHead(connection);
    const found = await findLandedByMessageHash(connection, [wallet], { builtMessageHash: a.builtHash, createdAt: new Date(built.at), lastValidBlockHeight: BigInt(built.till) }, head);
    return found ?? (head.height > BigInt(built.till) + SETTLED ? "never" : null);
  }
  const is = await (Date.now() - built.at < YOUNG_MS ? askChain : askLater)(connection, a.txId, built.till);
  return !is ? null : is.landed ? { signature: a.txId, failed: is.err !== null } : "never";
}

export const coinOf = (plan: Plan): string | null => ("coin" in plan ? plan.coin : null);

/** By what is in the wallet now: did it go through? What left it says so: dollars and coins leave it by
 *  something of his and by nothing else, and one of those is under way at a time. What came into it can
 *  have come by an order that waited, or from its owner: where nothing but that speaks for it, nobody can
 *  tell (null). Half of what was to go is enough: it was never to be exactly that.
 *  `lies`: what lies in the vault, and is no other order's. Of what brings one back the wallet says
 *  nothing at all (orders.ts). */
export function wentThrough(plan: Plan, built: Built, now: Awaited<ReturnType<typeof inIt>>, lies = 0n): boolean | null {
  const had = built.had as NonNullable<Built["had"]>;
  const most = (n: bigint, of: string) => BigInt(of) > 0n && n * 2n >= BigInt(of);
  const [cash, coin, sol] = [now.cash - BigInt(had.cash), now.coin - BigInt(had.coin), now.sol - BigInt(had.sol)];
  const by = (left: boolean, came: boolean) => left || (came ? null : false);
  if (built.what === "fuel") return "fuel" in plan && by(most(-cash, plan.fuel), sol > 0n);
  if (plan.do === "buy") return by(most(-cash, plan.total), most(coin, plan.units));
  if (plan.do === "sell") return by(most(-coin, plan.units), most(cash, plan.usdMicro));
  if (plan.do === "order") {
    const gone = plan.order.then === "buy" ? -cash : -coin;
    if (most(gone, plan.raw)) return true;
    // Money that was put in meanwhile hides it, and the vault shows it.
    return lies * 100n >= BigInt(plan.raw) * 99n && (gone === 0n ? null : true);
  }
  if (plan.do !== "withdraw") return false;
  return BigInt(plan.usdMicro) > 0n ? most(-cash, plan.usdMicro) : most(-sol, had.sol);
}
