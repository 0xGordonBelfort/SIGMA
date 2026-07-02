// Founder-managed discount codes for the org badge program.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const codes = await prisma.orgDiscountCode.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      createdBy: { select: { username: true } },
    },
  });
  return NextResponse.json({ codes });
}

const CreateSchema = z.object({
  code: z.string().min(2).max(40),
  percentOff: z.number().int().min(1).max(100),
  active: z.boolean().optional(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  note: z.string().max(280).nullable().optional(),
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
  const existing = await prisma.orgDiscountCode.findFirst({
    where: { code: { equals: normalized, mode: "insensitive" } },
  });
  if (existing) {
    return NextResponse.json(
      { error: "CODE_ALREADY_EXISTS" },
      { status: 409 }
    );
  }

  const row = await prisma.orgDiscountCode.create({
    data: {
      code: normalized,
      percentOff: data.percentOff,
      active: data.active ?? true,
      maxRedemptions: data.maxRedemptions ?? null,
      expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
      note: data.note ?? null,
      createdById: admin.id,
    },
    include: { createdBy: { select: { username: true } } },
  });
  return NextResponse.json({ code: row });
}
