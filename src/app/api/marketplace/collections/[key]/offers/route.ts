// The Offers tab and the NFT modal's Make Offer drawer.
//
//   GET    — the offer book, trait demand, totals, and the viewer's own offers
//   POST   — place a collection / trait / item offer
//   DELETE — cancel one of the viewer's own offers
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT AN OFFER IS HERE, PRECISELY
// ─────────────────────────────────────────────────────────────────────────────
// A COLLECTION OFFER IS ONE OFFER THAT ANY HOLDER CAN FILL, and one acceptance
// fills ONE item. It is not an offer per item, and it is not an offer that
// clears the whole collection: `quantity` is how many fills it is good for and
// `remaining` counts down. Stated here because "make collection offer" reads
// naturally as either of the other two.
//
// An ITEM OFFER IS NORMALLY BELOW THE FLOOR, and the route does not object.
// Above the floor you would simply buy the floor, so a below-floor price is the
// whole point of bidding on one piece rather than sweeping. The only price
// validation is that it is positive and finite.
//
// ⚠️ USD ONLY. NO SETTLEMENT ASSET APPEARS IN THE BODY OR THE RESPONSE, AND
// NONE MAY BE ADDED. Sigma's front end is denominated in USD; the real asset is
// USDC on Solana and whatever the user holds is swapped in the background
// before the instruction fires. An earlier design pass put "wSOL / WETH" on
// these forms, reasoning from OpenSea and Magic Eden — right about them, wrong
// about this product, because it leaked the settlement leg into the one surface
// whose job is to hide it. The underlying appears in exactly one place: when
// the viewer flips the currency toggle themselves.
//
// ⚠️ THE BOOK IS PROCESS MEMORY. It dies on restart, resets on Next's dev HMR,
// is per-serverless-instance, and escrows nothing — so the store REFUSES to
// fill an offer on purpose. A user can place, see, own and cancel an offer, and
// will lose it on the next deploy. That is the honest ceiling under the
// no-migrations constraint; GAP_OFFERS and GAP_NFT_SETTLEMENT carry it to the
// surface so the drawer can say so rather than implying durability.

import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import { listingSource } from "@/lib/marketplace/listings";
import {
  offerSource,
  validateOffer,
  MAX_OFFER_DAYS,
  MAX_OFFER_QUANTITY,
  DEFAULT_OFFER_DAYS,
  offerGaps,
  type OfferRecord,
} from "@/lib/marketplace/offers";
import { identitiesForUsers, anonymousIdentity } from "@/lib/marketplace/identity";
import { ROUTE_MESSAGES } from "@/lib/marketplace/copy";
import { traitCounts } from "@/lib/marketplace/items";
import { prisma } from "@/lib/prisma";
import type {
  MarketIdentity,
  MarketOffer,
  MarketOfferLevel,
  MarketOffers,
  MarketTraitOffer,
} from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Error codes are a CLIENT CONTRACT — the drawer switches on them to decide
 *  which field to mark — so each distinct cause gets its own code and a human
 *  sentence beside it. */
const MESSAGES: Record<string, string> = {
  PRICE_TOO_LOW: "Enter an offer above $0.01.",
  PRICE_TOO_HIGH: "That offer is larger than this marketplace accepts.",
  BAD_DURATION: `Pick a duration between an hour and ${MAX_OFFER_DAYS} days.`,
  BAD_QUANTITY: `Quantity must be a whole number from 1 to ${MAX_OFFER_QUANTITY}. An item offer is always for one item.`,
  TRAIT_REQUIRED: "A trait offer needs a trait.",
  ITEM_REQUIRED: "An item offer needs an item.",
};

const CreateSchema = z.object({
  /** collection = any item; trait = any item carrying traitKey; item = one. */
  scope: z.enum(["collection", "trait", "item"]),
  /** `<category>:<value>`, required when scope is "trait". */
  traitKey: z.string().trim().max(200).nullish(),
  /** 0-based GeneratedItem.index, required when scope is "item". */
  itemIndex: z.number().int().min(0).max(1_000_000).nullish(),
  /** WHOLE USD. Never a native-token amount — see the header. */
  priceUsd: z.number().positive().finite().max(1e9),
  /** How many items the offer is good for. One acceptance fills one. */
  quantity: z.number().int().min(1).max(MAX_OFFER_QUANTITY).optional(),
  durationDays: z.number().positive().finite().max(MAX_OFFER_DAYS).default(DEFAULT_OFFER_DAYS),
});

const CancelSchema = z.object({ offerId: z.string().trim().min(1).max(120) });

function toVM(r: OfferRecord, bidder: MarketIdentity): MarketOffer {
  return {
    id: r.id,
    scope: r.scope,
    traitKey: r.traitKey,
    itemIndex: r.itemIndex,
    priceUsd: r.priceUsd,
    quantity: r.quantity,
    remaining: r.remaining,
    bidder,
    createdIso: r.createdAt.toISOString(),
    expiresIso: r.expiresAt.toISOString(),
    status: r.status,
  };
}

/** Group the store's records into the price LEVELS the book renders.
 *
 *  Keyed by price AND trait: two bids at the same price for different traits
 *  are different demand and must not be summed into one row — that would make
 *  a trait bid look like a collection bid, which is the one distinction this
 *  tab exists to show. */
function toBook(
  rows: OfferRecord[],
  identities: Map<string, MarketIdentity>
): MarketOfferLevel[] {
  const levels = new Map<string, MarketOfferLevel>();
  for (const r of rows) {
    const key = `${r.priceUsd}|${r.traitKey ?? ""}`;
    let lvl = levels.get(key);
    if (!lvl) {
      lvl = {
        priceUsd: r.priceUsd,
        traitKey: r.traitKey,
        // The label is the VALUE half: the book's column already says which
        // category, and "Crown" reads better than "Headwear:Crown" in a cell.
        traitLabel: r.traitKey ? (r.traitKey.split(":")[1] ?? r.traitKey) : null,
        offers: 0,
        quantity: 0,
        volumeUsd: 0,
        bidders: [],
      };
      levels.set(key, lvl);
    }
    lvl.offers += 1;
    lvl.quantity += r.remaining;
    lvl.volumeUsd += r.priceUsd * r.remaining;
    const who = r.bidderUserId ? identities.get(r.bidderUserId) : null;
    // Cap the avatar stack at six: the design stacks a handful and counts the
    // rest, and resolving a hundred identities for one row is wasted work.
    if (lvl.bidders.length < 6) {
      lvl.bidders.push(who ?? anonymousIdentity(r.bidderWallet));
    }
  }
  // Descending by price — the top bid leads, which is what a book means.
  return [...levels.values()].sort((a, b) => b.priceUsd - a.priceUsd);
}

/** Per-trait demand, richest first, with REAL rarity from the distribution. */
function toTraitOffers(
  rows: OfferRecord[],
  counts: Map<string, number>,
  total: number
): MarketTraitOffer[] {
  const byTrait = new Map<string, MarketTraitOffer>();
  for (const r of rows) {
    if (!r.traitKey) continue;
    const i = r.traitKey.indexOf(":");
    const category = i > 0 ? r.traitKey.slice(0, i) : r.traitKey;
    const value = i > 0 ? r.traitKey.slice(i + 1) : "";
    let hit = byTrait.get(r.traitKey);
    if (!hit) {
      const n = counts.get(r.traitKey) ?? 0;
      hit = {
        traitKey: r.traitKey,
        category,
        value,
        // Real when the trait exists in this collection's distribution; 0 when
        // the book carries a trait the collection does not have (the seeded
        // book is generic, so this is the normal case on a cold collection).
        rarityPct: total > 0 ? (n / total) * 100 : 0,
        topOfferUsd: r.priceUsd,
        volumeUsd: 0,
        offers: 0,
      };
      byTrait.set(r.traitKey, hit);
    }
    hit.topOfferUsd = Math.max(hit.topOfferUsd, r.priceUsd);
    hit.volumeUsd += r.priceUsd * r.remaining;
    hit.offers += 1;
  }
  return [...byTrait.values()].sort((a, b) => b.topOfferUsd - a.topOfferUsd);
}

/** `demo` is the viewer's demo switch: on, the seeded levels are merged under
 *  the users' offers; off, the book is the offers users placed and nothing
 *  else (offers.ts). */
async function load(
  collectionId: string,
  viewerId: string | null,
  demo: boolean
): Promise<MarketOffers> {
  const supply = await prisma.collection
    .findUnique({ where: { id: collectionId }, select: { supply: true } })
    .then((c) => c?.supply ?? 0)
    .catch(() => 0);

  const listings = listingSource(async () => supply, demo);
  const offers = offerSource(
    async () => (await listings.summary(collectionId)).floorUsd,
    demo
  );

  const rows = await offers.list(collectionId);
  const { counts, total } = await traitCounts(collectionId);

  const bidderIds = [...new Set(rows.map((r) => r.bidderUserId).filter(Boolean))] as string[];
  const identities = await identitiesForUsers(bidderIds);

  const book = toBook(rows, identities);
  const mineRows = viewerId ? await offers.mine(collectionId, viewerId) : [];

  return {
    book,
    traitOffers: toTraitOffers(rows, counts, total),
    totals: {
      count: rows.reduce((s, r) => s + r.remaining, 0),
      volumeUsd: rows.reduce((s, r) => s + r.priceUsd * r.remaining, 0),
      // null, not 0, on an empty book: no offers means there is no top offer,
      // and $0.00 would read as a standing bid of nothing.
      topOfferUsd: book.length ? book[0].priceUsd : null,
    },
    mine: mineRows.map((r) =>
      toVM(r, (r.bidderUserId ? identities.get(r.bidderUserId) : null) ?? anonymousIdentity(null))
    ),
    source: offers.source,
    gaps: offerGaps(demo),
  };
}

export async function GET(_req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }
  // Signed-out viewers see the book with an empty `mine` — browsing offers is
  // not a privileged action.
  const user = await getCurrentUser();
  const demo = await getDemoMode();
  try {
    return NextResponse.json({ offers: await load(resolved.id, user?.id ?? null, demo) });
  } catch (err) {
    console.error("[marketplace/offers] load failed:", err);
    return NextResponse.json({
      offers: null,
      error: "READ_FAILED",
      message: "Could not read the offer book.",
    });
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }

  const input = {
    collectionId: resolved.id,
    scope: body.scope,
    traitKey: body.traitKey ?? null,
    itemIndex: body.itemIndex ?? null,
    priceUsd: body.priceUsd,
    quantity: body.quantity,
    durationDays: body.durationDays,
    bidderUserId: user.id,
  };
  const invalid = validateOffer(input);
  if (invalid) {
    return NextResponse.json(
      { error: invalid, message: MESSAGES[invalid] ?? "That offer is not valid." },
      { status: 400 }
    );
  }

  // After validation and every cheap guard, immediately before the write.
  // NOTE: rateLimit's Map is per-instance and Vercel scales out, so this
  // reduces the ceiling rather than enforcing a global one — the same caveat
  // the rooms route states about its own read limiter.
  const limit = await rateLimit(`marketplace:offer:${user.id}`, {
    max: 20,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const supply = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: { supply: true } })
    .then((c) => c?.supply ?? 0)
    .catch(() => 0);
  // demo = false, never the viewer's switch: this WRITES into the book every
  // viewer reads, and a shared write never follows one viewer's demo content.
  // (create() touches only the users' book; the seeded levels are read-side.)
  const listings = listingSource(async () => supply, false);
  const offers = offerSource(
    async () => (await listings.summary(resolved.id)).floorUsd,
    false
  );

  try {
    const rec = await offers.create(input);
    return NextResponse.json({
      ok: true,
      offerId: rec.id,
      expiresIso: rec.expiresAt.toISOString(),
      // Carried on the WRITE response, not just the read, so the drawer can
      // tell the user the offer is not durable at the moment they place it.
      // Viewer copy, so it follows the VIEWER's switch — unlike the write
      // above, which never does.
      gaps: offerGaps(await getDemoMode()),
    });
  } catch (err) {
    console.error("[marketplace/offers] create failed:", err);
    return NextResponse.json(
      { error: "WRITE_FAILED", message: "Could not place that offer." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof CancelSchema>;
  try {
    body = CancelSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }

  const limit = await rateLimit(`marketplace:offer-cancel:${user.id}`, {
    max: 40,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const supply = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: { supply: true } })
    .then((c) => c?.supply ?? 0)
    .catch(() => 0);
  // The viewer's switch: a demo viewer cancelling a seeded level they can see
  // hears NOT_YOURS, anyone else (who never saw one) hears NOT_FOUND.
  const demo = await getDemoMode();
  const listings = listingSource(async () => supply, demo);
  const offers = offerSource(
    async () => (await listings.summary(resolved.id)).floorUsd,
    demo
  );

  const res = await offers.cancel(body.offerId, user.id);
  if (!res.ok) {
    const status = res.error === "NOT_FOUND" ? 404 : res.error === "NOT_YOURS" ? 403 : 400;
    return NextResponse.json(
      {
        error: res.error,
        message:
          res.error === "NOT_YOURS"
            ? "That offer belongs to someone else."
            : res.error === "NOT_ACTIVE"
              ? "That offer is no longer active."
              : // Dev: offers do not survive a restart — see GAP_OFFERS.
                ROUTE_MESSAGES.offerNotFound,
      },
      { status }
    );
  }
  return NextResponse.json({ ok: true });
}
