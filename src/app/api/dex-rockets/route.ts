// DEX screener 🚀 ledger — the server write behind the row's rocket
// (founder 2026-10-24). The rocket was client-side only: it bumped the row's
// count in React state and the footer's session `bonus`, so the count reset
// on reload and neither the user's rank nor the creator got real credit.
// Shaped after /api/cue-hearts (GET batch hydrate + POST record, flood
// limiter), with one difference: a rocket is ONE PER USER PER TOKEN, ever
// ("the button stays lit"), so the DexRocket UNIQUE key is the authority —
// a duplicate is an idempotent no-op answered 200, never a second row, and
// no in-process race window is needed (the database refuses the second
// INSERT however many instances race it).
//
// GET  /api/dex-rockets?ids=chain:addr,… -> { counts: {id: n}, mine: [id] }
//      counts are ledger totals per row id; mine = the rows the CALLER has
//      rocketed, so the button hydrates lit across devices.
// POST /api/dex-rockets { id }           -> { ok, count, already,
//      creatorCredited }. The ONE row is both credits at once — the points
//      engine reads it for the rocketer and, when creatorId is set, for the
//      creator — so the write is atomic by construction.
//
// THE CREATOR RULE (founder 2026-10-24): the creator side applies only when
// the token has a creator on Sigma. The route resolves that itself from
// TokenLaunch — it never trusts the client's say-so — and stamps creatorId
// NULL for a pair Sigma did not launch (Bitcoin, any external pair) or for a
// creator rocketing their own token. The user's diamond is never zeroed.
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rateLimit";
import {
  launchLookupFor,
  parseRocketSubject,
  rocketCreatorFor,
  rocketSubjectKey,
  type RocketSubject,
} from "@/lib/dexRockets";

const MAX_BATCH = 120;

// Flood cap ACROSS tokens — the cue-hearts figure. The unique key bounds a
// user to one row per token; this bounds how fast a scripted client can walk
// the board. Far above any human tap rate.
const ROCKET_FLOOD_LIMIT = { max: 120, windowMs: 60_000 } as const;

/** The table is declared in schema.prisma before
 *  prisma/sql/2026-10-24-dex-rocket.sql is applied; until then every query
 *  against it is P2021. */
function isLedgerMissing(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2021"
  );
}

function isDuplicate(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Row id → normalized subject. Responses are keyed by the id the client
  // sent, so its lookup needs no knowledge of the normalization.
  const byKey = new Map<string, string[]>();
  for (const raw of (url.searchParams.get("ids") ?? "").split(",")) {
    const id = raw.trim();
    const s = id ? parseRocketSubject(id) : null;
    if (!s) continue;
    const key = rocketSubjectKey(s);
    const ids = byKey.get(key) ?? [];
    ids.push(id);
    byKey.set(key, ids);
    if (byKey.size >= MAX_BATCH) break;
  }
  if (!byKey.size) return NextResponse.json({ counts: {}, mine: [] });
  const subjects = [...byKey.keys()].map((k) => parseRocketSubject(k)!);
  const where = {
    tokenAddress: { in: [...new Set(subjects.map((s) => s.tokenAddress))] },
  };
  const me = await getCurrentUser();
  try {
    const [grouped, mine] = await Promise.all([
      prisma.dexRocket.groupBy({
        by: ["chain", "tokenAddress"],
        where,
        _count: { _all: true },
      }),
      me
        ? prisma.dexRocket.findMany({
            where: { ...where, userId: me.id },
            select: { chain: true, tokenAddress: true },
          })
        : Promise.resolve([]),
    ]);
    const counts: Record<string, number> = {};
    for (const g of grouped) {
      for (const id of byKey.get(`${g.chain}:${g.tokenAddress}`) ?? []) {
        counts[id] = g._count._all;
      }
    }
    const lit: string[] = [];
    for (const r of mine) {
      lit.push(...(byKey.get(`${r.chain}:${r.tokenAddress}`) ?? []));
    }
    return NextResponse.json({ counts, mine: lit });
  } catch (err) {
    if (!isLedgerMissing(err)) throw err;
    // Honest empty: no ledger, no rockets — every row reads 0, unlit.
    console.error(
      "[dex-rockets] DexRocket table missing — apply prisma/sql/2026-10-24-dex-rocket.sql"
    );
    return NextResponse.json({ counts: {}, mine: [] });
  }
}

const PostSchema = z.object({ id: z.string().min(1).max(160) });

/** The Sigma creator behind a market row, or null. Explicit selects only:
 *  a default MarketToken select would trip any column schema.prisma
 *  declares ahead of its SQL (P2022). */
async function creatorIdFor(s: RocketSubject): Promise<string | null> {
  const lookup = launchLookupFor(s);
  if (!lookup) return null;
  const launch = await prisma.tokenLaunch.findFirst({
    where:
      "mint" in lookup
        ? { chain: lookup.chain, mint: lookup.mint }
        : {
            chain: lookup.chain,
            contractAddress: { equals: lookup.contractAddress, mode: "insensitive" },
          },
    select: { createdById: true },
  });
  return launch?.createdById ?? null;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Only a real market row is a subject: a fixture id or a made-up string
  // must never mint a diamond.
  const subject = parseRocketSubject(body.id);
  if (!subject) {
    return NextResponse.json({ error: "INVALID_SUBJECT" }, { status: 400 });
  }
  const flood = await rateLimit(`dex-rocket:${user.id}`, ROCKET_FLOOD_LIMIT);
  if (!flood.ok) {
    return NextResponse.json(
      { error: "RATE_LIMITED", retryAfterMs: flood.retryAfterMs },
      {
        status: 429,
        headers: { "retry-after": String(Math.ceil(flood.retryAfterMs / 1000)) },
      }
    );
  }
  // The token must be on the board: MarketToken is the screener's source, so
  // an id that resolves to no row is not something the user could have tapped.
  const token = await prisma.marketToken.findFirst({
    where: {
      chain: subject.chain,
      tokenAddress:
        subject.chain === "solana"
          ? subject.tokenAddress
          : { equals: subject.tokenAddress, mode: "insensitive" },
    },
    select: { id: true },
  });
  if (!token) {
    return NextResponse.json({ error: "UNKNOWN_TOKEN" }, { status: 404 });
  }
  const creatorId = rocketCreatorFor(await creatorIdFor(subject), user.id);
  const tokenWhere = { chain: subject.chain, tokenAddress: subject.tokenAddress };
  let already = false;
  try {
    await prisma.dexRocket.create({
      data: { userId: user.id, ...tokenWhere, creatorId },
    });
  } catch (err) {
    if (isLedgerMissing(err)) {
      console.error(
        "[dex-rockets] DexRocket table missing — apply prisma/sql/2026-10-24-dex-rocket.sql"
      );
      return NextResponse.json({ error: "LEDGER_UNAVAILABLE" }, { status: 503 });
    }
    // One rocket per user per token: the second tap (another tab, a race)
    // is the same rocket, already recorded. Idempotent, so the button stays
    // lit and nothing is rolled back.
    if (!isDuplicate(err)) throw err;
    already = true;
  }
  const count = await prisma.dexRocket.count({ where: tokenWhere });
  return NextResponse.json({
    ok: true,
    count,
    already,
    creatorCredited: !already && creatorId !== null,
  });
}
