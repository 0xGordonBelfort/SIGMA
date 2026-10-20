// THE TRAIT BOARD — the collection page's Traits tab.
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS THE MOST TRUTHFUL SURFACE IN THE MARKETPLACE. SAY SO, AND KEEP IT.
// ─────────────────────────────────────────────────────────────────────────────
// Almost everything else on the collection page is downstream of a Listing
// model that does not exist: the floor, the listed count, the price sorts, the
// sweep, the best-deals rail. The trait distribution is NOT. Every item's
// assignment is a real row (GeneratedItem.traits), so a value's count and its
// rarity percentage are counted, not synthesized, and they stay correct the
// day listings land. Two of the four figures on a trait card are real; the
// other two (floor, top offer) are the usual secondary-market holes, and they
// are stamped rather than filled.
//
// WHAT THIS MODULE MAY AND MAY NOT READ
//   GET /api/collections/[id]/traits is creator-only ON PURPOSE: it returns
//   every TraitValue.imageUrl and every rarity WEIGHT, and public access
//   "would let anyone pre-compute the rarity table (and lift the art) before
//   mint". A public trait board may show a layer NAME, a value NAME and a
//   COUNT — which is exactly what this returns.
//
//   ⚠️ NEVER add a weight or a TraitValue.imageUrl to MarketTraitCard. The
//   count here is the OBSERVED distribution over pieces that already exist;
//   the weight is the generator's intent for pieces that do not. Publishing
//   the second is the leak. Publishing the first is the whole point of the
//   tab — and note it is strictly weaker: an observed count over a partly
//   generated collection tells you nothing about the unseen tail.
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE WINDOW, NOT ONE QUERY PER CARD
// ─────────────────────────────────────────────────────────────────────────────
// Each card carries a four-item mosaic. The obvious implementation — call
// getMarketItems once per card with a trait filter — would fire ONE WINDOWED
// QUERY PER TRAIT VALUE, and a PFP collection with eight layers of twenty-five
// values is two hundred of them, each of which internally re-counts the whole
// trait distribution and re-reads the mint catalog. That is the N+1 the house
// rules forbid, at its worst scale.
//
// So the board pulls ONE window of items (a single unfiltered getMarketItems
// call) and buckets it by trait in Node. Every card's samples, and every
// card's window floor, come out of that single pass.
//
// The window is ordered RAREST FIRST (rank-asc), which is not incidental: the
// rarest items are the ones carrying the rarest trait values, so a fixed-size
// window concentrated at that end gives the most coverage exactly to the cards
// that would otherwise have an empty mosaic. A card with no samples in the
// window renders without a mosaic; that is honest, and it is a display gap
// rather than a data gap — the count beside it is still the real count over
// the whole collection.

import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveCollectionKey, traitCategoriesFor } from "./collection";
import { getMarketItems, traitCounts, ITEMS_MAX_TAKE } from "./items";
import { listingSource } from "./listings";
import { offerSource } from "./offers";
import { GAP_LISTINGS, GAP_FLOOR, GAP_OFFERS, mergeGaps } from "./gaps";
import type {
  MarketItem,
  MarketTraitCard,
  MarketTraitCategory,
  MarketTraits,
} from "./types";

/** Items in the single bucketing window. Capped by the item spine's own
 *  ceiling — asking for more would be silently clamped there anyway, and
 *  pretending otherwise in this file is how a cap becomes invisible. */
const WINDOW = ITEMS_MAX_TAKE;

/** Mosaic size. Four, because the card's grid is 2×2 (MarketTraitCard.samples
 *  is documented as "up to four"). */
const SAMPLES_PER_CARD = 4;

/** Cards kept per category, rarest first.
 *
 *  PER CATEGORY and not per board, deliberately. A global cap applied after
 *  ordering would truncate whole trailing LAYERS (the board is grouped by
 *  category, so the last categories sit at the end of the list), and a
 *  Background layer vanishing because Headwear has four hundred values is a
 *  lie by omission. Capping inside each category drops only the COMMONEST
 *  values of an absurdly wide layer, which is the tail nobody filters on. */
const CARDS_PER_CATEGORY = 150;

/** Split `<label>:<value>` on the FIRST colon only.
 *
 *  A trait VALUE may legitimately contain a colon ("Sunglasses: Gold"), and a
 *  naive split would turn one value into a category. The key grammar is
 *  `label + ":" + value` with the label written by the creator's layer name,
 *  so the first colon is the only separator. This mirrors how the Items tab
 *  parses the same token, which is what makes a card's `key` directly usable
 *  as the grid's filter. */
function splitTraitKey(key: string): { category: string; value: string } | null {
  const i = key.indexOf(":");
  if (i <= 0 || i === key.length - 1) return null;
  return { category: key.slice(0, i), value: key.slice(i + 1) };
}

/**
 * The Traits tab.
 *
 * @param collectionKey collection id OR slug — the page addresses collections
 *   by slug while the dock and the modal carry an id, and resolveCollectionKey
 *   is the one place that ambiguity is settled.
 * @param demo the viewer's demo switch (the route's getDemoMode(), REQUIRED).
 *   On, the window floors come off the synthesized book and the seeded offer
 *   levels count toward each top offer; off, nothing is listed (every floor is
 *   null) and only offers users placed count. The counts are real either way.
 *
 * Returns null ONLY when no such collection exists (→ the route 404s). A
 * collection that exists but has not been generated returns an EMPTY board
 * with `source: "empty"`, which is a true answer and gets the tab's empty
 * state rather than fixtures.
 */
export async function getMarketTraits(
  collectionKey: string,
  demo: boolean
): Promise<MarketTraits | null> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  // Supply is read for ONE reason: it is what the listing source needs to
  // resolve a floor, and that floor is what places the seeded offer book.
  //
  // ⚠️ DO NOT shortcut this to 0. The offer book is memoized per collection in
  // process memory, so whichever surface touches a cold collection FIRST
  // decides where its levels sit. Handing the listing source a supply of zero
  // here would make the Traits tab seed the book off the fallback floor, and
  // the Offers tab — which seeds off the real one — would then be reading a
  // book that disagrees with its own header. Two tabs quoting different
  // markets for the same collection is exactly the class of bug this
  // directory's single-source rules exist to prevent.
  const supply = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: { supply: true } })
    .then((c) => c?.supply ?? 0)
    .catch(() => 0);

  // Four independent reads, so they go out together. None of them throws:
  // every helper here catches to an empty value, which is what keeps a DB blip
  // a degraded 200 rather than a 500 (house rule).
  //
  // The cost of that is that a FAILED read and an EMPTY one arrive looking
  // alike. traitCounts is the one case where they can still be told apart —
  // it degrades by returning an empty counts map while still reporting the
  // row `total` — and the source stamp at the bottom of this function leans
  // on exactly that. The others cannot be distinguished: an empty
  // declaredCategories may mean "no layers defined" or "the layer read
  // failed", and a null `page` the same. Those two only cost the board its
  // category chips and its mosaics, never a figure, so they degrade quietly
  // instead of being promoted into the payload.
  const [{ counts, total }, declaredCategories, page, listingSummary] =
    await Promise.all([
      traitCounts(resolved.id),
      traitCategoriesFor(resolved.id),
      // ONE window for the whole board. See this file's header.
      getMarketItems(resolved.slug, { skip: 0, take: WINDOW, sort: "rank-asc", demo }),
      listingSource(async () => supply, demo).summary(resolved.id),
    ]);

  // ── Bucket the window by trait, one pass ──
  //
  // Every item is visited once and pushed into one bucket per trait it
  // carries (≈8 for a PFP), so this is O(window × traits-per-item) — about
  // 1,600 pushes at the default window, versus the 200 database round trips
  // the per-card implementation would have cost.
  //
  // The whole bucket is retained, not just the first four: the mosaic needs
  // four, but the window floor below needs the cheapest LISTED member, which
  // is frequently not among the first four.
  const buckets = new Map<string, MarketItem[]>();
  for (const item of page?.items ?? []) {
    for (const t of item.traits) {
      const key = `${t.label}:${t.value}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(item);
      else buckets.set(key, [item]);
    }
  }

  // ── Trait-scoped offers, from the one source that holds them ──
  //
  // Read because it is CHEAP and because consistency matters more than purity
  // here: the offer store is process memory (no query, no network), and its
  // trait offers are keyed with the same `<label>:<value>` grammar as these
  // cards. If the board showed null while the Offers tab showed a trait bid on
  // Headwear:Crown, the two tabs would be describing different markets. So the
  // figure is read and stamped mocked, rather than withheld and unstamped.
  //
  // ⚠️ TRAIT-SCOPED OFFERS ONLY. A collection-wide offer is fillable with any
  // item and therefore technically applies to every trait — but folding it in
  // would print the SAME number on all 200 cards (collection bids sit at the
  // top of the book) and bury the only signal this column exists to show,
  // which is where demand is concentrated. The collection-wide bid is already
  // stated once, in the header and on the Offers tab. Item-scoped offers are
  // excluded too: resolving them would need itemIndex → traits for the whole
  // collection, which is the per-card read this module exists to avoid.
  const offers = offerSource(async () => listingSummary.floorUsd, demo);
  const topOfferByTrait = new Map<string, number>();
  // .catch for the same reason collection.ts's header read has one: the board
  // must survive the offer source throwing, and a null top-offer column is a
  // degraded card while a thrown read is a dead tab.
  const book = await offers.list(resolved.id).catch(() => []);
  for (const o of book) {
    if (o.scope !== "trait" || !o.traitKey) continue;
    const best = topOfferByTrait.get(o.traitKey);
    if (best == null || o.priceUsd > best) topOfferByTrait.set(o.traitKey, o.priceUsd);
  }

  // ── Build one card per observed trait value ──
  const cards: MarketTraitCard[] = [];
  for (const [key, count] of counts) {
    const split = splitTraitKey(key);
    // A malformed assignment (a layer name written with no value, a hand-
    // edited row) is skipped rather than rendered as a card with an empty
    // side. The count it contributed stays out of the board entirely, which
    // is better than a card whose key cannot round-trip to the Items filter.
    if (!split) continue;

    const bucket = buckets.get(key) ?? [];

    // The window floor: the cheapest LISTED item in the window carrying this
    // trait.
    //
    // ⚠️ TWO SEPARATE REASONS THIS IS NOT A TRUE TRAIT FLOOR, and both stay
    // true until listings are real:
    //   1. The prices are synthesized (GAP_LISTINGS / GAP_FLOOR). Never let
    //      one reach a path that moves money — the buy quote refuses on a
    //      mocked listing, and that refusal is the only guard.
    //   2. It is bounded by the window, so on a collection larger than the
    //      window it is the cheapest listed item AMONG THE RAREST N, which
    //      skews high. A real implementation does this as one grouped query
    //      over ACTIVE listings joined to the trait assignment and has no
    //      window at all.
    //
    // null when nothing in the bucket is listed — and note that null remains
    // the CORRECT answer once listings are real: a trait with no active
    // listing genuinely has no floor, and quoting the nearest number instead
    // would invent a price nobody can transact at.
    let floorUsd: number | null = null;
    for (const it of bucket) {
      if (!it.listed || it.priceUsd == null) continue;
      if (floorUsd == null || it.priceUsd < floorUsd) floorUsd = it.priceUsd;
    }

    cards.push({
      key,
      category: split.category,
      value: split.value,
      // REAL. Counted over every GeneratedItem in the collection, not over
      // the window — a trait's rarity is a property of the collection, and
      // counting it over 200 of 10,000 items would make the headline figure
      // on the most truthful tab a sampling artifact.
      count,
      // Denominator is the GENERATED population, which is `supply` once
      // generation finishes. Deliberately NOT `minted`: rarity is fixed when
      // the collection is generated and does not move as pieces sell, and
      // dividing by minted would print 1-of-1 rarities on a 1%-minted drop.
      pct: total > 0 ? (count / total) * 100 : 0,
      floorUsd,
      topOfferUsd: topOfferByTrait.get(key) ?? null,
      // Window order is rarest-item-first, so a mosaic leads with the most
      // interesting pieces carrying the trait rather than with #1–#4.
      samples: bucket.slice(0, SAMPLES_PER_CARD),
    });
  }

  // ── Categories: declared layers first, observed-only layers appended ──
  //
  // traitCategoriesFor is the authority and is already ordered by zIndex —
  // the artist's own stacking order, which is the order a creator thinks
  // about their layers in, and the order the Items sidebar renders its
  // accordions in. Its `count` is how many values the layer DEFINES.
  //
  // But a card can exist in a category that has no TraitLayer row: a
  // collection generated by an older path, an imported assignment, a layer
  // deleted after generation. Those cards must still be reachable, so the
  // observed-only categories are appended (alphabetically, for a stable
  // render) with their OBSERVED distinct-value count. Dropping them would
  // leave cards on the board with no chip to filter them by; mixing them into
  // the zIndex run would claim a stacking position nothing backs.
  const observedByCategory = new Map<string, Set<string>>();
  for (const c of cards) {
    const seen = observedByCategory.get(c.category);
    if (seen) seen.add(c.value);
    else observedByCategory.set(c.category, new Set([c.value]));
  }
  const declaredNames = new Set(declaredCategories.map((c) => c.name));
  const orphanCategories: MarketTraitCategory[] = [...observedByCategory.entries()]
    .filter(([name]) => !declaredNames.has(name))
    .map(([name, values]) => ({ name, count: values.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const categories: MarketTraitCategory[] = [...declaredCategories, ...orphanCategories];

  // ── Ordering: grouped by category, RAREST FIRST inside each ──
  //
  // Two decisions, both of them about what the tab is for.
  //
  // GROUPED BY CATEGORY, in the category order above, because the board is
  // read as a set of layers — "what backgrounds are there" — and a globally
  // rarity-sorted list interleaves eight layers and answers no question at
  // all. Categories not present in `categories` (which cannot happen, since
  // orphans were appended) sort last rather than being dropped.
  //
  // RAREST FIRST INSIDE A CATEGORY because rarity is why anyone opens this
  // tab: the 1-of-12 Crown is the card worth seeing, and alphabetical order
  // would bury it between Cap and Fedora. Ties break on the value name so the
  // board does not reshuffle between two reads of the same data — a grid that
  // reorders on refresh reads as a bug, and an unstable sort here would also
  // make the per-category cap drop a different tail each time.
  const categoryRank = new Map(categories.map((c, i) => [c.name, i]));
  cards.sort((a, b) => {
    const ca = categoryRank.get(a.category) ?? Number.MAX_SAFE_INTEGER;
    const cb = categoryRank.get(b.category) ?? Number.MAX_SAFE_INTEGER;
    if (ca !== cb) return ca - cb;
    if (a.count !== b.count) return a.count - b.count;
    return a.value.localeCompare(b.value);
  });

  // Per-category cap, applied after the sort so each category keeps its
  // rarest values. See CARDS_PER_CATEGORY for why this is not a global slice.
  const kept: MarketTraitCard[] = [];
  const perCategory = new Map<string, number>();
  for (const c of cards) {
    const n = perCategory.get(c.category) ?? 0;
    if (n >= CARDS_PER_CATEGORY) continue;
    perCategory.set(c.category, n + 1);
    kept.push(c);
  }

  return {
    cards: kept,
    categories,
    // "empty" is keyed on `total`, NOT on how many cards came out, and the
    // difference is load-bearing. traitCounts returns a non-zero total with an
    // EMPTY counts map when its aggregate fails (it degrades rather than
    // throwing, so the Items grid survives a bad read). Stamping "empty" off
    // `kept.length` would therefore relabel a failed distribution read as "this
    // collection genuinely has no traits" — the precise confusion the source
    // stamp exists to prevent. Zero items generated is a true empty board; zero
    // cards over a generated collection is a degraded one, and it stays
    // "derived" so the client reads it as a read that did not come back whole.
    //
    // "derived" rather than "db" because the distribution is computed per read
    // and stored nowhere, so it can disagree with a cached rarity table
    // (GeneratedItem.rarityScore was written at generation time against these
    // same assignments, which is why in practice they agree).
    source: total === 0 ? "empty" : "derived",
    gaps: mergeGaps(
      // Only the gaps this board actually hits. The counts and percentages
      // are REAL, so GAP_ITEM_MINT_LINK, GAP_TRANSFERS and GAP_SECONDARY_SALES
      // are deliberately NOT stamped here even though the embedded sample
      // items carry nulls from them — those fields belong to the item spine
      // and are reported by the items payload that owns them. Over-stamping
      // is as misleading as under-stamping: it would mark the one honest tab
      // on the page as unbacked and teach a reviewer to ignore the stamps.
      [GAP_LISTINGS(demo), GAP_FLOOR(demo), GAP_OFFERS(demo)]
    ),
  };
}
