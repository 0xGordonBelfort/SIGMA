// /api/admin/prediction-markets — admin-gated list + create.
//
// GET: full market listing (any status, any category) with the
//      stats the PredictionMarketManager table renders. Admin-
//      only — anonymous + non-admin sessions get 403.
// POST: create a new market with outcomes + reward config + image
//       URL (already uploaded via /api/upload/prediction-market).
//       Auto-assigns marketNumber via the autoincrement default;
//       creates the parent + child outcomes in one transaction.

import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const OutcomeSchema = z.object({
  label: z.string().min(1).max(120),
  order: z.number().int().min(0).max(50),
  currentPrice: z.number().min(0.01).max(0.99).default(0.5),
  volumeUsdc: z.number().min(0).max(1_000_000_000).default(0),
  sportsTeamName: z.string().max(120).nullable().optional(),
  sportsTeamLogoUrl: z.string().max(2000).nullable().optional(),
  sportsTeamColorHex: z.string().max(20).nullable().optional(),
});

const CreateSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9-]+$/, "slug must be lowercase a-z, 0-9, dash"),
  question: z.string().min(1).max(280),
  description: z.string().max(2000),
  imageUrl: z.string().max(2000).nullable().optional(),
  category: z.enum([
    "POLITICS",
    "CRYPTO",
    "SPORTS",
    "ENTERTAINMENT",
    "TECH",
    "CULTURE",
    "FINANCE",
    "GENERAL",
  ]),
  marketType: z.enum(["BINARY", "MULTI_OUTCOME", "CRYPTO_MICRO", "SPORTS"]),
  status: z
    .enum(["SUGGESTED", "OPEN", "CLOSED", "RESOLVED", "REJECTED"])
    .default("OPEN"),
  closesAt: z.string().datetime(),
  resolvesAt: z.string().datetime(),
  liquidityUsdc: z.number().min(0).max(1_000_000_000).nullable().optional(),
  diamondRewardBase: z.number().int().min(0).max(10_000).default(0),
  diamondRewardPerDollar: z.number().min(0).max(100).default(0),
  outcomes: z.array(OutcomeSchema).min(2).max(20),
});

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const markets = await prisma.predictionMarket.findMany({
    orderBy: [{ marketNumber: "desc" }],
    include: {
      outcomes: { orderBy: { order: "asc" } },
      _count: { select: { bets: true, engagements: true } },
    },
  });
  return NextResponse.json({
    ok: true,
    markets: markets.map((m) => ({
      id: m.id,
      slug: m.slug,
      marketNumber: m.marketNumber,
      question: m.question,
      description: m.description,
      imageUrl: m.imageUrl,
      category: m.category,
      marketType: m.marketType,
      status: m.status,
      closesAt: m.closesAt.toISOString(),
      resolvesAt: m.resolvesAt.toISOString(),
      volumeUsdc: m.volumeUsdc.toString(),
      betCount: m.betCount,
      liquidityUsdc: m.liquidityUsdc ? m.liquidityUsdc.toString() : null,
      diamondRewardBase: m.diamondRewardBase,
      diamondRewardPerDollar: m.diamondRewardPerDollar.toString(),
      heartCount: m.heartCount,
      replyCount: m.replyCount,
      repostCount: m.repostCount,
      bookmarkCount: m.bookmarkCount,
      shareCount: m.shareCount,
      engagementCount: m._count.engagements,
      betCountReal: m._count.bets,
      createdAt: m.createdAt.toISOString(),
      outcomes: m.outcomes.map((o) => ({
        id: o.id,
        label: o.label,
        order: o.order,
        currentPrice: o.currentPrice.toString(),
        volumeUsdc: o.volumeUsdc.toString(),
        sportsTeamName: o.sportsTeamName,
        sportsTeamLogoUrl: o.sportsTeamLogoUrl,
        sportsTeamColorHex: o.sportsTeamColorHex,
      })),
    })),
  });
}

export async function POST(req: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = CreateSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;

  // Slug uniqueness — friendly error rather than a 500.
  const dupe = await prisma.predictionMarket.findUnique({
    where: { slug: data.slug },
    select: { id: true },
  });
  if (dupe) {
    return NextResponse.json(
      { error: "SLUG_TAKEN", message: "A market with that slug already exists." },
      { status: 409 }
    );
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const market = await tx.predictionMarket.create({
        data: {
          slug: data.slug,
          question: data.question,
          description: data.description,
          imageUrl: data.imageUrl ?? null,
          category: data.category,
          marketType: data.marketType,
          status: data.status,
          closesAt: new Date(data.closesAt),
          resolvesAt: new Date(data.resolvesAt),
          liquidityUsdc:
            data.liquidityUsdc != null
              ? new Prisma.Decimal(data.liquidityUsdc)
              : undefined,
          diamondRewardBase: data.diamondRewardBase,
          diamondRewardPerDollar: new Prisma.Decimal(
            data.diamondRewardPerDollar
          ),
          createdById: admin.id,
        },
        select: { id: true, slug: true, marketNumber: true },
      });

      for (const o of data.outcomes) {
        await tx.predictionOutcome.create({
          data: {
            marketId: market.id,
            label: o.label,
            order: o.order,
            currentPrice: new Prisma.Decimal(o.currentPrice),
            volumeUsdc: new Prisma.Decimal(o.volumeUsdc),
            sportsTeamName: o.sportsTeamName ?? null,
            sportsTeamLogoUrl: o.sportsTeamLogoUrl ?? null,
            sportsTeamColorHex: o.sportsTeamColorHex ?? null,
          },
        });
      }

      return market;
    });

    return NextResponse.json({
      ok: true,
      id: created.id,
      slug: created.slug,
      marketNumber: created.marketNumber,
    });
  } catch (err) {
    console.error(
      "[admin/prediction-markets POST] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to create market." },
      { status: 500 }
    );
  }
}
