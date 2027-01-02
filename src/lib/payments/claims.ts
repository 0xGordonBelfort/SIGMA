// What the routes that sell something out of a reader's wallet have in common. Each is asked
// twice: for the terms, before anything is signed, and then to put the payment on the account.
//
// The money moves between the two, and the second can come much later (a closed window, a server
// that was down). So the terms go out signed, come back with the payment, and are kept to: a
// price, a payout wallet or a team that has changed since can't turn down what was paid.

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { connection } from "@/lib/solana";
import { readParsedTransaction } from "@/lib/solanaTransaction";

/** How long after they are given the terms can be paid. A payment is signed for in the same
 *  breath, and can land for about a minute and a half. */
const STANDS_MS = 15 * 60 * 1000;

/** The terms on their way back. Anything else counts as none. */
export const termsField = z.string().max(1000).nullish().catch(null);

/** One key for each thing sold, out of a secret every deployment has (Privy can't run without
 *  it). Where it is missing no terms are signed, and the payment is held to those of the day. */
function keyFor(what: string): Buffer | null {
  const secret = process.env.PRIVY_APP_SECRET;
  return secret ? createHmac("sha256", secret).update(what).digest() : null;
}

const macOf = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

/** The terms this reader is offered, signed. */
export function signTerms(what: string, userId: string, terms: object): string | null {
  const key = keyFor(what);
  if (!key) return null;
  const body = Buffer.from(JSON.stringify({ ...terms, u: userId, x: Date.now() + STANDS_MS })).toString("base64url");
  return `${body}.${macOf(key, body).toString("base64url")}`;
}

/** The terms a payment was made on: this reader's own, and still standing when it was made.
 *  When it is put on the account doesn't matter. Null: there are none to hold it to. */
export async function termsPaid<T extends object>(what: string, token: string | null | undefined, userId: string, signature: string): Promise<T | null> {
  const key = keyFor(what);
  const [body, mac] = (token ?? "").split(".");
  if (!key || !body || !mac) return null;
  const want = macOf(key, body);
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const terms = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { u: string; x: number };
  if (terms.u !== userId) return null;
  if (Date.now() <= terms.x) return terms;
  // A chain that doesn't answer leaves the terms of the day, and the route asks it too: it says so.
  const paid = await readParsedTransaction(connection, signature).catch(() => null);
  return paid?.blockTime && paid.blockTime * 1000 <= terms.x ? terms : null;
}

/** The wallets an account is known by. A payment out of any other can't be told from a stranger's. */
export const walletsOnFile = (user: { embeddedWalletAddress: string | null; walletAddress: string | null }): string[] =>
  [user.embeddedWalletAddress, user.walletAddress].filter((w): w is string => !!w);
