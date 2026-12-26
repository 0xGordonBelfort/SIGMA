import "server-only";
// The perps side of a thesis, read from the venue on the server. Nothing here
// takes a price, a size or a side from the client.
//
//   verifyPerpsFill   re-reads the author's own fill by order id on the TEST
//                     network (the only network Sigma's perps trade on today,
//                     config.ts PERPS_NETWORK) and returns its average price,
//                     notional, direction and the position's leverage.
//   livePerpPositions what each author holds now, per coin: the venue's own
//                     position value and unrealised profit, for the bubble's
//                     Position and Profit ("Position is what they hold").
//   perpMainnetMid    the mid the search rows show, for the Entry of a perp
//                     thesis posted without a fill.
//
// testnetInfo() asserts its transport is the test network itself, so these
// reads can never reach mainnet's account endpoints by mistake.

import { embeddedEvmAddress } from "@/lib/perps/builderWhitelist";
import { prisma } from "@/lib/prisma";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import { testnetInfo } from "@/features/perps/hl/testnetClients";
import { stanceFromDir, vwap, type VenueFill } from "./math";
import type { ThesisStance } from "./types";

const READ_TIMEOUT_MS = 2_500;
const CACHE_MS = 15_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

type Hex = `0x${string}`;
const isHex = (a: string): a is Hex => /^0x[0-9a-fA-F]{40}$/.test(a);

export type FillCheck =
  | {
      ok: true;
      coin: string;
      stance: ThesisStance;
      entryUsd: number;
      sizeUsd: number;
      leverage: number | null;
    }
  | {
      ok: false;
      /** NO_PERPS_WALLET: the author has no embedded EVM wallet on record.
       *  FILL_NOT_FOUND: no fill with that order id on the author's account.
       *  FILL_CLOSES_POSITION: the order only reduced or closed a position.
       *  VENUE_UNAVAILABLE: the test network did not answer. */
      code: "NO_PERPS_WALLET" | "FILL_NOT_FOUND" | "FILL_CLOSES_POSITION" | "VENUE_UNAVAILABLE";
    };

async function fillsFor(user: Hex, oid: number): Promise<VenueFill[]> {
  const all = (await withTimeout(testnetInfo().userFills({ user }), READ_TIMEOUT_MS)) as unknown as VenueFill[];
  return Array.isArray(all) ? all.filter((f) => Number(f.oid) === oid) : [];
}

/** The author's own fill for `oid`, re-read on the test network. */
export async function verifyPerpsFill(userId: string, oid: number): Promise<FillCheck> {
  const address = await embeddedEvmAddress(userId);
  if (!address || !isHex(address)) return { ok: false, code: "NO_PERPS_WALLET" };
  let lines: VenueFill[];
  try {
    lines = await fillsFor(address, oid);
    // A fill can take a moment to appear in the venue's history.
    if (lines.length === 0) {
      await new Promise((r) => setTimeout(r, 1_500));
      lines = await fillsFor(address, oid);
    }
  } catch {
    return { ok: false, code: "VENUE_UNAVAILABLE" };
  }
  if (lines.length === 0) return { ok: false, code: "FILL_NOT_FOUND" };
  const coin = lines[0].coin;
  const stance = stanceFromDir(lines[0].dir);
  if (!stance || lines.some((l) => l.coin !== coin || stanceFromDir(l.dir) !== stance)) {
    return { ok: false, code: "FILL_CLOSES_POSITION" };
  }
  const avg = vwap(lines);
  if (!avg) return { ok: false, code: "FILL_NOT_FOUND" };
  let leverage: number | null = null;
  try {
    const state = await withTimeout(testnetInfo().clearinghouseState({ user: address }), READ_TIMEOUT_MS);
    const pos = state.assetPositions.find((p) => p.position.coin === coin)?.position;
    const v = pos?.leverage?.value;
    leverage = typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  } catch {
    leverage = null;
  }
  return { ok: true, coin, stance, entryUsd: avg.entryUsd, sizeUsd: avg.sizeUsd, leverage };
}

export type LivePosition = {
  positionUsd: number;
  profitUsd: number;
  long: boolean;
  /** Null where the venue does not say. */
  leverage: number | null;
};

/** The feed waits at most this long for a position read (cached 15 s). */
const FEED_TIMEOUT_MS = 1_200;

/** One account's open positions, read on the test network now. Throws when
 *  the venue does not answer in time. */
async function readPositions(address: Hex, timeoutMs: number): Promise<Map<string, LivePosition>> {
  const state = await withTimeout(testnetInfo().clearinghouseState({ user: address }), timeoutMs);
  const byCoin = new Map<string, LivePosition>();
  for (const { position: p } of state.assetPositions) {
    const size = Number(p.szi);
    const value = Number(p.positionValue);
    const pnl = Number(p.unrealizedPnl);
    if (!Number.isFinite(size) || size === 0 || !Number.isFinite(value) || !Number.isFinite(pnl)) continue;
    const leverage = Number(p.leverage?.value);
    byCoin.set(p.coin, { positionUsd: Math.abs(value), profitUsd: pnl, long: size > 0, leverage: leverage > 0 && Number.isFinite(leverage) ? leverage : null });
  }
  return byCoin;
}

/** This instance's copy of each account's positions, stamped with the time
 *  of the read and trusted for 15 s only. A live figure is never served
 *  stale-while-revalidate: an older entry is a miss, and a failed read is
 *  "—" (null), never the last good positions. A failure is remembered for
 *  the same 15 s, so one slow venue read is not repeated for every post on a
 *  page. */
const positionCache = new Map<string, { at: number; byCoin: Map<string, LivePosition> | null }>();

function remember(address: Hex, byCoin: Map<string, LivePosition> | null) {
  positionCache.delete(address);
  positionCache.set(address, { at: Date.now(), byCoin });
  if (positionCache.size > 500) positionCache.delete(positionCache.keys().next().value as string);
}

async function positionsOf(address: Hex): Promise<Map<string, LivePosition> | null> {
  const hit = positionCache.get(address);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.byCoin;
  let byCoin: Map<string, LivePosition> | null;
  try {
    byCoin = await readPositions(address, FEED_TIMEOUT_MS);
  } catch {
    byCoin = null;
  }
  remember(address, byCoin);
  return byCoin;
}

/** Reads the author's positions fresh, past the cache, and keeps the answer:
 *  the thesis just posted is drawn with the position it was posted from, not
 *  a read from before the trade. Never throws. */
export async function refreshAuthorPositions(userId: string): Promise<void> {
  const address = await embeddedEvmAddress(userId).catch(() => null);
  if (!address || !isHex(address)) return;
  try {
    remember(address, await readPositions(address, READ_TIMEOUT_MS));
  } catch {
    positionCache.delete(address);
  }
}

/** Each author's perps address. */
async function evmAddresses(authorIds: readonly string[]): Promise<Map<string, Hex>> {
  const addressOf = new Map<string, Hex>();
  const ids = [...new Set(authorIds)];
  if (ids.length === 0) return addressOf;
  // embeddedEvmAddress's own rule, batched: the primary row wins, then the
  // newest (one Privy EOA is fanned out into one row per EVM chain).
  const rows = await prisma.wallet.findMany({
    where: { userId: { in: ids }, chainType: "EVM", provider: "PRIVY_EMBEDDED" },
    select: { userId: true, address: true },
    orderBy: [{ isPrimary: "desc" }, { updatedAt: "desc" }],
  });
  for (const r of rows) {
    const a = r.address.toLowerCase();
    if (!addressOf.has(r.userId) && isHex(a)) addressOf.set(r.userId, a);
  }
  return addressOf;
}

/** What each author holds now, per coin, on the test network. An author with
 *  no wallet, no position in a coin, or whose read failed is simply absent:
 *  the bubble then draws "—". */
export async function livePerpPositions(
  authorIds: readonly string[]
): Promise<Map<string, Map<string, LivePosition>>> {
  const out = new Map<string, Map<string, LivePosition>>();
  const addressOf = await evmAddresses(authorIds);
  await Promise.all(
    [...addressOf].map(async ([id, address]) => {
      const byCoin = await positionsOf(address);
      if (byCoin) out.set(id, byCoin);
    })
  );
  return out;
}

/** This instance's copy of each account's last fills: a closed trade does not
 *  reopen, so a minute old is fresh enough. A failed read is remembered as
 *  long as a failed position read is. */
const FILLS_MS = 60_000;
const fillsCache = new Map<string, { at: number; fills: VenueFill[] | null }>();

/** The recent fills of each author, by author. An author with no wallet, or
 *  whose read failed, is absent: their thesis then has no exit to show. */
export async function recentPerpFills(authorIds: readonly string[]): Promise<Map<string, VenueFill[]>> {
  const out = new Map<string, VenueFill[]>();
  await Promise.all(
    [...(await evmAddresses(authorIds))].map(async ([id, address]) => {
      const hit = fillsCache.get(address);
      let fills = hit && Date.now() - hit.at < (hit.fills ? FILLS_MS : CACHE_MS) ? hit.fills : undefined;
      if (fills === undefined) {
        try {
          const all = (await withTimeout(testnetInfo().userFills({ user: address }), FEED_TIMEOUT_MS)) as unknown as VenueFill[];
          fills = Array.isArray(all) ? all : null;
        } catch {
          fills = null;
        }
        fillsCache.delete(address);
        fillsCache.set(address, { at: Date.now(), fills });
        if (fillsCache.size > 500) fillsCache.delete(fillsCache.keys().next().value as string);
      }
      if (fills) out.set(id, fills);
    })
  );
  return out;
}

let midsCache: { at: number; mids: Record<string, string> } | null = null;

/** Mainnet's mid for a main-venue coin (the figure the search rows show), or
 *  null when the coin is not listed or the read failed. Read-only and public. */
export async function perpMainnetMid(coin: string): Promise<number | null> {
  if (coin.includes(":")) return null;
  try {
    if (!midsCache || Date.now() - midsCache.at > CACHE_MS) {
      const res = await withTimeout(
        fetch(HL_MAINNET_INFO_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "allMids" }),
          cache: "no-store",
        }),
        READ_TIMEOUT_MS
      );
      if (!res.ok) return null;
      midsCache = { at: Date.now(), mids: (await res.json()) as Record<string, string> };
    }
    const mid = Number(midsCache.mids[coin]);
    return Number.isFinite(mid) && mid > 0 ? mid : null;
  } catch {
    return null;
  }
}
