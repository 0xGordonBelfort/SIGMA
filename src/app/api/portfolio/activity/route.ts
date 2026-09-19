// GET /api/portfolio/activity?owner=<wallet> — the viewer's REAL on-chain
// trade activity: buys/sells indexed from the launchpad, most recent first.
// (Diamond/LP activity is layered in as those event sources land.)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import type { ActivityVM } from "@/lib/portfolio/types";
import { resolvePortfolioOwners } from "@/lib/portfolio/owners";

export const runtime = "nodejs";

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** "2m" / "3h" / "1d" style relative label. */
function rel(d: Date): string {
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export async function GET(req: Request) {
  // The subject is the signed-in ACCOUNT, not a client-supplied address — see
  // src/lib/portfolio/owners.ts for why the total was previously incoherent.
  const res_ = await resolvePortfolioOwners(req);
  if (!res_.ok) {
    return NextResponse.json({ error: res_.error }, { status: res_.status });
  }
  const owners = res_.owners;
  if (owners.length === 0) {
    return NextResponse.json({ activity: [] });
  }

  const [trades, solUsd] = await Promise.all([
    prisma.tokenTrade.findMany({
      where: { traderAddress: { in: owners } },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        side: true,
        solLamports: true,
        tokensRaw: true,
        createdAt: true,
        launch: { select: { ticker: true } },
      },
    }),
    fetchSolUsd().catch(() => 0),
  ]);

  const activity: ActivityVM[] = trades.map((t) => {
    const sol = Number(t.solLamports) / 1e9;
    const tokens = Number(t.tokensRaw) / 1e6;
    const ticker = t.launch?.ticker ?? "TOKEN";
    const buy = t.side === "BUY";
    return {
      id: t.id,
      kind: buy ? ("buy" as const) : ("sell" as const),
      title: `${buy ? "Bought" : "Sold"} $${ticker}`,
      // USD-first: the swap leg is stated in dollars; withheld ("—")
      // when the oracle fetch failed rather than a fabricated figure.
      subtitle: `Swap · ${
        buy
          ? `${solUsd > 0 ? `$${(sol * solUsd).toFixed(2)}` : "—"} → ${compact(tokens)}`
          : `${compact(tokens)} → ${solUsd > 0 ? `$${(sol * solUsd).toFixed(2)}` : "—"}`
      }`,
      amountLabel: `${buy ? "+" : "-"}${compact(tokens)} ${ticker}`,
      valueUsd: sol * (solUsd || 0),
      at: rel(t.createdAt),
    };
  });

  return NextResponse.json({ activity });
}
