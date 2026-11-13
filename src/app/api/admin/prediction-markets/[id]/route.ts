// PATCH + DELETE /api/admin/prediction-markets/[id]
//
// PATCH: edit any of the admin-configurable fields on an existing
//        market. Sends only the fields that changed; everything is
//        optional. Outcomes are edited in-place by id when present
//        (no add / remove via this route — outcome topology
//        changes are out of scope for a market that already has
//        bets against it).
// DELETE: hard-delete the market + child rows (outcomes, snapshots,
//         engagements) via the cascade rules on the schema — REFUSED
//         when any bet or an escrow account exists. Use sparingly —
//         DELETE is for genuine cleanup of test markets. Moderation of a
//         market nobody has bet on and that has no escrow is
//         status: REJECTED (or POST .../reject); a market holding bets
//         or escrow can't be hidden or deleted and is voided / cancelled
//         through the resolution flow instead.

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

  const current = await prisma.predictionMarket.findUnique({
    where: { id },
    select: {
      status: true,
      escrowAddress: true,
      _count: { select: { bets: true } },
    },
  });
  if (!current) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  // ── SETTLEMENT STATES ARE NOT EDITABLE HERE ──
  // A status move into RESOLVED from this form sets no winner and runs no
  // settlement, so claims then refuse forever; a move OUT of PROPOSED /
  // DISPUTED / RESOLVED / CANCELLED reopens a market whose payouts or refunds
  // are already decided. Those go through the oracle / resolve paths. The
  // edit form re-sends the unchanged status on every save, so only an actual
  // CHANGE is checked.
  const SETTLEMENT = ["PROPOSED", "DISPUTED", "RESOLVED", "CANCELLED"];
  if (data.status !== undefined && data.status !== current.status) {
    if (SETTLEMENT.includes(current.status) || data.status === "RESOLVED") {
      return NextResponse.json(
        {
          error: "STATUS_LOCKED",
          message:
            data.status === "RESOLVED"
              ? "Resolve markets through the resolution flow — it records the winner and settles bets."
              : `This market is ${current.status.toLowerCase()}; its status can't be changed from the editor.`,
        },
        { status: 409 }
      );
    }
    // Hiding a market that holds money strands it: REJECTED / SUGGESTED drop
    // it from every feed, the deep link and engagement, while its bets stay
    // OPEN with no refund path and an escrow market's on-chain funds lose
    // their DB surface — the same stranding DELETE refuses.
    const HIDDEN = ["REJECTED", "SUGGESTED"];
    const holdsMoney =
      current._count.bets > 0 || current.escrowAddress != null;
    if (HIDDEN.includes(data.status) && holdsMoney) {
      return NextResponse.json(
        {
          error: "STATUS_LOCKED",
          message:
            "This market has bets or an escrow account, so it can't be hidden. Once it reaches its resolution time, void it through the resolution flow instead.",
        },
        { status: 409 }
      );
    }
  }

  // ── LIVE ODDS AND VOLUME BELONG TO THE ENGINE ONCE ANYONE HAS BET ──
  // The edit form re-sends every outcome's currentPrice / volumeUsdc as they
  // were when the modal opened, which rolled back volume and prices accrued
  // since. With bets on the market those two fields are dropped; labels and
  // team styling still save.
  const engineOwned = current._count.bets > 0;
  if (engineOwned && data.outcomes) {
    data.outcomes = data.outcomes.map((o) => ({
      ...o,
      currentPrice: undefined,
      volumeUsdc: undefined,
    }));
  }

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

    return NextResponse.json({
      ok: true,
      id: updated.id,
      ...(engineOwned ? { engineFieldsIgnored: true } : {}),
    });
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
  // Bets cascade with the market (PredictionBet.market onDelete: Cascade), so
  // deleting a market with stakes erases users' money and the record their
  // claims settle against. Refused — cancel / void it through the resolution
  // flow instead (rejecting is refused too once bets exist).
  const betCount = await prisma.predictionBet.count({ where: { marketId: id } });
  if (betCount > 0) {
    return NextResponse.json(
      {
        error: "HAS_BETS",
        message: `This market has ${betCount} bet${betCount === 1 ? "" : "s"} and can't be deleted. Once it reaches its resolution time, cancel or void it through the resolution flow instead.`,
      },
      { status: 409 }
    );
  }
  // An escrow market is an on-chain account holding (or having held) real
  // funds; its row is the mirror every resolve / claim settles against.
  // Never hard-deleted, bets or not, and never hidden (PATCH and reject both
  // refuse) — it is cancelled / voided through the resolution flow.
  const escrow = await prisma.predictionMarket.findUnique({
    where: { id },
    select: { escrowAddress: true },
  });
  if (escrow?.escrowAddress) {
    return NextResponse.json(
      {
        error: "ESCROW_MARKET",
        message: "This market is backed by an on-chain escrow and can't be deleted. Once it reaches its resolution time, cancel or void it through the resolution flow instead.",
      },
      { status: 409 }
    );
  }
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
