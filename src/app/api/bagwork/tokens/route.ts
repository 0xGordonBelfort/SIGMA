import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { PLATFORM_TOKEN_DECIMALS } from "@/lib/bagwork/format";
import type { RewardTokenOption } from "@/lib/bagwork/types";
import { classicSplMints, isBagworkEscrowConfigured } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

// GET /api/bagwork/tokens?q= — platform meme coins for the reward-token picker.
// Returns LIVE/GRADUATED TokenLaunches (all 6-decimal) as RewardTokenOptions.
//
// SOLANA ROWS ONLY. A TOKEN reward is an SPL mint: the picker's choice goes
// through PostBountyModal into `new PublicKey(mint)` / the ATA derivation and
// funds the Solana bounty escrow (src/lib/bagwork/escrow.ts), and the bounties
// POST stamps the launchpad program's 6 decimals on it. A Robinhood row stores
// its 0x contract address as `mint` and would throw there, so the chain
// constraint is the picker's contract, not a display preference.
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        status: { in: ["LIVE", "GRADUATED"] },
        chain: "solana",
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

    // CLASSIC SPL ONLY while the escrow is live on chain: the bounty-escrow
    // program speaks the classic Token program, and every v3 split launch is
    // Token-2022 — offering one produced a saved bounty whose create_bounty
    // could never land. An RPC failure offers nothing rather than offering
    // coins that may be unfundable.
    let fundable = rows;
    if (isBagworkEscrowConfigured() && rows.length > 0) {
      try {
        const classic = await classicSplMints(rows.map((r) => r.mint));
        fundable = rows.filter((r) => classic.has(r.mint));
      } catch (e) {
        console.warn("[bagwork/tokens] mint program check failed:", e instanceof Error ? e.message : e);
        fundable = [];
      }
    }

    const tokens: RewardTokenOption[] = fundable.map((r) => ({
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
