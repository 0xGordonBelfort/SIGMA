// The second wallet of a model: the one its perps account is of.
//
// Like its first one it is the person's, in their own sign-in, and it is given to this model and
// to nothing else. It holds nothing itself. Its address is the perps account, and its one use is
// to let a key on the person's device trade there, and to send dollars back to the person.
//
// ── NEVER THE PERSON'S OWN ──
// Every wallet but the first of its kind is one that was made for a model (selectWallet.ts,
// ownWallets). Only out of those is one given, and only while it belongs to nobody yet.

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { walletsForIdentityToken } from "@/lib/privy/server";
import { walletOf } from "../store";
import type { ModelId } from "../types";
import { SAY } from "../words";
import { accountOf, type PerpWallet } from "./book";
import { ADDRESS } from "./types";

/** POST /api/max/agents { model, identityToken, perps: true }. `make`: the account has none to
 *  give yet, so the device makes one more, and asks again. */
export type GiveAnswer = { account: string } | { make: true };

const low = (address: string): string => address.toLowerCase();

/** Of these addresses, the ones that are somebody's already: a person's, or one of their
 *  models'. They are written in small letters in some places and not in others. */
async function taken(addresses: readonly string[]): Promise<Set<string>> {
  const same = addresses.map((a) => ({ address: { equals: a, mode: "insensitive" as const } }));
  const theirs = same.length ? await prisma.wallet.findMany({ where: { OR: same }, select: { address: true } }) : [];
  const models = await prisma.agentWallet.findMany({ where: { evm: { in: addresses.map(low) } } as Prisma.AgentWalletWhereInput });
  return new Set([...theirs.map((w) => low(w.address)), ...(models as PerpWallet[]).flatMap((w) => accountOf(w) ?? [])]);
}

/** Give a model its perps account, or say why not. */
export async function givePerps(userId: string, model: ModelId, identityToken: string): Promise<GiveAnswer | string> {
  const w = (await walletOf(userId, model)) as PerpWallet | null;
  if (!w) return SAY.noWallet;
  const has = accountOf(w);
  if (has) return { account: has };
  const theirs = await walletsForIdentityToken(identityToken);
  if (!theirs) return "Your sign-in has run out. Sign in again, then set it up.";

  // The person's own has to stand first, or the first one they ever get would be the model's.
  const own = theirs.own.find((o) => o.chainType === "ethereum" && o.embedded && !o.imported);
  const known = own && (await prisma.wallet.findFirst({ where: { userId, provider: "PRIVY_EMBEDDED", address: { equals: own.address, mode: "insensitive" } }, select: { id: true } }));
  if (!known) return "Your own wallet is still being set up. Try again in a moment.";

  const spare = theirs.more.filter((m) => m.chainType === "ethereum" && m.embedded && !m.imported && ADDRESS.test(low(m.address))).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  try {
    // Each turn uses one of them up.
    for (let turn = 0; turn <= spare.length; turn++) {
      const gone = await taken(spare.map((m) => m.address));
      const free = spare.find((m) => !gone.has(low(m.address)));
      if (!free) return { make: true };
      try {
        await prisma.agentWallet.updateMany({ where: { userId, model, evm: null } as Prisma.AgentWalletWhereInput, data: { evm: low(free.address), evmWalletId: free.privyWalletId } as Prisma.AgentWalletUpdateManyMutationInput });
      } catch (e) {
        // Another request gave that very one away a moment ago: the next free one, then.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
        continue;
      }
      // Ours, or the one that another request was faster with.
      const now = accountOf((await walletOf(userId, model)) as PerpWallet);
      return now ? { account: now } : SAY.notNow;
    }
    return SAY.notNow;
  } catch (e) {
    // The two columns are not there yet, or the database did not answer.
    console.error("[max] no perps account given:", e instanceof Error ? `${e.name}: ${e.message.slice(0, 200)}` : e);
    return SAY.notNow;
  }
}
