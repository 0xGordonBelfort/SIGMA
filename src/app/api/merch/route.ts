// Merch catalog. Public GET lists active items for the storefront;
// admin POST creates a new item.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET() {
  const items = await prisma.merchItem.findMany({
    where: { active: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ items });
}

const CreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).nullable().optional(),
  imageUrl: z.string().url().nullable().optional(),
  priceUsdCents: z.number().int().min(0).max(1_000_000),
  stripeProductId: z.string().max(120).nullable().optional(),
  active: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    await requireAdmin();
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
  const item = await prisma.merchItem.create({
    data: {
      name: data.name,
      description: data.description ?? null,
      imageUrl: data.imageUrl ?? null,
      priceUsdCents: data.priceUsdCents,
      stripeProductId: data.stripeProductId ?? null,
      active: data.active ?? true,
    },
  });
  return NextResponse.json({ item });
}
