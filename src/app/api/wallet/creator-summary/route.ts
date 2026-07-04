// GET /api/wallet/creator-summary — the viewer's launched tokens for the
// wallet-panel Dashboard tab (PanelDashboardTab). All REAL:
//   • tokens        — TokenLaunch rows the viewer created (FAILED excluded,
//                     same filter as the /dashboard page), newest first.
//   • tradeVolumeSol — lifetime volume per token: bonding-curve trades
//                     (TokenTrade) PLUS post-graduation DEX swaps (DexSwap),
//                     buys + sells, SOL side — so a GRADUATED token's figure
//                     keeps growing instead of freezing at graduation.
//   • viewerWallet  — embedded wallet first, legacy linked wallet as the
//                     fallback; the panel uses it as the LP-read owner when
//                     the client-side wallet hook hasn't resolved yet.
//
// Honest empties: a creator with no launches gets { tokens: [] } — never a
// demo sample. BigInt lamports are converted to Number SOL before the JSON
// response (NextResponse.json cannot serialize BigInt).
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // The viewer's launches — same where-clause the /dashboard page uses.
  const launches = await prisma.tokenLaunch.findMany({
    where: { createdById: me.id, status: { not: "FAILED" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      mint: true,
      name: true,
      ticker: true,
      imageUrl: true,
      status: true,
      createdAt: true,
    },
  });

  // Lifetime volume per mint — bonding-curve trades plus post-graduation
  // DEX swaps, one groupBy each (no per-token queries). Curve-only would
  // freeze a graduated token's number at graduation and understate real
  // lifetime volume forever.
  const volByMint = new Map<string, number>();
  if (launches.length > 0) {
    const mints = launches.map((l) => l.mint);
    const [curveSums, dexSums] = await Promise.all([
      prisma.tokenTrade.groupBy({
        by: ["mint"],
        where: { mint: { in: mints } },
        _sum: { solLamports: true },
      }),
      prisma.dexSwap.groupBy({
        by: ["mint"],
        where: { mint: { in: mints } },
        _sum: { solLamports: true },
      }),
    ]);
    for (const row of [...curveSums, ...dexSums]) {
      // BigInt lamports → Number SOL. Precision loss above 2^53 lamports
      // (~9M SOL per token) is acceptable for a display aggregate.
      volByMint.set(
        row.mint,
        (volByMint.get(row.mint) ?? 0) +
          Number(row._sum.solLamports ?? 0n) / 1e9
      );
    }
  }

  return NextResponse.json({
    viewerWallet: me.embeddedWalletAddress ?? me.walletAddress ?? null,
    tokens: launches.map((l) => ({
      mint: l.mint,
      name: l.name,
      ticker: l.ticker,
      imageUrl: l.imageUrl ?? null,
      status: l.status,
      createdAt: l.createdAt.toISOString(),
      tradeVolumeSol: volByMint.get(l.mint) ?? 0,
    })),
  });
}
