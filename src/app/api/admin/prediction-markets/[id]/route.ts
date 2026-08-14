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
import { Prisma, type PredictionStatus } from "@prisma/client";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Settled is settled. Once a market reaches one of these, payouts have
// been computed against it (and, for escrow markets, written to chain
// where the Anchor program hard-rejects re-resolution) — so there is no
// honest way to walk it back to OPEN from an admin form.
const TERMINAL_STATUSES: ReadonlySet<PredictionStatus> = new Set([
  "RESOLVED",
  "CANCELLED",
]);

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
  // Keep the admin identity — status transitions get an audit line.
  let admin: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    admin = await requireAdmin();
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

  // ── Status-transition guard ──────────────────────────────────────
  // The body can carry a status and nothing here looked at where the
  // market currently IS, so an admin could flip a RESOLVED market back
  // to OPEN — desyncing the app from settled payouts and, on escrow
  // markets, from on-chain truth the Anchor program will never let us
  // re-write. The edit form posts the WHOLE form on every save, so an
  // unchanged status is a no-op we drop silently; only a real
  // transition is judged here.
  const current = await prisma.predictionMarket.findUnique({
    where: { id },
    select: { status: true, escrowAddress: true },
  });
  if (!current) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Market not found." },
      { status: 404 }
    );
  }
  const statusChange =
    data.status !== undefined && data.status !== current.status
      ? data.status
      : null;
  if (statusChange) {
    // On-chain markets: this column is a MIRROR of the escrow account,
    // maintained by the resolve/settle path. Chain is authoritative, so
    // there is no admin edit of it that isn't a lie — reject every one,
    // in either direction, terminal or not.
    if (current.escrowAddress) {
      return NextResponse.json(
        {
          error: "ONCHAIN_STATUS_READONLY",
          message:
            "This market is escrow-backed — its status mirrors the on-chain account and can't be hand-edited. Settle it through the escrow program instead.",
        },
        { status: 409 }
      );
    }
    if (TERMINAL_STATUSES.has(current.status)) {
      return NextResponse.json(
        {
          error: "TERMINAL_STATUS",
          message: `This market is already ${current.status.toLowerCase()} — a settled market can't be moved back to ${statusChange.toLowerCase()}.`,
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
      // Only a vetted, genuinely-different status reaches the row (see
      // the guard above); a resubmitted identical value writes nothing.
      if (statusChange) marketUpdate.status = statusChange;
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
          const outcomeUpdate: Prisma.PredictionOutcomeUpdateInput = {};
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
          await tx.predictionOutcome.update({
            where: { id: o.id },
            data: outcomeUpdate,
          });
        }
      }

      return market;
    });

    // Audit trail: a hand-moved lifecycle stage is the one edit here
    // that changes what users are told about money, so it leaves a
    // record of who moved it and from where.
    if (statusChange) {
      console.warn(
        `[admin/prediction-markets PATCH] status ${current.status} -> ${statusChange} on market ${id} by admin ${admin.id} (@${admin.username})`
      );
    }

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
