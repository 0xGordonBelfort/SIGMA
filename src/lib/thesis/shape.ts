import "server-only";
// The thesis under each post, for shapePosts: one batched read of the thesis
// rows linked to the page's posts, plus the live perps positions of their
// authors.
//
// It never throws. Any failure (a database that does not have the thesis
// columns yet, a slow venue) answers an empty map, and the posts render as
// plain text: a thesis must never take a feed down.

import { prisma } from "@/lib/prisma";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { thesisPicture } from "./assets";
import { liveThesisMarkets } from "./liveMarkets";
import { perpExit } from "./math";
import { livePerpPositions, recentPerpFills } from "./perpsFill";
import { thesisMarketMint, type LiveThesisMarket } from "./market";
import type { VenueFill } from "./math";
import type { LivePosition } from "./perpsFill";
import type { ShapedThesis, ThesisAssetClass, ThesisStance } from "./types";

const CLASSES = new Set<ThesisAssetClass>(["MEME", "STOCK", "PERP", "NFT"]);
const CHAINS = new Set<DexChain>(["solana", "base", "bnb", "robinhood", "ethereum", "hyperevm"]);

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function thesesForPosts(postIds: readonly string[]): Promise<Map<string, ShapedThesis>> {
  const out = new Map<string, ShapedThesis>();
  if (postIds.length === 0) return out;
  try {
    const rows = await prisma.callout.findMany({
      where: { postId: { in: [...postIds] }, assetClass: { not: null } },
      select: {
        id: true,
        createdAt: true,
        postId: true,
        userId: true,
        subjectId: true,
        subjectName: true,
        assetClass: true,
        assetChain: true,
        assetTicker: true,
        assetImageUrl: true,
        stance: true,
        entryPriceUsd: true,
        targetPriceUsd: true,
        leverage: true,
        rewards: { select: { amount: true } },
      },
    });
    if (rows.length === 0) return out;

    // "Position is what they hold": a perp thesis shows its author's live
    // position in that coin on the side the thesis takes, else "—".
    // An author with no such position any more may have closed it: where they
    // did is on their own fills, read beside the positions so the feed waits
    // for one answer and not for two.
    const perpAuthors = rows.filter((r) => r.assetClass === "PERP").map((r) => r.userId);
    const [positions, fills, markets]: [Map<string, Map<string, LivePosition>>, Map<string, VenueFill[]>, Map<string, LiveThesisMarket>] =
      await Promise.all([
        livePerpPositions(perpAuthors).catch(() => new Map()),
        recentPerpFills(perpAuthors).catch(() => new Map()),
        // Which of them somebody has seeded a market on: the green money sign.
        liveThesisMarkets(rows).catch(() => new Map()),
      ]);

    for (const r of rows) {
      if (!r.postId || !CLASSES.has(r.assetClass as ThesisAssetClass)) continue;
      const stance: ThesisStance = r.stance === "SHORT" ? "SHORT" : "LONG";
      let positionUsd: number | null = null;
      let profitUsd: number | null = null;
      let exitUsd: number | null = null;
      if (r.assetClass === "PERP") {
        const coin = r.subjectId.startsWith("perp:") ? r.subjectId.slice(5) : "";
        const held = positions.get(r.userId)?.get(coin);
        if (held && held.long === (stance === "LONG")) {
          positionUsd = held.positionUsd;
          profitUsd = held.profitUsd;
        } else if (positions.has(r.userId)) {
          // Only with their positions in hand: a read that failed says nothing
          // about what they hold, so it can never be told as an exit.
          const end = perpExit(fills.get(r.userId) ?? [], { coin, stance, since: r.createdAt.getTime() });
          if (end) {
            positionUsd = end.sizeUsd;
            profitUsd = end.profitUsd;
            exitUsd = end.exitUsd;
          }
        }
      }
      out.set(r.postId, {
        id: r.id,
        marketMint: thesisMarketMint(r.subjectId),
        assetClass: r.assetClass as ThesisAssetClass,
        name: r.subjectName ?? r.assetTicker ?? "",
        ticker: r.assetTicker ?? "",
        imageUrl: thesisPicture(r),
        chain: CHAINS.has(r.assetChain as DexChain) ? (r.assetChain as DexChain) : null,
        stance,
        entryUsd: num(r.entryPriceUsd),
        // An open market's card shows what the market is decided on: the
        // thesis's target, or its seeder's where the thesis has none.
        targetUsd: markets.get(r.id)?.targetUsd ?? num(r.targetPriceUsd),
        exitUsd,
        leverage: r.leverage,
        positionUsd,
        profitUsd,
        diamonds: r.rewards.reduce((s, x) => s + x.amount, 0),
        market: markets.has(r.id) ? "live" : "none",
        marketVolumeUsd: markets.get(r.id)?.volumeUsd ?? null,
      });
    }
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const first = e instanceof Error ? e.message.trim().split("\n").pop() : String(e);
    console.warn("[theses] feed lookup skipped:", code ?? "", first);
    return new Map();
  }
  return out;
}
