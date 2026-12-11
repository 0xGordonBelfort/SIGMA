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
import { thesesWithMarkets } from "./market";
import { livePerpPositions } from "./perpsFill";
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
        tradeRef: true,
        rewards: { select: { amount: true } },
      },
    });
    if (rows.length === 0) return out;

    // "Position is what they hold": a perp thesis shows its author's live
    // position in that coin on the side the thesis takes, else "—". Read
    // beside it: which theses have a market attached (the green icon).
    // Neither read can throw.
    const perpAuthors = rows.filter((r) => r.assetClass === "PERP").map((r) => r.userId);
    const [positions, withMarket] = await Promise.all([
      perpAuthors.length > 0 ? livePerpPositions(perpAuthors).catch(() => new Map()) : new Map(),
      thesesWithMarkets(rows.map((r) => r.id)),
    ]);

    for (const r of rows) {
      if (!r.postId || !CLASSES.has(r.assetClass as ThesisAssetClass)) continue;
      const stance: ThesisStance = r.stance === "SHORT" ? "SHORT" : "LONG";
      let positionUsd: number | null = null;
      let profitUsd: number | null = null;
      if (r.assetClass === "PERP") {
        const coin = r.subjectId.startsWith("perp:") ? r.subjectId.slice(5) : null;
        const held = coin ? positions.get(r.userId)?.get(coin) : undefined;
        if (held && held.long === (stance === "LONG")) {
          positionUsd = held.positionUsd;
          profitUsd = held.profitUsd;
        }
      }
      out.set(r.postId, {
        assetClass: r.assetClass as ThesisAssetClass,
        name: r.subjectName ?? r.assetTicker ?? "",
        ticker: r.assetTicker ?? "",
        imageUrl: r.assetImageUrl,
        chain: CHAINS.has(r.assetChain as DexChain) ? (r.assetChain as DexChain) : null,
        stance,
        entryUsd: num(r.entryPriceUsd),
        targetUsd: num(r.targetPriceUsd),
        exitUsd: null,
        leverage: r.leverage,
        // A perp trade's thesis (its fill is "hl-testnet:<oid>") is leveraged.
        leveraged: r.assetClass === "PERP" && (r.leverage != null || (r.tradeRef?.startsWith("hl-testnet:") ?? false)),
        positionUsd,
        profitUsd,
        diamonds: r.rewards.reduce((s, x) => s + x.amount, 0),
        market: withMarket.has(r.id) ? "live" : "none",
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
