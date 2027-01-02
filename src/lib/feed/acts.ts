import "server-only";

// The trades between the posts of the phone's Home (GET /api/feed/acts), off the records a
// profile lists the same trades of one person from (profile/book.ts), by the same rules:
//
//   tokens launched on Sigma     the tapes (TokenTrade, DexSwap, EvmTrade)
//   stocks, and coins from       the orders they were bought and sold by for
//   outside                      dollars (portfolio/orderFills)
//   perps                        the fills Sigma keeps (PerpsFillLedger)
//
//   Following   what the people the reader follows did, and the reader, newest first
//   For You     the larger trades of anybody else whose account is public. One reading for
//               everybody, kept a minute; whom a reader may not have, or has on the other tab,
//               is taken out of it for them.
//
// ⚠️ WHOSE WALLETS: the ones Sigma gave them or saw them prove, as in lib/holders/members.ts.
// `User.walletAddress` is typed in by its owner and proves nothing.
//
// ⚠️ PERPS ARE FOR WHOEVER FOLLOWS THEM, and the person themself. They are on no public chain
// under this account's name, and what For You has is for strangers: it never looks at them.
// Nobody's margin is in any row (actsMath.ts has the founder's words), nor is anything of what
// somebody has, paid in or took out.
//
// One statement after another, each on an index and bounded by rows, and by days where it looks
// for what is new: the database is one connection away.

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { LARGE_USD, type Act, type Trader } from "@/components/feed/phone/feedRows";
import { inTopHundred } from "@/components/profile/phone/worthMath";
import { PERPS_NETWORK, PERPS_ON_PHONE } from "@/features/perps/config";
import { getBadgesForUsers } from "@/lib/badges";
import { isConversion } from "@/lib/execution/conversion";
import { ACTIVE_EVM_CHAIN_ID } from "@/lib/launchpad/evmNetwork";
import { getRankedLeaderboard } from "@/lib/points-leaderboard";
import { coinKey, fillsOf, type CoinFills } from "@/lib/portfolio/orderFills";
import { blockedAuthorIdsFor, viewerMayOpenPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import type { TapeFill } from "@/lib/profile/bookMath";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { coinAs, coinsNow, launchesNow, orNone, perpAs, spellings, stockAs, type CoinNow } from "./actsHeld";
import { actsOf, followedBy, inOrder, isLarge, isPast, PAGE, pageOf, perpMade, spotMade, strangersTo, thinned, written, type Found, type Made, type Mark } from "./actsMath";

export interface ActsPage {
  /** Newest first. */
  acts: Act[];
  /** Where the next page goes on. Null at the end. */
  next: string | null;
}

const DAY = 86_400_000;
/** As many people as a list of holders is read for. */
const MOST_PEOPLE = 2_000;
/** How far back a tab goes, and how much of one table is read at once. An order for perps is many
 *  small pieces. */
const FOLLOWING = { days: 180, rows: 60, pieces: 300 };
const FOR_YOU = { days: 30, rows: 1_000 };
/** What For You keeps for everybody. */
const MOST_KEPT = 300;
/** Orders are read one person at a time, and For You reads this many. */
const MOST_BUYERS = 40;
/** What some people ever did in the coins they sold. Past it nobody's gain is known. */
const MOST_HISTORY = 20_000;
const MOST_PERP_HISTORY = 5_000;

/** What somebody traded themself, on the network Perps is on now. */
const OWN_FILLS = { role: "TRADER", network: PERPS_NETWORK } as const;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX = /^0x[0-9a-fA-F]{40}$/;

/** A row goes by a name of its own, the same in every reading: an order's id and a transaction
 *  are nobody else's business. */
const nameOf = (...of: (string | number | bigint)[]): string => createHash("sha256").update(of.join("|")).digest("hex").slice(0, 24);

function grouped<T>(rows: readonly T[], by: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const list = out.get(by(row));
    if (list) list.push(row);
    else out.set(by(row), [row]);
  }
  return out;
}

/* ───────────── who ───────────── */

type Person = Pick<Trader, "id" | "username" | "displayName" | "avatarUrl">;
const PERSON = { id: true, username: true, displayName: true, avatarUrl: true } as const;

/** Some people, and whose each of their wallets is. An EVM address is in lower case, and theirs
 *  on every EVM chain. */
interface People {
  by: Map<string, Person>;
  solana: Map<string, string>;
  evm: Map<string, string>;
}

async function peopleOf(where: Prisma.UserWhereInput): Promise<People> {
  const rows = await prisma.user.findMany({
    where,
    select: { ...PERSON, embeddedWalletAddress: true, wallets: { select: { address: true } } },
    orderBy: { updatedAt: "desc" },
    take: MOST_PEOPLE,
  });
  const out: People = { by: new Map(), solana: new Map(), evm: new Map() };
  for (const { wallets, embeddedWalletAddress, ...person } of rows) {
    out.by.set(person.id, person);
    for (const address of [...wallets.map((w) => w.address), embeddedWalletAddress ?? ""]) {
      if (BASE58.test(address)) out.solana.set(address, person.id);
      else if (HEX.test(address)) out.evm.set(address.toLowerCase(), person.id);
    }
  }
  return out;
}

/** The rows as they are answered, with whoever made them as a row shows them. */
async function answer(made: readonly Made[], next: Mark | null, by: ReadonlyMap<string, Person>): Promise<ActsPage> {
  const ids = [...new Set(made.map((m) => m.who))];
  const badges = await getBadgesForUsers(ids);
  // Without the board nobody has a laurel, and the rows are as they are.
  const board = ids.length > 0 ? await getRankedLeaderboard().catch(() => []) : [];
  const traders = new Map<string, Trader>();
  for (const id of ids) {
    const person = by.get(id);
    const place = inTopHundred(board, id) ? board.findIndex((u) => u.id === id) + 1 : null;
    if (person) traders.set(id, { ...person, badges: badges.get(id) ?? [], place, worthUsd: null });
  }
  return { acts: actsOf(made, traders), next: next && written(next) };
}

/* ───────────── the tapes of what was launched here ───────────── */

interface TapeRow extends TapeFill {
  mint: string;
  trader: string;
}
/** Newest first, and the oldest moment that was read where there was more to read. */
interface Tape {
  rows: TapeRow[];
  cut: number | null;
}
interface Ask {
  who: readonly string[];
  at: { gte?: Date; lte?: Date };
  /** Null for every launch. */
  mints: readonly string[] | null;
  take: number;
}

const tapeOf = (rows: TapeRow[], take: number): Tape => ({ rows, cut: rows.length < take ? null : rows[rows.length - 1].at });
const NO_TAPE: Tape = { rows: [], cut: null };

/** The curve's tape and the pool's, in SOL and whole tokens. */
async function solanaTapes({ who, at, mints, take }: Ask): Promise<Tape[]> {
  if (who.length === 0) return [];
  const where = { traderAddress: { in: [...who] }, createdAt: at, ...(mints ? { mint: { in: [...mints] } } : {}) };
  const amounts = { mint: true, traderAddress: true, solLamports: true, tokensRaw: true, createdAt: true, eventIndex: true } as const;
  const paid = (r: { mint: string; traderAddress: string; solLamports: bigint; tokensRaw: bigint; createdAt: Date }) => ({
    mint: r.mint,
    trader: r.traderAddress,
    quote: Number(r.solLamports) / 1e9,
    tokens: Number(r.tokensRaw) / 1e6,
    at: r.createdAt.getTime(),
  });
  const curve = await prisma.tokenTrade.findMany({ where, select: { ...amounts, side: true, txHash: true }, orderBy: { createdAt: "desc" }, take });
  const pool = await prisma.dexSwap.findMany({ where, select: { ...amounts, solToToken: true, txSig: true }, orderBy: { createdAt: "desc" }, take });
  return [
    tapeOf(
      curve.map((r) => ({ ...paid(r), key: nameOf("curve", r.txHash, r.eventIndex), side: r.side === "BUY" ? "buy" : "sell" })),
      take
    ),
    tapeOf(
      pool.map((r) => ({ ...paid(r), key: nameOf("pool", r.txSig, r.eventIndex), side: r.solToToken ? "buy" : "sell" })),
      take
    ),
  ];
}

/** The Robinhood launches' tape, in ETH and whole tokens. */
async function robinhoodTape({ who, at, mints, take }: Ask): Promise<Tape> {
  if (who.length === 0) return NO_TAPE;
  const rows = await prisma.evmTrade.findMany({
    where: {
      chainId: ACTIVE_EVM_CHAIN_ID,
      orphaned: false,
      trader: { in: spellings(who) },
      blockTime: at,
      ...(mints ? { tokenAddress: { in: spellings(mints) } } : {}),
    },
    select: { tokenAddress: true, trader: true, side: true, quoteAmount: true, tokenAmount: true, blockTime: true, txHash: true, logIndex: true },
    // Blocks of one second share its time: their own order decides.
    orderBy: [{ blockTime: "desc" }, { blockNumber: "desc" }, { logIndex: "desc" }],
    take,
  });
  return tapeOf(
    rows.map((r) => ({
      mint: r.tokenAddress.toLowerCase(),
      trader: r.trader.toLowerCase(),
      key: nameOf("robinhood", r.txHash, r.logIndex),
      side: r.side === "buy" ? "buy" : "sell",
      quote: Number(r.quoteAmount) / 1e18,
      tokens: Number(r.tokenAmount) / 1e18,
      at: r.blockTime.getTime(),
    })),
    take
  );
}

/* ───────────── what these people did ───────────── */

/** A trade as its table has it, before anything is known of what it was in: a launch's own
 *  figures, an order's id, the venue's number of a perps order. */
type Seen = Mark & { who: string } & ({ kind: "launch"; mint: string; fill: TapeFill } | { kind: "order"; order: string } | { kind: "perp"; coin: string; oid: bigint });
type SeenLaunch = Extract<Seen, { kind: "launch" }>;
type SeenOrder = Extract<Seen, { kind: "order" }>;
type SeenPerp = Extract<Seen, { kind: "perp" }>;

interface Reach {
  days: number;
  rows: number;
  /** The perps are looked at, this many pieces of them at once. */
  pieces?: number;
  /** Only the larger trades are wanted. */
  large?: boolean;
}

/** Everything these people did from `before` on, newest first, as far as it is read at once. */
async function seenOf(people: People, before: Mark | null, { days, rows: take, pieces: most, large }: Reach): Promise<Found<Seen>[]> {
  const ids = [...people.by.keys()];
  const at = { gte: new Date(Date.now() - days * DAY), ...(before ? { lte: new Date(before.at) } : {}) };
  const launches = (tape: Tape, owner: ReadonlyMap<string, string>): Found<Seen> => ({
    rows: tape.rows.flatMap(({ mint, trader, ...fill }): Seen[] => {
      const who = owner.get(trader);
      return who ? [{ kind: "launch", id: fill.key, at: fill.at, who, mint, fill }] : [];
    }),
    cut: tape.cut,
  });
  const found = (await solanaTapes({ who: [...people.solana.keys()], at, mints: null, take })).map((tape) => launches(tape, people.solana));
  found.push(launches(await orNone(robinhoodTape({ who: [...people.evm.keys()], at, mints: null, take }), NO_TAPE), people.evm));

  const orders = await prisma.crossChainIntent.findMany({
    where: {
      userId: { in: ids },
      state: "FILLED",
      buyFilledRaw: { not: null },
      createdAt: at,
      // As it was priced, with some room: what it came to is read off the order itself.
      ...(large ? { notionalMicroUsd: { gte: BigInt(LARGE_USD * 900_000) } } : {}),
    },
    select: { id: true, userId: true, createdAt: true, idempotencyKey: true, feeMicroUsd: true },
    orderBy: { createdAt: "desc" },
    take,
  });
  found.push({
    rows: orders.filter((r) => !isConversion(r)).map((r) => ({ kind: "order", id: nameOf("order", r.id), at: r.createdAt.getTime(), who: r.userId, order: r.id })),
    cut: orders.length < take ? null : orders[orders.length - 1].createdAt.getTime(),
  });

  if (most && PERPS_ON_PHONE) {
    const pieces = await orNone(
      prisma.perpsFillLedger.findMany({
        where: { ...OWN_FILLS, userId: { in: ids }, filledAt: at },
        select: { userId: true, coin: true, oid: true, filledAt: true },
        orderBy: { filledAt: "desc" },
        take: most,
      }),
      []
    );
    const rows = new Map<string, Seen>();
    for (const r of pieces) {
      const id = nameOf("perp", r.userId, r.oid);
      if (!rows.has(id)) rows.set(id, { kind: "perp", id, at: r.filledAt.getTime(), who: r.userId, coin: r.coin, oid: r.oid });
    }
    found.push({ rows: [...rows.values()], cut: pieces.length < most ? null : pieces[pieces.length - 1].filledAt.getTime() });
  }
  return found;
}

async function launchesMade(seen: readonly SeenLaunch[], people: People, large = false): Promise<Made[]> {
  const now = await launchesNow([...new Set(seen.map((s) => s.mint))]);
  const inOne = (s: { who: string; mint: string }) => `${s.who}:${s.mint}`;
  const made = [...grouped(seen, inOne).values()].flatMap((of) => {
    const launch = now.get(of[0].mint);
    return launch ? spotMade({ who: of[0].who, now: launch, fills: of.map((s) => s.fill), whole: false }).filter((m) => !large || isLarge(m)) : [];
  });

  // Whether a sale was the end of it, and what it made: that takes all they did in that launch.
  const sold = made.filter((m) => m.did === "sold");
  const sellers = new Set(sold.map((m) => m.who));
  const sales = new Set(sold.map((m) => m.id));
  const mints = [...new Set(seen.filter((s) => sales.has(s.id)).map((s) => s.mint))];
  const gains = new Map<string, number | null>();
  for (const owner of [people.solana, people.evm]) {
    const onEvm = owner === people.evm;
    const here = mints.filter((m) => HEX.test(m) === onEvm);
    if (here.length === 0) continue;
    const ask: Ask = {
      who: [...owner].flatMap(([address, id]) => (sellers.has(id) ? [address] : [])),
      at: { lte: new Date(Math.max(...sold.map((m) => m.at))) },
      mints: here,
      take: MOST_HISTORY,
    };
    const tapes = onEvm ? [await robinhoodTape(ask)] : await solanaTapes(ask);
    // Oldest first, and the curve before the pool it became.
    const fills = tapes.flatMap((t) => [...t.rows].reverse()).map((r) => ({ ...r, who: owner.get(r.trader) ?? "" }));
    const whole = tapes.every((t) => t.cut === null);
    for (const of of grouped(fills, inOne).values()) {
      const launch = now.get(of[0].mint);
      if (launch) for (const m of spotMade({ who: of[0].who, now: launch, fills: of, whole })) gains.set(m.id, m.gainUsd);
    }
  }
  return made.map((m) => ({ ...m, gainUsd: gains.get(m.id) ?? null }));
}

async function ordersMade(seen: readonly SeenOrder[], large = false): Promise<Made[]> {
  const names = new Map(seen.map((s) => [s.order, s.id]));
  const tapes: { who: string; coin: CoinFills; whole: boolean }[] = [];
  for (const who of new Set(seen.map((s) => s.who))) {
    const { coins, missed } = await fillsOf(who);
    for (const coin of coins.values()) if (coin.fills.some((f) => names.has(f.ids[0]))) tapes.push({ who, coin, whole: missed === 0 });
  }
  const outside = new Map(tapes.filter(({ coin }) => !stockTokenFor(coin.chain, coin.address)).map(({ coin }) => [coinKey(coin), coin]));
  const now = outside.size > 0 ? await coinsNow([...outside.values()]) : new Map<string, CoinNow>();
  return tapes.flatMap(({ who, coin, whole }) => {
    const stock = stockTokenFor(coin.chain, coin.address);
    const is = now.get(coinKey(coin));
    // Nobody could say just now what it is called: it is there the next time.
    if (!stock && !is) return [];
    return spotMade({
      who,
      now: is ? { on: coinAs(coin, is), priceUsd: is.priceUsd, capUsd: is.capUsd } : { on: stockAs(stock!), priceUsd: null, capUsd: null },
      fills: coin.fills.map(({ side, quote, tokens, at, ids }) => ({ key: names.get(ids[0]) ?? "", side, quote, tokens, at })),
      whole,
    }).filter((m) => m.id !== "" && (!large || isLarge(m)));
  });
}

async function perpsMade(seen: readonly SeenPerp[], reader: string): Promise<Made[]> {
  // The rule of a profile's perps, which answers no when it cannot be sure.
  const open = new Set<string>();
  for (const who of new Set(seen.map((s) => s.who))) if (await viewerMayOpenPost(who, reader)) open.add(who);
  const theirs = seen.filter((s) => open.has(s.who));
  if (theirs.length === 0) return [];
  const fillsWhere = async (more: Prisma.PerpsFillLedgerWhereInput) => {
    const rows = await prisma.perpsFillLedger.findMany({
      where: { ...OWN_FILLS, userId: { in: [...open] }, ...more },
      select: { userId: true, coin: true, oid: true, px: true, sz: true, dir: true, venueRow: true, filledAt: true },
      orderBy: { filledAt: "desc" },
      take: MOST_PERP_HISTORY,
    });
    // A part of them has no size and no gain to state.
    if (rows.length === MOST_PERP_HISTORY) return null;
    return grouped(
      rows.map((r) => ({ who: r.userId, coin: r.coin, order: String(r.oid), px: r.px, sz: r.sz, dir: r.dir, row: r.venueRow, at: r.filledAt.getTime() })),
      inOne
    );
  };
  const inOne = (s: { who: string; coin: string }) => `${s.who}:${s.coin}`;
  const pieces = await fillsWhere({ oid: { in: theirs.map((s) => s.oid) } });
  if (!pieces) return [];
  const shut = [...pieces.values()].flat().filter((f) => !f.dir.startsWith("Open"));
  const history = shut.length > 0 ? await fillsWhere({ coin: { in: [...new Set(shut.map((f) => f.coin))] }, filledAt: { lte: new Date(Math.max(...shut.map((f) => f.at))) } }) : null;
  return [...grouped(theirs, inOne)].flatMap(([key, of]) =>
    perpMade({ who: of[0].who, on: perpAs(of[0].coin), names: new Map(of.map((s) => [String(s.oid), s.id])), pieces: pieces.get(key) ?? [], history: history?.get(key) ?? null })
  );
}

/* ───────────── the two tabs ───────────── */

/** What the people `reader` follows did, and `reader`, from `before` on. */
export async function followingActs(reader: string, before: Mark | null): Promise<ActsPage> {
  const follows = await prisma.follow.findMany({ where: { followerId: reader }, select: { followingId: true }, orderBy: { createdAt: "desc" }, take: MOST_PEOPLE - 1 });
  const blocked = await blockedAuthorIdsFor(reader);
  const people = await peopleOf({ id: { in: followedBy(reader, follows.map((f) => f.followingId), blocked) } });
  const { page, next } = pageOf(await seenOf(people, before, FOLLOWING), before);
  const made = [
    ...(await launchesMade(page.filter((s) => s.kind === "launch"), people)),
    ...(await ordersMade(page.filter((s) => s.kind === "order"))),
    ...(await perpsMade(page.filter((s) => s.kind === "perp"), reader)),
  ]
    // An order that went on after the last page began is a row of that page.
    .filter((m) => isPast(m, before))
    .sort(inOrder);
  // An order that turned a position round is two rows.
  return made.length > PAGE ? answer(made.slice(0, PAGE), made[PAGE - 1], people.by) : answer(made, next, people.by);
}

/** The larger trades of everybody whose account is public, newest first. */
async function largeTrades(): Promise<Made[]> {
  const people = await peopleOf({ isPrivate: false });
  const { page } = pageOf(await seenOf(people, null, { ...FOR_YOU, large: true }), null, Infinity);
  const orders = page.filter((s) => s.kind === "order");
  const buyers = new Set([...new Set(orders.map((s) => s.who))].slice(0, MOST_BUYERS));
  const made = [
    ...(await launchesMade(page.filter((s) => s.kind === "launch"), people, true)),
    ...(await ordersMade(orders.filter((s) => buyers.has(s.who)), true)),
  ];
  // Thinned here already, so that one of them does not take all the room there is.
  return thinned(made.sort(inOrder)).slice(0, MOST_KEPT);
}

const KEPT_MS = 60_000;
let kept: { at: number; rows: Promise<Made[]> } | null = null;

/** The larger trades of people `reader` does not follow, from `before` on. */
export async function forYouActs(reader: string, before: Mark | null): Promise<ActsPage> {
  let now = kept;
  if (!now || Date.now() - now.at > KEPT_MS) {
    const fresh = { at: Date.now(), rows: largeTrades() };
    now = kept = fresh;
    fresh.rows.catch(() => {
      // Whoever waits for it hears of it below. The next one who asks has it read again.
      if (kept === fresh) kept = null;
    });
  }
  const rows = await now.rows;
  const all = [...new Set(rows.map((m) => m.who))];
  if (all.length === 0) return { acts: [], next: null };
  const follows = await prisma.follow.findMany({ where: { followerId: reader, followingId: { in: all } }, select: { followingId: true } });
  const blocked = await blockedAuthorIdsFor(reader);
  const ids = strangersTo(reader, all, follows.map((f) => f.followingId), blocked);
  // As they are now: whoever has made their account private since is not there.
  const people = new Map((await prisma.user.findMany({ where: { id: { in: ids }, isPrivate: false }, select: PERSON })).map((p) => [p.id, p]));
  const shown = thinned(rows.filter((m) => people.has(m.who))).filter((m) => isPast(m, before));
  const page = shown.slice(0, PAGE);
  return answer(page, shown.length > PAGE ? page[PAGE - 1] : null, people);
}
