import "server-only";

// Collections — server loader (Prisma → CollectionVM).
//
// Same rule as src/lib/auctions/getAuctions.ts: real rows first, and the demo
// cohort only ever renders under DEMO_MODE. A DB failure in production must
// NOT fall through to sample rows — fake drops that read as a live marketplace
// is the bagwork rule, and it applies here for the same reason (these carry a
// mint price).

import { prisma } from "@/lib/prisma";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoCohortCollections } from "@/lib/diamonds/demoCohort";
import type { CollectionVM, CollectionCurrency } from "./types";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { getBadgesForUsers } from "@/lib/badges";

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
  compressed: boolean;
  createdById: string;
  createdBy: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
};

/** The VM carries ONE clock. Which column feeds it depends on the state:
 *  UPCOMING counts down to the mint opening, LIVE to the mint closing, and a
 *  SOLD_OUT drop has no clock left to run. */
function clockFor(r: Row): string | null {
  if (r.status === "UPCOMING") return r.mintStartsAt?.toISOString() ?? null;
  if (r.status === "LIVE") return r.mintEndsAt?.toISOString() ?? null;
  return null;
}

function toVM(r: Row, badges: Map<string, UserBadge[]>, viewerId: string | null): CollectionVM {
  const currency = r.currency as CollectionCurrency;
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    bannerUrl: r.bannerUrl,
    avatarUrl: r.avatarUrl,
    glyph: r.glyph,
    tier: (r.tier as CollectionVM["tier"]) ?? null,
    currency,
    mintPrice: toDisplay(r.mintPrice, currency),
    supply: r.supply,
    minted: r.minted,
    status: r.status as CollectionVM["status"],
    clockIso: clockFor(r),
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
    // Real rows are never `demo`. useCollectionHeart short-circuits its write
    // on demo:true, so mislabelling here would silently stop hearts persisting.
    demo: false,
  };
}

async function fetchRows(): Promise<Row[]> {
  return (await prisma.collection.findMany({
    // SOLD_OUT stays on the board — a sold-out drop is still a real listing
    // and the card has a pill for it. Order: live drops first, then upcoming,
    // then sold out, newest within each.
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 60,
    select: COLLECTION_SELECT,
  })) as Row[];
}

export async function getCollections(viewerId: string | null): Promise<CollectionVM[]> {
  let rows: Row[];
  try {
    rows = await fetchRows();
  } catch (err) {
    // Table missing or DB down. Return empty rather than demo rows — see the
    // header. The Collections tab renders its own "no collections yet" state.
    console.error(
      "[collections] load failed:",
      err instanceof Error ? err.message : err
    );
    return [];
  }

  if (rows.length === 0) return DEMO_MODE ? demoCohortCollections() : [];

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
