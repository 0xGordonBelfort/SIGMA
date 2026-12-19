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
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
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

// Per-kind caps, keyed by ACTION rather than net state (an un-heart then
// re-heart consumes two slots) — the timeline convention in rateLimit.ts.
// Reuses SOCIAL_LIMITS so a market heart and a post like share one policy;
// SHARE has no timeline equivalent, so it borrows the repost window.
//
// Load-bearing for the ACTION kinds especially: REPLY / QUOTE / SHARE write
// a fresh row and bump a PUBLIC counter on every POST, with no one-row-per-
// user ceiling to fall back on the way the toggle kinds have. Without this
// gate a scripted loop inflates replyCount / repostCount / shareCount on any
// market card and grows MarketEngagement without bound.
const KIND_LIMITS: Record<string, { max: number; windowMs: number }> = {
  HEART: SOCIAL_LIMITS.like,
  REPLY: SOCIAL_LIMITS.comment,
  REPOST: SOCIAL_LIMITS.repost,
  QUOTE: SOCIAL_LIMITS.postCreate,
  BOOKMARK: SOCIAL_LIMITS.bookmark,
  SHARE: SOCIAL_LIMITS.repost,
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

  const gate = await rateLimit(`market:engagement:${kind}:${user.id}`, KIND_LIMITS[kind]);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const captionRaw = typeof body.caption === "string" ? body.caption : null;
  const caption =
    captionRaw !== null ? captionRaw.trim().slice(0, CAPTION_MAX) : null;
  // Caption only meaningful for REPLY / QUOTE; ignored otherwise.
  const captionForRow = kind === "REPLY" || kind === "QUOTE" ? caption : null;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const market = await tx.predictionMarket.findUnique({
        where: { slug },
        select: { id: true, status: true },
      });
      if (!market) {
        return { kind: "error" as const, code: "MARKET_NOT_FOUND" };
      }
      // A SUGGESTED market is awaiting moderation and a REJECTED one was
      // declined — neither is public, so neither takes (or pays points for)
      // engagement.
      if (market.status === "SUGGESTED" || market.status === "REJECTED") {
        return { kind: "error" as const, code: "MARKET_NOT_PUBLIC" };
      }

      let active = true;
      let engagementId: string | null = null;
      let delta = 1;

      if (TOGGLE_KINDS.has(kind)) {
        // ── ONE TOGGLE AT A TIME PER (market, user, kind) ──
        // MarketEngagement has no unique key on the triple, and at READ
        // COMMITTED two concurrent toggles both saw "nothing to remove" and
        // both inserted: the counter went +2, the next toggle −2, and the
        // duplicate rows paid engagement points twice. A transaction-scoped
        // advisory lock serializes them (xact, not session: the pooler hands
        // the connection on at COMMIT — the callouts route's reasoning).
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mkt-eng:${market.id}:${user.id}:${kind}`}))`;
        // deleteMany, not findFirst+delete — MarketEngagement has no
        // unique (marketId, userId, kind) key, so two concurrent
        // POSTs can both pass a read-then-insert check and leave
        // duplicate rows. Toggling OFF removes EVERY row of the kind
        // and decrements by the true count removed, so a raced
        // double-insert self-heals on the next toggle instead of
        // leaving a permanently-active heart + a drifted counter.
        const removed = await tx.marketEngagement.deleteMany({
          where: { marketId: market.id, userId: user.id, kind: kind as never },
        });
        if (removed.count > 0) {
          active = false;
          delta = -removed.count;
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
          delta = 1;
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
        delta = 1;
      }

      // Atomically bump the matching counter on the market row.
      const column = COUNTER_COLUMN[kind];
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
        {
          status:
            result.code === "MARKET_NOT_FOUND"
              ? 404
              : result.code === "MARKET_NOT_PUBLIC"
                ? 409
                : 500,
        }
      );
    }

    // Realtime — push the new counts so any subscribed clients
    // re-render in <1s. Same channel + best-effort pattern the
    // bet route uses; failure does not fail the engagement.
    // Hold + remove the channel so the singleton admin client doesn't
    // leak a RealtimeChannel per engagement (the auction bid pattern —
    // auctions/[id]/bid/route.ts).
    const ch = supabaseAdmin.channel(`prediction-market:${slug}`);
    try {
      await ch.send({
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
      });
    } catch {
      /* best-effort — never fails the engagement */
    } finally {
      void supabaseAdmin.removeChannel(ch);
    }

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
    // Client-synthesized demo markets — token-attached shapes from
    // launchToPredictionShape (`t-<ticker>-<mint8>`) and the seeded fixtures
    // (`demo-market-*`) — have no PredictionMarket row. Every mounted cue
    // card does one cold-load GET here, so a 404 turns the For You feed into
    // console spam. Zero counts are the honest answer for them.
    if (slug.startsWith("demo-market-") || /^t-[a-z0-9]+-/.test(slug)) {
      return NextResponse.json({
        ok: true,
        counts: {
          heartCount: 0,
          replyCount: 0,
          repostCount: 0,
          bookmarkCount: 0,
          shareCount: 0,
        },
        activeKinds: [],
      });
    }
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
