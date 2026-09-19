// PATCH + DELETE /api/admin/prediction-markets/[id]
//
// PATCH: edit any of the admin-configurable fields on an existing
//        market. Sends only the fields that changed; everything is
//        optional. Outcomes are edited in-place by id when present
//        (no add / remove via this route — outcome topology
//        changes are out of scope for a market that already has
//        bets against it).
// DELETE: hard-delete the market + all child rows (outcomes, bets,
//         snapshots, engagements) via the cascade rules on the
//         schema. Use sparingly — admin should prefer
//         status: REJECTED for moderation, DELETE for genuine
//         cleanup of test markets.

import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const OutcomeEditSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(120).optional(),
  currentPrice: z.number().min(0.01).max(0.99).optional(),
  volumeUsdc: z.number().min(0).max(1_000_000_000).optional(),
  sportsTeamName: z.string().max(120).nullable().optional(),
  sportsTeamLogoUrl: z.string().max(2000).nullable().optional(),
  sportsTeamColorHex: z.string().max(20).nullable().optional(),
});

const PatchSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9-]+$/, "slug must be lowercase a-z, 0-9, dash")
    .optional(),
  question: z.string().min(1).max(280).optional(),
  description: z.string().max(2000).optional(),
  imageUrl: z.string().max(2000).nullable().optional(),
  category: z
    .enum([
      "POLITICS",
      "CRYPTO",
      "SPORTS",
      "ENTERTAINMENT",
      "TECH",
      "CULTURE",
      "FINANCE",
      "GENERAL",
    ])
    .optional(),
  marketType: z
    .enum(["BINARY", "MULTI_OUTCOME", "CRYPTO_MICRO", "SPORTS"])
    .optional(),
  status: z
    .enum(["SUGGESTED", "OPEN", "CLOSED", "RESOLVED", "REJECTED"])
    .optional(),
  closesAt: z.string().datetime().optional(),
  resolvesAt: z.string().datetime().optional(),
  liquidityUsdc: z.number().min(0).max(1_000_000_000).nullable().optional(),
  diamondRewardBase: z.number().int().min(0).max(10_000).optional(),
  diamondRewardPerDollar: z.number().min(0).max(100).optional(),
  outcomes: z.array(OutcomeEditSchema).max(20).optional(),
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

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;

  // Slug uniqueness — friendly error rather than a 500.
  if (data.slug) {
    const dupe = await prisma.predictionMarket.findFirst({
      where: { slug: data.slug, NOT: { id } },
      select: { id: true },
    });
    if (dupe) {
      return NextResponse.json(
        {
          error: "SLUG_TAKEN",
          message: "Another market already uses that slug.",
        },
        { status: 409 }
      );
    }
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const marketUpdate: Prisma.PredictionMarketUpdateInput = {};
      if (data.slug !== undefined) marketUpdate.slug = data.slug;
      if (data.question !== undefined) marketUpdate.question = data.question;
      if (data.description !== undefined)
        marketUpdate.description = data.description;
      if (data.imageUrl !== undefined) marketUpdate.imageUrl = data.imageUrl;
      if (data.category !== undefined) marketUpdate.category = data.category;
      if (data.marketType !== undefined)
        marketUpdate.marketType = data.marketType;
      if (data.status !== undefined) marketUpdate.status = data.status;
      if (data.closesAt !== undefined)
        marketUpdate.closesAt = new Date(data.closesAt);
      if (data.resolvesAt !== undefined)
        marketUpdate.resolvesAt = new Date(data.resolvesAt);
      if (data.liquidityUsdc !== undefined) {
        marketUpdate.liquidityUsdc =
          data.liquidityUsdc != null
            ? new Prisma.Decimal(data.liquidityUsdc)
            : null;
      }
      if (data.diamondRewardBase !== undefined)
        marketUpdate.diamondRewardBase = data.diamondRewardBase;
      if (data.diamondRewardPerDollar !== undefined) {
        marketUpdate.diamondRewardPerDollar = new Prisma.Decimal(
          data.diamondRewardPerDollar
        );
      }

      const market = await tx.predictionMarket.update({
        where: { id },
        data: marketUpdate,
        select: { id: true, slug: true, marketNumber: true },
      });

      // Per-outcome edits — only fields that were passed update.
      if (data.outcomes) {
        for (const o of data.outcomes) {
          const outcomeUpdate: Prisma.PredictionOutcomeUpdateManyMutationInput =
            {};
          if (o.label !== undefined) outcomeUpdate.label = o.label;
          if (o.currentPrice !== undefined) {
            outcomeUpdate.currentPrice = new Prisma.Decimal(o.currentPrice);
          }
          if (o.volumeUsdc !== undefined) {
            outcomeUpdate.volumeUsdc = new Prisma.Decimal(o.volumeUsdc);
          }
          if (o.sportsTeamName !== undefined)
            outcomeUpdate.sportsTeamName = o.sportsTeamName;
          if (o.sportsTeamLogoUrl !== undefined)
            outcomeUpdate.sportsTeamLogoUrl = o.sportsTeamLogoUrl;
          if (o.sportsTeamColorHex !== undefined)
            outcomeUpdate.sportsTeamColorHex = o.sportsTeamColorHex;
          // Scope the write to THIS market. Outcome ids are globally unique
          // cuids and OutcomeEditSchema only checks that id is a non-empty
          // string, so `where: { id }` alone would resolve — and silently
          // mutate — an outcome belonging to a DIFFERENT market, while the
          // response reported success for this one. updateMany carries the
          // parent predicate; count === 0 means the id is not ours, and the
          // throw aborts the whole transaction so nothing is half-written.
          // Failure direction: an id outside this market now fails the PATCH
          // exactly as a nonexistent id already did (update → P2025 → the 500
          // below), costing the admin a retry instead of corrupting another
          // market's odds.
          const { count } = await tx.predictionOutcome.updateMany({
            where: { id: o.id, marketId: id },
            data: outcomeUpdate,
          });
          if (count === 0) {
            throw new Error(
              `outcome ${o.id} does not belong to market ${id}`
            );
          }
        }
      }

      return market;
    });

    return NextResponse.json({ ok: true, id: updated.id });
  } catch (err) {
    console.error(
      "[admin/prediction-markets PATCH] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to update market." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  try {
    await prisma.predictionMarket.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(
      "[admin/prediction-markets DELETE] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to delete market." },
      { status: 500 }
    );
  }
}
