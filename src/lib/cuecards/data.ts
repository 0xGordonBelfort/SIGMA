// Server-side data for the cue-card token pages (/token-pages-preview/*).
// REAL rows everywhere a table exists:
//   • Creator tokens + pre-sales → TokenLaunch (indexer aggregates: mcap,
//     24h change, holder count, raise totals) — same filter semantics as
//     /api/launchpad/live (tokens = LIVE|GRADUATED, presale = PUMP_MAX
//     PENDING|LIVE) and the same bonding derivation as /api/terminal/board
//     (raisedSol / graduationSol, graduated → 100). Each type renders ONLY
//     on its own page (strict separation, user review 2026-07-16).
//   • Prediction markets → getOpenPredictionMarkets(), the SAME shared
//     helper /prediction-markets renders from, so the cue cards and the
//     production page can never drift.
// Demo seeds (lib/cuecards/seeds.ts) fill only the fields no table has yet:
// hearts/diamonds baselines for launches, art motif/hue, creator identity
// for launches with no resolvable Sigma user, bonding % when the indexer
// has no curve data.

import { prisma } from "@/lib/prisma";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";
import {
  demoExtrasFor,
  marketExtrasFor,
  seededBondPct,
} from "./seeds";
import { endsLabel, titleCaseCategory } from "./marketFormat";
import type {
  CueCreator,
  MarketCueCardVM,
  PresaleCueCardVM,
  TokenCueCardVM,
} from "./types";

// Graduation targets — mirror /api/terminal/board/route.ts and
// lib/launchpad/serialize.ts (PUMP_MAX presale raise target = 1000 SOL,
// fair-launch curve graduates at 116 SOL).
const PRESALE_TARGET_SOL = 1000;
const FAIR_GRADUATION_SOL = 116;
const LAMPORTS_PER_SOL = 1e9;

type LaunchRow = {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  kind: "PUMP_MAX" | "FAIR_LAUNCH";
  status: string;
  marketCapUsd: { toString(): string } | null;
  change24hPct: { toString(): string } | null;
  raisedLamports: bigint;
  createdAt: Date;
  createdById: string | null;
  createdBy: { username: string; avatarUrl: string | null } | null;
};

const LAUNCH_SELECT = {
  mint: true,
  name: true,
  ticker: true,
  imageUrl: true,
  kind: true,
  status: true,
  marketCapUsd: true,
  change24hPct: true,
  raisedLamports: true,
  createdAt: true,
  createdById: true,
  createdBy: { select: { username: true, avatarUrl: true } },
} as const;

function creatorOf(row: LaunchRow, demoHandle: string): CueCreator {
  return row.createdBy
    ? {
        handle: row.createdBy.username,
        avatarUrl: row.createdBy.avatarUrl,
        isReal: true,
      }
    : { handle: demoHandle, avatarUrl: null, isReal: false };
}

function toTokenVM(row: LaunchRow, liveCreatorIds: Set<string>): TokenCueCardVM {
  const extras = demoExtrasFor(row.ticker);
  const graduated = row.status === "GRADUATED";
  const raisedSol = Number(row.raisedLamports) / LAMPORTS_PER_SOL;
  const target =
    row.kind === "PUMP_MAX" ? PRESALE_TARGET_SOL : FAIR_GRADUATION_SOL;
  const hasCurveData = raisedSol > 0;
  const bondPct = graduated
    ? 100
    : hasCurveData
      ? Math.max(0, Math.min(100, (raisedSol / target) * 100))
      : (extras.bond ?? seededBondPct(row.mint));
  return {
    kind: "token",
    mint: row.mint,
    name: row.name,
    ticker: row.ticker,
    imageUrl: row.imageUrl,
    marketCapUsd:
      row.marketCapUsd != null ? Number(row.marketCapUsd) : null,
    change24hPct:
      row.change24hPct != null ? Number(row.change24hPct) : 0,
    bondPct: Math.round(bondPct),
    bondIsReal: graduated || hasCurveData,
    graduated,
    creatorLive:
      row.createdById != null
        ? liveCreatorIds.has(row.createdById)
        : extras.live,
    creator: creatorOf(row, extras.demoHandle),
    hearts: extras.hearts,
    diamonds: extras.diamonds,
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: row.createdAt.toISOString(),
  };
}

function toPresaleVM(row: LaunchRow): PresaleCueCardVM {
  const extras = demoExtrasFor(row.ticker);
  const raisedSol = Math.max(0, Number(row.raisedLamports) / LAMPORTS_PER_SOL);
  return {
    kind: "presale",
    mint: row.mint,
    name: row.name,
    ticker: row.ticker,
    imageUrl: row.imageUrl,
    raisedSol: Math.round(raisedSol),
    targetSol: PRESALE_TARGET_SOL,
    bondPct: Math.round(
      Math.max(0, Math.min(100, (raisedSol / PRESALE_TARGET_SOL) * 100))
    ),
    creator: creatorOf(row, extras.demoHandle),
    hearts: extras.hearts,
    diamonds: extras.diamonds,
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: row.createdAt.toISOString(),
  };
}

/** Creators grid: TRADING tokens only — fair launches (LIVE|GRADUATED)
 *  plus graduated PUMP_MAX (a graduated pre-sale trades like any token).
 *  Active pre-sales are EXCLUDED — strict type-per-page separation (user
 *  review 2026-07-16); they render only on the Pre-Sales page. */
export async function getCreatorsGrid(): Promise<TokenCueCardVM[]> {
  const [rows, liveStreams] = await Promise.all([
    prisma.tokenLaunch.findMany({
      where: {
        OR: [
          { kind: "FAIR_LAUNCH", status: { in: ["LIVE", "GRADUATED"] } },
          { kind: "PUMP_MAX", status: "GRADUATED" },
        ],
      },
      select: LAUNCH_SELECT,
      orderBy: [{ marketCapUsd: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 100,
    }),
    prisma.stream.findMany({
      where: { status: "LIVE" },
      select: { creatorId: true },
    }),
  ]);
  const liveCreatorIds = new Set(liveStreams.map((s) => s.creatorId));
  return rows.map((r) => toTokenVM(r as LaunchRow, liveCreatorIds));
}

/** Pre-Sales page: active PUMP_MAX raises, biggest fill first. */
export async function getPresaleCards(): Promise<PresaleCueCardVM[]> {
  const rows = await prisma.tokenLaunch.findMany({
    where: { kind: "PUMP_MAX", status: { in: ["PENDING", "LIVE"] } },
    select: LAUNCH_SELECT,
    orderBy: [{ raisedLamports: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  return rows.map((r) => toPresaleVM(r as LaunchRow));
}

/** Prediction markets — real OPEN rows via the app's shared feed helper. */
export async function getMarketCards(): Promise<MarketCueCardVM[]> {
  const markets = await getOpenPredictionMarkets();
  // getOpenPredictionMarkets doesn't join the author — one lean batch query
  // fills the creator row (real Sigma users; markets always have one).
  const creators = await prisma.predictionMarket.findMany({
    where: { id: { in: markets.map((m) => m.id) } },
    select: {
      id: true,
      createdBy: { select: { username: true, avatarUrl: true } },
    },
  });
  const creatorById = new Map(
    creators.map((c) => [c.id, c.createdBy] as const)
  );

  return markets
    .map((m): MarketCueCardVM | null => {
      const yes = m.outcomes.find((o) => o.label.toLowerCase() === "yes");
      const no = m.outcomes.find((o) => o.label.toLowerCase() === "no");
      // The cue card is the BINARY grammar — skip malformed/multi rows.
      if (!yes || !no) return null;
      const yesPrice = Number(yes.currentPrice);
      const noPrice = Number(no.currentPrice);
      const extras = marketExtrasFor(m.slug);
      const author = creatorById.get(m.id);
      return {
        kind: "market",
        id: m.id,
        slug: m.slug,
        question: m.question,
        imageUrl: m.imageUrl,
        category: titleCaseCategory(m.category),
        volumeUsd: Number(m.volumeUsdc),
        endsLabel: endsLabel(m.closesAt),
        yesPct: Math.round(yesPrice * 100),
        yesPriceUsd: yesPrice,
        noPriceUsd: noPrice,
        winningSide: yesPrice >= noPrice ? "YES" : "NO",
        creator: author
          ? {
              handle: author.username,
              avatarUrl: author.avatarUrl,
              isReal: true,
            }
          : {
              // Round 23: the SAME deterministic demo market-maker
              // identity the client adapter derives (seeds.ts) — real
              // authors above always win.
              handle: extras.creatorHandle,
              avatarUrl: null,
              isReal: false,
              badges: extras.creatorBadges,
            },
        hearts: m.heartCount ?? 0,
        diamonds: extras.diamonds,
        // Round 24: the feed carries no createdAt — seeded age.
        createdAt: new Date(Date.now() - extras.ageMs).toISOString(),
        motif: extras.motif,
        hue: extras.hue,
      };
    })
    .filter((m): m is MarketCueCardVM => m !== null);
}
