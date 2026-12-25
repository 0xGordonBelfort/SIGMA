// Perps Beta Whitelist — server side. Sigma accounts (by platform @handle,
// User.username; never an X handle) allowed to trade on the test network
// past the region fence (src/features/perps/eligibility.ts).
//
// Table: "PerpsBuilderWhitelist" (prisma/sql/2026-11-22-perps-builder-
// whitelist.sql). It may NOT EXIST yet: every read and write here goes
// through `guard`, which turns "table missing" into WhitelistTableMissing —
// the admin tab says "Whitelist table missing", and isBuilderWhitelisted()
// answers false (FAIL CLOSED: the user gets the geo result only). Nothing
// here throws a raw database error at a page.
//
// Keyed on userId. evmAddress is a display/audit snapshot of the user's
// Privy embedded EOA, refreshed whenever the list is read and a wallet row
// exists — so a handle added before its owner has a wallet links by itself.
// Removal is a soft revoke (active = false). Nothing here ever DELETEs.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeSigmaHandle } from "@/features/perps/eligibility";

export class WhitelistTableMissing extends Error {
  constructor() {
    super("Whitelist table missing");
    this.name = "WhitelistTableMissing";
  }
}

/** P2021 (table missing), P2010 (raw query failed) with "does not exist",
 *  or a generated client that predates the model (a running dev server). */
export function isMissingTable(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2021") return true;
    if (e.code === "P2010" && /does not exist/i.test(e.message)) return true;
  }
  return e instanceof Error && /relation .*PerpsBuilderWhitelist.* does not exist/i.test(e.message);
}

function table() {
  const t = (prisma as unknown as { perpsBuilderWhitelist?: typeof prisma.perpsBuilderWhitelist })
    .perpsBuilderWhitelist;
  if (!t || typeof t.findMany !== "function") throw new WhitelistTableMissing();
  return t;
}

async function guard<T>(fn: (t: typeof prisma.perpsBuilderWhitelist) => Promise<T>): Promise<T> {
  try {
    return await fn(table());
  } catch (e) {
    if (e instanceof WhitelistTableMissing || isMissingTable(e)) throw new WhitelistTableMissing();
    throw e;
  }
}

/** Is this account on the active whitelist? Any failure is "no". */
export async function isBuilderWhitelisted(userId: string): Promise<boolean> {
  try {
    const row = await guard((t) => t.findUnique({ where: { userId }, select: { active: true } }));
    return row?.active === true;
  } catch (e) {
    if (!(e instanceof WhitelistTableMissing)) console.error("[perps-whitelist] lookup failed; treating as not whitelisted");
    return false;
  }
}

/** When this account was first put on the list (ms), if it is on it and
 *  active now; null when it is not (or there is no list at all). An entry
 *  that was revoked and re-added answers with its FIRST listing: the table
 *  keeps no time of a re-add (updatedAt moves whenever the address snapshot
 *  is refreshed, so it is not one).
 *
 *  UNLIKE isBuilderWhitelisted, A FAILED READ THROWS. That one gates trading
 *  and must answer "no" when in doubt. This one decides whether fills are
 *  credited, and its caller (src/lib/perps/fillRewards.ts) tells the page
 *  "not on the list" for a null, which the page believes for a while: a
 *  lookup that merely failed must fail the run (nothing is credited, and the
 *  page asks again) instead of being taken for an answer. */
export async function builderWhitelistedSince(userId: string): Promise<number | null> {
  try {
    const row = await guard((t) => t.findUnique({ where: { userId }, select: { active: true, createdAt: true } }));
    return row?.active === true ? row.createdAt.getTime() : null;
  } catch (e) {
    // No list at all: nobody is on it.
    if (e instanceof WhitelistTableMissing) return null;
    throw e;
  }
}

/** The user's Privy embedded EVM address (lowercase), or null. One Privy EOA
 *  is fanned out into one Wallet row per EVM chain, so the rows share it; the
 *  primary row wins, then the newest. Never resolveWallet(): it prefers a
 *  smart account, and the perps path trades from the embedded EOA. */
export async function embeddedEvmAddress(userId: string): Promise<string | null> {
  const rows = await prisma.wallet.findMany({
    where: { userId, chainType: "EVM", provider: "PRIVY_EMBEDDED" },
    select: { address: true },
    orderBy: [{ isPrimary: "desc" }, { updatedAt: "desc" }],
    take: 1,
  });
  return rows[0]?.address.toLowerCase() ?? null;
}

/** Somebody who trades perps on Sigma, as a list of a market's holders shows
 *  them, and the account they trade. */
export interface PerpsMember {
  userId: string;
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  isPrivate: boolean;
  owner: `0x${string}`;
}

/** Everybody on the active list who has an account to trade with, by the wallet
 *  Sigma gave them (embeddedEvmAddress's own rule, for all of them in one
 *  read). Nobody while there is no list. */
export async function perpsMembers(): Promise<PerpsMember[]> {
  try {
    const rows = await guard((t) =>
      t.findMany({
        where: { active: true },
        select: {
          userId: true,
          user: {
            select: {
              username: true,
              displayName: true,
              avatarUrl: true,
              isPrivate: true,
              wallets: {
                where: { chainType: "EVM", provider: "PRIVY_EMBEDDED" },
                select: { address: true },
                orderBy: [{ isPrimary: "desc" }, { updatedAt: "desc" }],
                take: 1,
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 500,
      })
    );
    return rows.flatMap(({ userId, user }) => {
      const owner = user.wallets[0]?.address.toLowerCase() ?? "";
      if (!/^0x[0-9a-f]{40}$/.test(owner)) return [];
      return [{ userId, handle: user.username, name: user.displayName, avatarUrl: user.avatarUrl, isPrivate: user.isPrivate, owner: owner as `0x${string}` }];
    });
  } catch (e) {
    if (e instanceof WhitelistTableMissing) return [];
    throw e;
  }
}

export interface HandlePreview {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  evmAddress: string | null;
}

/** A pasted Sigma handle → the account, case-insensitively, "@" optional. */
export async function resolveSigmaHandle(raw: string): Promise<HandlePreview | null> {
  const handle = normalizeSigmaHandle(raw);
  if (!handle) return null;
  const user = await prisma.user.findFirst({
    where: { username: { equals: handle, mode: "insensitive" } },
    select: { id: true, username: true, displayName: true, avatarUrl: true },
  });
  if (!user) return null;
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    evmAddress: await embeddedEvmAddress(user.id),
  };
}

export interface WhitelistEntryVM {
  id: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  evmAddress: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  addedBy: { username: string } | null;
}

const ENTRY_INCLUDE = {
  user: { select: { username: true, displayName: true, avatarUrl: true } },
  addedBy: { select: { username: true } },
} as const;

type EntryRow = Prisma.PerpsBuilderWhitelistGetPayload<{ include: typeof ENTRY_INCLUDE }>;

function toVM(r: EntryRow): WhitelistEntryVM {
  return {
    id: r.id,
    userId: r.userId,
    // The live handle (the user may have renamed since).
    username: r.user?.username ?? r.username,
    displayName: r.user?.displayName ?? null,
    avatarUrl: r.user?.avatarUrl ?? null,
    evmAddress: r.evmAddress,
    active: r.active,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    addedBy: r.addedBy ? { username: r.addedBy.username } : null,
  };
}

/** Every entry, active first, newest first. Refreshes the address snapshot
 *  where a wallet row now exists (or changed); a failed refresh is skipped. */
export async function listWhitelist(): Promise<WhitelistEntryVM[]> {
  const rows = await guard((t) =>
    t.findMany({ orderBy: [{ active: "desc" }, { createdAt: "desc" }], include: ENTRY_INCLUDE, take: 500 })
  );
  if (rows.length === 0) return [];
  const wallets = await prisma.wallet.findMany({
    where: { userId: { in: rows.map((r) => r.userId) }, chainType: "EVM", provider: "PRIVY_EMBEDDED" },
    select: { userId: true, address: true, isPrimary: true, updatedAt: true },
    orderBy: [{ isPrimary: "desc" }, { updatedAt: "desc" }],
  });
  const current = new Map<string, string>();
  for (const w of wallets) if (!current.has(w.userId)) current.set(w.userId, w.address.toLowerCase());
  const out: WhitelistEntryVM[] = [];
  for (const r of rows) {
    const live = current.get(r.userId) ?? null;
    if (live && live !== r.evmAddress) {
      try {
        await guard((t) => t.update({ where: { id: r.id }, data: { evmAddress: live } }));
        r.evmAddress = live;
      } catch {
        r.evmAddress = live; // shown live; the snapshot catches up next read
      }
    }
    out.push(toVM(r));
  }
  return out;
}

/** Add (or re-activate) the account behind a handle. Null when no account
 *  has that handle. */
export async function addToWhitelist(rawHandle: string, adminId: string): Promise<WhitelistEntryVM | null> {
  const who = await resolveSigmaHandle(rawHandle);
  if (!who) return null;
  const row = await guard((t) =>
    t.upsert({
      where: { userId: who.userId },
      create: {
        userId: who.userId,
        username: who.username,
        evmAddress: who.evmAddress,
        active: true,
        addedById: adminId,
      },
      // addedById stays on the admin who first added the entry; the re-adder
      // is logged below instead.
      update: {
        active: true,
        username: who.username,
        ...(who.evmAddress ? { evmAddress: who.evmAddress } : {}),
      },
      include: ENTRY_INCLUDE,
    })
  );
  console.info("[perps-whitelist] add", { actorId: adminId, entryId: row.id, active: true });
  return toVM(row);
}

/** Revoke (active = false) or re-add (active = true) by entry id. Null when
 *  no such entry. Never deletes. */
export async function setWhitelistActive(
  id: string,
  active: boolean,
  actorId: string
): Promise<WhitelistEntryVM | null> {
  try {
    const row = await guard((t) => t.update({ where: { id }, data: { active }, include: ENTRY_INCLUDE }));
    // Audit line: ids only. addedById is never rewritten here.
    console.info("[perps-whitelist] set-active", { actorId, entryId: row.id, active });
    return toVM(row);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") return null;
    throw e;
  }
}
