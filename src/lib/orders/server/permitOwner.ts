// Spot orders: whose the wallets are that a permission can be given for, and what
// their owner has standing (permit/ports.ts `PermitOwner`).
//
// Only a wallet that Privy keep for this account is one. The app's own way of
// signing for one while its owner is away is a key they hold to a list; an outside
// wallet (Phantom, MetaMask) has nothing like it, and orders placed from one are
// its owner's to slide. The rows are written by POST /api/wallets/link, after the
// wallet provider has said that the wallet is this account's.
//
// A database that cannot be read THROWS from here: "could not ask" is not "has no
// wallet".

import "server-only";
import { prisma } from "@/lib/prisma";
import type { PermitOwner } from "../permit/ports";
import { networkOf } from "../permit/places";
import type { PermitWallet } from "../permit/types";
import type { NetworkScope, OrderStore } from "../ports";
import { LIST_LIMIT } from "../service";
import { LIVE_STATUSES } from "../types";

export function createPermitOwner(store: Pick<OrderStore, "listForUser" | "handTo">, scope: NetworkScope): PermitOwner {
  return {
    async wallets(userId) {
      const rows = await prisma.wallet.findMany({ where: { userId, provider: "PRIVY_EMBEDDED" }, select: { address: true, chainType: true } });
      // One EVM wallet has a row for each network it is used on, and is one wallet.
      const its = new Map<string, PermitWallet>();
      for (const { address, chainType } of rows) {
        const chain = chainType === "SOLANA" ? "solana" : "robinhood";
        const wallet = { chain, network: networkOf(chain), address: chain === "solana" ? address : address.toLowerCase() } as const;
        its.set(`${chain}:${wallet.address}`, wallet);
      }
      return [...its.values()];
    },
    orders: (userId) => store.listForUser(userId, { scope, statuses: LIVE_STATUSES, limit: LIST_LIMIT }),
    handTo: (userId, ids, from, to, now) => store.handTo(userId, ids, from, to, now),
  };
}
