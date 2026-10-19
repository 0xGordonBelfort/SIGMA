// /api/launchpad/newest — NEWEST-FIRST creator-token feed.
//
// GET ?limit=1..50 (default 30)
// → 200 { launches: NewestLaunch[] }                     (normal)
// → 200 { launches: [], error: "DB_UNAVAILABLE" }        (degraded)
//
// Why a new route rather than a param on /api/launchpad/live: that one is
// ordered volume-desc for /dex and every caller depends on that ordering.
// This one is the CONVEYOR feed — strictly `createdAt desc`, covered by
// @@index([status, kind, createdAt]) — for the For You page's creator-token
// tab, where the newest mint has to land at the top.
//
// Payload = `serializeForCard` (the SAME LaunchCardData / FakeSigmaLaunch
// shape /api/launchpad/live returns, so the client feeds it straight into
// launchToTokenCueVM with no new adapter) PLUS four REAL columns that
// serializer drops and the client adapter would otherwise hash-seed:
//
//   • creatorUsername/AvatarUrl — the resolved Sigma account (createdBy),
//     so the card links a real profile instead of printing a wallet behind
//     a "demo creator" toast. null when the wallet maps to no user.
//   • creatorLive — a REAL live Stream for that creator (drives the LIVE
//     pill). The client adapter has no live signal and always says false.
//   • bondPct — the REAL bonding-curve fill from raisedLamports. null when
//     the indexer has no curve data: the caller then HIDES the LCD rather
//     than render seededBondingPct's invented 22–97%.
//   • features — the REAL launch-contract flags. buildEntry() hashes these
//     from the mint when they aren't on the wire, which is fabricated data.
//
// Never 500s: this repo hits P2021/P2022/P1014 on drifted tables, and a
// dead table must not take the feed tab down — it degrades to an empty
// list with an `error` code the client renders as "couldn't load" (which
// is NOT the same surface as the honest "no launches yet" empty state).
//
// Public read, no auth — same as /api/launchpad/live and
// /api/terminal/board; every field here is already public launch data.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { bondingProgressPct } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID } from "@/lib/streams/demoRoomIds";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 50;
const LAMPORTS_PER_SOL = 1_000_000_000;
// MIRRORS programs/sigma-launchpad/src/constants.rs GRADUATION_SOL_THRESHOLD
// (85 SOL) — the same figure /api/terminal/board uses. Not the stale 116.
// FAIR_GRADUATION_SOL is gone: the graduation point is per chain and lives in
// src/lib/launchpad/bondingProgress.ts. A private copy here is how six
// surfaces ended up measuring Robinhood against Solana's threshold.

/** REAL bonding-curve fill, or null when the indexer has no curve data for
 *  this row (caller hides the LCD instead of seeding a number). */
function realBondPct(row: {
  status: string;
  kind: string;
  raisedLamports: bigint;
  chain: string;
}): number | null {
  if (row.status === "GRADUATED") return 100;
  if (row.kind !== "FAIR_LAUNCH") return null;
  // CHAIN-LOCAL — see src/lib/launchpad/bondingProgress.ts. Solana's 85 SOL was
  // applied to every chain, against a column that holds wei on Robinhood.
  const pct = bondingProgressPct(toFeeChain(row.chain), row.raisedLamports);
  if (pct === null || pct <= 0) return null;
  return Math.round(
    Math.max(0, Math.min(100, pct))
  );
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  // Read the param BEFORE coercing: `get` returns null when absent and ""
  // when bare (`?limit=`), and Number() turns BOTH into 0 — which is finite,
  // so coercing first skipped DEFAULT_LIMIT entirely and clamped a plain GET
  // to take: 1. Absent/empty/non-numeric must all fall through to the
  // documented default; only an explicit ?limit=0 clamps up to 1.
  const param = searchParams.get("limit");
  const raw = param === null || param.trim() === "" ? NaN : Number(param);
  const limit = Number.isFinite(raw)
    ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(raw)))
    : DEFAULT_LIMIT;

  let rows;
  try {
    rows = await prisma.tokenLaunch.findMany({
      // TRADING tokens only — fair launches (LIVE|GRADUATED) plus graduated
      // presales (a graduated PUMP_MAX trades like any token). Same filter
      // getCreatorsGrid() uses; active pre-sales are a different cue card
      // and render on their own surface.
      where: {
        OR: [
          { kind: "FAIR_LAUNCH", status: { in: ["LIVE", "GRADUATED"] } },
          { kind: "PUMP_MAX", status: "GRADUATED" },
        ],
        // ANDed beside the OR above, never spread into it: only the Robinhood
        // rows of the ACTIVE network (src/lib/launchpad/evmNetwork.ts); Solana
        // rows pass untouched. Copied into a mutable array — the fragment is
        // `as const` and Prisma's `OR` is typed mutable.
        AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }],
      },
      orderBy: [{ createdAt: "desc" }],
      take: limit,
      include: {
        createdBy: { select: { username: true, avatarUrl: true } },
        // Its PRESENCE is `features.marketing` (serializeForCard reads the
        // relation; without the include the flag can only be false).
        marketingCampaign: { select: { id: true } },
        // The creator's chat toggle → the card's `chatEnabled` (loaded only
        // with the relation), so a chat-off token never offers "Join
        // community" into a chat that was turned off (review fix, 2026-10-17).
        community: { select: { chatEnabled: true } },
      },
    });
  } catch (e) {
    // Drifted/absent table, dead pool, bad column — degrade, don't 500.
    console.error(
      "[launchpad/newest] query failed:",
      e instanceof Error ? e.message : e
    );
    return NextResponse.json({ launches: [], error: "DB_UNAVAILABLE" });
  }

  // Live-creator lookup is best effort: a broken Stream table costs the
  // LIVE pill, never the feed.
  let liveCreatorIds = new Set<string>();
  try {
    const creatorIds = rows
      .map((r) => r.createdById)
      .filter((v): v is string => Boolean(v));
    if (creatorIds.length > 0) {
      // Real spaces only: the `sigma-live-*` bridge rows the old room
      // upserted under DEMO_MODE (LIVE, never ended, the VISITING viewer as
      // creator) and the admin harness's `test-audio-space` are LIVE rows
      // but never real spaces (isListableStreamId). Counted, they lit a LIVE
      // pill the c/[mint] page — same NOT clause — then refused to pin.
      const live = await prisma.stream.findMany({
        where: {
          status: "LIVE",
          creatorId: { in: creatorIds },
          NOT: [
            ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
            { id: TEST_AUDIO_SPACE_ID },
          ],
        },
        select: { creatorId: true },
      });
      liveCreatorIds = new Set(live.map((s) => s.creatorId));
    }
  } catch (e) {
    console.error(
      "[launchpad/newest] live-creator lookup failed:",
      e instanceof Error ? e.message : e
    );
  }

  return NextResponse.json({
    launches: rows.map((row) => {
      const card = serializeForCard(row);
      return {
        ...card,
        creatorUsername: row.createdBy?.username ?? null,
        creatorAvatarUrl: row.createdBy?.avatarUrl ?? null,
        creatorLive: row.createdById
          ? liveCreatorIds.has(row.createdById)
          : false,
        bondPct: realBondPct(row),
        // serializeForCard now carries the REAL contract facts itself (the
        // teamBps / devBps / holdersBps split, bigRed, the legacy gold /
        // goldenHour flags, tokenizedAgent, marketing), so this route no
        // longer re-reads them. `pairUsdc` rides along as a
        // SUPERSET for the timeline adapter that still renders the USDC chip
        // off it; the pair's truth is `quoteAssetKey` on the card.
        features: { ...card.features, pairUsdc: row.pairUsdc },
      };
    }),
  });
}
