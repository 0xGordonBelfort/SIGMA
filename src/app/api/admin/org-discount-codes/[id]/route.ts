// PATCH + DELETE for a single discount code (admin only). PATCH covers every
// editable field — including flipping `active` so codes can be paused without
// deleting their redemption history, which is what DELETE wipes.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";
import { findDiscountCodeIdByText, updateDiscountCode } from "@/lib/discounts";

const PatchSchema = z
  .object({
    // Renaming a live code invalidates any link already handed out, so the UI
    // should warn — the API allows it because the founder sometimes has to.
    code: z.string().min(2).max(40).optional(),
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
    // Changing kind must arrive with the new kind's amount in the same
    // request; otherwise the row would land in a state that discounts nothing.
    if (v.kind === "PERCENT" && v.percentOff === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["percentOff"],
        message: "percentOff is required when switching a code to PERCENT",
      });
    }
    if (v.kind === "FIXED" && !v.amountOffCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountOffCents"],
        message: "amountOffCents is required when switching a code to FIXED",
      });
    }
  });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof PatchSchema>;
  try {
    data = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Same normalize + case-insensitive duplicate rule as create, since the DB
  // unique index is case-SENSITIVE and can't enforce it for us.
  let normalized: string | undefined;
  if (data.code !== undefined) {
    normalized = data.code.trim().toUpperCase();
    const clash = await findDiscountCodeIdByText(normalized);
    if (clash && clash.id !== id) {
      return NextResponse.json(
        { error: "CODE_ALREADY_EXISTS" },
        { status: 409 }
      );
    }
  }

  const result = await updateDiscountCode(id, {
    ...(normalized !== undefined ? { code: normalized } : {}),
    ...(data.kind !== undefined ? { kind: data.kind } : {}),
    ...(data.percentOff !== undefined ? { percentOff: data.percentOff } : {}),
    ...(data.amountOffCents !== undefined
      ? { amountOffCents: data.amountOffCents }
      : {}),
    ...(data.label !== undefined ? { label: data.label } : {}),
    ...(data.active !== undefined ? { active: data.active } : {}),
    ...(data.maxRedemptions !== undefined
      ? { maxRedemptions: data.maxRedemptions }
      : {}),
    ...(data.maxPerUser !== undefined ? { maxPerUser: data.maxPerUser } : {}),
    ...(data.expiresAt !== undefined
      ? { expiresAt: data.expiresAt ? new Date(data.expiresAt) : null }
      : {}),
    ...(data.note !== undefined ? { note: data.note } : {}),
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.error === "NOT_FOUND" ? 404 : 503 }
    );
  }
  return NextResponse.json({
    code: result.code,
    provisioned: result.provisioned,
  });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  // deleteMany, not delete: it returns a count instead of the deleted row, so
  // it never has to SELECT the columns the pending migration adds. Also stays
  // idempotent for a double-click.
  await prisma.orgDiscountCode.deleteMany({ where: { id } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
