// Discount codes — resolution, money math, the redemption ledger, and the
// founder-facing list/analytics reads. This is the single source of truth for
// percent-vs-fixed arithmetic; src/lib/org-billing.ts keeps only the
// percent-shaped façade its three checkout callers already compile against.
//
// PROVISIONING: the fixed-amount columns (kind, amountOffCents, label,
// maxPerUser) and the DiscountRedemption ledger were MIGRATED on 2026-07-31,
// so `provisioned` and `analyticsProvisioned` both answer true and the
// fixed-amount / label / per-user / analytics controls light up.
//
// The two-tier read below STAYS. It is not dead scaffolding: it is what keeps
// a schema change from ever 500-ing a checkout. Postgres answers a query
// touching an absent column with P2022 (or P2021 for an absent table), so
// every read still selects columns explicitly and retries with the reduced
// set, degrading to an empty result instead of throwing. The worst any future
// pending migration may do here is hide fields that cannot exist yet.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type DiscountKindKey = "PERCENT" | "FIXED";

export interface DiscountCodeVM {
  id: string;
  code: string;
  kind: DiscountKindKey;
  percentOff: number;
  amountOffCents: number | null;
  label: string | null;
  note: string | null;
  active: boolean;
  maxRedemptions: number | null;
  maxPerUser: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  createdAt: string;
}

/** List rows also carry the creator handle the founder table renders. */
export interface AdminDiscountCodeVM extends DiscountCodeVM {
  createdBy: { username: string } | null;
}

export interface DiscountStats {
  redemptions: number;
  totalDiscountCents: number;
  lastRedeemedAt: string | null;
  byChannel: { stripe: number; usdc: number };
}

export type DiscountResolveError =
  | "CODE_NOT_FOUND"
  | "CODE_INACTIVE"
  | "CODE_EXPIRED"
  | "CODE_REDEMPTION_LIMIT"
  | "CODE_USER_LIMIT"
  | "CODE_INVALID_CONFIG";

export type ResolvedDiscount = {
  ok: true;
  id: string;
  code: string;
  kind: DiscountKindKey;
  percentOff: number;
  amountOffCents: number | null;
};

/**
 * True when an error means "the schema this query needs isn't in the DB yet":
 * P2021 table missing, P2022 column missing, P1014 the model's underlying
 * table is gone. Callers use it to degrade instead of 500-ing.
 */
export function isDiscountSchemaMissing(err: unknown): boolean {
  const code =
    err instanceof Prisma.PrismaClientKnownRequestError
      ? err.code
      : (err as { code?: unknown } | null | undefined)?.code;
  return code === "P2021" || code === "P2022" || code === "P1014";
}

// The PRE-UPGRADE column set — everything OrgDiscountCode had before the
// 2026-07-31 migration. All of these are live; so are the four in
// PENDING_COLUMNS below. This set is retained as the retry target: a read
// that trips P2022 falls back to these, which is what stops a future schema
// change from 500-ing checkout. Not dead code, and not a claim that the
// newer columns are missing.
const LEGACY_COLUMNS = {
  id: true,
  code: true,
  percentOff: true,
  active: true,
  maxRedemptions: true,
  redemptionCount: true,
  expiresAt: true,
  note: true,
  createdAt: true,
} satisfies Prisma.OrgDiscountCodeSelect;

// The columns the 2026-07-31 migration added. Live now — kept as a separate
// set so a P2022 can still tell "the upgraded columns" from the base ones and
// retry with LEGACY_COLUMNS alone.
const PENDING_COLUMNS = {
  kind: true,
  amountOffCents: true,
  label: true,
  maxPerUser: true,
} satisfies Prisma.OrgDiscountCodeSelect;

const LEGACY_SELECT = {
  ...LEGACY_COLUMNS,
  createdBy: { select: { username: true } },
} satisfies Prisma.OrgDiscountCodeSelect;

const FULL_SELECT = {
  ...LEGACY_COLUMNS,
  ...PENDING_COLUMNS,
  createdBy: { select: { username: true } },
} satisfies Prisma.OrgDiscountCodeSelect;

/** Either column set, normalized through `normalizeRow` before use. */
interface CodeRow {
  id: string;
  code: string;
  percentOff: number;
  active: boolean;
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: Date | null;
  note: string | null;
  createdAt: Date;
  kind?: DiscountKindKey | null;
  amountOffCents?: number | null;
  label?: string | null;
  maxPerUser?: number | null;
  createdBy?: { username: string } | null;
}

interface NormalizedCode extends CodeRow {
  kind: DiscountKindKey;
  amountOffCents: number | null;
  label: string | null;
  maxPerUser: number | null;
}

/**
 * Fill in the pending columns. A pre-migration row can only ever have been a
 * percent code, which is exactly what the old schema could express.
 */
function normalizeRow(row: CodeRow): NormalizedCode {
  return {
    ...row,
    kind: row.kind === "FIXED" ? "FIXED" : "PERCENT",
    amountOffCents: row.amountOffCents ?? null,
    label: row.label ?? null,
    maxPerUser: row.maxPerUser ?? null,
  };
}

function toAdminVM(row: CodeRow): AdminDiscountCodeVM {
  const r = normalizeRow(row);
  return {
    id: r.id,
    code: r.code,
    kind: r.kind,
    percentOff: r.percentOff,
    amountOffCents: r.amountOffCents,
    label: r.label,
    note: r.note,
    active: r.active,
    maxRedemptions: r.maxRedemptions,
    maxPerUser: r.maxPerUser,
    redemptionCount: r.redemptionCount,
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy ?? null,
  };
}

function codeTextWhere(text: string): Prisma.OrgDiscountCodeWhereInput {
  // Stored as written, compared case-insensitively — the DB unique index is
  // case-SENSITIVE, so matching is application-level on purpose.
  return { code: { equals: text, mode: "insensitive" } };
}

/** Read one code by user-entered text, tolerating the pending columns. */
async function findCodeRow(text: string): Promise<CodeRow | null> {
  const where = codeTextWhere(text);
  try {
    return await prisma.orgDiscountCode.findFirst({ where, select: FULL_SELECT });
  } catch (err) {
    if (!isDiscountSchemaMissing(err)) throw err;
    return await prisma.orgDiscountCode.findFirst({ where, select: LEGACY_SELECT });
  }
}

/**
 * Case-insensitive existence probe used by the admin create/rename paths.
 * Selects only `id` so it is safe pre-migration.
 */
export async function findDiscountCodeIdByText(
  text: string
): Promise<{ id: string } | null> {
  return prisma.orgDiscountCode.findFirst({
    where: codeTextWhere(text),
    select: { id: true },
  });
}

/**
 * Per-user redemption count. Returns null — not 0 — when the ledger table
 * isn't provisioned, so callers can tell "no redemptions" apart from "cannot
 * know" and let the customer through instead of failing a real checkout.
 */
async function countUserRedemptions(
  codeId: string,
  userId: string
): Promise<number | null> {
  try {
    return await prisma.discountRedemption.count({ where: { codeId, userId } });
  } catch (err) {
    if (isDiscountSchemaMissing(err)) return null;
    throw err;
  }
}

/**
 * Resolve a user-entered code: case-insensitive match plus active / expiry /
 * global-cap / per-user-cap / sane-config checks. Supersedes
 * resolveOrgDiscountCode (which now delegates here) and additionally
 * understands FIXED codes. Pass `opts.userId` to enforce maxPerUser.
 */
export async function resolveDiscountCode(
  raw: string | null | undefined,
  opts?: { userId?: string | null }
): Promise<null | { ok: false; error: DiscountResolveError } | ResolvedDiscount> {
  if (!raw || !raw.trim()) return null;
  const found = await findCodeRow(raw.trim());
  if (!found) return { ok: false, error: "CODE_NOT_FOUND" };
  const row = normalizeRow(found);
  if (!row.active) return { ok: false, error: "CODE_INACTIVE" };
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "CODE_EXPIRED" };
  }
  if (
    row.maxRedemptions !== null &&
    row.redemptionCount >= row.maxRedemptions
  ) {
    return { ok: false, error: "CODE_REDEMPTION_LIMIT" };
  }
  // A code that cannot produce any discount must fail loudly. Silently
  // resolving it would charge full price AFTER the redemption was consumed.
  const unusable =
    row.kind === "FIXED"
      ? row.amountOffCents === null || row.amountOffCents <= 0
      : row.percentOff <= 0;
  if (unusable) return { ok: false, error: "CODE_INVALID_CONFIG" };

  if (opts?.userId && row.maxPerUser !== null && row.maxPerUser > 0) {
    const used = await countUserRedemptions(row.id, opts.userId);
    if (used !== null && used >= row.maxPerUser) {
      return { ok: false, error: "CODE_USER_LIMIT" };
    }
  }

  return {
    ok: true,
    id: row.id,
    code: row.code,
    kind: row.kind,
    percentOff: row.percentOff,
    amountOffCents: row.amountOffCents,
  };
}

/**
 * Cents off a subtotal — THE only place percent-vs-fixed math lives. Integer
 * cents in, integer cents out (never float money), clamped to
 * [0, subtotalCents] so a $50-off code on a $9 bill zeroes the bill instead
 * of going negative.
 */
export function computeDiscountCents(
  d: Pick<ResolvedDiscount, "kind" | "percentOff" | "amountOffCents">,
  subtotalCents: number
): number {
  if (!Number.isFinite(subtotalCents) || subtotalCents <= 0) return 0;
  const subtotal = Math.round(subtotalCents);
  if (d.kind === "FIXED") {
    const off = d.amountOffCents ?? 0;
    if (!Number.isFinite(off) || off <= 0) return 0;
    return Math.min(Math.round(off), subtotal);
  }
  const pct = Math.max(0, Math.min(100, d.percentOff));
  if (!pct) return 0;
  return Math.min(Math.round((subtotal * pct) / 100), subtotal);
}

/**
 * Outcome of a ledger append.
 *   "recorded"    — the row exists.
 *   "unavailable" — the DiscountRedemption table isn't provisioned (P2021 /
 *                   P2022 / P1014). Nothing can be written AND nothing can be
 *                   read back, so a reader must degrade rather than conclude
 *                   "no quote was issued".
 *   "failed"      — the table exists and the write still failed. A reader WILL
 *                   see "no row" and be right to read it as "no quote".
 */
export type RedemptionLedgerResult = "recorded" | "unavailable" | "failed";

/**
 * Append to the redemption ledger. Still never throws — the counter must not
 * 500 a checkout — but it now REPORTS what happened, because on the USDC rail
 * this row is the confirm PATCH's only evidence that a quote was issued
 * (orgs/[slug]/checkout/usdc/route.ts, quotedDiscountCents). A caller that has
 * not yet taken any money can refuse to hand out a discount it could not
 * record; the Stripe caller, whose customer already holds a payable session by
 * the time this runs, ignores the result exactly as before.
 */
export async function recordDiscountRedemption(input: {
  codeId: string;
  userId?: string | null;
  orgSlug?: string | null;
  amountOffCents: number;
  channel: "stripe" | "usdc";
}): Promise<RedemptionLedgerResult> {
  try {
    await prisma.discountRedemption.create({
      data: {
        codeId: input.codeId,
        userId: input.userId ?? null,
        orgSlug: input.orgSlug ?? null,
        amountOffCents: Math.max(0, Math.round(input.amountOffCents)),
        channel: input.channel,
      },
    });
    return "recorded";
  } catch (err) {
    console.error(
      "[discounts] redemption ledger write failed:",
      err instanceof Error ? err.message : err
    );
    return isDiscountSchemaMissing(err) ? "unavailable" : "failed";
  }
}

function emptyStats(): DiscountStats {
  return {
    redemptions: 0,
    totalDiscountCents: 0,
    lastRedeemedAt: null,
    byChannel: { stripe: 0, usdc: 0 },
  };
}

/** Zero-filled stats for a set of ids, so UIs never branch on undefined. */
export function fillDiscountStats(
  ids: string[],
  stats: Map<string, DiscountStats>
): Record<string, DiscountStats> {
  const out: Record<string, DiscountStats> = {};
  for (const id of ids) out[id] = stats.get(id) ?? emptyStats();
  return out;
}

/**
 * Per-code ledger stats for many codes in ONE aggregate query (grouped by
 * code + channel), never N+1. Empty map when the ledger isn't provisioned.
 */
export async function getDiscountStats(
  codeIds: string[]
): Promise<Map<string, DiscountStats>> {
  const out = new Map<string, DiscountStats>();
  const ids = Array.from(new Set(codeIds.filter(Boolean)));
  if (!ids.length) return out;

  let rows;
  try {
    rows = await prisma.discountRedemption.groupBy({
      by: ["codeId", "channel"],
      where: { codeId: { in: ids } },
      _count: { _all: true },
      _sum: { amountOffCents: true },
      _max: { createdAt: true },
    });
  } catch (err) {
    if (isDiscountSchemaMissing(err)) return out;
    throw err;
  }

  for (const row of rows) {
    const entry = out.get(row.codeId) ?? emptyStats();
    const n = row._count._all;
    entry.redemptions += n;
    entry.totalDiscountCents += row._sum.amountOffCents ?? 0;
    const last = row._max.createdAt?.toISOString() ?? null;
    // ISO-8601 sorts lexicographically, so a string compare is a date compare.
    if (last && (!entry.lastRedeemedAt || last > entry.lastRedeemedAt)) {
      entry.lastRedeemedAt = last;
    }
    if (row.channel === "stripe") entry.byChannel.stripe += n;
    else if (row.channel === "usdc") entry.byChannel.usdc += n;
    out.set(row.codeId, entry);
  }
  return out;
}

export interface DiscountLedgerTotals {
  redemptions: number;
  totalDiscountCents: number;
  lastRedeemedAt: string | null;
  byChannel: { stripe: number; usdc: number };
}

/**
 * Ledger-wide totals across every code. Returns null — not zeros — when the
 * DiscountRedemption table isn't provisioned, so the caller can say so
 * instead of reporting a real-looking $0.
 */
export async function getDiscountLedgerTotals(): Promise<DiscountLedgerTotals | null> {
  let rows;
  try {
    rows = await prisma.discountRedemption.groupBy({
      by: ["channel"],
      _count: { _all: true },
      _sum: { amountOffCents: true },
      _max: { createdAt: true },
    });
  } catch (err) {
    if (isDiscountSchemaMissing(err)) return null;
    throw err;
  }

  const totals: DiscountLedgerTotals = {
    redemptions: 0,
    totalDiscountCents: 0,
    lastRedeemedAt: null,
    byChannel: { stripe: 0, usdc: 0 },
  };
  for (const row of rows) {
    const n = row._count._all;
    totals.redemptions += n;
    totals.totalDiscountCents += row._sum.amountOffCents ?? 0;
    const last = row._max.createdAt?.toISOString() ?? null;
    if (last && (!totals.lastRedeemedAt || last > totals.lastRedeemedAt)) {
      totals.lastRedeemedAt = last;
    }
    if (row.channel === "stripe") totals.byChannel.stripe += n;
    else if (row.channel === "usdc") totals.byChannel.usdc += n;
  }
  return totals;
}

export interface DiscountCodeFilter {
  /** Matches code OR label OR note, case-insensitively. */
  q?: string | null;
  active?: boolean | null;
  kind?: DiscountKindKey | null;
}

export interface DiscountCodeList {
  /** false = the kind/amountOffCents/label/maxPerUser columns aren't live yet. */
  provisioned: boolean;
  codes: AdminDiscountCodeVM[];
}

/** Founder list read, newest first, with search + active/kind filters. */
export async function listDiscountCodes(
  filter: DiscountCodeFilter = {}
): Promise<DiscountCodeList> {
  const q = filter.q?.trim() || null;
  const activeWhere =
    typeof filter.active === "boolean" ? { active: filter.active } : {};

  try {
    const where: Prisma.OrgDiscountCodeWhereInput = {
      ...activeWhere,
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: "insensitive" as const } },
              { label: { contains: q, mode: "insensitive" as const } },
              { note: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const rows = await prisma.orgDiscountCode.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: FULL_SELECT,
    });
    return { provisioned: true, codes: rows.map(toAdminVM) };
  } catch (err) {
    if (!isDiscountSchemaMissing(err)) throw err;
    // Pre-migration: there is no kind or label column to filter on, and every
    // stored code is a percent code — so a FIXED filter matches nothing.
    if (filter.kind === "FIXED") return { provisioned: false, codes: [] };
    const rows = await prisma.orgDiscountCode.findMany({
      where: {
        ...activeWhere,
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: "insensitive" as const } },
                { note: { contains: q, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      select: LEGACY_SELECT,
    });
    return { provisioned: false, codes: rows.map(toAdminVM) };
  }
}

export type DiscountWriteResult =
  | { ok: true; provisioned: boolean; code: AdminDiscountCodeVM }
  | { ok: false; error: "NOT_PROVISIONED" | "NOT_FOUND" };

export interface DiscountCodeInput {
  code: string;
  kind: DiscountKindKey;
  percentOff: number;
  amountOffCents: number | null;
  label: string | null;
  note: string | null;
  active: boolean;
  maxRedemptions: number | null;
  maxPerUser: number | null;
  expiresAt: Date | null;
  createdById: string;
}

/** True when the write needs a column the DB may not have yet. */
function needsPendingColumns(input: {
  kind?: DiscountKindKey;
  amountOffCents?: number | null;
  label?: string | null;
  maxPerUser?: number | null;
}): boolean {
  return (
    input.kind === "FIXED" ||
    (input.amountOffCents ?? null) !== null ||
    (input.label ?? null) !== null ||
    (input.maxPerUser ?? null) !== null
  );
}

export async function createDiscountCode(
  input: DiscountCodeInput
): Promise<DiscountWriteResult> {
  const legacyData = {
    code: input.code,
    // A FIXED code carries no percent — 0 keeps the column honest so nothing
    // downstream can read a stale percentage off a flat-amount code.
    percentOff: input.kind === "FIXED" ? 0 : input.percentOff,
    active: input.active,
    maxRedemptions: input.maxRedemptions,
    expiresAt: input.expiresAt,
    note: input.note,
    createdById: input.createdById,
  };
  try {
    const row = await prisma.orgDiscountCode.create({
      data: {
        ...legacyData,
        kind: input.kind,
        amountOffCents: input.kind === "FIXED" ? input.amountOffCents : null,
        label: input.label,
        maxPerUser: input.maxPerUser,
      },
      select: FULL_SELECT,
    });
    return { ok: true, provisioned: true, code: toAdminVM(row) };
  } catch (err) {
    if (!isDiscountSchemaMissing(err)) throw err;
    // Refuse rather than silently dropping the founder's intent: a FIXED
    // amount, a label or a per-user cap cannot be stored pre-migration.
    if (needsPendingColumns(input)) {
      return { ok: false, error: "NOT_PROVISIONED" };
    }
    const row = await prisma.orgDiscountCode.create({
      data: legacyData,
      select: LEGACY_SELECT,
    });
    return { ok: true, provisioned: false, code: toAdminVM(row) };
  }
}

export interface DiscountCodePatch {
  code?: string;
  kind?: DiscountKindKey;
  percentOff?: number;
  amountOffCents?: number | null;
  label?: string | null;
  note?: string | null;
  active?: boolean;
  maxRedemptions?: number | null;
  maxPerUser?: number | null;
  expiresAt?: Date | null;
}

export async function updateDiscountCode(
  id: string,
  patch: DiscountCodePatch
): Promise<DiscountWriteResult> {
  const legacyData: Prisma.OrgDiscountCodeUpdateInput = {
    ...(patch.code !== undefined ? { code: patch.code } : {}),
    ...(patch.active !== undefined ? { active: patch.active } : {}),
    ...(patch.maxRedemptions !== undefined
      ? { maxRedemptions: patch.maxRedemptions }
      : {}),
    ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    // Switching to FIXED zeroes the percent so the two never both read as set.
    ...(patch.percentOff !== undefined
      ? { percentOff: patch.percentOff }
      : patch.kind === "FIXED"
        ? { percentOff: 0 }
        : {}),
  };
  try {
    const row = await prisma.orgDiscountCode.update({
      where: { id },
      data: {
        ...legacyData,
        ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        // Switching back to PERCENT clears the flat amount, same reasoning.
        ...(patch.amountOffCents !== undefined
          ? { amountOffCents: patch.amountOffCents }
          : patch.kind === "PERCENT"
            ? { amountOffCents: null }
            : {}),
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.maxPerUser !== undefined
          ? { maxPerUser: patch.maxPerUser }
          : {}),
      },
      select: FULL_SELECT,
    });
    return { ok: true, provisioned: true, code: toAdminVM(row) };
  } catch (err) {
    if (isRecordNotFound(err)) return { ok: false, error: "NOT_FOUND" };
    if (!isDiscountSchemaMissing(err)) throw err;
    // The failed statement named a missing column in its data or its RETURNING
    // list, so Postgres rejected it whole — nothing was written.
    if (needsPendingColumns(patch)) {
      return { ok: false, error: "NOT_PROVISIONED" };
    }
    try {
      const row = await prisma.orgDiscountCode.update({
        where: { id },
        data: legacyData,
        select: LEGACY_SELECT,
      });
      return { ok: true, provisioned: false, code: toAdminVM(row) };
    } catch (retryErr) {
      if (isRecordNotFound(retryErr)) return { ok: false, error: "NOT_FOUND" };
      throw retryErr;
    }
  }
}

/** P2025 — update/delete targeted a row that isn't there. */
function isRecordNotFound(err: unknown): boolean {
  const code =
    err instanceof Prisma.PrismaClientKnownRequestError
      ? err.code
      : (err as { code?: unknown } | null | undefined)?.code;
  return code === "P2025";
}
