// A model's session at the desk its waiting orders lie at (execution/solana/trigger.ts).
//
// It is a secret, like a password, and is kept sealed (connected-apps/keyCrypto.ts). With it an
// order can be asked after and stopped. What lies in the vault leaves it only with the wallet's own
// signature.
//
// Every renewal uses up the one before it, so of two requests that want one only one renews it, and
// the other waits for that.

import "server-only";
import { openDesk, sealDesk } from "@/lib/connected-apps/keyCrypto";
import { renewed, TriggerRefused, type Session } from "@/lib/execution/solana/trigger";
import { prisma } from "@/lib/prisma";
import type { AgentWallet } from "./store";

/** With less time than this left it is renewed. */
const SOON_MS = 45_000;
/** So long that takes at most. */
const RENEWS_MS = 15_000;

interface Kept extends Session {
  /** Somebody has been renewing it since then. */
  since?: number;
}

const read = (stored: string | null, w: AgentWallet): Kept | null => {
  try {
    return JSON.parse(openDesk(stored, w.solana) ?? "null") as Kept | null;
  } catch {
    return null;
  }
};
/** In place of `was`, and of nothing else. */
const swap = async (w: AgentWallet, was: string | null, s: Kept | null): Promise<boolean> =>
  (await prisma.agentWallet.updateMany({ where: { id: w.id, desk: was }, data: { desk: s && sealDesk(JSON.stringify(s), w.solana) } })).count === 1;

/** One that is good for a while. Null: the wallet has to sign in. Throws a TriggerRefused "busy" where
 *  nobody answers. `worn`: this one they don't take any more, however long it was to last. */
export async function sessionOf(w: AgentWallet, worn?: string): Promise<Session | null> {
  for (const began = Date.now(); ; ) {
    const row = await prisma.agentWallet.findUnique({ where: { id: w.id }, select: { desk: true } });
    const stored = row?.desk ?? null;
    const s = read(stored, w);
    if (!s) return null;
    if (s.since !== undefined) {
      // Whoever was at it has gone, and what became of it there nobody knows.
      if (Date.now() - s.since > RENEWS_MS) return null;
      if (Date.now() - began > RENEWS_MS) throw new TriggerRefused("busy", "somebody else is renewing the session");
      await new Promise((done) => setTimeout(done, 400));
      continue;
    }
    if (s.access !== worn && s.till - Date.now() > SOON_MS) return s;
    const mine: Kept = { ...s, since: Date.now() };
    const claimed = sealDesk(JSON.stringify(mine), w.solana);
    if ((await prisma.agentWallet.updateMany({ where: { id: w.id, desk: stored }, data: { desk: claimed } })).count !== 1) continue;
    try {
      const next = await renewed(s);
      await swap(w, claimed, next);
      return next;
    } catch (e) {
      // Nobody answered, so it may still be good for the next time.
      await swap(w, claimed, s);
      throw e;
    }
  }
}

/** The wallet has to sign in first: words, signed on the person's own device (orders.ts, signsFirst). */
export class SignsIn extends Error {}

/** Something asked of the desk in this wallet's name. A session that is not taken any more is renewed
 *  once, and then it is asked again. */
export async function atDesk<T>(w: AgentWallet, work: (s: Session) => Promise<T>): Promise<T> {
  for (let worn: string | undefined; ; ) {
    const s = await sessionOf(w, worn);
    if (!s) throw new SignsIn("the wallet has to sign in");
    try {
      return await work(s);
    } catch (e) {
      if (!(e instanceof TriggerRefused) || e.code !== "session") throw e;
      if (worn !== undefined) {
        await dropSession(w);
        throw new SignsIn("its session is not taken any more");
      }
      worn = s.access;
    }
  }
}

/** It signed in. */
export const keepSession = (w: AgentWallet, s: Session) => prisma.agentWallet.update({ where: { id: w.id }, data: { desk: sealDesk(JSON.stringify(s), w.solana) } });
/** They don't take it any more. */
export const dropSession = (w: AgentWallet) => prisma.agentWallet.update({ where: { id: w.id }, data: { desk: null } });
