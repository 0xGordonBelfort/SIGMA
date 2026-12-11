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
//
// A THESIS MARKET (Create Thesis's market icon, founder 2026-12-11) is the
// thesis plus `market`: the exit condition the oracle settles on and the
// author's seed, nothing else. The asset and the side are the thesis's own
// (the side IS the direction: Bullish/Long above the exit price, Bearish/Short
// below); the request carries the exit price, the deadline, the seed and the
// price source the modal showed. There is no question field anywhere in the
// body (it is strict: a free-text question is refused, not ignored); the
// market's question is the headline the condition generates. Every rule is
// checkExitCondition's (src/lib/thesis/exitCondition.ts), run against the
// server's own reading of the asset: a known price source (a Pyth major, a
// token launched on Sigma, a stock an oracle feed prices), the same source
// the modal showed, a positive exit price within its bounds and decimals, a
// deadline inside the category's window, a seed of at least $100. The market
// row is written in the same transaction as the thesis
// (src/lib/thesis/market.ts), so one never exists without the other. The
// server alone decides whether the market takes real money or play money
// (src/lib/thesis/moneyMode.ts: majors only while the Pyth plan is active,
// Sigma pool tokens play money, stocks real), and when its betting stops.
//
// A THESIS FROM A TRADE (the post-trade prompt, src/lib/thesis/prefill.ts)
// names its trade and nothing it is made of: a perp `fill` by order id, a
// spot or stock `trade` by signature or intent id. The server re-reads it
// (./perpsFill.ts, ./tradeEntry.ts) for Entry and for tradeRef, one thesis
// per trade. A spot buy the indexer has not recorded yet posts with the
// server's own price and no tradeRef, as a thesis without a trade does.

import { Prisma } from "@prisma/client";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { fanoutMentions, fanoutNewPost } from "@/lib/notifications";
import { POINTS } from "@/lib/points";
import { feedPostInclude, shapePosts } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { getDiamondMultiplier } from "@/lib/subscriptionPerks";
import { perpAssetFromCoin, resolveThesisAsset } from "@/lib/thesis/assets";
import {
  checkExitCondition,
  THESIS_EXPIRY_PRESETS,
  thesisMarketSource,
  type ThesisExitCondition,
  type ThesisExpiryPreset,
} from "@/lib/thesis/exitCondition";
import { createThesisMarket, isMissingMarketColumns, type CreatedThesisMarket } from "@/lib/thesis/market";
import { thesisMoneyMode } from "@/lib/thesis/moneyMode";
import { lastStockRoundUsd } from "@/lib/thesis/stockRound";
import { readSpotBuy, readStockBuy } from "@/lib/thesis/tradeEntry";
import { MAX_TARGET_USD } from "@/lib/thesis/math";
import { refreshAuthorPositions, verifyPerpsFill } from "@/lib/thesis/perpsFill";
import { thesisTradeRef } from "@/lib/thesis/types";

export const dynamic = "force-dynamic";

const PRESET_KEYS = THESIS_EXPIRY_PRESETS.map((p) => p.key) as [ThesisExpiryPreset, ...ThesisExpiryPreset[]];

/** The exit condition and the seed, and only those: no question, no free
 *  text, no side (the thesis's stance is the side). */
const Market = z
  .object({
    // Decimal strings, so both are stored exactly as typed.
    exitUsd: z.string().trim().min(1).max(40),
    seedUsd: z.string().trim().min(1).max(40),
    expiry: z.union([
      z.object({ preset: z.enum(PRESET_KEYS) }).strict(),
      z.object({ at: z.string().trim().min(1).max(40) }).strict(),
    ]),
    source: z
      .object({ category: z.enum(["MAJOR", "SIGMA", "STOCK"]), ref: z.string().trim().min(1).max(120) })
      .strict(),
  })
  .strict();

/** The spot or stock trade a thesis was opened from: what names it, never
 *  what it cost. (A perp fill is `fill`.) */
const Trade = z.discriminatedUnion("source", [
  z.object({ source: z.literal("spot"), signature: z.string().trim().min(1).max(128) }).strict(),
  z.object({ source: z.literal("stock"), intentId: z.string().trim().min(1).max(64) }).strict(),
]);

const Body = z
  .object({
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
    trade: Trade.nullish(),
    market: Market.nullish(),
  })
  .strict();

/** A market's slug ends in six random characters; a collision is replayed. */
const SLUG_ATTEMPTS = 3;

/** The answer a refused condition gets: a missing price source is the asset's
 *  problem (422), a source that changed under the modal is a conflict (409),
 *  a stock feed that could not be read is ours (503), everything else is the
 *  condition's own (422). */
function conditionStatus(code: string): number {
  if (code === "PRICE_SOURCE_MISMATCH") return 409;
  if (code === "STOCK_PRICE_UNAVAILABLE") return 503;
  return 422;
}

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
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      return fail(
        400,
        issue?.code === "unrecognized_keys" ? "UNKNOWN_FIELD" : field === "market" ? "INVALID_MARKET" : "INVALID_BODY",
        issue?.code === "unrecognized_keys"
          ? "A thesis market takes its exit condition and seed only: the exit price, the deadline and the seed. It has no free-text question."
          : field === "targetPriceUsd"
            ? "Target must be a positive price below $100,000,000."
            : field === "text"
              ? "A thesis is 1 to 280 characters."
              : field === "market"
                ? "A market needs an exit price in USD, a deadline and a seed."
                : "Write your thesis, pick an asset and pick your side."
      );
    }
    body = parsed.data;
  }

  // The post route's own bucket: a thesis is a post.
  const gate = rateLimit(`post:create:${user.id}`, SOCIAL_LIMITS.postCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  // A market draws on its own bucket as well, the one the token page's
  // thesis-market composer used.
  if (body.market) {
    const marketGate = rateLimit(`thesis-market:${user.id}`, SOCIAL_LIMITS.postCreate);
    if (!marketGate.ok) return rateLimited(marketGate.retryAfterMs);
  }

  if (body.fill && body.trade) return fail(400, "INVALID_BODY", "A thesis comes from one trade.");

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
    // A spot or stock trade: its own entry, re-read here (tradeEntry.ts).
    if (body.trade) {
      const wanted = body.trade.source === "spot" ? "MEME" : "STOCK";
      if (asset.assetClass !== wanted) return fail(409, "TRADE_ASSET_MISMATCH", "That trade is not on this asset.");
      const key = asset.subjectId.slice(asset.subjectId.indexOf(":") + 1);
      const read =
        body.trade.source === "spot"
          ? await readSpotBuy(user.id, key, body.trade.signature)
          : await readStockBuy(user.id, key, body.trade.intentId);
      if (!read.ok) return fail(404, read.code, read.detail);
      if (read.entryUsd != null) entryUsd = read.entryUsd;
      tradeRef = read.tradeRef;
    }
  }

  // ── The market's exit condition, checked against the server's own asset:
  // its identity is the resolved subject key (a Sigma launch's mint, a
  // registry stock's chain:address, a perp's venue coin), its current price
  // the server's Entry ──
  let condition: ThesisExitCondition | null = null;
  if (body.market) {
    const prefix = `${asset.assetClass.toLowerCase()}:`;
    const key = asset.subjectId.startsWith(prefix) ? asset.subjectId.slice(prefix.length) : asset.subjectId;
    const source = thesisMarketSource({ assetClass: asset.assetClass, key, chain: asset.chain, ticker: asset.ticker });
    // A stock market's exit price is checked against its feed's last round
    // (at least 0.5% away), read here; no round, no stock market.
    const lastRoundUsd =
      source.ok && source.source.category === "STOCK" ? await lastStockRoundUsd(source.source.ref) : null;
    const checked = checkExitCondition({
      input: body.market,
      stance: body.stance,
      source,
      nowMs: Date.now(),
      priceUsd: entryUsd ?? lastRoundUsd,
      lastRoundUsd,
    });
    if (!checked.ok) return fail(conditionStatus(checked.code), checked.code, checked.detail);
    condition = checked.condition;
  }

  // ── The write: the Post, its thesis row and its market, together or not
  // at all. A slug that collides (six random characters) is replayed with a
  // fresh one, like the thesis-market route always did. ──
  const subjectId = asset.subjectId;
  const write = () =>
    prisma.$transaction(async (tx) => {
      const post = await tx.post.create({
        data: { authorId: user.id, body: body.text, type: "TEXT" },
        select: { id: true },
      });
      const thesis = await tx.callout.create({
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
      const market = condition
        ? await createThesisMarket(tx, {
            condition,
            // Real money or play money, decided here and never by the client
            // (exitCondition.ts THESIS_MARKET_MONEY).
            moneyMode: thesisMoneyMode(condition.source.category),
            thesisId: thesis.id,
            subjectId,
            userId: user.id,
          })
        : null;
      return { postId: post.id, market };
    });

  let written: { postId: string; market: CreatedThesisMarket | null } | null = null;
  for (let attempt = 1; written === null; attempt++) {
    try {
      written = await write();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const target = String((e.meta as { target?: unknown } | undefined)?.target ?? "");
        if (/slug/.test(target) && attempt < SLUG_ATTEMPTS) continue;
        if (/tradeRef/.test(target) || !condition) {
          return fail(409, "TRADE_ALREADY_POSTED", "This trade is already on your timeline.");
        }
      }
      if (condition && isMissingMarketColumns(e)) {
        // prisma/sql/2026-12-11-thesis-market-exit-condition.sql is not applied
        // yet: nothing was written, the thesis included.
        return fail(503, "MARKETS_NOT_READY", "Thesis markets aren't open yet. Remove the market to post the thesis.");
      }
      console.error("[theses] write failed:", e instanceof Error ? e.message : e);
      return fail(500, "WRITE_FAILED", "The thesis was not posted. Try again.");
    }
  }
  const { postId, market } = written;

  // ── Bells: @mentions, and followers who opted into this author's posts ──
  const authorId = user.id;
  const text = body.text;
  after(async () => {
    await fanoutMentions({ actorId: authorId, postId, body: text, excludeIds: [] }).catch(() => {});
    await fanoutNewPost({ authorId, postId, isReply: false }).catch(() => {});
  });

  // ── The answer: the shaped post (so the feed can prepend it), the
  // Diamond Points the post earned, and the market when one was attached. A
  // perp thesis reads its author's positions fresh first, so it is drawn with
  // the position it was posted from, never a cached read from before the
  // trade. ──
  if (asset.assetClass === "PERP") await refreshAuthorPositions(authorId);
  const [row, multiplier, demo] = await Promise.all([
    prisma.post.findUnique({ where: { id: postId }, include: feedPostInclude(authorId) }),
    getDiamondMultiplier(authorId).catch(() => 0),
    getDemoMode(),
  ]);
  const [post] = row ? await shapePosts([row], { id: authorId }, demo) : [];
  return NextResponse.json({ post: post ?? null, diamonds: POINTS.CREATE_POST * multiplier, market });
}
