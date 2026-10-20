// GET /api/marketplace/collections/[key]/holders — the collection page's
// cap table.
//
// Serves the Holders tab: a ranked list of wallets, each with its Sigma
// identity (handle / avatar / badges / gold check / profile href), how many
// pieces of this collection it took, that as a share of minted supply, a
// thumbnail strip of up to four of its pieces, and how concentrated its
// Sigma-minted book is in this one collection. Plus the header figures the tab
// prints above the table: `total` distinct wallets and `top10Pct`.
//
// `key` is a Collection id OR slug — the collection page addresses collections
// by slug, the dock and the NFT semi-expanded modal carry an id. Both resolve
// through resolveCollectionKey, and the cache below is keyed on the canonical
// id so the two spellings share one entry.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ WHAT THIS ROUTE IS SERVING: MINTERS, NOT CURRENT OWNERS
// ─────────────────────────────────────────────────────────────────────────────
// Every figure comes from `Mint.ownerWallet`, which is the wallet that RECEIVED
// the piece at mint time. Nothing indexes NFT transfers on either chain and
// that column is overwritten in place with no history, so this table is stale
// the moment a piece changes hands — in a direction nobody here can measure.
//
// It is served anyway, because "who minted this drop and how concentrated was
// it" is a true and useful fact: it is the figure that shows one wallet taking
// 40% of the supply. GAP_TRANSFERS rides in `holders.gaps` on every response
// (success and failure alike) so the client can label the tab "minters" rather
// than "holders" until an indexer exists. ⚠️ Read the stamps; do not infer
// provenance from the shape.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS REAL IN THIS PAYLOAD
// ─────────────────────────────────────────────────────────────────────────────
//   REAL    holder.owned, holder.ownedPct, holders.total, holders.top10Pct,
//           holder.identity, and — where the EVM token-id join exists — the
//           strip's items with their mint price, mint time, chain and asset id.
//   NARROW  holder.portfolioPct. Counted over SIGMA-MINTED collections only
//           (GAP_PORTFOLIO_BREADTH). It is a FLOOR on diversification, never a
//           total: a wallet with 10,000 pieces bought elsewhere reads as 100%
//           concentrated. The tab must label it "of their Sigma-minted book".
//   MOCK    the strip items' `listed` / `priceUsd` / `listedAgoMin`, which
//           listingSource() synthesizes because there is no Listing model —
//           for a viewer with the demo switch on only. GAP_LISTINGS arrives
//           stamped mocked=true for exactly those three; switched off, nothing
//           on the strip is listed and the stamp is not mocked.
//   ABSENT  any USD VALUATION of a holder's position. Valuing a position needs
//           a floor, a floor needs listings, and MarketHolder carries no such
//           field. This route does not add one, and will not compute one from
//           the synthesized prices on the strip — a fabricated number on a
//           money surface is the worst bug in the product.
//
// ─────────────────────────────────────────────────────────────────────────────
// NO SESSION READ, AND THAT IS DELIBERATE
// ─────────────────────────────────────────────────────────────────────────────
// getMarketHolders takes a collection key and a `take`, and nothing else:
// every figure on the cap table is a property of the collection, not of the
// viewer. So there is no getCurrentUser() call here. That is not a shortcut —
// it is the precondition for the cache below, because a payload that varied by
// viewer could not be shared between them. (The viewer-dependent slice of this
// page — "my offers", "my holdings" — lives on other routes.)
//
// The ONE viewer input is the demo switch (getDemoMode — a cookie, and a
// session read only when that cookie is set). It puts synthesized prices on
// the strip, so a demo request bypasses the cache entirely and the cache only
// ever holds the real table.
//
// It is never 401'd. This is a browse surface.
//
// ─────────────────────────────────────────────────────────────────────────────
// NO RATE LIMIT, AND WHAT STANDS IN FOR ONE
// ─────────────────────────────────────────────────────────────────────────────
// The house rule puts a rateLimit immediately before the first WRITE. This
// route writes nothing, and rate-limiting a public browse GET by IP would 429
// someone flipping between the page's tabs long before it inconvenienced a
// scraper.
//
// The cap table is not free, though — a groupBy, two identity reads, a second
// groupBy over Mint across ALL collections, a window-function query, and (only
// where a strip exists) an item read plus the collection's trait distribution.
// So the cost is bounded four other ways instead: (1) `take` is clamped before
// any read; (2) an unknown key is 404'd after ONE indexed findFirst and before
// any of that work; (3) an absurd key is rejected before even that; and (4)
// identical requests inside the TTL are served from a bounded in-process cache
// with inflight coalescing, so a burst on a trending collection produces one
// read. ⚠️ That cache is PER-INSTANCE on Vercel: it lowers the read ceiling,
// it does not enforce a global one and it does not give anyone a consistent
// view across instances.

import { NextResponse } from "next/server";
import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  getMarketHolders,
  HOLDERS_PAGE_SIZE,
  HOLDERS_MAX_TAKE,
} from "@/lib/marketplace/holders";
import {
  GAP_TRANSFERS,
  GAP_ITEM_MINT_LINK,
  GAP_PORTFOLIO_BREADTH,
  GAP_LISTINGS,
  GAP_SECONDARY_SALES,
  GAP_OFFERS,
  mergeGaps,
} from "@/lib/marketplace/gaps";
import type { MarketHolders } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Longest key we will spend a DB read on. A Collection id is a cuid (~25
 *  chars) and a slug is capped well below this, so anything longer is not a key
 *  anyone could have followed a link to — it is a loop. Rejected before the
 *  query, same bound as the traits route. */
const MAX_KEY_LEN = 128;

/** The field holders.ts puts on an inline gap to say "the aggregate FAILED",
 *  as distinct from "this drop has no minters".
 *
 *  ⚠️ THIS STRING IS A HANDSHAKE WITH src/lib/marketplace/holders.ts. It is
 *  not a registry gap (gaps.ts is for things the data model cannot express; a
 *  dropped connection is not one), it is a smuggled error channel: `Provenanced`
 *  carries only `source` + `gaps`, so a loader has no typed way to report a
 *  read failure. The loader flagged that as the `provenanceError` gap, and when
 *  `Provenanced.error` lands, this constant and the lookup below both get
 *  deleted in favour of reading it. Until then: if either side renames the
 *  field, this route silently starts printing "0 holders" for a database
 *  outage, which is the single wrong answer the degrade rule exists to prevent. */
const READ_FAILURE_GAP_FIELD = "holdersRead";

/* ════════════════════════════════════════════════════════════════════
   THE WIRE SHAPE
   ════════════════════════════════════════════════════════════════════ */

/**
 * `{ holders }` — a NAMED key, never a bare array and never a `data` envelope.
 *
 * ⚠️ `holders` is the BLOCK (MarketHolders), and `holders.holders` is the row
 * array inside it. That reads oddly and it is deliberate: the client's
 * `useHolders` hook is typed `{ holders: MarketHolders }`, and every other
 * marketplace route names its block after its tab (`{ traits }`, `{ items }`,
 * `{ activity }`). Renaming it here to read better would be the one route the
 * client has to special-case.
 *
 * The block is NEVER null, not even on failure — unlike the explore route,
 * which serves `explore: MarketExplore | null`. A MarketHolders shell is cheap
 * and complete (an empty row array, `total: 0`, `top10Pct: null`, and the gap
 * stamps, which are properties of the SCHEMA and stay true whether or not this
 * read succeeded), so the client's type stays non-nullable and the failure
 * signal is `error` alone.
 */
export interface HoldersResponse {
  holders: MarketHolders;
  /** The `take` actually served, AFTER the ceiling. Echoed back so a client
   *  that asked for 500 can see it got 200, rather than quietly concluding
   *  the collection has exactly 200 minters. */
  take: number;
  /** SCREAMING_SNAKE code, set ONLY when the read did not come back whole.
   *  Its presence is how a client tells "this drop has no minters" (empty
   *  table, `source: "empty"`, no error) from "we could not count them"
   *  (empty table, `source: "derived"`, error set). The two are otherwise the
   *  same empty table, and conflating them prints a confident zero over a
   *  database outage. */
  error?: string;
  /** One human sentence, safe to render. */
  message?: string;
}

/* ════════════════════════════════════════════════════════════════════
   ?take=
   ════════════════════════════════════════════════════════════════════ */

/**
 * Parse and clamp `?take=`.
 *
 *   • ABSENT or EMPTY  → HOLDERS_PAGE_SIZE (50). The tab is a leaderboard with
 *                        a "view all"; nobody scrolls 10,000 minters.
 *   • GARBAGE IS A 400. `?take=fifty` or `?take=0` is a client bug, and
 *     answering it with the default would hide the bug behind a page that
 *     looks fine.
 *   • TOO LARGE IS CLAMPED, NOT REJECTED. A caller asking for "all of them"
 *     gets the ceiling and the effective value echoed back, because that is a
 *     legitimate ask with an unreasonable number attached.
 *
 * ⚠️ WHY THE CEILING IS 200 AND NOT A ROUND 500. HOLDERS_MAX_TAKE is 200, and
 * so is MAX_WALLETS in resolveWalletIdentities (src/lib/launchpad/resolveWallets.ts),
 * which identitiesForWallets routes every wallet through. That function
 * `.slice(0, MAX_WALLETS)`s its input and documents unresolved wallets as
 * "simply absent from the returned map" — so wallet 201 would not error, it
 * would come back with no handle, no avatar, no badges and no profile link, and
 * render as a bare address indistinguishable from a wallet that genuinely has
 * no Sigma account. A silently de-identified row on a table whose whole point
 * is naming the counterparty is worse than a shorter table, so the two numbers
 * are pinned to each other. If one moves, move both.
 *
 * The loader clamps again internally; this is belt-and-braces so the echoed
 * `take` is guaranteed to be the number actually used.
 */
function parseTake(raw: string | null): { take: number } | { invalid: true } {
  if (raw == null || raw === "") return { take: HOLDERS_PAGE_SIZE };
  // Digits only, bounded length: `Number("1e9")` is a finite integer and
  // `Number(" 5 ")` is 5, and neither is something a client meant to send.
  if (!/^\d{1,6}$/.test(raw)) return { invalid: true };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return { invalid: true };
  return { take: Math.min(HOLDERS_MAX_TAKE, n) };
}

/* ════════════════════════════════════════════════════════════════════
   FAILURE SHELL
   ════════════════════════════════════════════════════════════════════ */

/** The gaps a holders payload carries, restated for the paths where no loader
 *  payload exists to copy them from.
 *
 *  Identical set to holders.ts's own `holdersGaps()`, which is module-private.
 *  They are properties of the SCHEMA, not of this request, so they are stamped
 *  on a failed read too — a client that marks the strip's price column as
 *  unbacked should keep marking it when the table could not be counted.
 *  GAP_LISTINGS is mocked for a demo viewer, because the strip's prices are
 *  then synthesized; GAP_ITEM_MINT_LINK is NOT mocked, because where the join
 *  is missing the strip is empty rather than filled in. */
function schemaGaps(demo: boolean) {
  return mergeGaps([
    GAP_TRANSFERS(),
    GAP_ITEM_MINT_LINK(),
    GAP_PORTFOLIO_BREADTH(),
    GAP_LISTINGS(demo),
    GAP_SECONDARY_SALES(),
    GAP_OFFERS(),
  ]);
}

/**
 * The payload returned when the read did not come back whole.
 *
 * ⚠️ `source` is "derived", NOT "empty", and the distinction is load-bearing.
 * "empty" is a positive claim — per types.ts, "the real source exists and is
 * genuinely empty" — and the client renders the tab's "nobody has minted yet"
 * state for it. Stamping a failed read "empty" would tell the user a fact we do
 * not know. "derived" plus `error` says what actually happened: we tried to
 * count the cap table and did not finish.
 *
 * `top10Pct` is null rather than 0 for the same reason: "0% concentration" is a
 * claim about a drop, and we have no claim to make.
 */
function failureShell(
  take: number,
  code: string,
  message: string,
  demo: boolean
): HoldersResponse {
  return {
    holders: {
      holders: [],
      total: 0,
      top10Pct: null,
      source: "derived",
      gaps: schemaGaps(demo),
    },
    take,
    error: code,
    message,
  };
}

/* ════════════════════════════════════════════════════════════════════
   REQUEST-TIME CACHE
   ════════════════════════════════════════════════════════════════════ */

// Warranted: the Holders tab is one of nine on a page that can mount several
// at once, the dock and the NFT modal open the same collection by id while the
// page holds its slug, and one response costs up to nine DB reads including a
// groupBy over Mint across every collection.
//
// Structure copied verbatim from src/app/api/launchpad/[mint]/holders/route.ts:
// a bounded Map evicting the oldest insertion, a TTL, and an `inflight` Map
// cleared in `.finally` so a burst on a trending collection produces ONE read.
//
// TTL is 20s rather than that route's 30s because the strip carries synthesized
// prices from listingSource() and a stale price on a tab that sits next to a
// Buy button reads as a bug. The expensive half — the counts — barely moves at
// all; it only changes when someone mints.
const CACHE_TTL_MS = 20_000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { at: number; payload: HoldersResponse }>();
const inflight = new Map<string, Promise<HoldersResponse>>();

/** Keyed by the CANONICAL collection id plus the effective take.
 *
 *  Canonical id so the page's slug and the dock's id share one entry instead of
 *  doubling the reads for the same bytes on the one surface that opens both.
 *  `take` is in the key because it changes the payload — serving a cached
 *  50-row answer to a 200-row request would silently truncate the table, which
 *  is precisely the lie the clamp above goes to such lengths to avoid. */
function cacheKey(collectionId: string, take: number): string {
  return `${collectionId}:${take}`;
}

/**
 * True when a payload must not be pinned for the TTL. Three kinds of
 * incomplete, and the third is the one you would miss:
 *
 *  1. `error` is set. Caching it would turn a transient blip into twenty
 *     seconds of outage.
 *
 *  2. The loader's inline read-failure gap is present. Belt to the braces: the
 *     handler maps that gap to an `error`, so case 1 already covers it, but if
 *     that mapping is ever edited away this check still refuses to pin a zero.
 *
 *  3. ⚠️ EVERY portfolioPct IS NULL ON A NON-EMPTY TABLE. That shape cannot
 *     occur honestly. portfolioPct is `owned / (that wallet's whole Sigma-minted
 *     book)`, and every wallet in this table has `owned >= 1` CONFIRMED mint of
 *     THIS collection, which is itself part of that book — so the denominator
 *     is always >= 1 and the quotient is always computable. All-null therefore
 *     means holders.ts's breadth groupBy returned null, i.e. it failed. The
 *     payload is still CORRECT (null renders an em dash, which is the honest
 *     rendering of "we could not compute it") so it is not an `error` and is
 *     served as-is — but pinning it would keep a whole column blank for twenty
 *     seconds after the database recovered.
 *
 * This errs only in the direction of caching less: a genuinely empty table and
 * a strip-less Solana cap table are both stable, true answers and both cache
 * normally.
 */
function isIncomplete(payload: HoldersResponse): boolean {
  if (payload.error) return true;
  if (payload.holders.gaps.some((g) => g.field === READ_FAILURE_GAP_FIELD)) {
    return true;
  }
  const rows = payload.holders.holders;
  return rows.length > 0 && rows.every((h) => h.portfolioPct == null);
}

function putCache(key: string, payload: HoldersResponse) {
  if (isIncomplete(payload)) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Map preserves insertion order, so the first key is the oldest insertion.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   THE READ
   ════════════════════════════════════════════════════════════════════ */

/**
 * One load, isolated so `inflight` holds exactly one promise per key.
 *
 * getMarketHolders is documented not to throw — every query inside it catches
 * locally, and critically it does NOT fall back to fixtures on a DB failure.
 * The try/catch is therefore for the unforeseen (a serialisation bug, a Prisma
 * client that failed to initialise before any query ran), not for the expected
 * path. The expected failure path is the inline gap, handled below it.
 */
async function load(
  collectionId: string,
  take: number,
  demo: boolean
): Promise<HoldersResponse> {
  let holders: MarketHolders | null;
  try {
    holders = await getMarketHolders(collectionId, { take, demo });
  } catch (err) {
    // The cause goes to the server log, never into the response: this table is
    // public, and a Prisma error string names columns, constraints and
    // sometimes row values. The client gets a code it can branch on and a
    // sentence it can render, which is the whole of what it needs.
    console.error("[marketplace/holders] read threw", collectionId, err);
    return failureShell(
      take,
      "HOLDERS_READ_FAILED",
      "Could not load this collection's minters.",
      demo
    );
  }

  // A null means the collection vanished between our resolve and the loader's
  // own — a delete landing mid-request. Genuinely a 404, not a degraded read,
  // and it gets a DISTINCT code because the two need different client
  // behaviour: HOLDERS_READ_FAILED wants a retry button, COLLECTION_GONE wants
  // navigation away from a page that no longer exists.
  if (!holders) {
    return failureShell(
      take,
      "COLLECTION_GONE",
      "That collection was deleted while the table was loading.",
      demo
    );
  }

  // ── THE EXPECTED FAILURE PATH ──
  //
  // holders.ts answers a broken aggregate with an EMPTY table plus an inline
  // gap, because `Provenanced` has nowhere else to put the signal. Promote it
  // to this envelope's `error` so the client shows "couldn't load" with a
  // retry rather than "0 holders" — the one wrong answer on this tab that
  // would look completely plausible.
  //
  // The gap stays in `gaps` as well. It is not consumed here: /api/marketplace/
  // blockers enumerates the stamps, and quietly stripping one would hide a
  // live failure from the only document that lists them.
  if (holders.gaps.some((g) => g.field === READ_FAILURE_GAP_FIELD)) {
    return {
      holders,
      take,
      error: "HOLDERS_AGGREGATE_FAILED",
      message: "Could not count this collection's minters.",
    };
  }

  return { holders, take };
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

/** One place that decides a payload's status code, so the cache-hit path, the
 *  coalesced path and the fresh path cannot drift apart on it.
 *
 *  Everything is a 200 — degraded reads included, per degrade-never-500 —
 *  except the mid-request delete, which is a real 404 and whose shell the
 *  client should treat as navigation, not as a retry. */
function respond(payload: HoldersResponse) {
  const status = payload.error === "COLLECTION_GONE" ? 404 : 200;
  return NextResponse.json(payload, { status });
}

export async function GET(
  req: Request,
  // Path params are a Promise in this Next version.
  ctx: { params: Promise<{ key: string }> }
) {
  const { key } = await ctx.params;

  if (!key || key.length > MAX_KEY_LEN) {
    return NextResponse.json(
      { error: "BAD_KEY", message: "Path param must be a collection id or slug." },
      { status: 400 }
    );
  }

  const parsed = parseTake(new URL(req.url).searchParams.get("take"));
  if ("invalid" in parsed) {
    return NextResponse.json(
      {
        error: "INVALID_TAKE",
        message: `take must be a positive integer; values above ${HOLDERS_MAX_TAKE} are clamped.`,
        max: HOLDERS_MAX_TAKE,
      },
      { status: 400 }
    );
  }
  const { take } = parsed;

  // ── 404 BEFORE ANY EXPENSIVE WORK ──
  //
  // One indexed findFirst over (id | slug). The loader resolves the key again
  // internally — it is callable without a route, and making it trust a
  // caller-supplied id would be the wrong trade — so a cache MISS pays this
  // cheap read twice. Worth it twice over:
  //
  //   1. It is the house rule: spend a read only on an entity you already know
  //      about. Without it, a loop of random slugs would each pay for a
  //      groupBy, two identity reads and a window query before learning there
  //      was no collection.
  //   2. It canonises the cache key (see cacheKey), and it is how we refuse to
  //      serve a cached table for a collection that has since been deleted.
  //
  // ⚠️ KNOWN SHARP EDGE, not mine to fix here: resolveCollectionKey catches a
  // DB error to null, so a Postgres blip during THIS read answers 404 ("no
  // such collection") rather than degrading. That is a wrong answer rather
  // than an incomplete one, and the fix belongs in collection.ts — null would
  // have to become a tri-state (missing | unknown) for every caller at once.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "COLLECTION_NOT_FOUND", message: "No collection with that id or slug.", key },
      { status: 404 }
    );
  }

  // ── A DEMO VIEWER NEVER TOUCHES THE CACHE ──
  //
  // The demo switch puts synthesized prices on the strip, and the cache below
  // is shared by every viewer — so it holds the REAL table only (listings.ts
  // header). A demo request is computed fresh: never read from the cache,
  // never coalesced with a real request in flight, never written back.
  const demo = await getDemoMode();
  if (demo) return respond(await load(resolved.id, take, true));

  const ck = cacheKey(resolved.id, take);

  const hit = cache.get(ck);
  if (hit) {
    if (Date.now() - hit.at < CACHE_TTL_MS) return respond(hit.payload);
    // Evict eagerly on a stale hit, so a collection nobody revisits does not
    // hold an entry until 500 others push it out.
    cache.delete(ck);
  }

  // Coalesce concurrent misses. The collection page can mount this tab while
  // the dock opens the same collection; without this each one pays for the
  // full set of reads to produce one answer.
  let promise = inflight.get(ck);
  if (!promise) {
    // `.finally` rather than clearing on success: a rejected promise left in
    // the map would be re-awaited (and re-thrown) by every later request for
    // the life of the instance. `load` catches, so this is defence in depth.
    // demo is false on this path: the cache and `inflight` hold real tables only.
    promise = load(resolved.id, take, false).finally(() => inflight.delete(ck));
    inflight.set(ck, promise);
  }

  const payload = await promise;

  // isIncomplete() refuses every error shell and the all-null-portfolio
  // degrade, so nothing below this line can pin a bad read for the TTL.
  putCache(ck, payload);

  return respond(payload);
}
