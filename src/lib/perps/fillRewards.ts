// The perps fill ledger — server side: the database and the venue behind
// src/features/perps/fillLedger.ts, which holds the rule (who, what, how
// much, once) and its check. This file decides nothing; it reads and writes.
//
// Table: "PerpsFillReward" (prisma/sql/2026-12-07-perps-fill-reward.sql).
// IT MAY NOT EXIST YET: the SQL is applied only on the founder's yes. Every
// read and write here turns "table missing" (and a generated client that
// predates the model: a running dev server) into FillLedgerMissing, and the
// route answers 503. Nothing here throws a raw database error at a page.
//
// WHO IS A TESTER: an active entry on the Beta Whitelist (builderWhitelist.ts
// isBuilderWhitelisted, which fails closed). Nothing here widens that.
//
// WHOSE FILLS: the account's own perps address, from the Wallet rows the
// server wrote after asking Privy which wallets are the user's
// (api/wallets/link: the browser never names an address). The venue is then
// read BY THIS SERVER for that address, on the TEST network only
// (testnetClients.ts asserts the network on every client it hands out).
// Nothing in a request says what filled.
//
// Rows are only ever inserted. Nothing here updates or deletes one.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERPS_NETWORK } from "@/features/perps/config";
import { testnetInfo } from "@/features/perps/hl/testnetClients";
import {
  FILL_REWARD_ROLE,
  PERPS_FILL_REWARDS_FROM_MS,
  creditFills,
  decimalToMicros,
  microsToDecimal,
  type CreditOutcome,
  type FillLedgerDeps,
  type FillLedgerTx,
  type FillRewardRow,
  type VenueFill,
} from "@/features/perps/fillLedger";
import { embeddedEvmAddress, isBuilderWhitelisted } from "./builderWhitelist";

/** The table has not been applied (or this process's client predates it). */
export class FillLedgerMissing extends Error {
  constructor() {
    super("Perps fill ledger missing");
    this.name = "FillLedgerMissing";
  }
}

/** The venue's list of the account's trades could not be read. */
export class VenueUnreadable extends Error {
  constructor() {
    super("Perps venue unreadable");
    this.name = "VenueUnreadable";
  }
}

/** The model's client, as far as this file uses it. Declared here and not
 *  taken from the generated client's types: schema.prisma declares the model
 *  ahead of its table, and a client generated before the model has no such
 *  property at all. */
interface FillRewardClient {
  findMany(args: {
    where: { network: string; role: string; account: string; tid: { in: bigint[] } };
    select: { tid: true };
  }): Promise<{ tid: bigint }[]>;
  aggregate(args: {
    where: { userId: string };
    _sum: { amount: true };
  }): Promise<{ _sum: { amount: { toFixed(places: number): string } | null } | null }>;
  findFirst(args: {
    where: { userId: string; network: string; account: string };
    orderBy: { filledAt: "desc" };
    select: { filledAt: true };
  }): Promise<{ filledAt: Date } | null>;
  createMany(args: {
    data: {
      userId: string;
      role: string;
      network: string;
      account: string;
      tid: bigint;
      oid: bigint;
      coin: string;
      side: string;
      notionalUsd: string;
      amount: string;
      filledAt: Date;
    }[];
    skipDuplicates: true;
  }): Promise<{ count: number }>;
}

function clientOf(db: unknown): FillRewardClient {
  const c = (db as { perpsFillReward?: FillRewardClient }).perpsFillReward;
  if (!c || typeof c.findMany !== "function") throw new FillLedgerMissing();
  return c;
}

/** P2021 (table missing), or a raw statement's "relation … does not exist". */
function isMissingTable(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2021") return true;
    if (e.code === "P2010" && /does not exist/i.test(e.message)) return true;
  }
  return e instanceof Error && /relation .*PerpsFillReward.* does not exist/i.test(e.message);
}

/** The venue lists at most this many trades to a request. */
const VENUE_PAGE = 2_000;
/** And keeps this many pages' worth of an account's latest trades. */
const VENUE_PAGES = 5;

/** The account's trades on the TEST network from `fromMs` on, a page at a
 *  time. Any failure is VenueUnreadable: a failed read is never "no fills". */
async function readFills(address: string, fromMs: number): Promise<VenueFill[]> {
  try {
    const info = testnetInfo();
    const out: VenueFill[] = [];
    let start = fromMs;
    for (let page = 0; page < VENUE_PAGES; page++) {
      const rows = await info.userFillsByTime({ user: address as `0x${string}`, startTime: start });
      for (const r of rows) {
        out.push({ coin: r.coin, px: r.px, sz: r.sz, side: r.side, time: r.time, dir: r.dir, oid: r.oid, tid: r.tid });
      }
      if (rows.length < VENUE_PAGE) break;
      // The next page starts at the latest trade of this one (the ledger
      // drops the overlap by trade id). A full page inside one millisecond
      // cannot be stepped past.
      const latest = rows.reduce((t, r) => Math.max(t, r.time), start);
      if (latest <= start) break;
      start = latest;
    }
    return out;
  } catch {
    throw new VenueUnreadable();
  }
}

function ledgerIn(db: unknown): FillLedgerTx {
  const rows = clientOf(db);
  return {
    recorded: async (address, tids) => {
      // This account's side only: the trade's other side carries the same
      // trade id and is another account's row.
      const found = await rows.findMany({
        where: { network: PERPS_NETWORK, role: FILL_REWARD_ROLE, account: address, tid: { in: tids.map((t) => BigInt(t)) } },
        select: { tid: true },
      });
      return new Set(found.map((r) => r.tid.toString()));
    },
    total: async (userId) => {
      const sum = await rows.aggregate({ where: { userId }, _sum: { amount: true } });
      const amount = sum._sum?.amount;
      return amount ? decimalToMicros(amount.toFixed(6)) : 0n;
    },
    insert: async (userId, address, add: readonly FillRewardRow[]) => {
      // In hundreds: a first credit can carry thousands of rows.
      for (let i = 0; i < add.length; i += 200) {
        await rows.createMany({
          data: add.slice(i, i + 200).map((r) => ({
            userId,
            role: FILL_REWARD_ROLE,
            network: PERPS_NETWORK,
            account: address,
            tid: BigInt(r.tid),
            oid: BigInt(r.oid),
            coin: r.coin,
            side: r.side,
            notionalUsd: microsToDecimal(r.notionalMicros),
            amount: microsToDecimal(r.amountMicros),
            filledAt: new Date(r.filledAt),
          })),
          // The unique index (network, account, tid, role) is the authority:
          // a row this account already has for a trade, written by a run
          // that raced this one, is left as it is.
          skipDuplicates: true,
        });
      }
    },
  };
}

const DEPS: FillLedgerDeps = {
  isTester: isBuilderWhitelisted,
  addressOf: embeddedEvmAddress,
  // The account's latest recorded fill (the table's userId + filledAt index).
  creditedThrough: async (userId, address) => {
    const last = await clientOf(prisma).findFirst({
      where: { userId, network: PERPS_NETWORK, account: address },
      orderBy: { filledAt: "desc" },
      select: { filledAt: true },
    });
    return last ? last.filledAt.getTime() : null;
  },
  readFills,
  // One account's credits run one at a time. pg_advisory_XACT_lock, not the
  // session variant: DATABASE_URL is a transaction pooler, where a session
  // lock would sit on a connection handed to someone else at COMMIT
  // (api/diamonds/rewards/grant has the same note). Namespaced, so it never
  // queues behind another route's lock on the same user.
  locked: (userId, fn) =>
    prisma.$transaction(
      async (db) => {
        const key = `perps:fill-reward:${userId}`;
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        return fn(ledgerIn(db));
      },
      { maxWait: 5_000, timeout: 15_000 }
    ),
};

/** Credit the account's new test-network fills. Throws FillLedgerMissing
 *  while the table is not applied and VenueUnreadable when the venue did not
 *  answer; anything else is a real failure and is thrown as it is. */
export async function creditTesterFills(userId: string): Promise<CreditOutcome> {
  try {
    // Asked before anything is read, so an unapplied table is said plainly
    // instead of being found halfway through.
    clientOf(prisma);
    return await creditFills(DEPS, userId, PERPS_FILL_REWARDS_FROM_MS);
  } catch (e) {
    if (e instanceof FillLedgerMissing || e instanceof VenueUnreadable) throw e;
    if (isMissingTable(e)) throw new FillLedgerMissing();
    throw e;
  }
}
