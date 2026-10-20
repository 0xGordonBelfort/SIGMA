// GET /api/marketplace/collections/[key]/traits — the PUBLIC trait board.
//
// Serves the collection page's Traits tab: one card per observed trait value,
// with its real count and rarity percentage, its (synthesized) window floor,
// its (process-memory) top trait offer, and up to four sample items for the
// card's mosaic. `key` is a Collection id OR slug — the page addresses
// collections by slug, the dock and the NFT modal carry an id.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THIS IS THE PUBLIC BOARD. WHAT IT MAY SAY, AND WHAT IT MUST NEVER SAY.
// ─────────────────────────────────────────────────────────────────────────────
// There is already a traits endpoint: GET /api/collections/[id]/traits. That
// one is CREATOR-ONLY on purpose — it checks `collection.createdById !== userId`
// and refuses — because it returns the full recipe: every TraitValue.imageUrl
// and every rarity WEIGHT. Public access to those "would let anyone pre-compute
// the rarity table (and lift the art) before mint", which is a real attack on a
// drop that has not minted out: the art leaks, and the generator's intent for
// pieces that do not exist yet becomes a sniping edge.
//
// This route exists so the trait board can be public WITHOUT that leak. A
// public trait board may expose exactly three things about a trait:
//     • the LAYER NAME      (MarketTraitCard.category)
//     • the VALUE NAME      (MarketTraitCard.value)
//     • the OBSERVED COUNT  (MarketTraitCard.count, and pct derived from it)
//
// It must NEVER expose:
//     • a TraitValue.weight — the generator's intent, i.e. the rarity table for
//       the UNGENERATED tail. The observed count is strictly weaker and that is
//       the point: it says nothing about pieces that do not exist yet.
//     • a TraitValue.imageUrl — the layer asset itself. This is how the art
//       gets lifted pre-mint.
//
// Enforcement is structural rather than a filter here: this route calls
// getMarketTraits() and serializes MarketTraits verbatim, and NEITHER the
// MarketTraitCard type nor the loader carries a weight or a layer imageUrl at
// all. There is nothing to strip, which is the only version of this guarantee
// that survives a future edit. ⚠️ If you ever add a field to MarketTraitCard,
// check it against the three bullets above before it reaches this route.
//
// (The `samples[].imageUrl` a card carries is a different thing entirely: it is
// GeneratedItem.imageUrl — the COMPOSITED art of a finished piece, already
// public on the Items grid and in every item's metadata. The layer sources are
// what stay private.)
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS REAL IN THIS PAYLOAD
// ─────────────────────────────────────────────────────────────────────────────
//   REAL   card.count, card.pct, card.category, card.value, card.key,
//          categories[], card.samples[] (real GeneratedItem rows)
//   MOCK   card.floorUsd    — cheapest LISTED item in the loader's 200-item
//                             window, where `listed`/`priceUsd` are synthesized
//                             by listingSource(). GAP_LISTINGS + GAP_FLOOR.
//          card.topOfferUsd — best trait-scoped offer from offers.ts's
//                             process-memory book. GAP_OFFERS.
// The loader stamps those three gaps into `traits.gaps`, so a client can mark
// the two mocked columns without this route re-deciding anything. Read the
// stamps; do not infer provenance from the shape.
//
// ─────────────────────────────────────────────────────────────────────────────
// NO SESSION READ, AND THAT IS DELIBERATE
// ─────────────────────────────────────────────────────────────────────────────
// Every other marketplace READ takes an optional viewer (getCurrentUser, pass
// `user?.id ?? null` down) because the payload has a viewer-dependent slice —
// "my offers", "my holdings". The trait board has none: getMarketTraits takes
// a collection key and nothing else, and every figure on it is a property of
// the collection. So there is no session read at all, which is not a shortcut
// but the precondition for the cache below — a payload that varied by viewer
// could not be shared between them.
//
// The ONE viewer input is the demo switch (getDemoMode — a cookie, and a
// session read only when that cookie is set). It adds the synthesized floors
// and seeded offers, so a demo request bypasses the cache entirely and the
// cache only ever holds the real board.
//
// It is also never 401'd. This is a browse surface.
//
// ─────────────────────────────────────────────────────────────────────────────
// NO RATE LIMIT, AND WHY THE GUARDS BELOW ARE THE SUBSTITUTE
// ─────────────────────────────────────────────────────────────────────────────
// The house rule puts a rateLimit immediately before the first WRITE. This
// route writes nothing, and rate-limiting a public browse GET by IP would 429
// someone paging between tabs long before it inconvenienced a scraper.
//
// The board IS expensive, though — a jsonb_each_text GROUP BY over every
// GeneratedItem plus a 200-item window — so the cost is bounded three other
// ways instead: (1) an unknown key is 404'd after ONE indexed findFirst and
// before any of that work; (2) an absurd key is rejected before even that;
// (3) identical requests inside the TTL are served from a bounded in-process
// cache with inflight coalescing, so a burst on a trending collection produces
// one read.

import { NextResponse } from "next/server";
import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import { getMarketTraits } from "@/lib/marketplace/traits";
import { GAP_LISTINGS, GAP_FLOOR, GAP_OFFERS } from "@/lib/marketplace/gaps";
import type { MarketTraits } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Longest key we will spend a DB read on. A Collection id is a cuid (~25) and
 *  a slug is capped well under this, so anything longer is not a key anyone
 *  could have followed a link to — it is a loop. Rejected before the query. */
const MAX_KEY_LEN = 128;

/** Cache window. Short, because the two mocked columns move on their own: the
 *  process-memory offer book changes the moment anyone bids, and a stale top
 *  offer on a tab that also offers a "Make offer" button reads as a bug. The
 *  counts and percentages, the expensive half, barely move at all — they only
 *  change when a collection is (re)generated. 20s is the compromise. */
const CACHE_TTL_MS = 20_000;

/** Bounded, oldest-insertion-first eviction. The key is derived from a
 *  caller-supplied path param, so an unbounded Map grows without limit under a
 *  loop of well-formed-but-unknown keys. (Unknown keys never reach the cache —
 *  they 404 above it — but a loop over REAL collections would, and a large
 *  marketplace has more collections than we want resident.) */
const MAX_CACHE_ENTRIES = 500;

interface Payload {
  traits: MarketTraits;
  /** Set ONLY when the read did not come back whole. Its presence is how a
   *  client tells "this collection has no traits" from "we could not find
   *  out" — the two are otherwise the same empty board, and conflating them
   *  is the exact confusion the loader's source stamp exists to prevent. */
  error?: string;
  message?: string;
  fetchedAt: string;
}

const cache = new Map<string, { at: number; payload: Payload }>();
const inflight = new Map<string, Promise<Payload>>();

/** True when the payload is a read that did not come back whole, and therefore
 *  must not be cached.
 *
 *  Two kinds of incomplete, and the second is the subtle one:
 *
 *  1. `payload.error` — getMarketTraits itself threw and we built a shell.
 *
 *  2. A DEGRADED board with no error field. getMarketTraits never throws: the
 *     trait aggregate in items.ts degrades by returning an EMPTY counts map
 *     while still reporting a non-zero row total, which the loader turns into
 *     `source: "derived"` with zero cards. That is a failed read wearing the
 *     shape of a successful one, and pinning it for the whole TTL would hide a
 *     transient DB blip behind twenty seconds of "this collection has no
 *     traits". `source: "empty"` with zero cards is the opposite — a genuinely
 *     ungenerated collection, a true and stable answer, and perfectly
 *     cacheable.
 *
 *  This errs ONLY in the direction of caching less. There is one honest board
 *  that trips it: a collection generated with every GeneratedItem.traits set
 *  to `{}` (a traitless generator run). That one recomputes on every request
 *  instead of being cached — a cost, never a wrong answer, and not worth a
 *  second signal to distinguish. */
function isIncomplete(payload: Payload): boolean {
  if (payload.error) return true;
  return payload.traits.source === "derived" && payload.traits.cards.length === 0;
}

function putCache(key: string, payload: Payload) {
  if (isIncomplete(payload)) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Map preserves insertion order, so the first key is the oldest insertion.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/** The shell returned when the loader throws.
 *
 *  ⚠️ `source` is "derived", NOT "empty", and the distinction is load-bearing.
 *  "empty" is a positive claim — the real source exists and is genuinely empty
 *  — and the client renders the tab's "nothing generated yet" state for it.
 *  Stamping a failed read "empty" would tell the user a fact we do not know.
 *  "derived" plus the `error` key says what actually happened: we tried to
 *  compute the board and did not finish.
 *
 *  The gaps are still stamped, because they are properties of the SCHEMA and
 *  remain true whether or not this particular read succeeded — a client that
 *  marks the floor column as unbacked should keep marking it on an error. */
function failureShell(collectionId: string, cause: unknown, demo: boolean): Payload {
  // The cause goes to the server log, never into the response. This board is
  // public and a Prisma error string names columns, constraints and sometimes
  // row values; the client gets a code it can branch on and a sentence it can
  // render, which is the whole of what it needs.
  console.error("[marketplace/traits] read failed", collectionId, cause);
  return {
    traits: {
      cards: [],
      categories: [],
      source: "derived",
      gaps: [GAP_LISTINGS(demo), GAP_FLOOR(demo), GAP_OFFERS(demo)],
    },
    error: "TRAITS_READ_FAILED",
    message: "Could not compute the trait board for this collection.",
    fetchedAt: new Date().toISOString(),
  };
}

/** One place that decides a payload's status code, so the cache-hit path, the
 *  coalesced path and the fresh path cannot drift apart on it. Everything is a
 *  200 — degraded reads included, per the degrade-never-500 rule — except the
 *  mid-request delete, which is a real 404. */
function respond(payload: Payload) {
  const status = payload.error === "COLLECTION_GONE" ? 404 : 200;
  return NextResponse.json(payload, { status });
}

/** One board read, isolated so `inflight` holds exactly one promise per key
 *  and the demo bypass in GET runs the very same code. */
async function computeBoard(collectionId: string, demo: boolean): Promise<Payload> {
  // getMarketTraits is documented not to throw — every read inside it
  // catches to an empty value. This try/catch is the belt to that braces:
  // the house rule is that a read failure degrades to a 200 carrying an
  // `error` beside empty data, and a 500 on the Traits tab would take down
  // the whole collection page shell in a server component render.
  let traits: MarketTraits | null;
  try {
    traits = await getMarketTraits(collectionId, demo);
  } catch (err) {
    return failureShell(collectionId, err, demo);
  }

  // A null here means the collection vanished between our resolve and the
  // loader's own — a delete landing mid-request. That is genuinely a 404,
  // not a degraded read, so it gets its own code and the handler below
  // promotes it to a 404 status. Distinct code because the two causes need
  // different client behaviour: TRAITS_READ_FAILED wants a retry button,
  // COLLECTION_GONE wants navigation away from a page that no longer exists.
  if (!traits) {
    return {
      ...failureShell(collectionId, "collection disappeared mid-request", demo),
      error: "COLLECTION_GONE",
      message: "That collection was deleted while the board was loading.",
    };
  }

  return { traits, fetchedAt: new Date().toISOString() };
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ key: string }> }
) {
  // Path params are a Promise in this Next version.
  const { key } = await ctx.params;

  if (!key || key.length > MAX_KEY_LEN) {
    return NextResponse.json(
      {
        error: "BAD_KEY",
        message: "Path param must be a collection id or slug.",
      },
      { status: 400 }
    );
  }

  // ── 404 BEFORE ANY EXPENSIVE WORK ──
  //
  // One indexed findFirst over (id | slug). This costs a second resolve —
  // getMarketTraits resolves the key again internally — and it is worth it
  // twice over:
  //
  //   1. It is the house rule: spend a read only on an entity you already know
  //      about. Without it, a loop of random slugs would each pay for a jsonb
  //      aggregate over GeneratedItem and a 200-item window before learning
  //      there was no collection.
  //   2. It gives us the CANONICAL id to cache under. The same collection is
  //      addressed by slug from the page and by id from the dock and the
  //      modal; keying the cache on the raw param would hold two entries for
  //      one board and halve the hit rate on the one surface that opens both.
  //
  // ⚠️ KNOWN SHARP EDGE, not mine to fix here: resolveCollectionKey catches a
  // DB error to null, so a Postgres blip during this read answers 404 ("no
  // such collection") rather than degrading. That is a wrong answer rather
  // than an incomplete one, and the fix belongs in collection.ts — a null
  // return would have to become a tri-state (missing | unknown) for every
  // caller at once.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      {
        error: "NOT_FOUND",
        message: "No collection for that id or slug.",
      },
      { status: 404 }
    );
  }

  // ── A DEMO VIEWER NEVER TOUCHES THE CACHE ──
  //
  // The viewer's demo switch puts the synthesized floors and the seeded offer
  // levels on the board, and the cache below is shared by every viewer — so
  // it holds the REAL board only (listings.ts header). A demo request is
  // computed fresh: never read from the cache, never coalesced with a real
  // request in flight, never written back. Only an admin can be in demo, so
  // the bypass costs nothing anyone else pays for.
  const demo = await getDemoMode();
  if (demo) return respond(await computeBoard(resolved.id, true));

  const cacheKey = resolved.id;

  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return respond(hit.payload);
  }
  // Evict eagerly on a stale hit so a collection nobody revisits does not
  // occupy an entry until it is pushed out by 500 others.
  if (hit) cache.delete(cacheKey);

  // Coalesce concurrent misses. The Traits tab is one of nine on a page that
  // mounts them together, and a trending collection can take a dozen
  // simultaneous requests; without this each one pays for the full aggregate.
  const pending = inflight.get(cacheKey);
  if (pending) {
    return respond(await pending);
  }

  // demo is false on this path: the cache and `inflight` hold real boards only.
  const run = computeBoard(resolved.id, false);

  inflight.set(cacheKey, run);
  // .finally rather than clearing in the happy path: a rejected promise that
  // stayed in the map would be re-awaited (and re-thrown) by every later
  // request for the whole life of the instance.
  const payload = await run.finally(() => inflight.delete(cacheKey));

  // isIncomplete() refuses both error shells and the degraded board, so
  // nothing below this line can pin a bad read for the TTL.
  putCache(cacheKey, payload);

  // A degraded board is a 200 — the client needs the gap stamps and whatever
  // category chips it did get, and `error` is how it knows to show a retry
  // beside them rather than the "nothing generated" empty state.
  return respond(payload);
}
