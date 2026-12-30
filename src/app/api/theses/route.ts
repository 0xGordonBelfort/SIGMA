// POST /api/theses: Create Thesis's Post Thesis.
//
// One transaction writes the Post (the thesis text is its body; it is what
// gives the thesis its place in the feed, likes, replies and reposts) and the
// thesis row: a Callout linked to that Post, with the asset, the stance, the
// entry and the target. The Callout is the existing callout store, renamed
// Thesis in the product.
//
// Nothing a figure is made of is taken from the client:
//   - the asset's name, ticker, art and chain come from Sigma's own rows and
//     registries (src/lib/thesis/assets.ts);
//   - a thesis posted from a perps fill re-reads that fill by its order id on
//     the author's own test-network account: average price, direction and
//     the position's leverage (src/lib/thesis/perpsFill.ts);
//   - a thesis posted without a fill takes Entry from the server's own price
//     at posting, or none.
//
// R2: a thesis pays diamonds only when it hits a multiple, never at posting.
// So the row is stored RESOLVED with NO CalloutReward and no cooldown (the
// holder-thesis precedent, [mint]/thesis/route.ts), which also keeps it out
// of the calls leaderboard, the resolve cron and every CALLS_NOT_THESES read.
// The `diamonds` this answers with are the Diamond Points every top-level
// post already earns (points.ts CREATE_POST × the subscriber multiplier),
// which Create Thesis animates. They are not a thesis reward.

import { Prisma } from "@prisma/client";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { fanoutMentions, fanoutNewPost } from "@/lib/notifications";
import { POINTS } from "@/lib/points";
import { PostMedia, isOwnMedia, mediaRows, postTypeOf } from "@/lib/postMedia";
import { feedPostInclude, shapePosts } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { getDiamondMultiplier } from "@/lib/subscriptionPerks";
import { perpAssetFromCoin, resolveThesisAsset } from "@/lib/thesis/assets";
import { MAX_TARGET_USD } from "@/lib/thesis/math";
import { refreshAuthorPositions, verifyPerpsFill } from "@/lib/thesis/perpsFill";
import { thesisTradeRef } from "@/lib/thesis/types";

export const dynamic = "force-dynamic";

const Body = z.object({
  text: z.string().trim().min(1).max(280),
  asset: z.object({
    assetClass: z.enum(["MEME", "STOCK", "PERP", "NFT"]),
    key: z.string().trim().min(1).max(120),
  }),
  stance: z.enum(["LONG", "SHORT"]),
  targetPriceUsd: z.number().positive().max(MAX_TARGET_USD).nullish(),
  // Only an order id: the server re-reads everything else from the venue.
  fill: z
    .object({ venue: z.literal("hl-testnet"), oid: z.number().int().positive() })
    .nullish(),
  // Create Post's, where a position turned the post into a thesis.
  media: PostMedia,
});

function fail(status: number, error: string, detail?: string) {
  return NextResponse.json(detail ? { error, detail } : { error }, { status });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail(401, "UNAUTHORIZED");
  }

  let body: z.infer<typeof Body>;
  {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      return fail(
        400,
        "INVALID_BODY",
        field === "targetPriceUsd"
          ? "Target must be a positive price below $100,000,000."
          : field === "text"
            ? "A thesis is 1 to 280 characters."
            : "Write your thesis, pick an asset and choose Long or Short."
      );
    }
    body = parsed.data;
  }
  if (!isOwnMedia(body.media)) return fail(400, "MEDIA_HOST_NOT_ALLOWED", "Those pictures couldn't be used. Add them again.");

  // The post route's own bucket: a thesis is a post.
  const gate = await rateLimit(`post:create:${user.id}`, SOCIAL_LIMITS.postCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── The asset, and Entry ──
  let asset: Awaited<ReturnType<typeof resolveThesisAsset>>;
  let entryUsd: number | null;
  let leverage: number | null = null;
  let tradeRef: string | null = null;
  if (body.fill) {
    if (body.asset.assetClass !== "PERP") {
      return fail(409, "FILL_ASSET_MISMATCH", "That fill is not on this asset.");
    }
    const fill = await verifyPerpsFill(user.id, body.fill.oid);
    if (!fill.ok) {
      switch (fill.code) {
        case "NO_PERPS_WALLET":
          return fail(422, fill.code, "Sigma has no perps wallet on record for your account yet. Reload and try again.");
        case "FILL_NOT_FOUND":
          return fail(404, fill.code, "That trade was not found on your account.");
        case "FILL_CLOSES_POSITION":
          return fail(409, fill.code, "That trade closed a position, so it has no thesis to post.");
        default:
          return fail(503, fill.code, "The perps venue did not answer. Try again in a moment.");
      }
    }
    if (fill.coin !== body.asset.key) {
      return fail(409, "FILL_ASSET_MISMATCH", "That fill is not on this asset.");
    }
    asset = { ...perpAssetFromCoin(fill.coin), entryUsd: fill.entryUsd, marketCapUsd: null };
    entryUsd = fill.entryUsd;
    leverage = fill.leverage;
    tradeRef = thesisTradeRef(body.fill);
  } else {
    asset = await resolveThesisAsset(body.asset.assetClass, body.asset.key);
    if (!asset) return fail(404, "ASSET_NOT_FOUND", "That asset could not be found.");
    entryUsd = asset.entryUsd;
  }

  // ── The write: the Post and its thesis row, together or not at all ──
  let postId: string;
  try {
    postId = await prisma.$transaction(async (tx) => {
      const post = await tx.post.create({
        data: { authorId: user.id, body: body.text, type: postTypeOf(body.media), media: { create: mediaRows(body.media) } },
        select: { id: true },
      });
      await tx.callout.create({
        data: {
          userId: user.id,
          subjectKind: "TOKEN",
          subjectId: asset.subjectId,
          subjectName: asset.name,
          // The thesis text lives in the post body only, so deleting the
          // post takes it with it.
          quote: null,
          calledAtMarketCapUsd: asset.marketCapUsd ?? 0,
          lastMultipleAwarded: 1,
          status: "RESOLVED",
          resolvedAt: new Date(),
          assetClass: asset.assetClass,
          assetChain: asset.chain,
          assetTicker: asset.ticker,
          assetImageUrl: asset.imageUrl,
          stance: body.stance,
          entryPriceUsd: entryUsd != null ? new Prisma.Decimal(entryUsd.toPrecision(15)) : null,
          targetPriceUsd: body.targetPriceUsd != null ? new Prisma.Decimal(body.targetPriceUsd.toPrecision(15)) : null,
          leverage,
          tradeRef,
          postId: post.id,
        },
        select: { id: true },
      });
      return post.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return fail(409, "TRADE_ALREADY_POSTED", "This trade is already on your timeline.");
    }
    console.error("[theses] write failed:", e instanceof Error ? e.message : e);
    return fail(500, "WRITE_FAILED", "The thesis was not posted. Try again.");
  }

  // ── Bells: @mentions, and followers who opted into this author's posts ──
  const authorId = user.id;
  const text = body.text;
  after(async () => {
    await fanoutMentions({ actorId: authorId, postId, body: text, excludeIds: [] }).catch(() => {});
    await fanoutNewPost({ authorId, postId, isReply: false }).catch(() => {});
  });

  // ── The answer: the shaped post (so the feed can prepend it) and the
  // Diamond Points the post earned. A perp thesis reads its author's
  // positions fresh first, so it is drawn with the position it was posted
  // from, never a cached read from before the trade. ──
  if (asset.assetClass === "PERP") await refreshAuthorPositions(authorId);
  const [row, multiplier, demo] = await Promise.all([
    prisma.post.findUnique({ where: { id: postId }, include: feedPostInclude(authorId) }),
    getDiamondMultiplier(authorId).catch(() => 0),
    getDemoMode(),
  ]);
  const [post] = row ? await shapePosts([row], { id: authorId }, demo) : [];
  return NextResponse.json({ post: post ?? null, diamonds: POINTS.CREATE_POST * multiplier });
}
