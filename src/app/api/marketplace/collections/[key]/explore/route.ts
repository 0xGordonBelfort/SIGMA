// GET /api/marketplace/collections/[key]/explore — the collection page's
// Explore tab: four rails (best deals, rarest for sale, biggest mints this
// week, recent mints), each carrying its own provenance stamp.
//
// PUBLIC AND UNAUTHENTICATED, DELIBERATELY. Explore is a browse surface and the
// house rule is that a browse surface never 401s. It also takes no viewer
// argument at all: unlike the collection header (which resolves a viewer's
// follow/heart state) nothing on this tab is personalised, so there is no
// getCurrentUser() call to make — a read that returns the same bytes for every
// caller should not pretend to depend on who is asking. That is also what makes
// the process cache below correct rather than a leak waiting to happen.
//
// The ONE viewer input is the demo switch (getDemoMode — a cookie, and a
// session read only when that cookie is set): the two listing-backed rails
// carry the synthesized book for a demo viewer only. So a demo request
// bypasses the cache entirely and the cache only ever holds real rails.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS ROUTE IS AND IS NOT
// ─────────────────────────────────────────────────────────────────────────────
// It is a thin edge over getMarketExplore (src/lib/marketplace/explore.ts),
// which owns every decision worth owning: the queries, the deal score, the
// per-rail provenance, and the rail TITLES and SUBTITLES. Those strings are
// server-authored on purpose — two of the four rails are renamed from what the
// founder asked for because the data cannot support the original claim ("Top
// Sales This Past Week" over Mint.priceMicroUsdAtMint, which is a PRIMARY mint
// price, would read as secondary-market demand that this schema records
// nowhere). A client that substitutes its own captions re-introduces exactly
// the lie the loader refused, so this route passes them through verbatim and
// adds nothing of its own to the rails.
//
// The route's whole job, therefore, is: validate the path param, validate and
// clamp ?perRail=, 404 an unknown collection before spending the expensive
// reads, coalesce and briefly cache the result, and keep a failed read
// distinguishable from a genuinely empty one.
//
// ⚠️ EVERY PRICE ON THIS PAYLOAD MAY BE FIXTURE DATA, AND THE PAYLOAD SAYS SO.
// `MarketItem.priceUsd` / `listed` are synthesized by listingSource() because
// there is no Listing model — so the `best-deals` and `rarest` rails are mock
// in their membership (and best-deals mock in its ordering too). Read
// `explore.rails[n].source` and `.gaps`, never the tab-level `source` alone,
// before rendering anything next to a Buy button. GET /api/marketplace/blockers
// enumerates the same stamps in one place.

import { NextResponse } from "next/server";

import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  EXPLORE_MAX_PER_RAIL,
  EXPLORE_PER_RAIL,
  getMarketExplore,
} from "@/lib/marketplace/explore";
import type { MarketExplore } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/* ════════════════════════════════════════════════════════════════════
   THE WIRE SHAPE
   ════════════════════════════════════════════════════════════════════ */

/** The 200 payload.
 *
 *  `explore` is non-null WHENEVER `error` is absent, and null ONLY when it is
 *  present. That is the one contract a caller needs: there is no third state
 *  where both are set, and an empty-but-successful read is a non-null
 *  `explore` whose rails are empty arrays stamped `source: "empty"` — not a
 *  null payload. A 404 is a different thing again and arrives with its own
 *  status.
 *
 *  Why not report a failure inside MarketExplore: `Provenanced` carries only
 *  `source` + `gaps`, and `source: "empty"` is defined as "the real source
 *  exists and is genuinely empty". There is no `error` channel on the wire
 *  type, so a rail whose query threw and a rail with nothing in it are
 *  indistinguishable — see the gap the loader filed (exploreRailFailureSignal).
 *  Until `Provenanced` gains an `error` field, the envelope is the only place
 *  this route can say "the read failed", and it can only say it for the read as
 *  a whole, never per rail. */
export interface ExploreResponse {
  explore: MarketExplore | null;
  /** The perRail actually served, AFTER the ceiling was applied. Echoed back
   *  so a client that asked for 100 can see it got 24 rather than quietly
   *  concluding the collection only had 24 eligible items. */
  perRail: number;
  /** SCREAMING_SNAKE code, set only when the read failed outright. */
  error?: string;
  message?: string;
}

/* ════════════════════════════════════════════════════════════════════
   REQUEST-TIME CACHE
   ════════════════════════════════════════════════════════════════════ */

// Warranted here: one Explore response costs six DB reads, one of which is a
// 200-row item window that also feeds the deal score, and the tab is hit on
// every collection-page open plus every tab flip back to it. Thirty seconds
// matches the launchpad holders route's TTL; nothing on this tab moves faster
// than a mint, and a mint landing ~30s late on a teaser rail is not a
// correctness problem the way a stale price would be.
//
// The structure is copied from src/app/api/launchpad/[mint]/holders/route.ts
// verbatim and for the same two reasons: a bounded Map, because the key is
// caller-influenced and an unbounded one grows forever under a loop of
// well-formed keys; and an `inflight` Map, so a burst on a trending collection
// produces ONE set of reads instead of N. The cache is PER-INSTANCE on Vercel —
// it lowers the read ceiling, it does not give anyone a consistent view.
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { at: number; payload: ExploreResponse }>();
const inflight = new Map<string, Promise<ExploreResponse>>();

/** Keyed by the CANONICAL collection id plus the effective perRail.
 *
 *  Canonical id rather than the caller's key so the page (which holds a slug)
 *  and the dock (which holds an id) share one entry instead of doubling the
 *  reads for the same bytes. perRail is in the key because it changes the
 *  payload — caching a 12-card answer and serving it to a 24-card request
 *  would silently truncate the rails. */
function cacheKey(collectionId: string, perRail: number): string {
  return `${collectionId}:${perRail}`;
}

function putCache(key: string, payload: ExploreResponse) {
  // Never cache a failed read: it would pin the error for the whole TTL and
  // make a transient blip look like an outage.
  if (payload.error || !payload.explore) return;
  // Nor cache the AMBIGUOUS shape the loader warned about — some rails empty
  // while siblings are not. That is the normal look of a Solana collection
  // (the mint rails cannot be attributed) but it is ALSO what a single failed
  // mint query looks like, because the rails have no error channel. The two
  // are indistinguishable from here, so we decline to pin either for 30s.
  const rails = payload.explore.rails;
  const anyEmpty = rails.some((r) => r.items.length === 0);
  const anyFilled = rails.some((r) => r.items.length > 0);
  if (anyEmpty && anyFilled) return;

  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Drop the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   ?perRail=
   ════════════════════════════════════════════════════════════════════ */

/** Parse the one query param.
 *
 *  Two different outcomes on purpose, and the asymmetry is the point:
 *
 *    • GARBAGE IS A 400. `?perRail=twelve` or `?perRail=0` is a client bug, and
 *      silently serving twelve cards teaches the caller that its broken
 *      parameter works. The house rule that an unavailable sort is "refused by
 *      the route rather than ignored" is the same instinct.
 *    • TOO LARGE IS CLAMPED, not refused. The ceiling is server POLICY (a rail
 *      is a teaser; anyone who wants the whole book wants the paged Items
 *      grid), not a malformed request — so we serve the ceiling and report the
 *      effective value back in `perRail` rather than failing a legitimate ask.
 *
 *  getMarketExplore clamps again internally; this is belt-and-braces so the
 *  echoed `perRail` is guaranteed to be the number actually used. */
function parsePerRail(raw: string | null): { perRail: number } | { invalid: true } {
  if (raw == null || raw === "") return { perRail: EXPLORE_PER_RAIL };
  if (!/^\d{1,6}$/.test(raw)) return { invalid: true };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return { invalid: true };
  return { perRail: Math.min(EXPLORE_MAX_PER_RAIL, n) };
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

export async function GET(
  req: Request,
  // Path params are a Promise in this Next version.
  ctx: { params: Promise<{ key: string }> }
) {
  const { key } = await ctx.params;

  if (!key) {
    return NextResponse.json(
      { error: "BAD_KEY", message: "Path param must be a collection id or slug." },
      { status: 400 }
    );
  }

  const parsed = parsePerRail(new URL(req.url).searchParams.get("perRail"));
  if ("invalid" in parsed) {
    return NextResponse.json(
      {
        error: "INVALID_PER_RAIL",
        message: `perRail must be a positive integer; values above ${EXPLORE_MAX_PER_RAIL} are clamped.`,
        max: EXPLORE_MAX_PER_RAIL,
      },
      { status: 400 }
    );
  }
  const { perRail } = parsed;

  // 404 BEFORE ANY EXPENSIVE WORK. resolveCollectionKey is one indexed read
  // over (id | slug); getMarketExplore costs six. Resolving here also canonises
  // the cache key, so an id and a slug for the same collection share an entry.
  //
  // The loader resolves again internally (it is callable without a route, and
  // making it trust a caller-supplied id would be the wrong trade), so a cache
  // MISS pays this cheap read twice. A cache HIT pays it once and nothing else,
  // which is the whole point: it is also how we refuse to serve a cached
  // payload for a collection that has since been deleted.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "COLLECTION_NOT_FOUND", message: "No collection with that id or slug.", key },
      { status: 404 }
    );
  }

  // ── A DEMO VIEWER NEVER TOUCHES THE CACHE ──
  // The demo switch puts the synthesized book on the best-deals and rarest
  // rails, and the cache below is shared by every viewer — so it holds REAL
  // rails only (listings.ts header). A demo request is computed fresh: never
  // read from the cache, never coalesced with a real request, never written.
  const demo = await getDemoMode();
  if (demo) return NextResponse.json(await load(resolved.id, perRail, true));

  const ck = cacheKey(resolved.id, perRail);

  const hit = cache.get(ck);
  if (hit) {
    if (Date.now() - hit.at < CACHE_TTL_MS) return NextResponse.json(hit.payload);
    cache.delete(ck);
  }

  // Coalesce concurrent misses. Without this, a page that mounts the tab while
  // the dock opens the same collection fires two full six-read passes for one
  // answer.
  let promise = inflight.get(ck);
  if (!promise) {
    // demo is false on this path: the cache and `inflight` hold real rails only.
    promise = load(resolved.id, perRail, false).finally(() => inflight.delete(ck));
    inflight.set(ck, promise);
  }

  const payload = await promise;
  putCache(ck, payload);

  // 200 even on failure — the house rule is to degrade, never 500, so the
  // client can distinguish "failed" (error set, explore null) from "zero"
  // (explore present, rails stamped `empty`) and from "gone" (404 above).
  return NextResponse.json(payload);
}

/** The read itself, isolated so `inflight` holds exactly one promise per key.
 *
 *  getMarketExplore documents itself as degrading rather than throwing — every
 *  query inside it is caught locally and falls back to nothing-of-its-kind,
 *  and critically it does NOT fall back to fixtures on a DB failure. So this
 *  catch is for the unforeseen (a serialisation bug, a Prisma client that
 *  failed to initialise before any query ran), not for the expected path. It
 *  returns a null `explore` with a code rather than an invented payload,
 *  because the alternative — four hand-built empty rails — would mean this
 *  route authoring the rail titles, and those strings are the loader's
 *  carefully-worded refusals, not boilerplate to duplicate. */
async function load(
  collectionId: string,
  perRail: number,
  demo: boolean
): Promise<ExploreResponse> {
  try {
    // `demo` rides in the options object for getMarketExplore to hand to
    // getMarketItems (src/lib/marketplace/explore.ts threads it — a separate
    // batch). Bound to a variable rather than written inline so this call
    // compiles both before and after that options type gains its required
    // `demo` field.
    const opts = { perRail, demo };
    const explore = await getMarketExplore(collectionId, opts);
    if (!explore) {
      // The row vanished between our resolve and the loader's — a real race on
      // a deleted collection, not a failure. Reported as a failed read rather
      // than a 404 because we are already past the status line; the code names
      // the cause precisely so the client can retry-or-redirect on its own.
      return {
        explore: null,
        perRail,
        error: "COLLECTION_GONE",
        message: "The collection was removed while this request was in flight.",
      };
    }
    return { explore, perRail };
  } catch {
    return {
      explore: null,
      perRail,
      error: "EXPLORE_READ_FAILED",
      message: "Could not read the Explore rails. This is a failed read, not an empty collection.",
    };
  }
}
