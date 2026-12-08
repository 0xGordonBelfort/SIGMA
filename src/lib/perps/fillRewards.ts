// The perps fill ledger — server side: the database and the venue behind
// src/features/perps/fillLedger.ts, which holds the rule (who, what, how
// much, once) and its check. This file decides nothing; it reads and writes.
//
// Table: "PerpsFillLedger" (prisma/sql/2026-12-07-perps-fill-ledger.sql,
// applied to the live database on 2026-12-07, on the founder's yes). A
// DATABASE MAY STILL BE WITHOUT IT: any other is given it only on the
// founder's yes. Every read and write here turns "table missing" (and a
// generated client that predates the model: a running dev server) into
// FillLedgerMissing, and the route answers 503. Nothing here throws a raw
// database error at a page.
//
// WHO IS A TESTER, AND SINCE WHEN: an active entry on the Beta Whitelist and
// the instant it was first listed (builderWhitelist.ts
// builderWhitelistedSince). A list that cannot be READ is not an answer: the
// lookup throws, the run fails and nothing is credited; it is never taken
// for "not on the list". Nothing here widens that list.
//
// WHOSE FILLS: the account's own perps address, from the Wallet rows the
// server wrote after asking Privy which wallets are the user's
// (api/wallets/link: the browser never names an address). The venue is then
// read BY THIS SERVER for that address, on the TEST network only
// (testnetClients.ts asserts the network on every client it hands out).
// Nothing in a request says what filled.
//
// Rows are only ever inserted. Nothing here updates or deletes one. (The one
// thing that removes rows is the account itself being deleted: the table's
// ON DELETE CASCADE, as for the account's other diamond rows.)
//
// WHAT THIS DOES NOT DO: nothing runs it on a timer. A fill is credited when
// the account's own Perps page asks (once when it first has the account's
// fills, and on each fill it hears of), so a tester who trades from elsewhere
// and never opens the page is credited when they next do, in a browser that
// can read the account's fills from the venue (one that cannot reach the
// venue shows the balance, the positions and the open orders through this
// app's server, and never has the fills to ask about) — as long as the venue
// still lists the trade (it keeps an account's ten thousand most recent).
// The page hears of a fill only when it reads the account's fills, always
// from the venue itself. No pass starts while its tab is not in view, but
// for the first pass of each start of its reads (visiblePoll.ts). And the
// fills are not asked for while the reads stand down because the venue
// refused its network address one for rate (hl/readBudget.ts): no pass
// starts, or, while the test network's reads are asking this app's server
// first, the passes go on without the fills but for a start's first read
// (useTesterPerps.ts, hl/accountFallback.ts). So a fill made then is
// credited when a read of the fills next gets through. And only the
// production deployment's route calls it:
// a preview deployment, a local production build and a development server
// credit nothing unless they were told to (api/perps/fills/credit, WHERE IT
// WRITES).
//
// THE SWEEP. Before anything reads this ledger as final (a snapshot, a move
// to mainnet, taking an account off the list), and after any change that
// widens the rule (an earlier start instant, a wording added, a market kind
// let in), run creditTesterFills(userId, { full: true }) for every listed
// account: an ordinary run never reads earlier than an hour before the
// account's last written row, so only a full run reaches what was left out
// before. No request can ask for a full run; it is for a script or an admin
// action that does not exist yet.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PERPS_NETWORK } from "@/features/perps/config";
import { testnetInfo } from "@/features/perps/hl/testnetClients";
import { isForcedFill } from "@/features/perps/fillEvents";
import {
  FILL_REWARD_ROLE,
  PERPS_FILL_REWARDS_FROM_MS,
  WRITE_BATCH,
  creditFills,
  decimalToMicros,
  fillRowKey,
  judgeFill,
  microsToDecimal,
  type CreditOutcome,
  type FillLedgerDeps,
  type FillLedgerTx,
  type FillRewardKept,
  type FillRewardRow,
  type LeftOut,
  type RewardRule,
  type VenueFill,
  type VenueRead,
} from "@/features/perps/fillLedger";
import { builderWhitelistedSince, embeddedEvmAddress } from "./builderWhitelist";

/** This database is without the table (or this process's client predates the model). */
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
 *  taken from the generated client's types: a client generated before the
 *  model was declared has no such property at all, and this file has to
 *  compile and answer there too. */
interface FillRewardClient {
  findMany(args: {
    where: { network: string; role: string; account: string; tid: { in: bigint[] } };
    select: { tid: true; filledAt: true };
  }): Promise<{ tid: bigint; filledAt: Date }[]>;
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
      px: string;
      sz: string;
      dir: string;
      hash: string;
      venueRow: FillRewardKept;
      notionalUsd: string;
      amount: string;
      filledAt: Date;
    }[];
    skipDuplicates: true;
  }): Promise<{ count: number }>;
}

function clientOf(db: unknown): FillRewardClient {
  const c = (db as { perpsFillLedger?: FillRewardClient }).perpsFillLedger;
  if (!c || typeof c.findMany !== "function") throw new FillLedgerMissing();
  return c;
}

/** The table is not there: Prisma's own code for it (P2021), or a raw
 *  statement refused with the database's code for an undefined table
 *  (42P01). Nothing looser: "does not exist" is also what a missing column,
 *  function or role says, and none of those is fixed by applying the table. */
function isMissingTable(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (e.code === "P2021") return true;
  return e.code === "P2010" && (e.meta as { code?: unknown } | undefined)?.code === "42P01";
}

/** The venue lists at most this many trades to a request. */
const VENUE_PAGE = 2_000;
/** Pages taken in one read. The venue keeps an account's ten thousand most
 *  recent trades, which is five pages. */
const VENUE_PAGES = 5;

/** What this process has already said in the log about rows the rule left
 *  out (below): once per market, once per wording, once per other reason.
 *  Markets and wordings are open-ended, so each has its own bounded set and
 *  neither can use up the other's room; the other reasons are a fixed
 *  handful and are never refused. */
const notedMarkets = new Set<string>();
const notedWordings = new Set<string>();
const notedReasons = new Set<string>();
const NOTED_MAX = 60;

/** Why a row was left out, for the log; null for the reasons that are
 *  expected and need no line (a spot row, a row from before the start, the
 *  account's own liquidation, a known forced close). */
const LEFT_OUT_LINE: Record<LeftOut, string | null> = {
  "not-perps": null,
  "before-start": null,
  "own-liquidation": null,
  "market-not-listed": "its market is not on the venue's own perps board:",
  wording: "its wording is not a trade's:",
  future: "it is dated after now",
  "liquidation-unnamed": "it carries a liquidation mark that names no account",
  unreadable: "its side, an id or its time does not read as one",
  figures: "its price or size does not read as a plain decimal, or is beyond what the table holds",
};

/** Says in the server's log, once per kind, what the rule left out of a read
 *  that was not expected to be: a market that is not on the venue's own
 *  board, a wording nobody has met, a row whose figures or marks do not read
 *  as they should. The rule's own judge (judgeFill) says why, so the log
 *  cannot drift from the rule. Also said: a row that IS credited without its
 *  whole venue row kept. So a kind of row the venue adds is noticed while a
 *  full run can still make its rows up. */
function noteLeftOut(fills: readonly VenueFill[], rule: RewardRule): void {
  const say = (set: Set<string>, key: string, line: string, value?: string) => {
    if (set.has(key) || (set !== notedReasons && set.size >= NOTED_MAX)) return;
    set.add(key);
    if (value === undefined) console.warn(`[perps/fill-rewards] a perps row was not credited: ${line}`);
    else console.warn(`[perps/fill-rewards] a perps row was not credited: ${line}`, JSON.stringify(value));
  };
  for (const f of fills) {
    const judged = judgeFill(f, rule);
    if (typeof judged !== "string") {
      if (judged.venueRow === "{}" && f.raw != null && !notedReasons.has("row-not-kept")) {
        notedReasons.add("row-not-kept");
        console.warn("[perps/fill-rewards] a perps row was credited WITHOUT its whole venue row kept (too long, too deep, or holding a character a JSON column refuses)");
      }
      continue;
    }
    const line = LEFT_OUT_LINE[judged];
    if (line === null) continue;
    if (judged === "market-not-listed") {
      const coin = String(f.coin).slice(0, 60);
      say(notedMarkets, coin, line, coin);
    } else if (judged === "wording") {
      const dir = typeof f.dir === "string" ? f.dir : "";
      // A liquidation, an auto-deleverage, a settlement: known, and expected.
      if (isForcedFill({ dir })) continue;
      const wording = dir.slice(0, 60);
      say(notedWordings, wording, line, wording);
    } else {
      say(notedReasons, judged, line);
    }
  }
}

const isWholeTime = (t: unknown): t is number => typeof t === "number" && Number.isSafeInteger(t) && t >= 0;

/** The account's trades on the TEST network from `fromMs` on, oldest first,
 *  a page at a time. Any failure is VenueUnreadable: a failed read is never
 *  "no fills". `more` says the pages ran out with the list still going. */
async function readFills(address: string, fromMs: number): Promise<VenueRead> {
  const out: VenueFill[] = [];
  let more = false;
  try {
    const info = testnetInfo();
    let start = fromMs;
    for (let page = 0; page < VENUE_PAGES; page++) {
      const rows = await info.userFillsByTime({ user: address as `0x${string}`, startTime: start });
      for (const r of rows) {
        out.push({
          coin: r.coin,
          px: r.px,
          sz: r.sz,
          side: r.side,
          time: r.time,
          dir: r.dir,
          oid: r.oid,
          tid: r.tid,
          hash: r.hash,
          liquidation: r.liquidation ?? null,
          // The venue's row itself: kept whole with the row that is written.
          raw: r,
        });
      }
      if (rows.length < VENUE_PAGE) break;
      // The next page starts at the latest trade of this one (the ledger
      // drops the overlap by its key). Only a time that reads as one counts.
      const latest = rows.reduce((t, r) => (isWholeTime(r.time) && r.time > t ? r.time : t), start);
      if (latest <= start) {
        // A full page inside one millisecond cannot be paged through: what
        // that millisecond holds beyond this page is not read. Step past it,
        // so that everything after it still is.
        console.error("[perps/fill-rewards] a full page of trades in one millisecond; the rest of that millisecond was not read");
        start += 1;
      } else {
        start = latest;
      }
      if (page === VENUE_PAGES - 1) more = true;
    }
  } catch (e) {
    console.error("[perps/fill-rewards] the venue's list of trades could not be read:", e instanceof Error ? e.name : "unknown");
    throw new VenueUnreadable();
  }
  return { fills: out, more };
}

/** How long the venue's list of its own perps markets is remembered. A run
 *  that meets a market the remembered list does not have asks again at once
 *  (creditFills), so a market listed a minute ago is not missed. */
const COINS_TTL_MS = 5 * 60_000;
let coinsKept: { at: number; names: ReadonlySet<string> } | null = null;

/** The markets on the venue's own perps board on the TEST network (delisted
 *  ones included: the venue keeps them on its list). Any failure, or a list
 *  that reads as empty, is VenueUnreadable: a list that could not be read is
 *  never "no markets". */
async function perpsCoins(refresh: boolean): Promise<ReadonlySet<string>> {
  if (!refresh && coinsKept && Date.now() - coinsKept.at < COINS_TTL_MS) return coinsKept.names;
  try {
    const meta = await testnetInfo().meta();
    const names = new Set<string>();
    for (const market of meta.universe) if (typeof market.name === "string" && market.name !== "") names.add(market.name);
    if (names.size === 0) throw new Error("the venue listed no perps market");
    coinsKept = { at: Date.now(), names };
    return names;
  } catch (e) {
    console.error("[perps/fill-rewards] the venue's list of perps markets could not be read:", e instanceof Error ? e.name : "unknown");
    throw new VenueUnreadable();
  }
}

/** The JSON text of a venue row (fillLedger.ts venueRowJson) as the object
 *  the table's JSON column takes. */
function keptRow(text: string): FillRewardKept {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as FillRewardKept) : {};
  } catch {
    return {};
  }
}

function ledgerIn(db: unknown): FillLedgerTx {
  const rows = clientOf(db);
  return {
    recorded: async (address, asked) => {
      // This account's side only: the trade's other side carries the same
      // trade id and is another account's row. Matched on the id AND the
      // time, as the table's key is.
      const keys = new Set<string>();
      for (let i = 0; i < asked.length; i += WRITE_BATCH) {
        const found = await rows.findMany({
          where: {
            network: PERPS_NETWORK,
            role: FILL_REWARD_ROLE,
            account: address,
            tid: { in: asked.slice(i, i + WRITE_BATCH).map((r) => BigInt(r.tid)) },
          },
          select: { tid: true, filledAt: true },
        });
        for (const r of found) keys.add(fillRowKey(r.tid.toString(), r.filledAt.getTime()));
      }
      return keys;
    },
    total: async (userId) => {
      const sum = await rows.aggregate({ where: { userId }, _sum: { amount: true } });
      const amount = sum._sum?.amount;
      return amount ? decimalToMicros(amount.toFixed(6)) : 0n;
    },
    insert: async (userId, address, add: readonly FillRewardRow[]) => {
      let written = 0;
      // In hundreds: a batch can carry a thousand rows.
      for (let i = 0; i < add.length; i += 200) {
        const { count } = await rows.createMany({
          data: add.slice(i, i + 200).map((r) => ({
            userId,
            role: FILL_REWARD_ROLE,
            network: PERPS_NETWORK,
            account: address,
            tid: BigInt(r.tid),
            oid: BigInt(r.oid),
            coin: r.coin,
            side: r.side,
            px: r.px,
            sz: r.sz,
            dir: r.dir,
            hash: r.hash,
            venueRow: keptRow(r.venueRow),
            notionalUsd: microsToDecimal(r.notionalMicros),
            amount: microsToDecimal(r.amountMicros),
            filledAt: new Date(r.filledAt),
          })),
          // The unique index (network, account, tid, filledAt, role) is the
          // authority: a row this account already has for a trade, written
          // by a run that raced this one, is left as it is.
          skipDuplicates: true,
        });
        written += count;
      }
      // Every row handed in was looked for under the account's lock a moment
      // ago and was not there. One the table refuses all the same is either
      // another user's run on the same address, or a unique index on this
      // table that is not this file's (an earlier draft of the SQL applied
      // after it): the second would drop a fill on every run, so it is said.
      if (written !== add.length) {
        console.error("[perps/fill-rewards] the table refused rows the ledger had not recorded for this account:", add.length - written, "of", add.length);
      }
      return written;
    },
  };
}

const DEPS: FillLedgerDeps = {
  testerSince: builderWhitelistedSince,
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
  perpsCoins,
  readFills,
  judged: noteLeftOut,
  total: (userId) => ledgerIn(prisma).total(userId),
  now: () => Date.now(),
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

/** How long "the table is not there" is remembered. On a database without
 *  it every credit would otherwise look the account up, find no table and
 *  say so in the log, on every fill of every tester; once it is applied
 *  there, credits begin within the minute. */
const MISSING_RECHECK_MS = 60_000;
let missingUntil = 0;

/** Credit the account's new test-network fills. Throws FillLedgerMissing
 *  where the table is missing and VenueUnreadable when the venue did not
 *  answer; anything else is a real failure and is thrown as it is.
 *
 *  `full` reads the venue from the start again (THE SWEEP, in this file's
 *  header). The route never passes it. */
export async function creditTesterFills(userId: string, opts: { full?: boolean } = {}): Promise<CreditOutcome> {
  if (Date.now() < missingUntil) throw new FillLedgerMissing();
  try {
    // Asked before anything is read, so a client that predates the model is
    // said plainly. A table that is not there is found by the run's first
    // read of it (creditedThrough), before the venue is asked anything.
    clientOf(prisma);
    return await creditFills(DEPS, userId, PERPS_FILL_REWARDS_FROM_MS, opts);
  } catch (e) {
    if (e instanceof VenueUnreadable) throw e;
    if (e instanceof FillLedgerMissing || isMissingTable(e)) {
      missingUntil = Date.now() + MISSING_RECHECK_MS;
      // Said without a bare "apply <path>": this line is also logged by a
      // process whose generated client predates the model, where the table
      // may already be there; and the SQL has a procedure, and earlier drafts
      // that must never be run.
      console.error("[perps/fill-rewards] the PerpsFillLedger table is missing from this database, or this process's database client predates it. The live database has had it since 2026-12-07; another is given it only on the founder's yes, by the steps in the header of this build's prisma/sql/2026-12-07-perps-fill-ledger.sql (looked for again in a minute)");
      throw new FillLedgerMissing();
    }
    throw e;
  }
}
