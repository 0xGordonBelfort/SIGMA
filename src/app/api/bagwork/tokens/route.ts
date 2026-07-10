import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { PLATFORM_TOKEN_DECIMALS } from "@/lib/bagwork/format";
import type { RewardTokenOption } from "@/lib/bagwork/types";

export const dynamic = "force-dynamic";

// GET /api/bagwork/tokens?q= — platform meme coins for the reward-token picker.
// Returns LIVE/GRADUATED TokenLaunches (all 6-decimal) as RewardTokenOptions.
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        status: { in: ["LIVE", "GRADUATED"] },
        ...(q
          ? {
              OR: [
                { ticker: { contains: q, mode: "insensitive" as const } },
                { name: { contains: q, mode: "insensitive" as const } },
                { mint: { contains: q } },
              ],
            }
          : {}),
      },
      orderBy: [{ volume24hUsd: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 30,
      select: { mint: true, ticker: true, name: true, imageUrl: true, marketCapUsd: true, lastPriceUsd: true },
    });

    const tokens: RewardTokenOption[] = rows.map((r) => ({
      currency: "TOKEN",
      mint: r.mint,
      symbol: r.ticker,
      name: r.name,
      decimals: PLATFORM_TOKEN_DECIMALS,
      imageUrl: r.imageUrl,
      marketCapUsd: r.marketCapUsd != null ? Number(r.marketCapUsd) : null,
      priceUsd: r.lastPriceUsd != null ? Number(r.lastPriceUsd) : null,
    }));
    return NextResponse.json({ tokens });
  } catch (err) {
    console.warn("[bagwork/tokens] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ tokens: [] });
  }
}
