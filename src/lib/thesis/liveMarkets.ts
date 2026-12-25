import "server-only";

// The open markets of a list of theses, by thesis: what turns a thesis's money
// sign from blue to green. lib/thesis/market.ts has how the two are joined.

import { simBetExclusion } from "@/lib/predictions/getOpenMarkets";
import { prisma } from "@/lib/prisma";
import { readMarketNote, thesisMarketMint, thesisMarketNote, type LiveThesisMarket } from "./market";

export async function liveThesisMarkets(
  theses: readonly { id: string; subjectId: string }[],
  /** The viewer's Demo switch: with it off the simulator's accounts are not
   *  counted, as no list of a market's people shows them. */
  demo = false
): Promise<Map<string, LiveThesisMarket>> {
  const out = new Map<string, LiveThesisMarket>();
  const mints = [...new Set(theses.map((t) => thesisMarketMint(t.subjectId)).filter((m): m is string => m !== null))];
  if (mints.length === 0) return out;
  const rows = await prisma.predictionMarket.findMany({
    where: {
      // The index is on the token and the status; the note then picks.
      tokenMint: { in: mints },
      status: "OPEN",
      closesAt: { gt: new Date() },
      OR: theses.map((t) => ({ description: { startsWith: thesisMarketNote(t.id) } })),
    },
    select: {
      id: true,
      slug: true,
      question: true,
      description: true,
      closesAt: true,
      volumeUsdc: true,
      outcomes: { select: { id: true, label: true, currentPrice: true }, orderBy: { order: "asc" } },
    },
    // One open market a thesis; should there ever be two, the first stands.
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) return out;
  const bets = await prisma.predictionBet.groupBy({
    by: ["marketId", "userId"],
    where: { marketId: { in: rows.map((r) => r.id) }, ...simBetExclusion(demo) },
  });
  const traders = new Map<string, number>();
  for (const b of bets) traders.set(b.marketId, (traders.get(b.marketId) ?? 0) + 1);
  for (const r of rows) {
    const note = readMarketNote(r.description);
    if (!note || out.has(note.thesis)) continue;
    out.set(note.thesis, {
      id: r.id,
      slug: r.slug,
      question: r.question,
      targetUsd: note.targetUsd,
      closesAt: r.closesAt.getTime(),
      volumeUsd: Number(r.volumeUsdc),
      traders: traders.get(r.id) ?? 0,
      sides: r.outcomes
        .map((o) => ({ id: o.id, label: o.label.toLowerCase() === "yes" ? ("Yes" as const) : ("No" as const), price: Number(o.currentPrice) }))
        .sort((a, b) => (a.label === b.label ? 0 : a.label === "Yes" ? -1 : 1)),
    });
  }
  return out;
}
