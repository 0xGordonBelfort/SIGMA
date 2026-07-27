// PATCH and DELETE for an individual merch item — admin only.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

const PatchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  imageUrl: z.string().url().nullable().optional(),
  priceUsdCents: z.number().int().min(0).max(1_000_000).optional(),
  stripeProductId: z.string().max(120).nullable().optional(),
  active: z.boolean().optional(),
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
  // A non-existent id raised P2025 out of update() and surfaced as an
  // unhandled 500. Answer 404 — the client can distinguish "gone" from
  // "server broke" and stop retrying.
  const existing = await prisma.merchItem.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const item = await prisma.merchItem.update({
    where: { id },
    data,
  });
  return NextResponse.json({ item });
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
  await prisma.merchItem.delete({ where: { id } }).catch(() => {});
  return NextResponse.json({ ok: true });
}
