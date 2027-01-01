// Spot orders: the two small tables of orders that fill by themselves, and the
// only file that writes them. What is known of each wallet's permission
// (SpotOrderPermit), and where Sigma's own trade for an order stands
// (SpotOrderTry). Every sentence of `PermitStore` (permit/ports.ts) and
// `TryStore` (hand/ports.ts) as statements. permitStore.check.ts runs it.
//
// A row here ALLOWS NOTHING. The permission is a list kept at Privy, and what is
// not on that list is refused there, whatever stands in this table.
//
// Every write is one guarded UPDATE whose count of rows is its verdict, like the
// orders' own (prismaStore.ts, rule 1): of two that race, one finds the row as it
// expects it and the other finds none. With the switch off nothing calls this.

import "server-only";

import { Prisma, type SpotOrderPermit, type SpotOrderTry } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import type { Try, TryStore } from "../hand/ports";
import { readGrants } from "../permit/grants";
import type { PermitRow, PermitStore } from "../permit/ports";
import type { PermitWallet } from "../permit/types";
import { timeOf } from "./prismaRows";

/** By their names in the database, for whoever asks whether they are there. */
export const PERMIT_TABLES = ["SpotOrderPermit", "SpotOrderTry"] as const;

const ms = (at: Date | null): number | null => (at === null ? null : at.getTime());

/** A row as the rest of the code reads it. What was kept in a form that it cannot
 *  read any more was never seen, and is asked for again. */
function toPermit(r: SpotOrderPermit): PermitRow {
  const grants = r.grants === null ? null : readGrants(r.grants);
  const asked = r.askGrants === null ? null : readGrants(r.askGrants);
  return {
    id: r.id,
    userId: r.userId,
    wallet: { chain: r.chain as PermitWallet["chain"], network: r.network, address: r.wallet },
    walletId: r.privyWalletId,
    listId: r.listId,
    signerId: r.signerId,
    grants,
    rulesVersion: r.rulesVersion,
    verifiedAt: grants === null ? null : ms(r.verifiedAt),
    ask: r.askId !== null && asked !== null && r.askExpiresAt !== null ? { id: r.askId, grants: asked, expiresAt: r.askExpiresAt.getTime(), takenAt: ms(r.askTakenAt) } : null,
    offAt: ms(r.offAt),
  };
}

const NO_ASK = { askId: null, askGrants: Prisma.DbNull, askExpiresAt: null, askTakenAt: null } as const;
/** No ask of it is being sent on. */
const NOT_SENDING = (now: number) => ({ OR: [{ askTakenAt: null }, { askExpiresAt: { lte: timeOf(now) } }] });
const keyOf = (w: PermitWallet) => ({ chain: w.chain, network: w.network, wallet: w.address });

export function createPrismaPermitStore(): PermitStore {
  /** A row for each of these wallets that has none. */
  const rowsFor = (userId: string, wallets: readonly PermitWallet[], offAt: Date | null) =>
    prisma.spotOrderPermit.createMany({ data: wallets.map((w) => ({ userId, ...keyOf(w), offAt })), skipDuplicates: true });
  /** ... and all of them off, or none, where that is what their owner said last. */
  async function say(userId: string, wallets: readonly PermitWallet[], what: "on" | "off", askedAt: number): Promise<void> {
    if (wallets.length === 0) return;
    const [at, whose] = [timeOf(askedAt), { userId, OR: wallets.map(keyOf) }];
    await prisma.$transaction([
      rowsFor(userId, wallets, what === "off" ? at : null),
      what === "on"
        ? prisma.spotOrderPermit.updateMany({ where: { ...whose, offAt: { lt: at } }, data: { offAt: null } })
        : prisma.spotOrderPermit.updateMany({ where: { AND: [whose, { OR: [{ offAt: null }, { offAt: { lt: at } }] }] }, data: { offAt: at, verifiedAt: null } }),
    ]);
  }

  return {
    async ofAccount(userId, on) {
      if (on.length === 0) return [];
      const rows = await prisma.spotOrderPermit.findMany({
        where: { userId, OR: on.map(({ chain, network }) => ({ chain, network })) },
        orderBy: { createdAt: "asc" },
      });
      return rows.map(toPermit);
    },

    async ofWallet(userId, wallet) {
      const row = await prisma.spotOrderPermit.findUnique({ where: { userId_chain_network_wallet: { userId, ...keyOf(wallet) } } });
      return row && toPermit(row);
    },

    allow: (userId, wallets, askedAt) => say(userId, wallets, "on", askedAt),
    turnOff: (userId, wallets, askedAt) => say(userId, wallets, "off", askedAt),
    async add(userId, wallets) {
      if (wallets.length > 0) await rowsFor(userId, wallets, null);
    },

    async setList(id, was, is, now) {
      const did = await prisma.spotOrderPermit.updateMany({
        where: { id, listId: was, ...NOT_SENDING(now) },
        data: { privyWalletId: is.walletId, listId: is.listId, signerId: is.signerId, verifiedAt: null, ...NO_ASK },
      });
      return did.count > 0;
    },

    async setAsk(id, ask, now) {
      const did = await prisma.spotOrderPermit.updateMany({
        where: { id, offAt: null, ...NOT_SENDING(now) },
        data: { askId: ask.id, askGrants: ask.grants as unknown as Prisma.InputJsonValue, askExpiresAt: timeOf(ask.expiresAt), askTakenAt: null },
      });
      return did.count > 0;
    },

    async takeAsk(id, askId, now) {
      const row = await prisma.spotOrderPermit.findUnique({ where: { id } });
      const its = row && toPermit(row);
      if (!its?.ask || its.ask.id !== askId) return null;
      // (An ask is never changed: with this name it is the one that was read.)
      const did = await prisma.spotOrderPermit.updateMany({
        where: { id, askId, offAt: null, askTakenAt: null, askExpiresAt: { gt: timeOf(now) } },
        data: { askTakenAt: timeOf(now) },
      });
      return did.count > 0 ? { ...its, ask: { ...its.ask, takenAt: now } } : null;
    },

    async verified(id, askId, rulesVersion, now) {
      const row = await prisma.spotOrderPermit.findUnique({ where: { id } });
      if (!row || row.askId !== askId || row.askGrants === null) return false;
      const did = await prisma.spotOrderPermit.updateMany({
        where: { id, askId, offAt: null, signerId: { not: null } },
        data: { grants: row.askGrants as Prisma.InputJsonValue, rulesVersion, verifiedAt: timeOf(now), ...NO_ASK },
      });
      return did.count > 0;
    },

    async dropAsk(id, askId) {
      await prisma.spotOrderPermit.updateMany({ where: { id, askId }, data: NO_ASK });
    },

    async signerGone(id, now) {
      const did = await prisma.spotOrderPermit.updateMany({
        where: { id, OR: [{ askId: null }, { askExpiresAt: { lte: timeOf(now) } }] },
        data: { signerId: null, verifiedAt: null },
      });
      return did.count > 0;
    },

    async doubt(id, was) {
      if (was !== null) await prisma.spotOrderPermit.updateMany({ where: { id, verifiedAt: timeOf(was) }, data: { verifiedAt: null } });
    },
  };
}

// ─────────────────────────── the hand's own record ───────────────────────────

function toTry(r: SpotOrderTry): Try {
  return {
    orderId: r.orderId,
    readyAt: r.readyAt.getTime(),
    tries: r.tries,
    nextAt: ms(r.nextAt),
    slide: r.slide,
    sent: r.ref !== null && r.signed !== null ? { ref: r.ref, bytes: r.signed, lastBlock: r.lastBlock === null ? null : Number(r.lastBlock), deadline: ms(r.deadline) } : null,
    settled: r.settled,
  };
}

export function createPrismaTryStore(): TryStore {
  return {
    async of(orderIds) {
      if (orderIds.length === 0) return new Map();
      const rows = await prisma.spotOrderTry.findMany({ where: { orderId: { in: [...orderIds] } } });
      return new Map(rows.map((r) => [r.orderId, toTry(r)]));
    },

    async put(one) {
      const { orderId, sent } = one;
      const data = {
        readyAt: timeOf(one.readyAt),
        tries: one.tries,
        nextAt: one.nextAt === null ? null : timeOf(one.nextAt),
        slide: one.slide,
        settled: one.settled,
        ref: sent?.ref ?? null,
        signed: sent?.bytes ?? null,
        lastBlock: sent === null || sent.lastBlock === null ? null : BigInt(sent.lastBlock),
        deadline: sent === null || sent.deadline === null ? null : timeOf(sent.deadline),
      };
      // Never over that of a later slide.
      const over = () => prisma.spotOrderTry.updateMany({ where: { orderId, slide: { lte: one.slide } }, data });
      if ((await over()).count > 0) return;
      const made = await prisma.spotOrderTry.createMany({ data: [{ orderId, ...data }], skipDuplicates: true });
      // (Somebody made it in between: once more, by the same rule.)
      if (made.count === 0) await over();
    },
  };
}
