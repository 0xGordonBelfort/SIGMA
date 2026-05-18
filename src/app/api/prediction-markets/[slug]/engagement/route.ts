// POST /api/prediction-markets/[slug]/engagement
//
// One endpoint, six engagement kinds — the body's `kind` field
// dispatches HEART / REPLY / REPOST / QUOTE / BOOKMARK / SHARE.
// Each call writes a `MarketEngagement` row + atomically bumps
// the matching cached counter on `PredictionMarket` so the cue
// card / pinned card / modal can render up-to-date counts
// without recomputing.
//
// Toggle vs action kinds:
//   • HEART / REPOST / BOOKMARK are toggleable — at most one
//     row per (user, market, kind). POST either flips presence:
//       no row → insert + increment + active: true
//       row exists → delete + decrement + active: false
//   • REPLY / QUOTE / SHARE are action kinds — every POST
//     creates a fresh row and increments the counter.
//
// Diamond grants:
//   No separate write — points are computed from existing
//   engagement rows by computePointsForUser() in src/lib/points.ts
//   (same pattern the timeline uses for Post / Like / Repost).
//   The engagement row itself IS the diamond grant; reading the
//   user's balance reflects it on the next query.
//
// Realtime:
//   Broadcasts an `engagement:updated` event to the
//   `prediction-market:${slug}` channel so any client viewing
//   the market (rail pinned card, expanded modal, future cue
//   card subscribers) can refresh counts in <1s — same pattern
//   the bet route uses for `bet:created`.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { supabaseAdmin } from "@/lib/supabase/server";

const TOGGLE_KINDS = new Set(["HEART", "REPOST", "BOOKMARK"]);
const ACTION_KINDS = new Set(["REPLY", "QUOTE", "SHARE"]);
const ALL_KINDS = new Set([...TOGGLE_KINDS, ...ACTION_KINDS]);

const CAPTION_MAX = 280;

// Maps each kind to its counter column on PredictionMarket. QUOTE
// shares the `repostCount` bucket — timeline convention is that a
// quote IS a repost with commentary, so the public "reposts of
// this market" count reads as expected without a separate
// `quoteCount` column. The MarketEngagement.kind enum still keeps
// HEART / REPLY / REPOST / QUOTE / BOOKMARK / SHARE distinct so
// per-kind points scoring (which weights QUOTE higher than REPOST)
// stays accurate inside computePointsForUser.
const COUNTER_COLUMN: Record<string, string> = {
  HEART: "heartCount",
  REPLY: "replyCount",
  REPOST: "repostCount",
  QUOTE: "repostCount",
  BOOKMARK: "bookmarkCount",
  SHARE: "shareCount",
};

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }
  const body = (raw ?? {}) as Record<string, unknown>;

  const kind = typeof body.kind === "string" ? body.kind.toUpperCase() : "";
  if (!ALL_KINDS.has(kind)) {
    return NextResponse.json(
      {
        error: "VALIDATION",
        message: `kind must be one of: ${[...ALL_KINDS].join(", ")}`,
      },
      { status: 400 }
    );
  }

  const captionRaw = typeof body.caption === "string" ? body.caption : null;
  const caption =
    captionRaw !== null ? captionRaw.trim().slice(0, CAPTION_MAX) : null;
  // Caption only meaningful for REPLY / QUOTE; ignored otherwise.
  const captionForRow = kind === "REPLY" || kind === "QUOTE" ? caption : null;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const market = await tx.predictionMarket.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (!market) {
        return { kind: "error" as const, code: "MARKET_NOT_FOUND" };
      }

      let active = true;
      let engagementId: string | null = null;

      if (TOGGLE_KINDS.has(kind)) {
        const existing = await tx.marketEngagement.findFirst({
          where: { marketId: market.id, userId: user.id, kind: kind as never },
          select: { id: true },
        });
        if (existing) {
          await tx.marketEngagement.delete({ where: { id: existing.id } });
          active = false;
        } else {
          const created = await tx.marketEngagement.create({
            data: {
              marketId: market.id,
              userId: user.id,
              kind: kind as never,
              caption: null,
            },
            select: { id: true },
          });
          engagementId = created.id;
          active = true;
        }
      } else {
        // Action kind — always create a fresh row.
        const created = await tx.marketEngagement.create({
          data: {
            marketId: market.id,
            userId: user.id,
            kind: kind as never,
            caption: captionForRow,
          },
          select: { id: true },
        });
        engagementId = created.id;
        active = true;
      }

      // Atomically bump the matching counter on the market row.
      const column = COUNTER_COLUMN[kind];
      const delta = active ? 1 : -1;
      const updateData: Prisma.PredictionMarketUpdateInput = {
        [column]: { increment: delta },
      };
      const updated = await tx.predictionMarket.update({
        where: { id: market.id },
        data: updateData,
        select: {
          heartCount: true,
          replyCount: true,
          repostCount: true,
          bookmarkCount: true,
          shareCount: true,
        },
      });

      return {
        kind: "ok" as const,
        active,
        engagementId,
        counts: updated,
      };
    });

    if (result.kind === "error") {
      return NextResponse.json(
        { error: result.code },
        { status: result.code === "MARKET_NOT_FOUND" ? 404 : 500 }
      );
    }

    // Realtime — push the new counts so any subscribed clients
    // re-render in <1s. Same channel + best-effort pattern the
    // bet route uses; failure does not fail the engagement.
    await supabaseAdmin
      .channel(`prediction-market:${slug}`)
      .send({
        type: "broadcast",
        event: "engagement:updated",
        payload: {
          slug,
          kind,
          active: result.active,
          counts: result.counts,
          actor: {
            userId: user.id,
            username: user.username,
            avatarUrl: user.avatarUrl ?? null,
          },
        },
      })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      kind,
      active: result.active,
      engagementId: result.engagementId,
      counts: result.counts,
    });
  } catch (err) {
    console.error(
      "[prediction-markets/engagement] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to record engagement." },
      { status: 500 }
    );
  }
}

// GET — returns the current user's engagement state on the market
// (which toggle kinds are active) plus the public counts. The UI
// uses this to render active-state styling on cold-load before
// any POST has happened. Returns empty active set for anonymous.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  const market = await prisma.predictionMarket.findUnique({
    where: { slug },
    select: {
      id: true,
      heartCount: true,
      replyCount: true,
      repostCount: true,
      bookmarkCount: true,
      shareCount: true,
    },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  let userId: string | null = null;
  try {
    const user = await requireUser();
    userId = user.id;
  } catch {
    // Anonymous viewer — return counts only.
  }

  const activeKinds: string[] = [];
  if (userId) {
    const rows = await prisma.marketEngagement.findMany({
      where: {
        marketId: market.id,
        userId,
        kind: { in: ["HEART", "REPOST", "BOOKMARK"] as never[] },
      },
      select: { kind: true },
      distinct: ["kind"],
    });
    for (const r of rows) activeKinds.push(r.kind);
  }

  return NextResponse.json({
    ok: true,
    counts: {
      heartCount: market.heartCount,
      replyCount: market.replyCount,
      repostCount: market.repostCount,
      bookmarkCount: market.bookmarkCount,
      shareCount: market.shareCount,
    },
    activeKinds,
  });
}
