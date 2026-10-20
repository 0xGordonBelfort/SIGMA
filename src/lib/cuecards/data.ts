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
  demoFairLaunches,
  demoPresales,
} from "@/lib/launchpad/demoLaunches";
import { demoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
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

import { bondingProgressPct, raisedNativeWhole } from "@/lib/launchpad/bondingProgress";
import { toFeeChain } from "@/lib/launchpad/fees";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";

// Graduation targets — mirror /api/terminal/board/route.ts and
// lib/launchpad/serialize.ts (PUMP_MAX presale raise target = 1000 SOL,
// fair-launch curve graduates at 116 SOL).
const PRESALE_TARGET_SOL = 1000;
// FAIR_GRADUATION_SOL lived here as 116 and is gone: the graduation point is
// per chain and belongs in one module. See bondingProgress.ts.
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
  chain: string;
  createdAt: Date;
  createdById: string | null;
  createdBy: { username: string; avatarUrl: string | null } | null;
};

const LAUNCH_SELECT = {
  mint: true,
  // ⚠️ SELECTED, OR EVERY ROW IS SOLANA. LaunchRow DECLARES `chain: string`
  // and this projection did not select it, so Prisma returned rows without the
  // column, `row.chain` was `undefined` at runtime, and `toFeeChain(undefined)`
  // returned "solana" for every launch on this surface — including a Robinhood
  // raise in WEI measured against 85 SOL. The chain-aware helper below was
  // added and fed a value that could never arrive.
  //
  // tsc could not see it: the rows are handed to toTokenVM/toPresaleVM through
  // an `as LaunchRow` cast, which asserts the field exists rather than checking.
  // Those casts are gone too.
  chain: true,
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
  // ⚠️ CHAIN-LOCAL, AND NO FABRICATED FALLBACK.
  // Two defects in four lines. The denominator was FAIR_GRADUATION_SOL = 116 —
  // a figure neither chain has ever used, and one that two other files in this
  // repo explicitly warn against reintroducing; the real points are 85 SOL and
  // 4.2 ETH. And when there was no curve data the bar fell back to
  // seededBondPct(mint), a HASH of the mint address mapped to 8-96%, so a real
  // Robinhood launch 4% along its curve rendered a confident invented "67%
  // bonded". An unknown percentage is "—", not a plausible-looking number.
  const bondPct = bondingProgressPct(toFeeChain(row.chain), row.raisedLamports, {
    graduated,
    // PUMP_MAX is a Solana-only presale mode, so its target is safely lamports.
    targetRawOverride:
      row.kind === "PUMP_MAX"
        ? BigInt(PRESALE_TARGET_SOL) * BigInt(LAMPORTS_PER_SOL)
        : null,
  });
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
    // `bondPct` stays a number because the card's layout depends on it, and
    // `bondIsReal` is what the renderers gate the LCD treatment on. The change
    // that matters: bondIsReal is now FALSE when the figure is unknown, where
    // it used to be true for a hash-seeded invention.
    bondPct: bondPct === null ? 0 : Math.round(bondPct),
    bondIsReal: bondPct !== null,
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
  // PUMP_MAX is a Solana-only presale mode, so the raw column is lamports here.
  // Going through the helper rather than a bare /1e9 keeps that assumption
  // stated in one place instead of implied by a magic divisor.
  const raisedSol = Math.max(0, raisedNativeWhole("solana", row.raisedLamports) ?? 0);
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

/* ── Demo stand-ins (the caller's `demo`) ──────────────────────────
 *
 * The TokenLaunch table is EMPTY in this environment (frozen database), so
 * every query below returns [] and both cue-card pages render their empty
 * state. These adapters map the canonical demo cohort
 * (src/lib/launchpad/demoLaunches.ts — the SAME table the Terminal board,
 * the trending rail and the DEX screener read) into the page's view models,
 * so a ticker carries the same market cap and creator on the cue card as it
 * does on the board.
 *
 * They return [] unless the page passes `demo` (these pages are dev-only
 * previews outside the (app) layout, so they pass DEMO_MODE), and every
 * caller only reaches them when its own query came back empty — one real
 * launch and the real launch wins.
 */

function demoTokenVM(l: FakeSigmaLaunch): TokenCueCardVM {
  const extras = demoExtrasFor(l.ticker);
  const graduated = l.phase === "graduated";
  return {
    kind: "token",
    mint: l.mint,
    name: l.name,
    ticker: l.ticker,
    imageUrl: l.logoUrl ?? null,
    marketCapUsd: l.marketCapUsd > 0 ? l.marketCapUsd : null,
    change24hPct: l.change24h,
    bondPct: graduated ? 100 : (extras.bond ?? seededBondPct(l.mint)),
    // A fixture curve is not indexer data — say so, exactly as the real
    // path does for launches the indexer has no raisedLamports for.
    bondIsReal: graduated,
    graduated,
    creatorLive: !!l.isLive,
    // The demo cast has no User row (this DB is frozen), so the handle must
    // NOT advertise itself as a real profile link — isReal:false keeps the
    // card from routing to a 404.
    creator: { handle: l.creator, avatarUrl: null, isReal: false },
    hearts: extras.hearts,
    diamonds: extras.diamonds,
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: l.launchedAt,
  };
}

function demoPresaleVM(l: FakeSigmaLaunch): PresaleCueCardVM {
  const extras = demoExtrasFor(l.ticker);
  const raisedSol = Math.max(0, l.raisedSol ?? 0);
  const target = l.graduationSol || PRESALE_TARGET_SOL;
  return {
    kind: "presale",
    mint: l.mint,
    name: l.name,
    ticker: l.ticker,
    imageUrl: l.logoUrl ?? null,
    raisedSol: Math.round(raisedSol),
    targetSol: target,
    bondPct: Math.round(Math.max(0, Math.min(100, (raisedSol / target) * 100))),
    creator: { handle: l.creator, avatarUrl: null, isReal: false },
    hearts: extras.hearts,
    diamonds: extras.diamonds,
    motif: extras.motif,
    hue: extras.hue,
    launchedAt: l.launchedAt,
  };
}

/** EMPTY unless `demo`. */
function demoCreatorCards(demo: boolean): TokenCueCardVM[] {
  if (!demo) return [];
  return demoFairLaunches(demo).map(demoTokenVM);
}

/** EMPTY unless `demo`. */
function demoPresaleCards(demo: boolean): PresaleCueCardVM[] {
  if (!demo) return [];
  return demoPresales(demo).map(demoPresaleVM);
}

/** EMPTY unless `demo`. Reuses the SAME fixture feed the Terminal's
 *  Predictions tab renders, so the cue grid and the tab can't disagree
 *  about a market's odds, volume or author. */
function demoMarketCards(demo: boolean): MarketCueCardVM[] {
  if (!demo) return [];
  return demoPredictionMarkets(demo).flatMap((m): MarketCueCardVM[] => {
    const yes = m.outcomes.find((o) => o.label.toLowerCase() === "yes");
    const no = m.outcomes.find((o) => o.label.toLowerCase() === "no");
    if (!yes || !no) return [];
    const yesPrice = Number(yes.currentPrice);
    const noPrice = Number(no.currentPrice);
    const extras = marketExtrasFor(m.slug);
    return [
      {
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
        // The fixture's author IS one of the canonical personas, but that
        // persona has no User row on this frozen DB — isReal:false so the
        // @handle never links to a 404.
        creator: {
          handle: m.createdBy?.username ?? extras.creatorHandle,
          avatarUrl: m.createdBy?.avatarUrl ?? null,
          isReal: false,
          badges: extras.creatorBadges,
        },
        hearts: m.heartCount ?? 0,
        diamonds: extras.diamonds,
        createdAt: m.createdAt ?? new Date().toISOString(),
        motif: extras.motif,
        hue: extras.hue,
      },
    ];
  });
}

/** Creators grid: TRADING tokens only — fair launches (LIVE|GRADUATED)
 *  plus graduated PUMP_MAX (a graduated pre-sale trades like any token).
 *  Active pre-sales are EXCLUDED — strict type-per-page separation (user
 *  review 2026-07-16); they render only on the Pre-Sales page. */
export async function getCreatorsGrid(demo: boolean): Promise<TokenCueCardVM[]> {
  const [rows, liveStreams] = await Promise.all([
    prisma.tokenLaunch.findMany({
      where: {
        OR: [
          { kind: "FAIR_LAUNCH", status: { in: ["LIVE", "GRADUATED"] } },
          { kind: "PUMP_MAX", status: "GRADUATED" },
        ],
        // Mixed-chain grid: Robinhood rows only from the active network
        // (the fragment's readonly OR copied into a mutable array for Prisma).
        AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }],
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
  if (rows.length === 0) return demoCreatorCards(demo);
  return rows.map((r) => toTokenVM(r, liveCreatorIds));
}

/** Pre-Sales page: active PUMP_MAX raises, biggest fill first. */
export async function getPresaleCards(demo: boolean): Promise<PresaleCueCardVM[]> {
  const rows = await prisma.tokenLaunch.findMany({
    where: { kind: "PUMP_MAX", status: { in: ["PENDING", "LIVE"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
    select: LAUNCH_SELECT,
    orderBy: [{ raisedLamports: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  if (rows.length === 0) return demoPresaleCards(demo);
  return rows.map((r) => toPresaleVM(r));
}

/** Prediction markets — real OPEN rows via the app's shared feed helper. */
export async function getMarketCards(demo: boolean): Promise<MarketCueCardVM[]> {
  const markets = await getOpenPredictionMarkets(demo);
  if (markets.length === 0) return demoMarketCards(demo);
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
