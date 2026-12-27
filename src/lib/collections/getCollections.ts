import "server-only";

// Collections — server loader (Prisma → CollectionVM).
//
// Same rule as src/lib/auctions/getAuctions.ts: real rows first, and the demo
// cohort only ever renders for a viewer whose demo switch is on (`demo`, read
// by the route and passed in). A DB failure in production must NOT fall
// through to sample rows — fake drops that read as a live marketplace is the
// bagwork rule, and it applies here for the same reason (these carry a mint
// price).

import { prisma } from "@/lib/prisma";
import { demoCohortCollections } from "@/lib/diamonds/demoCohort";
import type { CollectionVM, CollectionCurrency } from "./types";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { getBadgesForUsers } from "@/lib/badges";
import { landingFixtureBySlug } from "./landingFixtures";

import { toDisplay, toRawUnits } from "./clientUnits";
export { toDisplay, toRawUnits };

const COLLECTION_SELECT = {
  id: true,
  slug: true,
  name: true,
  symbol: true,
  description: true,
  bannerUrl: true,
  avatarUrl: true,
  glyph: true,
  tier: true,
  currency: true,
  mintPrice: true,
  mintPriceMicroUsd: true,
  supply: true,
  minted: true,
  status: true,
  mintStartsAt: true,
  mintEndsAt: true,
  hearts: true,
  diamonds: true,
  verified: true,
  onChain: true,
  collectionMint: true,
  chain: true,
  contractAddress: true,
  royaltyBps: true,
  mintDelegate: true,
  compressed: true,
  createdById: true,
  createdBy: {
    select: { id: true, username: true, displayName: true, avatarUrl: true },
  },
} as const;

type Row = {
  id: string;
  slug: string;
  name: string;
  symbol: string;
  description: string | null;
  bannerUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
  tier: string | null;
  currency: string;
  mintPrice: bigint;
  mintPriceMicroUsd: bigint | null;
  supply: number;
  minted: number;
  status: string;
  mintStartsAt: Date | null;
  mintEndsAt: Date | null;
  hearts: number;
  diamonds: number;
  verified: boolean;
  onChain: boolean;
  collectionMint: string | null;
  chain: string | null;
  contractAddress: string | null;
  royaltyBps: number;
  mintDelegate: string | null;
  compressed: boolean;
  createdById: string;
  createdBy: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
};

/** The status a viewer should SEE, derived rather than read.
 *
 *  Collection.status is written once at create and no code path ever
 *  transitions it — there is no cron, no mint handler, nothing. Trusting the
 *  column would leave a drop reading "UPCOMING" forever after its window
 *  opened, and "LIVE" forever after it closed or sold out.
 *
 *  Deriving it here makes the board correct without a scheduler. The column is
 *  kept as the creator's declared intent; this is the effective state, and the
 *  two only disagree because time passed.
 *
 *  SOLD_OUT wins over the clock: a drop that minted out is sold out even if
 *  its window is still open. */
function effectiveStatus(r: Row): CollectionVM["status"] {
  return effectiveCollectionStatus(r);
}

/** The same derivation, over the minimum set of fields it actually needs.
 *
 *  Exported so other readers of this table (the marketplace's collection
 *  loader) derive the status the SAME way instead of re-implementing it. A
 *  second copy of this function is how the board and the collection page
 *  would come to disagree about whether a drop is live. */
export function effectiveCollectionStatus(r: {
  minted: number;
  supply: number;
  mintStartsAt: Date | null;
  mintEndsAt: Date | null;
}): CollectionVM["status"] {
  if (r.minted >= r.supply) return "SOLD_OUT";
  const now = Date.now();
  if (r.mintStartsAt && now < r.mintStartsAt.getTime()) return "UPCOMING";
  // A CLOSED window is reported as SOLD_OUT even when supply remains. That is
  // the least-wrong of the three states CollectionVM has — there is no ENDED —
  // and it is terminal, which is the property the card's pill needs. Recorded
  // rather than glossed: a drop that closed with unsold supply is not
  // literally sold out, and adding an ENDED state would be the honest fix if
  // this ever needs to read precisely.
  if (r.mintEndsAt && now >= r.mintEndsAt.getTime()) return "SOLD_OUT";
  return "LIVE";
}

/** The VM carries ONE clock, driven by the EFFECTIVE status: UPCOMING counts
 *  down to the mint opening, LIVE to the mint closing, SOLD_OUT has no clock
 *  left to run. */
function clockFor(r: Row, status: CollectionVM["status"]): string | null {
  return collectionClockFor(r, status);
}

/** Exported twin of clockFor — same reason as effectiveCollectionStatus. */
export function collectionClockFor(
  r: { mintStartsAt: Date | null; mintEndsAt: Date | null },
  status: CollectionVM["status"]
): string | null {
  if (status === "UPCOMING") return r.mintStartsAt?.toISOString() ?? null;
  if (status === "LIVE") return r.mintEndsAt?.toISOString() ?? null;
  return null;
}

function toVM(r: Row, badges: Map<string, UserBadge[]>, viewerId: string | null): CollectionVM {
  const currency = r.currency as CollectionCurrency;
  const derived = effectiveStatus(r);
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    symbol: r.symbol,
    description: r.description,
    bannerUrl: r.bannerUrl,
    avatarUrl: r.avatarUrl,
    glyph: r.glyph,
    tier: (r.tier as CollectionVM["tier"]) ?? null,
    currency,
    mintPrice: toDisplay(r.mintPrice, currency),
    // No oracle call: micro-USD is already dollars, just scaled.
    mintPriceUsd:
      r.mintPriceMicroUsd != null ? Number(r.mintPriceMicroUsd) / 1_000_000 : null,
    supply: r.supply,
    minted: r.minted,
    status: derived,
    clockIso: clockFor(r, derived),
    hearts: r.hearts,
    diamonds: r.diamonds,
    // Operator-set curation check. The create route never accepts it from the
    // client, so this is always a platform decision — unlike Auction.verified,
    // which is hardcoded false precisely because nothing there proves anything.
    verified: r.verified,
    creator: {
      username: r.createdBy.username,
      displayName: r.createdBy.displayName,
      avatarUrl: r.createdBy.avatarUrl,
      badges: badges.get(r.createdById) ?? [],
    },
    viewerIsCreator: !!viewerId && r.createdById === viewerId,
    onChain: r.onChain,
    collectionMint: r.collectionMint,
    chain: (r.chain as CollectionVM["chain"]) ?? null,
    contractAddress: r.contractAddress,
    royaltyBps: r.royaltyBps,
    publicMint: !!r.mintDelegate,
    // Real rows are never `demo`. useCollectionHeart short-circuits its write
    // on demo:true, so mislabelling here would silently stop hearts persisting.
    demo: false,
  };
}

/** 48 per page — the same window the item grid uses, so the board and the
 *  grid inside a collection page at the same rate. */
export const COLLECTIONS_PAGE_SIZE = 48;

/**
 * Harness rows are not product: the same two evidence-based signals
 * /api/marketplace/collections excludes (see its HARNESS ROWS note) — the
 * `[TEST] ` name marker and the two slug namespaces the render-verify and
 * scale-verify scripts mint. Excluded on the READ only; the rows stay in the
 * database and still resolve by slug (getCollectionBySlug is unfiltered).
 * GET /api/collections used to list them publicly (e2e M2).
 */
export const HARNESS_COLLECTION_EXCLUSION = {
  AND: [
    { name: { not: { startsWith: "[TEST] " } } },
    { slug: { not: { startsWith: "render-verify-" } } },
    { slug: { not: { startsWith: "scale-verify-" } } },
  ],
};

/**
 * The board's total, under the same harness exclusion as its rows — an
 * unfiltered `prisma.collection.count()` still leaks the harness-row count
 * (e.g. total 21 against 8 listed). Answers 0 on a DB error, like the old
 * inline count did.
 */
export async function countCollections(): Promise<number> {
  return prisma.collection
    .count({ where: HARNESS_COLLECTION_EXCLUSION })
    .catch(() => 0);
}

async function fetchRows(skip: number, take: number): Promise<Row[]> {
  return (await prisma.collection.findMany({
    where: HARNESS_COLLECTION_EXCLUSION,
    // SOLD_OUT stays on the board — a sold-out drop is still a real listing
    // and the card has a pill for it.
    //
    // Ordered by createdAt ONLY. `status: "asc"` looked like "live first" but
    // Postgres sorts an enum by DECLARATION order, and this one is declared
    // (UPCOMING, LIVE, SOLD_OUT) — so it actually put unreleased drops above
    // live ones. Ranking by status needs an explicit expression, not a lucky
    // enum order; newest-first is the honest ordering until the board asks
    // for something else.
    orderBy: [{ createdAt: "desc" }],
    skip,
    take,
    select: COLLECTION_SELECT,
  })) as Row[];
}

/**
 * One PAGE of the collections board.
 *
 * The old signature had a hardcoded `take: 60` and no way to ask for more,
 * which silently capped the board at 60 collections forever — the 61st was
 * unreachable, not slow. Paged from here so the board grows past its first
 * screen, with a ceiling so a caller cannot ask for the whole table.
 */
export async function getCollections(
  viewerId: string | null,
  demo: boolean,
  opts: { skip?: number; take?: number } = {}
): Promise<CollectionVM[]> {
  const skip = Math.max(0, Math.floor(opts.skip ?? 0));
  const take = Math.min(200, Math.max(1, Math.floor(opts.take ?? COLLECTIONS_PAGE_SIZE)));
  let rows: Row[];
  try {
    rows = await fetchRows(skip, take);
  } catch (err) {
    // Table missing or DB down. Return empty rather than demo rows — see the
    // header. The Collections tab renders its own "no collections yet" state.
    console.error(
      "[collections] load failed:",
      err instanceof Error ? err.message : err
    );
    return [];
  }

  // The demo fallback is for an EMPTY BOARD, not an empty page. Past the first
  // page, no rows means the end of the list — seeding demo collections there
  // would append fabricated drops to the bottom of a real board.
  if (rows.length === 0) return skip === 0 && demo ? demoCohortCollections(demo) : [];

  let badgeMap = new Map<string, UserBadge[]>();
  try {
    badgeMap = await getBadgesForUsers(
      Array.from(new Set(rows.map((r) => r.createdById)))
    );
  } catch {
    // Badges are decoration; a badge outage must not empty the board.
  }
  return rows.map((r) => toVM(r, badgeMap, viewerId));
}

export async function getCollectionBySlug(
  slug: string,
  viewerId: string | null
): Promise<CollectionVM | null> {
  let row: Row | null;
  try {
    row = (await prisma.collection.findUnique({
      where: { slug },
      select: COLLECTION_SELECT,
    })) as Row | null;
  } catch {
    return null;
  }
  if (!row) return null;
  let badgeMap = new Map<string, UserBadge[]>();
  try {
    badgeMap = await getBadgesForUsers([row.createdById]);
  } catch {
    /* decoration only */
  }
  return toVM(row, badgeMap, viewerId);
}

/**
 * The page for a SAMPLE collection — the marketplace's mock cards open
 * /collections/[slug] like real ones (founder 2026-11-10), so the slugs they
 * carry have to resolve to something other than a 404.
 *
 * Only for a viewer whose demo switch is on (`demo`, read by the page and
 * passed in) — the same gate the cards themselves sit behind — and only
 * AFTER the real lookup missed, so a sample can never shadow a real
 * collection that takes its slug. The demo cohort (the Diamonds-tab board)
 * is searched first, then the Collections tab's landing fixtures.
 *
 * Marked `demo: true`: the page renders no chain panel, no mint, no item
 * grid and no community for it, because nothing sits behind it to read or
 * write. Money it cannot know stays absent (mintPriceUsd undefined → "—").
 */
export const LANDING_SAMPLE_WORDS = "Sample collection — demo data, not a live drop.";

export function demoCollectionBySlug(slug: string, demo: boolean): CollectionVM | null {
  if (!demo) return null;
  const cohort = demoCohortCollections(demo).find((c) => c.slug === slug);
  if (cohort) return cohort;
  const f = landingFixtureBySlug(slug);
  if (!f) return null;
  return {
    id: `demo-landing-${f.id}`,
    slug: f.slug,
    name: f.name,
    description: LANDING_SAMPLE_WORDS,
    bannerUrl: f.bannerUrl,
    avatarUrl: f.avatarUrl,
    glyph: f.glyph,
    tier: f.tier,
    currency: "SOL",
    mintPrice: 0,
    supply: f.items,
    minted: f.minted,
    status: f.minted >= f.items ? "SOLD_OUT" : "LIVE",
    clockIso: null,
    hearts: 0,
    diamonds: 0,
    verified: f.verified,
    creator: { username: "sigma", avatarUrl: null, badges: [] },
    viewerIsCreator: false,
    demo: true,
  };
}
