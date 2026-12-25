// WHICH SIGMA MEMBERS ARE IN A PERPS MARKET: the Holders tab of a market's
// page on a phone (founder, 2026-12-24, of the eight Perps drawings: "Looks
// good"; its rows are members by their @handle, each with "x10 LONG" or
// "x5 SHORT" beside the name).
//
// WHOSE ACCOUNTS. Members only: the people who trade perps on Sigma
// (lib/perps/builderWhitelist.ts perpsMembers), each by the wallet Sigma gave
// them. Never an address the venue lists: its large traders
// (traderClusterSource.ts) are not Sigma's users, and nothing on screen may say
// they are.
//
// WHO IS SHOWN TO WHOM is what a token's holders list decides
// (lib/holders/members.ts): never somebody the viewer has blocked or who
// blocked them, and a private account on nobody's list but its followers'.
//
// WHERE THE FIGURES COME FROM
//   open     each member's account on the venue's TEST network, where their
//            trades are: which way, how much, at what leverage and entry.
//            Read-only and public to anyone who knows an address; the answer
//            names the member and never the address.
//   closed   the fills Sigma keeps for its diamonds (PerpsFillLedger), each
//            with the profit the venue wrote on it.
//
// THE SERVER'S ALLOWANCE (hl/readBudget.ts): one account's state costs 2 of the
// 1,200 a minute the server's address has, one state covers every market, and
// 20 of them start in a minute at the most. An account not read in time is
// shown from a read up to ten minutes old, or not at all: it is never guessed.
import "server-only";
import { blockedAuthorIdsFor } from "@/lib/posts";
import { isMissingTable, perpsMembers, type PerpsMember } from "@/lib/perps/builderWhitelist";
import { prisma } from "@/lib/prisma";
import { testnetInfo } from "../hl/testnetClients";
import { closedTotals, type PerpClosed, type PerpHolder } from "../holders";
import { fallbackCache } from "../venueFallbackCache";

type Info = ReturnType<typeof testnetInfo>;
type State = Awaited<ReturnType<Info["clearinghouseState"]>>;

const MEMBERS_MS = 60_000;
const MOST_FOLLOWS = 2_000;
const MOST_FILLS = 2_000;

let client: Info | null = null;
const info = () => (client ??= testnetInfo());
const READS_A_MINUTE = 20;
const states = fallbackCache<State>({ ttlMs: 60_000, staleMs: 10 * 60_000, perMinute: READS_A_MINUTE, maxKeys: 300, now: Date.now });
/** Each minute's reads start where the one before stopped, so that with more
 *  members than a minute can read everybody is still read. */
function inTurn<T>(list: readonly T[]): T[] {
  const from = list.length > READS_A_MINUTE ? (Math.floor(Date.now() / 60_000) * READS_A_MINUTE) % list.length : 0;
  return [...list.slice(from), ...list.slice(0, from)];
}

let members: { at: number; list: Promise<PerpsMember[]> } | null = null;
function allMembers(): Promise<PerpsMember[]> {
  if (!members || Date.now() - members.at > MEMBERS_MS) {
    const kept = { at: Date.now(), list: perpsMembers() };
    members = kept;
    kept.list.catch(() => {
      if (members === kept) members = null;
    });
  }
  return members.list;
}

export type HoldersOf = "everyone" | "following";

/** The members this viewer may be shown. */
async function shownTo(viewerId: string, who: HoldersOf): Promise<PerpsMember[]> {
  const [all, blocked, follows] = await Promise.all([
    allMembers(),
    blockedAuthorIdsFor(viewerId),
    who === "following"
      ? prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true }, take: MOST_FOLLOWS })
      : Promise.resolve(null),
  ]);
  const hidden = new Set(blocked);
  const followed = follows && new Set(follows.map((f) => f.followingId));
  return all.filter((m) => !hidden.has(m.userId) && (followed ? followed.has(m.userId) : !m.isPrivate));
}

const face = (m: PerpsMember) => ({ key: m.userId, handle: m.handle, name: m.name, avatarUrl: m.avatarUrl });

/** Who has a trade open in `coin`, the largest first. Throws when none of the
 *  accounts could be read. */
export async function openHolders(coin: string, viewerId: string, who: HoldersOf): Promise<PerpHolder[]> {
  const list = inTurn(await shownTo(viewerId, who));
  const read = await Promise.allSettled(list.map((m) => states.get(m.owner, () => info().clearinghouseState({ user: m.owner }))));
  const failed = read.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed && !read.some((r) => r.status === "fulfilled")) throw failed.reason;
  return list
    .flatMap((m, i): PerpHolder[] => {
      const r = read[i];
      const p = r.status === "fulfilled" ? r.value.assetPositions.find((one) => one.position.coin === coin)?.position : undefined;
      if (!p) return [];
      const size = Number(p.szi);
      const coins = Math.abs(size);
      const entryUsd = Number(p.entryPx);
      const worth = Number(p.positionValue);
      if (!(coins > 0) || !(entryUsd > 0) || !(worth > 0)) return [];
      return [{ ...face(m), side: size > 0 ? "long" : "short", leverage: p.leverage.value, coins, entryUsd, markUsd: worth / coins }];
    })
    .sort((a, b) => b.coins * b.markUsd - a.coins * a.markUsd);
}

/** Who has closed a trade in `coin`, the biggest profit first. */
export async function closedHolders(coin: string, viewerId: string, who: HoldersOf): Promise<PerpClosed[]> {
  const by = new Map((await shownTo(viewerId, who)).map((m) => [m.userId, m]));
  if (by.size === 0) return [];
  const rows = await prisma.perpsFillLedger
    .findMany({
      where: { coin, userId: { in: [...by.keys()] }, OR: [{ dir: { startsWith: "Close" } }, { dir: { contains: ">" } }] },
      select: { userId: true, px: true, sz: true, dir: true, venueRow: true, filledAt: true },
      orderBy: { filledAt: "desc" },
      take: MOST_FILLS,
    })
    .catch((e: unknown) => {
      // A database without the table has recorded nothing.
      if (isMissingTable(e)) return [];
      throw e;
    });
  const fills = rows.map((r) => ({ userId: r.userId, px: r.px, sz: r.sz, dir: r.dir, row: r.venueRow, at: r.filledAt.getTime() }));
  return closedTotals(fills).flatMap(({ userId, side, coins, entryUsd, exitUsd, closedAt }) => {
    const m = by.get(userId);
    return m ? [{ ...face(m), key: `${userId}:${side}`, side, coins, entryUsd, exitUsd, closedAt }] : [];
  });
}
