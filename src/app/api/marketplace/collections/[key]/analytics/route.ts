// GET /api/marketplace/collections/[key]/analytics
//
// The collection page's Analytics tab. One GET, public, read-only. All of the
// measurement lives in src/lib/marketplace/analytics.ts; this file is the wire
// edge — it validates the window, resolves the key, 404s, caches, and refuses
// to turn an outage into a number.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT COMES BACK
// ─────────────────────────────────────────────────────────────────────────────
//   200  { analytics: MarketAnalytics }                 — the normal answer
//   200  { analytics: null, error, message }            — the read failed
//   400  { error: "BAD_RANGE" | "RANGE_PARAM_CONFLICT" | "BAD_KEY", ... }
//   404  { error: "NOT_FOUND", ... }                    — no such collection
//
// ⚠️ 404 AND THE 200-WITH-ERROR ARE DIFFERENT ANSWERS AND MUST STAY SO.
// A 404 is a fact about the WORLD: there is no collection at that key, and the
// client should render a not-found page. The 200 carrying `error` is a fact
// about THIS REQUEST: the collection exists and we could not measure it right
// now. Collapsing the second into a 5xx (or, worse, into an empty 200 with no
// error) is what makes a client draw an empty chart and let a reader conclude
// the drop never sold anything. The house rule is explicit — degrade, never
// 500; return a 200 carrying an `error` string next to empty data so the
// client can tell "failed" from "zero".
//
// The loader itself already honours half of that: a Postgres failure inside
// one aggregate comes back as a series with `points: []`, an
// `analyticsRead:<what>` gap, and a human subtitle saying the read failed. So
// in the overwhelmingly common failure case this route still returns a
// well-formed `analytics` object with 200 — the series are self-describing.
// The `analytics: null` branch below is only for a throw the loader did not
// catch (e.g. the pool refusing a connection during resolveCollectionKey).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS ROUTE REFUSES A RANGE THE LOADER WOULD HAVE CLAMPED
// ─────────────────────────────────────────────────────────────────────────────
// `normalizeRangeDays()` clamps anything into [1, 365] and the loader documents
// why: it is a library, a chart is not a trade, and a caller asking for 10 000
// days should get a year back rather than an exception.
//
// The ROUTE is a different contract. It serves the tab's range control, whose
// chips are exactly ANALYTICS_RANGES, and a chip that silently resolves to a
// different window is the failure types.ts already names on the sort control:
// "a sort that silently does nothing is worse than no sort, so options whose
// key is unavailable are refused by the route rather than ignored". Same
// hazard on the time axis. If a client asks for 45 days and gets 30 back with
// no complaint, the only signal is `analytics.rangeDays` disagreeing with what
// it sent — which every client will forget to check, and the chart will then be
// labelled "45d" over a 30d window. A named 400 is unmissable.
//
// So: `?rangeDays=` must be a MEMBER of the allowed set. Absent is fine and
// means the default. The validated value is still passed through
// `normalizeRangeDays()` on the way in — not because it can change a member
// (it cannot), but so that this route never becomes the one place that bypasses
// the loader's own clamp if someone later widens the set here and forgets.

import { NextResponse } from "next/server";

import {
  getMarketAnalytics,
  normalizeRangeDays,
  ANALYTICS_RANGES,
  DEFAULT_RANGE_DAYS,
} from "@/lib/marketplace/analytics";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import type { MarketAnalytics } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Longest id-or-slug we will spend a DB read on.
 *
 *  resolveCollectionKey does `OR: [{ id: key }, { slug: key.toLowerCase() }]`
 *  over two indexed unique columns, so a long key is not a scan — but the path
 *  param is client-supplied and the house rule is to cap client-supplied input
 *  rather than hand Postgres an arbitrary-length string. A cuid is 25 chars and
 *  slugs are short; 128 is generous. */
const MAX_KEY_LEN = 128;

/** `readonly number[]` view of the literal tuple, so `.includes(n)` type-checks
 *  against a plain `number`. Comparing a parsed integer to a `7 | 30 | 90 | 365`
 *  union is exactly the false positive TS is right to flag and wrong to block. */
const ALLOWED_RANGES: readonly number[] = ANALYTICS_RANGES;

/* ════════════════════════════════════════════════════════════════════
   THE REQUEST CACHE
   ════════════════════════════════════════════════════════════════════

   Copied from /api/launchpad/[mint]/holders — bounded Map, oldest insertion
   dropped, a TTL, and an `inflight` map so a burst on a trending collection
   produces ONE read rather than N.

   WORTH IT HERE because the payload is small, slow-moving and hot: the tab
   polls, the buckets are DAILY (only the right-hand partial day can move
   inside a TTL), and the underlying work is two $queryRaw aggregates over the
   whole Mint catalog of a collection — the most expensive read on the page, and
   the one a sold-out 10k drop makes most expensive.

   KEYED ON THE RESOLVED ID, NOT THE PATH KEY. A collection is addressable
   three ways (id, slug, upper-case slug) and keying on the raw param would
   cache the same payload three times and let a caller multiply the entry count
   by cycling spellings. One canonical id, one entry per window. */
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;

interface Payload {
  analytics: MarketAnalytics | null;
  /** Set only when the read failed. Callers branch on this, not on emptiness. */
  error?: string;
  message?: string;
}

const cache = new Map<string, { at: number; payload: Payload }>();
const inflight = new Map<string, Promise<Payload>>();

/** True when any series in the payload is reporting a failed aggregate.
 *
 *  The loader signals a Postgres failure with a locally-built gap whose field
 *  is `analyticsRead:<what>` (MarketAnalytics has no `error` channel — see the
 *  loader's note, and the newGaps entry asking for `Provenanced.error`). This
 *  is the machine-readable side of that signal, and it exists so the cache can
 *  honour the never-cache-a-failure rule on a payload that is otherwise a
 *  perfectly well-formed 200. */
function carriesReadFailure(payload: Payload): boolean {
  if (payload.error) return true;
  const gaps = payload.analytics?.gaps ?? [];
  return gaps.some((g) => g.field.startsWith("analyticsRead:"));
}

function putCache(key: string, payload: Payload) {
  // ⚠️ Never cache a failed read — it would pin an outage for the whole TTL,
  // long after Postgres recovered, and the chart would stay blank with no way
  // for a retry to clear it.
  if (carriesReadFailure(payload)) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Map preserves insertion order; drop the oldest entry.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   RANGE PARSING
   ════════════════════════════════════════════════════════════════════ */

/** Trim, then fold an empty string to null — so "absent" and "present but
 *  blank" are one case everywhere below instead of two. */
function emptyAsNull(v: string | null): string | null {
  if (v == null) return null;
  const t = v.trim();
  return t === "" ? null : t;
}

type RangeResult =
  | { ok: true; rangeDays: number }
  | { ok: false; code: "BAD_RANGE" | "RANGE_PARAM_CONFLICT"; message: string; got: string };

/**
 * Read the window off the query string.
 *
 * `?rangeDays=` is canonical. `?range=` is accepted as an alias because the
 * loader's own hand-off note tells a client to send `range` — rejecting it
 * would be a contract break discovered at integration time rather than here.
 *
 * ⚠️ BOTH PRESENT AND DISAGREEING IS A REFUSAL, NOT A PRECEDENCE RULE. If a
 * client sends `?rangeDays=7&range=90` it holds two different beliefs about
 * what it asked for, and picking one silently guarantees that a mislabelled
 * chart ships. Distinct cause, distinct code — RANGE_PARAM_CONFLICT, not
 * BAD_RANGE, because the fix is different (drop a param vs. change a value).
 */
function parseRange(url: URL): RangeResult {
  const sp = url.searchParams;
  // An EMPTY param counts as ABSENT throughout, including for the conflict
  // check below. `?rangeDays=` with nothing after it is how a form serializes
  // an unset field, so `?rangeDays=&range=90` is one opinion, not two — and
  // conflicting on it would 400 a perfectly ordinary request.
  const canonical = emptyAsNull(sp.get("rangeDays"));
  const alias = emptyAsNull(sp.get("range"));

  if (canonical != null && alias != null && canonical !== alias) {
    return {
      ok: false,
      code: "RANGE_PARAM_CONFLICT",
      message:
        "Send either ?rangeDays= or its alias ?range=, not both with different values.",
      got: `rangeDays=${canonical}, range=${alias}`,
    };
  }

  // Neither sent: no opinion, so the default window. Not an error.
  const raw = canonical ?? alias;
  if (raw == null) return { ok: true, rangeDays: DEFAULT_RANGE_DAYS };

  // `Number()` rather than `parseInt()`: parseInt("30px") is 30, which would
  // let a junk string resolve to a real window. Number() rejects any trailing
  // garbage, and the Number.isInteger guard then rejects "30.5".
  //
  // It does still accept exotic spellings of an integer — "3e1" and "0x1e" are
  // both 30 — and that is harmless rather than sloppy: the value has to land on
  // a MEMBER of the allowed set afterwards, so the worst an odd spelling can
  // buy is the window it spelled. The guard that matters is membership.
  const n = Number(raw);
  if (!Number.isInteger(n) || !ALLOWED_RANGES.includes(n)) {
    return {
      ok: false,
      code: "BAD_RANGE",
      message: `rangeDays must be one of ${ANALYTICS_RANGES.join(", ")} days.`,
      got: raw,
    };
  }
  return { ok: true, rangeDays: n };
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

/**
 * ⚠️ NO AUTH READ AT ALL, AND THAT IS THE CORRECT SHAPE HERE.
 *
 * The house pattern for a browse surface is optional auth — `getCurrentUser()`
 * and pass `user?.id ?? null` down — and every other marketplace read follows
 * it. This one does not, because `getMarketAnalytics` has no viewer parameter:
 * mint volume, mint counts and the owner cardinality are identical for every
 * reader, signed in or not. Calling getCurrentUser() would buy a Supabase
 * round-trip plus a Prisma lookup per request and change nothing in the
 * response — and worse, it would make a per-viewer read sit in front of a cache
 * that is deliberately NOT keyed by viewer.
 *
 * The rule the house pattern actually encodes is "never 401 a browse surface",
 * and this satisfies it maximally: there is no auth to fail. If a future
 * version of this tab gains a viewer-specific figure (the viewer's own mints
 * on the volume chart, say), the auth read comes back AND the cache key must
 * grow a viewer segment in the same commit.
 */
export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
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

  // Validate the window BEFORE spending the resolve read. A malformed range is
  // the client's bug and needs no database to diagnose, and ordering it first
  // means a loop of bad ranges costs zero reads.
  const range = parseRange(new URL(req.url));
  if (!range.ok) {
    return NextResponse.json(
      {
        error: range.code,
        message: range.message,
        got: range.got,
        allowed: ANALYTICS_RANGES,
      },
      { status: 400 }
    );
  }

  // Spend a read only on an entity we already know about: 404 BEFORE the
  // aggregates. getMarketAnalytics resolves the key again internally and
  // returns null for an unknown one, so this is technically a duplicated
  // lookup — one indexed hit on a unique column, taken on purpose, because it
  // buys two things the loader's null cannot: a 404 that costs nothing after
  // it, and the CANONICAL ID the cache is keyed on (see the cache block).
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      {
        error: "NOT_FOUND",
        message: "No collection with that id or slug.",
        key,
      },
      { status: 404 }
    );
  }

  const cacheKey = `${resolved.id}:${range.rangeDays}`;

  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.payload);
  }
  // Expired: drop it rather than leave a stale entry occupying one of the 500
  // slots until eviction reaches it.
  if (hit) cache.delete(cacheKey);

  // Coalesce concurrent misses. Without this, the first paint of a trending
  // collection page (header + items + analytics, plus a poll landing on top)
  // fires the same pair of aggregates several times over.
  const existing = inflight.get(cacheKey);
  if (existing) return NextResponse.json(await existing);

  const job = compute(resolved.id, range.rangeDays).finally(() =>
    inflight.delete(cacheKey)
  );
  inflight.set(cacheKey, job);

  const payload = await job;
  putCache(cacheKey, payload);
  // The one error from `compute` that is a fact about the world rather than
  // about this request keeps its status code. Everything else degrades to a
  // 200 carrying `error`, per the house rule.
  return NextResponse.json(
    payload,
    payload.error === "NOT_FOUND" ? { status: 404 } : undefined
  );
}

/**
 * Run the loader and wrap the one failure mode it cannot report itself.
 *
 * The loader catches its own query failures and encodes them in the series
 * (empty points + an `analyticsRead:*` gap + a subtitle that says so), which is
 * strictly better than anything this layer could do — it degrades per CHART,
 * so a collection whose owner count read fine still shows its owner stat. This
 * try/catch is for the residue: a throw from outside those catches.
 *
 * `analytics: null` is NOT an empty chart. It is the absence of an answer, and
 * the `error` beside it is what a client must branch on. A client that renders
 * `analytics?.series ?? []` without checking `error` will draw a tab of empty
 * frames and imply the collection has no mints — which is the exact claim this
 * whole module is built to avoid making by accident.
 *
 * Note the loader's null-vs-payload contract is already consumed above: it
 * returns null only for an unresolvable collection, and we resolved the key
 * ourselves first. A null here therefore means the row vanished between the two
 * reads (a delete mid-request), which is still a 404's worth of truth — not an
 * error — so it is reported as one.
 */
async function compute(collectionId: string, rangeDays: number): Promise<Payload> {
  try {
    const analytics = await getMarketAnalytics(collectionId, {
      // Identity on an allowed member; kept so this route can never be the
      // caller that hands the loader an unclamped window. See the header.
      rangeDays: normalizeRangeDays(rangeDays),
    });
    if (!analytics) {
      // Deleted between the resolve above and this read. Say what happened
      // rather than reporting a measurement failure for a row that is gone.
      return {
        analytics: null,
        error: "NOT_FOUND",
        message: "The collection was removed while this request was in flight.",
      };
    }
    return { analytics };
  } catch {
    // Degrade, never 500 — and never fall through to fixtures. There is no
    // plausible analytics payload to substitute here: every figure on this tab
    // is a measurement, and a measurement we could not take has no stand-in.
    return {
      analytics: null,
      error: "ANALYTICS_UNAVAILABLE",
      message:
        "Analytics could not be read for this collection right now. This is not a " +
        "statement that the collection has no mints — the read failed.",
    };
  }
}
