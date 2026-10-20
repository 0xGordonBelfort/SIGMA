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

//
// THE DEMO SWITCH. The Callout table is empty here, so no timeline Q-card
// ever shows the callout header and the trade view's Callouts table is blank.
// With the viewer's demo switch on, this route also answers for the two
// FIXTURE mints (WIF and BONK — the only two whose mints pass MINT_RE below),
// using the shared persona cohort. demoCalloutsForMint() returns [] with the
// switch off AND for every mint it has no seed for, so a REAL mint is never
// contaminated: a real token's callers still come only from the database.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getDemoMode } from "@/lib/demoModeServer";
import { demoCalloutsForMint } from "@/lib/mock-content";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";

export const dynamic = "force-dynamic";

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 24;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint") ?? "";
  // Terminal-board fixture mints (…sigma suffixes) fail MINT_RE by design
  // but are still queried from every fixture trade surface. Let them fall
  // through: the demo branch below answers seeded personas where one
  // exists, and the Callout table query returns an honest empty set
  // otherwise — either way a 200, not poll-loop console spam.
  if (!MINT_RE.test(mint) && !isFixtureMint(mint)) {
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

  // Fixture callers for this mint — [] unless the viewer's demo switch is on,
  // and [] for any mint the cohort has no seed for. Checked BEFORE the query
  // so a demo mint (which has no TokenLaunch row either) doesn't pay for two
  // dead round-trips.
  const demo = await getDemoMode();
  if (demo) {
    const seeded = demoCalloutsForMint(mint, demo);
    if (seeded.length > 0) {
      return NextResponse.json({
        mint,
        count: seeded.length,
        callouts: seeded.slice(0, limit),
      });
    }
  }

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
        heartCount: true,
        // The display label captured at call time — the card names WHICH
        // token was called, which matters most in the browsing feed where
        // rows span different tokens.
        subjectName: true,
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
    .findUnique({
      where: { mint },
      // imageUrl: the card leads with the TOKEN graphic now, so the read that
      // already fetches the live cap carries the artwork too rather than
      // adding a second round trip per row.
      // name + ticker are BOTH carried: the card leads with the token's
      // NAME and sets the ticker beside it, so a single conflated label
      // cannot serve. `subjectName` (captured at call time) stays as the
      // fallback for a call whose launch row has since gone.
      select: {
        marketCapUsd: true,
        imageUrl: true,
        name: true,
        ticker: true,
      },
    })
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
      heartCount: r.heartCount,
      subjectName: r.subjectName,
      mint,
      tokenImageUrl: launch?.imageUrl ?? null,
      tokenName: launch?.name ?? null,
      tokenTicker: launch?.ticker ?? null,
      // No position store exists — see the header note.
      hasPosition: null,
      positionUsd: null,
      pnlUsd: null,
      pnlPct: null,
    };
  });

  return NextResponse.json({ mint, count: callouts.length, callouts });
}
