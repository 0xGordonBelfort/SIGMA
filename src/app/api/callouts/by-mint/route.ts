// GET /api/callouts/by-mint?mint=<mint> — the REAL callers of a token.
//
// Callouts are genuinely persisted (POST /api/callouts writes a Callout row with
// the caller's userId and the token's market cap at call time), but until now
// nothing ever read them back per-subject: every callout bubble rendered on a
// chart came from generateChartCallouts(), an FNV-hash fixture with a hardcoded
// 12-name table and pravatar.cc stock photos. This route is the real read path.
//
// Honest field boundaries — what a Callout row CAN and CANNOT tell us:
//   REAL  · who called (User relation → handle, display name, avatar)
//         · when they called (createdAt)
//         · the market cap at call time (calledAtMarketCapUsd) → so the
//           multiple-since-call is a genuine measurement against the live cap
//   ABSENT· hasPosition / positionUsd / pnlUsd / pnlPct — there is NO Position
//           or Holding model in the schema. Per-wallet net positions are not
//           reconciled anywhere, and a Callout carries a userId (not a wallet),
//           so it cannot even be joined to the raw trade ledger. These come back
//           null and the UI hides them rather than inventing a P&L.
//
// NOT returned: the caller's greenDiamonds balance. It is a PRIVATE per-user
// figure (the Vault scanner's spendable currency), it is not token-specific, and
// this route is unauthenticated — returning it would let anyone enumerate public
// mints and harvest balances for every user who has ever made a call.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 24;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint") ?? "";
  if (!MINT_RE.test(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "?mint= must be a base58 mint." },
      { status: 400 }
    );
  }
  const requested = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_LIMIT)
  );

  // Uses the [subjectKind, subjectId, createdAt] index added for this route.
  const rows = await prisma.callout
    .findMany({
      where: { subjectKind: "TOKEN", subjectId: mint },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        createdAt: true,
        calledAtMarketCapUsd: true,
        status: true,
        quote: true,
        user: {
          select: {
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    })
    .catch(() => []);

  // The live cap the multiple is measured against. Null when the indexer has no
  // USD price (oracle down) — the multiple is then genuinely unknown, not 1x.
  const launch = await prisma.tokenLaunch
    .findUnique({ where: { mint }, select: { marketCapUsd: true } })
    .catch(() => null);
  const currentMcapUsd =
    launch?.marketCapUsd != null ? Number(launch.marketCapUsd) : null;

  const callouts = rows.map((r) => {
    const calledAt = r.calledAtMarketCapUsd;
    // A 0 baseline means the call predates a usable market cap — the multiple is
    // unmeasurable, not infinite.
    const multiple =
      currentMcapUsd != null && calledAt > 0 ? currentMcapUsd / calledAt : null;
    return {
      id: r.id,
      handle: r.user.username,
      name: r.user.displayName ?? r.user.username,
      avatarUrl: r.user.avatarUrl,
      calledAt: r.createdAt.toISOString(),
      calledAtMarketCapUsd: calledAt > 0 ? calledAt : null,
      currentMarketCapUsd: currentMcapUsd,
      multiple,
      status: r.status,
      quote: r.quote,
      // No position store exists — see the header note.
      hasPosition: null,
      positionUsd: null,
      pnlUsd: null,
      pnlPct: null,
    };
  });

  return NextResponse.json({ mint, count: callouts.length, callouts });
}
