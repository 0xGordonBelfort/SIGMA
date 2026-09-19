// Founder-managed discount codes for the org badge program.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import {
  createDiscountCode,
  fillDiscountStats,
  findDiscountCodeIdByText,
  getDiscountLedgerTotals,
  getDiscountStats,
  isDiscountSchemaMissing,
  listDiscountCodes,
  type DiscountKindKey,
} from "@/lib/discounts";

/**
 * GET /api/admin/org-discount-codes?q=&active=true|false&kind=PERCENT|FIXED
 *
 * Returns the filtered list plus per-code ledger stats and ledger-wide
 * totals. Stats come from ONE batched aggregate, never a query per code.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const params = new URL(req.url).searchParams;
  const q = params.get("q");
  const activeParam = params.get("active");
  const kindParam = params.get("kind");
  const kind: DiscountKindKey | null =
    kindParam === "PERCENT" || kindParam === "FIXED" ? kindParam : null;
  // Anything other than the two literals means "no filter" — a typo in the
  // query string shouldn't silently hide every code.
  const active =
    activeParam === "true" ? true : activeParam === "false" ? false : null;

  try {
    const { provisioned, codes } = await listDiscountCodes({ q, active, kind });
    const [stats, totals] = await Promise.all([
      getDiscountStats(codes.map((c) => c.id)),
      getDiscountLedgerTotals(),
    ]);
    return NextResponse.json({
      codes,
      stats: fillDiscountStats(
        codes.map((c) => c.id),
        stats
      ),
      // provisioned = the FIXED/label/per-user columns are live.
      // analyticsProvisioned = the DiscountRedemption ledger table is live.
      provisioned,
      analyticsProvisioned: totals !== null,
      totals,
    });
  } catch (err) {
    // Belt and braces: listDiscountCodes already degrades to the
    // pre-migration column set, so reaching here means the table itself is
    // unavailable. Say so instead of returning an opaque 500.
    if (isDiscountSchemaMissing(err)) {
      return NextResponse.json({ error: "NOT_PROVISIONED" }, { status: 503 });
    }
    throw err;
  }
}

const CreateSchema = z
  .object({
    code: z.string().min(2).max(40),
    // Absent kind keeps the legacy contract: a percent code.
    kind: z.enum(["PERCENT", "FIXED"]).optional(),
    percentOff: z.number().int().min(1).max(100).optional(),
    amountOffCents: z
      .number()
      .int()
      .min(1)
      .max(10_000_000)
      .nullable()
      .optional(),
    label: z.string().max(80).nullable().optional(),
    active: z.boolean().optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxPerUser: z.number().int().min(1).max(10_000).nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
    note: z.string().max(280).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    // Each kind has exactly one amount field that must be present and usable,
    // so a code can never be created that discounts nothing.
    if ((v.kind ?? "PERCENT") === "PERCENT") {
      if (v.percentOff === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["percentOff"],
          message: "percentOff is required for a PERCENT code",
        });
      }
    } else if (!v.amountOffCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountOffCents"],
        message: "amountOffCents is required for a FIXED code",
      });
    }
  });

export async function POST(req: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof CreateSchema>;
  try {
    data = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Normalize the code text — uppercase for consistency, no leading/
  // trailing whitespace. Lookups will lowercase before comparing so case
  // doesn't matter on the redeemer's side.
  const normalized = data.code.trim().toUpperCase();

  // Reject duplicates (case-insensitive).
  const existing = await findDiscountCodeIdByText(normalized);
  if (existing) {
    return NextResponse.json(
      { error: "CODE_ALREADY_EXISTS" },
      { status: 409 }
    );
  }

  const kind: DiscountKindKey = data.kind ?? "PERCENT";
  const result = await createDiscountCode({
    code: normalized,
    kind,
    percentOff: kind === "PERCENT" ? (data.percentOff ?? 0) : 0,
    amountOffCents: kind === "FIXED" ? (data.amountOffCents ?? null) : null,
    label: data.label ?? null,
    note: data.note ?? null,
    // Explicit `false` creates a PAUSED code — the founder can stage a
    // campaign before it goes live.
    active: data.active ?? true,
    maxRedemptions: data.maxRedemptions ?? null,
    maxPerUser: data.maxPerUser ?? null,
    expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
    createdById: admin.id,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 503 });
  }
  return NextResponse.json({
    code: result.code,
    provisioned: result.provisioned,
  });
}
