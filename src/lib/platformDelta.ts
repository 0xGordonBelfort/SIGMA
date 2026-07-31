// Platform-issued Δ badges — the founder hands a Δ to a @handle with NO
// Organization, NO OrganizationMember and NO payment.
//
// Two slots exist, capped by `slot @unique` on PlatformDeltaBadge:
//   PLATFORM_SIGMA — Sigma's own Δ. badgeUrl null → the built-in green
//                    rounded-square Σ mark (components/ui/SigmaBadge).
//   SECOND_COMPANY — one partner company, normally with an uploaded graphic.
//
// Deliberately NOT built on OrgWhitelistEntry: that table's userId is
// @unique (one row per user, so it cannot hold both slots) and a row there
// already means "free $99 org checkout" (src/lib/org-billing.ts
// isUserOrgWhitelisted) plus "can post bounties" (src/lib/bagwork/
// entitlement.ts) — reusing it would hand every Δ grantee a free org
// subscription.
//
// The tables ARE migrated — PlatformDeltaBadge and PlatformDeltaGrant were
// applied by the founder on 2026-07-31, so getPlatformDeltaState() now
// answers provisioned:true.
//
// The defensive layer below STAYS regardless. It is not scaffolding for an
// unmigrated table; badges render beside every username, so a P2021/P2022/
// P1014 from a future schema change must degrade to "not provisioned"
// rather than throw into a render path. Reads fall back, writes raise a
// typed NOT_PROVISIONED the admin routes turn into a 503, and the 60s
// breaker below expires rather than latching — which is exactly why the
// app picked the tables up within a minute of the migration, with no
// redeploy.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type PlatformDeltaSlotKey = "PLATFORM_SIGMA" | "SECOND_COMPANY";

export interface PlatformDeltaBadgeVM {
  id: string;
  slot: PlatformDeltaSlotKey;
  label: string;
  badgeUrl: string | null;
  grantCount: number;
}

export interface PlatformDeltaGrantVM {
  id: string;
  badgeId: string;
  slot: PlatformDeltaSlotKey;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

export interface PlatformDeltaState {
  provisioned: boolean;
  badges: PlatformDeltaBadgeVM[];
  grants: PlatformDeltaGrantVM[];
}

/** Fallback label for the PLATFORM_SIGMA slot. */
export const DEFAULT_PLATFORM_DELTA_LABEL = "Sigma";
/** Fallback label for the second slot until the founder names the company. */
export const DEFAULT_SECOND_COMPANY_LABEL = "Partner";

/**
 * Slot order the admin UI renders in. Declared here rather than derived from
 * the rows so BOTH sections show up before either badge row exists — a
 * missing row is a gap the UI fills with a default, not a hidden section.
 */
export const PLATFORM_DELTA_SLOTS: readonly PlatformDeltaSlotKey[] = [
  "PLATFORM_SIGMA",
  "SECOND_COMPANY",
];

export function defaultLabelForSlot(slot: PlatformDeltaSlotKey): string {
  return slot === "PLATFORM_SIGMA"
    ? DEFAULT_PLATFORM_DELTA_LABEL
    : DEFAULT_SECOND_COMPANY_LABEL;
}

export type PlatformDeltaErrorCode =
  | "NOT_PROVISIONED"
  | "USER_NOT_FOUND"
  | "ALREADY_GRANTED";

/** Typed failure so the routes map to a status without string-matching. */
export class PlatformDeltaError extends Error {
  readonly code: PlatformDeltaErrorCode;
  constructor(code: PlatformDeltaErrorCode) {
    super(code);
    this.name = "PlatformDeltaError";
    this.code = code;
  }
}

// ── Missing-table tolerance ───────────────────────────────────────────────

/**
 * P2021 = table missing, P2022 = column missing, P1014 = the underlying
 * table for a model is gone. All three mean "the migration hasn't been
 * applied", which is the expected state right now — anything else is a real
 * database fault and must keep bubbling up.
 */
function isNotProvisionedError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === "P2021" || err.code === "P2022" || err.code === "P1014")
  );
}

// Circuit breaker. getPlatformDeltasForUsers runs on essentially every page
// (badges render beside every username), and until the migration lands every
// call costs a round-trip plus a thrown exception. Remember the failure for a
// short window — but let it EXPIRE, so the badges light up on their own within
// a minute of the founder applying the migration, with no redeploy.
const NOT_PROVISIONED_TTL_MS = 60_000;
let notProvisionedUntil = 0;

function skipRead(): boolean {
  return Date.now() < notProvisionedUntil;
}

function markNotProvisioned(): void {
  notProvisionedUntil = Date.now() + NOT_PROVISIONED_TTL_MS;
}

const badgeSelect = {
  id: true,
  slot: true,
  label: true,
  badgeUrl: true,
  _count: { select: { grants: true } },
} satisfies Prisma.PlatformDeltaBadgeSelect;

type BadgeRow = Prisma.PlatformDeltaBadgeGetPayload<{ select: typeof badgeSelect }>;

function toBadgeVM(row: BadgeRow): PlatformDeltaBadgeVM {
  return {
    id: row.id,
    slot: row.slot,
    label: row.label,
    badgeUrl: row.badgeUrl,
    grantCount: row._count.grants,
  };
}

/**
 * An empty string would render as <Image src=""> and a broken tile, so it is
 * normalized back to null — null is meaningful here ("use the built-in green
 * Σ mark"), not merely absent.
 */
function normalizeBadgeUrl(url: string | null | undefined): string | null {
  if (url === null || url === undefined) return null;
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// ── Reads ─────────────────────────────────────────────────────────────────

/**
 * Everything the admin surface needs in one shot. `provisioned: false` means
 * the tables are missing; `badges` then omits every slot, and the UI renders
 * each slot in PLATFORM_DELTA_SLOTS from defaultLabelForSlot instead. A slot
 * with no row is also legal while provisioned — grantPlatformDelta creates
 * the row on demand, so the founder never has to "create the badge" first.
 */
export async function getPlatformDeltaState(): Promise<PlatformDeltaState> {
  if (skipRead()) return { provisioned: false, badges: [], grants: [] };

  try {
    const [badges, grants] = await Promise.all([
      prisma.platformDeltaBadge.findMany({
        // Enum order = declaration order in Postgres: PLATFORM_SIGMA first.
        orderBy: { slot: "asc" },
        select: badgeSelect,
      }),
      prisma.platformDeltaGrant.findMany({
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          badgeId: true,
          userId: true,
          username: true,
          createdAt: true,
          badge: { select: { slot: true } },
          user: { select: { username: true, displayName: true, avatarUrl: true } },
        },
      }),
    ]);

    return {
      provisioned: true,
      badges: badges.map(toBadgeVM),
      grants: grants.map((g) => ({
        id: g.id,
        badgeId: g.badgeId,
        slot: g.badge.slot,
        userId: g.userId,
        // Prefer the live handle over the denormalized copy so a rename
        // shows up in the admin list immediately.
        username: g.user.username ?? g.username,
        displayName: g.user.displayName,
        avatarUrl: g.user.avatarUrl,
        createdAt: g.createdAt.toISOString(),
      })),
    };
  } catch (err) {
    if (isNotProvisionedError(err)) {
      markNotProvisioned();
      return { provisioned: false, badges: [], grants: [] };
    }
    throw err;
  }
}

/**
 * Batched badge source for src/lib/badges.ts — one query for every user on
 * the page, never a per-user loop. Missing tables yield an empty map, which
 * simply renders no Δ.
 */
export async function getPlatformDeltasForUsers(
  userIds: string[]
): Promise<Map<string, { slot: PlatformDeltaSlotKey; label: string; badgeUrl: string | null }[]>> {
  const map = new Map<
    string,
    { slot: PlatformDeltaSlotKey; label: string; badgeUrl: string | null }[]
  >();
  if (userIds.length === 0 || skipRead()) return map;

  try {
    const grants = await prisma.platformDeltaGrant.findMany({
      where: { userId: { in: userIds } },
      // Stable order so a user holding both slots never sees them swap
      // position between renders.
      orderBy: [{ badge: { slot: "asc" } }, { createdAt: "asc" }],
      select: {
        userId: true,
        badge: { select: { slot: true, label: true, badgeUrl: true } },
      },
    });

    for (const g of grants) {
      const arr = map.get(g.userId) ?? [];
      arr.push({
        slot: g.badge.slot,
        label: g.badge.label,
        badgeUrl: g.badge.badgeUrl,
      });
      map.set(g.userId, arr);
    }
    return map;
  } catch (err) {
    if (isNotProvisionedError(err)) {
      markNotProvisioned();
      return map;
    }
    throw err;
  }
}

// ── Writes ────────────────────────────────────────────────────────────────
//
// Writes deliberately skip the circuit breaker: they are rare and
// founder-initiated, and a cached negative would reject the first grant made
// right after the migration lands.

/**
 * Create or rename a slot's badge. `badgeUrl: undefined` leaves the stored
 * graphic alone; an explicit null clears it back to the built-in green mark.
 */
export async function upsertPlatformDeltaBadge(input: {
  slot: PlatformDeltaSlotKey;
  label: string;
  badgeUrl?: string | null;
}): Promise<PlatformDeltaBadgeVM> {
  const label = input.label.trim() || defaultLabelForSlot(input.slot);
  const badgeUrl =
    input.badgeUrl === undefined ? undefined : normalizeBadgeUrl(input.badgeUrl);

  try {
    const row = await prisma.platformDeltaBadge.upsert({
      where: { slot: input.slot },
      update: { label, ...(badgeUrl === undefined ? {} : { badgeUrl }) },
      create: { slot: input.slot, label, badgeUrl: badgeUrl ?? null },
      select: badgeSelect,
    });
    return toBadgeVM(row);
  } catch (err) {
    if (isNotProvisionedError(err)) throw new PlatformDeltaError("NOT_PROVISIONED");
    throw err;
  }
}

/**
 * The badge row is created on demand so granting is a single step for the
 * founder — there is no "define the badge first" ceremony.
 */
async function ensureBadgeRow(slot: PlatformDeltaSlotKey) {
  return prisma.platformDeltaBadge.upsert({
    where: { slot },
    update: {},
    create: { slot, label: defaultLabelForSlot(slot) },
    select: { id: true, slot: true, label: true, badgeUrl: true },
  });
}

/**
 * Grant a slot's Δ to an @handle. Idempotent — re-adding the same handle
 * returns the existing grant rather than erroring, matching the org-whitelist
 * upsert. ALREADY_GRANTED is therefore only raised when two concurrent
 * grants race and one loses the unique constraint.
 */
export async function grantPlatformDelta(input: {
  slot: PlatformDeltaSlotKey;
  username: string;
  grantedById: string;
}): Promise<PlatformDeltaGrantVM> {
  const handle = input.username.replace(/^@/, "").trim();
  if (!handle) throw new PlatformDeltaError("USER_NOT_FOUND");

  // findFirst + insensitive rather than findUnique: handles are stored with
  // their original casing, so a founder typing "@Sigma" must still resolve.
  const target = await prisma.user.findFirst({
    where: { username: { equals: handle, mode: "insensitive" } },
    select: { id: true, username: true, displayName: true, avatarUrl: true },
  });
  if (!target) throw new PlatformDeltaError("USER_NOT_FOUND");

  try {
    const badge = await ensureBadgeRow(input.slot);
    const grant = await prisma.platformDeltaGrant.upsert({
      where: { badgeId_userId: { badgeId: badge.id, userId: target.id } },
      // Refresh the denormalized handle on re-grant, but never rewrite
      // grantedById — the original granter is the audit trail.
      update: { username: target.username },
      create: {
        badgeId: badge.id,
        userId: target.id,
        username: target.username,
        grantedById: input.grantedById,
      },
      select: { id: true, badgeId: true, userId: true, createdAt: true },
    });

    return {
      id: grant.id,
      badgeId: grant.badgeId,
      slot: badge.slot,
      userId: grant.userId,
      username: target.username,
      displayName: target.displayName,
      avatarUrl: target.avatarUrl,
      createdAt: grant.createdAt.toISOString(),
    };
  } catch (err) {
    if (isNotProvisionedError(err)) throw new PlatformDeltaError("NOT_PROVISIONED");
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new PlatformDeltaError("ALREADY_GRANTED");
    }
    throw err;
  }
}

/**
 * Hard delete — the grant row IS the badge, so revoking removes it. Missing
 * row and missing table are both no-ops, mirroring the org-whitelist DELETE.
 */
export async function revokePlatformDelta(grantId: string): Promise<void> {
  await prisma.platformDeltaGrant
    .delete({ where: { id: grantId } })
    .catch(() => {});
}
