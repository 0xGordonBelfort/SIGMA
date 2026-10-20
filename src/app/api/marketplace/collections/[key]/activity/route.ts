// GET /api/marketplace/collections/[key]/activity — the collection page's
// Activity tab. Public, read-only, keyset-paged.
//
// `key` is a collection id OR slug (the page addresses collections by slug,
// the dock and the semi-expanded modal carry an id — resolveCollectionKey
// takes both, so no caller has to know which it holds).
//
// Query params
//   ?take=N                 rows, 1..100 (default 50). Values above the
//                           ceiling are CLAMPED, not rejected — see below.
//   ?events=a,b,c           filter bar selection, canonical MarketActivityEvent
//                           names, comma separated, case-insensitive.
//   ?cursor=<opaque>        a previous page's `activity.nextCursor`, verbatim.
//
// Response
//   200 { activity: MarketActivity,
//         requestedUnavailable?: MarketActivityEvent[],
//         error?: string }
//   400 INVALID_TAKE | UNKNOWN_EVENT | TOO_MANY_EVENTS | INVALID_CURSOR | BAD_KEY
//   404 COLLECTION_NOT_FOUND
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THE WHOLE POINT OF THIS ROUTE: AN EMPTY FEED IS NOT A STATEMENT ABOUT
//    THIS COLLECTION UNLESS WE SAY SO.
// ─────────────────────────────────────────────────────────────────────────────
// `MarketActivityEvent` names ten kinds. This schema can produce exactly ONE
// of them (Mint). There is no Sale/Fill model, no transfer index, no Listing
// and no Offer table, and Auction rows cannot be attributed to a collection at
// all (no collectionId, no relation — see activity.ts' header). So a caller
// that filters on "Sale" is asking for something the PRODUCT cannot record
// yet, which is a completely different fact from "this collection has not sold
// anything".
//
// Three distinct answers, three distinct shapes:
//
//   1. A kind that is not in the vocabulary at all ("Mnit", "sale!") → 400
//      UNKNOWN_EVENT, listing the vocabulary. That is a client bug and
//      swallowing it would hide a typo'd filter chip forever.
//
//   2. A kind that IS in the vocabulary but this schema cannot produce →
//      200, and the payload says why. `activity.unavailableEvents` carries
//      the nine disabled kinds, `activity.gaps` carries the blocker behind
//      each, and `requestedUnavailable` echoes exactly which of the caller's
//      chips are impossible. The client renders "Sales aren't recorded yet"
//      rather than "No activity". We do NOT 400 here: the chips are real
//      product vocabulary, the request is well-formed, and a 400 would make
//      the tab look broken instead of making the gap legible.
//
//   3. Every requested kind is unavailable → still 200, with
//      `activity.source: "empty"` and `requestedUnavailable` naming the whole
//      selection. `availableEvents` sitting next to it is what tells the
//      client the FILTER, not the collection, is the reason the feed is
//      empty. This is the case the tab used to get wrong.
//
// The vocabulary is not retyped here. It is assembled from the loader's own
// ACTIVITY_AVAILABLE_EVENTS + ACTIVITY_UNAVAILABLE_EVENTS, so when a kind
// graduates from unavailable to available the validator and the filter bar
// move together and this file needs no edit.
//
// ─────────────────────────────────────────────────────────────────────────────
// DEGRADE, NEVER 500 — AND THE ONE PLACE WE CAN ACTUALLY PROVE "FAILED"
// ─────────────────────────────────────────────────────────────────────────────
// `MarketActivity` extends `Provenanced`, which has `source` and `gaps` and no
// `error` field. The loader swallows its own read failures and refuses to
// stamp `source: "empty"` for a read it could not prove — so a failed read
// comes back as `source: "db"` with zero rows, which on the wire is
// indistinguishable from a successful read that returned nothing.
//
// The route can break that tie in exactly one case, and does:
//
//   • NO cursor + source "db" + zero rows  ⇒ PROVABLY A FAILED READ.
//     On page one the loader only reaches `source: "db"` with an empty page
//     when the Mint read threw, or when its own `count()` threw (it returns
//     -1 for that and declines to claim emptiness). A successful page-one read
//     over an empty collection is stamped "empty". So we attach
//     `error: "ACTIVITY_READ_FAILED"` and the tab shows a retry, not a zero.
//
//   • WITH a cursor + source "db" + zero rows ⇒ AMBIGUOUS, and we stay quiet.
//     The loader hardcodes the cursored zero-row path to "db" because it will
//     not spend a count to re-prove emptiness mid-feed, so this is the NORMAL
//     end-of-feed answer. Crying "failed" at the bottom of every feed would
//     train the client to ignore the field.
//
// A thrown loader (identity batch, listing source) is caught here and returned
// as a 200 carrying `error` next to a structurally valid empty payload, so the
// client can tell "failed" from "zero" and the filter bar still has its
// available/unavailable split to render. Nothing here falls through to
// fixtures, and no failed payload is ever cached.
//
// ─────────────────────────────────────────────────────────────────────────────
// PAGING IS KEYSET, NOT ?skip=
// ─────────────────────────────────────────────────────────────────────────────
// The house paging shape is ?skip=&take= with a `nextSkip`. This feed is the
// documented exception: it is ordered by a clock that keeps ticking, so with
// an offset a mint landing between page 1 and page 2 shifts every row down one
// and the reader sees the same row twice. The loader therefore pages on
// (mintedAt, id) and hands back an opaque `nextCursor`. We echo it verbatim
// and never parse it — its encoding is the loader's business, and
// `nextCursor: null` is the end of the feed, same termination contract as
// `nextSkip: null`.
//
// WHY THERE IS NO rateLimit() HERE
// This is a browse surface with no write, and rateLimit's Map is per-instance
// on Vercel, so a limiter here would throttle real readers on one lambda
// without bounding anything globally. The abuse controls that do work are:
// the 404 before any expensive read (an unknown key costs one indexed lookup,
// never the feed's ~7 queries), the take ceiling, the `events` list cap, and
// the bounded response cache below, whose `inflight` map collapses a burst on
// a trending collection into ONE read.

import { NextResponse } from "next/server";

import { getDemoMode } from "@/lib/demoModeServer";
import {
  ACTIVITY_AVAILABLE_EVENTS,
  ACTIVITY_PAGE_SIZE,
  ACTIVITY_UNAVAILABLE_EVENTS,
  getMarketActivity,
} from "@/lib/marketplace/activity";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  GAP_ITEM_MINT_LINK,
  GAP_LISTINGS,
  GAP_OFFERS,
  GAP_SECONDARY_SALES,
  GAP_TRANSFERS,
  mergeGaps,
} from "@/lib/marketplace/gaps";
import type { MarketActivity, MarketActivityEvent } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** The route's ceiling, tighter than the loader's ACTIVITY_MAX_TAKE (200).
 *  A hydrated activity row carries a whole MarketItem (traits included), so
 *  100 rows is already a fat payload; the deeper loader ceiling exists for
 *  server-side callers that are not paying wire cost. */
const ROUTE_MAX_TAKE = 100;

/** Ten kinds exist. A longer list is noise or an attempt to make the
 *  intersection expensive, and it is cheap to say so. */
const MAX_EVENT_TOKENS = 16;

/** Our cursors are `<ISO>|<cuid>` — comfortably under this. A longer string is
 *  not one of ours, so it is rejected rather than handed to a parser. */
const MAX_CURSOR_LEN = 128;

/** A collection id is a cuid and a slug is a short handle. Anything longer is
 *  not a key, and bouncing it keeps junk out of the `OR` lookup. */
const MAX_KEY_LEN = 128;

/* ════════════════════════════════════════════════════════════════════
   THE EVENT VOCABULARY — DERIVED, NOT RETYPED
   ════════════════════════════════════════════════════════════════════ */

/** All ten kinds, in the type's own order: the loader's two arrays are a
 *  partition of the vocabulary, so their concatenation IS the vocabulary.
 *  Deriving it means a kind that graduates to `available` stops being
 *  rejected here automatically. */
const EVENT_VOCABULARY: readonly MarketActivityEvent[] = [
  ...ACTIVITY_AVAILABLE_EVENTS,
  ...ACTIVITY_UNAVAILABLE_EVENTS,
];

/** Lowercased, separator-normalised lookup → canonical name.
 *
 *  Four kinds have a space in them ("Item Offer"), which survives a query
 *  string as `%20`, as `+`, and — from hand-written links and from clients
 *  that slugify their chip labels — as `-` or `_`. All four spellings mean
 *  the same chip, so all four resolve; the RESPONSE always speaks the
 *  canonical name, so the client never has to guess which spelling came back. */
const EVENT_LOOKUP: Map<string, MarketActivityEvent> = new Map(
  EVENT_VOCABULARY.map((e) => [normaliseEventToken(e), e])
);

function normaliseEventToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

/* ════════════════════════════════════════════════════════════════════
   RESPONSE ENVELOPE
   ════════════════════════════════════════════════════════════════════ */

export interface ActivityResponse {
  activity: MarketActivity;
  /** The caller's requested kinds that this schema cannot produce, canonical
   *  and de-duplicated. Present only when the filter actually asked for one.
   *
   *  This exists so the client can name them in its empty state ("No sales —
   *  secondary sales aren't recorded yet") instead of printing "No activity",
   *  which would read as a claim about the collection. `activity.gaps` carries
   *  the blocker behind each one. */
  requestedUnavailable?: MarketActivityEvent[];
  /** Set ONLY when a read failed. Never set for a genuinely empty feed — that
   *  is `activity.source: "empty"`. See the header for the one case where
   *  "failed" is provable and the one where it is not. */
  error?: string;
}

/* ════════════════════════════════════════════════════════════════════
   BOUNDED RESPONSE CACHE
   ════════════════════════════════════════════════════════════════════ */

// Same pattern as /api/launchpad/[mint]/holders, for the same reason: the key
// is caller-supplied, so an unbounded Map grows without limit under a loop of
// well-formed-but-random requests, and every miss costs the feed's full query
// budget. `inflight` coalesces concurrent misses so a burst on a trending
// collection produces ONE read rather than N.
//
// ⚠️ PER-INSTANCE on Vercel, like every in-process cache in this codebase. It
// reduces the ceiling on reads; it does not enforce a global one.
//
// TTL is deliberately short. This is a live feed whose rows are keyed on a
// clock, and 10s of staleness is invisible next to `agoMin` rounding while
// still absorbing the tab's own re-fetch storms (mount + focus + poll).
//
// ⚠️ REAL FEEDS ONLY. A viewer with the demo switch on gets each row's item
// with the synthesized listing on it, and this Map is shared by every viewer,
// so a demo request bypasses it entirely (no read, no coalescing, no write).
const CACHE_TTL_MS = 10_000;
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { at: number; payload: ActivityResponse }>();
const inflight = new Map<string, Promise<ActivityResponse>>();

function putCache(key: string, payload: ActivityResponse) {
  // Never cache a failed read — it would pin an error for the whole TTL and
  // the retry button would be a no-op.
  if (payload.error) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Drop the oldest insertion (Map preserves insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   DEGRADED PAYLOAD
   ════════════════════════════════════════════════════════════════════ */

/** A structurally valid, honestly empty MarketActivity for the path where the
 *  loader threw.
 *
 *  `source: "db"` and NOT "empty": "empty" is an affirmative claim that this
 *  collection has never minted, and a throw proves nothing of the kind. The
 *  `error` on the envelope is what distinguishes this from a real empty feed.
 *
 *  ⚠️ The gap list mirrors the loader's. It has to be restated because
 *  activity.ts does not export the set it stamps — noted as a follow-up; if
 *  the two ever disagree, activity.ts is the definition of record. The
 *  available/unavailable split, by contrast, IS imported, so the filter bar
 *  renders correctly even on the failure path. */
function degradedActivity(demo: boolean): MarketActivity {
  return {
    rows: [],
    availableEvents: [...ACTIVITY_AVAILABLE_EVENTS],
    unavailableEvents: [...ACTIVITY_UNAVAILABLE_EVENTS],
    nextCursor: null,
    source: "db",
    gaps: mergeGaps([
      GAP_SECONDARY_SALES(),
      GAP_TRANSFERS(),
      GAP_LISTINGS(demo),
      GAP_OFFERS(),
      GAP_ITEM_MINT_LINK(),
    ]),
  };
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!key || key.length > MAX_KEY_LEN) {
    return NextResponse.json(
      { error: "BAD_KEY", message: "Path param must be a collection id or slug." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const url = new URL(req.url);

  /* ── ?take= ─────────────────────────────────────────────────────── */
  // A malformed take is a 400 (the client is broken and should hear about it),
  // but an oversized one is CLAMPED. A crawler or an over-eager prefetch
  // asking for 500 wants the feed, not an error page, and `nextCursor` already
  // tells it the page ended early.
  const takeRaw = url.searchParams.get("take");
  let take = ACTIVITY_PAGE_SIZE;
  if (takeRaw !== null && takeRaw !== "") {
    const n = Number(takeRaw);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
      return NextResponse.json(
        {
          error: "INVALID_TAKE",
          message: "take must be a positive integer.",
          max: ROUTE_MAX_TAKE,
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    take = Math.min(ROUTE_MAX_TAKE, n);
  }

  /* ── ?events= ───────────────────────────────────────────────────── */
  const eventsRaw = url.searchParams.get("events");
  const tokens = (eventsRaw ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length > MAX_EVENT_TOKENS) {
    return NextResponse.json(
      {
        error: "TOO_MANY_EVENTS",
        message: `At most ${MAX_EVENT_TOKENS} event kinds may be requested.`,
        vocabulary: EVENT_VOCABULARY,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const requested: MarketActivityEvent[] = [];
  const unknown: string[] = [];
  for (const t of tokens) {
    const hit = EVENT_LOOKUP.get(normaliseEventToken(t));
    if (!hit) unknown.push(t);
    else if (!requested.includes(hit)) requested.push(hit);
  }

  if (unknown.length > 0) {
    // A typo'd or invented kind is a CLIENT BUG, distinct from asking for a
    // real kind this schema cannot serve. Answering it with an empty feed
    // would hide a broken filter chip for as long as nobody reads the code.
    return NextResponse.json(
      {
        error: "UNKNOWN_EVENT",
        message: "One or more requested event kinds are not in the activity vocabulary.",
        unknown,
        vocabulary: EVENT_VOCABULARY,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Which of the caller's chips are real product vocabulary but unservable.
  // Computed from the loader's arrays, so this stays correct as kinds
  // graduate. NOT an error — the payload explains it.
  const requestedUnavailable = requested.filter((e) =>
    ACTIVITY_UNAVAILABLE_EVENTS.includes(e)
  );

  /* ── ?cursor= ───────────────────────────────────────────────────── */
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw && cursorRaw.length > 0 ? cursorRaw : null;
  if (cursor && cursor.length > MAX_CURSOR_LEN) {
    return NextResponse.json(
      {
        error: "INVALID_CURSOR",
        message: "cursor must be a value returned as activity.nextCursor.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  /* ── 404 BEFORE ANY EXPENSIVE WORK ──────────────────────────────── */
  // One indexed lookup (id OR unique slug). The feed itself is ~7 queries, so
  // an unknown key must never reach it — otherwise a loop of random slugs
  // costs seven reads each. The loader resolves the key again; that second
  // lookup is the price of the loader being independently safe to call, and
  // it is an index hit on a row Postgres has just cached.
  const resolved = await resolveCollectionKey(key).catch(() => null);
  if (!resolved) {
    return NextResponse.json(
      {
        error: "COLLECTION_NOT_FOUND",
        message: "No collection with that id or slug.",
        key,
      },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  /* ── CACHE KEY ──────────────────────────────────────────────────── */
  // Keyed on the RESOLVED id, so the same collection requested by slug and by
  // id shares one entry. The filter is part of the key (sorted, so chip order
  // does not fragment the cache) and so is the cursor — two different pages of
  // the same feed are two different payloads.
  const cacheKey = [resolved.id, take, [...requested].sort().join("+"), cursor ?? ""].join("|");

  // A demo viewer never touches the shared cache (see BOUNDED RESPONSE CACHE).
  const demo = await getDemoMode();
  if (demo) {
    const payload = await load(key, take, requested, cursor, !cursor, true);
    const out: ActivityResponse =
      requestedUnavailable.length > 0 ? { ...payload, requestedUnavailable } : payload;
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  }

  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.payload, { headers: { "Cache-Control": "no-store" } });
  }
  if (hit) cache.delete(cacheKey);

  const pending =
    inflight.get(cacheKey) ??
    (() => {
      // demo is false on this path: the cache and `inflight` hold real feeds only.
      const p = load(key, take, requested, cursor, !cursor, false).finally(() => {
        inflight.delete(cacheKey);
      });
      inflight.set(cacheKey, p);
      return p;
    })();

  const payload = await pending;
  const out: ActivityResponse =
    requestedUnavailable.length > 0 ? { ...payload, requestedUnavailable } : payload;
  putCache(cacheKey, out);

  // `no-store`: the feed's rows carry `agoMin`, computed per read, and a CDN
  // copy would serve a stale clock as if it were live. The in-process cache
  // above is the only caching this surface gets, and it is 10s.
  return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
}

/**
 * One loader call, with the two failure modes the loader cannot express
 * itself turned into an envelope the client can act on.
 *
 * `isFirstPage` is passed rather than re-derived so the zero-row inference
 * below reads as the single claim it is.
 */
async function load(
  key: string,
  take: number,
  events: MarketActivityEvent[],
  cursor: string | null,
  isFirstPage: boolean,
  demo: boolean
): Promise<ActivityResponse> {
  let activity: MarketActivity | null;
  try {
    activity = await getMarketActivity(key, {
      take,
      // Empty means "every available kind" to the loader, which is exactly
      // what an unfiltered request means here — so the absence of a filter is
      // passed through as absence, not as the full list.
      ...(events.length > 0 ? { events } : {}),
      cursor,
      demo,
    });
  } catch {
    // The loader catches its own DB reads, so reaching here means something
    // around them threw (the identity batch, the listing source). Degrade:
    // 200, empty, labelled. A 500 here would blank a tab on a page whose
    // other eight tabs are fine.
    return { activity: degradedActivity(demo), error: "ACTIVITY_READ_FAILED" };
  }

  if (!activity) {
    // The collection resolved seconds ago and the loader now says no. Either
    // it was deleted mid-request, or the loader's own collection read failed
    // (it catches that and returns null too). A 404 would be wrong for the
    // second cause and misleading for a page the user is currently looking
    // at, so this degrades instead — a distinct code, because it is a
    // distinct cause from an unknown key.
    return { activity: degradedActivity(demo), error: "COLLECTION_UNREADABLE" };
  }

  // ⚠️ THE ONE PLACE A FAILED READ IS PROVABLE. See the header: on page one,
  // the loader reaches `source: "db"` with zero rows only when a read threw
  // (a real empty collection is stamped "empty"). On a cursored page the same
  // shape is the ordinary end of the feed, so we say nothing there.
  if (isFirstPage && activity.source === "db" && activity.rows.length === 0) {
    return { activity, error: "ACTIVITY_READ_FAILED" };
  }

  return { activity };
}
