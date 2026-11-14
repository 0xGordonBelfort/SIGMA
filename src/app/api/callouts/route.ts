// POST /api/callouts — make a 📣 Call on a token or prediction market.
//
// Enforces the 6-hour cooldown server-side (off the user's most recent
// Callout), records the call with the called-at market cap, and awards
// the base 100 Diamond Points immediately as a CalloutReward row. The
// multiplier bonuses accrue later via the resolver cron.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  CALLOUT_COOLDOWN_MS,
  CALLS_NOT_THESES,
  calculateCalloutReward,
} from "@/lib/launchpad/callouts";
import { fanoutCallout } from "@/lib/notifications";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { DEMO_MODE } from "@/lib/demoMode";
import { getDemoMode } from "@/lib/demoModeServer";
import { demoRecentCallouts } from "@/lib/mock-content";
import {
  fixtureCalloutIds,
  fixtureCatalogMints,
  isFixtureCalloutSubject,
} from "@/lib/callouts/fixtureSubject";
import { resolveExternalToken } from "@/lib/communities/externalCommunity";

const Schema = z.object({
  subjectKind: z.enum(["TOKEN", "MARKET"]),
  subjectId: z.string().min(1).max(120),
  subjectName: z.string().max(160).optional(),
  // The caller's thesis, written BEFORE the call is recorded (quote-first
  // flow). Optional server-side so legacy clients keep working.
  quote: z.string().trim().max(280).optional(),
  // MARKET calls: the side taken + the side's price (¢) at call time —
  // persisted so /api/callouts/by-market can render real rows with the
  // same YES/NO + return-since grammar the modal's samples use. Ignored
  // for TOKEN subjects; optional so legacy clients keep working.
  side: z.enum(["YES", "NO"]).optional(),
  priceCents: z.number().int().min(1).max(99).optional(),
});

// GET /api/callouts — RECENT CALLS ACROSS EVERY TOKEN.
//
// The sibling of /api/callouts/by-mint, and deliberately the SAME response
// shape: `{ callouts: [...] }` with identical field names, so one renderer and
// one row mapper serve both. The DEX drawer's Callouts panel is contextual
// when a token is open (by-mint) and falls back to this when it is not
// (founder 2026-08-16), and a second shape would have meant a second card.
//
// Honest boundaries, same as by-mint: what a Callout row CAN say is who
// called, when, the market cap at call time, and their quote. There is no
// Position model, so hasPosition / pnl are absent rather than invented.
//
// TOKEN subjects only — a MARKET call has no mint and no market cap to
// measure a multiple against, so it would render as a row of dashes.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const requested = Number(searchParams.get("limit") ?? 24);
  const limit = Math.max(
    1,
    Math.min(50, Number.isFinite(requested) ? requested : 24)
  );

  // Same demo seam by-mint already carries, for the same reason: with the
  // viewer's demo switch on, the fixture mints are the only tokens with
  // callers, so a real query returns nothing and the browsing feed reads as
  // broken. Checked BEFORE the query so a demo request does not pay for a dead
  // round trip. [] with the switch off, so the feed comes only from the
  // database.
  const demo = await getDemoMode();
  if (demo) {
    const seeded = demoRecentCallouts(demo, limit);
    if (seeded.length > 0) {
      return NextResponse.json({ count: seeded.length, callouts: seeded });
    }
  }

  // With the switch off, calls on FIXTURE subjects (a fixture-catalog mint —
  // src/lib/callouts/fixtureSubject.ts, the rule the cron prices them by) stay
  // out of the feed: those tokens do not exist for this viewer. With it on,
  // the feed reads the whole table as before. A failed fixture read empties
  // the feed like a failed feed read does, rather than letting fixtures in.
  const rows = await (demo ? Promise.resolve<string[]>([]) : fixtureCalloutIds())
    .then((fixtureIds) =>
      prisma.callout.findMany({
        where: {
          subjectKind: "TOKEN",
          // Calls only — a holder's thesis is a Callout row too, but it is
          // not a call and has no multiple to show here.
          ...CALLS_NOT_THESES,
          ...(fixtureIds.length > 0 ? { id: { notIn: fixtureIds } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          createdAt: true,
          calledAtMarketCapUsd: true,
          subjectId: true,
          subjectName: true,
          status: true,
          quote: true,
          heartCount: true,
          user: { select: { username: true, displayName: true, avatarUrl: true } },
        },
      })
    )
    .catch(() => []);

  // One query for every mint on the page rather than a lookup per row — the
  // multiple is measured against the CURRENT cap, so each row needs its own
  // token's live figure and an N+1 here would be a round trip per call.
  const mints = Array.from(new Set(rows.map((r) => r.subjectId)));
  const launches = mints.length
    ? await prisma.tokenLaunch
        .findMany({
          where: { mint: { in: mints } },
          select: {
            mint: true,
            marketCapUsd: true,
            imageUrl: true,
            name: true,
            ticker: true,
          },
        })
        .catch(() => [])
    : [];
  const capByMint = new Map(
    launches.map((l) => [l.mint, l.marketCapUsd != null ? Number(l.marketCapUsd) : null])
  );
  const imageByMint = new Map(launches.map((l) => [l.mint, l.imageUrl ?? null]));
  const nameByMint = new Map(launches.map((l) => [l.mint, l.name ?? null]));
  const tickerByMint = new Map(launches.map((l) => [l.mint, l.ticker ?? null]));

  const callouts = rows.map((r) => {
    const current = capByMint.get(r.subjectId) ?? null;
    const calledAt = r.calledAtMarketCapUsd;
    // A 0 baseline means the call predates a usable market cap, and a missing
    // current cap means the oracle is down — the multiple is then genuinely
    // unknown, which is null, not 1x.
    const multiple =
      current != null && calledAt > 0 ? current / calledAt : null;
    return {
      id: r.id,
      handle: r.user.username,
      name: r.user.displayName ?? r.user.username,
      avatarUrl: r.user.avatarUrl,
      calledAt: r.createdAt.toISOString(),
      calledAtMarketCapUsd: calledAt > 0 ? calledAt : null,
      currentMarketCapUsd: current,
      multiple,
      mint: r.subjectId,
      subjectName: r.subjectName,
      tokenImageUrl: imageByMint.get(r.subjectId) ?? null,
      tokenName: nameByMint.get(r.subjectId) ?? null,
      tokenTicker: tickerByMint.get(r.subjectId) ?? null,
      status: r.status,
      quote: r.quote,
      heartCount: r.heartCount,
      hasPosition: null,
      positionUsd: null,
      pnlUsd: null,
      pnlPct: null,
    };
  });

  return NextResponse.json({ count: callouts.length, callouts });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }

  // Resolve the called-at market cap (the 1× baseline). Real indexed
  // TokenLaunch data wins; the static mock catalog only backfills in
  // DEMO_MODE (fixture mints have no TokenLaunch row) — with demo off
  // an unknown mint honestly records 0 rather than a fixture number.
  // Prediction markets don't carry an MC → 0.
  let calledAtMarketCapUsd = 0;
  // Whether the subject has a TokenLaunch row — a real row always wins over
  // the fixture catalog (src/lib/callouts/fixtureSubject.ts). Read again by
  // the fan-out guard below.
  let launched = false;
  if (body.subjectKind === "TOKEN") {
    const launch = await prisma.tokenLaunch
      .findUnique({
        where: { mint: body.subjectId },
        select: { marketCapUsd: true },
      })
      .catch(() => null);
    launched = launch != null;
    if (launch?.marketCapUsd != null) {
      calledAtMarketCapUsd = Number(launch.marketCapUsd);
    } else if (DEMO_MODE) {
      const mock = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === body.subjectId);
      calledAtMarketCapUsd = mock?.marketCapUsd ?? 0;
    }
  }

  // ── THE SUBJECT MUST EXIST ──
  // Every call mints the base 100 Diamond Points, so a call on a made-up
  // subject string was a free mint every 6 hours. A TOKEN is a Sigma launch
  // or an indexed external token; a MARKET is a moderated prediction market
  // (or a live room — MarketEngagementRow calls rooms as MARKET). A fixture
  // subject is admitted only with the caller's demo switch on, where it is
  // the subject they are looking at.
  const fixtureSubject =
    isFixtureCalloutSubject(body, fixtureCatalogMints()) && !launched;
  // The side's price for a MARKET call, read here — never the client's
  // claimed entry odds (a caller could otherwise backdate "YES at 1¢").
  let marketPriceCents: number | null = null;
  if (fixtureSubject) {
    if (!(await getDemoMode())) {
      return NextResponse.json({ error: "SUBJECT_NOT_FOUND" }, { status: 404 });
    }
    // Demo subjects have no server-side price; keep the client's figure.
    marketPriceCents =
      body.subjectKind === "MARKET" ? body.priceCents ?? null : null;
  } else if (body.subjectKind === "TOKEN") {
    if (!launched && !(await resolveExternalToken(body.subjectId).catch(() => null))) {
      return NextResponse.json({ error: "SUBJECT_NOT_FOUND" }, { status: 404 });
    }
  } else {
    const market = await prisma.predictionMarket
      .findUnique({
        where: { id: body.subjectId },
        select: {
          status: true,
          outcomes: { select: { label: true, currentPrice: true } },
        },
      })
      .catch(() => null);
    if (market) {
      if (market.status === "SUGGESTED" || market.status === "REJECTED") {
        return NextResponse.json({ error: "SUBJECT_NOT_FOUND" }, { status: 404 });
      }
      if (body.side) {
        const outcome = market.outcomes.find(
          (o) => o.label.trim().toUpperCase() === body.side
        );
        const cents = outcome ? Math.round(Number(outcome.currentPrice) * 100) : NaN;
        marketPriceCents =
          Number.isFinite(cents) ? Math.min(99, Math.max(1, cents)) : null;
      }
    } else {
      const room = await prisma.stream
        .findUnique({ where: { id: body.subjectId }, select: { id: true } })
        .catch(() => null);
      if (!room) {
        return NextResponse.json({ error: "SUBJECT_NOT_FOUND" }, { status: 404 });
      }
    }
  }

  const reward = calculateCalloutReward(1); // base reward at 1×

  type Outcome =
    | { ok: true; calloutId: string }
    | { ok: false; cooldownEndsAt: Date; remainingMs: number };

  // 6h cooldown — based on the user's most recent call (any subject).
  //
  // The cooldown read and the insert MUST be atomic. As a plain
  // check-then-write they were not: N concurrent POSTs each read "no recent
  // call" before any of them committed, so all N inserted and each minted the
  // base 100 Diamond Points — an uncapped mint for anyone willing to fire
  // parallel requests. The transaction-scoped advisory lock serializes callout
  // creation per user, so the read below is guaranteed to observe every
  // committed sibling.
  //
  // pg_advisory_XACT_lock, not the session variant: DATABASE_URL points at
  // PgBouncer in transaction-pooling mode (:6543), where a session lock would
  // be taken on a connection that is handed to someone else at COMMIT. An xact
  // lock is scoped to the transaction and released with it, which is exactly
  // the lifetime we want.
  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;

    const last = await tx.callout.findFirst({
      // The last CALL — posting a thesis must not restart the cooldown.
      where: { userId: user.id, ...CALLS_NOT_THESES },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (last) {
      const elapsed = Date.now() - last.createdAt.getTime();
      if (elapsed < CALLOUT_COOLDOWN_MS) {
        return {
          ok: false,
          cooldownEndsAt: new Date(
            last.createdAt.getTime() + CALLOUT_COOLDOWN_MS
          ),
          remainingMs: CALLOUT_COOLDOWN_MS - elapsed,
        };
      }
    }

    const created = await tx.callout.create({
      data: {
        userId: user.id,
        subjectKind: body.subjectKind,
        subjectId: body.subjectId,
        subjectName: body.subjectName ?? null,
        quote: body.quote || null,
        // Side/price only mean anything on a MARKET call — a TOKEN body
        // carrying them (a confused client) is stored clean, not dirty.
        marketSide: body.subjectKind === "MARKET" ? body.side ?? null : null,
        marketPriceCents:
          body.subjectKind === "MARKET" ? marketPriceCents : null,
        calledAtMarketCapUsd,
        lastMultipleAwarded: 1,
        rewards: {
          create: { userId: user.id, amount: reward, multiple: 1 },
        },
      },
      select: { id: true },
    });
    return { ok: true, calloutId: created.id };
  });

  if (!outcome.ok) {
    return NextResponse.json(
      {
        error: "COOLDOWN",
        cooldownEndsAt: outcome.cooldownEndsAt.toISOString(),
        remainingMs: outcome.remainingMs,
      },
      { status: 429 }
    );
  }

  // Notify the caller's followers ("<caller> just called <subject>").
  // Fire-and-forget — a fan-out hiccup shouldn't fail the call itself.
  //
  // Never for a FIXTURE subject (a fixture-catalog mint with no TokenLaunch
  // row, a demo market or a demo room — only an admin with the demo switch
  // on can see one to call it): those rows are stored and sent to other
  // users, whose switch is off and for whom the subject does not exist. The
  // call itself, its baseline and its base reward are recorded as before.
  if (!fixtureSubject) {
    fanoutCallout({ callerId: user.id, calloutId: outcome.calloutId }).catch((e) => {
      console.error("[callouts] fanout failed:", e);
    });
  }

  return NextResponse.json({ ok: true, calloutId: outcome.calloutId, reward });
}
