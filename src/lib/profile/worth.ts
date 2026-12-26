import "server-only";

// What the reader's own account was worth over a day, a week, a month and since its
// first money: the line under the balance on their profile.
//
// THE SAME FIGURE AS THE BALANCE ABOVE IT, over time (components/profile/phone/
// useOwnWorth). So it is made of the same three parts and of nothing else, each from
// a record that is there already:
//
//   SOL in the app's wallet   the chain. A transaction says what the wallet held before
//                             and after it: those that a point of the line needs are
//                             read, each of them once. In dollars, at what SOL cost
//                             then
//   cash                      the ledger's own entries
//   the perps account         the venue writes down what every account is worth
//
// worthPast.ts puts them together. A part whose past could not be read is drawn as it
// is now, and the answer is `partial`: the page asks again.
//
// ⚠️ THE READER'S OWN MONEY. Never call this for anybody but the one who asks.

import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { testFundsAnswer } from "@/components/feed/home/homeBalance";
import type { WorthRead } from "@/components/profile/phone/worthMath";
import { PERPS_NETWORK, PERPS_ON_PHONE } from "@/features/perps/config";
import { INTERVAL_MS } from "@/features/perps/hl/client";
import { accountPastForOwner, accountStateForOwner, perpsOwnerOf } from "@/features/perps/server/venueAccount";
import { candlesForBrowser } from "@/features/perps/server/venueReads";
import { fallbackCache } from "@/features/perps/venueFallbackCache";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { prisma } from "@/lib/prisma";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { cashPart, coinPast, linesOf, NONE, perpsPart, readsFor, through, UNREAD, walletPart, windowsOf, type Part, type Point, type Windows } from "./worthPast";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The newest of the changes to somebody's cash. */
const MOST_CHANGES = 2_000;
/** How many of a wallet's transactions are listed, and how many are read for one
 *  answer: the next one reads on from there. */
const PAGE = 1_000;
const MOST_PAGES = 3;
const MOST_READS = 40;
const READS_AT_ONCE = 4;
/** One request to the chain; and past this no other is started for the same answer. */
const RPC_MS = 4_000;
const CHAIN_MS = 10_000;
const VENUE_MS = 6_000;

/** An answer, or null when there is none in time. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), ms))]);

// ── Cash ────────────────────────────────────────────────────────────────────

async function cashOf(userId: string): Promise<Part> {
  // ledger/accounts.ts says which account this is. Read, and never made here.
  const account = await prisma.ledgerAccount.findUnique({
    where: { ownerType_ownerId_kind_currency_caip2: { ownerType: "USER", ownerId: userId, kind: "USER_AVAILABLE", currency: "USD", caip2: "" } },
    select: {
      balanceMicroUsd: true,
      entries: { select: { direction: true, amountMicroUsd: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: MOST_CHANGES },
    },
  });
  if (!account) return NONE;
  const changes = account.entries.map((e) => ({ at: e.createdAt.getTime(), micro: e.direction === "DEBIT" ? e.amountMicroUsd : -e.amountMicroUsd }));
  return cashPart(account.balanceMicroUsd, changes, changes.length < MOST_CHANGES);
}

// ── The perps account ───────────────────────────────────────────────────────

async function perpsOf(userId: string): Promise<Part> {
  // Where there is no Perps page nothing of it is in the balance either.
  if (!PERPS_ON_PHONE || PERPS_NETWORK !== "testnet") return NONE;
  const owner = await perpsOwnerOf(userId);
  if (!owner) return NONE;
  const [state, past] = await Promise.all([within(accountStateForOwner(owner), VENUE_MS), within(accountPastForOwner(owner), VENUE_MS)]);
  // By the balance's own rule of what is a figure.
  const account = state && testFundsAnswer(200, { state });
  return perpsPart(account?.kind === "known" ? account.usd : null, past, Date.now());
}

// ── SOL in the wallet ───────────────────────────────────────────────────────

/** The app's own network, as the browser reads the same wallet on it. */
let connection: Connection | null = null;
const solana = () =>
  (connection ??= new Connection(process.env.SOLANA_RPC_URL?.trim() || SOLANA_RPC_URL, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(RPC_MS) }),
  }));

/** What SOL cost, by the hour and the day, for everybody. The reads are among those
 *  venueReads.ts counts. */
const SERIES = [
  ["1d", 1_000],
  ["1h", 745],
  ["15m", 100],
] as const;
const costs = fallbackCache<Point[]>({ ttlMs: 10 * MINUTE, staleMs: DAY, perMinute: 2, maxKeys: 1, now: Date.now });

const costOfSol = (): Promise<Point[]> =>
  costs.get("SOL", async () => {
    const series = await Promise.all(SERIES.map(async ([interval, count]) => ({ stepMs: INTERVAL_MS[interval], bars: await candlesForBrowser({ net: "mainnet", coin: "SOL", interval, count }) })));
    const past = coinPast(series, await fetchSolUsd().catch(() => null), Date.now());
    if (past.length === 0) throw new Error("no candles");
    return past;
  });

interface Listed {
  owner: PublicKey;
  coins: number;
  /** The oldest first. */
  signatures: string[];
  times: number[];
  whole: boolean;
}

async function signaturesOf(owner: PublicKey, until: number) {
  const all: { signature: string; blockTime?: number | null }[] = [];
  for (let page = 0; page < MOST_PAGES && Date.now() < until; page += 1) {
    const got = await solana()
      .getSignaturesForAddress(owner, { limit: PAGE, before: all[all.length - 1]?.signature })
      .catch(() => null);
    if (!got) break;
    all.push(...got);
    if (got.length < PAGE) return { all, whole: true };
  }
  return { all, whole: false };
}

/** What a wallet holds and when it had a transaction. Null: neither could be read. */
async function listed(address: string, until: number): Promise<Listed | null> {
  try {
    const owner = new PublicKey(address);
    const [lamports, { all, whole }] = await Promise.all([solana().getBalance(owner), signaturesOf(owner, until)]);
    // One is no later than the one after it, whatever its block says of the time.
    let at = Date.now();
    const times: number[] = [];
    for (const { blockTime } of all) {
      if (blockTime) at = Math.min(at, blockTime * 1000);
      times.push(at);
    }
    return { owner, coins: lamports / LAMPORTS_PER_SOL, signatures: all.map((s) => s.signature).reverse(), times: times.reverse(), whole };
  } catch {
    return null;
  }
}

/** What a wallet held before and after a transaction of its own. That never changes. */
const told = new Map<string, readonly [before: number, after: number]>();
const MOST_TOLD = 20_000;
const keyOf = (w: Listed, i: number) => `${w.owner.toBase58()}:${w.signatures[i]}`;

async function tell(w: Listed, which: readonly number[], until: number): Promise<void> {
  if (told.size > MOST_TOLD) told.clear();
  const left = which.filter((i) => !told.has(keyOf(w, i))).slice(0, MOST_READS);
  const reader = async () => {
    for (let i = left.shift(); i !== undefined && Date.now() < until; i = left.shift()) {
      try {
        const tx = await solana().getTransaction(w.signatures[i], { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        if (!tx?.meta) continue;
        const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses }).keySegments().flat();
        const me = keys.findIndex((k) => k.equals(w.owner));
        if (me >= 0) told.set(keyOf(w, i), [tx.meta.preBalances[me] / LAMPORTS_PER_SOL, tx.meta.postBalances[me] / LAMPORTS_PER_SOL]);
      } catch {
        // Refused, or too slow: the rest is for the next answer.
        left.length = 0;
      }
    }
  };
  await Promise.all(Array.from({ length: READS_AT_ONCE }, reader));
}

async function walletOf(w: Listed, windows: Windows, past: readonly Point[] | null, now: number, until: number): Promise<Part> {
  const [oracle] = await Promise.all([fetchSolUsd().catch(() => null), tell(w, readsFor(w.times, Object.values(windows).flat()), until)]);
  const price = oracle ?? past?.[past.length - 1]?.value ?? null;
  const cost = through(past && price !== null ? [...past, { at: now, value: price }] : []);
  return walletPart({ coins: w.coins, times: w.times, whole: w.whole, told: (i) => told.get(keyOf(w, i)) }, price, cost);
}

// ── Together ────────────────────────────────────────────────────────────────

interface Reader {
  id: string;
  createdAt: Date;
  embeddedWalletAddress: string | null;
  walletAddress: string | null;
}

async function read(user: Reader): Promise<WorthRead> {
  // The wallet whose SOL the balance counts (lib/privy/PrivyAppProvider).
  const address = user.embeddedWalletAddress || user.walletAddress || null;
  const until = Date.now() + CHAIN_MS;
  const unread = () => UNREAD;
  // The database is asked one thing at a time, and everybody else beside it.
  const listing = address ? listed(address, until) : null;
  const cost = address ? within(costOfSol(), VENUE_MS) : null;
  const cash = await cashOf(user.id).catch(unread);
  const perps = await perpsOf(user.id).catch(unread);
  const held = await listing;
  const past = await cost;

  const now = Date.now();
  const firsts = [cash.since, perps.since, held?.times[0] ?? null].filter((t) => t !== null);
  const windows = windowsOf(now, firsts.length > 0 ? Math.min(...firsts) : user.createdAt.getTime());
  const sol = held ? await walletOf(held, windows, past, now, until) : address ? UNREAD : NONE;
  const parts = [sol, cash, perps];
  if (parts.every((p) => p.now === null)) throw new Error("no part of the balance could be read");
  return { ...linesOf(parts, windows), wallet: address };
}

const WHOLE_MS = MINUTE;
/** A page that got a piece of it asks again after ten seconds (useRead). */
const PARTIAL_MS = 8_000;
const MOST_KEPT = 300;
const kept = new Map<string, { until: number; worth: Promise<WorthRead> }>();

/** The reader's lines, worked out at most once a minute. Throws when nothing could be
 *  read. */
export function readWorth(user: Reader): Promise<WorthRead> {
  const hit = kept.get(user.id);
  if (hit && Date.now() < hit.until) return hit.worth;
  const next = { until: Date.now() + WHOLE_MS, worth: read(user) };
  kept.delete(user.id);
  kept.set(user.id, next);
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value as string);
  next.worth.then(
    (w) => void (next.until = Date.now() + (w.partial ? PARTIAL_MS : WHOLE_MS)),
    () => {
      if (kept.get(user.id) === next) kept.delete(user.id);
    }
  );
  return next.worth;
}
