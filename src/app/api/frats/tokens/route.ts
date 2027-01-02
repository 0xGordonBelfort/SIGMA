// GET /api/frats/tokens?q= — real Sigma launches for a frat's "Link a Token"
// picker. The picker used to offer only the demo market table (an empty
// "coming online" state for everyone else), so a production founder could
// never link the frat's token and its chart/leaderboard panels never loaded.
//
// Both chains: Solana mints AND Robinhood 0x contract addresses (stored
// lowercase by evm/record) — the link route accepts either.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 64);
  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        status: { in: ["LIVE", "GRADUATED"] },
        AND: [
          // Robinhood rows of the ACTIVE network only (one DB serves both).
          { OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
          ...(q
            ? [
                {
                  OR: [
                    { ticker: { contains: q.replace(/^\$/, ""), mode: "insensitive" as const } },
                    { name: { contains: q, mode: "insensitive" as const } },
                    { mint: { equals: q.startsWith("0x") ? q.toLowerCase() : q } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ volume24hUsd: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 40,
      select: {
        mint: true,
        ticker: true,
        name: true,
        imageUrl: true,
        marketCapUsd: true,
        change24hPct: true,
        chain: true,
      },
    });
    return NextResponse.json({
      tokens: rows.map((r) => ({
        mint: r.mint,
        ticker: r.ticker,
        name: r.name,
        imageUrl: r.imageUrl,
        // null = NOT KNOWN (aggregateSweep withholds it on a quote-paired
        // market) — pass the absence through; the picker renders "—".
        marketCapUsd: r.marketCapUsd != null ? Number(r.marketCapUsd) : null,
        change24hPct: r.change24hPct != null ? Number(r.change24hPct) : null,
        chain: r.chain,
      })),
    });
  } catch (err) {
    console.warn("[frats/tokens] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE", tokens: [] }, { status: 503 });
  }
}
