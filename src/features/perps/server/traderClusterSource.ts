// THE TRADER CLUSTERS' SOURCE, on the server: reads the venue's most active
// traders and their open positions and stop orders from its PUBLIC data
// (traderClusterData.ts says whose they are and does the arithmetic), and
// keeps ONE copy in memory for every market and every viewer.
//
// It is read in the background, never while a visitor waits: a read is some
// hundred and fifty requests and takes about twenty seconds. The route
// answers from the copy it has (nothing, on a server that has just started)
// and asks for a new read once the copy is ten minutes old. One read at a
// time, however many visitors ask. A read that fails keeps the copy it had
// and is not tried again for two minutes.
//
// READ-ONLY and public: no key, no signature, no wallet of ours, and no
// cookie or header of the visitor's ever reaches the venue. What leaves this
// module is counts and sums per market; an address never does.
import "server-only";
import { HL_MAINNET_INFO_URL } from "../config";
import {
  marksFromMeta,
  parseLeaderboardHead,
  positionsFromState,
  stopCandidates,
  stopsFromOrders,
  TRADERS,
  type TraderBook,
} from "../traderClusterData";

/** The venue's traders, ordered by the volume they traded in thirty days. */
const LEADERBOARD_URL = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";
/** Only the head of that file is fetched: a row is about 900 bytes. */
const HEAD_BYTES = 160_000;
const FRESH_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;
const REQUEST_MS = 8_000;
/** Requests at a time: positions, then the heavier order lists. */
const POOL = 10;
const STOP_POOL = 5;

let book: TraderBook | null = null;
let inflight: Promise<void> | null = null;
let failedAt = 0;

async function info(body: unknown): Promise<unknown | null> {
  try {
    const res = await fetch(HL_MAINNET_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_MS),
      cache: "no-store",
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** The first HEAD_BYTES of the leaderboard file. A server that ignores the
 *  range would send all forty megabytes: that answer is dropped unread. */
async function leaderboardHead(): Promise<string | null> {
  try {
    const res = await fetch(LEADERBOARD_URL, {
      headers: { range: "bytes=0-" + (HEAD_BYTES - 1) },
      signal: AbortSignal.timeout(REQUEST_MS),
      cache: "no-store",
    });
    if (res.status !== 206) {
      await res.body?.cancel();
      return null;
    }
    return await res.text();
  } catch {
    return null;
  }
}

async function pooled<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
  return out;
}

async function gather(): Promise<TraderBook | null> {
  const head = await leaderboardHead();
  if (head == null) return null;
  const traders = parseLeaderboardHead(head, TRADERS);
  if (traders.length === 0) return null;
  const marks = marksFromMeta(await info({ type: "metaAndAssetCtxs" }));
  if (Object.keys(marks).length === 0) return null;
  const positions = (
    await pooled(traders, POOL, async (trader) => positionsFromState(trader, await info({ type: "clearinghouseState", user: trader })))
  ).flat();
  // Not one position among them: the venue refused the reads. Not a book.
  if (positions.length === 0) return null;
  const stops = (
    await pooled(stopCandidates(positions), STOP_POOL, async (trader) =>
      stopsFromOrders(trader, await info({ type: "frontendOpenOrders", user: trader }), positions)
    )
  ).flat();
  return { at: Date.now(), traders: traders.length, positions, stops, marks };
}

/** The copy in memory, and whether it is time to read again (never while a
 *  read is under way, or within two minutes of one that failed). */
export function readTraderBook(now: number = Date.now()): { book: TraderBook | null; due: boolean } {
  const old = book == null || now - book.at >= FRESH_MS;
  const due = old && inflight == null && now - failedAt >= RETRY_MS;
  return { book, due };
}

/** Reads again, once: a second call while one is under way joins it. For the
 *  route to hand to `after()`, so no visitor waits on it. Never throws. */
export function refreshTraderBook(): Promise<void> {
  if (inflight) return inflight;
  inflight = gather()
    .then((next) => {
      if (next) book = next;
      else failedAt = Date.now();
    })
    .catch(() => {
      failedAt = Date.now();
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
