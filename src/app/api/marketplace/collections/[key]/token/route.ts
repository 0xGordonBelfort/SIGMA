// GET /api/marketplace/collections/[key]/token — the collection's 404 token panel.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS SERVES
// ─────────────────────────────────────────────────────────────────────────────
// A 404 hybrid is a fungible token PEGGED to an NFT collection: escrow the NFT
// and you hold the tokens, return the tokens and the NFT comes back out. A
// collection has exactly ONE such token, which is why this route is singular
// (`/token`, not `/tokens`) and takes no paging — searching tokens is the DEX's
// job, and fanning this out per item would be N+1 against one answer.
//
// All of the thinking lives in src/lib/marketplace/peg.ts. This file is a
// transport: resolve the key, call the loader, hand back its payload verbatim.
// It does not reshape MarketPeggedToken, does not recompute a figure, and does
// not add a field the type does not declare.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY `how` IS ON THE WIRE, AND WHY THAT IS NOT A LEAK OF INTERNALS
// ─────────────────────────────────────────────────────────────────────────────
// There is no peg column in the schema. peg.ts therefore GUESSES the token by
// matching TokenLaunch.ticker against Collection.symbol — and neither column is
// unique (Collection.symbol's own schema comment says the mint is what actually
// disambiguates). So a resolved peg is a PLAUSIBLE PAIRING, not a fact: two
// unrelated creators, one minting a PFP set and one launching a coin, can
// collide on three letters and the resolver will marry them.
//
// The 404 Tokens tab has to be able to tell the user that the peg was INFERRED
// from a ticker rather than DECLARED by the pair's creator — "we think this is
// the paired token" and "this is the paired token" are different claims, and a
// UI cannot make the weaker one if the route hides which it is holding. So
// `how` is part of the response contract, not debug output:
//
//   "column"            → the real declared link. Does not exist yet; when the
//                         peg column lands, peg.ts flips to it and this route
//                         starts emitting "column" with no change here.
//   "symbol-heuristic"  → matched by ticker. The tab should mark it as inferred.
//   "none"              → nothing resolved. The payload is a stamped fixture
//                         for a demo viewer, and an empty panel (null
//                         figures, source:"empty") for everyone else.
//
// ⚠️ `how` IS NOT THE EXECUTION GATE — `token.source` IS. A caller must refuse
// to quote a swap or an escrow deposit on `token.source === "mock"`, which is
// the loader's own verdict on whether the figures are real. The two normally
// agree (how:"none" ⇒ source:"mock"), but they can diverge: if the resolver
// finds a launch and the row is deleted before the figure read, peg.ts returns
// how:"symbol-heuristic" alongside source:"mock", because a half-empty panel
// must not claim to be derived. Gate on `source`. Label with `how`.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS ROUTE REFUSES
// ─────────────────────────────────────────────────────────────────────────────
// • No escrow count, no FDV, no 7d change, no token-verified flag. They are
//   null in the payload with a MarketGap each explaining why. This route does
//   not "fill them in" from an adjacent column — see peg.ts, which argues at
//   length that a derived FDV would print market cap twice under two
//   independent-looking labels.
// • No settlement asset, anywhere. Sigma's front end is USD; the real asset is
//   USDC, swapped silently in the background. vol7dUsd is the USD figure and
//   the SOL→USD conversion is an internal step inside the loader. Nothing on
//   this wire names SOL, wSOL, WETH or USDC, and nothing may start to.
// • No write verb. A peg cannot be set through this route because there is no
//   column to set; POSTing one would mean inventing storage.

import { NextResponse } from "next/server";

import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  getMarketPeggedToken,
  resolvePeggedMint,
  type PegResolution,
} from "@/lib/marketplace/peg";
import type { MarketPeggedToken } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/** Longest collection key worth spending a DB read on. A cuid is 25 chars and
 *  a slug is bounded by the creator form; anything past this is a probe, and
 *  rejecting it before the query keeps a loop of long random strings from
 *  costing an indexed read each. */
const MAX_KEY_LEN = 128;

interface Payload {
  /** Null ONLY on a degraded read — see the DEGRADE note on GET. A collection
   *  with no resolvable peg still gets a full payload: stamped source:"mock"
   *  for a demo viewer, source:"empty" with null figures for everyone else. */
  token: MarketPeggedToken | null;
  /** How the peg was arrived at. Rendered, not logged. See the header. */
  how: PegResolution;
  /** Present only when a read failed. Lets the client tell "we could not read
   *  this" from "there is nothing here" — two states that look identical if
   *  the only signal is an absent token. */
  error?: string;
  /** ISO. Meaningful because the payload below may be served from the cache. */
  fetchedAt: string;
}

/* ════════════════════════════════════════════════════════════════════
   REQUEST-TIME CACHE
   ════════════════════════════════════════════════════════════════════ */

// Worth caching: one call runs a ticker scan, a launch read, two groupBys and
// two row-capped tape scans over a 7-day window, plus a SOL/USD oracle fetch.
// That is a heavy read for a panel that renders on every collection-page load
// and again when the semi-expanded modal opens over it.
//
// Bounded-Map pattern copied verbatim from /api/launchpad/[mint]/holders:
// MAX_CACHE_ENTRIES dropping the oldest insertion, a TTL, and an `inflight`
// Map so a burst on a trending collection produces ONE read instead of N.
//
// ⚠️ The key is the RESOLVED COLLECTION ID, not the caller's path param. Two
// consequences, both deliberate: a slug and an id for the same collection share
// one entry instead of computing twice, and an unknown key can never create an
// entry at all, because this route 404s before it reaches the cache.
//
// Nothing in the payload varies by viewer — that is why this route does not even
// read the session (an optional-auth read would be a wasted lookup here), and
// it is also what makes a cache keyed only by collection correct. The day this
// payload grows a per-viewer field (an escrow position, say), the key must grow
// a user component or the cache becomes a cross-account leak.
//
// The one viewer input is the demo switch: with no resolvable peg, a demo
// viewer gets the fixture market and everyone else the empty panel (peg.ts).
// So the cache holds demo=false payloads ONLY — a demo request bypasses it
// (no read, no coalescing, no write) and is computed fresh.
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { at: number; payload: Payload }>();
const inflight = new Map<string, Promise<Payload>>();

function putCache(id: string, payload: Payload) {
  // Never cache a failed read — it would pin an error for the whole TTL and
  // make a transient DB blip look like a broken collection for 30 seconds.
  if (payload.error) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Map preserves insertion order, so the first key is the oldest insertion.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(id, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

/**
 * Public. No auth of any kind, not even optional — the panel is identical for
 * every viewer, and a browse surface must never 401.
 *
 * DEGRADE, NEVER 500. Three outcomes, three distinct error codes, because the
 * codes are a client contract:
 *   400 BAD_KEY        — no key, or a key too long to be one.
 *   404 COLLECTION_NOT_FOUND
 *                      — the key resolves to nothing. Spent BEFORE the
 *                        expensive peg work, per the house rule.
 *   200 + error        — the collection exists but the token read failed. The
 *                        client gets `token: null` next to an error string
 *                        rather than an exception, so the tab can show a retry
 *                        state instead of an empty panel that reads as "this
 *                        collection has no 404 token" — which would be a claim.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ key: string }> }
) {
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

  // 404 on an unknown collection before any expensive work. resolveCollectionKey
  // is one indexed read and it also normalises slug casing, so everything below
  // works off the canonical id.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      {
        error: "COLLECTION_NOT_FOUND",
        message: "No collection with that id or slug.",
        key,
      },
      { status: 404 }
    );
  }

  // A demo viewer never touches the shared cache (see REQUEST-TIME CACHE).
  const demo = await getDemoMode();
  if (demo) return NextResponse.json(await computePayload(resolved.id, true));

  const hit = cache.get(resolved.id);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.payload);
  }
  if (hit) cache.delete(resolved.id);

  // Coalesce concurrent misses. The awaited promise is shared, so a burst
  // resolves from one computation; .finally clears the slot whether it
  // succeeded or threw, so a failure cannot wedge the entity forever.
  const existing = inflight.get(resolved.id);
  if (existing) return NextResponse.json(await existing);

  // demo is false on this path: the cache and `inflight` hold real panels only.
  const job = computePayload(resolved.id, false).finally(() =>
    inflight.delete(resolved.id)
  );
  inflight.set(resolved.id, job);
  const payload = await job;
  putCache(resolved.id, payload);
  return NextResponse.json(payload);
}

/**
 * `how` and the panel come from two calls because the loader's signatures split
 * them: getMarketPeggedToken returns the payload only, and resolvePeggedMint is
 * the exported accessor for the resolution. They are issued in parallel — the
 * overlap is one findUnique on Collection by primary key and, when a peg
 * resolves, one indexed ticker lookup. Paid knowingly: the alternative is this
 * route inferring `how` from `token.source`, which would be WRONG in exactly
 * the divergence case the header describes (a resolver hit whose figure read
 * then failed is still a heuristic peg, and would be reported as "none").
 *
 * The loader catches its own DB failures internally, so a throw here is the
 * unexpected case — but the catch exists because the alternative to a degraded
 * 200 is a 500 that takes the whole collection page down for one optional panel.
 */
async function computePayload(collectionId: string, demo: boolean): Promise<Payload> {
  const fetchedAt = new Date().toISOString();

  try {
    const [resolution, token] = await Promise.all([
      resolvePeggedMint(collectionId),
      getMarketPeggedToken(collectionId, demo),
    ]);

    // The id resolved moments ago, so a null token means the loader's own
    // Collection re-read failed (or the row was deleted mid-flight). peg.ts
    // returns null rather than falling through to fixtures on purpose — a
    // failed read must NOT become fixture data — which leaves this route owing
    // the client the error string, exactly as peg.ts's comment says it does.
    if (!token) {
      return {
        token: null,
        how: resolution.how,
        error: "PEG_READ_FAILED",
        fetchedAt,
      };
    }

    return { token, how: resolution.how, fetchedAt };
  } catch {
    // how:"none" here is not a claim that no peg exists — it is the only
    // honest value when the resolution itself did not complete, and it travels
    // beside an error string that tells the client not to read it as an answer.
    return {
      token: null,
      how: "none",
      error: "PEG_READ_FAILED",
      fetchedAt,
    };
  }
}
