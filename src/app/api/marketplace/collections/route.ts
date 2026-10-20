// GET /api/marketplace/collections — the LIST feed behind the docking
// station's Collections module.
//
// Query: ?category=All|PFPs|404|TCG|Art|Gaming  &chain=all|Solana|Ethereum|Robinhood
//        &q=  &skip=  &take=
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO FILTERS, TWO DIFFERENT KINDS OF HONESTY
// ─────────────────────────────────────────────────────────────────────────────
// CATEGORY IS NOT A COLUMN. Collection has `tier` (a media tone — gold/blue/
// green, explicitly not a taxonomy) and `symbol`, and nothing else that says
// what a collection IS. So the pills cannot be a WHERE clause: rows are read,
// classified by heuristic over supply + trait-layer names + name, and filtered
// in Node. That is deterministic and useful, and it is NOT the same thing as a
// creator declaring their collection's category — GAP_CATEGORY carries the
// difference. The consequence a caller must handle: `total` for a category
// query describes the SCANNED WINDOW, not the table.
//
// CHAIN IS A COLUMN, AND IT IS NULL FOR MOST ROWS. Collection.chain is a
// nullable MintChain, null for every collection created before multi-chain
// minting and for every one that has not picked a chain — and a null-chain
// collection is a real, listable DB collection that no adapter will act on.
// So: a null-chain row appears under "all" and under NO specific chain, because
// it is genuinely on no chain. In the live database that is currently EVERY
// row, which means a specific-chain filter correctly returns nothing. The
// client must say why rather than looking broken — a correct filter that
// renders as an empty panel reads as a bug.
//
// ORDERED newest-first, and NOT by status. Postgres sorts an enum by
// DECLARATION order and CollectionStatus is declared (UPCOMING, LIVE,
// SOLD_OUT), so `status: "asc"` looks like "live first" and actually puts
// unreleased drops above live ones. That bug has already been fixed once in
// getCollections; ranking by status needs an explicit expression, not a lucky
// enum order.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  effectiveCollectionStatus,
  collectionClockFor,
} from "@/lib/collections/getCollections";
import { chainToDisplay, displayToChain } from "@/lib/marketplace/collection";
import { classifyCollection, matchesCategory } from "@/lib/marketplace/category";
import { deriveCollectionArt } from "@/lib/marketplace/art";
import { listingSource } from "@/lib/marketplace/listings";
import {
  GAP_CATEGORY,
  GAP_FLOOR,
  GAP_LISTINGS,
  GAP_SECONDARY_SALES,
  mergeGaps,
} from "@/lib/marketplace/gaps";
import type { MarketCategory, MarketChain, MarketGap } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;
const MAX_TAKE = 100;
/** How many rows a category query may scan before classifying. Bounded
 *  because classification happens in Node; 400 covers the whole table many
 *  times over today and keeps one panel render to one modest query. */
const CATEGORY_SCAN = 400;

export interface MarketCollectionCard {
  id: string;
  slug: string;
  name: string;
  symbol: string | null;
  verified: boolean;
  avatarUrl: string | null;
  bannerUrl: string | null;
  glyph: string;
  tier: "gold" | "blue" | "green" | null;
  items: number;
  minted: number;
  status: "UPCOMING" | "LIVE" | "SOLD_OUT";
  clockIso: string | null;
  chain: MarketChain | null;
  category: string;
  /** Synthesized for a viewer with the demo switch on — there is no Listing
   *  model — and null for everyone else. Stamped through `gaps`. */
  floorUsd: number | null;
  /** NULL, and it must stay null: a 24h change needs a price history that
   *  does not exist, and 0% would read as "flat", which is a claim. */
  change24hPct: number | null;
  vol24hUsd: number | null;
  art: { ground: string; wash: [string, string]; disc: string };
}

const SELECT = {
  id: true,
  slug: true,
  name: true,
  symbol: true,
  avatarUrl: true,
  bannerUrl: true,
  glyph: true,
  tier: true,
  supply: true,
  minted: true,
  verified: true,
  chain: true,
  description: true,
  mintStartsAt: true,
  mintEndsAt: true,
} as const;

export async function GET(req: Request) {
  await getCurrentUser();
  // The viewer's demo switch, read once for the request: it decides whether
  // the cards' floors come off the synthesized book (listings.ts) or are null.
  const demo = await getDemoMode();
  const { searchParams } = new URL(req.url);

  const category = (searchParams.get("category") ?? "All") as MarketCategory;
  const chainParam = searchParams.get("chain") ?? "all";
  const q = (searchParams.get("q") ?? "").trim().slice(0, 80);
  const skip = Math.max(0, Number(searchParams.get("skip") ?? 0) || 0);
  const take = Math.min(
    MAX_TAKE,
    Math.max(1, Number(searchParams.get("take") ?? PAGE_SIZE) || PAGE_SIZE)
  );

  const chain = chainParam === "all" ? null : displayToChain(chainParam);
  if (chainParam !== "all" && !chain) {
    return NextResponse.json(
      {
        error: "BAD_CHAIN",
        message: `Unknown chain "${chainParam}".`,
        supported: ["all", "Solana", "Ethereum", "Robinhood"],
      },
      { status: 400 }
    );
  }

  // Category needs classification, which needs the rows — so a category query
  // scans a window and pages in Node, while an unfiltered query pages in SQL.
  const classifying = category !== "All";

  // ── HARNESS ROWS ARE NOT PRODUCT, AND THEY LAND AT THE TOP ──────────
  // The founder found "Render Verify 1788146751464" sitting on the Trenches
  // NFTs board (2026-10-11) and read it as a render artifact. It is not: it
  // is a REAL Collection row. scripts/verify-render-worker.ts creates
  // `Render Verify <Date.now()>` and states the policy in its own header —
  // "CREATES REAL ROWS AND LEAVES THEM. Nothing here deletes anything." —
  // and scripts/verify-render-pagination.ts does the same on `scale-verify-`.
  // This query orders by createdAt desc, so the newest harness run is the
  // FIRST row on every surface reading this route.
  //
  // Two signals, and only two, both of them evidence rather than a guess:
  //
  //   1. THE `[TEST] ` NAME PREFIX — an explicit marker already present in
  //      the data. Note that no script in this repo writes it: the harness
  //      names its row `Scale Verify <stamp>`, yet the live row reads
  //      `[TEST] Scale Verify <stamp>`. Somebody went back and MARKED these
  //      rows rather than deleting them. Honouring that marker is reading an
  //      existing convention, not inventing one.
  //   2. THE TWO SLUG NAMESPACES OWNED BY HARNESS SCRIPTS IN THIS REPO, each
  //      traceable to the file that mints it (cited above).
  //
  // ⚠️ DELIBERATELY NOT FILTERED: rows that merely LOOK like tests. At the
  // time of writing the table also holds "Gas Abstraction Testbed" and three
  // "GAT …" rows, which carry no marker and trace to no script here. Guessing
  // a collection is fake from its name is how a real one disappears, so they
  // still serve and are reported to the founder instead.
  //
  // EXCLUDED ON THE READ, NOT DELETED — the rows remain in the database and
  // removing them is the founder's call; this pass touches no data. Filtering
  // here rather than in one panel covers every consumer at once (the Trenches
  // NFTs board, the dock's Collections module, the marketplace landing) and
  // keeps `total` honest, since the same `where` feeds the count.
  const where = {
    AND: [
      { name: { not: { startsWith: "[TEST] " } } },
      { slug: { not: { startsWith: "render-verify-" } } },
      { slug: { not: { startsWith: "scale-verify-" } } },
    ],
    ...(chain ? { chain } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { symbol: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  let rows: Awaited<ReturnType<typeof fetchRows>>;
  let total: number;
  try {
    [rows, total] = await Promise.all([
      fetchRows(where, classifying ? 0 : skip, classifying ? CATEGORY_SCAN : take),
      prisma.collection.count({ where }).catch(() => 0),
    ]);
  } catch (err) {
    console.error("[marketplace/collections] load failed:", err);
    // Degrade inside a 200 with an error beside empty data, so the dock can
    // tell a failed read from a filter that legitimately matched nothing.
    return NextResponse.json({
      collections: [],
      total: 0,
      skip,
      take,
      nextSkip: null,
      source: "empty",
      gaps: [] as MarketGap[],
      error: "READ_FAILED",
      message: "Could not read the collections list.",
    });
  }

  // ONE batched query for every layer name on the page — never per collection.
  const layerNames = new Map<string, string[]>();
  if (rows.length > 0) {
    const layers = await prisma.traitLayer
      .findMany({
        where: { collectionId: { in: rows.map((r) => r.id) } },
        select: { collectionId: true, name: true },
      })
      .catch(() => [] as { collectionId: string; name: string }[]);
    for (const l of layers) {
      const list = layerNames.get(l.collectionId) ?? [];
      list.push(l.name);
      layerNames.set(l.collectionId, list);
    }
  }

  const cards: MarketCollectionCard[] = [];
  for (const r of rows) {
    const cat = classifyCollection({
      name: r.name,
      symbol: r.symbol,
      description: r.description,
      supply: r.supply,
      layerNames: layerNames.get(r.id) ?? [],
      // The peg resolver is deliberately NOT consulted here: it is a per-row
      // token lookup, and the dock's list would turn into N queries to label a
      // category nobody filtered on. A pegged collection therefore classifies
      // by its art rather than as "404" in this list — recorded as a known
      // narrowing, not an oversight.
      pegged: false,
    });
    if (!matchesCategory(category, cat)) continue;

    const listings = listingSource(async () => r.supply, demo);
    const summary = await listings.summary(r.id);
    const status = effectiveCollectionStatus(r);

    cards.push({
      id: r.id,
      slug: r.slug,
      name: r.name,
      symbol: r.symbol,
      verified: r.verified,
      avatarUrl: r.avatarUrl,
      bannerUrl: r.bannerUrl,
      glyph: r.glyph,
      tier: (r.tier as MarketCollectionCard["tier"]) ?? null,
      items: r.supply,
      minted: r.minted,
      status,
      clockIso: collectionClockFor(r, status),
      chain: chainToDisplay(r.chain),
      category: cat,
      floorUsd: summary.floorUsd,
      change24hPct: null,
      vol24hUsd: null,
      art: deriveCollectionArt(r.slug),
    });
  }

  const page = classifying ? cards.slice(skip, skip + take) : cards;
  const effectiveTotal = classifying ? cards.length : total;

  return NextResponse.json({
    collections: page,
    total: effectiveTotal,
    skip,
    take,
    nextSkip: skip + take < effectiveTotal ? skip + take : null,
    /** True when `total` describes the scanned window rather than the table —
     *  see the category note in this file's header. */
    totalIsWindowed: classifying,
    source: "derived",
    gaps: mergeGaps([
      GAP_LISTINGS(demo),
      GAP_FLOOR(demo),
      GAP_SECONDARY_SALES(),
      GAP_CATEGORY(),
    ]),
  });
}

function fetchRows(where: object, skip: number, take: number) {
  return prisma.collection.findMany({
    where,
    orderBy: [{ createdAt: "desc" }],
    skip,
    take,
    select: SELECT,
  });
}
